// The Claude tools (skills/): opencms.py, the skills' command line, and opencms_mcp.py, the MCP
// server Claude Desktop starts. Both run for real in Python against the app on a local port,
// with a personal access token made through the API, as a person makes one in the app.
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import JSZip from 'jszip';
import sharp from 'sharp';
import { readSpreadsheet } from '../../server/src/services/spreadsheets';
import { earlier } from '../support/clock';
import { assert, expectSubset, valueAt } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

const ROOT = path.resolve(__dirname, '../..');
const OPENCMS_PY = path.join(ROOT, 'skills/opencms/scripts/opencms.py');
const MCP_PY = path.join(ROOT, 'skills/mcp/opencms_mcp.py');
const PYTHON = process.env.OPENCMS_PYTHON ?? 'python3';
// Python starts in well under a second, but a busy CI runner can be much slower.
const SLOW = { timeout: 90_000 };

interface Run { args: string[]; code: number | null; stdout: string; stderr: string }

// What Claude has on "its computer" in this scenario.
interface Claude {
  url: string;
  work: string;             // the folder commands run in (and files are saved to)
  token?: string;
  tokenId?: string;
  tokenOwner?: string;
  bareEnvironment: boolean;  // no OPENCMS_URL / OPENCMS_TOKEN: only the saved settings
  runs: Run[];
  checked: number;           // runs already checked by "every command succeeds"
  replies: McpReply[];       // the MCP server's replies to the last session
  lastRunMs?: number;        // how long the last command or connector session took
}

interface McpReply { jsonrpc: string; id: number | string | null; result?: Record<string, unknown>; error?: { code: number; message: string } }

async function claude(world: OpenCMSWorld): Promise<Claude> {
  let state = world.vars.get('claude') as Claude | undefined;
  if (!state) {
    const url = await world.listen();
    const work = await mkdtemp(path.join(os.tmpdir(), 'opencms-bdd-claude-'));
    world.onCleanup(() => rm(work, { recursive: true, force: true }));
    state = { url, work, bareEnvironment: false, runs: [], checked: 0, replies: [] };
    world.vars.set('claude', state);
  }
  return state;
}

function environment(state: Claude): NodeJS.ProcessEnv {
  return {
    ...process.env,
    OPENCMS_URL: state.bareEnvironment ? '' : state.url,
    OPENCMS_TOKEN: state.bareEnvironment ? '' : state.token ?? '',
    OPENCMS_CONFIG: path.join(state.work, 'settings', 'config.json'),
    OPENCMS_EXPORT_DIR: state.work,
  };
}

// Runs a Python script without blocking: the app answering it runs in this same process.
function python(state: Claude, script: string, args: string[], input?: string): Promise<Run> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(PYTHON, [script, ...args], { cwd: state.work, env: environment(state), stdio: 'pipe' });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), SLOW.timeout - 5_000);
    child.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    child.on('error', e => {
      clearTimeout(timer);
      reject(new Error(`Couldn't start ${PYTHON} (set OPENCMS_PYTHON to use another Python): ${e.message}`));
    });
    child.on('close', code => {
      clearTimeout(timer);
      state.lastRunMs = performance.now() - started;
      resolve({ args, code, stdout, stderr });
    });
    child.stdin.end(input ?? '');
  });
}

// ── Tokens and Claude's computer ─────────────────────────────────────────────────────

// Made through the API from a signed-in session, as on the Access tokens page.
Given('{string} has given Claude a personal access token', SLOW, async function (this: OpenCMSWorld, name: string) {
  const state = await claude(this);
  const res = await this.must(name, 'POST', '/api/account/tokens', { name: 'Claude' });
  Object.assign(state, { token: res.body.token as string, tokenId: res.body.id as string, tokenOwner: name });
});

Given('Claude has the token {string}', SLOW, async function (this: OpenCMSWorld, token: string) {
  (await claude(this)).token = token;
});

Given('Claude has no token', SLOW, async function (this: OpenCMSWorld) {
  (await claude(this)).token = undefined;
});

Given('{string} has revoked Claude\'s token', async function (this: OpenCMSWorld, name: string) {
  const state = await claude(this);
  assert.equal(state.tokenOwner, name, `Claude's token isn't ${name}'s`);
  await this.must(name, 'DELETE', `/api/account/tokens/${state.tokenId}`);
});

// The API's limit counts token requests by address: these come from Claude's computer
// (this machine) with Claude's token, using up the allowance as if its minute had started
// (60 - seconds) seconds ago.
Given('Claude has used up this minute\'s requests, which come back in {int} seconds', SLOW, async function (this: OpenCMSWorld, seconds: number) {
  const state = await claude(this);
  const limit = Number(process.env.API_RATE_LIMIT);
  assert.ok(limit > 0, 'Say how many requests the API allows first');
  const headers = { Authorization: `Bearer ${state.token}`, 'X-Forwarded-For': '127.0.0.1' };
  await earlier((60 - seconds) * 1000, async () => {
    for (let i = 0; i < limit; i++) {
      const res = await this.send(null, 'GET', '/api/auth/me', undefined, { headers });
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
  });
});

Then('Claude waited about {int} seconds for OpenCMS', function (this: OpenCMSWorld, seconds: number) {
  const ms = (this.vars.get('claude') as Claude | undefined)?.lastRunMs;
  assert.ok(ms !== undefined, 'Claude hasn\'t run anything yet');
  assert.ok(ms >= (seconds - 0.5) * 1000 && ms < (seconds + 30) * 1000, `It took ${Math.round(ms)} ms`);
});

// So only what `opencms.py configure` saves can tell the script where the app is.
Given('Claude\'s environment has no address or token', SLOW, async function (this: OpenCMSWorld) {
  (await claude(this)).bareEnvironment = true;
});

Given('an image {string} of {int} by {int} pixels on Claude\'s computer', SLOW, async function (this: OpenCMSWorld, name: string, width: number, height: number) {
  const png = await sharp({ create: { width, height, channels: 3, background: '#3366cc' } }).png().toBuffer();
  await writeFile(path.join((await claude(this)).work, name), png);
});

Then('Claude\'s folder has the file {string}', async function (this: OpenCMSWorld, name: string) {
  const files = await readdir((await claude(this)).work);
  assert.ok(files.includes(name), `No ${name} in Claude's folder: ${files.join(', ')}`);
});

Then('the image {string} Claude saved is {int} by {int} pixels', async function (this: OpenCMSWorld, name: string, width: number, height: number) {
  const meta = await sharp(await readFile(path.join((await claude(this)).work, name))).metadata();
  assert.deepEqual([meta.width, meta.height], [width, height]);
});

Given('a file {string} on Claude\'s computer containing:', SLOW, async function (this: OpenCMSWorld, name: string, text: string) {
  await writeFile(path.join((await claude(this)).work, name), `${text}\n`);
});

// ── opencms.py ────────────────────────────────────────────────────────────────────────

// Splits a command line as a shell would: '…' and "…" quote (\" inside "…"), nothing else is special.
function splitCommand(line: string): string[] {
  const args: string[] = [];
  let current = '';
  let started = false;
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < line.length) current += line[++i];
      else current += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      started = true;
    } else if (/\s/.test(c)) {
      if (started) args.push(current);
      current = '';
      started = false;
    } else {
      current += c;
      started = true;
    }
  }
  if (quote) throw new Error(`Unclosed ${quote} in: ${line}`);
  if (started) args.push(current);
  return args;
}

// {app} is the app's address, {token} Claude's token and {folder} the folder Claude works
// in; {entry:Title}, {var:name}, {project} and the rest as in other steps.
async function runOpenCMS(world: OpenCMSWorld, command: string, input?: string) {
  const state = await claude(world);
  const line = world.interpolate(command.replace(/\{app\}/g, state.url).replace(/\{token\}/g, state.token ?? '').replace(/\{folder\}/g, state.work));
  const [program, ...args] = splitCommand(line);
  assert.equal(program, 'opencms.py', `Claude runs opencms.py, not "${program}"`);
  state.runs.push(await python(state, OPENCMS_PY, args, input));
}

When(/^Claude runs `(.+)`$/, SLOW, async function (this: OpenCMSWorld, command: string) {
  await runOpenCMS(this, command);
});

// The doc string is the command's standard input (a "-" argument reads it).
When(/^Claude runs `(.+)` with:$/, SLOW, async function (this: OpenCMSWorld, command: string, input: string) {
  await runOpenCMS(this, command, this.interpolate(input));
});

function lastRun(world: OpenCMSWorld): Run {
  const run = (world.vars.get('claude') as Claude | undefined)?.runs.at(-1);
  if (!run) throw new Error('Claude hasn\'t run a command yet');
  return run;
}

const describeRun = (run: Run) => `opencms.py ${run.args.join(' ')} → exit ${run.code}\n${run.stdout}${run.stderr}`;

function json(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`The command's ${what} isn't JSON:\n${text}`);
  }
}

const output = (run: Run) => json(run.stdout, 'output');
const errorOutput = (run: Run) => json(run.stderr, 'error') as { status?: number; details?: { code?: string; errors?: Record<string, string> } };

Then('the command succeeds', function (this: OpenCMSWorld) {
  const run = lastRun(this);
  assert.equal(run.code, 0, describeRun(run));
});

// Every command since the last such check.
Then('every command succeeds', function (this: OpenCMSWorld) {
  const state = this.vars.get('claude') as Claude;
  for (const run of state.runs.slice(state.checked)) assert.equal(run.code, 0, describeRun(run));
  state.checked = state.runs.length;
});

Then('the command fails with status {int}', function (this: OpenCMSWorld, status: number) {
  const run = lastRun(this);
  assert.equal(run.code, 1, describeRun(run));
  assert.equal(errorOutput(run).status, status, describeRun(run));
});

Then('the command fails with status {int} and code {string}', function (this: OpenCMSWorld, status: number, code: string) {
  const run = lastRun(this);
  assert.equal(run.code, 1, describeRun(run));
  const err = errorOutput(run);
  assert.equal(err.status, status, describeRun(run));
  assert.equal(err.details?.code, code, describeRun(run));
});

Then('the command\'s output contains:', function (this: OpenCMSWorld, expected: string) {
  expectSubset(output(lastRun(this)), this.json(expected));
});

Then('the command\'s error contains:', function (this: OpenCMSWorld, expected: string) {
  expectSubset(errorOutput(lastRun(this)), this.json(expected));
});

// The invalid field, keyed as the entry editor shows it (contacts.0.email), with a message.
Then('the command\'s error names the field {string}', function (this: OpenCMSWorld, field: string) {
  const run = lastRun(this);
  const message = errorOutput(run).details?.errors?.[field];
  assert.ok(typeof message === 'string' && message.length > 0, `No message for "${field}": ${describeRun(run)}`);
});

Then('the command\'s output {string} has {int} item(s)', function (this: OpenCMSWorld, key: string, count: number) {
  const run = lastRun(this);
  const value = valueAt(output(run), key);
  assert.ok(Array.isArray(value), `"${key}" isn't a list: ${describeRun(run)}`);
  assert.equal(value.length, count, describeRun(run));
});

Then('the command\'s output {string} is remembered as {string}', function (this: OpenCMSWorld, key: string, name: string) {
  const run = lastRun(this);
  const value = valueAt(output(run), key);
  assert.notEqual(value, undefined, `No "${key}" in: ${describeRun(run)}`);
  this.vars.set(name, value);
});

Then('the saved settings can be read only by their owner', async function (this: OpenCMSWorld) {
  const file = path.join((this.vars.get('claude') as Claude).work, 'settings', 'config.json');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});

// The file the last command (or tool) saved, read as the app reads spreadsheets.
async function savedSpreadsheet(file: string): Promise<string[][]> {
  const sheets = readSpreadsheet(await readFile(file), path.basename(file));
  assert.ok(sheets[0], `${file} has no sheets`);
  return sheets[0].rows;
}

Then('the spreadsheet Claude saved has the rows:', async function (this: OpenCMSWorld, table: DataTable) {
  const file = valueAt(output(lastRun(this)), 'path');
  assert.equal(typeof file, 'string', describeRun(lastRun(this)));
  assert.deepEqual(await savedSpreadsheet(file as string), table.raw());
});

// Team roles: owner, admin or member.
Then('in the app, {string} is a team {word} of {string}', async function (this: OpenCMSWorld, name: string, role: string, team: string) {
  const viewer = (this.vars.get('claude') as Claude).tokenOwner!;
  const res = await this.must(viewer, 'GET', `/api/teams/${this.teamNamed(team)._id.toHexString()}/members`);
  const members = res.body as { user: { email: string }; teamRole: string }[];
  const member = members.find(m => m.user.email === this.user(name).email);
  assert.ok(member, `${name} isn't a member of ${team}: ${JSON.stringify(members)}`);
  assert.equal(member.teamRole, role === 'owner' || role === 'admin' ? `team_${role}` : role);
});

interface AppRole { role: string; name: string; effective: string[]; contentTypes: string[] | null }

// A project role as the app's Roles tab shows it (by key or name).
async function appRole(world: OpenCMSWorld, ref: string): Promise<AppRole> {
  const res = await world.must(await world.ownerOf(), 'GET', world.projectPath('/roles'));
  const role = (res.body.roles as AppRole[]).find(r => r.role === ref || r.name === ref);
  assert.ok(role, `No role "${ref}" in the app: ${JSON.stringify(res.body.roles.map((r: AppRole) => r.name))}`);
  return role;
}

Then('in the app, the {string} role may {string}', async function (this: OpenCMSWorld, role: string, permission: string) {
  assert.ok((await appRole(this, role)).effective.includes(permission), `${role} may not ${permission}`);
});

Then('in the app, the {string} role may not {string}', async function (this: OpenCMSWorld, role: string, permission: string) {
  assert.ok(!(await appRole(this, role)).effective.includes(permission), `${role} may ${permission}`);
});

// Content type uids, separated by commas; "all" for no limit, "none" for an empty one.
Then('in the app, the {string} role\'s entries are limited to {string}', async function (this: OpenCMSWorld, role: string, list: string) {
  const { contentTypes } = await appRole(this, role);
  const expected = list === 'all' ? null : list === 'none' ? [] : list.split(',').map(s => s.trim()).sort();
  assert.deepEqual(contentTypes && [...contentTypes].sort(), expected);
});

Then('in the app, {string} holds the project role {string}', async function (this: OpenCMSWorld, name: string, role: string) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath('/members'));
  const member = (res.body as { user: { email: string }; roleName: string }[]).find(m => m.user.email === this.user(name).email);
  assert.ok(member, `${name} isn't a member of the project: ${JSON.stringify(res.body)}`);
  assert.equal(member.roleName, role);
});

// ── The MCP server (Claude Desktop's connector) ─────────────────────────────────────

const INITIALIZE = { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Claude Desktop', version: '1' } } };
const INITIALIZED = { jsonrpc: '2.0', method: 'notifications/initialized' };

// One session, as Claude Desktop runs it: the messages as lines on standard input, a reply
// per request on standard output.
async function mcpSession(world: OpenCMSWorld, lines: string[]): Promise<McpReply[]> {
  const state = await claude(world);
  const run = await python(state, MCP_PY, [], lines.map(l => `${l}\n`).join(''));
  assert.equal(run.code, 0, `The connector stopped: ${run.stderr}`);
  state.replies = run.stdout.split('\n').filter(l => l.trim()).map(l => json(l, 'reply') as McpReply);
  return state.replies;
}

// The connector's replies, after the handshake: the one to the step's own message.
async function afterHandshake(world: OpenCMSWorld, message: unknown): Promise<void> {
  await mcpSession(world, [JSON.stringify(INITIALIZE), JSON.stringify(INITIALIZED), typeof message === 'string' ? message : JSON.stringify(message)]);
}

function replies(world: OpenCMSWorld): McpReply[] {
  const state = world.vars.get('claude') as Claude | undefined;
  if (!state?.replies.length) throw new Error('The connector hasn\'t replied to anything yet');
  return state.replies;
}

const lastReply = (world: OpenCMSWorld) => replies(world).at(-1)!;

When('Claude Desktop starts the OpenCMS connector asking for protocol {string}', SLOW, async function (this: OpenCMSWorld, version: string) {
  await mcpSession(this, [JSON.stringify({ ...INITIALIZE, params: { ...INITIALIZE.params, protocolVersion: version } }), JSON.stringify(INITIALIZED)]);
});

Then('the connector introduces itself as {string} speaking protocol {string}', function (this: OpenCMSWorld, name: string, version: string) {
  expectSubset(replies(this)[0], { id: 0, result: { protocolVersion: version, serverInfo: { name }, capabilities: { tools: {} } } });
});

Then('the connector answers only the request, not the notification', function (this: OpenCMSWorld) {
  assert.deepEqual(replies(this).map(r => r.id), [0]);
});

When('Claude Desktop asks the OpenCMS connector for its tools', SLOW, async function (this: OpenCMSWorld) {
  await afterHandshake(this, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
});

interface Tool { name: string; description: string; inputSchema: { type: string; properties: Record<string, unknown>; required?: string[] } }

const tools = (world: OpenCMSWorld) => ((lastReply(world).result?.tools ?? []) as Tool[]);

// A column of tool names (it offers others too).
Then('the connector offers the tools:', function (this: OpenCMSWorld, table: DataTable) {
  const names = tools(this).map(t => t.name);
  const missing = table.raw().map(row => row[0]!).filter(name => !names.includes(name));
  assert.deepEqual(missing, [], `Offered: ${names.join(', ')}`);
});

Then('every tool says what it does and which arguments it needs', function (this: OpenCMSWorld) {
  const list = tools(this);
  assert.ok(list.length > 0, 'No tools');
  for (const tool of list) {
    assert.ok(tool.description.length > 10, `${tool.name} has no description`);
    assert.equal(tool.inputSchema.type, 'object', tool.name);
    for (const required of tool.inputSchema.required ?? []) assert.ok(required in tool.inputSchema.properties, `${tool.name}: ${required} isn't described`);
  }
});

async function callTool(world: OpenCMSWorld, name: string, args: unknown) {
  await afterHandshake(world, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
}

// Arguments as JSON; paths and bodies take {entry:Title}, {var:name}, {project} and the
// rest, and {folder} is the folder Claude works in.
When('Claude Desktop calls the tool {string} with:', SLOW, async function (this: OpenCMSWorld, name: string, args: string) {
  const state = await claude(this);
  await callTool(this, name, this.json(args.replace(/\{folder\}/g, state.work)));
});

When('Claude Desktop calls the tool {string}', SLOW, async function (this: OpenCMSWorld, name: string) {
  await callTool(this, name, {});
});

// A line as Claude Desktop (or something broken) might send it.
When('Claude Desktop sends the OpenCMS connector the line:', SLOW, async function (this: OpenCMSWorld, line: string) {
  await afterHandshake(this, line.trim());
});

interface ToolResult { content?: { type: string; text: string }[]; isError?: boolean }

function toolResult(world: OpenCMSWorld): { result: ToolResult; text: string } {
  const reply = lastReply(world);
  assert.ok(reply.result, `Not a tool result: ${JSON.stringify(reply)}`);
  const result = reply.result as ToolResult;
  return { result, text: result.content?.[0]?.text ?? '' };
}

Then('the tool call succeeds', function (this: OpenCMSWorld) {
  const { result, text } = toolResult(this);
  assert.ok(!result.isError, `The tool reported an error: ${text}`);
});

Then('the tool\'s result contains:', function (this: OpenCMSWorld, expected: string) {
  expectSubset(json(toolResult(this).text, 'result'), this.json(expected));
});

Then('the tool\'s result {string} is remembered as {string}', function (this: OpenCMSWorld, key: string, name: string) {
  const value = valueAt(json(toolResult(this).text, 'result'), key);
  assert.notEqual(value, undefined, `No "${key}" in: ${toolResult(this).text}`);
  this.vars.set(name, value);
});

// Reported to Claude as the tool's result (isError), so it can read the problem and retry.
Then('the tool call fails with:', function (this: OpenCMSWorld, expected: string) {
  const { result, text } = toolResult(this);
  assert.equal(result.isError, true, `The tool didn't fail: ${text}`);
  expectSubset(json(text, 'result'), this.json(expected));
});

Then('the tool call fails saying {string}', function (this: OpenCMSWorld, words: string) {
  const { result, text } = toolResult(this);
  assert.equal(result.isError, true, `The tool didn't fail: ${text}`);
  assert.ok(text.includes(words), `"${words}" isn't in: ${text}`);
});

Then('the tool\'s text starts with {string}', function (this: OpenCMSWorld, start: string) {
  const { text } = toolResult(this);
  assert.ok(text.startsWith(start), text.slice(0, 200));
});

// A JSON-RPC error, not a tool result: the message itself was wrong.
Then('the connector replies with the error {int} {string}', function (this: OpenCMSWorld, code: number, message: string) {
  const reply = lastReply(this);
  assert.equal(reply.error?.code, code, JSON.stringify(reply));
  assert.ok(reply.error?.message.includes(message), JSON.stringify(reply));
});

// A Word file (a zip with word/document.xml) whose text mentions `text`.
Then('the Word file {string} the tool saved mentions {string}', async function (this: OpenCMSWorld, name: string, text: string) {
  const state = this.vars.get('claude') as Claude;
  const files = await readdir(state.work);
  assert.ok(files.includes(name), `No ${name} in Claude's folder: ${files.join(', ')}`);
  const zip = await JSZip.loadAsync(await readFile(path.join(state.work, name)));
  const xml = await zip.file('word/document.xml')?.async('string');
  assert.ok(xml?.replace(/<[^>]+>/g, '').includes(text), `${name} doesn't mention "${text}"`);
});

// A Markdown export (a zip with one .md file) whose text includes `expected`.
Then('the Markdown in {string} Claude saved shows:', async function (this: OpenCMSWorld, name: string, expected: string) {
  const state = this.vars.get('claude') as Claude;
  const files = await readdir(state.work);
  assert.ok(files.includes(name), `No ${name} in Claude's folder: ${files.join(', ')}`);
  const saved = await readFile(path.join(state.work, name));
  let text: string;
  if (name.endsWith('.md')) {
    text = saved.toString('utf8');
  } else {
    const md = (await JSZip.loadAsync(saved)).file(/\.md$/);
    assert.equal(md.length, 1, `${name} holds ${md.length} Markdown files`);
    text = await md[0]!.async('string');
  }
  assert.ok(text.includes(expected), `${name}'s Markdown doesn't show:\n${expected}\n\nIt reads:\n${text}`);
});

Then('the spreadsheet {string} the tool saved has the rows:', async function (this: OpenCMSWorld, name: string, table: DataTable) {
  const state = this.vars.get('claude') as Claude;
  const files = await readdir(state.work);
  assert.ok(files.includes(name), `No ${name} in Claude's folder: ${files.join(', ')}`);
  assert.deepEqual(await savedSpreadsheet(path.join(state.work, name)), table.raw());
});
