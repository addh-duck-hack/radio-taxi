/**
 * Interfaces propias para rutas y geocoding. Hoy las implementa Google (beta, < 1,000 viajes/mes);
 * al crecer se puede cambiar a OSRM / LocationIQ sin tocar la tarifa ni el despacho.
 */
export interface LatLng {
  lat: number;
  lng: number;
}

export interface RouteLeg {
  distanceM: number;
  durationS: number;
}

export interface RoutingProvider {
  /** Ruta en coche de A a B, o null si no hay ruta. */
  route(origin: LatLng, destination: LatLng): Promise<RouteLeg | null>;
  /** Una ruta por cada origen hacia el mismo destino (mismo orden que `origins`). */
  matrix(origins: LatLng[], destination: LatLng): Promise<(RouteLeg | null)[]>;
}

export interface GeocodeResult {
  location: LatLng;
  formattedAddress: string;
  /** true si Google solo encontró una coincidencia aproximada (calle, colonia…). */
  approximate: boolean;
}

/** Lugar conocido cerca de un punto, para que el conductor ubique la dirección ("Cerca de …"). */
export interface Landmark {
  name: string;
  /** Distancia en línea recta desde el punto, en metros. */
  distanceM: number;
}

export interface LandmarkFinder {
  /** El lugar más reconocible cerca del punto, o null si no hay ninguno. */
  near(point: LatLng): Promise<Landmark | null>;
}

/** Rectángulo de la zona de servicio (grados). */
export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface GeocodeOptions {
  /** Texto que se agrega a la búsqueda (Settings.serviceArea), ej. "Hidalgo". */
  area?: string;
  /** Zona de servicio (Settings.serviceBounds): se prefieren resultados dentro de ella. */
  bounds?: Bounds;
}

export interface Geocoder {
  geocode(address: string, opts?: GeocodeOptions): Promise<GeocodeResult | null>;
  /** Dirección (calle, número y colonia) de un punto marcado en el mapa, o null. */
  reverse(point: LatLng): Promise<string | null>;
}

export const inBounds = ({ lat, lng }: LatLng, b: Bounds) =>
  lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east;

/** GeoJSON Point ([lng, lat]) ↔ LatLng */
export const toPoint = ({ lat, lng }: LatLng) => ({
  type: 'Point' as const,
  coordinates: [lng, lat],
});
export const fromPoint = (p: { coordinates: number[] }): LatLng => ({
  lat: p.coordinates[1]!,
  lng: p.coordinates[0]!,
});
