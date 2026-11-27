// Small shared UI building blocks.
import { Battery, BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, Cloud, HardDrive, ShieldCheck } from 'lucide-react';
import { backend } from '../backend';
import { LOW_BATTERY_THRESHOLD } from '../lib/geo';

export function Brand({ size = 18 }: { size?: number }) {
  return (
    <span className="brand">
      <span className="brand-mark"><ShieldCheck size={size} strokeWidth={2.2} /></span>
      SafeCircle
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

export function ModeBadge() {
  return backend.mode === 'supabase'
    ? <div className="mode-badge cloud" title="Connected to Supabase (Auth + PostgreSQL + Realtime)"><Cloud size={15} /> Connected to Supabase cloud</div>
    : <div className="mode-badge local" title="No Supabase keys configured. Data is stored in this browser and synced live between tabs."><HardDrive size={15} /> Offline demo mode. Open another tab to act as a second member.</div>;
}
