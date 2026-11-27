// Captures the device location (Geolocation API) and battery (Battery Status API)
// and pushes throttled updates to the backend. A "simulation" source lets the
// presenter move themselves by clicking on the map and drag a battery slider,
// which is how geofence and low-battery alerts are demonstrated indoors.

import { useCallback, useEffect, useRef, useState } from 'react';
import { backend } from '../backend';
import { distanceMeters } from '../lib/geo';

export type Source = 'gps' | 'simulated';
export interface Position { lat: number; lng: number; accuracy: number | null }

interface BatteryManagerLike extends EventTarget { level: number; charging: boolean }

const MIN_MOVE_M = 5;
const HEARTBEAT_MS = 30_000;

export function useLocationTracker() {
  const [source, setSource] = useState<Source>('gps');
  const [sharing, setSharing] = useState(true);
  const [position, setPosition] = useState<Position | null>(null);
  const [battery, setBattery] = useState<{ level: number | null; charging: boolean | null }>({ level: null, charging: null });
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [lastSent, setLastSent] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const sentRef = useRef<{ pos: Position; level: number | null; charging: boolean | null; at: number } | null>(null);

  // --- GPS source -----------------------------------------------------
  useEffect(() => {
    if (source !== 'gps') return;
    if (!('geolocation' in navigator)) { setGpsError('Geolocation is not supported by this browser'); return; }
    const id = navigator.geolocation.watchPosition(
      p => { setGpsError(null); setPosition({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }); },
      err => setGpsError(err.code === err.PERMISSION_DENIED
        ? 'Location permission denied. Allow location access, or switch to Simulate and click on the map.'
        : `Could not get location: ${err.message}`),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [source]);

  // --- Battery source (real device) -----------------------------------
  useEffect(() => {
    if (source !== 'gps') return;
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> };
    if (!nav.getBattery) { setBattery({ level: null, charging: null }); return; }
    let bm: BatteryManagerLike | null = null;
    let cancelled = false;
    const read = () => { if (bm && !cancelled) setBattery({ level: Math.round(bm.level * 100), charging: bm.charging }); };
    nav.getBattery().then(b => {
      if (cancelled) return;
      bm = b; read();
      b.addEventListener('levelchange', read);
      b.addEventListener('chargingchange', read);
    }).catch(() => {});
    return () => { cancelled = true; bm?.removeEventListener('levelchange', read); bm?.removeEventListener('chargingchange', read); };
  }, [source]);

  // --- Push to backend (throttled) ------------------------------------
  const push = useCallback(async (force = false) => {
    if (!sharing || !position) return;
    const prev = sentRef.current;
    const moved = prev ? distanceMeters(prev.pos.lat, prev.pos.lng, position.lat, position.lng) : Infinity;
    const changed = !prev || moved >= MIN_MOVE_M || prev.level !== battery.level || prev.charging !== battery.charging;
    if (!force && !changed && Date.now() - prev!.at < HEARTBEAT_MS) return;
    sentRef.current = { pos: position, level: battery.level, charging: battery.charging, at: Date.now() };
    try {
      await backend.updateMyLocation({ ...position, battery_level: battery.level, charging: battery.charging });
      setLastSent(new Date().toISOString());
      setSendError(null);
    } catch (e) {
      setSendError((e as Error).message);
    }
  }, [sharing, position, battery]);

  useEffect(() => { push(); }, [push]);
  useEffect(() => {
    const t = setInterval(() => push(true), HEARTBEAT_MS);
    return () => clearInterval(t);
  }, [push]);

  const switchSource = (s: Source, fallback?: { lat: number; lng: number } | null) => {
    setSource(s);
    if (s === 'simulated') {
      setGpsError(null);
      if (fallback) setPosition(p => p ?? { lat: fallback.lat, lng: fallback.lng, accuracy: 5 });
      setBattery(b => ({ level: b.level ?? 80, charging: false }));
    }
  };

  /** Simulation: move to a clicked map point. */
  const setSimulatedPosition = (lat: number, lng: number) => {
    if (source === 'simulated') setPosition({ lat, lng, accuracy: 5 });
  };
  const setSimulatedBattery = (level: number) => {
    if (source === 'simulated') setBattery({ level, charging: false });
  };

  return {
    source, switchSource, sharing, setSharing, position, battery, gpsError, lastSent, sendError,
    setSimulatedPosition, setSimulatedBattery,
  };
}
