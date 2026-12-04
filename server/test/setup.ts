import { randomUUID } from 'crypto';
import { afterAll, afterEach, beforeAll, inject } from 'vitest';
import { closeDb, connectDb, getDb } from '../src/db/mongo';
import { runMigrations } from '../src/db/migrations';

// One database per test file, so files can run in parallel; emptied after each test.
beforeAll(async () => {
  const db = await connectDb(inject('mongoUri'), `test_${randomUUID().slice(0, 8)}`);
  await runMigrations(db, () => {});
});

afterEach(async () => {
  const db = getDb();
  const colls = await db.listCollections({}, { nameOnly: true }).toArray();
  await Promise.all(colls.filter(c => c.name !== 'migrations').map(c => db.collection(c.name).deleteMany({})));
});

afterAll(async () => {
  await getDb().dropDatabase();
  await closeDb();
});
