import { useState, type FormEvent } from 'react';
import { backend } from '../backend';
import type { Profile } from '../types';
import ModeBadge from './ModeBadge';

export default function AuthScreen({ onAuth }: { onAuth: (u: Profile) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const u = mode === 'login'
        ? await backend.signIn(email, password)
        : await backend.signUp(email, password, name);
      onAuth(u);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-hero">
        <div className="logo-big">🛡️</div>
        <h1>SafeCircle</h1>
        <p>Real-time location sharing, safe-zone geofencing and SOS alerts for your family and trusted groups.</p>
        <ul className="feature-list">
          <li>📍 Live member locations on an interactive map</li>
          <li>🟢 Safe zones with automatic entry / exit alerts</li>
          <li>🚨 One-tap SOS to every member of your circle</li>
          <li>🔋 Low-battery warnings before a phone goes dark</li>
          <li>🔒 Private circles — only invited members can see you</li>
        </ul>
      </div>

      <form className="card auth-card" onSubmit={submit}>
        <div className="tabs">
          <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Sign in</button>
          <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Create account</button>
        </div>

        {mode === 'register' && (
          <label>Full name
            <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Debasis" required />
          </label>
        )}
        <label>Email
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required autoComplete="email" />
        </label>
        <label>Password
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 6 characters" required minLength={6}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
        </label>

        {error && <div className="error">{error}</div>}
        <button className="btn primary block" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <ModeBadge />
      </form>
    </div>
  );
}
