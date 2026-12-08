// A project's workflow stages (features/05-entries/workflow-stages.feature). Stages are
// named as people see them: "draft", "in review", "approved", or a stage's own name
// ("Legal review"), which is looked up in the project's workflow each time, so a stage
// renamed by Claude is found by its new name.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

const BUILT_IN: Record<string, string> = { draft: 'draft', 'in review': 'in_review', approved: 'approved' };

interface StageItem { key: string; name: string; enter: string[]; leave: string[] }
interface WorkflowPage { version: number; stages: StageItem[]; workflow: { stage: string; name: string }[] }

// Looked up on the side: the Then steps still see the scenario's last response.
async function workflowOf(world: OpenCMSWorld): Promise<WorkflowPage> {
  const kept = world.response;
  const page = (await world.must(await world.ownerOf(), 'GET', world.projectPath('/workflow'))).body as WorkflowPage;
  world.response = kept;
  return page;
}

// The stage's key ("in_review", "stage:legal_review") from what people call it.
export async function stageKey(world: OpenCMSWorld, name: string): Promise<string> {
  const builtIn = BUILT_IN[name.trim().toLowerCase()];
  if (builtIn) return builtIn;
  const found = (await workflowOf(world)).workflow.find(s => s.name.toLowerCase() === name.trim().toLowerCase());
  if (!found) throw new Error(`No workflow stage "${name}" in this project (draft, in review, approved or one of its own)`);
  return found.stage;
}

// Every stage key in the order entries go through them.
export async function stageOrder(world: OpenCMSWorld): Promise<string[]> {
  return (await workflowOf(world)).workflow.map(s => s.stage);
}

// Roles by key ("editor") or name ("Lawyer"), separated by commas.
async function roleKeys(world: OpenCMSWorld, text: string): Promise<string[]> {
  const names = text.split(',').map(r => r.trim()).filter(Boolean);
  if (!names.length) return [];
  const { roles } = (await world.must(await world.ownerOf(), 'GET', world.projectPath('/roles'))).body as { roles: { role: string; name: string }[] };
  return names.map(n => roles.find(r => r.role.toLowerCase() === n.toLowerCase() || r.name.toLowerCase() === n.toLowerCase())?.role ?? n);
}

// | stage (optional: an existing stage, by name) | name | moved in by | moved out by |
async function stagesFrom(world: OpenCMSWorld, table: DataTable, current: StageItem[]) {
  return Promise.all(table.hashes().map(async row => {
    const existing = row.stage ? current.find(s => s.name.toLowerCase() === row.stage!.toLowerCase()) : undefined;
    if (row.stage && !existing) throw new Error(`No workflow stage "${row.stage}"`);
    return {
      ...(existing && { key: existing.key }),
      name: row.name ?? '',
      enter: await roleKeys(world, row['moved in by'] ?? ''),
      leave: await roleKeys(world, row['moved out by'] ?? ''),
    };
  }));
}

async function setStages(world: OpenCMSWorld, actor: string, table: DataTable, version?: number) {
  const page = await workflowOf(world);
  await world.send(actor, 'PUT', world.projectPath('/workflow'), {
    stages: await stagesFrom(world, table, page.stages),
    version: version ?? page.version,
  });
}

Given('the project\'s workflow has the stages:', async function (this: OpenCMSWorld, table: DataTable) {
  await setStages(this, await this.ownerOf(), table);
  assert.ok(this.lastResponse().status < 300, `Setting the stages failed: ${JSON.stringify(this.lastResponse().body)}`);
});

When('{string} sets the workflow stages to:', async function (this: OpenCMSWorld, actor: string, table: DataTable) {
  await setStages(this, actor, table);
});

When('{string} changes the workflow stages to:', async function (this: OpenCMSWorld, actor: string, table: DataTable) {
  await setStages(this, actor, table);
});

When('{string} sets the workflow stages from version {int} to:', async function (this: OpenCMSWorld, actor: string, version: number, table: DataTable) {
  await setStages(this, actor, table, version);
});

When('{string} lists the workflow stages', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', this.projectPath('/workflow'));
});

// The stages' names in order, separated by commas.
Then('the workflow goes {string}', async function (this: OpenCMSWorld, expected: string) {
  assert.equal((await workflowOf(this)).workflow.map(s => s.name).join(', '), expected);
});

Then('the audit log has {string} changing the workflow stages to {string}', async function (this: OpenCMSWorld, actor: string, names: string) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath('/audit?limit=50'));
  const record = (res.body as { action: string; actor: { name: string } | null; details: { to?: string[] } }[]).find(r => r.action === 'workflow.changed');
  assert.ok(record, 'No workflow.changed record in the audit log');
  assert.equal(record.actor?.name, actor);
  assert.deepStrictEqual(record.details.to, names.split(',').map(n => n.trim()));
});
