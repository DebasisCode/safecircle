import { useEffect, useState, type FormEvent } from 'react';
import { backend } from '../backend';
import type { Group, Profile } from '../types';
import ModeBadge from './ModeBadge';

interface Props { user: Profile; onSelect: (groupId: string) => void; onLogout: () => void }

export default function GroupScreen({ user, onSelect, onLogout }: Props) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [newName, setNewName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    backend.listMyGroups().then(setGroups).catch(e => { setError(e.message); setGroups([]); });
  }, []);

  const run = async (fn: () => Promise<Group>) => {
    setError(''); setBusy(true);
    try { const g = await fn(); onSelect(g.id); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  const create = (e: FormEvent) => { e.preventDefault(); run(() => backend.createGroup(newName)); };
  const join = (e: FormEvent) => { e.preventDefault(); run(() => backend.joinGroup(code)); };

  return (
    <div className="group-page">
      <header className="topbar">
        <div className="brand">🛡️ SafeCircle</div>
        <div className="spacer" />
        <span className="user-chip"><span className="dot" style={{ background: user.color }} />{user.name}</span>
        <button className="btn ghost" onClick={onLogout}>Sign out</button>
      </header>

      <main className="group-main">
        <h2>Your circles</h2>
        <p className="muted">A circle is a private group (family, friends, travel group). Only members can see each other’s location.</p>

        <div className="group-list">
          {groups === null && <div className="spinner" />}
          {groups?.length === 0 && <div className="empty">You are not in any circle yet. Create one or join with an invite code.</div>}
          {groups?.map(g => (
            <button key={g.id} className="card group-item" onClick={() => onSelect(g.id)}>
              <div className="group-icon">👨‍👩‍👧</div>
              <div><div className="group-name">{g.name}</div><div className="muted small">Invite code: <b>{g.invite_code}</b></div></div>
              <span className="chev">›</span>
            </button>
          ))}
        </div>

        <div className="two-col">
          <form className="card" onSubmit={create}>
            <h3>Create a new circle</h3>
            <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. Chattaraj Family" required />
            <button className="btn primary block" disabled={busy}>Create circle</button>
          </form>
          <form className="card" onSubmit={join}>
            <h3>Join with invite code</h3>
            <input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="6-character code" maxLength={6} required className="code-input" />
            <button className="btn block" disabled={busy}>Join circle</button>
          </form>
        </div>
        {error && <div className="error">{error}</div>}
        <ModeBadge />
      </main>
    </div>
  );
}
