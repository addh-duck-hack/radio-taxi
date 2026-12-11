import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { User } from '../src/models/index.js';
import { bearer, startTestApp, stopTestApp, type TestContext } from './setup.js';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => {
  await stopTestApp(ctx);
});

const call = (
  token: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  url: string,
  payload?: object,
) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: bearer(token),
    ...(payload && { payload }),
  });

const login = async (email: string, password: string) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });

const idOf = async (email: string) => (await User.findOne({ email }))!.id as string;

describe('usuarios del panel', () => {
  it('el admin da de alta una operadora que puede entrar; el correo no se repite', async () => {
    const res = await call(ctx.adminToken, 'POST', '/users', {
      name: 'Lupita',
      email: 'Lupita@Test.mx',
      password: 'secreta123',
      role: 'operator',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ email: 'lupita@test.mx', role: 'operator', active: true });
    expect(res.json().passwordHash).toBeUndefined();
    expect((await login('lupita@test.mx', 'secreta123')).statusCode).toBe(200);

    const dup = await call(ctx.adminToken, 'POST', '/users', {
      name: 'Otra',
      email: 'lupita@test.mx',
      password: 'secreta123',
      role: 'operator',
    });
    expect(dup.statusCode).toBe(409);
    const short = await call(ctx.adminToken, 'POST', '/users', {
      name: 'Corta',
      email: 'corta@test.mx',
      password: '123',
      role: 'operator',
    });
    expect(short.statusCode).toBe(400);
  });

  it('desactivar cierra la sesión de inmediato aunque el token siga vigente', async () => {
    const token = (await login('lupita@test.mx', 'secreta123')).json().token as string;
    expect((await call(token, 'GET', '/rides')).statusCode).toBe(200);

    const id = await idOf('lupita@test.mx');
    const off = await call(ctx.adminToken, 'PATCH', `/users/${id}`, { active: false });
    expect(off.json().active).toBe(false);
    expect((await call(token, 'GET', '/rides')).statusCode).toBe(401);
    expect((await login('lupita@test.mx', 'secreta123')).statusCode).toBe(401);

    await call(ctx.adminToken, 'PATCH', `/users/${id}`, { active: true });
    expect((await call(token, 'GET', '/rides')).statusCode).toBe(200);
  });

  it('el cambio de rol aplica sin volver a entrar', async () => {
    const token = (await login('lupita@test.mx', 'secreta123')).json().token as string;
    expect((await call(token, 'GET', '/users')).statusCode).toBe(403);
    const id = await idOf('lupita@test.mx');
    await call(ctx.adminToken, 'PATCH', `/users/${id}`, { role: 'admin', name: 'Lupita R.' });
    expect((await call(token, 'GET', '/users')).statusCode).toBe(200);
    await call(ctx.adminToken, 'PATCH', `/users/${id}`, { role: 'operator' });
    expect((await call(token, 'GET', '/users')).statusCode).toBe(403);
  });

  it('el admin no se desactiva ni se quita el rol, y siempre queda un admin activo', async () => {
    const adminId = await idOf('admin@test.mx');
    expect(
      (await call(ctx.adminToken, 'PATCH', `/users/${adminId}`, { active: false })).statusCode,
    ).toBe(400);
    expect(
      (await call(ctx.adminToken, 'PATCH', `/users/${adminId}`, { role: 'operator' })).statusCode,
    ).toBe(400);

    // Con otro admin, el segundo sí se puede desactivar, pero no si ya es el último
    const other = await call(ctx.adminToken, 'POST', '/users', {
      name: 'Segundo admin',
      email: 'admin2@test.mx',
      password: 'secreta123',
      role: 'admin',
    });
    const otherToken = (await login('admin2@test.mx', 'secreta123')).json().token as string;
    await User.updateOne({ email: 'admin@test.mx' }, { active: false });
    expect(
      (await call(otherToken, 'PATCH', `/users/${adminId}`, { role: 'operator' })).statusCode,
    ).toBe(200); // el primero ya estaba inactivo: no cuenta
    await User.updateOne({ email: 'admin@test.mx' }, { active: true, role: 'admin' });
    expect(
      (await call(ctx.adminToken, 'PATCH', `/users/${other.json().id}`, { active: false }))
        .statusCode,
    ).toBe(200);
  });

  it('el admin le pone contraseña nueva a otro usuario', async () => {
    const id = await idOf('lupita@test.mx');
    const res = await call(ctx.adminToken, 'PUT', `/users/${id}/password`, {
      password: 'nueva-clave-1',
    });
    expect(res.statusCode).toBe(204);
    expect((await login('lupita@test.mx', 'secreta123')).statusCode).toBe(401);
    expect((await login('lupita@test.mx', 'nueva-clave-1')).statusCode).toBe(200);
    // La operadora no puede cambiar contraseñas ajenas
    expect(
      (await call(ctx.operatorToken, 'PUT', `/users/${id}/password`, { password: 'x'.repeat(8) }))
        .statusCode,
    ).toBe(403);
  });

  it('cada quien cambia su contraseña escribiendo la actual', async () => {
    const wrong = await call(ctx.operatorToken, 'PUT', '/auth/password', {
      current: 'equivocada',
      password: 'otra-clave-9',
    });
    expect(wrong.statusCode).toBe(400); // no 401: el panel cerraría la sesión
    const ok = await call(ctx.operatorToken, 'PUT', '/auth/password', {
      current: 'password123',
      password: 'otra-clave-9',
    });
    expect(ok.statusCode).toBe(204);
    expect((await login('op@test.mx', 'otra-clave-9')).statusCode).toBe(200);
  });
});
