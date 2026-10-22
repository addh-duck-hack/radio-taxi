export const DRIVER_STATUSES = ['offline', 'available', 'offered', 'en_route', 'on_trip'] as const;
export type DriverStatus = (typeof DRIVER_STATUSES)[number];
