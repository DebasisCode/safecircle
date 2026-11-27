import { useEffect, useState } from 'react';
import { backend } from './backend';
import type { Profile } from './types';
import AuthScreen from './components/AuthScreen';
import GroupScreen from './components/GroupScreen';
import Dashboard from './components/Dashboard';

const lastGroupKey = (uid: string) => `safecircle-last-group-${uid}`;

export default function App() {
  const [user, setUser] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [groupId, setGroupId] = useState<string | null>(null);

  useEffect(() => {
    backend.getCurrentUser()
      .then(u => { setUser(u); if (u) setGroupId(sessionStorage.getItem(lastGroupKey(u.id))); })
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const selectGroup = (id: string | null) => {
    if (user) {
      if (id) sessionStorage.setItem(lastGroupKey(user.id), id);
      else sessionStorage.removeItem(lastGroupKey(user.id));
    }
    setGroupId(id);
  };

  const logout = async () => {
    await backend.signOut();
    setUser(null);
    setGroupId(null);
  };

  if (loading) return <div className="center-screen"><div className="spinner" /></div>;
  if (!user) return <AuthScreen onAuth={u => { setUser(u); setGroupId(null); }} />;
  if (!groupId) return <GroupScreen user={user} onSelect={selectGroup} onLogout={logout} />;
  return <Dashboard key={groupId} user={user} groupId={groupId} onSwitchGroup={() => selectGroup(null)} onLogout={logout} />;
}
