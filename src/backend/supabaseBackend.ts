// Production backend: Supabase Auth + PostgreSQL (with Row Level Security) + Realtime.
// Geofence entry/exit and low-battery alerts are generated server-side by the
// `evaluate_location_update` trigger defined in supabase/schema.sql.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AlertRecord, Geofence, Group, GroupSnapshot, LocationRecord, LocationUpdate, Member, Profile } from '../types';
import type { Backend } from './Backend';

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

export class SupabaseBackend implements Backend {
  readonly mode = 'supabase' as const;
  private sb: SupabaseClient;

  constructor(url: string, anonKey: string) {
    this.sb = createClient(url, anonKey);
  }

  private async uid(): Promise<string> {
    const { data } = await this.sb.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw new Error('Not signed in');
    return id;
  }

  private async profile(id: string, email: string): Promise<Profile> {
    const { data, error } = await this.sb.from('profiles').select('id,name,color').eq('id', id).single();
    fail(error);
    return { id, email, name: data!.name, color: data!.color };
  }

  async getCurrentUser() {
    const { data } = await this.sb.auth.getSession();
    const u = data.session?.user;
    return u ? this.profile(u.id, u.email ?? '') : null;
  }

  async signUp(email: string, password: string, name: string) {
    const { data, error } = await this.sb.auth.signUp({ email, password, options: { data: { name } } });
    fail(error);
    if (!data.session) throw new Error('Account created. Check your email to confirm it, then sign in. (Tip: disable "Confirm email" in Supabase Auth settings for the demo.)');
    return this.profile(data.user!.id, email);
  }

  async signIn(email: string, password: string) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    fail(error);
    return this.profile(data.user!.id, email);
  }

  async signOut() { await this.sb.auth.signOut(); }

  async listMyGroups(): Promise<Group[]> {
    const me = await this.uid();
    const { data, error } = await this.sb.from('group_members').select('groups(*)').eq('user_id', me);
    fail(error);
    return (data ?? []).map((r: any) => r.groups).filter(Boolean);
  }

  async createGroup(name: string): Promise<Group> {
    const { data, error } = await this.sb.rpc('create_group', { p_name: name.trim() });
    fail(error);
    return data as Group;
  }

  async joinGroup(code: string): Promise<Group> {
    const { data, error } = await this.sb.rpc('join_group', { p_code: code.trim().toUpperCase() });
    fail(error);
    return data as Group;
  }

  async leaveGroup(groupId: string) {
    const me = await this.uid();
    fail((await this.sb.from('group_members').delete().eq('group_id', groupId).eq('user_id', me)).error);
  }

  async loadGroup(groupId: string): Promise<GroupSnapshot> {
    const [g, m, f, a] = await Promise.all([
      this.sb.from('groups').select('*').eq('id', groupId).single(),
      this.sb.from('group_members').select('user_id, role, profiles(name, color)').eq('group_id', groupId),
      this.sb.from('geofences').select('*').eq('group_id', groupId),
      this.sb.from('alerts').select('*').eq('group_id', groupId).order('created_at', { ascending: false }).limit(100),
    ]);
    fail(g.error); fail(m.error); fail(f.error); fail(a.error);
    const ids = (m.data ?? []).map((r: any) => r.user_id);
    const locs = ids.length ? await this.sb.from('locations').select('*').in('user_id', ids) : { data: [], error: null };
    fail(locs.error);
    const byUser = new Map<string, LocationRecord>((locs.data ?? []).map((l: any) => [l.user_id, l]));
    const members: Member[] = (m.data ?? []).map((r: any) => ({
      user_id: r.user_id, role: r.role,
      name: r.profiles?.name ?? 'Unknown', color: r.profiles?.color ?? '#64748b',
      location: byUser.get(r.user_id) ?? null,
    }));
    return { group: g.data as Group, members, geofences: (f.data ?? []) as Geofence[], alerts: (a.data ?? []) as AlertRecord[] };
  }

  subscribeGroup(groupId: string, onChange: () => void) {
    // RLS on these tables means each client only receives rows it is allowed to see.
    const ch = this.sb
      .channel(`group-${groupId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'locations' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'alerts', filter: `group_id=eq.${groupId}` }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'geofences', filter: `group_id=eq.${groupId}` }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_members', filter: `group_id=eq.${groupId}` }, onChange)
      .subscribe();
    return () => { this.sb.removeChannel(ch); };
  }

  async updateMyLocation(u: LocationUpdate) {
    const me = await this.uid();
    fail((await this.sb.from('locations').upsert({ user_id: me, ...u, updated_at: new Date().toISOString() })).error);
  }

  async addGeofence(groupId: string, name: string, lat: number, lng: number, radius_m: number) {
    const me = await this.uid();
    fail((await this.sb.from('geofences').insert({ group_id: groupId, name: name.trim(), lat, lng, radius_m, created_by: me })).error);
  }

  async deleteGeofence(id: string) {
    fail((await this.sb.from('geofences').delete().eq('id', id)).error);
  }

  async sendSOS(groupId: string, lat: number | null, lng: number | null) {
    const me = await this.uid();
    const { data } = await this.sb.from('profiles').select('name').eq('id', me).single();
    fail((await this.sb.from('alerts').insert({
      group_id: groupId, user_id: me, type: 'sos', lat, lng, message: `SOS! ${data?.name ?? 'A member'} needs help`,
    })).error);
  }

  async resolveAlert(id: string) {
    fail((await this.sb.from('alerts').update({ resolved: true }).eq('id', id)).error);
  }
}
