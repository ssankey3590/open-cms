import type { WorkflowStage } from '@opencms/shared';

// Chip color per workflow stage.
export const STAGE_COLOR: Record<WorkflowStage, 'default' | 'warning' | 'success'> = { draft: 'default', in_review: 'warning', approved: 'success' };
