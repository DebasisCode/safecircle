import { useState, type FormEvent } from 'react';
import { BatteryLow, Eye, EyeOff, Lock, Mail, MapPin, Radar, Siren, User, Users } from 'lucide-react';
import { backend } from '../backend';
import type { Profile } from '../types';
import { Brand, ModeBadge } from './ui';

const FEATURES = [
  { icon: MapPin, title: 'Live locations', text: 'See every member on an interactive map in real time.' },
  { icon: Radar, title: 'Safe zones', text: 'Automatic alerts when someone enters or leaves a zone.' },
  { icon: Siren, title: 'One-tap SOS', text: 'Alert the whole circle with your exact location.' },
  { icon: BatteryLow, title: 'Battery warnings', text: 'Know before a phone switches off.' },
];

export default function AuthScreen({ onAuth }: { onAuth: (u: Profile) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPw, setShowPw] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const u = mode === 'login' ? await backend.signIn(email, password) : await backend.signUp(email, password, name);
      onAuth(u);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <section className="auth-hero">
        <Brand size={22} />
        <h1>Know your family is safe, <em>wherever they are.</em></h1>
        <p className="lead">Private real-time location sharing for families and trusted groups, with geofenced safe zones, emergency SOS alerts and battery monitoring.</p>
        <div className="feature-grid">
          {FEATURES.map(f => (
            <div key={f.title} className="feature">
              <span className="feature-icon"><f.icon size={18} /></span>
              <div><b>{f.title}</b><span>{f.text}</span></div>
            </div>
          ))}
        </div>
        <div className="trust-line">
          <Users size={15} /> Only members you invite can see your location.
        </div>
      </section>

      <section className="auth-side">
        <div className="card auth-card">
          <h2>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
          <p className="sub">{mode === 'login' ? 'Sign in to see your circle.' : 'It takes less than a minute.'}</p>

          <div className="segmented">
            <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); }}>Sign in</button>
            <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setError(''); }}>Create account</button>
          </div>

          <form onSubmit={submit}>
            {mode === 'register' && (
              <label className="field">Full name
                <span className="input-icon"><User size={16} />
                  <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" required autoComplete="name" />
                </span>
              </label>
            )}
            <label className="field">Email
              <span className="input-icon"><Mail size={16} />
                <input className="input" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required autoComplete="email" />
              </span>
            </label>
            <label className="field">Password
              <span className="input-icon"><Lock size={16} />
                <input className="input has-action" type={showPw ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 6 characters" required minLength={6}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
                <button type="button" className="icon-btn pw-toggle" onClick={() => setShowPw(v => !v)}
                  aria-label={showPw ? 'Hide password' : 'Show password'} title={showPw ? 'Hide password' : 'Show password'}>
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </label>

            {error && <div className="notice error">{error}</div>}
            <button className="btn primary block lg" disabled={busy}>{busy ? 'Please wait...' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
          </form>
          <div className="auth-foot"><ModeBadge /></div>
        </div>
      </section>
    </div>
  );
}
