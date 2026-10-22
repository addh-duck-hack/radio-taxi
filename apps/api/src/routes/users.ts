import type { FastifyPluginAsync } from 'fastify';
import { UserCreateInput } from '@radiotaxi/shared';
import { User } from '../models/index.js';
import { hashSecret } from '../lib/password.js';

export const userRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requireRole('admin'));

  app.get('/', async () => (await User.find().sort({ name: 1 })).map((u) => u.toJSON()));

  app.post('/', async (req, reply) => {
    const { password, ...data } = UserCreateInput.parse(req.body);
    const user = await User.create({ ...data, passwordHash: await hashSecret(password) });
    return reply.code(201).send(user.toJSON());
  });
};
