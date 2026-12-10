import { describe, expect, it } from 'vitest';
import { GoogleGeocoder, GooglePlaces, GoogleRouting } from '../src/routing/google.js';

/** fetch falso que guarda la petición y responde con `body`. */
function fakeFetch(body: unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const http = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { http, calls };
}

const A = { lat: 19.4326, lng: -99.1332 };
const B = { lat: 19.4204, lng: -99.1821 };

describe('Google Routes', () => {
  it('ruta: usa Essentials (sin tráfico), field mask mínima y convierte "840s"', async () => {
    const { http, calls } = fakeFetch({ routes: [{ distanceMeters: 6200, duration: '840s' }] });
    const leg = await new GoogleRouting('KEY', http).route(A, B);

    expect(leg).toEqual({ distanceM: 6200, durationS: 840 });
    const headers = calls[0]!.init!.headers as Record<string, string>;
    expect(headers['X-Goog-Api-Key']).toBe('KEY');
    expect(headers['X-Goog-FieldMask']).toBe('routes.distanceMeters,routes.duration');
    const body = JSON.parse(calls[0]!.init!.body as string);
    expect(body.routingPreference).toBe('TRAFFIC_UNAWARE');
    expect(body.origin.location.latLng).toEqual({ latitude: A.lat, longitude: A.lng });
  });

  it('ruta: null si Google no encuentra ruta', async () => {
    const { http } = fakeFetch({});
    expect(await new GoogleRouting('KEY', http).route(A, B)).toBeNull();
  });

  it('ruta: lanza error si Google responde con error', async () => {
    const { http } = fakeFetch({ error: { message: 'API key not valid' } }, 403);
    await expect(new GoogleRouting('KEY', http).route(A, B)).rejects.toThrow('403');
  });

  it('matriz: acomoda la respuesta por originIndex y marca null las rutas inexistentes', async () => {
    const { http } = fakeFetch([
      {
        originIndex: 2,
        destinationIndex: 0,
        distanceMeters: 3000,
        duration: '400s',
        condition: 'ROUTE_EXISTS',
      },
      {
        originIndex: 0,
        destinationIndex: 0,
        distanceMeters: 1000,
        duration: '120s',
        condition: 'ROUTE_EXISTS',
      },
      { originIndex: 1, destinationIndex: 0, condition: 'ROUTE_NOT_FOUND' },
    ]);
    const legs = await new GoogleRouting('KEY', http).matrix([A, B, A], B);
    expect(legs).toEqual([
      { distanceM: 1000, durationS: 120 },
      null,
      { distanceM: 3000, durationS: 400 },
    ]);
  });

  it('matriz vacía no llama a Google', async () => {
    const { http, calls } = fakeFetch([]);
    expect(await new GoogleRouting('KEY', http).matrix([], B)).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe('Google Geocoding', () => {
  it('agrega la ciudad, restringe a México y marca resultados aproximados', async () => {
    const { http, calls } = fakeFetch({
      status: 'OK',
      results: [
        {
          formatted_address: 'Av. Juárez 10, Centro, Pachuca, Hgo., México',
          partial_match: true,
          geometry: { location: { lat: 20.12, lng: -98.73 }, location_type: 'RANGE_INTERPOLATED' },
        },
      ],
    });
    const r = await new GoogleGeocoder('KEY', http).geocode('Av Juarez 10', {
      area: 'Pachuca, Hgo.',
    });

    expect(r).toEqual({
      location: { lat: 20.12, lng: -98.73 },
      formattedAddress: 'Av. Juárez 10, Centro, Pachuca, Hgo., México',
      approximate: true,
    });
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.get('address')).toBe('Av Juarez 10, Pachuca, Hgo.');
    expect(url.searchParams.get('components')).toBe('country:MX');
  });

  it('con zona de servicio: manda bounds, prefiere resultados dentro y marca los de fuera', async () => {
    const zona = { south: 20.0, west: -98.85, north: 20.2, east: -98.58 };
    const result = (address: string, lat: number, lng: number) => ({
      formatted_address: address,
      geometry: { location: { lat, lng }, location_type: 'ROOFTOP' },
    });

    const { http, calls } = fakeFetch({
      status: 'OK',
      results: [
        result('Av. Juárez 10, Toluca, Méx.', 19.29, -99.65),
        result('Av. Juárez 10, Pachuquilla, Mineral de la Reforma, Hgo.', 20.11, -98.69),
      ],
    });
    const r = await new GoogleGeocoder('KEY', http).geocode('Av Juarez 10', {
      area: 'Hidalgo',
      bounds: zona,
    });
    expect(new URL(calls[0]!.url).searchParams.get('bounds')).toBe('20,-98.85|20.2,-98.58');
    expect(r).toMatchObject({
      formattedAddress: 'Av. Juárez 10, Pachuquilla, Mineral de la Reforma, Hgo.',
      approximate: false,
    });

    const fuera = fakeFetch({
      status: 'OK',
      results: [result('Av. Juárez 10, Toluca, Méx.', 19.29, -99.65)],
    });
    const r2 = await new GoogleGeocoder('KEY', fuera.http).geocode('Av Juarez 10', {
      bounds: zona,
    });
    expect(r2!.approximate).toBe(true);
  });

  it('reverse: dirección de calle del punto, o null si no hay', async () => {
    const { http, calls } = fakeFetch({
      status: 'OK',
      results: [{ formatted_address: 'Av. Juárez 10, Centro, Pachuca, Hgo., México' }],
    });
    expect(await new GoogleGeocoder('KEY', http).reverse(A)).toBe(
      'Av. Juárez 10, Centro, Pachuca, Hgo., México',
    );
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.get('latlng')).toBe(`${A.lat},${A.lng}`);
    expect(url.searchParams.get('result_type')).toContain('street_address');
    expect(
      await new GoogleGeocoder(
        'KEY',
        fakeFetch({ status: 'ZERO_RESULTS', results: [] }).http,
      ).reverse(A),
    ).toBeNull();
  });

  it('ZERO_RESULTS → null; otros errores lanzan excepción', async () => {
    expect(
      await new GoogleGeocoder(
        'KEY',
        fakeFetch({ status: 'ZERO_RESULTS', results: [] }).http,
      ).geocode('x'),
    ).toBeNull();
    await expect(
      new GoogleGeocoder('KEY', fakeFetch({ status: 'REQUEST_DENIED', results: [] }).http).geocode(
        'x',
      ),
    ).rejects.toThrow('REQUEST_DENIED');
  });
});

describe('Google Places (lugar de referencia)', () => {
  it('pide el lugar más popular de tipos reconocibles a 500 m, con field mask Pro mínima', async () => {
    const { http, calls } = fakeFetch({
      places: [
        {
          displayName: { text: 'Basílica de Guadalupe' },
          location: { latitude: A.lat + 0.001, longitude: A.lng },
        },
      ],
    });
    const landmark = await new GooglePlaces('KEY', http).near(A);

    expect(landmark?.name).toBe('Basílica de Guadalupe');
    expect(landmark?.distanceM).toBeGreaterThan(100);
    expect(landmark?.distanceM).toBeLessThan(120);
    expect(calls[0]!.url).toBe('https://places.googleapis.com/v1/places:searchNearby');
    const headers = calls[0]!.init!.headers as Record<string, string>;
    expect(headers['X-Goog-FieldMask']).toBe('places.displayName,places.location');
    const body = JSON.parse(calls[0]!.init!.body as string);
    expect(body).toMatchObject({
      maxResultCount: 1,
      rankPreference: 'POPULARITY',
      languageCode: 'es',
      locationRestriction: {
        circle: { center: { latitude: A.lat, longitude: A.lng }, radius: 500 },
      },
    });
    expect(body.includedTypes).toContain('church');
  });

  it('null si no hay lugares cerca', async () => {
    const { http } = fakeFetch({});
    expect(await new GooglePlaces('KEY', http).near(A)).toBeNull();
  });

  it('lanza error si Google responde con error', async () => {
    const { http } = fakeFetch({ error: { message: 'Places API (New) has not been used' } }, 403);
    await expect(new GooglePlaces('KEY', http).near(A)).rejects.toThrow('403');
  });
});
