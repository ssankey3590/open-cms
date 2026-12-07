// Background jobs in a Mongo collection (docs/design.md §8), worked by a loop in the
// app process: exports now, webhooks later. A job is claimed atomically and locked
// for a while; if the process dies mid-job the lock expires and it runs again.
import type { ClientSession, ObjectId } from 'mongodb';
import { collections } from '../db/mongo';
import type { JobDoc } from '../db/schema';

const LOCK_MS = 5 * 60 * 1000;
const RETRY_BASE_MS = 5_000;

type Handler = {
  run: (payload: Record<string, unknown>) => Promise<void>;
  // Called once the last attempt has failed.
  failed?: (payload: Record<string, unknown>, error: string) => Promise<void>;
};

const handlers = new Map<string, Handler>();

export function registerJob(type: string, handler: Handler) {
  handlers.set(type, handler);
}

// `runAt`: not before then (default now).
export async function enqueueJob(type: string, payload: Record<string, unknown>, session?: ClientSession, maxAttempts = 3, runAt?: Date): Promise<ObjectId> {
  const now = new Date();
  const res = await collections().jobs.insertOne(
    { type, payload, status: 'queued', attempts: 0, maxAttempts, runAt: runAt ?? now, createdAt: now, updatedAt: now } as JobDoc,
    { session },
  );
  wake?.();
  return res.insertedId;
}

async function claim(): Promise<JobDoc | null> {
  const now = new Date();
  return collections().jobs.findOneAndUpdate(
    {
      type: { $in: [...handlers.keys()] },
      $or: [{ status: 'queued', runAt: { $lte: now } }, { status: 'running', lockedUntil: { $lt: now } }],
    },
    { $set: { status: 'running', lockedUntil: new Date(now.getTime() + LOCK_MS), updatedAt: now }, $inc: { attempts: 1 } },
    { sort: { runAt: 1 }, returnDocument: 'after' },
  );
}

async function runOne(job: JobDoc): Promise<void> {
  const handler = handlers.get(job.type)!;
  const { jobs } = collections();
  try {
    await handler.run(job.payload);
    await jobs.updateOne({ _id: job._id }, { $set: { status: 'done', updatedAt: new Date() }, $unset: { lockedUntil: '' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const last = job.attempts >= job.maxAttempts;
    console.error(`[jobs] ${job.type} ${job._id} attempt ${job.attempts} failed: ${message}`);
    await jobs.updateOne({ _id: job._id }, {
      $set: {
        status: last ? 'failed' : 'queued',
        runAt: new Date(Date.now() + RETRY_BASE_MS * 2 ** (job.attempts - 1)),
        lastError: message,
        updatedAt: new Date(),
      },
      $unset: { lockedUntil: '' },
    });
    if (last) await handler.failed?.(job.payload, message);
  }
}

// Runs every job that is due, one at a time. Returns how many ran. Tests call this directly.
export async function runDueJobs(): Promise<number> {
  let n = 0;
  for (let job = await claim(); job; job = await claim()) {
    await runOne(job);
    n++;
  }
  return n;
}

let wake: (() => void) | null = null;

// Polls for due jobs (and wakes early when one is enqueued here) until stop() is called.
export function startWorker(pollMs = 2_000): { stop: () => Promise<void> } {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolveSleep: (() => void) | null = null;

  const loop = (async () => {
    while (!stopped) {
      try {
        await runDueJobs();
      } catch (err) {
        console.error('[jobs] worker error', err);
      }
      if (stopped) break;
      await new Promise<void>(resolve => {
        resolveSleep = resolve;
        timer = setTimeout(resolve, pollMs);
      });
    }
  })();

  wake = () => { clearTimeout(timer); resolveSleep?.(); };
  return {
    stop: async () => {
      stopped = true;
      wake?.();
      wake = null;
      await loop;
    },
  };
}