import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { BotMessagesPage } from './BotMessagesPage';
import { PaymentMethodsPage } from './PaymentMethodsPage';

/** Configuración del bot de WhatsApp (solo admin). */
export function BotPage() {
  return (
    <section>
      <h2>Bot de WhatsApp</h2>
      <nav className="tabs">
        <NavLink to="/bot/mensajes">Mensajes</NavLink>
        <NavLink to="/bot/pagos">Métodos de pago</NavLink>
      </nav>
      <Routes>
        <Route path="mensajes" element={<BotMessagesPage />} />
        <Route path="pagos" element={<PaymentMethodsPage />} />
        <Route path="*" element={<Navigate to="/bot/mensajes" replace />} />
      </Routes>
    </section>
  );
}
