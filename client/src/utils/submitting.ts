// Runs one submit at a time: a click while the previous request is still sending is
// ignored, so a double click can't send a form twice. onBusy follows the request, for
// the button's disabled state. A failure is passed on, and the next submit may retry.
// Framework-free so BDD can drive it; forms use it through useSubmitting.
export function oneSubmitAtATime(onBusy: (busy: boolean) => void) {
  let busy = false;
  return async (action: () => Promise<unknown>): Promise<void> => {
    if (busy) return;
    busy = true;
    onBusy(true);
    try {
      await action();
    } finally {
      busy = false;
      onBusy(false);
    }
  };
}
