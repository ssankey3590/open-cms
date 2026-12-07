// The file-store half of backups (services/backup.ts), for scripts/backup.sh, restore.sh and
// restore-drill.sh, which run it in the app image (`node dist/backup.js …`, the secrets
// loaded by the image's entrypoint) next to mongodump / mongorestore. From source:
// `npm run backup --workspace=server -- <command> <folder>` (uses server/.env).
//
//   backup  <folder>   copy every object into <folder>/files and write the manifest
//   verify  <folder>   check the folder against its manifest (the database dump included)
//   restore <folder>   verify, then make the file store hold exactly the backup's objects
import 'dotenv/config';
import { BackupError, backup, restoreFiles, verifyBackup, type BackupManifest } from './services/backup';
import { getStore } from './services/storage';

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function summary(m: BackupManifest): string {
  const db = m.database ? `database dump ${mb(m.database.size)}` : 'no database dump';
  return `${m.objects.count} files (${mb(m.objects.bytes)}), ${db}, made ${m.createdAt}`;
}

async function main(command: string | undefined, dir: string | undefined) {
  if (!dir || !['backup', 'verify', 'restore'].includes(command ?? '')) {
    console.error('Usage: backup.js backup|verify|restore <folder>');
    return 2;
  }
  if (command === 'backup') {
    console.log(`Backed up ${summary(await backup(getStore(), dir))}`);
  } else if (command === 'verify') {
    console.log(`Backup matches its manifest: ${summary(await verifyBackup(dir, { requireDatabase: true }))}`);
  } else {
    const { restored, removed } = await restoreFiles(getStore(), dir, { requireDatabase: true });
    console.log(`Restored ${restored} files (removed ${removed} made since the backup)`);
  }
  return 0;
}

main(process.argv[2], process.argv[3])
  .then(code => { process.exitCode = code; })
  .catch((err: unknown) => {
    console.error(err instanceof BackupError ? err.message : err);
    process.exitCode = 1;
  });
