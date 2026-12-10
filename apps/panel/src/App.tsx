import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { LoginPage } from './pages/LoginPage';
import { DriversPage } from './pages/DriversPage';
import { VehiclesPage } from './pages/VehiclesPage';
import { ShiftsPage } from './pages/ShiftsPage';
import { BotPage } from './pages/BotPage';
import { RidesPage } from './pages/RidesPage';

export function App() {
  const { user, loading, logout } = useAuth();
  // El centro de operación (cola + mapa) usa toda la pantalla
  const fullScreen = useLocation().pathname.startsWith('/viajes');

  const isAdmin = user?.role === 'admin';

  if (loading) return <p className="center">Cargando…</p>;
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }

  return (
    <div className="layout">
      <header className="topbar">
        <strong>RadioTaxi</strong>
        <nav>
          <NavLink to="/viajes">Viajes</NavLink>
          <NavLink to="/turnos">Turnos</NavLink>
          <NavLink to="/conductores">Conductores</NavLink>
          <NavLink to="/unidades">Unidades</NavLink>
          {isAdmin && <NavLink to="/bot">Bot de WhatsApp</NavLink>}
        </nav>
        <span className="spacer" />
        <span className="muted">
          {user.name} · {user.role === 'admin' ? 'Admin' : 'Operadora'}
        </span>
        <button className="link" onClick={logout}>
          Salir
        </button>
      </header>
      <main className={fullScreen ? 'full' : undefined}>
        <Routes>
          <Route path="/viajes" element={<RidesPage />} />
          <Route path="/turnos" element={<ShiftsPage />} />
          <Route path="/conductores" element={<DriversPage />} />
          <Route path="/unidades" element={<VehiclesPage />} />
          {isAdmin && <Route path="/bot/*" element={<BotPage />} />}
          <Route path="*" element={<Navigate to="/viajes" replace />} />
        </Routes>
      </main>
    </div>
  );
}
