// The state of one scenario: the people, teams, projects and entries it named, the last
// API response, and helpers to call the API as someone.
import type { Server } from 'node:http';
import { World, setWorldConstructor, type IWorldOptions } from '@cucumber/cucumber';
import request, { type Response } from 'supertest';
import { ObjectId } from 'mongodb';
import { CSRF_COOKIE, CSRF_HEADER, csrfTokenIn, needsCsrfToken } from '@opencms/shared';
import { createApp } from '../../server/src/app';
import { collections } from '../../server/src/db/mongo';
import { csrfToken } from '../../server/src/http/csrf';
import { signToken } from '../../server/src/services/authTokens';
import { createSession } from '../../server/src/services/sessions';
import type { memoryStore } from '../../server/src/services/storage';
import type { ProjectFixture, TeamFixture, UserFixture } from './fixtures';

export const app = createApp();

export const BROWSER_USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

// As OpenCMS's pages send a request (client/src/utils/api.ts): a change carries the security
// token of the cookies it sends (server/src/http/csrf.ts). A superagent plugin, so
// `.set('Cookie', …).use(withCsrfToken)`: set the cookies first.
export function withCsrfToken(req: request.Request): void {
  const token = needsCsrfToken(req.method) ? csrfTokenIn(String(req.get('Cookie') ?? '')) : undefined;
  if (token) req.set(CSRF_HEADER, token);
}

export interface SendOptions {
  headers?: Record<string, string>;
  // A raw body (uploads), sent as is instead of JSON.
  raw?: Buffer | string;
  // Sent by a page on another website: the browser's cookies go along, but the page can't
  // read the security token to send it too (server/src/http/csrf.ts).
  fromAnotherSite?: boolean;
}

export class OpenCMSWorld extends World {
  store!: ReturnType<typeof memoryStore>;
  users = new Map<string, UserFixture>();
  teams = new Map<string, TeamFixture>();
  projects = new Map<string, ProjectFixture>();
  // Entries by title, as features name them.
  entries = new Map<string, string>();
  // Anything else a step remembers for a later one: {var:name} in paths and bodies.
  vars = new Map<string, unknown>();
  team?: TeamFixture;
  project?: ProjectFixture;
  response?: Response;
  private cleanups: (() => unknown)[] = [];
  private sessionCookies = new Map<string, string>();

  constructor(options: IWorldOptions) {
    super(options);
  }

  user(name: string): UserFixture {
    const user = this.users.get(name);
    if (!user) throw new Error(`No user called "${name}" in this scenario`);
    return user;
  }

  teamNamed(name?: string): TeamFixture {
    const team = name === undefined ? this.team : this.teams.get(name);
    if (!team) throw new Error(name === undefined ? 'No team in this scenario yet' : `No team called "${name}" in this scenario`);
    return team;
  }

  projectNamed(name?: string): ProjectFixture {
    const project = name === undefined ? this.project : this.projects.get(name);
    if (!project) throw new Error(name === undefined ? 'No project in this scenario yet' : `No project called "${name}" in this scenario`);
    return project;
  }

  entryId(title: string): string {
    const id = this.entries.get(title);
    if (!id) throw new Error(`No entry titled "${title}" in this scenario`);
    return id;
  }

  // The name of one of the project's owners, for setup the scenario doesn't attribute to
  // anyone in particular ("the project has a content type…").
  async ownerOf(project = this.projectNamed()): Promise<string> {
    const owner = await collections().projectMembers.findOne({ projectId: project._id, role: 'owner' });
    const name = owner && [...this.users.values()].find(u => u._id.equals(owner.userId))?.name;
    if (!name) throw new Error(`Project "${project.name}" has no owner in this scenario`);
    return name;
  }

  // The person's cookies for a real session (services/sessions.ts) made the first time it's
  // needed in a scenario, in "the browser" (Firefox on Linux; steps that sign in on other
  // devices make their own): the sign-in cookie and the security token cookie, as signing in
  // sets them (server/src/http/csrf.ts).
  async cookie(name: string): Promise<string> {
    let cookie = this.sessionCookies.get(name);
    if (!cookie) {
      const { _id } = this.user(name);
      const session = await createSession(_id, { userAgent: BROWSER_USER_AGENT, ip: '127.0.0.1' });
      cookie = `token=${signToken(_id, session._id)}; ${CSRF_COOKIE}=${csrfToken(session._id)}`;
      this.sessionCookies.set(name, cookie);
    }
    return cookie;
  }

  // {project}, {team}, {project:Name}, {team:Name}, {user:Name}, {entry:Title} and
  // {var:name} become ids (or the remembered value).
  interpolate(text: string): string {
    return text.replace(/\{(project|team|user|entry|var)(?::([^}]+))?\}/g, (_m, kind: string, arg?: string) => {
      switch (kind) {
        case 'project': return this.projectNamed(arg)._id.toHexString();
        case 'team': return this.teamNamed(arg)._id.toHexString();
        case 'user': return this.user(arg ?? '')._id.toHexString();
        case 'entry': return this.entryId(arg ?? '');
        default: {
          if (!arg || !this.vars.has(arg)) throw new Error(`Nothing remembered as "${arg}"`);
          return String(this.vars.get(arg));
        }
      }
    });
  }

  // A JSON doc string, with placeholders filled in.
  json<T = unknown>(text: string): T {
    return JSON.parse(this.interpolate(text)) as T;
  }

  // Calls the API as someone (a name from the scenario) or anonymously (null) and keeps
  // the response for the Then steps.
  async send(actor: string | null, method: Method, path: string, body?: unknown, opts: SendOptions = {}): Promise<Response> {
    let req = request(app)[method.toLowerCase() as 'get'](this.interpolate(path));
    if (actor) req = req.set('Cookie', await this.cookie(actor));
    for (const [k, v] of Object.entries(opts.headers ?? {})) req = req.set(k, v);
    if (!opts.fromAnotherSite) req = req.use(withCsrfToken);
    const res = opts.raw !== undefined ? await req.send(opts.raw) : body === undefined ? await req : await req.send(body as object);
    this.response = res;
    return res;
  }

  // Same, under the current (or named) project: projectPath('/entries') → /api/projects/<id>/entries.
  projectPath(subpath = '', project = this.projectNamed()): string {
    return `/api/projects/${project._id.toHexString()}${subpath}`;
  }

  async sendInProject(actor: string | null, method: Method, subpath: string, body?: unknown, opts?: SendOptions): Promise<Response> {
    return this.send(actor, method, this.projectPath(subpath), body, opts);
  }

  // For Givens: the call must succeed, or the scenario's setup is wrong.
  async must(actor: string | null, method: Method, path: string, body?: unknown, opts?: SendOptions): Promise<Response> {
    const res = await this.send(actor, method, path, body, opts);
    if (res.status >= 300) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(res.body)}`);
    return res;
  }

  lastResponse(): Response {
    if (!this.response) throw new Error('No request has been made in this scenario yet');
    return this.response;
  }

  // Runs the app on a real port (for clients outside this process, like the Claude
  // skills' Python scripts); closed after the scenario.
  async listen(): Promise<string> {
    const server = await new Promise<Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    this.onCleanup(() => new Promise(resolve => server.close(resolve)));
    const { port } = server.address() as { port: number };
    return `http://127.0.0.1:${port}`;
  }

  onCleanup(fn: () => unknown): void {
    this.cleanups.push(fn);
  }

  async cleanup(): Promise<void> {
    for (const fn of this.cleanups.reverse()) await fn();
    this.cleanups = [];
  }

  newId(): string {
    return new ObjectId().toHexString();
  }
}

setWorldConstructor(OpenCMSWorld);
