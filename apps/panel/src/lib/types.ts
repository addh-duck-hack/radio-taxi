import type { DriverStatus, RideStatus, UserRole } from '@radiotaxi/shared';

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
  live: {
    status: DriverStatus;
    /** Último GPS recibido. */
    updatedAt?: string;
    location?: { coordinates: [number, number] };
  };
  vehicle: Vehicle | null;
}

export interface Shift {
  id: string;
  driver: Driver;
  vehicle: Vehicle;
  startedAt: string;
}

export interface RidePlace {
  text?: string;
  references?: string;
  landmark?: { name: string; distanceM: number };
}

export interface Ride {
  id: string;
  status: RideStatus;
  channel: 'whatsapp' | 'phone';
  origin: RidePlace;
  destination?: RidePlace;
  fareEstimate?: number;
  fareFinal?: number;
  rating?: number;
  autoDispatch?: boolean;
  customer?: { id: string; name?: string; waId?: string };
  driver?: { id: string; name: string; phone: string };
  vehicle?: { id: string; unitNumber: string; plate: string };
  offers: {
    driver: { id: string; name: string } | null;
    sentAt: string;
    expiresAt?: string;
    etaS?: number;
    response?: 'accepted' | 'rejected' | 'timeout' | 'cancelled';
  }[];
  createdAt: string;
  updatedAt: string;
}
