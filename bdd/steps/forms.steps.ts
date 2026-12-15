// Create and Add buttons clicked twice in a row: the form's own guard
// (client/src/utils/submitting.ts) decides which clicks send a request; no browser.

import { Then, When } from '@cucumber/cucumber';
import type { Response } from 'supertest';
import { collections } from '../../server/src/db/mongo';
import { oneSubmitAtATime } from '../../client/src/utils/submitting';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

// Both clicks land before the first request answers, as a double click does.
async function clickTwice(world: OpenCMSWorld, send: () => Promise<Response>) {
  const submit = oneSubmitAtATime(() => {});
  const errors: string[] = [];
  const click = () => submit(async () => {
    const res = await send();
    if (res.status >= 300) errors.push(`${res.status}: ${JSON.stringify(res.body)}`);
  });
  await Promise.all([click(), click()]);
  world.vars.set('form errors', errors);
}

When('{string} clicks Create token twice for a token named {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await clickTwice(this, () => this.send(actor, 'POST', '/api/account/tokens', { name, expiresInDays: 90 }));
});

When('{string} clicks Create user twice for {string} with the email {string}', async function (this: OpenCMSWorld, actor: string, name: string, email: string) {
  await clickTwice(this, () => this.send(actor, 'POST', '/api/users', { name, email, password: 'Str0ng-Password!', orgRole: 'member' }));
});

When('{string} clicks Add member twice to add {string} to team {string}', async function (this: OpenCMSWorld, actor: string, name: string, team: string) {
  const path = `/api/teams/${this.teamNamed(team)._id.toHexString()}/members`;
  await clickTwice(this, () => this.send(actor, 'POST', path, { userId: this.user(name)._id.toHexString() }));
});

When('{string} clicks Add twice to add {string} to the project as a(n) {word}', async function (this: OpenCMSWorld, actor: string, name: string, role: string) {
  await clickTwice(this, () => this.send(actor, 'POST', this.projectPath('/members'), { userId: this.user(name)._id.toHexString(), role: role.toLowerCase() }));
});

Then('the form shows no error', function (this: OpenCMSWorld) {
  assert.deepStrictEqual(this.vars.get('form errors'), []);
});

Then('{string} has {int} personal access token(s)', async function (this: OpenCMSWorld, actor: string, count: number) {
  assert.strictEqual(await collections().personalTokens.countDocuments({ userId: this.user(actor)._id }), count);
});

Then('there is {int} account(s) with the email {string}', async function (this: OpenCMSWorld, count: number, email: string) {
  assert.strictEqual(await collections().users.countDocuments({ email }), count);
});
