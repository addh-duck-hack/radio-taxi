import { describe, expect, it } from 'vitest';
import { RIDE_STATUSES, canTransition, isFinalStatus } from '../src/rideStatus.js';

describe('transiciones del viaje', () => {
  it('sigue el camino feliz completo', () => {
    const path = [
      'draft',
      'pending_review',
      'dispatching',
      'assigned',
      'driver_arriving',
      'arrived',
      'in_progress',
      'completed',
    ] as const;
    for (let i = 0; i < path.length - 1; i++) {
      expect(canTransition(path[i], path[i + 1])).toBe(true);
    }
  });

  it('no permite saltarse estados', () => {
    expect(canTransition('draft', 'assigned')).toBe(false);
    expect(canTransition('dispatching', 'in_progress')).toBe(false);
  });

  it('un viaje en curso no se puede cancelar', () => {
    expect(canTransition('in_progress', 'cancelled')).toBe(false);
  });

  it('si el conductor cancela tras aceptar, vuelve a buscar unidad', () => {
    expect(canTransition('assigned', 'dispatching')).toBe(true);
  });

  it('solo completed y cancelled son finales', () => {
    const finals = RIDE_STATUSES.filter(isFinalStatus);
    expect(finals).toEqual(['completed', 'cancelled']);
  });
});
