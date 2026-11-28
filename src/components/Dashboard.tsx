import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Bell, BellRing, Check, ChevronDown, Clock, Copy, Crosshair, LocateFixed, LogIn, LogOut, MapPin, MousePointerClick,
  Navigation, Pause, Plus, Radar, Satellite, Share2, ShieldCheck, Siren, Trash, UserPlus, Users, BatteryLow, X, type LucideIcon,
} from 'lucide-react';
import { backend } from '../backend';
import type { AlertRecord, AlertType, GroupSnapshot, Profile } from '../types';
import { distanceMeters, formatDistance, timeAgo } from '../lib/geo';
import { useLocationTracker } from '../hooks/useLocationTracker';
import MapView, { type DraftZone, type FocusTarget } from './MapView';
import { Avatar, BatteryInfo, Brand, ConfirmDialog, Modal, ModeBadge, type ConfirmOptions } from './ui';

interface Props { user: Profile; groupId: string; onSwitchGroup: () => void; onLogout: () => void }
type Tab = 'members' | 'zones' | 'alerts';
interface Toast { id: string; alert: AlertRecord }

const ALERT_ICON: Record<AlertType, LucideIcon> = { sos: Siren, enter: LogIn, exit: LogOut, low_battery: BatteryLow };
const ALERT_LABEL: Record<AlertType, string> = { sos: 'SOS alert', enter: 'Entered safe zone', exit: 'Left safe zone', low_battery: 'Low battery' };
const ONLINE_MS = 2 * 60_000;
const SOS_COUNTDOWN = 5;
const isSmall = () => window.matchMedia('(max-width: 900px)').matches;

function dayLabel(iso: string) {
  const d = new Date(iso); const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

function AlertIcon({ type, size = 17 }: { type: AlertType; size?: number }) {
  const Icon = ALERT_ICON[type];
  return <span className={`alert-icon ${type}`}><Icon size={size} /></span>;
}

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
  const [sosCount, setSosCount] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [confirmOpts, setConfirmOpts] = useState<ConfirmOptions | null>(null);
  const [deviceOpen, setDeviceOpen] = useState(() => !isSmall());
  const [sheetOpen, setSheetOpen] = useState(false);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(
    'Notification' in window ? Notification.permission : 'unsupported');
  const [, setTick] = useState(0);
  const seenAlerts = useRef<Set<string> | null>(null);

  const tracker = useLocationTracker();
  const myPos = tracker.position;

  // ---- data loading + realtime ----------------------------------------
  const reload = useCallback(async () => {
    try {
      const s = await backend.loadGroup(groupId);
      setSnap(s);
      setError('');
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
    const tick = setInterval(() => setTick(x => x + 1), 15_000);
    return () => { unsub(); clearTimeout(t); clearInterval(tick); };
  }, [groupId, reload]);

  function notify(alerts: AlertRecord[]) {
    const ordered = [...alerts].reverse();
    setToasts(ts => [...ts, ...ordered.map(a => ({ id: a.id, alert: a }))].slice(-4));
    ordered.forEach(a => setTimeout(() => setToasts(ts => ts.filter(t => t.id !== a.id)), a.type === 'sos' ? 15000 : 7000));
    const others = ordered.filter(a => a.user_id !== user.id);
    if (others.length) beep(others.some(a => a.type === 'sos'));
    if ('Notification' in window && Notification.permission === 'granted') {
      for (const a of others) {
        try { new Notification(a.type === 'sos' ? 'SOS ALERT' : `SafeCircle: ${ALERT_LABEL[a.type]}`, { body: a.message, tag: a.id, requireInteraction: a.type === 'sos' }); } catch { /* ignore */ }
      }
    }
  }

  // ---- SOS countdown ---------------------------------------------------
  useEffect(() => {
    if (sosCount === null) return;
    if (sosCount <= 0) { sendSOS(); return; }
    const t = setTimeout(() => setSosCount(c => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(t);
  }, [sosCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- derived data ---------------------------------------------------
  const members = snap?.members ?? [];
  const geofences = snap?.geofences ?? [];
  const alerts = snap?.alerts ?? [];
  const activeSos = useMemo(() => alerts.filter(a => a.type === 'sos' && !a.resolved), [alerts]);
  const nameOf = (id: string) => members.find(m => m.user_id === id)?.name ?? 'Member';
  const zonesFor = (lat: number, lng: number) =>
    geofences.filter(z => distanceMeters(z.lat, z.lng, lat, lng) <= z.radius_m).map(z => z.name);
  const myZones = myPos ? zonesFor(myPos.lat, myPos.lng) : [];
  const fly = (lat: number, lng: number) => { setFocus({ lat, lng, ts: Date.now() }); if (isSmall()) setSheetOpen(false); };
  const dismissToast = (id: string) => setToasts(ts => ts.filter(t => t.id !== id));

  // ---- map clicks -----------------------------------------------------
  const onMapClick = (lat: number, lng: number) => {
    if (placing) { setDraft(d => ({ lat, lng, radius_m: d?.radius_m ?? 200 })); return; }
    if (tracker.source === 'simulated') tracker.setSimulatedPosition(lat, lng);
  };
  const clickHint = placing
    ? (draft ? 'Click again to move the zone centre, or adjust the radius in the panel' : 'Click on the map to place the centre of the safe zone')
    : tracker.source === 'simulated' ? 'Simulation mode: click anywhere on the map to move yourself' : null;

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

  function sendSOS() {
    setSosCount(null);
    act(() => backend.sendSOS(groupId, myPos?.lat ?? null, myPos?.lng ?? null));
  }

  const askNotif = async () => {
    if ('Notification' in window) setNotifPerm(await Notification.requestPermission());
  };

  const copyCode = async () => {
    if (!snap) return;
    try { await navigator.clipboard.writeText(snap.group.invite_code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ }
  };

  const canShare = typeof navigator.share === 'function';
  const shareCode = async () => {
    if (!snap) return;
    try {
      await navigator.share({ title: 'Join my SafeCircle', text: `Join "${snap.group.name}" on SafeCircle with invite code ${snap.group.invite_code}`, url: window.location.origin });
    } catch { /* cancelled */ }
  };

  const leave = () => setConfirmOpts({
    title: 'Leave this circle?',
    message: <>You will leave <b>{snap?.group.name}</b> and its members will no longer see your location.</>,
    confirmLabel: 'Leave circle',
    danger: true,
    onConfirm: () => act(async () => { await backend.leaveGroup(groupId); onSwitchGroup(); }),
  });

  const deleteZone = (id: string, name: string) => setConfirmOpts({
    title: 'Delete safe zone?',
    message: <>Alerts for <b>{name}</b> will stop. This cannot be undone.</>,
    confirmLabel: 'Delete zone',
    danger: true,
    onConfirm: () => act(() => backend.deleteGeofence(id)),
  });

  if (!snap) {
    return (
      <div className="center-screen">
        {error ? <div className="card stack"><div className="notice error">{error}</div><button className="btn" onClick={onSwitchGroup}>Back to circles</button></div> : <div className="spinner" />}
      </div>
    );
  }

  return (
    <div className="dash">
      <header className="topbar">
        <Brand compact />
        <span className="divider hide-sm" />
        <button className="circle-switch" onClick={onSwitchGroup} title="Switch circle">
          <Users size={18} className="muted hide-sm" />
          <span className="grow"><span className="label">Circle</span><span className="gname">{snap.group.name}</span></span>
          <ChevronDown size={15} className="muted" />
        </button>
        <button className="invite-chip hide-sm" onClick={() => setInviteOpen(true)} title="Show the invite code to share with family members">
          <UserPlus size={14} /> Invite code <b>{snap.group.invite_code}</b>
        </button>
        <div className="spacer" />
        <button className="icon-btn only-sm" onClick={() => setInviteOpen(true)} title="Invite members" aria-label="Invite members"><UserPlus size={18} /></button>
        {notifPerm === 'default' && <>
          <button className="btn ghost sm hide-sm" onClick={askNotif}><Bell size={15} /> Enable notifications</button>
          <button className="icon-btn only-sm" onClick={askNotif} title="Enable notifications" aria-label="Enable notifications"><BellRing size={18} /></button>
        </>}
        <span className="user-chip" title={user.name}><Avatar name={user.name} color={user.color} size="sm" /><span className="name hide-sm">{user.name}</span></span>
        <button className="icon-btn" onClick={onLogout} title="Sign out" aria-label="Sign out"><LogOut size={17} /></button>
      </header>

      {activeSos.length > 0 && (
        <div className="sos-banner">
          {activeSos.map(a => (
            <div key={a.id} className="sos-row">
              <Siren size={20} />
              <b>{a.user_id === user.id ? 'You sent an SOS alert' : `${nameOf(a.user_id)} needs help`}</b>
              <span className="sos-meta">{timeAgo(a.created_at)}{a.lat != null ? <span className="hide-sm">{` · ${a.lat.toFixed(5)}, ${a.lng!.toFixed(5)}`}</span> : ' · location unavailable'}</span>
              <div className="sos-actions">
                {a.lat != null && <button className="btn sm on-danger" onClick={() => fly(a.lat!, a.lng!)}><Crosshair size={14} /> Locate</button>}
                {a.lat != null && <a className="btn sm on-danger" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${a.lat},${a.lng}`}><Navigation size={14} /> Directions</a>}
                <button className="btn sm on-danger" onClick={() => act(() => backend.resolveAlert(a.id))}><ShieldCheck size={14} /> Mark safe</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className={`dash-body ${sheetOpen ? 'sheet-open' : ''}`}>
        <aside className="sidebar">
          <button className="sheet-handle" onClick={() => setSheetOpen(o => !o)} aria-label={sheetOpen ? 'Shrink panel' : 'Expand panel'}><span /></button>
          {/* My device */}
          <section className="sidebar-section">
            <div className="device-head">
              <button className={`collapse-btn ${deviceOpen ? 'open' : ''}`} onClick={() => setDeviceOpen(o => !o)} aria-expanded={deviceOpen}>
                <span className="section-title">My device</span><ChevronDown size={15} />
              </button>
              <div className="spacer" />
              <label className="toggle" title="Pause or resume sharing your location">
                <input type="checkbox" checked={tracker.sharing} onChange={e => tracker.setSharing(e.target.checked)} />
                <span className="track" />
                {tracker.sharing ? 'Sharing location' : 'Sharing paused'}
              </label>
            </div>
            {!deviceOpen && (
              <div className="device-summary">
                <span className={`chip ${tracker.sharing && myPos ? 'ok' : 'off'}`}>
                  {!tracker.sharing ? <><Pause size={12} /> Paused</> : <><MapPin size={12} /> {tracker.source === 'gps' ? (myPos ? 'GPS' : 'No GPS fix') : 'Simulated'}</>}
                </span>
                {tracker.battery.level != null && <span className="chip"><BatteryInfo level={tracker.battery.level} charging={tracker.battery.charging} size={13} /></span>}
                <span className={`chip ${myZones.length ? 'ok' : ''}`}><Radar size={12} /> {myZones.length ? myZones.join(', ') : 'No safe zone'}</span>
              </div>
            )}
            {deviceOpen && <>
            <div className="segmented" style={{ marginTop: 10 }}>
              <button className={tracker.source === 'gps' ? 'active' : ''} onClick={() => tracker.switchSource('gps')}><Satellite size={14} /> Real GPS</button>
              <button className={tracker.source === 'simulated' ? 'active' : ''}
                onClick={() => tracker.switchSource('simulated', members.find(m => m.user_id === user.id)?.location)}><MousePointerClick size={14} /> Simulate</button>
            </div>
            {tracker.gpsError && <div className="notice warn" style={{ marginTop: 10 }}>{tracker.gpsError}</div>}
            <div className="device-stats">
              <div className="stat wide">
                <div className="k"><MapPin size={12} /> Position</div>
                <div className="v mono">{myPos ? `${myPos.lat.toFixed(5)}, ${myPos.lng.toFixed(5)}` : 'Waiting for location...'}{myPos && <span className="muted" style={{ fontWeight: 500 }}> ±{myPos.accuracy ?? '?'} m</span>}</div>
              </div>
              <div className="stat"><div className="k">Battery</div><div className="v">{tracker.battery.level == null ? <span className="muted">Not supported</span> : <BatteryInfo level={tracker.battery.level} charging={tracker.battery.charging} />}</div></div>
              <div className="stat"><div className="k"><Clock size={12} /> Last sync</div><div className="v">{tracker.sharing ? timeAgo(tracker.lastSent) : 'Paused'}</div></div>
              <div className="stat wide"><div className="k"><Radar size={12} /> Safe zone</div><div className="v">{myZones.length ? <span className="text-success">Inside {myZones.join(', ')}</span> : <span className="muted">Not inside any safe zone</span>}</div></div>
            </div>
            {tracker.source === 'simulated' && (
              <div className="sim-panel">
                <div className="row"><MousePointerClick size={14} /> Click the map to move. Drag to change battery.</div>
                <label className="row" style={{ gap: 10 }}>
                  <span className="batt-label">Battery {tracker.battery.level}%</span>
                  <input type="range" min={1} max={100} value={tracker.battery.level ?? 80} onChange={e => tracker.setSimulatedBattery(Number(e.target.value))} />
                </label>
              </div>
            )}
            </>}
            {tracker.gpsError && !deviceOpen && <div className="notice warn" style={{ marginTop: 10 }}>{tracker.gpsError}</div>}
            {tracker.sendError && <div className="notice error" style={{ marginTop: 10 }}>{tracker.sendError}</div>}
          </section>

          <div className="sidebar-section" style={{ paddingBottom: 12 }}>
            <div className="segmented" role="tablist">
              <button className={tab === 'members' ? 'active' : ''} onClick={() => setTab('members')}>Members <span className="count">{members.length}</span></button>
              <button className={tab === 'zones' ? 'active' : ''} onClick={() => setTab('zones')}>Safe zones <span className="count">{geofences.length}</span></button>
              <button className={tab === 'alerts' ? 'active' : ''} onClick={() => setTab('alerts')}>Alerts {activeSos.length > 0 ? <span className="count alert">{activeSos.length}</span> : <span className="count">{alerts.length}</span>}</button>
            </div>
          </div>

          <div className="sidebar-scroll">
            {tab === 'members' && [...members].sort((a, b) => Number(b.user_id === user.id) - Number(a.user_id === user.id)).map(m => {
              const l = m.location;
              const isMe = m.user_id === user.id;
              const sos = activeSos.some(a => a.user_id === m.user_id);
              const online = !!l && Date.now() - new Date(l.updated_at).getTime() < ONLINE_MS;
              const inside = l ? zonesFor(l.lat, l.lng) : [];
              return (
                <button key={m.user_id} className={`list-item ${sos ? 'is-sos' : ''} ${isMe ? 'is-me' : ''}`} disabled={!l} onClick={() => l && fly(l.lat, l.lng)}>
                  <Avatar name={m.name} color={m.color} presence={sos ? 'sos' : online ? 'online' : 'offline'} />
                  <div className="grow">
                    <div className="title">
                      <span className="truncate">{m.name}{isMe && ' (you)'}</span>
                      {m.role === 'admin' && <span className="badge primary">Admin</span>}
                      {sos && <span className="badge danger">SOS</span>}
                    </div>
                    {l ? (
                      <div className="meta">
                        <span><Clock size={12} />{online ? 'Online' : timeAgo(l.updated_at)}</span>
                        {l.battery_level != null && <BatteryInfo level={l.battery_level} charging={l.charging} size={13} />}
                        {!isMe && myPos && <span><Navigation size={12} />{formatDistance(distanceMeters(myPos.lat, myPos.lng, l.lat, l.lng))}</span>}
                      </div>
                    ) : <div className="meta">No location shared yet</div>}
                    {l && <div className="meta">{inside.length ? <span className="text-success"><Radar size={12} />In {inside.join(', ')}</span> : <span><Radar size={12} />Outside safe zones</span>}</div>}
                  </div>
                </button>
              );
            })}

            {tab === 'members' && members.length === 1 && (
              <div className="empty">
                <span className="empty-icon"><UserPlus size={20} /></span>
                Only you are here so far. Invite family members with the circle's code.
                <button className="btn primary sm" onClick={() => setInviteOpen(true)}><UserPlus size={14} /> Invite members</button>
              </div>
            )}

            {tab === 'zones' && <>
              {!placing && <button className="btn primary block" onClick={() => { setPlacing(true); setDraft(null); }}><Plus size={16} /> Add safe zone</button>}
              {placing && (
                <form className="zone-form" onSubmit={saveZone}>
                  <div className="row between"><h4>New safe zone</h4><button type="button" className="icon-btn" onClick={() => { setPlacing(false); setDraft(null); }}><X size={16} /></button></div>
                  <input className="input" value={draftName} onChange={e => setDraftName(e.target.value)} placeholder="Name, e.g. Home, School, Office" required autoFocus />
                  <label className="field">Radius: {draft?.radius_m ?? 200} m
                    <input type="range" min={50} max={2000} step={25} value={draft?.radius_m ?? 200}
                      onChange={e => setDraft(d => d ? { ...d, radius_m: Number(e.target.value) } : d)} disabled={!draft} />
                  </label>
                  {!draft && (
                    <div className="hint">
                      Click on the map to place the centre
                      {myPos && <>, or <button type="button" className="link-btn" onClick={() => setDraft({ lat: myPos.lat, lng: myPos.lng, radius_m: 200 })}>use my current location</button></>}.
                    </div>
                  )}
                  <button className="btn primary" disabled={!draft}>Save safe zone</button>
                </form>
              )}
              {geofences.length === 0 && !placing && (
                <div className="empty"><span className="empty-icon"><Radar size={20} /></span>No safe zones yet. Add places like Home, School or Office to get alerts when members arrive or leave.</div>
              )}
              {geofences.map(z => {
                const inside = members.filter(m => m.location && distanceMeters(z.lat, z.lng, m.location.lat, m.location.lng) <= z.radius_m);
                return (
                  <div key={z.id} className="list-item clickable" onClick={() => fly(z.lat, z.lng)}>
                    <span className="alert-icon zone"><Radar size={17} /></span>
                    <div className="grow">
                      <div className="title">{z.name}</div>
                      <div className="meta"><span>Radius {formatDistance(z.radius_m)}</span><span>{inside.length ? `Inside: ${inside.map(m => m.name).join(', ')}` : 'Nobody inside'}</span></div>
                    </div>
                    <button className="icon-btn danger" title="Delete zone" aria-label={`Delete ${z.name}`} onClick={e => { e.stopPropagation(); deleteZone(z.id, z.name); }}><Trash size={16} /></button>
                  </div>
                );
              })}
            </>}

            {tab === 'alerts' && <>
              {alerts.length === 0 && (
                <div className="empty"><span className="empty-icon"><Bell size={20} /></span>No alerts yet. Safe-zone entries and exits, SOS alerts and low-battery warnings will appear here.</div>
              )}
              {alerts.map((a, i) => (
                <div key={a.id} style={{ display: 'contents' }}>
                {(i === 0 || dayLabel(alerts[i - 1].created_at) !== dayLabel(a.created_at)) && <div className="group-label">{dayLabel(a.created_at)}</div>}
                <div className={`list-item clickable ${a.type === 'sos' && !a.resolved ? 'is-sos' : ''} ${a.resolved ? 'resolved' : ''}`}
                  onClick={() => a.lat != null && fly(a.lat, a.lng!)}>
                  <AlertIcon type={a.type} />
                  <div className="grow">
                    <div className="title">{a.message}</div>
                    <div className="meta">
                      <span>{ALERT_LABEL[a.type]}</span>
                      <span title={new Date(a.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}>
                        {new Date(a.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                      </span>
                      {a.type === 'sos' && (a.resolved ? <span className="badge success">Resolved</span> : <span className="badge danger">Active</span>)}
                    </div>
                  </div>
                </div>
                </div>
              ))}
            </>}
          </div>

          <div className="sidebar-foot">
            <ModeBadge />
            <button className="link-btn danger" onClick={leave}>Leave this circle</button>
          </div>
        </aside>

        <main className="map-area">
          <MapView members={members} geofences={geofences} activeSos={activeSos} myId={user.id}
            focus={focus} draftZone={draft} clickHint={clickHint} onMapClick={onMapClick} />
          {myPos && <button className="map-fab" title="Centre on me" aria-label="Centre on me" onClick={() => fly(myPos.lat, myPos.lng)}><LocateFixed size={20} /></button>}
          <button className="sos-fab" onClick={() => setSosCount(SOS_COUNTDOWN)} title="Send an emergency alert to everyone in this circle" aria-label="Send SOS emergency alert">
            SOS<small>EMERGENCY</small>
          </button>
          <div className="toasts">
            {toasts.map(t => (
              <div key={t.id} role="status" className={`toast ${t.alert.type === 'sos' ? 'sos' : ''}`}
                onClick={() => { if (t.alert.lat != null) fly(t.alert.lat, t.alert.lng!); dismissToast(t.id); }}>
                <AlertIcon type={t.alert.type} />
                <div className="grow"><div className="t-title">{ALERT_LABEL[t.alert.type]}</div><div className="t-body">{t.alert.message}</div></div>
                <button className="icon-btn t-close" aria-label="Dismiss" onClick={e => { e.stopPropagation(); dismissToast(t.id); }}><X size={14} /></button>
                <span className="t-bar" style={{ animationDuration: t.alert.type === 'sos' ? '15s' : '7s' }} />
              </div>
            ))}
          </div>
        </main>
      </div>

      {error && <div className="notice error error-toast" onClick={() => setError('')}>{error}</div>}


      {sosCount !== null && (
        <Modal onClose={() => setSosCount(null)} label="Sending SOS alert">
            <div className="countdown">
              <svg viewBox="0 0 96 96" aria-hidden="true">
                <circle className="bg" cx="48" cy="48" r="42" />
                <circle className="fg" cx="48" cy="48" r="42" strokeDasharray={2 * Math.PI * 42} strokeDashoffset={2 * Math.PI * 42 * (1 - sosCount / SOS_COUNTDOWN)} />
              </svg>
              {sosCount}
            </div>
            <h2>Sending SOS alert</h2>
            <p>{members.length - 1 === 1 ? 'The other member' : `All ${members.length - 1} other members`} of <b>{snap.group.name}</b> will be alerted with {myPos ? 'your current location' : 'your status (location unavailable)'} in {sosCount} second{sosCount === 1 ? '' : 's'}.</p>
            <div className="actions">
              <button className="btn lg" onClick={() => setSosCount(null)} autoFocus>Cancel</button>
              <button className="btn danger lg" onClick={sendSOS}><Siren size={17} /> Send now</button>
            </div>
        </Modal>
      )}

      {inviteOpen && (
        <Modal onClose={() => setInviteOpen(false)} label="Invite members">
          <button className="icon-btn m-close" onClick={() => setInviteOpen(false)} aria-label="Close"><X size={18} /></button>
          <span className="m-icon"><UserPlus size={26} /></span>
          <h2>Invite to {snap.group.name}</h2>
          <p>Share this code. Family members choose <b>Join a circle</b> and enter it.</p>
          <div className="invite-code" aria-label={`Invite code ${snap.group.invite_code}`}>
            {snap.group.invite_code.split('').map((c, i) => <span key={i}>{c}</span>)}
          </div>
          <div className="actions">
            <button className="btn lg" onClick={copyCode}>{copied ? <><Check size={17} /> Copied</> : <><Copy size={17} /> Copy code</>}</button>
            {canShare && <button className="btn primary lg" onClick={shareCode}><Share2 size={17} /> Share</button>}
          </div>
        </Modal>
      )}

      {confirmOpts && <ConfirmDialog {...confirmOpts} onCancel={() => setConfirmOpts(null)} />}
    </div>
  );
}
