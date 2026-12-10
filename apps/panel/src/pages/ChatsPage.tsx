import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type {
  ChatMessageView,
  ChatSummary,
  ChatThread,
  OperatorHoursView,
} from '@radiotaxi/shared';
import { api } from '../lib/api';
import { RIDE_STATUS_LABEL, dialable, time, useNow } from '../lib/format';
import { ErrorText } from '../components/ErrorText';

const AUTHOR_PREFIX = { customer: '', bot: 'Bot: ', operator: 'Operadora: ' } as const;

/**
 * Chats de WhatsApp (Fase 5, parte 2). A la izquierda, primero los clientes que piden operadora;
 * a la derecha, la conversación con el bot y la operadora. Mientras la operadora atiende, el bot
 * no contesta; al terminar lo devuelve al bot.
 */
export function ChatsPage() {
  const { customerId } = useParams();
  const navigate = useNavigate();
  const chats = useQuery({
    queryKey: ['chats'],
    queryFn: () => api<ChatSummary[]>('/chats'),
    refetchInterval: 60_000,
  });
  // Cada minuto: "fuera de horario" cambia solo con el reloj
  const hours = useQuery({
    queryKey: ['operator-hours'],
    queryFn: () => api<OperatorHoursView>('/settings/operator-hours'),
    refetchInterval: 60_000,
  });

  const list = chats.data ?? [];
  const waiting = list.filter((c) => c.customer.needsHuman && !c.customer.humanBy);
  const attending = list.filter((c) => c.customer.needsHuman && c.customer.humanBy);
  const recent = list.filter((c) => !c.customer.needsHuman);

  const section = (title: string, items: ChatSummary[], alert = false) =>
    items.length > 0 && (
      <section className={`queue-col${alert ? ' alert' : ''}`}>
        <h3>
          {title} <span className="count">{items.length}</span>
        </h3>
        {items.map((c) => (
          <ChatItem
            key={c.customer.id}
            chat={c}
            selected={c.customer.id === customerId}
            onClick={() => navigate(`/chats/${c.customer.id}`)}
          />
        ))}
      </section>
    );

  return (
    <div className={`chats${customerId ? ' with-thread' : ''}`}>
      <div className="queue">
        <div className="queue-head">
          <h2>Chats</h2>
        </div>
        {hours.data && !hours.data.openNow && (
          <p className="small hours-note">
            🕐 Fuera del horario de operadoras: si un cliente pide operadora, el bot le dice el
            horario y sigue atendiendo.
          </p>
        )}
        <ErrorText error={chats.error} />
        {section('Piden operadora', waiting, true)}
        {section('Atendiendo', attending)}
        {section('Últimas 48 h', recent)}
        {chats.isSuccess && !list.length && (
          <p className="small muted">Nadie ha escrito en las últimas 48 h.</p>
        )}
      </div>
      {customerId ? (
        <Thread key={customerId} customerId={customerId} />
      ) : (
        <div className="thread-empty muted">Elija un chat de la lista.</div>
      )}
    </div>
  );
}

function ChatItem({
  chat: c,
  selected,
  onClick,
}: {
  chat: ChatSummary;
  selected: boolean;
  onClick: () => void;
}) {
  const now = useNow(30_000);
  const waitMin = c.customer.needsHumanAt
    ? Math.floor((now - Date.parse(c.customer.needsHumanAt)) / 60_000)
    : 0;
  return (
    <button className={`ride-card${selected ? ' selected' : ''}`} onClick={onClick}>
      <div className="ride-card-top">
        <strong>{c.customer.name ?? c.customer.phone}</strong>
        <span className="small muted">{c.lastAt && time(c.lastAt)}</span>
      </div>
      {c.lastText && (
        <div className="small muted chat-preview">
          {c.lastAuthor && AUTHOR_PREFIX[c.lastAuthor]}
          {c.lastText}
        </div>
      )}
      {c.customer.needsHuman && (
        <div className="small">
          {c.customer.humanBy ? (
            <span className="muted">Atiende {c.customer.humanBy.name}</span>
          ) : (
            <span className="human-flag">🙋 Esperando{waitMin >= 1 && ` hace ${waitMin} min`}</span>
          )}
        </div>
      )}
    </button>
  );
}

function Thread({ customerId }: { customerId: string }) {
  const qc = useQueryClient();
  const thread = useQuery({
    queryKey: ['chat', customerId],
    queryFn: () => api<ChatThread>(`/chats/${customerId}`),
    refetchInterval: 60_000,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['chat', customerId] });
    void qc.invalidateQueries({ queryKey: ['chats'] });
  };
  const take = useMutation({
    mutationFn: () => api(`/chats/${customerId}/take`, { method: 'POST' }),
    onSuccess: refresh,
  });
  const release = useMutation({
    mutationFn: (notify: boolean) =>
      api(`/chats/${customerId}/release`, { method: 'POST', body: { notify } }),
    onSuccess: refresh,
  });

  // Siempre al final de la conversación cuando llega algo nuevo
  const bottom = useRef<HTMLDivElement>(null);
  const count = thread.data?.messages.length ?? 0;
  // Con llaves: en Chrome reciente scrollIntoView devuelve una promesa y React la tomaría como
  // función de limpieza (al cambiar de chat tronaba con "is not a function")
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [count]);

  if (!thread.data) {
    return (
      <div className="thread">
        {thread.error ? <ErrorText error={thread.error} /> : <p className="muted">Cargando…</p>}
      </div>
    );
  }
  const t = thread.data;
  const c = t.customer;
  const phone = dialable(c.waId);

  return (
    <div className="thread">
      <header className="thread-head">
        <div>
          <strong>{c.name ?? 'Cliente sin nombre'}</strong>
          <div className="small">
            {phone && <a href={`tel:${phone}`}>{phone}</a>}
            {t.activeRide && (
              <>
                {' · '}
                <Link to={`/viajes?ride=${t.activeRide.id}`}>
                  Viaje: {RIDE_STATUS_LABEL[t.activeRide.status]}
                </Link>
              </>
            )}
          </div>
        </div>
        <span className="spacer" />
        {c.needsHuman ? (
          <>
            <span className="small muted">
              {c.humanBy ? `Atiende ${c.humanBy.name}` : 'Pide operadora'}
            </span>
            {!c.humanBy && (
              <button onClick={() => take.mutate()} disabled={take.isPending}>
                Atender
              </button>
            )}
            <button
              className="secondary"
              onClick={() => release.mutate(true)}
              disabled={release.isPending}
              title="El bot vuelve a contestar y se le avisa al cliente"
            >
              Devolver al bot
            </button>
          </>
        ) : (
          <>
            <span className="small muted">Lo atiende el bot</span>
            <button className="secondary" onClick={() => take.mutate()} disabled={take.isPending}>
              Atender
            </button>
          </>
        )}
      </header>
      <ErrorText error={take.error ?? release.error} />

      <div className="thread-messages wa-chat">
        {t.messages.map((m, i) => (
          <Message key={m.id} m={m} prev={t.messages[i - 1]} />
        ))}
        <div ref={bottom} />
      </div>

      <Composer customerId={customerId} thread={t} onSent={refresh} />
    </div>
  );
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });

const TICKS: Record<string, string> = { sent: '✓', delivered: '✓✓', read: '✓✓', failed: '⚠' };

function Message({ m, prev }: { m: ChatMessageView; prev?: ChatMessageView }) {
  const newDay = !prev || day(prev.at) !== day(m.at);
  return (
    <>
      {newDay && <div className="chat-day small">{day(m.at)}</div>}
      <div className={`chat-msg ${m.author}`}>
        {m.author !== 'customer' && (
          <div className="chat-author">
            {m.author === 'bot' ? 'Bot' : (m.operatorName ?? 'Operadora')}
          </div>
        )}
        <div className="chat-text">{m.text}</div>
        {m.location && (
          <a
            className="small"
            href={`https://www.google.com/maps?q=${m.location.lat},${m.location.lng}`}
            target="_blank"
            rel="noreferrer"
          >
            Ver en el mapa
          </a>
        )}
        {m.options && m.options.length > 0 && (
          <div className="chat-options">
            {m.options.map((o, i) => (
              <span key={i}>{o}</span>
            ))}
          </div>
        )}
        <div className="chat-meta">
          {time(m.at)}
          {m.deliveryStatus && TICKS[m.deliveryStatus] && (
            <span
              className={`tick ${m.deliveryStatus}`}
              title={m.deliveryStatus === 'failed' ? 'WhatsApp no lo pudo entregar' : undefined}
            >
              {' '}
              {TICKS[m.deliveryStatus]}
            </span>
          )}
        </div>
      </div>
    </>
  );
}

function Composer({
  customerId,
  thread: t,
  onSent,
}: {
  customerId: string;
  thread: ChatThread;
  onSent: () => void;
}) {
  const [text, setText] = useState('');
  const send = useMutation({
    mutationFn: (body: string) =>
      api(`/chats/${customerId}/messages`, { method: 'POST', body: { text: body } }),
    onSuccess: () => {
      setText('');
      onSent();
    },
  });

  if (!t.windowOpen) {
    return (
      <div className="composer closed small muted">
        Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp no deja escribirle hasta
        que vuelva a escribir. Si es urgente, llámele.
      </div>
    );
  }

  const submit = () => {
    const body = text.trim();
    if (body && !send.isPending) send.mutate(body);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="composer">
      {!t.customer.needsHuman && (
        <p className="small muted">
          Si escribe, el chat queda a su cargo y el bot deja de contestar hasta que lo devuelva.
        </p>
      )}
      <ErrorText error={send.error} />
      <div className="composer-row">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder="Escriba un mensaje (Enter envía, Shift+Enter nueva línea)"
          rows={2}
          maxLength={4096}
        />
        <button onClick={submit} disabled={!text.trim() || send.isPending}>
          {send.isPending ? 'Enviando…' : 'Enviar'}
        </button>
      </div>
    </div>
  );
}
