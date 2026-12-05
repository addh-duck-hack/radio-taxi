import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  BOT_TEXTS,
  WA_LIMITS,
  maxLength,
  renderTemplate,
  validateBotText,
  type BotTextDef,
  type BotTextView,
} from '@radiotaxi/shared';
import { api } from '../lib/api';
import { ErrorText } from './ErrorText';
import { WaPreview } from './WaPreview';

interface Props {
  view: BotTextView;
  /** Nombres de los métodos de pago activos, para la vista previa de "¿Cómo va a pagar?". */
  paymentLabels: string[];
}

export function MessageEditor({ view, paymentLabels }: Props) {
  const def: BotTextDef = BOT_TEXTS[view.key];
  const qc = useQueryClient();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [body, setBody] = useState(view.body);
  const [buttons, setButtons] = useState(view.buttons);

  // Si cambia lo guardado (otro admin, restaurar), se recarga el formulario
  useEffect(() => {
    setBody(view.body);
    setButtons(view.buttons);
  }, [view]);

  const onSuccess = (saved: BotTextView) => {
    qc.setQueryData<BotTextView[]>(['bot-messages'], (list) =>
      list?.map((v) => (v.key === saved.key ? saved : v)),
    );
  };
  const save = useMutation({
    mutationFn: () =>
      api<BotTextView>(`/bot-messages/${view.key}`, { method: 'PUT', body: { body, buttons } }),
    onSuccess,
  });
  const restore = useMutation({
    mutationFn: () => api<BotTextView>(`/bot-messages/${view.key}`, { method: 'DELETE' }),
    onSuccess,
  });

  const dirty =
    body !== view.body || Object.entries(buttons).some(([id, t]) => t !== view.buttons[id]);
  const errors = validateBotText(view.key, { body, buttons });
  const limit = maxLength(def);

  function insertVar(name: string) {
    const el = textarea.current;
    const token = `{${name}}`;
    const start = el?.selectionStart ?? body.length;
    const end = el?.selectionEnd ?? body.length;
    setBody(body.slice(0, start) + token + body.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  // Vista previa con los valores de ejemplo de cada variable
  const examples = Object.fromEntries((def.vars ?? []).map((v) => [v.name, v.example]));
  const previewBody = renderTemplate(body, examples);
  const isPayment = view.key === 'askPayment';
  const previewButtons = isPayment
    ? paymentLabels.length <= 3
      ? paymentLabels
      : []
    : (def.buttons ?? []).map((b) => buttons[b.id] ?? b.title);

  return (
    <article className="card msg-editor" id={`msg-${view.key}`}>
      <div className="msg-form">
        <header>
          <h3>{def.label}</h3>
          {view.customized && <span className="badge custom">Personalizado</span>}
        </header>
        <p className="muted small">{def.help}</p>

        <textarea
          ref={textarea}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={Math.min(10, Math.max(3, body.split('\n').length + 1))}
          placeholder={def.optional ? 'Vacío: no se envía' : undefined}
        />
        <div className="msg-meta">
          <span className={body.trim().length > limit ? 'counter over' : 'counter'}>
            {body.trim().length}/{limit}
          </span>
          {def.vars?.map((v) => (
            <button
              key={v.name}
              type="button"
              className="chip"
              title={v.description}
              onClick={() => insertVar(v.name)}
            >
              {`{${v.name}}`}
            </button>
          ))}
        </div>

        {def.buttons && (
          <div className="msg-buttons">
            {def.buttons.map((b) => (
              <label key={b.id}>
                <span className="small muted">Botón: {b.description}</span>
                <input
                  value={buttons[b.id] ?? ''}
                  maxLength={WA_LIMITS.buttonTitle}
                  onChange={(e) => setButtons({ ...buttons, [b.id]: e.target.value })}
                />
              </label>
            ))}
          </div>
        )}

        {dirty && errors.length > 0 && <p className="error">{errors.join('. ')}</p>}
        <ErrorText error={save.error ?? restore.error} />

        <div className="msg-actions">
          <button
            type="button"
            disabled={!dirty || errors.length > 0 || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? 'Guardando…' : 'Guardar'}
          </button>
          {dirty && (
            <button
              type="button"
              className="link"
              onClick={() => {
                setBody(view.body);
                setButtons(view.buttons);
              }}
            >
              Descartar cambios
            </button>
          )}
          {view.customized && (
            <button
              type="button"
              className="link"
              disabled={restore.isPending}
              onClick={() => {
                if (window.confirm('¿Restaurar el texto original de este mensaje?')) {
                  restore.mutate();
                }
              }}
            >
              Restaurar original
            </button>
          )}
          {save.isSuccess && !dirty && <span className="small ok">Guardado ✓</span>}
        </div>
      </div>

      <div className="msg-preview">
        <span className="small muted">Vista previa</span>
        <WaPreview
          body={previewBody}
          buttons={previewButtons}
          locationButton={def.kind === 'location_request'}
          listButton={isPayment && paymentLabels.length > 3 ? buttons.list : undefined}
        />
        {def.kind === 'fragment' && (
          <p className="small muted">Se agrega como parte de otro mensaje.</p>
        )}
      </div>
    </article>
  );
}
