import { z } from 'zod';
import { WA_LIMITS } from './botTexts.js';
import type { RideStatus } from './rideStatus.js';

/**
 * Chat de WhatsApp en el panel: la operadora lee la conversación del cliente con el bot,
 * la atiende (el bot se calla) y la devuelve al bot cuando termina.
 */

/** Meta solo deja escribir texto libre hasta 24 h después del último mensaje del cliente. */
export const WA_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Chats que se listan aunque nadie pida operadora. */
export const CHAT_RECENT_MS = 48 * 60 * 60 * 1000;

export const ChatSendInput = z.object({
  text: z.string().trim().min(1, 'Escriba un mensaje').max(WA_LIMITS.text),
});
export type ChatSendInput = z.infer<typeof ChatSendInput>;

export const ChatReleaseInput = z.object({
  /** Mandar al cliente el aviso de que vuelve a atenderle el asistente. */
  notify: z.boolean().default(true),
});

export type ChatAuthor = 'customer' | 'bot' | 'operator';

export interface ChatMessageView {
  id: string;
  direction: 'in' | 'out';
  author: ChatAuthor;
  /** Nombre de la operadora que lo escribió. */
  operatorName?: string;
  /** Texto legible (respuestas a botones, ubicaciones y plantillas incluidas). */
  text: string;
  /** Botones u opciones de lista que se le ofrecieron al cliente. */
  options?: string[];
  location?: { lat: number; lng: number };
  at: string;
  /** Salientes: sent, delivered, read o failed. */
  deliveryStatus?: string;
}

export interface ChatCustomerView {
  id: string;
  name?: string;
  phone?: string;
  waId: string;
  needsHuman: boolean;
  needsHumanAt?: string;
  /** Operadora que lo atiende. */
  humanBy?: { id: string; name: string };
}

export interface ChatSummary {
  customer: ChatCustomerView;
  lastAt?: string;
  lastText?: string;
  lastAuthor?: ChatAuthor;
}

export interface ChatThread {
  customer: ChatCustomerView;
  /** Último mensaje del cliente; la ventana de 24 h cuenta desde aquí. */
  lastInboundAt?: string;
  windowOpen: boolean;
  activeRide?: { id: string; status: RideStatus };
  messages: ChatMessageView[];
}
