export const RIDE_STATUSES = [
  'draft',
  'pending_review',
  'dispatching',
  'assigned',
  'driver_arriving',
  'arrived',
  'in_progress',
  'completed',
  'cancelled',
  'no_driver',
] as const;
export type RideStatus = (typeof RIDE_STATUSES)[number];

/** Transiciones permitidas del viaje. Ver la nota "Estados del Viaje" del vault. */
export const RIDE_TRANSITIONS: Record<RideStatus, readonly RideStatus[]> = {
  draft: ['pending_review', 'dispatching', 'cancelled'],
  pending_review: ['dispatching', 'cancelled'],
  dispatching: ['assigned', 'no_driver', 'cancelled'],
  no_driver: ['dispatching', 'cancelled'],
  // Si el conductor cancela tras aceptar, el viaje vuelve a buscar unidad.
  assigned: ['driver_arriving', 'dispatching', 'cancelled'],
  driver_arriving: ['arrived', 'dispatching', 'cancelled'],
  arrived: ['in_progress', 'cancelled'],
  in_progress: ['completed'],
  completed: [],
  cancelled: [],
};

export function canTransition(from: RideStatus, to: RideStatus): boolean {
  return RIDE_TRANSITIONS[from].includes(to);
}

export function isFinalStatus(status: RideStatus): boolean {
  return RIDE_TRANSITIONS[status].length === 0;
}
