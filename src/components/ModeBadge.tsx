import { backend } from '../backend';

export default function ModeBadge() {
  return backend.mode === 'supabase'
    ? <div className="mode-badge cloud" title="Connected to Supabase (Auth + PostgreSQL + Realtime)">☁️ Supabase cloud mode</div>
    : <div className="mode-badge local" title="No Supabase keys configured. Data is stored in this browser and synced live between tabs.">💻 Offline demo mode — open a second tab to simulate another member</div>;
}
