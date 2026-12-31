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
  // Light the tapped tab before the next screen renders, however heavy it is.
  replaceOnce("  const visibleAlertCount = alertCount;\n  const items: Array<[ZeroView, string, any]> = [", `  const visibleAlertCount = alertCount;
  const [pressed, setPressed] = useState<ZeroView | null>(null), [latest] = useState<{ current: ZeroView | null }>({ current: null });
  const select = (next: ZeroView) => {
    latest.current = next;
    if (next === view) { setPressed(null); setView(next); return; }
    setPressed(next);
    requestAnimationFrame(() => setTimeout(() => { if (latest.current !== next) return; setPressed(null); setView(next); }));
  };
  const items: Array<[ZeroView, string, any]> = [`, 'footer immediate selection');
  replaceOnce("const active = view === v || (isMenu && menuViews.includes(view));",
    "const shown = pressed ?? view, active = shown === v || (isMenu && menuViews.includes(shown));", 'footer active state');
  replaceOnce("onClick={() => { isMenu ? openMenu() : setView(v); }}", "onClick={() => { isMenu ? openMenu() : select(v); }}", 'footer selection');
  replaceOnce("<BottomNav view={view} setView={setView} ",
    "<BottomNav view={view} setView={(next) => { if (next === 'roster') requestFullRoster(); setView(next); }} ", 'footer action');
  source = "import { BackSymbol, TodayCalendarIcon, requestFullRoster, type BackDestination } from '@/components/navigation/HeaderSymbols';\n" + source;
  fs.writeFileSync(file, source);
}

// Keep this targeted to the footer: ordinary home destinations remain unchanged.
if (!source.includes('FlightDeckIcon')) {
  const from = "['cockpit','FlightDeck',HomeIcon]";
  const start = source.indexOf('function BottomNav(');
  const end = source.indexOf('function KpiCard(', start);
  if (start < 0 || end <= start || source.slice(start, end).split(from).length !== 2) throw new Error('[ui-symbols] expected one FlightDeck footer entry');
  source = source.slice(0, start) + source.slice(start, end).replace(from, "['cockpit','FlightDeck',FlightDeckIcon]") + source.slice(end);
  source = source.replace('import { BackSymbol, TodayCalendarIcon,', 'import { BackSymbol, FlightDeckIcon, TodayCalendarIcon,');
  fs.writeFileSync(file, source);
}
