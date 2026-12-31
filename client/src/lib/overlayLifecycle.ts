let sequence = 0;
const bodyOwners = new Set<number>();
let previousOverflow = '';

/** Own only this overlay's lock/history entry; closing a nested overlay keeps its parent locked. */
export function acquireOverlayLifecycle(dismiss: () => void, restoreScroll: () => boolean = () => true, originalScrollY?: number | (() => number), originalFocus?: HTMLElement | null, options?: { dismissBeforeRelease?: boolean; canPopHistory?: () => boolean }) {
  const id = ++sequence;
  const token = `${id}-${Math.random().toString(36).slice(2)}`;
  const y = originalScrollY ?? window.scrollY;
  const targetY = () => typeof y === 'function' ? y() : y;
  if (!bodyOwners.size) previousOverflow = document.body.style.overflow;
  bodyOwners.add(id);
  document.body.style.overflow = 'hidden';
  const initialHref = window.location.href;
  let ownsHistory = false;
  let released = false;
  let requestingDismiss = false;
  let dismissTimer: number | undefined;
  try {
    const state = window.history.state;
    window.history.pushState({ ...(state && typeof state === 'object' ? state : {}), crewcheckOverlay: token }, '', window.location.href);
    ownsHistory = true;
  } catch { /* Escape, backdrop and cancel remain usable when history is unavailable. */ }
  const onBack = () => {
    if (window.history.state?.crewcheckOverlay !== token) dismiss();
  };
  const onPageHide = () => dismiss();
  window.addEventListener('popstate', onBack);
  window.addEventListener('pagehide', onPageHide);
  const release = () => {
    if (released) return;
    released = true;
    window.clearTimeout(dismissTimer);
    window.removeEventListener('popstate', onBack);
    window.removeEventListener('pagehide', onPageHide);
    bodyOwners.delete(id);
    const restorePosition = () => {
      if (!bodyOwners.size) requestAnimationFrame(() => {
        if (bodyOwners.size) return;
        if (restoreScroll()) {
          window.scrollTo({ top: targetY(), left: 0, behavior: 'instant' });
          if (originalFocus?.isConnected) originalFocus.focus({ preventScroll: true });
        }
      });
    };
    if (!bodyOwners.size) {
      document.body.style.overflow = previousOverflow;
    }
    if (ownsHistory && window.history.state?.crewcheckOverlay === token && (options?.dismissBeforeRelease || options?.canPopHistory?.() === false)) {
      // An account/route change or pagehide is not a user Back. Do not reopen
      // the previous route. Remove only this overlay's own marker.
      try {
        const { crewcheckOverlay: _ownToken, ...state } = window.history.state;
        const currentHref = window.location.href;
        window.history.replaceState(state, '', currentHref);
        // A user Back may already be queued when the account reset replaces
        // the route. A traversal cannot be cancelled, but it must not
        // reinstate the previous account's URL after that reset. Repair only
        // the matching same-document traversal, before normal pop listeners.
        if (requestingDismiss && options?.canPopHistory?.() === false && currentHref !== initialHref) {
          const repair = () => {
            window.clearTimeout(repairTimer);
            window.removeEventListener('popstate', repair, true);
            if (window.location.href === initialHref && !window.history.state?.crewcheckOverlay) {
              window.history.replaceState(state, '', currentHref);
            }
          };
          window.addEventListener('popstate', repair, { capture: true, once: true });
          const repairTimer = window.setTimeout(() => window.removeEventListener('popstate', repair, true), 1000);
        }
      } catch { /* Navigation still remains on the current route. */ }
      restorePosition();
    } else if (ownsHistory && window.history.state?.crewcheckOverlay === token) {
      // Browser history restoration happens after popstate; restore our content position after it.
      let timeout = 0;
      const afterBack = () => { window.clearTimeout(timeout); window.removeEventListener('popstate', afterBack); restorePosition(); };
      window.addEventListener('popstate', afterBack, { once: true });
      window.history.back();
      timeout = window.setTimeout(() => { window.removeEventListener('popstate', afterBack); restorePosition(); }, 150);
    } else restorePosition();
  };
  return Object.assign(release, {
    requestDismiss() {
      if (released || requestingDismiss) return;
      if (!options?.dismissBeforeRelease || !ownsHistory || window.history.state?.crewcheckOverlay !== token || options.canPopHistory?.() === false) {
        dismiss();
        return;
      }
      // Keep the screen modal until the actual popstate. The next row cannot
      // open while an asynchronous Back from this screen is still in flight.
      requestingDismiss = true;
      try {
        window.history.back();
        dismissTimer = window.setTimeout(() => dismiss(), 1000);
      } catch { dismiss(); }
    },
  });
}
