// Entry duplication, incoming references ("Where used"), and reference-aware publishing.
import { Then, When, type DataTable } from '@cucumber/cucumber';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

const entryPath = (world: OpenCMSWorld, title: string, sub = '') => world.projectPath(`/entries/${world.entryId(title)}${sub}`);

When('{string} duplicates the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  const res = await this.send(actor, 'POST', entryPath(this, title, '/duplicate'), {});
  if (res.status < 300 && res.body?.id && typeof res.body.title === 'string') {
    this.entries.set(res.body.title, res.body.id);
  }
});

Then('the duplicated entry has title {string} and cleared unique fields {string}', function (this: OpenCMSWorld, expectedTitle: string, fieldsCsv: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 201);
  assert.equal(res.body.title, expectedTitle);
  const expected = fieldsCsv ? fieldsCsv.split(',').map(s => s.trim()).filter(Boolean) : [];
  assert.deepStrictEqual(res.body.clearedUniqueFields, expected);
});

When('{string} checks where the entry {string} is used', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'GET', entryPath(this, title, '/references'));
});

Then('the incoming references list:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200);
  const actual = (res.body.items as { title: string; contentType: { title: string }; paths: string[] }[]).map(i => ({
    title: i.title,
    'content type': i.contentType.title,
    paths: i.paths.join(', '),
  }));
  assert.deepStrictEqual(actual, table.hashes());
});

When('{string} runs a publish check on {string} for {string}', async function (this: OpenCMSWorld, actor: string, title: string, env: string) {
  await this.send(actor, 'GET', entryPath(this, title, `/publish-check?environment=${encodeURIComponent(env)}`));
});

Then('the publish check reports:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200);
  const actual = (res.body.items as { title: string; status: string; canPublish: boolean; ready: boolean }[]).map(i => ({
    title: i.title,
    status: i.status,
    publishable: (i.status === 'unpublished' || i.status === 'outdated') && i.canPublish && i.ready ? 'yes' : 'no',
  }));
  assert.deepStrictEqual(actual, table.hashes());
});

When('{string} publishes {string} to {string} with its references', async function (this: OpenCMSWorld, actor: string, title: string, env: string) {
  const owner = await this.ownerOf();
  const current = await this.must(owner, 'GET', entryPath(this, title));
  await this.send(actor, 'POST', entryPath(this, title, '/publish'), {
    environments: [env],
    version: current.body.version,
    includeReferences: true,
  });
});
