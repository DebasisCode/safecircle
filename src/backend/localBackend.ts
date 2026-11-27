// Offline demo backend. Data lives in localStorage (shared by every tab of this
// browser) and changes are broadcast to other tabs through BroadcastChannel, so
// two tabs logged in as different users behave like two real devices.
// The session is kept in sessionStorage, which is per-tab.

import type { AlertRecord, AlertType, Geofence, Group, GroupSnapshot, LocationRecord, LocationUpdate, Profile, Role } from '../types';
import { crossedLowBattery, geofenceTransition, isInside, LOW_BATTERY_THRESHOLD } from '../lib/geo';
import { makeInviteCode, pickColor, type Backend } from './Backend';

interface StoredUser extends Profile { passwordHash: string }
interface Membership { group_id: string; user_id: string; role: Role; joined_at: string }
interface Db {
  users: StoredUser[];
  groups: Group[];
  members: Membership[];
  locations: LocationRecord[];
  geofences: Geofence[];
  geofenceStates: { geofence_id: string; user_id: string; inside: boolean }[];
  alerts: AlertRecord[];
}

const DB_KEY = 'safecircle-db-v1';
const SESSION_KEY = 'safecircle-session';
const empty = (): Db => ({ users: [], groups: [], members: [], locations: [], geofences: [], geofenceStates: [], alerts: [] });

async function hash(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

export class LocalBackend implements Backend {
  readonly mode = 'local' as const;
  private channel = new BroadcastChannel('safecircle');
  private listeners = new Set<() => void>();

  constructor() {
    this.channel.onmessage = () => this.listeners.forEach(l => l());
    window.addEventListener('storage', e => { if (e.key === DB_KEY) this.listeners.forEach(l => l()); });
  }

  private read(): Db {
    try { return { ...empty(), ...JSON.parse(localStorage.getItem(DB_KEY) || '{}') }; } catch { return empty(); }
  }
  private write(db: Db) {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
    this.channel.postMessage('changed');
    this.listeners.forEach(l => l());
  }
  private uid(): string {
    const id = sessionStorage.getItem(SESSION_KEY);
    if (!id) throw new Error('Not signed in');
    return id;
  }
  private assertMember(db: Db, groupId: string) {
    if (!db.members.some(m => m.group_id === groupId && m.user_id === this.uid())) throw new Error('Access denied: not a member of this group');
  }
  private toProfile(u: StoredUser): Profile { return { id: u.id, name: u.name, email: u.email, color: u.color }; }

  async getCurrentUser() {
    const id = sessionStorage.getItem(SESSION_KEY);
    const u = id ? this.read().users.find(x => x.id === id) : undefined;
    return u ? this.toProfile(u) : null;
  }

  async signUp(email: string, password: string, name: string) {
    email = email.trim().toLowerCase();
    if (password.length < 6) throw new Error('Password must be at least 6 characters');
    const db = this.read();
    if (db.users.some(u => u.email === email)) throw new Error('An account with this email already exists');
    const id = uuid();
    const user: StoredUser = { id, email, name: name.trim() || email.split('@')[0], color: pickColor(id), passwordHash: await hash(password) };
    db.users.push(user);
    this.write(db);
    sessionStorage.setItem(SESSION_KEY, id);
    return this.toProfile(user);
  }

  async signIn(email: string, password: string) {
    const db = this.read();
    const u = db.users.find(x => x.email === email.trim().toLowerCase());
    if (!u || u.passwordHash !== (await hash(password))) throw new Error('Invalid email or password');
    sessionStorage.setItem(SESSION_KEY, u.id);
    return this.toProfile(u);
  }

  async signOut() { sessionStorage.removeItem(SESSION_KEY); }

  async listMyGroups() {
    const db = this.read(); const me = this.uid();
    const ids = new Set(db.members.filter(m => m.user_id === me).map(m => m.group_id));
    return db.groups.filter(g => ids.has(g.id));
  }

  async createGroup(name: string) {
    const db = this.read(); const me = this.uid();
    const g: Group = { id: uuid(), name: name.trim(), invite_code: makeInviteCode(), created_by: me, created_at: now() };
    db.groups.push(g);
    db.members.push({ group_id: g.id, user_id: me, role: 'admin', joined_at: now() });
    this.write(db);
    return g;
  }

  async joinGroup(code: string) {
    const db = this.read(); const me = this.uid();
    const g = db.groups.find(x => x.invite_code === code.trim().toUpperCase());
    if (!g) throw new Error('No group found with that invite code');
    if (!db.members.some(m => m.group_id === g.id && m.user_id === me)) {
      db.members.push({ group_id: g.id, user_id: me, role: 'member', joined_at: now() });
      this.write(db);
    }
    return g;
  }

  async leaveGroup(groupId: string) {
    const db = this.read(); const me = this.uid();
    db.members = db.members.filter(m => !(m.group_id === groupId && m.user_id === me));
    this.write(db);
  }

  async loadGroup(groupId: string): Promise<GroupSnapshot> {
    const db = this.read();
    this.assertMember(db, groupId);
    const group = db.groups.find(g => g.id === groupId)!;
    const members = db.members.filter(m => m.group_id === groupId).map(m => {
      const u = db.users.find(x => x.id === m.user_id);
      return {
        user_id: m.user_id, role: m.role,
        name: u?.name ?? 'Unknown', color: u?.color ?? '#64748b',
        location: db.locations.find(l => l.user_id === m.user_id) ?? null,
      };
    });
    return {
      group,
      members,
      geofences: db.geofences.filter(f => f.group_id === groupId),
      alerts: db.alerts.filter(a => a.group_id === groupId).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100),
    };
  }

  subscribeGroup(_groupId: string, onChange: () => void) {
    this.listeners.add(onChange);
    return () => { this.listeners.delete(onChange); };
  }

  private pushAlert(db: Db, a: { group_id: string; user_id: string; type: AlertType; message: string; lat: number | null; lng: number | null; geofence_id?: string | null }) {
    db.alerts.push({ id: uuid(), geofence_id: null, resolved: false, created_at: now(), ...a });
  }

  async updateMyLocation(u: LocationUpdate) {
    const db = this.read(); const me = this.uid();
    const prev = db.locations.find(l => l.user_id === me);
    const rec: LocationRecord = { user_id: me, ...u, updated_at: now() };
    db.locations = db.locations.filter(l => l.user_id !== me).concat(rec);

    // Safety logic layer (mirrors the SQL trigger in supabase/schema.sql)
    const name = db.users.find(x => x.id === me)?.name ?? 'Member';
    const myGroups = db.members.filter(m => m.user_id === me).map(m => m.group_id);
    for (const gid of myGroups) {
      for (const f of db.geofences.filter(x => x.group_id === gid)) {
        const inside = isInside(f, u.lat, u.lng);
        const st = db.geofenceStates.find(s => s.geofence_id === f.id && s.user_id === me);
        // No stored state yet (zone is new): derive it from the previous location, if any
        const prevInside = st?.inside ?? (prev ? isInside(f, prev.lat, prev.lng) : undefined);
        const t = geofenceTransition(prevInside, inside);
        if (st) st.inside = inside; else db.geofenceStates.push({ geofence_id: f.id, user_id: me, inside });
        if (t) this.pushAlert(db, { group_id: gid, user_id: me, type: t, geofence_id: f.id, lat: u.lat, lng: u.lng,
          message: t === 'enter' ? `${name} entered ${f.name}` : `${name} left ${f.name}` });
      }
      if (crossedLowBattery(prev?.battery_level, u.battery_level)) {
        this.pushAlert(db, { group_id: gid, user_id: me, type: 'low_battery', lat: u.lat, lng: u.lng,
          message: `${name}'s battery is low (${u.battery_level}% < ${LOW_BATTERY_THRESHOLD}%)` });
      }
    }
    this.write(db);
  }

  async addGeofence(groupId: string, name: string, lat: number, lng: number, radius_m: number) {
    const db = this.read();
    this.assertMember(db, groupId);
    db.geofences.push({ id: uuid(), group_id: groupId, name: name.trim(), lat, lng, radius_m, created_by: this.uid(), created_at: now() });
    this.write(db);
  }

  async deleteGeofence(id: string) {
    const db = this.read();
    const f = db.geofences.find(x => x.id === id);
    if (!f) return;
    this.assertMember(db, f.group_id);
    db.geofences = db.geofences.filter(x => x.id !== id);
    db.geofenceStates = db.geofenceStates.filter(s => s.geofence_id !== id);
    this.write(db);
  }

  async sendSOS(groupId: string, lat: number | null, lng: number | null) {
    const db = this.read(); const me = this.uid();
    this.assertMember(db, groupId);
    const name = db.users.find(x => x.id === me)?.name ?? 'Member';
    this.pushAlert(db, { group_id: groupId, user_id: me, type: 'sos', lat, lng, message: `SOS! ${name} needs help` });
    this.write(db);
  }

  async resolveAlert(id: string) {
    const db = this.read();
    const a = db.alerts.find(x => x.id === id);
    if (!a) return;
    this.assertMember(db, a.group_id);
    a.resolved = true;
    this.write(db);
  }
}
