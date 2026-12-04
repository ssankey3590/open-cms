// How a content type's entry form is split into steps (a step-by-step wizard).
// Steps list top-level field uids; within a step, fields keep their schema order.
// No steps means a single-page form.
import { z } from 'zod/mini';
import { UID_PATTERN, type FieldDef } from './fields';

export interface FormStep {
  title: string;
  fields: string[];
}

export interface FormLayout {
  steps: FormStep[];
}

export const MAX_FORM_STEPS = 20;

const formLayoutSchema = z.strictObject({
  steps: z.array(z.strictObject({
    title: z.string().check(z.trim(), z.maxLength(80)),
    fields: z.array(z.string().check(z.regex(UID_PATTERN))).check(z.maxLength(250)),
  })).check(z.maxLength(MAX_FORM_STEPS, `A form can have at most ${MAX_FORM_STEPS} steps`)),
});

// Drops uids that aren't top-level fields (or appear twice) and puts fields that
// aren't in any step into the last one. Run after every schema change, so removing
// or adding a field never leaves the layout out of step with the schema.
export function normalizeFormLayout(layout: FormLayout, schema: FieldDef[]): FormLayout {
  if (layout.steps.length === 0) return { steps: [] };
  const uids = new Set(schema.map(f => f.uid));
  const placed = new Set<string>();
  const steps = layout.steps.map(s => ({
    title: s.title,
    fields: s.fields.filter(uid => uids.has(uid) && !placed.has(uid) && placed.add(uid)),
  }));
  const unplaced = schema.map(f => f.uid).filter(uid => !placed.has(uid) && placed.add(uid));
  steps[steps.length - 1]!.fields.push(...unplaced);
  return { steps };
}

// step: index of the step the issue is about, or null for the layout as a whole.
export interface LayoutIssue {
  step: number | null;
  message: string;
}

export function validateFormLayout(input: unknown, schema: FieldDef[]): { layout: FormLayout | null; issues: LayoutIssue[] } {
  const parsed = formLayoutSchema.safeParse(input);
  if (!parsed.success) {
    return {
      layout: null,
      issues: parsed.error.issues.map(i => ({ step: typeof i.path[1] === 'number' ? i.path[1] : null, message: i.message })),
    };
  }
  const layout = normalizeFormLayout(parsed.data, schema);
  const issues: LayoutIssue[] = [];
  layout.steps.forEach((s, i) => {
    if (!s.title) issues.push({ step: i, message: `Step ${i + 1} needs a title` });
    if (s.fields.length === 0) issues.push({ step: i, message: `Step ${i + 1} has no fields` });
  });
  return { layout: issues.length ? null : layout, issues };
}

// The steps to render. Fields come from `schema` (usually resolved), in schema order.
export function formSteps(schema: FieldDef[], layout: FormLayout | undefined): { title: string; fields: FieldDef[] }[] {
  const steps = normalizeFormLayout(layout ?? { steps: [] }, schema).steps;
  if (steps.length === 0) return [{ title: 'Fields', fields: schema }];
  return steps.map(s => ({ title: s.title, fields: schema.filter(f => s.fields.includes(f.uid)) }));
}

// Which step a field (by top-level uid) is in; 0 when there are no steps.
export function stepOfField(steps: { fields: FieldDef[] }[], uid: string): number {
  const i = steps.findIndex(s => s.fields.some(f => f.uid === uid));
  return i === -1 ? 0 : i;
}