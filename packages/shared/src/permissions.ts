import type { UserRole } from './roles.js';

/**
 * Módulos que el admin puede dar o quitar a cada operadora. El admin siempre tiene todos, y lo
 * que solo él configura (usuarios, configuración, bot, estado) no se puede dar a una operadora.
 * El panel oculta lo que no tiene permitido y la API lo rechaza con 403.
 */
export const OPERATOR_MODULES = [
  'rides',
  'phoneOrders',
  'chats',
  'history',
  'shifts',
  'drivers',
  'vehicles',
  'reports',
] as const;
export type OperatorModule = (typeof OPERATOR_MODULES)[number];

export const MODULE_INFO: Record<
  OperatorModule,
  { label: string; description: string; path: string | null }
> = {
  rides: {
    label: 'Viajes',
    description: 'Cola y mapa: ofrecer, buscar unidad, reasignar, corregir y cancelar viajes',
    path: '/viajes',
  },
  phoneOrders: {
    label: 'Pedidos por teléfono',
    description: 'Capturar pedidos de quien llama (dentro de Viajes)',
    path: null,
  },
  chats: {
    label: 'Chats',
    description: 'Ver y contestar las conversaciones de WhatsApp',
    path: '/chats',
  },
  history: {
    label: 'Historial',
    description: 'Buscar viajes pasados y descargar el CSV',
    path: '/historial',
  },
  shifts: { label: 'Turnos', description: 'Abrir y cerrar turnos de conductores', path: '/turnos' },
  drivers: {
    label: 'Conductores',
    description: 'Ver la lista de conductores',
    path: '/conductores',
  },
  vehicles: { label: 'Unidades', description: 'Ver la lista de unidades', path: '/unidades' },
  reports: {
    label: 'Reportes',
    description: 'KPIs, cobrado y desempeño por conductor',
    path: '/reportes',
  },
};

/** Lo que tiene una operadora nueva (y las de antes de existir los permisos): todo menos reportes. */
export const DEFAULT_OPERATOR_MODULES: readonly OperatorModule[] = OPERATOR_MODULES.filter(
  (m) => m !== 'reports',
);

/** Módulos efectivos de un usuario del panel. */
export function userModules(user: {
  role: UserRole | string;
  modules?: readonly string[] | null;
}): OperatorModule[] {
  if (user.role === 'admin') return [...OPERATOR_MODULES];
  const modules = user.modules ?? DEFAULT_OPERATOR_MODULES;
  return OPERATOR_MODULES.filter((m) => modules.includes(m));
}

/** Pedirle a la operadora que vuelva a leer su sesión (permisos cambiados). Room `user:{id}`. */
export const SESSION_CHANGED_EVENT = 'session:changed';
