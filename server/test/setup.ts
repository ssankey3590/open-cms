import { randomUUID } from 'crypto';
import { afterAll, afterEach, beforeAll, inject } from 'vitest';
import { closeDb, connectDb, getDb } from '../src/db/mongo';
import { runMigrations } from '../src/db/migrations';
import { resetApiRateLimits } from '../src/http/rateLimit';
import { resetForgotPasswordRateLimits } from '../src/routes/auth';

// One database per test file, so files can run in parallel; emptied after each test, like
// the API's request counts.
beforeAll(async () => {
  const db = await connectDb(inject('mongoUri'), `test_${randomUUID().slice(0, 8)}`);
  await runMigrations(db, () => {});
  // The daily clean-up the migrations queue; tests start it themselves when they need it.
  await db.collection('jobs').deleteMany({});
});

afterEach(async () => {
  await resetApiRateLimits();
  await resetForgotPasswordRateLimits();
  const db = getDb();
  const colls = await db.listCollections({}, { nameOnly: true }).toArray();
  await Promise.all(colls.filter(c => c.name !== 'migrations').map(c => db.collection(c.name).deleteMany({})));
});

afterAll(async () => {
  await getDb().dropDatabase();
  await closeDb();
});
