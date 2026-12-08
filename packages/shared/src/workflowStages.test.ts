import { describe, expect, it } from 'vitest';
import { MAX_WORKFLOW_STAGES, cleanStageRoles, newStageKey, workflowStagesProblem } from './workflowStages';

const roles = ['owner', 'admin', 'publisher', 'editor', 'author', 'contributor', 'subscriber', 'custom:lawyer'];
const stage = (name: string, enter = ['editor'], leave = ['admin']) => ({ name, enter, leave });

describe('workflowStagesProblem', () => {
  it('accepts named stages with known roles', () => {
    expect(workflowStagesProblem([stage('Legal review'), stage('Brand review', ['custom:lawyer'], [])], roles)).toBeNull();
    expect(workflowStagesProblem([], roles)).toBeNull();
  });

  it('needs a name for every stage', () => {
    expect(workflowStagesProblem([stage('  ')], roles)).toBe('Every stage needs a name');
  });

  it('refuses names already taken, whatever their case, including the built-in stages', () => {
    expect(workflowStagesProblem([stage('Legal review'), stage('legal REVIEW')], roles)).toBe('There\'s already a stage called "legal REVIEW"');
    expect(workflowStagesProblem([stage('In review')], roles)).toBe('There\'s already a stage called "In review"');
  });

  it('refuses unknown roles', () => {
    expect(workflowStagesProblem([stage('Legal review', ['custom:gone'])], roles)).toBe('Unknown role: custom:gone');
  });

  it('caps how many stages a project has', () => {
    const many = Array.from({ length: MAX_WORKFLOW_STAGES + 1 }, (_, i) => stage(`Stage ${i}`));
    expect(workflowStagesProblem(many, roles)).toBe(`A project can have at most ${MAX_WORKFLOW_STAGES} stages of its own`);
  });

  it('keeps names short', () => {
    expect(workflowStagesProblem([stage('x'.repeat(61))], roles)).toBe('A stage\'s name can be at most 60 characters');
  });
});

describe('stage keys and roles', () => {
  it('makes a key from the name that never clashes', () => {
    expect(newStageKey('Legal review', [])).toBe('stage:legal_review');
    expect(newStageKey('Legal review', ['stage:legal_review'])).toBe('stage:legal_review_2');
    expect(newStageKey('!!!', [])).toBe('stage:stage');
  });

  it('drops owners (who always may) and repeats', () => {
    expect(cleanStageRoles(['editor', 'owner', 'editor', 'admin'])).toEqual(['editor', 'admin']);
  });
});
