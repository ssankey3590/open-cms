// Direct access to the test server's database, for what no user can do in the app: making
// records look old and running the daily clean-up now instead of tomorrow.
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { inject } from 'vitest';

async function withDb<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const client = await MongoClient.connect(inject('mongoUri'));
  try {
    return await work(client.db(inject('mongoDb')));
  } finally {
    await client.close();
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

// Makes an entry's exports `days` days older.
export const ageExports = (entryId: string, days: number) =>
  withDb(db => db.collection('exports').updateMany(
    { entryId: new ObjectId(entryId) },
    [{ $set: { createdAt: { $subtract: ['$createdAt', days * DAY_MS] } } }],
  ));

// Makes the queued daily clean-up due, so the app's job worker runs it within seconds.
export const runCleanUpNow = () =>
  withDb(db => db.collection('jobs').updateOne({ type: 'maintenance', status: 'queued' }, { $set: { runAt: new Date() } }));
