import { useEffect, useState, type FormEvent } from 'react';
import { ChevronRight, LogOut, Plus, UserPlus, Users } from 'lucide-react';
import { backend } from '../backend';
import type { Group, Profile } from '../types';
import { Avatar, Brand, ModeBadge } from './ui';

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
        <Brand />
        <div className="spacer" />
        <span className="user-chip"><Avatar name={user.name} color={user.color} size="sm" /><span className="name">{user.name}</span></span>
        <button className="icon-btn" onClick={onLogout} title="Sign out"><LogOut size={17} /></button>
      </header>

      <main className="group-main">
        <h1 className="page-title">Your circles</h1>
        <p className="muted" style={{ margin: 0 }}>A circle is a private group such as your family or a travel group. Only its members can see each other.</p>

        <div className="group-list">
          {groups === null && <div className="spinner" />}
          {groups?.length === 0 && (
            <div className="card empty">
              <span className="empty-icon"><Users size={20} /></span>
              You are not in any circle yet. Create one, or join with an invite code from a family member.
            </div>
          )}
          {groups?.map(g => (
            <button key={g.id} className="card group-item" onClick={() => onSelect(g.id)}>
              <span className="group-icon">{g.name.trim().charAt(0).toUpperCase() || <Users size={22} />}</span>
              <div className="grow">
                <div className="group-name">{g.name}</div>
                <div className="muted small">Invite code <span className="mono" style={{ fontWeight: 700, letterSpacing: 1.5 }}>{g.invite_code}</span></div>
              </div>
              <ChevronRight size={20} className="chev" />
            </button>
          ))}
        </div>

        <div className="two-col">
          <form className="card" onSubmit={create}>
            <div className="card-head">
              <span className="ic"><Plus size={18} /></span>
              <div><h3>Create a circle</h3><p>You become its admin and get an invite code.</p></div>
            </div>
            <input className="input" value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. Sharma Family" required />
            <button className="btn primary block" disabled={busy}>Create circle</button>
          </form>
          <form className="card" onSubmit={join}>
            <div className="card-head">
              <span className="ic"><UserPlus size={18} /></span>
              <div><h3>Join a circle</h3><p>Enter the 6-character code you were given.</p></div>
            </div>
            <input className="input code-input" value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="ABC123" maxLength={6} required />
            <button className="btn block" disabled={busy}>Join circle</button>
          </form>
        </div>
        {error && <div className="notice error" style={{ marginTop: 16 }}>{error}</div>}
        <div style={{ marginTop: 20 }}><ModeBadge /></div>
      </main>
    </div>
  );
}
