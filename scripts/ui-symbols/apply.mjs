// Symbols on the prepared shell: runs last, after every script that rewrites Brand and BottomNav.
import fs from 'node:fs';
const file = 'client/src/pages/Home.tsx';
let source = fs.readFileSync(file, 'utf8');
if (!source.includes('BackSymbol')) {
  const replaceOnce = (before, after, label) => {
    if (source.split(before).length !== 2) throw new Error(`[ui-symbols] expected exactly one ${label}`);
    source = source.replace(before, () => after);
  };
  const financialOrigin = "['perdiem','salary'].includes(new URLSearchParams(location.search).get('view') || '') && history.state?.ccEnteredFromConcierge";
  replaceOnce("function Brand({ back, onMenu, pulse = false, backLabel, global = false }: { back?: boolean;",
    "function Brand({ back, backTo, onMenu, pulse = false, backLabel, global = false }: { back?: boolean; backTo?: BackDestination;", 'Brand signature');
  replaceOnce("{back ? '←' : <Menu size={28}/>}</button>",
    `{back ? <BackSymbol to={!onMenu && ${financialOrigin} ? 'concierge' : backTo}/> : <Menu size={28}/>}</button>`, 'Brand symbol');
  replaceOnce("<Brand back={view !== 'cockpit'} backLabel=",
    "<Brand back={view !== 'cockpit'} backTo={view === 'currency' ? currencyReturnView.current as BackDestination : view === 'presentation' && (readStayEditorIntent() || hasStoredStayEditorOrigin()) ? 'hotels' : 'cockpit'} backLabel=", 'global Brand');
  replaceOnce("['roster','Escala',CalendarDays],\n    ['departure'", "['roster','Escala',TodayCalendarIcon],\n    ['departure'", 'footer roster icon');
  // The footer always opens the full roster; the calendar on Home opens today.
  replaceOnce("<BottomNav view={view} setView={setView} ",
    "<BottomNav view={view} setView={(next) => { if (next === 'roster') requestFullRoster(); setView(next); }} ", 'footer action');
  source = "import { BackSymbol, TodayCalendarIcon, requestFullRoster, type BackDestination } from '@/components/navigation/HeaderSymbols';\n" + source;
  fs.writeFileSync(file, source);
}
