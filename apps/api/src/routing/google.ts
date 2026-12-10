import { distanceMeters } from '@radiotaxi/shared';
import {
  inBounds,
  type GeocodeOptions,
  type Geocoder,
  type GeocodeResult,
  type Landmark,
  type LandmarkFinder,
  type LatLng,
  type RouteLeg,
  type RoutingProvider,
} from './types.js';

/**
 * Google Routes API (SKUs Essentials: sin tráfico en tiempo real, 10k gratis/mes cada uno)
 * y Geocoding API. Ver "Costos Estimados" en el vault.
 */
const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const MATRIX_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
const GEOCODE_URL = 'https://maps.googleapis.com/maps/api/geocode/json';
const NEARBY_URL = 'https://places.googleapis.com/v1/places:searchNearby';

type Fetch = typeof fetch;

const waypoint = ({ lat, lng }: LatLng) => ({
  location: { latLng: { latitude: lat, longitude: lng } },
});

/** "840s" → 840 */
const seconds = (d: string | undefined) => (d ? Number.parseFloat(d) : 0);

export class GoogleRouting implements RoutingProvider {
  constructor(
    private apiKey: string,
    private http: Fetch = fetch,
  ) {}

  private async post(url: string, fieldMask: string, body: unknown) {
    const res = await this.http(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': this.apiKey,
        'X-Goog-FieldMask': fieldMask,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Google Routes ${res.status}: ${await res.text()}`);
    return res.json();
  }

  async route(origin: LatLng, destination: LatLng): Promise<RouteLeg | null> {
    const data = (await this.post(ROUTES_URL, 'routes.distanceMeters,routes.duration', {
      origin: waypoint(origin),
      destination: waypoint(destination),
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE',
    })) as { routes?: { distanceMeters?: number; duration?: string }[] };
    const r = data.routes?.[0];
    if (!r) return null;
    return { distanceM: r.distanceMeters ?? 0, durationS: seconds(r.duration) };
  }

  async matrix(origins: LatLng[], destination: LatLng): Promise<(RouteLeg | null)[]> {
    if (origins.length === 0) return [];
    const data = (await this.post(
      MATRIX_URL,
      'originIndex,destinationIndex,distanceMeters,duration,condition',
      {
        origins: origins.map((o) => ({ waypoint: waypoint(o) })),
        destinations: [{ waypoint: waypoint(destination) }],
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
      },
    )) as {
      originIndex?: number;
      distanceMeters?: number;
      duration?: string;
      condition?: string;
    }[];

    // La respuesta no viene en orden: se acomoda por originIndex.
    const result: (RouteLeg | null)[] = origins.map(() => null);
    for (const el of data) {
      const i = el.originIndex ?? 0;
      if (el.condition === 'ROUTE_EXISTS') {
        result[i] = { distanceM: el.distanceMeters ?? 0, durationS: seconds(el.duration) };
      }
    }
    return result;
  }
}

export class GoogleGeocoder implements Geocoder {
  constructor(
    private apiKey: string,
    private http: Fetch = fetch,
  ) {}

  async geocode(
    address: string,
    { area, bounds }: GeocodeOptions = {},
  ): Promise<GeocodeResult | null> {
    const params = new URLSearchParams({
      address: area ? `${address}, ${area}` : address,
      key: this.apiKey,
      language: 'es',
      region: 'mx',
      components: 'country:MX',
    });
    // Sesgo (no filtro): Google prefiere resultados dentro del rectángulo
    if (bounds) {
      params.set('bounds', `${bounds.south},${bounds.west}|${bounds.north},${bounds.east}`);
    }
    const url = new URL(GEOCODE_URL);
    url.search = params.toString();

    const res = await this.http(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Google Geocoding ${res.status}`);
    const data = (await res.json()) as {
      status: string;
      error_message?: string;
      results: {
        formatted_address: string;
        partial_match?: boolean;
        geometry: { location: LatLng; location_type: string };
      }[];
    };
    if (data.status === 'ZERO_RESULTS') return null;
    if (data.status !== 'OK') {
      throw new Error(`Google Geocoding ${data.status}: ${data.error_message ?? ''}`);
    }

    // El primero dentro de la zona de servicio; si ninguno, el primero (se marcará aproximado)
    const r =
      data.results.find((x) => !bounds || inBounds(x.geometry.location, bounds)) ??
      data.results[0]!;
    const location = { lat: r.geometry.location.lat, lng: r.geometry.location.lng };
    return {
      location,
      formattedAddress: r.formatted_address,
      approximate:
        Boolean(r.partial_match) ||
        r.geometry.location_type === 'APPROXIMATE' ||
        (bounds !== undefined && !inBounds(location, bounds)),
    };
  }

  async reverse({ lat, lng }: LatLng): Promise<string | null> {
    const url = new URL(GEOCODE_URL);
    url.search = new URLSearchParams({
      latlng: `${lat},${lng}`,
      key: this.apiKey,
      language: 'es',
      // Solo direcciones de calle: sin esto el primero puede ser la colonia o el municipio
      result_type: 'street_address|premise|subpremise|intersection|route',
    }).toString();
    const res = await this.http(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Google Geocoding ${res.status}`);
    const data = (await res.json()) as {
      status: string;
      error_message?: string;
      results: { formatted_address: string }[];
    };
    if (data.status === 'ZERO_RESULTS') return null;
    if (data.status !== 'OK') {
      throw new Error(`Google Geocoding ${data.status}: ${data.error_message ?? ''}`);
    }
    return data.results[0]?.formatted_address ?? null;
  }
}

/**
 * Tipos de lugar que un taxista reconoce como referencia (tabla A de Places API: solo esos se
 * pueden usar como filtro). Sin tiendas, restaurantes ni paradas de camión: hay demasiados.
 */
export const LANDMARK_TYPES = [
  'tourist_attraction',
  'historical_landmark',
  'historical_place',
  'cultural_landmark',
  'monument',
  'museum',
  'church',
  'park',
  'city_park',
  'plaza',
  'shopping_mall',
  'supermarket',
  'university',
  'hospital',
  'stadium',
  'arena',
  'sports_complex',
  'golf_course',
  'zoo',
  'city_hall',
  'bus_station',
  'train_station',
  'airport',
];

/** Radio de búsqueda: más lejos ya no sirve como referencia. */
const LANDMARK_RADIUS_M = 500;

/**
 * Places API (New) Nearby Search: el lugar más popular de esos tipos a menos de 500 m.
 * SKU "Nearby Search Pro": USD 32 por 1,000, con 5,000 gratis al mes (se consulta 2 veces
 * por viaje: origen y destino).
 */
export class GooglePlaces implements LandmarkFinder {
  constructor(
    private apiKey: string,
    private http: Fetch = fetch,
  ) {}

  async near(point: LatLng): Promise<Landmark | null> {
    const res = await this.http(NEARBY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': this.apiKey,
        'X-Goog-FieldMask': 'places.displayName,places.location',
      },
      body: JSON.stringify({
        includedTypes: LANDMARK_TYPES,
        maxResultCount: 1,
        rankPreference: 'POPULARITY',
        languageCode: 'es',
        regionCode: 'MX',
        locationRestriction: {
          circle: {
            center: { latitude: point.lat, longitude: point.lng },
            radius: LANDMARK_RADIUS_M,
          },
        },
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`Google Places ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as {
      places?: {
        displayName?: { text?: string };
        location?: { latitude: number; longitude: number };
      }[];
    };
    const place = data.places?.[0];
    const name = place?.displayName?.text?.trim();
    if (!place || !name) return null;
    const distanceM = place.location
      ? Math.round(
          distanceMeters(point, { lat: place.location.latitude, lng: place.location.longitude }),
        )
      : 0;
    return { name, distanceM };
  }
}
