import type { DriverStatus, OperatorModule, RideStatus, UserRole } from '@radiotaxi/shared';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  /** Módulos efectivos (el admin los trae todos). */
  modules: OperatorModule[];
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
    heading?: number;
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
  /** GeoJSON: [lng, lat]. */
  location?: { coordinates: [number, number] };
}

export interface Ride {
  id: string;
  status: RideStatus;
  channel: 'whatsapp' | 'phone';
  origin: RidePlace;
  destination?: RidePlace;
  fareEstimate?: number;
  fareFinal?: number;
  distanceM?: number;
  durationS?: number;
  paymentMethod?: string;
  statusTimes?: Partial<Record<RideStatus, string>>;
  rating?: number;
  autoDispatch?: boolean;
  customer?: { id: string; name?: string; waId?: string; needsHuman?: boolean };
  /** Pedidos por teléfono: quien llamó (10 dígitos). */
  contact?: { name: string; phone: string };
  notes?: string;
  driver?: { id: string; name: string; phone: string };
  vehicle?: { id: string; unitNumber: string; plate: string; model: string; color: string };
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
