import { useQuery } from '@tanstack/react-query';
import {
  BOT_TEXTS,
  BOT_TEXT_GROUPS,
  type BotTextView,
  type PaymentMethod,
} from '@radiotaxi/shared';
import { api } from '../lib/api';
import { ErrorText } from '../components/ErrorText';
import { MessageEditor } from '../components/MessageEditor';

export function BotMessagesPage() {
  const messages = useQuery({
    queryKey: ['bot-messages'],
    queryFn: () => api<BotTextView[]>('/bot-messages'),
  });
  const methods = useQuery({
    queryKey: ['payment-methods'],
    queryFn: () => api<PaymentMethod[]>('/payment-methods'),
  });
  const paymentLabels = methods.data?.filter((m) => m.active).map((m) => m.label) ?? [];

  if (messages.isPending) return <p className="muted">Cargando…</p>;

  return (
    <div className="bot-messages">
      <aside className="msg-nav">
        {BOT_TEXT_GROUPS.map((g) => (
          <a key={g.id} href={`#grupo-${g.id}`}>
            {g.label}
          </a>
        ))}
      </aside>
      <div>
        <p className="muted">
          Los textos que el bot le manda al cliente. Use <strong>*negritas*</strong> y{' '}
          <em>_cursivas_</em> como en WhatsApp. Las <code>{'{variables}'}</code> se llenan con los
          datos de cada pedido; haga clic en una para insertarla. Los cambios aplican al siguiente
          mensaje que conteste el bot.
        </p>
        <ErrorText error={messages.error} />
        {BOT_TEXT_GROUPS.map((g) => (
          <section key={g.id} id={`grupo-${g.id}`}>
            <h3 className="group-title">{g.label}</h3>
            {messages.data
              ?.filter((v) => BOT_TEXTS[v.key].group === g.id)
              .map((v) => (
                <MessageEditor key={v.key} view={v} paymentLabels={paymentLabels} />
              ))}
          </section>
        ))}
      </div>
    </div>
  );
}
