// Leaflet.js map: member markers, safe-zone circles, SOS highlighting.

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { AlertRecord, Geofence, Member } from '../types';
import { formatDistance, LOW_BATTERY_THRESHOLD, timeAgo } from '../lib/geo';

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
  const low = m.location?.battery_level != null && m.location.battery_level < LOW_BATTERY_THRESHOLD;
  return L.divIcon({
    className: '',
    iconSize: [44, 52],
    iconAnchor: [22, 52],
    popupAnchor: [0, -50],
    tooltipAnchor: [0, -54],
    html: `<div class="pin ${sos ? 'sos' : ''} ${stale ? 'stale' : ''} ${isMe ? 'me' : ''}">`
      + `<div class="marker" style="--c:${m.color}">${esc(initials(m.name))}</div>`
      + (low && !sos ? '<span class="m-badge" title="Low battery">!</span>' : '')
      + '</div>',
  });
}

// Label pinned to the top edge of a zone so it never covers the members inside it.
function zoneTag(z: Geofence) {
  const north: L.LatLngTuple = [z.lat + z.radius_m / 111_320, z.lng];
  return L.marker(north, {
    interactive: false,
    keyboard: false,
    icon: L.divIcon({ className: 'zone-tag', iconSize: [0, 0], html: `<span><i></i>${esc(z.name)} · ${formatDistance(z.radius_m)}</span>` }),
  });
}

const TILES = {
  light: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
  dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
};
const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

function popupHtml(m: Member, isMe: boolean, sos: boolean, zonesInside: string[]) {
  const l = m.location!;
  const batt = l.battery_level == null ? 'Unknown' : `${l.battery_level}%${l.charging ? ' (charging)' : ''}`;
  const low = l.battery_level != null && l.battery_level < LOW_BATTERY_THRESHOLD;
  return `<div class="popup">
    <div class="ph"><span class="dot" style="background:${m.color}"></span><span>${esc(m.name)}${isMe ? ' (you)' : ''}</span>${sos ? '<span class="badge danger">SOS</span>' : ''}</div>
    <table>
      <tr><td>Last update</td><td>${timeAgo(l.updated_at)}</td></tr>
      <tr><td>Battery</td><td${low ? ' class="danger"' : ''}>${batt}</td></tr>
      <tr><td>Accuracy</td><td>&plusmn;${l.accuracy ?? '?'} m</td></tr>
      <tr><td>Safe zone</td><td>${zonesInside.length ? esc(zonesInside.join(', ')) : 'Outside'}</td></tr>
    </table>
    <div class="coords">${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}</div>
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
    // OpenStreetMap data with CARTO basemap styling: free, no API key required.
    // The style follows the system light/dark theme.
    const mq = darkQuery();
    const tiles = L.tileLayer(mq.matches ? TILES.dark : TILES.light, {
      maxZoom: 20,
      subdomains: 'abcd',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }).addTo(map);
    const onTheme = (e: MediaQueryListEvent) => tiles.setUrl(e.matches ? TILES.dark : TILES.light);
    mq.addEventListener('change', onTheme);
    zonesLayerRef.current = L.layerGroup().addTo(map);
    map.on('click', e => clickRef.current(e.latlng.lat, e.latlng.lng));
    mapRef.current = map;
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(elRef.current!);
    return () => { mq.removeEventListener('change', onTheme); ro.disconnect(); map.remove(); mapRef.current = null; markersRef.current.clear(); fittedRef.current = false; };
  }, []);

  // safe zones
  useEffect(() => {
    const layer = zonesLayerRef.current!;
    layer.clearLayers();
    for (const z of geofences) {
      L.circle([z.lat, z.lng], { radius: z.radius_m, color: '#2f9e44', weight: 2, dashArray: '2 6', lineCap: 'round', fillColor: '#40c057', fillOpacity: 0.1, interactive: false })
        .addTo(layer);
      zoneTag(z).addTo(layer);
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
        mk = L.marker(ll, { zIndexOffset: isMe ? 500 : 0, riseOnHover: true }).addTo(map).bindPopup('')
          .bindTooltip('', { direction: 'top', className: 'name-tip' });
        markersRef.current.set(m.user_id, mk);
      }
      mk.setLatLng(ll);
      mk.setIcon(memberIcon(m, isMe, sos, stale));
      mk.setZIndexOffset(sos ? 1000 : isMe ? 500 : 0);
      mk.setPopupContent(popupHtml(m, isMe, sos, inside));
      mk.setTooltipContent(esc(m.name) + (isMe ? ' (you)' : ''));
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
      draftRef.current = L.circle([draftZone.lat, draftZone.lng], { radius: draftZone.radius_m, color: '#3355e0', weight: 2, dashArray: '6 6', fillColor: '#5b7cff', fillOpacity: 0.12, interactive: false }).addTo(mapRef.current);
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
