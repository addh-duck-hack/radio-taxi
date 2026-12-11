import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ErrorText } from '../components/ErrorText';

/** Mi cuenta: cualquier usuario del panel cambia aquí su propia contraseña. */
export function AccountPage() {
  const user = useAuth().user;
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const change = useMutation({
    mutationFn: () => api('/auth/password', { method: 'PUT', body: { current, password } }),
    onSuccess: () => {
      setCurrent('');
      setPassword('');
      setConfirm('');
    },
  });

  const mismatch = confirm.length > 0 && confirm !== password;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!mismatch) change.mutate();
  }

  return (
    <section className="account">
      <h2>Mi cuenta</h2>
      <p>
        <strong>{user?.name}</strong>
        <br />
        <span className="muted">
          {user?.email} · {user?.role === 'admin' ? 'Administrador' : 'Operadora'}
        </span>
      </p>
      <form className="card stack" onSubmit={submit}>
        <h3>Cambiar contraseña</h3>
        <label>
          Contraseña actual
          <input
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        <label>
          Contraseña nueva (mínimo 8 caracteres)
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            minLength={8}
            required
          />
        </label>
        <label>
          Repita la contraseña nueva
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            required
          />
        </label>
        {mismatch && <p className="error">Las contraseñas no coinciden</p>}
        <ErrorText error={change.error} />
        {change.isSuccess && <p className="ok">✓ Contraseña cambiada</p>}
        <button disabled={change.isPending || mismatch || password.length < 8}>Guardar</button>
      </form>
    </section>
  );
}
