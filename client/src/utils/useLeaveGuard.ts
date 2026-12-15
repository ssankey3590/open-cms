import { useCallback, useEffect, useRef } from 'react';
import { useBlocker } from 'react-router-dom';
import { LEAVE_UNSAVED_QUESTION, blocksLeaving } from './leaveGuard';

// Asks before leaving a page with unsaved changes: in-app links and Back through the
// router's blocker, closing or reloading the tab through the browser. Returns a function
// that lets the next navigation go without asking (after deleting what the page edits).
export function useLeaveGuard(unsaved: boolean): () => void {
  const allowed = useRef(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    blocksLeaving({ unsaved, allowed: allowed.current }, currentLocation, nextLocation));

  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm(LEAVE_UNSAVED_QUESTION)) blocker.proceed();
    else blocker.reset();
  }, [blocker]);

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  return useCallback(() => { allowed.current = true; }, []);
}
