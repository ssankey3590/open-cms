import { useState } from 'react';
import { oneSubmitAtATime } from './submitting';

// The form's busy flag (disable its submit button with it) and the guarded submit.
export function useSubmitting() {
  const [busy, setBusy] = useState(false);
  const [submit] = useState(() => oneSubmitAtATime(setBusy));
  return [busy, submit] as const;
}
