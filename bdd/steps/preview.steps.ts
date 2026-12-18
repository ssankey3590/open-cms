// Step definitions for Draft Preview API & Live Frontend Preview (bdd/features/09-delivery/preview.feature).
import { Then, When } from '@cucumber/cucumber';
import { assert } from '../support/expect';
import { type OpenCMSWorld } from '../support/world';

When('{string} sets the site URL of environment {string} to {string}', async function (this: OpenCMSWorld, actor: string, uid: string, baseUrl: string) {
  await this.sendInProject(actor, 'PATCH', `/environments/${uid}`, { baseUrl });
});

When('{string} sets the preview URL pattern of content type {string} to {string}', async function (this: OpenCMSWorld, actor: string, uid: string, urlPattern: string) {
  const current = await this.must(actor, 'GET', this.projectPath(`/content-types/${uid}`));
  const ct = current.body as { title: string; description: string; titleField: string; schema: unknown; formLayout: unknown; version: number };
  await this.sendInProject(actor, 'PUT', `/content-types/${uid}`, {
    title: ct.title,
    description: ct.description,
    titleField: ct.titleField,
    urlPattern,
    schema: ct.schema,
    formLayout: ct.formLayout,
    version: ct.version,
  });
});

When('{string} creates a preview token {string} for the {string} environment', async function (this: OpenCMSWorld, actor: string, name: string, environment: string) {
  const res = await this.sendInProject(actor, 'POST', '/tokens', { name, environment, preview: true });
  if (res.status === 201) {
    this.vars.set('preview token', res.body.token);
    this.vars.set(name, res.body.token);
  }
});

Then('the new preview token starts with {string}', function (this: OpenCMSWorld, prefix: string) {
  const { token } = this.lastResponse().body as { token: string };
  assert.ok(token?.startsWith(prefix), `Expected token starting with "${prefix}", got "${token}"`);
});

When('the preview website requests {string}', async function (this: OpenCMSWorld, path: string) {
  const token = String(this.vars.get('preview token'));
  await this.send(null, 'GET', `/v1/preview${path}`, undefined, { headers: { Authorization: `Bearer ${token}` } });
});

When('the preview website queries GraphQL:', async function (this: OpenCMSWorld, query: string) {
  const token = String(this.vars.get('preview token'));
  await this.send(null, 'POST', '/v1/preview/graphql', { query }, { headers: { Authorization: `Bearer ${token}` } });
});

When('the preview token is sent to {string}', async function (this: OpenCMSWorld, fullPath: string) {
  const token = String(this.vars.get('preview token'));
  await this.send(null, 'GET', fullPath, undefined, { headers: { Authorization: `Bearer ${token}` } });
});

When('the delivery token is sent to {string}', async function (this: OpenCMSWorld, fullPath: string) {
  const token = String(this.vars.get('delivery token'));
  await this.send(null, 'GET', fullPath, undefined, { headers: { Authorization: `Bearer ${token}` } });
});
