import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
import { ErrorText } from '../components/ErrorText';

export function LoginPage() {
  const { login } = useAuth();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await login(String(form.get('email')), String(form.get('password')));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card login" onSubmit={onSubmit}>
      <h1>RadioTaxi</h1>
      <label>
        Correo
        <input name="email" type="email" required autoFocus />
      </label>
      <label>
        Contraseña
        <input name="password" type="password" required />
      </label>
      <ErrorText error={error} />
      <button disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
    </form>
  );
}
