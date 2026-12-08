import type { WorkflowStage } from '@opencms/shared';

// Chip color per workflow stage: a project's own stages are review stages too.
export function stageColor(stage: WorkflowStage): 'default' | 'warning' | 'success' {
  return stage === 'draft' ? 'default' : stage === 'approved' ? 'success' : 'warning';
}
