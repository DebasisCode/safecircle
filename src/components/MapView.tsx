// Leaflet.js map: member markers, safe-zone circles, SOS highlighting.

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { AlertRecord, Geofence, Member } from '../types';
import { timeAgo } from '../lib/geo';

export interface FocusTarget { lat: number; lng: number; ts: number }
export interface DraftZone { lat: number; lng: number; radius_m: number }

interface Props {
  members: Member[];
  geofences: Geofence[];
  activeSos: AlertRecord[];
  myId: string;
  focus: FocusTarget | null;
  draftZone: DraftZone | null;
  clickHint: string | null;
  onMapClick: (lat: number, lng: number) => void;
}

const DEFAULT_CENTER: L.LatLngTuple = [28.6692, 77.2535]; // Shastri Park, New Delhi

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]!.toUpperCase()).join('') || '?';
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function memberIcon(m: Member, isMe: boolean, sos: boolean, stale: boolean) {
  return L.divIcon({
    className: '',
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    popupAnchor: [0, -20],
    html: `<div class="marker ${sos ? 'sos' : ''} ${stale ? 'stale' : ''} ${isMe ? 'me' : ''}" style="--c:${m.color}">${esc(initials(m.name))}</div>`,
  });
}

function popupHtml(m: Member, isMe: boolean, sos: boolean, zonesInside: string[]) {
  const l = m.location!;
  const batt = l.battery_level == null ? 'unknown' : `${l.battery_level}%${l.charging ? ' ⚡' : ''}`;
  return `<div class="popup">
    <b>${esc(m.name)}${isMe ? ' (you)' : ''}</b>${sos ? ' <span class="pill red">SOS</span>' : ''}<br/>
    🕒 ${timeAgo(l.updated_at)}<br/>
    🔋 ${batt}<br/>
    🎯 ±${l.accuracy ?? '?'} m<br/>
    📍 ${zonesInside.length ? esc(zonesInside.join(', ')) : 'Outside safe zones'}<br/>
    <span class="muted small">${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}</span>
  </div>`;
}

export default function MapView({ members, geofences, activeSos, myId, focus, draftZone, clickHint, onMapClick }: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef(new Map<string, L.Marker>());
  const zonesLayerRef = useRef<L.LayerGroup | null>(null);
  const draftRef = useRef<L.Circle | null>(null);
  const fittedRef = useRef(false);
  const clickRef = useRef(onMapClick);
  clickRef.current = onMapClick;

  // init
  useEffect(() => {
    const map = L.map(elRef.current!, { zoomControl: true }).setView(DEFAULT_CENTER, 14);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    zonesLayerRef.current = L.layerGroup().addTo(map);
    map.on('click', e => clickRef.current(e.latlng.lat, e.latlng.lng));
    mapRef.current = map;
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(elRef.current!);
    return () => { ro.disconnect(); map.remove(); mapRef.current = null; markersRef.current.clear(); fittedRef.current = false; };
  }, []);

  // safe zones
  useEffect(() => {
    const layer = zonesLayerRef.current!;
    layer.clearLayers();
    for (const z of geofences) {
      L.circle([z.lat, z.lng], { radius: z.radius_m, color: '#16a34a', weight: 2, fillColor: '#22c55e', fillOpacity: 0.12, interactive: false })
        .addTo(layer)
        .bindTooltip(`🟢 ${z.name} (${Math.round(z.radius_m)} m)`, { permanent: true, direction: 'center', className: 'zone-label' });
    }
  }, [geofences]);

  // markers (updated in place so open popups survive realtime refreshes)
  useEffect(() => {
    const map = mapRef.current!;
    const sosUsers = new Set(activeSos.map(a => a.user_id));
    const seen = new Set<string>();
    for (const m of members) {
      if (!m.location) continue;
      seen.add(m.user_id);
      const isMe = m.user_id === myId;
      const sos = sosUsers.has(m.user_id);
      const stale = Date.now() - new Date(m.location.updated_at).getTime() > 5 * 60_000;
      const inside = geofences.filter(z => map.distance([z.lat, z.lng], [m.location!.lat, m.location!.lng]) <= z.radius_m).map(z => z.name);
      const ll: L.LatLngTuple = [m.location.lat, m.location.lng];
      let mk = markersRef.current.get(m.user_id);
      if (!mk) {
        mk = L.marker(ll, { zIndexOffset: isMe ? 500 : 0 }).addTo(map).bindPopup('');
        markersRef.current.set(m.user_id, mk);
      }
      mk.setLatLng(ll);
      mk.setIcon(memberIcon(m, isMe, sos, stale));
      mk.setZIndexOffset(sos ? 1000 : isMe ? 500 : 0);
      mk.setPopupContent(popupHtml(m, isMe, sos, inside));
    }
    for (const [id, mk] of markersRef.current) {
      if (!seen.has(id)) { mk.remove(); markersRef.current.delete(id); }
    }
    if (!fittedRef.current && seen.size > 0) {
      const pts = members.filter(m => m.location).map(m => [m.location!.lat, m.location!.lng] as L.LatLngTuple);
      if (pts.length === 1) map.setView(pts[0], 16); else map.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 16 });
      fittedRef.current = true;
    }
  }, [members, geofences, activeSos, myId]);

  // fly to a focus target
  useEffect(() => {
    if (focus && mapRef.current) mapRef.current.flyTo([focus.lat, focus.lng], Math.max(mapRef.current.getZoom(), 16), { duration: 0.8 });
  }, [focus]);

  // draft zone preview
  useEffect(() => {
    draftRef.current?.remove();
    draftRef.current = null;
    if (draftZone && mapRef.current) {
      draftRef.current = L.circle([draftZone.lat, draftZone.lng], { radius: draftZone.radius_m, color: '#2563eb', dashArray: '6 6', fillOpacity: 0.1, interactive: false }).addTo(mapRef.current);
    }
  }, [draftZone]);

  return (
    <div className={`map-wrap ${clickHint ? 'crosshair' : ''}`}>
      {/* className must stay constant: Leaflet adds its own classes to this element */}
      <div ref={elRef} className="map" />
      {clickHint && <div className="map-hint">{clickHint}</div>}
    </div>
  );
}
