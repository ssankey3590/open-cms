import { ObjectId, type ClientSession } from 'mongodb';
import { DEFAULT_ENVIRONMENTS } from '@opencms/shared';
import { forProject } from '../db/projectScope';

// Every project starts with development, staging and production.
export async function createDefaultEnvironments(projectId: ObjectId, session?: ClientSession) {
  const repos = forProject(projectId);
  const now = new Date();
  for (const env of DEFAULT_ENVIRONMENTS) {
    if (await repos.environments.findOne({ uid: env.uid }, { session })) continue;
    await repos.environments.insertOne({ _id: new ObjectId(), uid: env.uid, name: env.name, createdAt: now }, { session });
  }
}
