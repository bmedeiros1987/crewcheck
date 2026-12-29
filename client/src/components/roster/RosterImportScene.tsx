import './roster-import-scene.css';

/** Voo de cruzeiro visto de lado: o avião quase não se move, o céu é que passa. */
export function RosterImportScene() {
  return <div className="cc-import-scene" aria-hidden="true">
    <svg className="cc-import-clouds far" viewBox="0 0 640 160" preserveAspectRatio="none">
      {[0, 320].map(x => <g key={x} transform={`translate(${x} 0)`}><ellipse cx="60" cy="38" rx="46" ry="7"/><ellipse cx="96" cy="33" rx="30" ry="9"/><ellipse cx="228" cy="112" rx="58" ry="7"/><ellipse cx="256" cy="106" rx="28" ry="9"/></g>)}
    </svg>
    <svg className="cc-import-aircraft" viewBox="0 0 320 110">
      <path className="body" d="M22 58c3-9 16-15 32-16l166-1c20 0 36 2 52-1l20-34c2-3 5-4 9-4h9c3 0 4 2 3 5l-13 40c-2 6-7 10-14 12-23 7-50 11-84 12l-146 1c-19 0-32-5-34-14z"/>
      <path className="belly" d="M24 62c4 7 16 10 32 10l146-1c34-1 61-5 84-12-22 11-52 18-86 19l-140 1c-20 0-33-6-36-17z"/>
      <path className="tail" d="M272 40l20-34c2-3 5-4 9-4h9c3 0 4 2 3 5l-11 33z"/>
      <path className="glass" d="M31 52c4-4 10-6 17-7l2 7z"/>
      <path className="windows" d="M66 53h190"/>
      <path className="stabilizer" d="M270 52l34 0c4 0 5 3 2 5l-26 5z"/>
      <path className="engine" d="M112 74h30c5 0 8 3 8 8s-3 8-8 8h-30c-4 0-6-3-6-8s2-8 6-8z"/>
      <path className="wing" d="M120 64h52l54 34c3 2 2 5-2 5h-12z"/>
      <circle className="beacon" cx="168" cy="41" r="2.6"/>
    </svg>
    <svg className="cc-import-clouds near" viewBox="0 0 640 160" preserveAspectRatio="none">
      {[0, 320].map(x => <g key={x} transform={`translate(${x} 0)`}><ellipse cx="150" cy="134" rx="70" ry="10"/><ellipse cx="184" cy="126" rx="38" ry="13"/><ellipse cx="300" cy="24" rx="40" ry="6"/></g>)}
    </svg>
  </div>;
}
