import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { hashSecret } from '../src/lib/password.js';
import { User } from '../src/models/index.js';

export interface TestContext {
  app: FastifyInstance;
  mongo: MongoMemoryServer;
  adminToken: string;
  operatorToken: string;
}

export async function startTestApp(): Promise<TestContext> {
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await mongoose.syncIndexes();

  const app = await buildApp(
    { JWT_SECRET: 'test-secret-de-al-menos-16', PANEL_ORIGIN: 'http://localhost' },
    false,
  );

  const passwordHash = await hashSecret('password123');
  await User.create([
    { name: 'Admin', email: 'admin@test.mx', role: 'admin', passwordHash },
    { name: 'Operadora', email: 'op@test.mx', role: 'operator', passwordHash },
  ]);

  const login = async (email: string) =>
    (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email, password: 'password123' },
      })
    ).json().token as string;

  return {
    app,
    mongo,
    adminToken: await login('admin@test.mx'),
    operatorToken: await login('op@test.mx'),
  };
}

export async function stopTestApp(ctx: TestContext) {
  await ctx.app.close();
  await mongoose.disconnect();
  await ctx.mongo.stop();
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
