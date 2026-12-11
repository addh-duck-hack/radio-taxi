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
import { AccountPage } from './pages/AccountPage';
import { useQuery } from '@tanstack/react-query';
import type { ChatSummary } from '@radiotaxi/shared';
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
  const chats = useQuery({
    queryKey: ['chats'],
    queryFn: () => api<ChatSummary[]>('/chats'),
    refetchInterval: 60_000,
  });
  const waiting = (chats.data ?? []).filter((c) => c.customer.needsHuman && !c.customer.humanBy);

  // El centro de operación (cola + mapa) y los chats usan toda la pantalla
  const path = useLocation().pathname;
  const fullScreen = path.startsWith('/viajes') || path.startsWith('/chats');
  const isAdmin = user.role === 'admin';

  return (
    <div className="layout">
      <header className="topbar">
        <strong>RadioTaxi</strong>
        <nav>
          <NavLink to="/viajes">Viajes</NavLink>
          <NavLink to="/chats">
            Chats
            {waiting.length > 0 && (
              <span className="nav-alert" title="Clientes que piden operadora">
                {waiting.length}
              </span>
            )}
          </NavLink>
          <NavLink to="/historial">Historial</NavLink>
          {isAdmin && <NavLink to="/reportes">Reportes</NavLink>}
          <NavLink to="/turnos">Turnos</NavLink>
          <NavLink to="/conductores">Conductores</NavLink>
          <NavLink to="/unidades">Unidades</NavLink>
          {isAdmin && <NavLink to="/bot">Bot de WhatsApp</NavLink>}
          {isAdmin && <NavLink to="/usuarios">Usuarios</NavLink>}
          {isAdmin && <NavLink to="/configuracion">Configuración</NavLink>}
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
          <Route path="/viajes" element={<RidesPage connected={connected} />} />
          <Route path="/chats/:customerId?" element={<ChatsPage />} />
          <Route path="/historial" element={<HistoryPage />} />
          {isAdmin && <Route path="/reportes" element={<ReportsPage />} />}
          <Route path="/turnos" element={<ShiftsPage />} />
          <Route path="/conductores" element={<DriversPage />} />
          <Route path="/unidades" element={<VehiclesPage />} />
          {isAdmin && <Route path="/bot/*" element={<BotPage />} />}
          {isAdmin && <Route path="/usuarios" element={<UsersPage />} />}
          {isAdmin && <Route path="/configuracion" element={<SettingsPage />} />}
          <Route path="/cuenta" element={<AccountPage />} />
          <Route path="*" element={<Navigate to="/viajes" replace />} />
        </Routes>
      </main>
    </div>
  );
}
