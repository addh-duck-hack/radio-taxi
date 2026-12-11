import type { FastifyPluginAsync } from 'fastify';
import {
  SESSION_CHANGED_EVENT,
  UserCreateInput,
  UserPasswordInput,
  UserUpdateInput,
} from '@radiotaxi/shared';
import { User, userView } from '../models/index.js';
import { hashSecret } from '../lib/password.js';
import { HttpError } from '../plugins/errors.js';
import { realtime } from '../realtime/emitter.js';

/**
 * Usuarios del panel (Fase 5, parte 4): solo el admin los da de alta, edita, les cambia la
 * contraseña y los desactiva. No se borran: los viajes y chats guardan quién los atendió.
 */
export const userRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requireRole('admin'));

  app.get('/', async () => (await User.find().sort({ active: -1, name: 1 })).map(userView));

  app.post('/', async (req, reply) => {
    const { password, ...data } = UserCreateInput.parse(req.body);
    const user = await User.create({ ...data, passwordHash: await hashSecret(password) });
    return reply.code(201).send(userView(user));
  });

  app.patch<{ Params: { id: string } }>('/:id', async (req) => {
    const data = UserUpdateInput.parse(req.body);
    const user = await User.findById(req.params.id);
    if (!user) throw new HttpError(404, 'Usuario no encontrado');

    const self = user.id === req.user.sub;
    if (self && data.active === false) throw new HttpError(400, 'No puede desactivarse a sí mismo');
    if (self && data.role && data.role !== user.role) {
      throw new HttpError(400, 'No puede cambiar su propio rol');
    }
    // Siempre debe quedar al menos un admin activo, o nadie podría administrar el panel
    const losesAdmin =
      user.role === 'admin' &&
      user.active &&
      ((data.role && data.role !== 'admin') || data.active === false);
    if (losesAdmin) {
      const others = await User.countDocuments({
        role: 'admin',
        active: true,
        _id: { $ne: user._id },
      });
      if (!others) throw new HttpError(400, 'Debe quedar al menos un administrador activo');
    }

    user.set(data);
    await user.save();
    if (data.active === false) realtime.disconnectUser(user.id);
    // Permisos o rol cambiados: su panel vuelve a leer la sesión y oculta o muestra módulos.
    // La API ya los aplica en la siguiente petición (se leen de la base en cada una).
    else if (data.modules || data.role) realtime.toUser(user.id, SESSION_CHANGED_EVENT, {});
    return userView(user);
  });

  app.put<{ Params: { id: string } }>('/:id/password', async (req, reply) => {
    const { password } = UserPasswordInput.parse(req.body);
    const user = await User.findByIdAndUpdate(req.params.id, {
      passwordHash: await hashSecret(password),
    });
    if (!user) throw new HttpError(404, 'Usuario no encontrado');
    return reply.code(204).send();
  });
};
