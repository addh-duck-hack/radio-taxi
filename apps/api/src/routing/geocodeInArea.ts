import { getSettings } from '../models/index.js';
import type { Geocoder } from './types.js';

/**
 * Busca una dirección escrita dentro de la zona de servicio (Settings.serviceArea y
 * serviceBounds), igual para el bot y para los pedidos por teléfono del panel.
 */
export async function geocodeInArea(geocoder: Geocoder, address: string) {
  const settings = await getSettings();
  const b = settings.serviceBounds;
  const bounds =
    b?.south != null && b.west != null && b.north != null && b.east != null
      ? { south: b.south, west: b.west, north: b.north, east: b.east }
      : undefined;
  return geocoder.geocode(address, { area: settings.serviceArea, bounds });
}
