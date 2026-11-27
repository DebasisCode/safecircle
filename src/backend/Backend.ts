import type { Group, GroupSnapshot, LocationUpdate, Profile } from '../types';

/**
 * Data-access contract used by the UI. Two implementations exist:
 *  - SupabaseBackend: Supabase Auth + PostgreSQL (RLS) + Realtime (production design)
 *  - LocalBackend:    in-browser store synchronised across tabs (offline demo mode)
 */
export interface Backend {
  readonly mode: 'supabase' | 'local';

  getCurrentUser(): Promise<Profile | null>;
  signUp(email: string, password: string, name: string): Promise<Profile>;
  signIn(email: string, password: string): Promise<Profile>;
  signOut(): Promise<void>;

  listMyGroups(): Promise<Group[]>;
  createGroup(name: string): Promise<Group>;
  joinGroup(inviteCode: string): Promise<Group>;
  leaveGroup(groupId: string): Promise<void>;

  loadGroup(groupId: string): Promise<GroupSnapshot>;
  /** Calls `onChange` whenever data visible in this group changes. Returns an unsubscribe fn. */
  subscribeGroup(groupId: string, onChange: () => void): () => void;

  updateMyLocation(update: LocationUpdate): Promise<void>;

  addGeofence(groupId: string, name: string, lat: number, lng: number, radius_m: number): Promise<void>;
  deleteGeofence(id: string): Promise<void>;

  sendSOS(groupId: string, lat: number | null, lng: number | null): Promise<void>;
  resolveAlert(id: string): Promise<void>;
}

export const MEMBER_COLORS = ['#2563eb', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#db2777', '#ca8a04', '#4f46e5'];

export function pickColor(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return MEMBER_COLORS[h % MEMBER_COLORS.length];
}

export function makeInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}
