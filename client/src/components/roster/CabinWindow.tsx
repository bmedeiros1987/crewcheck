import { useState, type ReactNode } from 'react';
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

function CloudBank({ near = false }: { near?: boolean }) {
  return <svg viewBox="0 0 360 110" preserveAspectRatio="none" className={near ? 'cc-cloud-front' : 'cc-cloud-back'}>
    <path fill="var(--cloud-edge)" d={near
      ? 'M0 38 Q20 32 42 40 T83 43 Q99 46 111 57 C122 49 143 55 149 63 Q160 60 191 68 L215 63 Q243 58 249 45 C258 34 272 40 278 35 Q293 27 315 40 L360 22 V120 H0Z'
      : 'M0 32 Q21 35 44 27 Q66 23 85 33 T122 34 Q142 32 149 40 Q183 52 204 38 C220 37 223 30 237 31 Q264 15 284 27 T324 28 L360 22 V120 H0Z'}/>
    <path fill="var(--cloud-body)" d="M0 53 C25 43 69 68 102 55 Q127 55 151 69 L193 72 Q211 58 240 61 Q269 41 305 49 L360 33 V120 H0Z"/>
    <path fill="var(--cloud-fall)" d="M0 60 Q54 60 79 75 T160 88 Q181 78 216 83 Q246 62 275 73 T360 50 V120 H0Z"/>
  </svg>;
}

// The access check and TermsGate mount separate trees. Only the first mount
// owns the short lift. Never schedule a callback to release an app screen.
let opened = false;
function startOnce(node: HTMLDivElement | null) {
  if (!node || opened) return;
  opened = true;
  if (window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) node.dataset.lift = 'true';
}

export function CabinWindow({ variant, children }: {
  variant: 'startup' | 'handoff' | 'import';
  children: ReactNode;
}) {
  const [light] = useState(() => cabinLight(new Date()));
  const reading = variant === 'import';
  return <div ref={variant === 'startup' ? startOnce : undefined} className="cc-cabin"
    data-scene={variant} data-light={light} data-lift={reading || undefined}>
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
