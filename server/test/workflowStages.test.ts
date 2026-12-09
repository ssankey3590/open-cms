import { describe, expect, it } from 'vitest';
import type { ObjectId } from 'mongodb';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }];

async function actor(user: { _id: ObjectId }, base: string) {
  const cookie = await cookieFor(user);
  return {
    get: (path: string) => api().get(base + path).set('Cookie', cookie),
    post: (path: string, body: object = {}) => api().post(base + path).set('Cookie', cookie).send(body),
    put: (path: string, body: object) => api().put(base + path).set('Cookie', cookie).send(body),
    del: (path: string) => api().delete(base + path).set('Cookie', cookie),
  };
}

async function setup() {
  const owner = await createUser({ name: 'Olive Owner' });
  const team = await createTeam();
  const project = await createProject(team._id, [[owner, 'owner']]);
  const as = await actor(owner, `/api/projects/${project._id}`);
  await as.post('/content-types', { title: 'Brief', schema }).expect(201);
  const created = await as.post('/entries', { contentType: 'brief', fields: { title: 'Kickoff' } }).expect(201);
  const entry = created.body.id as string;
  await as.post(`/entries/${entry}/workflow`, { to: 'in_review', version: created.body.version }).expect(200);
  const page = (await as.put('/workflow', { stages: [{ name: 'Legal review', enter: ['editor'], leave: ['admin'] }], version: 0 }).expect(200)).body;
  return { as, entry, project, legal: page.stages[0].key as string, version: page.version as number };
}

describe('workflow stages', () => {
  it('never leaves an entry in a stage that was removed while it moved there', async () => {
    const { as, entry, legal, version } = await setup();
    const current = (await as.get(`/entries/${entry}`).expect(200)).body.version;
    // The move and the removal race: one of them must lose.
    const [move, removal] = await Promise.all([
      as.post(`/entries/${entry}/workflow`, { to: legal, version: current }),
      as.put('/workflow', { stages: [], version }),
    ]);
    const stage = (await as.get(`/entries/${entry}`).expect(200)).body.workflowStage;
    const stages = (await as.get('/workflow').expect(200)).body.stages as unknown[];
    if (removal.status === 200) {
      expect(stages).toEqual([]);
      expect(stage).toBe('in_review');
      expect([400, 409]).toContain(move.status);   // 400 when the stage was already gone
    } else {
      expect(removal.status).toBe(409);
      expect(move.status).toBe(200);
      expect(stage).toBe(legal);
    }
  });

  it('takes a deleted custom role off every stage', async () => {
    const { as, project, legal, version } = await setup();
    const roles = (await as.post('/roles', { name: 'Lawyer', from: 'contributor', permissionsVersion: 0 }).expect(201)).body;
    const lawyer = roles.roles.find((r: { name: string }) => r.name === 'Lawyer').role as string;
    await as.put('/workflow', { stages: [{ key: legal, name: 'Legal review', enter: ['editor', lawyer], leave: [lawyer] }], version }).expect(200);
    await as.del(`/roles/${lawyer}?permissionsVersion=${roles.permissionsVersion}`).expect(200);
    const saved = await collections().projects.findOne({ _id: project._id });
    expect(saved?.workflowStages).toEqual([{ key: legal, name: 'Legal review', enter: ['editor'], leave: [] }]);
  });

  it('refuses a key that isn\'t one of the project\'s stages', async () => {
    const { as, version } = await setup();
    await as.put('/workflow', { stages: [{ key: 'stage:other', name: 'Other', enter: [], leave: [] }], version }).expect(400);
  });
});
