import { useEffect, useState } from 'react';
import { Check, Circle } from 'lucide-react';
import { Dialog } from './ui';
import { api } from './research';

export function Account({ email, close }: { email: string | null; close: () => void }) {
  const [mode, setMode] = useState<'register' | 'login' | 'provider'>('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [provider, setProvider] = useState<'gemini' | 'openai' | 'kimi' | 'openrouter'>('gemini');
  const [storedProvider, setStoredProvider] = useState<'gemini' | 'openai' | 'kimi' | 'openrouter' | null>(null);
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [keyConfigured, setKeyConfigured] = useState(false);
  const [providerStatus, setProviderStatus] = useState('');
  const passwordChecks = [
    { label: '12 characters or more', met: password.length >= 12 },
    { label: 'Uppercase and lowercase letters', met: /[A-Z]/.test(password) && /[a-z]/.test(password) },
    { label: 'At least one number', met: /\d/.test(password) },
    { label: 'At least one symbol', met: /[^A-Za-z0-9]/.test(password) },
  ];
  const strongPassword = passwordChecks.every((check) => check.met);
  useEffect(() => {
    if (mode !== 'provider') return;
    setBusy(true);
    void api<{provider: 'gemini' | 'openai' | 'kimi' | 'openrouter' | null; model: string; keyConfigured: boolean}>('account/ai')
      .then((settings) => {
        if (settings.provider) setProvider(settings.provider);
        setStoredProvider(settings.provider);
        setModel(settings.model);
        setKeyConfigured(settings.keyConfigured);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  }, [mode]);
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
    <Dialog title={mode === 'provider' ? 'AI provider settings' : email ? 'Your account' : 'Research account'} close={close} variant="modal">
      {mode === 'provider' ? (
        <div className="form-card review-form">
          <p>Choose the model provider Verity uses for research planning and evidence review. Your API key is encrypted before it is saved.</p>
          <label>
            Provider
            <select value={provider} onChange={(event) => { setProvider(event.target.value as typeof provider); setApiKey(''); setModel(''); setProviderStatus(''); }}>
              <option value="gemini">Google Gemini</option>
              <option value="openai">OpenAI</option>
              <option value="kimi">Kimi</option>
              <option value="openrouter">OpenRouter</option>
            </select>
          </label>
          <p className="muted">OpenAI, Kimi, and OpenRouter connect through their official API endpoints.</p>
          <label>
            Model name
            <input required value={model} onChange={(event) => setModel(event.target.value)} placeholder={provider === 'gemini' ? 'gemini-3.5-flash-lite' : provider === 'kimi' ? 'Model ID from your Kimi API account' : provider === 'openrouter' ? 'Model ID from OpenRouter' : 'Model ID from your OpenAI account'} />
          </label>
          <label>
            API key {keyConfigured && provider === storedProvider && <span className="muted">· saved key will be kept when blank</span>}
            <input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={keyConfigured && provider === storedProvider ? 'Key stored securely' : 'Paste your provider API key'} autoComplete="new-password" spellCheck={false} />
          </label>
          <p className="muted">Personal keys are encrypted on the server and never sent back to the browser. Retrieval embeddings continue to use the server’s configured embedding provider.</p>
          {providerStatus && <p role="status">{providerStatus}</p>}
          <div className="form-actions">
            <button className="text-button" disabled={busy || !keyConfigured || provider !== storedProvider} onClick={async () => {
              setBusy(true); setError(''); setProviderStatus('Checking provider connection…');
              try { const result = await api<{provider: string; model: string}>('account/ai/test', 'POST', {}); setProviderStatus('Connected to ' + result.provider + ' · ' + result.model); }
              catch (e) { setProviderStatus(''); setError((e as Error).message); }
              finally { setBusy(false); }
            }}>Test connection</button>
            {keyConfigured && <button className="text-button" disabled={busy} onClick={async () => {
              setBusy(true); setError('');
              try { await api('account/ai', 'DELETE'); setKeyConfigured(false); setStoredProvider(null); setApiKey(''); setProviderStatus('Personal provider removed. Verity will use its default.'); }
              catch (e) { setError((e as Error).message); }
              finally { setBusy(false); }
            }}>Remove personal provider</button>}
            <button className="button primary" disabled={busy || !model.trim() || !(keyConfigured && provider === storedProvider) && !apiKey.trim()} onClick={async () => {
              setBusy(true); setError(''); setProviderStatus('');
              try {
                const result = await api<{keyConfigured: boolean}>('account/ai', 'PUT', { provider, model: model.trim(), apiKey });
                setKeyConfigured(result.keyConfigured); setStoredProvider(provider); setApiKey(''); setProviderStatus('Provider settings saved. Test the connection to check the model and key.');
              } catch (e) { setError((e as Error).message); }
              finally { setBusy(false); }
            }}>Save provider</button>
            <button type="button" className="text-button" onClick={() => { setError(''); setMode('login'); }}>Back to account</button>
          </div>
        </div>
      ) : email ? (
        <div className="form-card">
          <p>{email}</p>
          <button className="button secondary" disabled={busy} onClick={() => { setError(''); setMode('provider'); }}>
            AI provider settings
          </button>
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
            <button type="button" className="text-button" onClick={() => { setError(''); setMode('provider'); }}>AI provider settings</button>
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
