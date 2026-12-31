import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cabinLight } from './cabinLight';
import { farClouds, nearClouds } from './cabinClouds';
import './roster-import-scene.css';

// Trusted local SVG used in both prepaint and import. IDs are scoped to
// the scene so simultaneous renders cannot share filters or gradients.
function CloudBank({ near = false }: { near?: boolean }) {
  const id = 'cc-haze-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return <span className="cc-cloud-layer" dangerouslySetInnerHTML={{
    __html: (near ? nearClouds : farClouds).split('CCID').join(id)
  }}/>;
}

// The original DOM, decoded PNG and running animations stay mounted when the
// access and terms checks exchange their React trees. Only the status changes.
// A fresh session in the same document has no initial surface to replay.
export function OpeningSurface({ label, fallback, children }: { label?: string; fallback: ReactNode; children: ReactNode }) {
  const slot = typeof document === 'undefined' ? null : document.getElementById('cc-opening-status');
  if (slot) return createPortal(children, slot);
  return <div className="cc1270-loader cc-startup-shell" aria-label={label}><div className="cc1270-loader-card">
    {fallback}{children}
  </div></div>;
}

export function CabinWindow({ variant, children }: {
  variant: 'startup' | 'handoff' | 'import';
  children: ReactNode;
}) {
  const [light] = useState(() => cabinLight(new Date()));
  const windowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = windowRef.current;
    if (!node || variant !== 'import') return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (document.hidden || !reduce || reduce.matches || (navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData) return;
    // Skip the remaining animation when backgrounded. Returning to the app
    // never lowers the shade again or waits for a visual operation.
    node.dataset.lift = 'true';
    const settle = () => { delete node.dataset.lift; };
    const onVisibility = () => { if (document.hidden) settle(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', settle);
    reduce.addEventListener?.('change', settle);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', settle);
      reduce.removeEventListener?.('change', settle);
    };
  }, [variant]);
  return <div ref={windowRef} className="cc-cabin" data-scene={variant} data-light={light}>
    <div className="cc-pane">
      <div className="cc-horizon" aria-hidden="true">
        <div className="cc-sunlight"/>
        {light === 'christmas' && <i className="cc-winter-stars"/>}
        {light === 'new-year' && <><i className="cc-salute"/><i className="cc-salute small"/></>}
        <CloudBank/><CloudBank near/>
        <div className="cc-reflections"/>
        <div className="cc-shade"/>
      </div>
    </div>
    <div className="cc-window-mark">{children}<strong aria-hidden="true">CrewCheck</strong></div>
  </div>;
}
