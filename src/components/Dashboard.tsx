import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { backend } from '../backend';
import type { AlertRecord, GroupSnapshot, Profile } from '../types';
import { distanceMeters, formatDistance, LOW_BATTERY_THRESHOLD, timeAgo } from '../lib/geo';
import { useLocationTracker } from '../hooks/useLocationTracker';
import MapView, { type DraftZone, type FocusTarget } from './MapView';
import ModeBadge from './ModeBadge';

interface Props { user: Profile; groupId: string; onSwitchGroup: () => void; onLogout: () => void }
type Tab = 'members' | 'zones' | 'alerts';
interface Toast { id: string; alert: AlertRecord }

const ALERT_ICON: Record<AlertRecord['type'], string> = { sos: '🚨', enter: '🟢', exit: '🟠', low_battery: '🪫' };
const ALERT_LABEL: Record<AlertRecord['type'], string> = { sos: 'SOS', enter: 'Entered zone', exit: 'Left zone', low_battery: 'Low battery' };

function beep(urgent: boolean) {
  try {
    const ctx = new AudioContext();
    const notes = urgent ? [880, 660, 880, 660] : [660];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.15, ctx.currentTime + i * 0.25);
      o.start(ctx.currentTime + i * 0.25); o.stop(ctx.currentTime + i * 0.25 + 0.2);
    });
  } catch { /* audio not allowed yet */ }
}

export default function Dashboard({ user, groupId, onSwitchGroup, onLogout }: Props) {
  const [snap, setSnap] = useState<GroupSnapshot | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('members');
  const [focus, setFocus] = useState<FocusTarget | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState<DraftZone | null>(null);
  const [draftName, setDraftName] = useState('');
  const [sosConfirm, setSosConfirm] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(
    'Notification' in window ? Notification.permission : 'unsupported');
  const [, setTick] = useState(0);
  const seenAlerts = useRef<Set<string> | null>(null);

  const tracker = useLocationTracker();

  // ---- data loading + realtime ----------------------------------------
  const reload = useCallback(async () => {
    try {
      const s = await backend.loadGroup(groupId);
      setSnap(s);
      setError('');
      // detect newly arrived alerts
      if (seenAlerts.current === null) {
        seenAlerts.current = new Set(s.alerts.map(a => a.id));
      } else {
        const fresh = s.alerts.filter(a => !seenAlerts.current!.has(a.id));
        fresh.forEach(a => seenAlerts.current!.add(a.id));
        if (fresh.length) notify(fresh);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [groupId]);

  useEffect(() => {
    reload();
    let t: ReturnType<typeof setTimeout> | undefined;
    const unsub = backend.subscribeGroup(groupId, () => { clearTimeout(t); t = setTimeout(reload, 120); });
    const tick = setInterval(() => setTick(x => x + 1), 15_000); // refresh "x min ago" labels
    return () => { unsub(); clearTimeout(t); clearInterval(tick); };
  }, [groupId, reload]);

  function notify(alerts: AlertRecord[]) {
    const ordered = [...alerts].reverse();
    setToasts(ts => [...ts, ...ordered.map(a => ({ id: a.id, alert: a }))].slice(-5));
    ordered.forEach(a => setTimeout(() => setToasts(ts => ts.filter(t => t.id !== a.id)), a.type === 'sos' ? 15000 : 7000));
    const others = ordered.filter(a => a.user_id !== user.id);
    if (others.length) beep(others.some(a => a.type === 'sos'));
    if ('Notification' in window && Notification.permission === 'granted') {
      for (const a of others) {
        try { new Notification(a.type === 'sos' ? '🚨 SOS ALERT' : `SafeCircle: ${ALERT_LABEL[a.type]}`, { body: a.message, tag: a.id, requireInteraction: a.type === 'sos' }); } catch { /* ignore */ }
      }
    }
  }

  // ---- derived data ---------------------------------------------------
  const members = snap?.members ?? [];
  const geofences = snap?.geofences ?? [];
  const alerts = snap?.alerts ?? [];
  const activeSos = useMemo(() => alerts.filter(a => a.type === 'sos' && !a.resolved), [alerts]);
  const nameOf = (id: string) => members.find(m => m.user_id === id)?.name ?? 'Member';
  const myPos = tracker.position;

  const zonesFor = (lat: number, lng: number) =>
    geofences.filter(z => distanceMeters(z.lat, z.lng, lat, lng) <= z.radius_m).map(z => z.name);

  // ---- map clicks -----------------------------------------------------
  const onMapClick = (lat: number, lng: number) => {
    if (placing) { setDraft(d => ({ lat, lng, radius_m: d?.radius_m ?? 200 })); return; }
    if (tracker.source === 'simulated') tracker.setSimulatedPosition(lat, lng);
  };
  const clickHint = placing
    ? (draft ? 'Click again to move the zone centre. Adjust radius in the panel.' : 'Click on the map to place the safe-zone centre')
    : tracker.source === 'simulated' ? 'Simulation: click anywhere on the map to move yourself' : null;

  // ---- actions --------------------------------------------------------
  const act = async (fn: () => Promise<void>) => {
    try { await fn(); await reload(); } catch (e) { setError((e as Error).message); }
  };

  const saveZone = (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    act(async () => {
      await backend.addGeofence(groupId, draftName || 'Safe zone', draft.lat, draft.lng, draft.radius_m);
      setPlacing(false); setDraft(null); setDraftName('');
    });
  };

  const sendSOS = () => act(async () => {
    setSosConfirm(false);
    await backend.sendSOS(groupId, myPos?.lat ?? null, myPos?.lng ?? null);
  });

  const askNotif = async () => {
    if ('Notification' in window) setNotifPerm(await Notification.requestPermission());
  };

  const copyCode = async () => {
    if (!snap) return;
    try { await navigator.clipboard.writeText(snap.group.invite_code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ }
  };

  const leave = () => {
    if (confirm(`Leave the circle "${snap?.group.name}"? Members will no longer see your location.`)) {
      act(async () => { await backend.leaveGroup(groupId); onSwitchGroup(); });
    }
  };

  if (!snap) {
    return <div className="center-screen">{error ? <div className="card"><div className="error">{error}</div><button className="btn" onClick={onSwitchGroup}>Back</button></div> : <div className="spinner" />}</div>;
  }

  return (
    <div className="dash">
      <header className="topbar">
        <div className="brand">🛡️ SafeCircle</div>
        <button className="btn ghost group-switch" onClick={onSwitchGroup} title="Switch circle">👨‍👩‍👧 {snap.group.name} ▾</button>
        <button className="invite" onClick={copyCode} title="Share this code so others can join">Invite code: <b>{snap.group.invite_code}</b> {copied ? '✓' : '⧉'}</button>
        <div className="spacer" />
        {notifPerm === 'default' && <button className="btn ghost" onClick={askNotif}>🔔 Enable notifications</button>}
        <span className="user-chip"><span className="dot" style={{ background: user.color }} />{user.name}</span>
        <button className="btn ghost" onClick={onLogout}>Sign out</button>
      </header>

      {activeSos.length > 0 && (
        <div className="sos-banner">
          {activeSos.map(a => (
            <div key={a.id} className="sos-row">
              <span className="sos-pulse">🚨</span>
              <b>{a.user_id === user.id ? 'You sent an SOS' : `${nameOf(a.user_id)} sent an SOS`}</b>
              <span>· {timeAgo(a.created_at)}{a.lat != null ? ` · ${a.lat.toFixed(5)}, ${a.lng!.toFixed(5)}` : ' · location unavailable'}</span>
              <div className="spacer" />
              {a.lat != null && <button className="btn small white" onClick={() => setFocus({ lat: a.lat!, lng: a.lng!, ts: Date.now() })}>Locate</button>}
              {a.lat != null && <a className="btn small white" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${a.lat},${a.lng}`}>Directions</a>}
              <button className="btn small white" onClick={() => act(() => backend.resolveAlert(a.id))}>Mark safe</button>
            </div>
          ))}
        </div>
      )}

      <div className="dash-body">
        <aside className="sidebar">
          {/* My device panel */}
          <section className="card device">
            <div className="row">
              <h3>My device</h3>
              <label className="switch" title="Pause or resume sharing your location">
                <input type="checkbox" checked={tracker.sharing} onChange={e => tracker.setSharing(e.target.checked)} />
                <span>{tracker.sharing ? 'Sharing' : 'Paused'}</span>
              </label>
            </div>
            <div className="seg">
              <button className={tracker.source === 'gps' ? 'active' : ''} onClick={() => tracker.switchSource('gps')}>📡 Real GPS</button>
              <button className={tracker.source === 'simulated' ? 'active' : ''} onClick={() => tracker.switchSource('simulated', members.find(m => m.user_id === user.id)?.location)}>🧪 Simulate</button>
            </div>
            {tracker.gpsError && <div className="warn small">{tracker.gpsError}</div>}
            <div className="small muted">
              {myPos ? <>📍 {myPos.lat.toFixed(5)}, {myPos.lng.toFixed(5)} (±{myPos.accuracy ?? '?'} m)</> : 'Waiting for location…'}<br />
              🔋 {tracker.battery.level == null ? 'Battery API not supported' : `${tracker.battery.level}%${tracker.battery.charging ? ' ⚡ charging' : ''}`}<br />
              ⬆️ Last sync: {timeAgo(tracker.lastSent)}
              {myPos && zonesFor(myPos.lat, myPos.lng).length > 0 && <><br />🟢 Inside: {zonesFor(myPos.lat, myPos.lng).join(', ')}</>}
            </div>
            {tracker.source === 'simulated' && (
              <label className="small">Battery: {tracker.battery.level}%
                <input type="range" min={1} max={100} value={tracker.battery.level ?? 80}
                  onChange={e => tracker.setSimulatedBattery(Number(e.target.value))} />
              </label>
            )}
            {tracker.sendError && <div className="error small">{tracker.sendError}</div>}
          </section>

          <div className="tabs">
            <button className={tab === 'members' ? 'active' : ''} onClick={() => setTab('members')}>Members ({members.length})</button>
            <button className={tab === 'zones' ? 'active' : ''} onClick={() => setTab('zones')}>Safe zones ({geofences.length})</button>
            <button className={tab === 'alerts' ? 'active' : ''} onClick={() => setTab('alerts')}>Alerts {activeSos.length > 0 && <span className="pill red">{activeSos.length}</span>}</button>
          </div>

          <div className="panel">
            {tab === 'members' && members.map(m => {
              const l = m.location;
              const isMe = m.user_id === user.id;
              const sos = activeSos.some(a => a.user_id === m.user_id);
              const inside = l ? zonesFor(l.lat, l.lng) : [];
              const lowBatt = l?.battery_level != null && l.battery_level < LOW_BATTERY_THRESHOLD;
              return (
                <button key={m.user_id} className={`list-item ${sos ? 'sos' : ''}`} disabled={!l}
                  onClick={() => l && setFocus({ lat: l.lat, lng: l.lng, ts: Date.now() })}>
                  <span className="avatar" style={{ background: m.color }}>{m.name.slice(0, 1).toUpperCase()}</span>
                  <div className="grow">
                    <div className="title">{m.name}{isMe && ' (you)'} {m.role === 'admin' && <span className="pill">admin</span>} {sos && <span className="pill red">SOS</span>}</div>
                    <div className="small muted">
                      {l ? <>
                        {timeAgo(l.updated_at)}
                        {l.battery_level != null && <> · <span className={lowBatt ? 'danger' : ''}>🔋 {l.battery_level}%{l.charging ? '⚡' : ''}</span></>}
                        {!isMe && myPos && <> · {formatDistance(distanceMeters(myPos.lat, myPos.lng, l.lat, l.lng))} away</>}
                        <br />{inside.length ? `🟢 In ${inside.join(', ')}` : '⚪ Outside safe zones'}
                      </> : 'No location shared yet'}
                    </div>
                  </div>
                </button>
              );
            })}

            {tab === 'zones' && <>
              {!placing && <button className="btn primary block" onClick={() => { setPlacing(true); setDraft(null); }}>＋ Add safe zone</button>}
              {placing && (
                <form className="card zone-form" onSubmit={saveZone}>
                  <h4>New safe zone</h4>
                  <input value={draftName} onChange={e => setDraftName(e.target.value)} placeholder="Name (Home, School, Coaching…)" required />
                  <label className="small">Radius: {draft?.radius_m ?? 200} m
                    <input type="range" min={50} max={2000} step={25} value={draft?.radius_m ?? 200}
                      onChange={e => setDraft(d => d ? { ...d, radius_m: Number(e.target.value) } : d)} disabled={!draft} />
                  </label>
                  {!draft && <div className="small muted">👆 Click on the map to place the centre{myPos && <>, or <a href="#" onClick={e => { e.preventDefault(); setDraft({ lat: myPos.lat, lng: myPos.lng, radius_m: 200 }); }}>use my location</a></>}.</div>}
                  <div className="row gap">
                    <button className="btn primary" disabled={!draft}>Save zone</button>
                    <button type="button" className="btn" onClick={() => { setPlacing(false); setDraft(null); }}>Cancel</button>
                  </div>
                </form>
              )}
              {geofences.length === 0 && !placing && <div className="empty">No safe zones yet. Add Home, School or Office to get entry/exit alerts.</div>}
              {geofences.map(z => {
                const inside = members.filter(m => m.location && distanceMeters(z.lat, z.lng, m.location.lat, m.location.lng) <= z.radius_m);
                return (
                  <div key={z.id} className="list-item">
                    <span className="avatar zone">🟢</span>
                    <div className="grow" onClick={() => setFocus({ lat: z.lat, lng: z.lng, ts: Date.now() })} style={{ cursor: 'pointer' }}>
                      <div className="title">{z.name}</div>
                      <div className="small muted">Radius {formatDistance(z.radius_m)} · {inside.length ? `Inside: ${inside.map(m => m.name).join(', ')}` : 'Nobody inside'}</div>
                    </div>
                    <button className="icon-btn" title="Delete zone" onClick={() => confirm(`Delete safe zone "${z.name}"?`) && act(() => backend.deleteGeofence(z.id))}>🗑</button>
                  </div>
                );
              })}
            </>}

            {tab === 'alerts' && <>
              {alerts.length === 0 && <div className="empty">No alerts yet. Geofence entries/exits, SOS and low-battery events will appear here.</div>}
              {alerts.map(a => (
                <div key={a.id} className={`list-item alert-${a.type} ${a.resolved ? 'resolved' : ''}`}
                  onClick={() => a.lat != null && setFocus({ lat: a.lat, lng: a.lng!, ts: Date.now() })}>
                  <span className="avatar plain">{ALERT_ICON[a.type]}</span>
                  <div className="grow">
                    <div className="title">{a.message}</div>
                    <div className="small muted">{ALERT_LABEL[a.type]} · {new Date(a.created_at).toLocaleString()}{a.type === 'sos' && (a.resolved ? ' · ✅ resolved' : ' · ACTIVE')}</div>
                  </div>
                </div>
              ))}
            </>}
          </div>

          <div className="sidebar-foot">
            <ModeBadge />
            <button className="link danger" onClick={leave}>Leave this circle</button>
          </div>
        </aside>

        <main className="map-area">
          <MapView members={members} geofences={geofences} activeSos={activeSos} myId={user.id}
            focus={focus} draftZone={draft} clickHint={clickHint} onMapClick={onMapClick} />
          <button className="sos-button" onClick={() => setSosConfirm(true)} title="Send SOS to everyone in this circle">SOS</button>
          {myPos && <button className="locate-btn" title="Centre on me" onClick={() => setFocus({ lat: myPos.lat, lng: myPos.lng, ts: Date.now() })}>◎</button>}
        </main>
      </div>

      {error && <div className="toast error-toast" onClick={() => setError('')}>⚠️ {error}</div>}

      <div className="toasts">
        {toasts.map(t => (
          <div key={t.id} className={`toast alert-${t.alert.type}`} onClick={() => { if (t.alert.lat != null) setFocus({ lat: t.alert.lat, lng: t.alert.lng!, ts: Date.now() }); setToasts(ts => ts.filter(x => x.id !== t.id)); }}>
            <span className="toast-icon">{ALERT_ICON[t.alert.type]}</span>
            <div><b>{ALERT_LABEL[t.alert.type]}</b><div>{t.alert.message}</div></div>
          </div>
        ))}
      </div>

      {sosConfirm && (
        <div className="modal-backdrop" onClick={() => setSosConfirm(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="sos-big">🚨</div>
            <h2>Send SOS alert?</h2>
            <p>All {members.length - 1} other member(s) of <b>{snap.group.name}</b> will immediately receive an emergency alert with your {myPos ? 'current location' : 'last known status (location unavailable)'}.</p>
            <div className="row gap center">
              <button className="btn danger big" onClick={sendSOS}>Send SOS now</button>
              <button className="btn big" onClick={() => setSosConfirm(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
