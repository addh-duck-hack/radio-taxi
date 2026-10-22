export const USER_ROLES = ['admin', 'operator'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** Roles que viajan en el JWT: usuarios del panel o conductores. */
export type TokenRole = UserRole | 'driver';
