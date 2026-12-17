export type WorkflowState =
  | 'draft'
  | 'matrix_ready'
  | 'baseline_recorded'
  | 'candidate_requested'
  | 'candidate_submitted'
  | 'candidate_checked'
  | 'challenge_checked'
  | 'accepted'
  | 'rejected'
  | 'blocked';
