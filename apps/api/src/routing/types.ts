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

export interface Geocoder {
  /** @param area ciudad que se agrega a la búsqueda (Settings.serviceArea), ej. "Pachuca, Hgo." */
  geocode(address: string, area?: string): Promise<GeocodeResult | null>;
}

/** GeoJSON Point ([lng, lat]) ↔ LatLng */
export const toPoint = ({ lat, lng }: LatLng) => ({
  type: 'Point' as const,
  coordinates: [lng, lat],
});
export const fromPoint = (p: { coordinates: number[] }): LatLng => ({
  lat: p.coordinates[1]!,
  lng: p.coordinates[0]!,
});
