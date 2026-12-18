import { Given, When, type DataTable } from '@cucumber/cucumber';
import type { OpenCMSWorld } from '../support/world';

function termsFromTable(table: DataTable) {
  return table.hashes().map(row => ({
    uid: row.uid!,
    name: row.name!,
    ...(row.parent ? { parentUid: row.parent } : {}),
  }));
}

When('{string} creates a taxonomy {string} with terms:', async function (this: OpenCMSWorld, actor: string, name: string, table: DataTable) {
  await this.send(actor, 'POST', this.projectPath('/taxonomies'), { name, terms: termsFromTable(table) });
});

Given('{string} has created a taxonomy {string} with terms:', async function (this: OpenCMSWorld, actor: string, name: string, table: DataTable) {
  await this.must(actor, 'POST', this.projectPath('/taxonomies'), { name, terms: termsFromTable(table) });
});

When('{string} lists the project\'s taxonomies', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', this.projectPath('/taxonomies'));
});

When('{string} deletes the taxonomy {string}', async function (this: OpenCMSWorld, actor: string, uid: string) {
  await this.send(actor, 'DELETE', this.projectPath(`/taxonomies/${uid}`));
});
