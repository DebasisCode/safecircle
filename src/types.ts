// Core data structures shared by the UI, the safety logic and both backends.

export interface Profile {
  id: string;
  name: string;
  email: string;
  color: string;
}

export interface Group {
  id: string;
  name: string;
  invite_code: string;
  created_by: string;
  created_at: string;
}

export type Role = 'admin' | 'member';

export interface LocationRecord {
  user_id: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  battery_level: number | null; // 0..100
  charging: boolean | null;
  updated_at: string;
}

export interface Member {
  user_id: string;
  role: Role;
  name: string;
  color: string;
  location: LocationRecord | null;
}

export interface Geofence {
  id: string;
  group_id: string;
  name: string;
  lat: number;
  lng: number;
  radius_m: number;
  created_by: string;
  created_at: string;
}

export type AlertType = 'sos' | 'enter' | 'exit' | 'low_battery';

export interface AlertRecord {
  id: string;
  group_id: string;
  user_id: string;
  type: AlertType;
  message: string;
  lat: number | null;
  lng: number | null;
  geofence_id: string | null;
  resolved: boolean;
  created_at: string;
}

export interface GroupSnapshot {
  group: Group;
  members: Member[];
  geofences: Geofence[];
  alerts: AlertRecord[];
}

export interface LocationUpdate {
  lat: number;
  lng: number;
  accuracy: number | null;
  battery_level: number | null;
  charging: boolean | null;
}
