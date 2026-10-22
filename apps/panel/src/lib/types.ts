import type { DriverStatus, UserRole } from '@radiotaxi/shared';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface Vehicle {
  id: string;
  plate: string;
  unitNumber: string;
  model: string;
  color: string;
  active: boolean;
}

export interface Driver {
  id: string;
  name: string;
  phone: string;
  active: boolean;
  live: { status: DriverStatus; updatedAt?: string };
  vehicle: Vehicle | null;
}

export interface Shift {
  id: string;
  driver: Driver;
  vehicle: Vehicle;
  startedAt: string;
}
