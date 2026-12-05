import {
  BOT_TEXTS,
  BOT_TEXT_KEYS,
  isBotTextKey,
  renderTemplate,
  type BotTextKey,
  type BotTextView,
} from '@radiotaxi/shared';
import { BotText } from '../models/index.js';

interface Override {
  body: string;
  buttons: Record<string, string>;
}

/** Textos del bot ya resueltos: personalizado si existe, si no el original del catálogo. */
export class BotTexts {
  constructor(private overrides: Map<BotTextKey, Override> = new Map()) {}

  /** Texto con las variables sustituidas. */
  body(key: BotTextKey, vars: Record<string, string | undefined> = {}): string {
    return renderTemplate(this.overrides.get(key)?.body ?? BOT_TEXTS[key].body, vars);
  }

  button(key: BotTextKey, id: string): string {
    const custom = this.overrides.get(key)?.buttons[id];
    if (custom) return custom;
    const def = (BOT_TEXTS[key] as { buttons?: { id: string; title: string }[] }).buttons;
    return def?.find((b) => b.id === id)?.title ?? id;
  }

  /** Para GET /bot-messages: cada mensaje con su texto actual. */
  views(): BotTextView[] {
    return BOT_TEXT_KEYS.map((key) => {
      const def = BOT_TEXTS[key] as { body: string; buttons?: { id: string; title: string }[] };
      const o = this.overrides.get(key);
      return {
        key,
        body: o?.body ?? def.body,
        buttons: Object.fromEntries(
          (def.buttons ?? []).map((b) => [b.id, o?.buttons[b.id] || b.title]),
        ),
        customized: Boolean(o),
      };
    });
  }
}

// Caché en memoria: el bot lee los textos en cada mensaje. Se invalida al guardar desde el
// panel (mismo proceso) y caduca sola por si en el futuro hubiera más de una instancia.
const TTL_MS = 60_000;
let cache: { texts: BotTexts; at: number } | null = null;

export async function getBotTexts(): Promise<BotTexts> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.texts;
  const docs = await BotText.find();
  const overrides = new Map<BotTextKey, Override>();
  for (const d of docs) {
    if (!isBotTextKey(d.key)) continue; // mensaje que ya no existe en el catálogo
    overrides.set(d.key, { body: d.body ?? '', buttons: Object.fromEntries(d.buttons ?? []) });
  }
  cache = { texts: new BotTexts(overrides), at: Date.now() };
  return cache.texts;
}

export function invalidateBotTexts() {
  cache = null;
}
