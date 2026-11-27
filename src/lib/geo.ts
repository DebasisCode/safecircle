// Geospatial helpers and the safety-logic layer (geofence evaluation + low-battery check).
// The same rules are implemented server-side in supabase/schema.sql (trigger
// `evaluate_location_update`) so that both backends behave identically.

export const LOW_BATTERY_THRESHOLD = 20; // percent

const EARTH_RADIUS_M = 6_371_000;
const toRad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance between two coordinates in metres (haversine formula). */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface CircleZone {
  lat: number;
  lng: number;
  radius_m: number;
}

export function isInside(zone: CircleZone, lat: number, lng: number): boolean {
  return distanceMeters(zone.lat, zone.lng, lat, lng) <= zone.radius_m;
}

export type Transition = 'enter' | 'exit' | null;

/**
 * State comparison for entry/exit detection.
 * `previous` is the stored boundary state (undefined = never evaluated before).
 * The first evaluation only records state and never fires, so a member who is
 * already inside a zone when it is created does not generate a spurious alert.
 */
export function geofenceTransition(previous: boolean | undefined, current: boolean): Transition {
  if (previous === undefined || previous === current) return null;
  return current ? 'enter' : 'exit';
}

/** Low-battery alert fires only when the level crosses below the threshold. */
export function crossedLowBattery(previous: number | null | undefined, current: number | null): boolean {
  if (current == null) return false;
  if (current >= LOW_BATTERY_THRESHOLD) return false;
  return previous == null || previous >= LOW_BATTERY_THRESHOLD;
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString();
}

export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}
