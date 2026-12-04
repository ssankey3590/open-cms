// Applies pending migrations (indexes, validators). Run by the container on
// startup before the API, and by `npm run migrate` for host-based dev.
import 'dotenv/config';
import { closeDb, connectDb } from './db/mongo';
import { runMigrations } from './db/migrations';

async function main() {
  const db = await connectDb();
  await runMigrations(db);
}

main()
  .catch(err => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
