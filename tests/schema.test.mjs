import { PGlite } from '@electric-sql/pglite';
// Verifies supabase/schema.sql (tables, RLS, geofence trigger) in an embedded Postgres. Run: npm run test:db
import { readFileSync } from 'node:fs';

const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const db = new PGlite();
const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const C = '33333333-3333-3333-3333-333333333333';

// Minimal Supabase stubs
await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role authenticated;
  create publication supabase_realtime;
`);
await db.exec(schema);
await db.exec(`grant usage on schema public, auth to authenticated;
  grant all on all tables in schema public to authenticated;
  grant execute on all functions in schema public, auth to authenticated;`);
console.log('schema applied OK');

await db.exec(`insert into auth.users values
  ('${A}','a@x.test','{"name":"Parent"}'),('${B}','b@x.test','{"name":"Child"}'),('${C}','c@x.test','{"name":"Stranger"}');`);

async function as(uid, sql, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${uid}',false);`);
  try { return (await db.query(sql, params)).rows; }
  finally { await db.exec('reset role;'); }
}
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) process.exitCode = 1; };

check('profiles auto-created', (await db.query('select count(*)::int n from profiles')).rows[0].n === 3);
const [g] = await as(A, `select * from create_group('Family')`);
check('create_group returns invite code', /^[0-9A-F]{6}$/.test(g.invite_code), g.invite_code);
await as(B, `select join_group($1)`, [g.invite_code.toLowerCase()]);
check('B joined', (await as(B, 'select * from group_members')).length === 2);

await as(A, `insert into geofences (group_id,name,lat,lng,radius_m,created_by) values ($1,'School',28.67,77.25,200,$2)`, [g.id, A]);
await as(B, `insert into locations (user_id,lat,lng,battery_level) values ($1,28.68,77.25,80)`, [B]); // ~1.1km away
await as(B, `update locations set lat=28.6701, battery_level=15, updated_at=now() where user_id=$1`, [B]); // inside + low
await as(B, `update locations set lat=28.68, battery_level=10 where user_id=$1`, [B]); // exit, still low
const alerts = await as(A, `select type, message from alerts order by created_at, type`);
console.log('   alerts seen by A:', alerts.map(a => `${a.type}: ${a.message}`));
check('enter alert', alerts.some(a => a.type === 'enter'));
check('exit alert', alerts.some(a => a.type === 'exit'));
check('exactly one low_battery alert', alerts.filter(a => a.type === 'low_battery').length === 1);

// zone created after a location exists, then move inside -> should still alert enter
await as(A, `insert into geofences (group_id,name,lat,lng,radius_m,created_by) values ($1,'Home',28.69,77.25,200,$2)`, [g.id, A]);
await as(B, `update locations set lat=28.6901 where user_id=$1`, [B]);
check('enter alert for zone created later', (await as(A, `select 1 from alerts where message like '%entered Home'`)).length === 1);

await as(B, `insert into alerts (group_id,user_id,type,message,lat,lng) values ($1,$2,'sos','SOS!',28.69,77.25)`, [g.id, B]);
check('A sees SOS', (await as(A, `select 1 from alerts where type='sos'`)).length === 1);
await as(A, `update alerts set resolved=true where type='sos'`);
check('A resolved SOS', (await as(B, `select resolved from alerts where type='sos'`))[0].resolved === true);

// Access control
check('stranger sees no locations', (await as(C, 'select * from locations')).length === 0);
check('stranger sees no alerts', (await as(C, 'select * from alerts')).length === 0);
check('stranger sees no groups', (await as(C, 'select * from groups')).length === 0);
let blocked = false;
try { await as(C, `insert into alerts (group_id,user_id,type,message) values ($1,$2,'sos','x')`, [g.id, C]); } catch { blocked = true; }
check('stranger cannot send SOS to group', blocked);
blocked = false;
try { await as(B, `insert into alerts (group_id,user_id,type,message) values ($1,$2,'enter','fake')`, [g.id, B]); } catch { blocked = true; }
check('member cannot forge geofence alerts', blocked);
blocked = false;
try { await as(C, `insert into locations (user_id,lat,lng) values ($1,1,1)`, [A]); } catch { blocked = true; }
check('cannot write another user location', blocked);
check('member sees co-member profile', (await as(A, 'select name from profiles')).length === 2);
const pub = (await db.query(`select tablename from pg_publication_tables where pubname='supabase_realtime' order by 1`)).rows.map(r => r.tablename);
check('realtime publication', pub.length === 4, pub.join(','));
// re-run schema (idempotency)
await db.exec(schema);
check('schema re-runnable', true);
