/**
 * Lectura del payload del webhook de WhatsApp Cloud API a una forma simple.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples
 */

export type IncomingContent =
  | { kind: 'text'; text: string }
  | { kind: 'location'; lat: number; lng: number; name?: string; address?: string }
  /** Respuesta a botón o lista: `id` es el que se mandó en el mensaje interactivo. */
  | { kind: 'reply'; id: string; title: string }
  | { kind: 'unsupported'; type: string };

export interface IncomingMessage {
  id: string;
  /** wa_id del cliente (en México suele venir como 521…). */
  from: string;
  profileName?: string;
  timestamp: number;
  content: IncomingContent;
  raw: unknown;
}

export interface StatusUpdate {
  id: string;
  status: string;
  recipient: string;
  errors?: unknown;
}

interface WaWebhook {
  object?: string;
  entry?: {
    changes?: {
      field?: string;
      value?: {
        contacts?: { wa_id: string; profile?: { name?: string } }[];
        messages?: WaMessagePayload[];
        statuses?: { id: string; status: string; recipient_id: string; errors?: unknown }[];
      };
    }[];
  }[];
}

interface WaMessagePayload {
  id: string;
  from: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  interactive?: {
    type: string;
    button_reply?: { id: string; title: string };
    list_reply?: { id: string; title: string };
  };
  button?: { payload: string; text: string };
}

export function parseWebhook(body: unknown): {
  messages: IncomingMessage[];
  statuses: StatusUpdate[];
} {
  const messages: IncomingMessage[] = [];
  const statuses: StatusUpdate[] = [];
  const hook = body as WaWebhook;
  if (hook?.object !== 'whatsapp_business_account') return { messages, statuses };

  for (const entry of hook.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== 'messages' || !change.value) continue;
      const { contacts = [], messages: msgs = [], statuses: sts = [] } = change.value;

      for (const m of msgs) {
        const contact = contacts.find((c) => c.wa_id === m.from);
        messages.push({
          id: m.id,
          from: m.from,
          profileName: contact?.profile?.name,
          timestamp: Number(m.timestamp) * 1000,
          content: toContent(m),
          raw: m,
        });
      }
      for (const s of sts) {
        statuses.push({ id: s.id, status: s.status, recipient: s.recipient_id, errors: s.errors });
      }
    }
  }
  return { messages, statuses };
}

function toContent(m: WaMessagePayload): IncomingContent {
  if (m.type === 'text' && m.text) return { kind: 'text', text: m.text.body };
  if (m.type === 'location' && m.location) {
    return {
      kind: 'location',
      lat: m.location.latitude,
      lng: m.location.longitude,
      name: m.location.name,
      address: m.location.address,
    };
  }
  if (m.type === 'interactive' && m.interactive) {
    const reply = m.interactive.button_reply ?? m.interactive.list_reply;
    if (reply) return { kind: 'reply', id: reply.id, title: reply.title };
  }
  // Botón de una plantilla
  if (m.type === 'button' && m.button) {
    return { kind: 'reply', id: m.button.payload, title: m.button.text };
  }
  return { kind: 'unsupported', type: m.type };
}
