import mongoose from 'mongoose';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';

const config = loadConfig();
await mongoose.connect(config.MONGODB_URI);
await mongoose.syncIndexes();

const app = await buildApp(config);
await app.listen({ port: config.PORT, host: '0.0.0.0' });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await app.close();
    await mongoose.disconnect();
    process.exit(0);
  });
}
