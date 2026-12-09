// Comments on entries (docs/design.md §4 "Comments"): threads on an entry or one of its
// fields, with replies. "@Name" or "@email" of a project member mentions them; the server
// finds the mentions in the text itself, so the app, the API and Claude all just send text.

export const COMMENT_LIMITS = {
  maxLength: 5000,
  maxPerEntry: 1000,
};

export function commentProblem(body: string): string | null {
  if (!body.trim()) return 'Write a comment first';
  if (body.length > COMMENT_LIMITS.maxLength) return `A comment can be at most ${COMMENT_LIMITS.maxLength} characters`;
  return null;
}

export interface Mentionable {
  id: string;
  name: string;
  email: string;
}

// What the comment box inserts for a person picked from the mention list.
export const mentionOf = (person: Pick<Mentionable, 'name'>) => `@${person.name}`;

const WORD_CHAR = /[\p{L}\p{N}_]/u;

// The ids of the people mentioned, each once, in the order they first appear. An @ starts a
// mention only at the start of a word (so an email address in the text isn't one), and the
// name must end there: "@Annette" doesn't mention Ann. Longer names win ("@Ann Lee").
export function findMentions(body: string, people: readonly Mentionable[]): string[] {
  const candidates = people
    .flatMap(p => [{ id: p.id, text: p.name.toLowerCase() }, { id: p.id, text: p.email.toLowerCase() }])
    .filter(c => c.text)
    .sort((a, b) => b.text.length - a.text.length);
  const lower = body.toLowerCase();
  const found: string[] = [];
  for (let i = lower.indexOf('@'); i !== -1; i = lower.indexOf('@', i + 1)) {
    if (i > 0 && WORD_CHAR.test(body[i - 1]!)) continue;
    const match = candidates.find(c => lower.startsWith(c.text, i + 1) && !WORD_CHAR.test(body[i + 1 + c.text.length] ?? ''));
    if (match && !found.includes(match.id)) found.push(match.id);
  }
  return found;
}
