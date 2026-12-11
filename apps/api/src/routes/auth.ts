import type { FastifyPluginAsync } from 'fastify';
import { DriverLoginInput, LoginInput, OwnPasswordInput } from '@radiotaxi/shared';
import { Driver, User, userView } from '../models/index.js';
import { hashSecret, verifySecret } from '../lib/password.js';
import { HttpError } from '../plugins/errors.js';

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post('/login', async (req) => {
    const { email, password } = LoginInput.parse(req.body);
    const account = `user:${email.toLowerCase()}`;
    app.failures.check(req.ip, account);
    const user = await User.findOne({ email, active: true });
    if (!user || !(await verifySecret(password, user.passwordHash))) {
      app.failures.fail(req.ip, account);
      req.log.warn({ ip: req.ip }, 'login del panel fallido');
      throw new HttpError(401, 'Correo o contraseña incorrectos');
    }
    app.failures.succeed(account);
    const token = app.jwt.sign({ sub: user.id, role: user.role });
    return { token, user: userView(user) };
  });

  app.post('/driver-login', async (req) => {
    const { phone, pin } = DriverLoginInput.parse(req.body);
    // El PIN es de 4 dígitos: sin este tope se adivina en minutos
    const account = `driver:${phone}`;
    app.failures.check(req.ip, account);
    const driver = await Driver.findOne({ phone, active: true });
    if (!driver || !(await verifySecret(pin, driver.pinHash))) {
      app.failures.fail(req.ip, account);
      req.log.warn({ ip: req.ip }, 'login de conductor fallido');
      throw new HttpError(401, 'Teléfono o PIN incorrectos');
    }
    app.failures.succeed(account);
    // 7 días: un turno largo no debe cerrar la sesión a media jornada. Para sacar a un conductor
    // se le desactiva en el panel (GET /driver/me responde 401 y la app cierra sesión).
    const token = app.jwt.sign({ sub: driver.id, role: 'driver' }, { expiresIn: '7d' });
    return { token, driver: driver.toJSON() };
  });

  app.get('/me', { preHandler: app.requireRole('admin', 'operator', 'driver') }, async (req) => {
    const { sub, role } = req.user;
    if (role === 'driver') {
      const driver = await Driver.findById(sub);
      if (!driver) throw new HttpError(404, 'Usuario no encontrado');
      return { role, profile: driver.toJSON() };
    }
    const user = await User.findById(sub);
    if (!user) throw new HttpError(404, 'Usuario no encontrado');
    return { role, profile: userView(user) };
  });

  /** Cada usuario del panel cambia su propia contraseña escribiendo la actual. */
  app.put('/password', { preHandler: app.requireRole('admin', 'operator') }, async (req, reply) => {
    const { current, password } = OwnPasswordInput.parse(req.body);
    const account = `password:${req.user.sub}`;
    app.failures.check(req.ip, account);
    const user = await User.findById(req.user.sub);
    if (!user) throw new HttpError(404, 'Usuario no encontrado');
    // 400 y no 401: el panel cierra la sesión con cualquier 401
    if (!(await verifySecret(current, user.passwordHash))) {
      app.failures.fail(req.ip, account);
      throw new HttpError(400, 'La contraseña actual no es correcta');
    }
    app.failures.succeed(account);
    user.passwordHash = await hashSecret(password);
    await user.save();
    return reply.code(204).send();
  });
};
