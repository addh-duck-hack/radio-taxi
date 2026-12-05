import type { FastifyPluginAsync } from 'fastify';
import {
  BOT_TEXTS,
  BotTextUpdateInput,
  isBotTextKey,
  validateBotText,
  type BotTextDef,
  type BotTextKey,
} from '@radiotaxi/shared';
import { BotText } from '../models/index.js';
import { HttpError } from '../plugins/errors.js';
import { getBotTexts, invalidateBotTexts } from '../bot/texts.js';

/** Mensajes que el bot manda al cliente: ver, personalizar y restaurar (solo admin). */
export const botMessageRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requireRole('admin'));

  const keyOf = (key: string): BotTextKey => {
    if (!isBotTextKey(key)) throw new HttpError(404, 'Mensaje no encontrado');
    return key;
  };
  const view = async (key: BotTextKey) => (await getBotTexts()).views().find((v) => v.key === key)!;

  app.get('/', async () => (await getBotTexts()).views());

  app.put<{ Params: { key: string } }>('/:key', async (req) => {
    const key = keyOf(req.params.key);
    const input = BotTextUpdateInput.parse(req.body);
    const errors = validateBotText(key, input);
    if (errors.length) throw new HttpError(400, errors.join('. '));

    const def: BotTextDef = BOT_TEXTS[key];
    const body = input.body.trim();
    // Solo se guardan los botones que cambian respecto al original
    const buttons = Object.fromEntries(
      (def.buttons ?? [])
        .map((b) => [b.id, input.buttons[b.id]?.trim() ?? b.title] as const)
        .filter(([id, title]) => title !== def.buttons!.find((b) => b.id === id)!.title),
    );

    if (body === def.body && Object.keys(buttons).length === 0) {
      await BotText.deleteOne({ key }); // igual al original: deja de estar personalizado
    } else {
      await BotText.findOneAndUpdate(
        { key },
        { key, body, buttons, updatedBy: req.user.sub },
        { upsert: true },
      );
    }
    invalidateBotTexts();
    return view(key);
  });

  /** Restaurar el texto original. */
  app.delete<{ Params: { key: string } }>('/:key', async (req) => {
    const key = keyOf(req.params.key);
    await BotText.deleteOne({ key });
    invalidateBotTexts();
    return view(key);
  });
};
