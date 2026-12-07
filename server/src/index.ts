import 'dotenv/config';
import { createApp } from './app';
import { closeDb, connectDb } from './db/mongo';
import { startWorker } from './services/jobs';
import { closeBrowser } from './services/render/pdf';
import './services/documents';   // registers the export job
import { scheduleMaintenance } from './services/retention';

const PORT = process.env.PORT || 3001;

async function main() {
  await connectDb();
  // Migration 017 queues the first daily clean-up; this keeps one queued from then on.
  await scheduleMaintenance();
  const server = createApp().listen(PORT, () => {
    console.log(`Server running on port ${PORT} (version ${process.env.APP_VERSION || 'dev'})`);
  });
  // Exports render in this process; a single app container runs one worker.
  const worker = startWorker();

  const shutdown = async () => {
    server.close();
    await worker.stop();       // lets a running export finish
    await closeBrowser();
    await closeDb();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
