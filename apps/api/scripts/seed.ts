/**
 * Datos iniciales. Es idempotente: si ya existen, no los duplica.
 *
 *   npm run seed              -> solo el admin (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD) y la
 *                                configuración de fábrica. Es lo que se corre en producción.
 *   npm run seed:demo         -> además una operadora, 3 conductores (PIN 1234) y 3 unidades con
 *                                turno abierto, para el servidor de pruebas.
 */
import mongoose from 'mongoose';
import { loadConfig } from '../src/config.js';
import { hashSecret } from '../src/lib/password.js';
import { Driver, Shift, User, Vehicle, getSettings } from '../src/models/index.js';

const config = loadConfig();
const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@radiotaxi.local';
const adminPassword = process.env.SEED_ADMIN_PASSWORD;
if (!adminPassword) throw new Error('Define SEED_ADMIN_PASSWORD en .env');

await mongoose.connect(config.MONGODB_URI);
await mongoose.syncIndexes();

async function upsertUser(
  email: string,
  name: string,
  role: 'admin' | 'operator',
  password: string,
) {
  if (await User.exists({ email })) return;
  await User.create({ email, name, role, passwordHash: await hashSecret(password) });
}

const demo = process.argv.includes('--demo');

await upsertUser(adminEmail, 'Administrador', 'admin', adminPassword);
await getSettings();

if (demo) {
  await upsertUser('operadora@radiotaxi.local', 'Operadora de prueba', 'operator', adminPassword);

  const fleet = [
    {
      name: 'Juan Pérez',
      phone: '5512345601',
      unitNumber: '01',
      plate: 'ABC1234',
      model: 'Nissan Versa',
      color: 'Blanco',
    },
    {
      name: 'María López',
      phone: '5512345602',
      unitNumber: '02',
      plate: 'DEF5678',
      model: 'Chevrolet Aveo',
      color: 'Rojo',
    },
    {
      name: 'Carlos Ruiz',
      phone: '5512345603',
      unitNumber: '03',
      plate: 'GHI9012',
      model: 'Nissan Tsuru',
      color: 'Blanco',
    },
  ];

  for (const f of fleet) {
    const driver =
      (await Driver.findOne({ phone: f.phone })) ??
      (await Driver.create({ name: f.name, phone: f.phone, pinHash: await hashSecret('1234') }));
    const vehicle =
      (await Vehicle.findOne({ plate: f.plate })) ??
      (await Vehicle.create({
        plate: f.plate,
        unitNumber: f.unitNumber,
        model: f.model,
        color: f.color,
      }));
    if (!(await Shift.exists({ driver: driver._id, open: true }))) {
      await Shift.create({ driver: driver._id, vehicle: vehicle._id });
    }
  }
}

console.log(
  demo
    ? `Seed de prueba listo. Admin: ${adminEmail}. Conductores con PIN 1234.`
    : `Seed listo. Admin: ${adminEmail}. Dé de alta conductores y unidades en el panel.`,
);
await mongoose.disconnect();
