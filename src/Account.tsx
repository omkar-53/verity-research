import { useState } from 'react';
import { Check, Circle } from 'lucide-react';
import { Dialog } from './ui';
import { api } from './research';

export function Account({ email, close }: { email: string | null; close: () => void }) {
  const [mode, setMode] = useState<'register' | 'login'>('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const passwordChecks = [
    { label: '12 characters or more', met: password.length >= 12 },
    { label: 'Uppercase and lowercase letters', met: /[A-Z]/.test(password) && /[a-z]/.test(password) },
    { label: 'At least one number', met: /\d/.test(password) },
    { label: 'At least one symbol', met: /[^A-Za-z0-9]/.test(password) },
  ];
  const strongPassword = passwordChecks.every((check) => check.met);
  async function submit(path: string, data?: unknown) {
    setBusy(true);
    try {
      await api('account/' + path, 'POST', data);
      window.location.hash = '#library';
      window.location.reload();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialog title={email ? 'Your account' : 'Research account'} close={close} variant="modal">
      {email ? (
        <div className="form-card">
          <p>{email}</p>
          <button className="button secondary" disabled={busy} onClick={() => submit('logout')}>
            Sign out
          </button>
        </div>
      ) : (
        <form
          className="form-card review-form"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            void submit(mode, { email: data.get('email'), password: data.get('password') });
          }}
        >
          <p>
            {mode === 'register'
              ? 'Save this guest workspace to an account.'
              : 'Sign in to reopen your saved research.'}
          </p>
          <label>
            Email
            <input required type="email" name="email" autoComplete="email" />
          </label>
          <label>
            Password
            <input
              type="password"
              required
              minLength={mode === 'register' ? 12 : 10}
              maxLength={150}
              name="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </label>
          {mode === 'register' && (
            <div className="password-guidance" aria-live="polite">
              <p>For a stronger password, include:</p>
              <ul>
                {passwordChecks.map(({ label, met }) => (
                  <li key={label} className={met ? 'met' : ''}>
                    {met ? <Check size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}
                    {label}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="form-actions">
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setError('');
                setPassword('');
              }}
            >
              {mode === 'login' ? 'Create account' : 'Use existing account'}
            </button>
            <button disabled={busy || (mode === 'register' && !strongPassword)} className="button primary">
              {mode === 'login' ? 'Sign in' : 'Register workspace'}
            </button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </Dialog>
  );
}
