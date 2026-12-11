import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { LoginPage } from './pages/LoginPage';
import { DriversPage } from './pages/DriversPage';
import { VehiclesPage } from './pages/VehiclesPage';
import { ShiftsPage } from './pages/ShiftsPage';
import { BotPage } from './pages/BotPage';
import { RidesPage } from './pages/RidesPage';
import { ChatsPage } from './pages/ChatsPage';
import { UsersPage } from './pages/UsersPage';
import { HistoryPage } from './pages/HistoryPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SystemPage } from './pages/SystemPage';
import { AccountPage } from './pages/AccountPage';
import { useQuery } from '@tanstack/react-query';
import {
  MODULE_INFO,
  OPERATOR_MODULES,
  type ChatSummary,
  type SystemAlert,
} from '@radiotaxi/shared';
import { api } from './lib/api';
import { useOperatorSocket } from './lib/socket';

export function App() {
  const { user, loading, logout } = useAuth();

  if (loading) return <p className="center">Cargando…</p>;
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  return <Layout user={user} logout={logout} />;
}

function Layout({ user, logout }: { user: { name: string; role: string }; logout: () => void }) {
  // Tiempo real en todo el panel: el aviso de "pide operadora" se ve desde cualquier pantalla
  const { connected } = useOperatorSocket();
  const { can } = useAuth();
  const chats = useQuery({
    queryKey: ['chats'],
    queryFn: () => api<ChatSummary[]>('/chats'),
    refetchInterval: 60_000,
    enabled: can('chats'),
  });
  const waiting = (chats.data ?? []).filter((c) => c.customer.needsHuman && !c.customer.humanBy);
  const isAdmin = user.role === 'admin';
  // Alertas del sistema (WhatsApp, Redis, respaldos): solo el admin, también por Socket.IO
  const systemAlerts = useQuery({
    queryKey: ['system', 'alerts'],
    queryFn: () => api<SystemAlert[]>('/system/alerts'),
    refetchInterval: 60_000,
    enabled: isAdmin,
  });
  const alertCount = systemAlerts.data?.length ?? 0;
  const critical = systemAlerts.data?.some((a) => a.level === 'critical');

  // El centro de operación (cola + mapa) y los chats usan toda la pantalla
  const path = useLocation().pathname;
  const fullScreen = path.startsWith('/viajes') || path.startsWith('/chats');
  // Inicio: Viajes, o el primer módulo que tenga la operadora
  const home =
    OPERATOR_MODULES.filter(can)
      .map((m) => MODULE_INFO[m].path)
      .find(Boolean) ?? '/cuenta';

  return (
    <div className="layout">
      <header className="topbar">
        <strong>RadioTaxi</strong>
        <nav>
          {can('rides') && <NavLink to="/viajes">Viajes</NavLink>}
          {can('chats') && (
            <NavLink to="/chats">
              Chats
              {waiting.length > 0 && (
                <span className="nav-alert" title="Clientes que piden operadora">
                  {waiting.length}
                </span>
              )}
            </NavLink>
          )}
          {can('history') && <NavLink to="/historial">Historial</NavLink>}
          {can('reports') && <NavLink to="/reportes">Reportes</NavLink>}
          {can('shifts') && <NavLink to="/turnos">Turnos</NavLink>}
          {can('drivers') && <NavLink to="/conductores">Conductores</NavLink>}
          {can('vehicles') && <NavLink to="/unidades">Unidades</NavLink>}
          {isAdmin && <NavLink to="/bot">Bot de WhatsApp</NavLink>}
          {isAdmin && <NavLink to="/usuarios">Usuarios</NavLink>}
          {isAdmin && <NavLink to="/configuracion">Configuración</NavLink>}
          {isAdmin && (
            <NavLink to="/estado">
              Estado
              {alertCount > 0 && (
                <span
                  className={`nav-alert${critical ? '' : ' warning'}`}
                  title="Alertas del sistema"
                >
                  {alertCount}
                </span>
              )}
            </NavLink>
          )}
        </nav>
        <span className="spacer" />
        <NavLink to="/cuenta" className="muted account-link" title="Mi cuenta: cambiar contraseña">
          {user.name} · {user.role === 'admin' ? 'Admin' : 'Operadora'}
        </NavLink>
        <button className="link" onClick={logout}>
          Salir
        </button>
      </header>
      <main className={fullScreen ? 'full' : undefined}>
        <Routes>
          {can('rides') && <Route path="/viajes" element={<RidesPage connected={connected} />} />}
          {can('chats') && <Route path="/chats/:customerId?" element={<ChatsPage />} />}
          {can('history') && <Route path="/historial" element={<HistoryPage />} />}
          {can('reports') && <Route path="/reportes" element={<ReportsPage />} />}
          {can('shifts') && <Route path="/turnos" element={<ShiftsPage />} />}
          {can('drivers') && <Route path="/conductores" element={<DriversPage />} />}
          {can('vehicles') && <Route path="/unidades" element={<VehiclesPage />} />}
          {isAdmin && <Route path="/bot/*" element={<BotPage />} />}
          {isAdmin && <Route path="/usuarios" element={<UsersPage />} />}
          {isAdmin && <Route path="/configuracion" element={<SettingsPage />} />}
          {isAdmin && <Route path="/estado" element={<SystemPage />} />}
          <Route path="/cuenta" element={<AccountPage />} />
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
      </main>
    </div>
  );
}
