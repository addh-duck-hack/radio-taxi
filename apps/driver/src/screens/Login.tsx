import { useState, type FormEvent } from 'react';
import { ApiError, OfflineError, api } from '../lib/api';
import { unlockAudio } from '../lib/alert';

export function Login({ onLogin }: { onLogin: (token: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    unlockAudio();
    const form = new FormData(e.currentTarget);
    // Acepta el teléfono con espacios o guiones
    const phone = String(form.get('phone') ?? '').replace(/[^\d+]/g, '');
    const pin = String(form.get('pin') ?? '');
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ token: string }>('/auth/driver-login', {
        method: 'POST',
        body: { phone, pin },
      });
      onLogin(r.token);
    } catch (err) {
      setError(
        err instanceof OfflineError
          ? 'Sin conexión. Revise sus datos móviles.'
          : err instanceof ApiError
            ? err.message
            : 'No se pudo entrar',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <img src="/icons/icon-192.png" alt="" width={72} height={72} />
      <h1>RadioTaxi</h1>
      <p className="muted">App del conductor</p>
      <form onSubmit={submit}>
        <label>
          Teléfono
          <input name="phone" type="tel" inputMode="tel" autoComplete="username" required />
        </label>
        <label>
          PIN
          <input
            name="pin"
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            pattern="\d{4,6}"
            required
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary big" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </main>
  );
}
