import type { ReactNode } from 'react';

/** Formato de WhatsApp: *negritas*, _cursivas_ y ~tachado~. */
function formatLine(line: string): ReactNode[] {
  const parts = line.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g);
  return parts.map((part, i) => {
    const inner = part.slice(1, -1);
    if (/^\*[^*]+\*$/.test(part)) return <strong key={i}>{inner}</strong>;
    if (/^_[^_]+_$/.test(part)) return <em key={i}>{inner}</em>;
    if (/^~[^~]+~$/.test(part)) return <s key={i}>{inner}</s>;
    return part;
  });
}

export function WaText({ text }: { text: string }) {
  return (
    <>
      {text.split('\n').map((line, i) => (
        <span key={i}>
          {i > 0 && <br />}
          {formatLine(line)}
        </span>
      ))}
    </>
  );
}

/** Vista previa de un mensaje como se ve en WhatsApp. */
export function WaPreview({
  body,
  buttons = [],
  locationButton = false,
  listButton,
}: {
  body: string;
  buttons?: string[];
  locationButton?: boolean;
  listButton?: string;
}) {
  return (
    <div className="wa-chat">
      <div className="wa-bubble">
        {body ? <WaText text={body} /> : <span className="muted">(no se envía)</span>}
      </div>
      {locationButton && <div className="wa-button">📍 Enviar ubicación</div>}
      {listButton && <div className="wa-button">☰ {listButton}</div>}
      {buttons.map((b, i) => (
        <div key={i} className="wa-button">
          {b}
        </div>
      ))}
    </div>
  );
}
