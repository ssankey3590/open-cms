// Lifecycle: one in-memory MongoDB replica set per Cucumber worker (transactions need a
// replica set), migrated once; every scenario starts from empty collections, a fresh
// in-memory file store and fresh API request counts.
import { After, AfterAll, Before, BeforeAll, setDefaultTimeout } from '@cucumber/cucumber';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { closeDb, connectDb, getDb } from '../../server/src/db/mongo';
import { runMigrations } from '../../server/src/db/migrations';
import { resetApiRateLimits } from '../../server/src/http/rateLimit';
import { resetForgotPasswordRateLimits } from '../../server/src/routes/auth';
import { memoryStore, setStore } from '../../server/src/services/storage';
import { renderers } from './env';
import type { OpenCMSWorld } from './world';

// A step goes through the API against a real database: well under a second here, but a
// busy CI runner can be much slower.
setDefaultTimeout(20_000);

let replSet: MongoMemoryReplSet | undefined;

// The first run downloads a mongod binary (cached in ~/.cache/mongodb-binaries).
BeforeAll({ timeout: 180_000 }, async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  const db = await connectDb(replSet.getUri(), 'bdd');
  await runMigrations(db, () => {});
  // The daily clean-up the migrations queue; scenarios start it themselves when they need it.
  await db.collection('jobs').deleteMany({});
});

Before(function (this: OpenCMSWorld) {
  this.store = memoryStore();
  setStore(this.store);
  renderers.reset();
});

After(async function (this: OpenCMSWorld) {
  await this.cleanup();
  setStore(null);
  await resetApiRateLimits();
  await resetForgotPasswordRateLimits();
  const db = getDb();
  const colls = await db.listCollections({}, { nameOnly: true }).toArray();
  await Promise.all(colls.filter(c => c.name !== 'migrations').map(c => db.collection(c.name).deleteMany({})));
});

AfterAll({ timeout: 60_000 }, async () => {
  await closeDb();
  await replSet?.stop();
});
