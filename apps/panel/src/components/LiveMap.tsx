import { useEffect, useRef, useState } from 'react';
import {
  GeoJSONSource,
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre busca su worker junto a su propio archivo, pero al empaquetar con Vite
// ese archivo ya no existe: se publica aparte y se le indica la ruta.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { DRIVER_STATUS_LABEL, GPS_STALE_MS, RIDE_STATUS_LABEL, useNow } from '../lib/format';
import type { Driver, Ride, RidePlace } from '../lib/types';
import { DEFAULT_CENTER as CENTER } from '../lib/geo';

setWorkerUrl(workerUrl);

/**
 * Mapa base de OpenFreeMap (datos de OpenStreetMap): gratis, sin clave ni límite de uso.
 * Si algún día falla, se puede cambiar por otro estilo de MapLibre sin tocar el resto.
 */
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const DEFAULT_CENTER: [number, number] = [CENTER.lng, CENTER.lat];

export interface PlaceEdit {
  which: 'origin' | 'destination';
  lat: number;
  lng: number;
}

interface Props {
  drivers: Driver[];
  rides: Ride[];
  selectedId: string | null;
  onSelect: (rideId: string) => void;
  /** Modo "corregir dirección": un pin que se arrastra (o se pone con un clic). */
  edit: PlaceEdit | null;
  onEditMove: (pos: { lat: number; lng: number }) => void;
}

const coords = (p?: RidePlace) => p?.location?.coordinates;

interface LineFeature {
  type: 'Feature';
  properties: { color: string };
  geometry: { type: 'LineString'; coordinates: [number, number][] };
}

/** Pin del mapa como elemento HTML (MapLibre solo lo coloca). */
function el(className: string, text: string, title: string) {
  const div = document.createElement('div');
  div.className = className;
  div.textContent = text;
  div.title = title;
  return div;
}

/** Cambia nuestras clases sin quitar las de MapLibre (maplibregl-marker…, que lo posicionan). */
function setClass(node: HTMLElement, cls: string) {
  const keep = [...node.classList].filter((c) => c.startsWith('maplibregl-'));
  node.className = [...keep, cls].join(' ');
}

function driverClass(d: Driver, now: number) {
  const stale = !d.live.updatedAt || now - Date.parse(d.live.updatedAt) > GPS_STALE_MS;
  return `map-unit ${stale ? 'stale' : d.live.status}`;
}

export function LiveMap({ drivers, rides, selectedId, onSelect, edit, onEditMove }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const driverMarkers = useRef(new Map<string, Marker>());
  const rideMarkers = useRef(new Map<string, Marker>());
  const editMarker = useRef<Marker | null>(null);
  /** De qué lugar es el pin (A o B): si cambia, se vuelve a crear con la otra letra. */
  const editWhich = useRef<PlaceEdit['which'] | null>(null);
  const framed = useRef(false);
  const [loaded, setLoaded] = useState(false);
  // Para que una unidad que dejó de mandar GPS se pinte gris aunque no lleguen eventos
  const tick = useNow(15_000);
  // Callbacks actuales sin volver a crear el mapa
  const cb = useRef({ onSelect, onEditMove, edit });
  cb.current = { onSelect, onEditMove, edit };

  // Crear el mapa una sola vez
  useEffect(() => {
    const m = new MapLibreMap({
      container: box.current!,
      style: STYLE_URL,
      center: DEFAULT_CENTER,
      zoom: 12,
      attributionControl: { compact: true },
    });
    m.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    m.on('load', () => {
      m.addSource('links', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addLayer({
        id: 'links',
        type: 'line',
        source: 'links',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 3,
          'line-dasharray': [2, 2],
        },
      });
      setLoaded(true);
    });
    // Corrigiendo una dirección: un clic en el mapa también mueve el pin
    m.on('click', (e) => {
      if (cb.current.edit) cb.current.onEditMove({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    });
    map.current = m;
    const markers = [driverMarkers.current, rideMarkers.current];
    return () => {
      for (const set of markers) set.clear();
      editMarker.current = null;
      m.remove();
      map.current = null;
    };
  }, []);

  // Unidades: se crean, mueven o quitan según el estado actual
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const now = Date.now();
    const seen = new Set<string>();
    for (const d of drivers) {
      const pos = d.live.location?.coordinates;
      if (!pos || d.live.status === 'offline' || !d.active) continue;
      seen.add(d.id);
      const label = d.vehicle ? d.vehicle.unitNumber : d.name.slice(0, 2).toUpperCase();
      const title = `${d.name}${d.vehicle ? ` · #${d.vehicle.unitNumber}` : ''} — ${DRIVER_STATUS_LABEL[d.live.status]}`;
      let marker = driverMarkers.current.get(d.id);
      if (!marker) {
        marker = new Marker({ element: el('', label, title) }).setLngLat(pos).addTo(m);
        driverMarkers.current.set(d.id, marker);
      }
      const node = marker.getElement();
      marker.setLngLat(pos);
      setClass(node, driverClass(d, now));
      node.textContent = label;
      node.title = title;
    }
    for (const [id, marker] of driverMarkers.current) {
      if (!seen.has(id)) {
        marker.remove();
        driverMarkers.current.delete(id);
      }
    }
  }, [drivers, tick]);

  // Pedidos: pin en el punto de recogida; el seleccionado además con su destino
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const want = new Map<
      string,
      { pos: [number, number]; cls: string; text: string; title: string }
    >();
    for (const r of rides) {
      const o = coords(r.origin);
      if (!o) continue;
      const sel = r.id === selectedId;
      want.set(r.id, {
        pos: o,
        cls: `map-ride ride-${r.status}${sel ? ' selected' : ''}`,
        text: sel ? 'A' : '',
        title: `${r.customer?.name ?? 'Cliente'} — ${RIDE_STATUS_LABEL[r.status]}`,
      });
      const d = coords(r.destination);
      if (sel && d) {
        want.set(`${r.id}:dest`, {
          pos: d,
          cls: 'map-ride dest selected',
          text: 'B',
          title: 'Destino',
        });
      }
    }
    for (const [key, w] of want) {
      let marker = rideMarkers.current.get(key);
      if (!marker) {
        const node = el(w.cls, w.text, w.title);
        const rideId = key.split(':')[0]!;
        node.addEventListener('click', (e) => {
          e.stopPropagation();
          cb.current.onSelect(rideId);
        });
        marker = new Marker({ element: node, anchor: 'center' }).setLngLat(w.pos).addTo(m);
        rideMarkers.current.set(key, marker);
      }
      const node = marker.getElement();
      marker.setLngLat(w.pos);
      setClass(node, w.cls);
      node.textContent = w.text;
      node.title = w.title;
    }
    for (const [key, marker] of rideMarkers.current) {
      if (!want.has(key)) {
        marker.remove();
        rideMarkers.current.delete(key);
      }
    }

    // Líneas punteadas: recogida → destino y conductor → recogida (no es la ruta exacta)
    const ride = rides.find((r) => r.id === selectedId);
    const features: LineFeature[] = [];
    const o = coords(ride?.origin);
    const d = coords(ride?.destination);
    if (o && d) features.push(line(o, d, '#6b7280'));
    const driverPos = drivers.find((x) => x.id === ride?.driver?.id)?.live.location?.coordinates;
    if (o && driverPos && ride && ['assigned', 'driver_arriving'].includes(ride.status)) {
      features.push(line(driverPos, o, '#1d4ed8'));
    }
    const src = m.getSource('links') as GeoJSONSource | undefined;
    void src?.setData({ type: 'FeatureCollection', features });
  }, [rides, drivers, selectedId, loaded]);

  // Encuadre: la primera vez todo lo que hay; al elegir un pedido, ese pedido
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const ride = rides.find((r) => r.id === selectedId);
    const points: [number, number][] = [];
    if (ride) {
      for (const p of [coords(ride.origin), coords(ride.destination)]) if (p) points.push(p);
      const dp = drivers.find((x) => x.id === ride.driver?.id)?.live.location?.coordinates;
      if (dp) points.push(dp);
    } else if (!framed.current) {
      for (const r of rides) {
        const p = coords(r.origin);
        if (p) points.push(p);
      }
      for (const d of drivers) {
        const p = d.live.location?.coordinates;
        if (p && d.live.status !== 'offline') points.push(p);
      }
    }
    if (!points.length) return;
    framed.current = true;
    if (points.length === 1) {
      m.easeTo({ center: points[0], zoom: Math.max(m.getZoom(), 14) });
      return;
    }
    const bounds = points.reduce((b, p) => b.extend(p), new LngLatBounds(points[0], points[0]));
    m.fitBounds(bounds, { padding: 60, maxZoom: 15 });
    // Solo al cambiar de pedido (o la primera vez), no con cada GPS
  }, [selectedId, rides.length > 0 || drivers.length > 0]);

  // Pin arrastrable para corregir la dirección
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!edit || editWhich.current !== edit.which) {
      editMarker.current?.remove();
      editMarker.current = null;
      editWhich.current = null;
      if (!edit) return;
    }
    if (!editMarker.current) {
      editWhich.current = edit.which;
      const marker = new Marker({
        element: el('map-ride editing', edit.which === 'origin' ? 'A' : 'B', 'Arrástrelo'),
        anchor: 'center',
        draggable: true,
      })
        .setLngLat([edit.lng, edit.lat])
        .addTo(m);
      marker.on('dragend', () => {
        const p = marker.getLngLat();
        cb.current.onEditMove({ lat: p.lat, lng: p.lng });
      });
      editMarker.current = marker;
      m.easeTo({ center: [edit.lng, edit.lat], zoom: Math.max(m.getZoom(), 16) });
    } else {
      editMarker.current.setLngLat([edit.lng, edit.lat]);
    }
  }, [edit]);

  // La clase se cambia a mano: si React reescribe className se pierden las de MapLibre
  // (maplibregl-map, que posiciona el lienzo) y el mapa se sale de su columna.
  useEffect(() => {
    box.current?.classList.toggle('editing', !!edit);
  }, [!!edit]);

  return <div ref={box} className="live-map" />;
}

function line(a: [number, number], b: [number, number], color: string): LineFeature {
  return {
    type: 'Feature',
    properties: { color },
    geometry: { type: 'LineString', coordinates: [a, b] },
  };
}
