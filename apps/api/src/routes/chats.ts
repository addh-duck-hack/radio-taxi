import type { FastifyPluginAsync } from 'fastify';
import { ChatReleaseInput, ChatSendInput } from '@radiotaxi/shared';
import { getThread, listChats, releaseChat, sendOperatorMessage, takeChat } from '../chat/chat.js';

/** Chat de WhatsApp del panel: lista, conversación, contestar, atender y devolver al bot. */
export const chatRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requireRole('admin', 'operator'));

  app.get('/', async () => listChats());

  app.get<{ Params: { id: string } }>('/:id', async (req) => getThread(req.params.id));

  app.post<{ Params: { id: string } }>('/:id/messages', async (req, reply) => {
    const { text } = ChatSendInput.parse(req.body);
    await sendOperatorMessage(req.params.id, req.user.sub, text);
    return reply.code(201).send({ ok: true });
  });

  app.post<{ Params: { id: string } }>('/:id/take', async (req) => {
    await takeChat(req.params.id, req.user.sub);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/:id/release', async (req) => {
    const { notify } = ChatReleaseInput.parse(req.body ?? {});
    await releaseChat(req.params.id, notify);
    return { ok: true };
  });
};
