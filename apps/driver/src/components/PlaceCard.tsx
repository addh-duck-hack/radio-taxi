import type { ReactNode } from 'react';
import { landmarkLabel, shortAddress, type PlaceView } from '@radiotaxi/shared';

/**
 * Recoger / Destino pensado para leerse de un vistazo: arriba el lugar conocido cercano
 * ("Cerca de Club de Golf Pachuca"), abajo la dirección corta y las referencias del cliente.
 */
export function PlaceCard({
  tag,
  place,
  empty,
  done = false,
  children,
}: {
  tag: string;
  place: PlaceView | null;
  /** Texto si no hay lugar (ej. sin destino). */
  empty: string;
  done?: boolean;
  children?: ReactNode;
}) {
  const address = shortAddress(place?.text);
  const title = place?.landmark
    ? landmarkLabel(place.landmark)
    : address || (place ? 'Ubicación compartida por el cliente' : empty);

  return (
    <section className={done ? 'place done' : 'place'}>
      <span className="tag">{tag}</span>
      <strong>{title}</strong>
      {place?.landmark && address && <span className="address">{address}</span>}
      {place?.references && <span className="refs">“{place.references}”</span>}
      {children}
    </section>
  );
}
