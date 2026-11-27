-- =====================================================================
-- SafeCircle - Family/Group Real-Time Location & Safety Application
-- Supabase schema: tables, Row Level Security, RPCs, safety trigger,
-- and Realtime publication.
-- Run this whole file once in Supabase Dashboard -> SQL Editor -> Run.
-- =====================================================================

-- gen_random_uuid() is built into PostgreSQL 13+

-- ---------- Tables ----------------------------------------------------

create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  name       text not null,
  color      text not null default '#2563eb',
  created_at timestamptz not null default now()
);

create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  invite_code text not null unique,
  created_by  uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id  uuid not null references public.groups(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade,
  role      text not null default 'member' check (role in ('admin','member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- Latest known location + battery of each user (one row per user)
create table if not exists public.locations (
  user_id       uuid primary key references public.profiles(id) on delete cascade,
  lat           double precision not null,
  lng           double precision not null,
  accuracy      double precision,
  battery_level integer check (battery_level between 0 and 100),
  charging      boolean,
  updated_at    timestamptz not null default now()
);

create table if not exists public.geofences (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups(id) on delete cascade,
  name       text not null,
  lat        double precision not null,
  lng        double precision not null,
  radius_m   double precision not null check (radius_m > 0),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Last evaluated boundary state per (zone, user), used for entry/exit detection
create table if not exists public.geofence_states (
  geofence_id uuid not null references public.geofences(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  inside      boolean not null,
  updated_at  timestamptz not null default now(),
  primary key (geofence_id, user_id)
);

create table if not exists public.alerts (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.groups(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  type        text not null check (type in ('sos','enter','exit','low_battery')),
  message     text not null,
  lat         double precision,
  lng         double precision,
  geofence_id uuid references public.geofences(id) on delete set null,
  resolved    boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists alerts_group_created_idx on public.alerts (group_id, created_at desc);

-- ---------- Helper functions (security definer avoids RLS recursion) --

create or replace function public.is_group_member(gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = gid and user_id = auth.uid());
$$;

create or replace function public.shares_group_with(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from group_members a join group_members b on a.group_id = b.group_id
    where a.user_id = auth.uid() and b.user_id = other
  );
$$;

-- Haversine distance in metres
create or replace function public.distance_m(lat1 double precision, lng1 double precision,
                                             lat2 double precision, lng2 double precision)
returns double precision language sql immutable as $$
  select 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
  )));
$$;

-- ---------- Profile auto-creation on sign-up ---------------------------

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  palette text[] := array['#2563eb','#16a34a','#9333ea','#ea580c','#0891b2','#db2777','#ca8a04','#4f46e5'];
begin
  insert into profiles (id, name, color)
  values (new.id,
          coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(new.email, '@', 1)),
          palette[1 + floor(random() * 8)::int]);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- RPCs for group creation / joining --------------------------

create or replace function public.create_group(p_name text)
returns public.groups language plpgsql security definer set search_path = public as $$
declare
  g groups;
  code text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  loop
    code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from groups where invite_code = code);
  end loop;
  insert into groups (name, invite_code, created_by) values (trim(p_name), code, auth.uid()) returning * into g;
  insert into group_members (group_id, user_id, role) values (g.id, auth.uid(), 'admin');
  return g;
end $$;

create or replace function public.join_group(p_code text)
returns public.groups language plpgsql security definer set search_path = public as $$
declare g groups;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into g from groups where invite_code = upper(trim(p_code));
  if not found then raise exception 'No group found with that invite code'; end if;
  insert into group_members (group_id, user_id, role) values (g.id, auth.uid(), 'member')
  on conflict do nothing;
  return g;
end $$;

-- ---------- Safety logic: geofence entry/exit + low battery ------------

create or replace function public.evaluate_location_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  f record;
  prev_inside boolean;
  now_inside boolean;
  uname text;
  old_battery integer := null;
  low_threshold constant integer := 20;
  gid uuid;
begin
  select name into uname from profiles where id = new.user_id;
  if tg_op = 'UPDATE' then old_battery := old.battery_level; end if;

  -- Geofence evaluation across every group the user belongs to
  for f in
    select gf.* from geofences gf
    join group_members gm on gm.group_id = gf.group_id and gm.user_id = new.user_id
  loop
    now_inside := distance_m(f.lat, f.lng, new.lat, new.lng) <= f.radius_m;
    prev_inside := null;
    select inside into prev_inside from geofence_states where geofence_id = f.id and user_id = new.user_id;
    -- No stored state yet (zone is new): derive it from the previous location, if any
    if prev_inside is null and tg_op = 'UPDATE' then
      prev_inside := distance_m(f.lat, f.lng, old.lat, old.lng) <= f.radius_m;
    end if;

    if prev_inside is not null and prev_inside <> now_inside then
      insert into alerts (group_id, user_id, type, message, lat, lng, geofence_id)
      values (f.group_id, new.user_id,
              case when now_inside then 'enter' else 'exit' end,
              case when now_inside then uname || ' entered ' || f.name else uname || ' left ' || f.name end,
              new.lat, new.lng, f.id);
    end if;

    insert into geofence_states (geofence_id, user_id, inside, updated_at)
    values (f.id, new.user_id, now_inside, now())
    on conflict (geofence_id, user_id) do update set inside = excluded.inside, updated_at = now();
  end loop;

  -- Low-battery: fire only when crossing below the threshold
  if new.battery_level is not null and new.battery_level < low_threshold
     and (old_battery is null or old_battery >= low_threshold) then
    for gid in select group_id from group_members where user_id = new.user_id loop
      insert into alerts (group_id, user_id, type, message, lat, lng)
      values (gid, new.user_id, 'low_battery',
              uname || '''s battery is low (' || new.battery_level || '% < ' || low_threshold || '%)',
              new.lat, new.lng);
    end loop;
  end if;

  return new;
end $$;

drop trigger if exists on_location_change on public.locations;
create trigger on_location_change after insert or update on public.locations
  for each row execute function public.evaluate_location_update();

-- ---------- Row Level Security -----------------------------------------

alter table public.profiles        enable row level security;
alter table public.groups          enable row level security;
alter table public.group_members   enable row level security;
alter table public.locations       enable row level security;
alter table public.geofences       enable row level security;
alter table public.geofence_states enable row level security;
alter table public.alerts          enable row level security;

drop policy if exists "profiles read"   on public.profiles;
drop policy if exists "profiles update" on public.profiles;
create policy "profiles read"   on public.profiles for select using (id = auth.uid() or shares_group_with(id));
create policy "profiles update" on public.profiles for update using (id = auth.uid());

drop policy if exists "groups read" on public.groups;
create policy "groups read" on public.groups for select using (is_group_member(id));

drop policy if exists "members read" on public.group_members;
drop policy if exists "members leave" on public.group_members;
create policy "members read"  on public.group_members for select using (is_group_member(group_id));
create policy "members leave" on public.group_members for delete using (user_id = auth.uid());

drop policy if exists "locations read"   on public.locations;
drop policy if exists "locations insert" on public.locations;
drop policy if exists "locations update" on public.locations;
create policy "locations read"   on public.locations for select using (user_id = auth.uid() or shares_group_with(user_id));
create policy "locations insert" on public.locations for insert with check (user_id = auth.uid());
create policy "locations update" on public.locations for update using (user_id = auth.uid());

drop policy if exists "geofences read"   on public.geofences;
drop policy if exists "geofences insert" on public.geofences;
drop policy if exists "geofences delete" on public.geofences;
create policy "geofences read"   on public.geofences for select using (is_group_member(group_id));
create policy "geofences insert" on public.geofences for insert with check (is_group_member(group_id) and created_by = auth.uid());
create policy "geofences delete" on public.geofences for delete using (is_group_member(group_id));

drop policy if exists "states read" on public.geofence_states;
create policy "states read" on public.geofence_states for select using (user_id = auth.uid() or shares_group_with(user_id));

drop policy if exists "alerts read"   on public.alerts;
drop policy if exists "alerts sos"    on public.alerts;
drop policy if exists "alerts update" on public.alerts;
create policy "alerts read"   on public.alerts for select using (is_group_member(group_id));
create policy "alerts sos"    on public.alerts for insert with check (is_group_member(group_id) and user_id = auth.uid() and type = 'sos');
create policy "alerts update" on public.alerts for update using (is_group_member(group_id));

-- ---------- Realtime ---------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['locations','alerts','geofences','group_members'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
