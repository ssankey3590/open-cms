import type { ClientSession, ObjectId } from 'mongodb';
import { collections } from '../db/mongo';
import type { AuditDoc } from '../db/schema';

type AuditEntry = Omit<AuditDoc, '_id' | 'createdAt'>;

// Pass the session when the change being audited runs in a transaction, so the
// audit record commits (or rolls back) with it.
export async function recordAudit(entry: AuditEntry, session?: ClientSession): Promise<void> {
  await collections().auditLog.insertOne({ ...entry, createdAt: new Date() } as AuditDoc, { session });
}

export const target = (type: string, id: ObjectId | string) => ({ type, id });
