import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './roster-import-scene.css';

// Decoration only. No roster date, provider, account, holiday/pay rules or storage.
function cabinLight(now: Date) {
  const month = now.getMonth() + 1, day = now.getDate();
  if (month === 12 && (day === 24 || day === 25)) return 'christmas';
  if ((month === 12 && day === 31) || (month === 1 && day === 1)) return 'new-year';
  if (month < 2 || month > 4) return 'day';

  // Gregorian Easter (Meeus/Jones/Butcher). Compare local civil days in UTC
  // so the Saturday to Tuesday of Carnival is independent of DST.
  const year = now.getFullYear(), a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  const easter = Date.UTC(year, Math.floor(n / 31) - 1, n % 31 + 1);
  const offset = (Date.UTC(year, month - 1, day) - easter) / 86400000;
  if (offset === 0) return 'easter';
  return offset >= -50 && offset <= -47 ? 'carnival' : 'day';
}

// The grain is static. Only the two small composited cloud banks translate.
// No per-frame noise generation, canvas loop, animated blur or remote images.
function CloudBank({ near = false }: { near?: boolean }) {
  const id = 'cc-haze-' + useId().replace(/:/g, '');
  return <svg viewBox="0 0 360 110" preserveAspectRatio="none" className={near ? 'cc-cloud-front' : 'cc-cloud-back'}>
    <defs>
      <linearGradient id={id + 'light'} x1="0" x2=".08" y1="0" y2="1">
        <stop stopColor="var(--cloud-edge)"/>
        <stop offset=".18" stopColor="var(--cloud-body)"/>
        <stop offset="1" stopColor="var(--cloud-fall)"/>
      </linearGradient>
      <radialGradient id={id + 'crown'} cx=".65" cy=".18" r=".73">
        <stop stopColor="var(--cloud-edge)" stopOpacity=".94"/>
        <stop offset=".45" stopColor="var(--cloud-body)" stopOpacity=".64"/>
        <stop offset="1" stopColor="var(--cloud-fall)" stopOpacity="0"/>
      </radialGradient>
      <filter id={id + 'edge'} x="-5%" y="-15%" width="110%" height="125%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency=".047 .082" numOctaves="3" seed={near ? 7 : 15} result="grain"/>
        <feDisplacementMap in="SourceGraphic" in2="grain" scale={near ? 26 : 17} xChannelSelector="R" yChannelSelector="G"/>
      </filter>
    </defs>
    <g filter={'url(#' + id + 'edge)'}>
      <path fill={'url(#' + id + 'light)'} d={near
        ? 'M0 37 Q22 28 45 45 Q66 31 84 45 Q103 42 115 58 C151 43 177 84 206 62 Q236 45 245 47 Q274 31 295 42 Q319 24 360 29 V130 H0Z'
        : 'M0 32 Q21 35 44 27 Q66 23 85 33 T122 34 Q142 32 149 40 Q183 52 204 38 C220 37 223 30 237 31 Q264 15 284 27 T324 28 L360 22 V130 H0Z'}/>
      <g fill={'url(#' + id + 'crown)'}>
        <ellipse cx="65" cy="59" rx="48" ry="25"/><ellipse cx="24" cy="54" rx="41" ry="29"/>
        <ellipse cx="130" cy="75" rx="40" ry="22"/><ellipse cx="117" cy="60" rx="18" ry="11"/>
        <ellipse cx="224" cy="60" rx="29" ry="12"/><ellipse cx="269" cy="61" rx="39" ry="29"/>
        <ellipse cx="301" cy="42" rx="23" ry="13"/><ellipse cx="332" cy="52" rx="30" ry="26"/>
        <ellipse cx="192" cy="91" rx="69" ry="19"/>
      </g>
    </g>
  </svg>;
}

// The access check and TermsGate mount separate trees. Only the first mount
// owns the short lift. Never schedule a callback to release an app screen.
let opened = false;
export function CabinWindow({ variant, children }: {
  variant: 'startup' | 'handoff' | 'import';
  children: ReactNode;
}) {
  const [light] = useState(() => cabinLight(new Date()));
  const windowRef = useRef<HTMLDivElement>(null);
  const claimed = useRef(false);
  useLayoutEffect(() => {
    const node = windowRef.current;
    if (!node || variant === 'handoff') return;
    if (variant === 'startup') {
      if (opened && !claimed.current) return;
      opened = claimed.current = true;
    }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (document.hidden || !reduce || reduce.matches) return;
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
      </div>
      <div className="cc-window-mark">{children}</div>
      <div className="cc-shade" aria-hidden="true"/>
    </div>
  </div>;
}
