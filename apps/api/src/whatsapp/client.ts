import type { Types } from 'mongoose';
import { OPERATOR_EVENTS, WA_LIMITS } from '@radiotaxi/shared';
import type { WhatsAppConfig } from '../config.js';
import { WaMessage } from '../models/index.js';
import { realtime } from '../realtime/emitter.js';
import { toSendableNumber } from './phone.js';
import { alerts } from '../system/alerts.js';

/** Mensajes que manda el sistema. Límites de Meta: ≤ 3 botones (título ≤ 20), ≤ 10 filas de lista. */
export type OutgoingMessage =
  | { type: 'text'; body: string }
  | { type: 'buttons'; body: string; buttons: { id: string; title: string }[] }
  | {
      type: 'list';
      body: string;
      button: string;
      rows: { id: string; title: string; description?: string }[];
    }
  /** Botón nativo "Enviar ubicación". */
  | { type: 'location_request'; body: string }
  | { type: 'location'; lat: number; lng: number; name?: string; address?: string }
  /** Solo fuera de la ventana de 24 h; la plantilla debe estar aprobada en Meta. */
  | { type: 'template'; name: string; language: string; params?: string[] };

export interface SendContext {
  customer?: Types.ObjectId;
  ride?: Types.ObjectId;
  /** Operadora que lo escribió desde el panel. */
  operator?: Types.ObjectId;
}

export interface MessageSender {
  /** @param to wa_id del cliente; se normaliza (521… → 52…) antes de enviar. */
  send(to: string, msg: OutgoingMessage, ctx?: SendContext): Promise<void>;
}

/** Avisa al panel que cambió el chat de un cliente (mensaje nuevo, entrega o atención). */
export function chatChanged(customer: Types.ObjectId | string) {
  realtime.toOperators(OPERATOR_EVENTS.chatUpdated, { customerId: String(customer) });
}

export function toGraphPayload(to: string, msg: OutgoingMessage) {
  const base = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toSendableNumber(to),
  };
  switch (msg.type) {
    case 'text':
      return {
        ...base,
        type: 'text',
        text: { body: msg.body.slice(0, WA_LIMITS.text), preview_url: false },
      };
    case 'buttons':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: msg.body.slice(0, WA_LIMITS.interactiveBody) },
          action: {
            buttons: msg.buttons.slice(0, 3).map((b) => ({
              type: 'reply',
              reply: { id: b.id, title: b.title.slice(0, 20) },
            })),
          },
        },
      };
    case 'list':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: msg.body.slice(0, WA_LIMITS.interactiveBody) },
          action: {
            button: msg.button.slice(0, 20),
            sections: [
              {
                rows: msg.rows.slice(0, 10).map((r) => ({
                  id: r.id,
                  title: r.title.slice(0, 24),
                  description: r.description?.slice(0, 72),
                })),
              },
            ],
          },
        },
      };
    case 'location_request':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'location_request_message',
          body: { text: msg.body.slice(0, WA_LIMITS.interactiveBody) },
          action: { name: 'send_location' },
        },
      };
    case 'location':
      return {
        ...base,
        type: 'location',
        location: { latitude: msg.lat, longitude: msg.lng, name: msg.name, address: msg.address },
      };
    case 'template':
      return {
        ...base,
        type: 'template',
        template: {
          name: msg.name,
          language: { code: msg.language },
          components: msg.params?.length
            ? [{ type: 'body', parameters: msg.params.map((text) => ({ type: 'text', text })) }]
            : undefined,
        },
      };
  }
}

export class WhatsAppApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
  ) {
    super(`WhatsApp API ${status}: ${JSON.stringify(body)}`);
  }

  /** Token vencido o revocado (código 190) o sin permisos: nada va a salir hasta corregirlo. */
  get isAuth() {
    const code = (this.body as { error?: { code?: number } } | null)?.error?.code;
    return this.status === 401 || code === 190 || code === 10 || code === 200;
  }
}

/** Avisa al admin cuando WhatsApp deja de aceptar los envíos. */
function reportSendFailure(err: unknown) {
  if (err instanceof WhatsAppApiError && err.isAuth) {
    alerts.raise('wa.auth', {
      level: 'critical',
      title: 'WhatsApp rechazó el token: el bot no puede contestar',
      detail:
        'Genere un token permanente nuevo (System User en Meta Business) y póngalo en WA_ACCESS_TOKEN.',
    });
    return;
  }
  alerts.raise('wa.send', {
    level: 'critical',
    title: 'No se pudieron enviar mensajes de WhatsApp',
    detail: err instanceof Error ? err.message.slice(0, 300) : String(err),
    threshold: 3,
    windowMs: 15 * 60_000,
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Cliente de la Cloud API: POST /{phone-number-id}/messages, con reintentos y registro en WaMessage. */
export class WhatsAppClient implements MessageSender {
  private url: string;

  constructor(
    private config: Pick<WhatsAppConfig, 'phoneNumberId' | 'accessToken' | 'graphVersion'>,
    private http: typeof fetch = fetch,
    private retryDelaysMs = [500, 2000],
  ) {
    this.url = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`;
  }

  async send(to: string, msg: OutgoingMessage, ctx: SendContext = {}) {
    const payload = toGraphPayload(to, msg);
    let data: { messages?: { id: string }[] };
    try {
      data = (await this.post(payload)) as typeof data;
    } catch (err) {
      reportSendFailure(err);
      throw err;
    }
    alerts.resolve('wa.auth');
    const id = data.messages?.[0]?.id;
    if (id) {
      await WaMessage.create({
        waMessageId: id,
        direction: 'out',
        type: msg.type,
        payload,
        deliveryStatus: 'accepted',
        customer: ctx.customer,
        ride: ctx.ride,
        operator: ctx.operator,
      });
      if (ctx.customer) chatChanged(ctx.customer);
    }
  }

  private async post(payload: unknown): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      let res: Response | undefined;
      try {
        res = await this.http(this.url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.config.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(10_000),
        });
      } catch (err) {
        // Error de red o timeout: se reintenta
        if (attempt >= this.retryDelaysMs.length) throw err;
      }

      if (res) {
        const body = await res.json().catch(() => null);
        if (res.ok) return body;
        const retryable = res.status === 429 || res.status >= 500;
        if (!retryable || attempt >= this.retryDelaysMs.length) {
          throw new WhatsAppApiError(res.status, body);
        }
      }
      await sleep(this.retryDelaysMs[attempt]!);
    }
  }
}
