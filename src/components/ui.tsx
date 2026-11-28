// Small shared UI building blocks.
import { useEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle, Battery, BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, Cloud, HardDrive, ShieldCheck } from 'lucide-react';
import { backend } from '../backend';
import { LOW_BATTERY_THRESHOLD } from '../lib/geo';

export function Brand({ size = 18, compact = false }: { size?: number; compact?: boolean }) {
  return (
    <span className="brand">
      <span className="brand-mark"><ShieldCheck size={size} strokeWidth={2.2} /></span>
      <span className={compact ? 'hide-sm' : ''}>SafeCircle</span>
    </span>
  );
}

export const initials = (n: string) =>
  n.split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]!.toUpperCase()).join('') || '?';

export function Avatar({ name, color, size = 'md', presence }: { name: string; color: string; size?: 'sm' | 'md'; presence?: 'online' | 'offline' | 'sos' }) {
  return (
    <span className={`avatar ${size === 'sm' ? 'sm' : ''}`} style={{ background: color }}>
      {initials(name)}
      {presence && <span className={`presence ${presence}`} />}
    </span>
  );
}

export function BatteryInfo({ level, charging, size = 14 }: { level: number | null; charging: boolean | null; size?: number }) {
  if (level == null) return <span className="muted">Unknown</span>;
  const low = level < LOW_BATTERY_THRESHOLD;
  const Icon = charging ? BatteryCharging : level >= 80 ? BatteryFull : level >= 40 ? BatteryMedium : level >= LOW_BATTERY_THRESHOLD ? Battery : BatteryLow;
  return (
    <span className={low ? 'text-danger' : ''} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <Icon size={size} /> {level}%{charging ? ' charging' : ''}
    </span>
  );
}

export function Modal({ onClose, children, label }: { onClose: () => void; children: ReactNode; label: string }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={label} onClick={e => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

export interface ConfirmOptions { title: string; message: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => void }

export function ConfirmDialog({ title, message, confirmLabel, danger, onConfirm, onCancel }: ConfirmOptions & { onCancel: () => void }) {
  return (
    <Modal onClose={onCancel} label={title}>
      <span className={`m-icon ${danger ? 'danger' : ''}`}><AlertTriangle size={26} /></span>
      <h2>{title}</h2>
      <p>{message}</p>
      <div className="actions">
        <button className="btn lg" onClick={onCancel}>Cancel</button>
        <button className={`btn lg ${danger ? 'danger' : 'primary'}`} onClick={() => { onConfirm(); onCancel(); }} autoFocus>{confirmLabel}</button>
      </div>
    </Modal>
  );
}

export function ModeBadge() {
  return backend.mode === 'supabase'
    ? <div className="mode-badge cloud" title="Connected to Supabase (Auth + PostgreSQL + Realtime)"><Cloud size={15} /> Connected to Supabase cloud</div>
    : <div className="mode-badge local" title="No Supabase keys configured. Data is stored in this browser and synced live between tabs."><HardDrive size={15} /> Offline demo mode. Open another tab to act as a second member.</div>;
}
