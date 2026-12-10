import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { handleIncomingMessage, type BotDeps } from '../bot/engine.js';
import { WaMessage } from '../models/index.js';
import { chatChanged } from '../whatsapp/client.js';
import type { IncomingMessage, StatusUpdate } from '../whatsapp/payload.js';

/** Lo que el webhook deja en la cola para procesarlo fuera de la petición de Meta. */
export type InboundJob =
  { kind: 'message'; message: IncomingMessage } | { kind: 'status'; status: StatusUpdate };

export type Enqueue = (jobs: InboundJob[]) => Promise<void>;

export async function processInbound(job: InboundJob, deps: BotDeps) {
  if (job.kind === 'message') return handleIncomingMessage(job.message, deps);

  const { id, status, errors } = job.status;
  const updated = await WaMessage.findOneAndUpdate(
    { waMessageId: id },
    { deliveryStatus: status, ...(errors ? { 'payload.errors': errors } : {}) },
  );
  if (updated?.customer) chatChanged(updated.customer);
  if (status === 'failed') deps.log?.warn({ id, errors }, 'WhatsApp no pudo entregar un mensaje');
}

const QUEUE = 'radiotaxi-wa-inbound';

/**
 * Cola BullMQ en Redis. El worker corre en el mismo proceso de la API con concurrencia 1: los
 * mensajes se procesan en orden y un cliente nunca tiene dos mensajes a la vez (beta).
 */
export function createInboundQueue(redis: Redis, deps: BotDeps) {
  const queue = new Queue<InboundJob>(QUEUE, { connection: redis });
  const worker = new Worker<InboundJob>(QUEUE, (job) => processInbound(job.data, deps), {
    connection: redis.duplicate(),
    concurrency: 1,
  });
  worker.on('failed', (job, err) =>
    deps.log?.error({ err, jobId: job?.id }, 'falló un job de WhatsApp'),
  );

  const enqueue: Enqueue = async (jobs) => {
    await queue.addBulk(
      jobs.map((data) => ({
        name: data.kind,
        data,
        opts: {
          // Mismo jobId = Meta reenvió lo mismo: BullMQ no lo vuelve a encolar.
          jobId:
            data.kind === 'message' ? data.message.id : `${data.status.id}-${data.status.status}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: { age: 24 * 3600 },
          removeOnFail: { age: 7 * 24 * 3600 },
        },
      })),
    );
  };

  return {
    enqueue,
    async close() {
      await worker.close();
      await queue.close();
    },
  };
}
