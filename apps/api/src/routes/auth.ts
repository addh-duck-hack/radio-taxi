import type { FastifyPluginAsync } from 'fastify';
import { DriverLoginInput, LoginInput } from '@radiotaxi/shared';
import { Driver, User } from '../models/index.js';
import { verifySecret } from '../lib/password.js';
import { HttpError } from '../plugins/errors.js';

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post('/login', async (req) => {
    const { email, password } = LoginInput.parse(req.body);
    const user = await User.findOne({ email, active: true });
    if (!user || !(await verifySecret(password, user.passwordHash))) {
      throw new HttpError(401, 'Correo o contraseña incorrectos');
    }
    const token = app.jwt.sign({ sub: user.id, role: user.role });
    return { token, user: user.toJSON() };
  });

  app.post('/driver-login', async (req) => {
    const { phone, pin } = DriverLoginInput.parse(req.body);
    const driver = await Driver.findOne({ phone, active: true });
    if (!driver || !(await verifySecret(pin, driver.pinHash))) {
      throw new HttpError(401, 'Teléfono o PIN incorrectos');
    }
    // 7 días: un turno largo no debe cerrar la sesión a media jornada. Para sacar a un conductor
    // se le desactiva en el panel (GET /driver/me responde 401 y la app cierra sesión).
    const token = app.jwt.sign({ sub: driver.id, role: 'driver' }, { expiresIn: '7d' });
    return { token, driver: driver.toJSON() };
  });

  app.get('/me', { preHandler: app.requireRole('admin', 'operator', 'driver') }, async (req) => {
    const { sub, role } = req.user;
    const doc = role === 'driver' ? await Driver.findById(sub) : await User.findById(sub);
    if (!doc) throw new HttpError(404, 'Usuario no encontrado');
    return { role, profile: doc.toJSON() };
  });
};
