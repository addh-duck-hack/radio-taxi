import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState, type FormEvent } from 'react';
import {
  MODULE_INFO,
  OPERATOR_MODULES,
  type OperatorModule,
  type UserRole,
} from '@radiotaxi/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { User } from '../lib/types';
import { ErrorText } from '../components/ErrorText';

const ROLE_LABEL: Record<UserRole, string> = { admin: 'Administrador', operator: 'Operadora' };

/**
 * Usuarios del panel (solo admin): operadoras y administradores. No se borran, se desactivan:
 * al desactivar a alguien su sesión se cierra en ese momento.
 */
export function UsersPage() {
  const me = useAuth().user;
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<User[]>('/users') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });

  const create = useMutation({
    mutationFn: (body: object) => api('/users', { method: 'POST', body }),
    onSuccess: refresh,
  });
  const update = useMutation({
    mutationFn: ({ id, ...body }: Partial<User> & { id: string }) =>
      api(`/users/${id}`, { method: 'PATCH', body }),
    onSuccess: refresh,
  });

  const [editing, setEditing] = useState<string | null>(null);
  const [resetting, setResetting] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string | null>(null);

  function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    create.mutate(Object.fromEntries(new FormData(formEl)), { onSuccess: () => formEl.reset() });
  }

  return (
    <section>
      <h2>Usuarios del panel</h2>
      <p className="muted">
        A cada operadora se le eligen los módulos que puede usar (<em>Permisos</em>); las nuevas
        empiezan con todos menos Reportes. El administrador tiene todo y además configura el bot, el
        despacho, los usuarios y ve el estado del sistema.
      </p>
      <form className="card inline" onSubmit={onCreate}>
        <input name="name" placeholder="Nombre" required maxLength={80} />
        <input name="email" type="email" placeholder="Correo" required />
        <select name="role" defaultValue="operator">
          <option value="operator">Operadora</option>
          <option value="admin">Administrador</option>
        </select>
        <input
          name="password"
          type="password"
          placeholder="Contraseña (mín. 8)"
          minLength={8}
          required
          autoComplete="new-password"
        />
        <button disabled={create.isPending}>Agregar</button>
      </form>
      <ErrorText error={create.error ?? update.error ?? users.error} />

      <table>
        <thead>
          <tr>
            <th>Nombre</th>
            <th>Correo</th>
            <th>Rol</th>
            <th>Módulos</th>
            <th>Activo</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {users.data?.map((u) => {
            const self = u.id === me?.id;
            if (editing === u.id) {
              return (
                <EditRow
                  key={u.id}
                  user={u}
                  self={self}
                  busy={update.isPending}
                  onCancel={() => setEditing(null)}
                  onSave={(data) =>
                    update.mutate({ id: u.id, ...data }, { onSuccess: () => setEditing(null) })
                  }
                />
              );
            }
            return (
              <Fragment key={u.id}>
                <tr className={u.active ? '' : 'inactive'}>
                  <td>
                    {u.name}
                    {self && <span className="muted small"> (usted)</span>}
                  </td>
                  <td>{u.email}</td>
                  <td>{ROLE_LABEL[u.role]}</td>
                  <td className="small">{modulesSummary(u)}</td>
                  <td>{u.active ? 'Sí' : 'No'}</td>
                  <td className="actions">
                    <button className="link" onClick={() => setEditing(u.id)}>
                      Editar
                    </button>
                    {u.role === 'operator' && (
                      <button
                        className="link"
                        onClick={() => setPermissions(permissions === u.id ? null : u.id)}
                      >
                        Permisos
                      </button>
                    )}
                    {!self && (
                      <>
                        <button
                          className="link"
                          onClick={() => setResetting(resetting === u.id ? null : u.id)}
                        >
                          Cambiar contraseña
                        </button>
                        <button
                          className="link"
                          disabled={update.isPending}
                          onClick={() => {
                            if (
                              !u.active ||
                              window.confirm(`¿Desactivar a ${u.name}? Su sesión se cerrará.`)
                            ) {
                              update.mutate({ id: u.id, active: !u.active });
                            }
                          }}
                        >
                          {u.active ? 'Desactivar' : 'Activar'}
                        </button>
                      </>
                    )}
                    {resetting === u.id && (
                      <ResetPassword user={u} onDone={() => setResetting(null)} />
                    )}
                  </td>
                </tr>
                {permissions === u.id && u.role === 'operator' && (
                  <tr className="permissions-row">
                    <td colSpan={6}>
                      <ModulesEditor
                        user={u}
                        busy={update.isPending}
                        onCancel={() => setPermissions(null)}
                        onSave={(modules) =>
                          update.mutate(
                            { id: u.id, modules },
                            { onSuccess: () => setPermissions(null) },
                          )
                        }
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <p className="small muted">
        Su propia contraseña se cambia en <em>Mi cuenta</em> (su nombre, arriba a la derecha).
      </p>
    </section>
  );
}

function EditRow({
  user,
  self,
  busy,
  onSave,
  onCancel,
}: {
  user: User;
  self: boolean;
  busy: boolean;
  onSave: (data: { name: string; email: string; role: UserRole }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState<UserRole>(user.role);
  return (
    <tr>
      <td>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </td>
      <td>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </td>
      <td>
        <select
          value={role}
          disabled={self}
          title={self ? 'No puede cambiar su propio rol' : undefined}
          onChange={(e) => setRole(e.target.value as UserRole)}
        >
          <option value="operator">Operadora</option>
          <option value="admin">Administrador</option>
        </select>
      </td>
      <td className="small">{modulesSummary(user)}</td>
      <td>{user.active ? 'Sí' : 'No'}</td>
      <td className="actions">
        <button
          className="link"
          disabled={busy || !name.trim() || !email.trim()}
          onClick={() => onSave({ name, email, role })}
        >
          Guardar
        </button>
        <button className="link" onClick={onCancel}>
          Cancelar
        </button>
      </td>
    </tr>
  );
}

function modulesSummary(u: User) {
  if (u.role === 'admin') return <span className="muted">Todos</span>;
  if (u.modules.length === 0) return <span className="human-flag">Ninguno</span>;
  if (u.modules.length === OPERATOR_MODULES.length) return 'Todos';
  return u.modules.map((m) => MODULE_INFO[m].label).join(', ');
}

/** Qué módulos puede usar una operadora. Aplica de inmediato, aunque tenga el panel abierto. */
function ModulesEditor({
  user,
  busy,
  onSave,
  onCancel,
}: {
  user: User;
  busy: boolean;
  onSave: (modules: OperatorModule[]) => void;
  onCancel: () => void;
}) {
  const [modules, setModules] = useState<OperatorModule[]>(user.modules);
  const toggle = (m: OperatorModule, on: boolean) => {
    let next = on ? [...modules, m] : modules.filter((x) => x !== m);
    // El pedido por teléfono se captura dentro de Viajes: sin Viajes no tiene dónde usarse
    if (m === 'rides' && !on) next = next.filter((x) => x !== 'phoneOrders');
    setModules(OPERATOR_MODULES.filter((k) => next.includes(k)));
  };
  const changed = modules.join() !== user.modules.join();
  return (
    <div className="modules-editor">
      <strong>Módulos de {user.name}</strong>
      <div className="modules-grid">
        {OPERATOR_MODULES.map((m) => {
          const needsRides = m === 'phoneOrders' && !modules.includes('rides');
          return (
            <label key={m} className={`checkbox${needsRides ? ' muted' : ''}`}>
              <input
                type="checkbox"
                checked={modules.includes(m)}
                disabled={needsRides}
                onChange={(e) => toggle(m, e.target.checked)}
              />
              <span>
                {MODULE_INFO[m].label}
                <span className="small muted">
                  {' '}
                  — {needsRides ? 'requiere Viajes' : MODULE_INFO[m].description}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {modules.length === 0 && (
        <p className="small human-flag">
          Sin módulos solo podrá entrar a <em>Mi cuenta</em>.
        </p>
      )}
      <div className="modules-actions">
        <button type="button" className="link" onClick={() => setModules([...OPERATOR_MODULES])}>
          Marcar todos
        </button>
        <button type="button" className="link" onClick={() => setModules([])}>
          Quitar todos
        </button>
        <span className="spacer" />
        <button type="button" className="secondary" onClick={onCancel}>
          Cancelar
        </button>
        <button type="button" disabled={busy || !changed} onClick={() => onSave(modules)}>
          Guardar permisos
        </button>
      </div>
      <p className="small muted">
        Usuarios, Configuración, Bot de WhatsApp y Estado son solo del administrador.
      </p>
    </div>
  );
}

/** El admin le pone una contraseña nueva a otro usuario (ej. la olvidó). */
function ResetPassword({ user, onDone }: { user: User; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const reset = useMutation({
    mutationFn: () => api(`/users/${user.id}/password`, { method: 'PUT', body: { password } }),
  });
  return (
    <form
      className="reset-password"
      onSubmit={(e) => {
        e.preventDefault();
        reset.mutate();
      }}
    >
      {reset.isSuccess ? (
        <span className="ok small">
          ✓ Contraseña cambiada. Désela a {user.name}.{' '}
          <button type="button" className="link" onClick={onDone}>
            Cerrar
          </button>
        </span>
      ) : (
        <>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Nueva contraseña (mín. 8)"
            minLength={8}
            autoComplete="new-password"
            autoFocus
          />
          <button disabled={password.length < 8 || reset.isPending}>Guardar</button>
          <ErrorText error={reset.error} />
        </>
      )}
    </form>
  );
}
