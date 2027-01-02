import { CabinWindow, OpeningSurface } from '@/components/roster/CabinWindow';
import BackToTop from './components/BackToTop';
import WhatsNewNotice from './components/WhatsNewNotice';
import { useStartupCopy } from './components/startupCopy';
import { revealStartupBrand, StartupProgress, type StartupStage } from "./components/StartupProgress";
import { useEffect, useState, type ReactNode } from "react";
import { Toaster } from "sonner";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import AuthPage from "./pages/AuthPage";
import MaintenanceModePage from "./pages/MaintenanceModePage";
import Home from "./pages/Home";
import Results from "./pages/Results";
import NotFound from "./pages/NotFound";
import InfoPage from "./pages/InfoPage";
import LegalPage from "./pages/LegalPage";
import OAuthVerificationPage from "./pages/OAuthVerificationPage";
import WatchPage from "./pages/WatchPage";
import VisitorAccessPage from "./pages/VisitorAccessPage";
import SharedRosterPage from "./pages/SharedRosterPage";
import AdminPartnerAccountsPage from "./pages/AdminPartnerAccountsPage";
import PublicUpdatesPage from "./pages/PublicUpdatesPage";
import AboutUsPage from "./pages/AboutUsPage";
import SystemStatusPage from "./pages/SystemStatusPage";
import TelegramConnectPage from "./pages/TelegramConnectPage";
import GuardianPublicPage from './pages/GuardianPublicPage';
import VoyagePublicPage from './pages/VoyagePublicPage';
import { captureAuthSession, getMe, getStoredUser, isAuthenticated } from "./lib/authClient";
import { applyDocumentLanguage, installGlobalStaticTranslations } from "./lib/i18n";
import { installPwaUpdateCoordinator } from "./lib/pwaUpdateCoordinator";
import TermsGate from "./components/TermsGate";
import PartnerWelcome from "./components/PartnerWelcome";
import NativePlayUpdateNotice from './components/NativePlayUpdateNotice';
import PwaInstallNotice from './components/PwaInstallNotice';
import { initializeCrewTextSize } from './lib/textSizePreference';

type CrewThemeMode = 'light' | 'dark' | 'system';

function loadCrewThemeMode(): CrewThemeMode {
  try {
    const saved = window.localStorage.getItem('crewcheck_theme_mode');
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
  } catch { return 'system'; }
}

function getEffectiveCrewTheme(mode: CrewThemeMode): 'light' | 'dark' {
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  try { return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; }
  catch { return 'light'; }
}

function applyCrewThemeMode(mode: CrewThemeMode) {
  try {
    const effective = getEffectiveCrewTheme(mode);
    document.documentElement.dataset.crewThemeMode = mode;
    document.documentElement.dataset.crewTheme = effective;
    document.documentElement.classList.toggle('dark', effective === 'dark');
    document.documentElement.style.colorScheme = effective;
  } catch {}
}

function CrewCheckOpeningSplash({ label, stage = "session" }: { label?: string; stage?: StartupStage }) {
  const copy = useStartupCopy();
  return <OpeningSurface label={label || copy.opening} fallback={<CabinWindow variant="startup"><img className="cc1270-loader-brand" src="/icons/crewcheck-icon-v2.png" alt="CrewCheck" width="96" height="96" decoding="async" fetchPriority="high" onLoad={revealStartupBrand} /></CabinWindow>}><StartupProgress stage={stage} /></OpeningSurface>;
}

async function enablePartnerDemoRoster(isCurrent: () => boolean, accountKey: string) {
  if (!isCurrent() || !accountKey) return;
  // The prepared roster startup already refuses a demo whenever this owner's
  // choice exists (explicit, automatic, cleared or corrupt). Looking up a partner
  // profile cannot change that decision. Do not parse/promote the choice here.
  // An unknown owner still follows the original verified-profile path below.
  try {
    if (window.localStorage.getItem(`crewcheck_roster_choice_v1_${encodeURIComponent(accountKey)}`) !== null) return;
  } catch { return; } // Unreadable storage cannot authorize a demo.
  const controller = new AbortController();
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<null>(resolve => {
      timer = setTimeout(() => {
        expired = true;
        controller.abort();
        resolve(null);
      }, 5_000);
    });
    const profile = (async () => {
      const response = await fetch('/api/partner/demo-profile', { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
      return response.ok ? response.json().catch(() => null) : null;
    })();
    const payload = await Promise.race([profile, deadline]);
    if (expired || !isCurrent() || !accountKey || !payload?.partner || !payload?.demoRosterEnabled) return;
    const marker = `crewcheck_partner_demo_loaded:${accountKey}`;
    if (window.localStorage.getItem(marker) === '1') return;
    window.localStorage.setItem('crewcheck_demo_mode_seen', '1');
    window.sessionStorage.setItem('crewcheck_demo_active', '1');
    window.localStorage.setItem('crewcheck_partner_demo_account', accountKey);
    window.localStorage.setItem('crewcheck_partner_name', String(payload.partnerName || 'Parceiro CrewCheck'));
    window.localStorage.setItem(marker, '1');
  } catch {} finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function Protected({ children }: { children: ReactNode }) {
  const [, setLocation] = useLocation();
  const [ready, setReady] = useState(false);
  const [startupStage, setStartupStage] = useState<StartupStage>("session");
  useEffect(() => {
    let mounted = true, generation = 0;
    const start = () => {
      const request = ++generation;
      const session = captureAuthSession();
      const isCurrent = () => mounted && request === generation && session.isCurrent();
      setReady(false);
      setStartupStage("session");
      const demoMode = window.localStorage.getItem('crewcheck_demo_mode_seen') === '1' || window.sessionStorage.getItem('crewcheck_demo_active') === '1';
      if (!isAuthenticated() && !demoMode) { setLocation('/login'); return; }
      if (!isAuthenticated() && demoMode) { setReady(true); return; }
      let expired = false;
      getMe({ isCurrent, onSessionExpired: () => {
        if (!isCurrent()) return;
        expired = true;
      } }).then(() => {
        if (!isCurrent()) return;
        setStartupStage("profile");
        return enablePartnerDemoRoster(isCurrent, session.owner);
      }).catch(() => {
        // Current transient failures retain the existing local session. A
        // confirmed expiry terminates through the auth-expired listener.
      }).finally(() => {
        if (!expired && isCurrent()) setReady(true);
      });
    };
    const onExpired = () => {
      // Expiry can originate from another current protected request while getMe
      // is pending. An obsolete event must never route an authenticated account.
      if (!mounted || isAuthenticated()) return;
      generation += 1;
      setReady(false);
      setLocation('/login');
    };
    const storage = (event: StorageEvent) => {
      if (event.key === null || ['crewcheck_auth_token', 'crewcheck_auth_user'].includes(event.key)) start();
    };
    start();
    window.addEventListener('crewcheck:auth-changed', start);
    window.addEventListener('crewcheck:auth-expired', onExpired);
    window.addEventListener('storage', storage);
    return () => {
      mounted = false; generation += 1;
      window.removeEventListener('crewcheck:auth-changed', start);
      window.removeEventListener('crewcheck:auth-expired', onExpired);
      window.removeEventListener('storage', storage);
    };
  }, [setLocation]);
  if (!isAuthenticated() && !(window.localStorage.getItem('crewcheck_demo_mode_seen') === '1' || window.sessionStorage.getItem('crewcheck_demo_active') === '1')) return null;
  if (!ready) return <CrewCheckOpeningSplash stage={startupStage} />;
  return <TermsGate>{children}</TermsGate>;
}

function UpdatesPage() { return <PublicUpdatesPage technical={isStoredAdmin()} />; }

function AdminOnly({ children }: { children: ReactNode }) {
  return isStoredAdmin() ? <>{children}</> : <NotFound />;
}

function isStoredAdmin(): boolean {
  const user = getStoredUser();
  const role = String((user as any)?.role || window.localStorage.getItem('crewcheck_role') || '').toLowerCase();
  const email = String(user?.email || '').toLowerCase();
  return role.includes('admin') || ['bmedeiros1987@gmail.com', 'bruno@crewcheck.local'].includes(email);
}

function CrewCheckGlobalBottomMenu() { return null; }

// Only a plain, signed-out website visit. Keep app launches, deep links,
// returning sessions and the existing demo on the protected startup path.
function isPublicHomepage() {
  return window.location.pathname === '/' && !window.location.search && !window.location.hash
    && !window.matchMedia?.('(display-mode: standalone)').matches
    && window.localStorage.getItem('crewcheck_app_mode') !== '1'
    && !isAuthenticated() && window.localStorage.getItem('crewcheck_demo_mode_seen') !== '1'
    && window.sessionStorage.getItem('crewcheck_demo_active') !== '1';
}

function Router() {
  return <Switch>
    <Route path="/login" component={AuthPage} />
    <Route path="/guardian" component={GuardianPublicPage} />
    <Route path="/visitor" component={VisitorAccessPage} />
    <Route path="/share/:token">{(params) => <SharedRosterPage token={params.token} />}</Route>
    <Route path="/admin/partners">{() => <Protected><AdminOnly><AdminPartnerAccountsPage /></AdminOnly></Protected>}</Route>
    <Route path="/telegram">{() => <Protected><TelegramConnectPage /></Protected>}</Route>
    <Route path="/atualizacoes" component={UpdatesPage} />
    <Route path="/sobre" component={AboutUsPage} />
    <Route path="/about" component={AboutUsPage} />
    <Route path="/status" component={SystemStatusPage} />
    <Route path="/system-status" component={SystemStatusPage} />
    <Route path="/voyage/privacy">{() => <VoyagePublicPage kind="privacy" />}</Route>
    <Route path="/voyage/terms">{() => <VoyagePublicPage kind="terms" />}</Route>
    <Route path="/voyage">{() => <VoyagePublicPage kind="home" />}</Route>
    <Route path="/">{() => isPublicHomepage() ? <AboutUsPage /> : <Protected><Home /></Protected>}</Route>
    <Route path="/app">{() => <Protected><Home /></Protected>}</Route>
    <Route path="/home">{() => <Protected><Home /></Protected>}</Route>
    <Route path="/results">{() => <Protected><Results /></Protected>}</Route>
    <Route path="/result">{() => <Protected><Results /></Protected>}</Route>
    <Route path="/watch">{() => <Protected><WatchPage device="samsung" /></Protected>}</Route>
    <Route path="/w">{() => <Protected><WatchPage device="samsung" /></Protected>}</Route>
    <Route path="/wear">{() => <Protected><WatchPage device="samsung" /></Protected>}</Route>
    <Route path="/apple-watch">{() => <Protected><WatchPage device="apple" /></Protected>}</Route>
    <Route path="/aw">{() => <Protected><WatchPage device="apple" /></Protected>}</Route>
    <Route path="/watch/apple">{() => <Protected><WatchPage device="apple" /></Protected>}</Route>
    <Route path="/statistics">{() => <Protected><InfoPage page="statistics" /></Protected>}</Route>
    <Route path="/download">{() => <Protected><InfoPage page="download" /></Protected>}</Route>
    <Route path="/android">{() => <Protected><InfoPage page="download" /></Protected>}</Route>
    <Route path="/disclaimer">{() => <InfoPage page="disclaimer" />}</Route>
    <Route path="/privacy">{() => <LegalPage kind="privacy" />}</Route>
    <Route path="/delete-account">{() => <InfoPage page="deleteAccount" />}</Route>
    <Route path="/terms">{() => <LegalPage kind="terms" />}</Route>
    <Route path="/oauth-verification" component={OAuthVerificationPage} />
    <Route path="/google-calendar" component={OAuthVerificationPage} />
    <Route path="/404" component={NotFound} />
    <Route component={NotFound} />
  </Switch>;
}

export default function App() {
  useEffect(initializeCrewTextSize, []);
  const [, setLocation] = useLocation();
  const [appMode, setAppMode] = useState(false);
  const [maintenanceState, setMaintenanceState] = useState<{ enabled?: boolean; message?: string; title?: string; status?: string; adminBypass?: boolean; updatedAt?: string | null; estimatedReturnAt?: string | null; etaMinutes?: number | null } | null>(null);
  const [bootSplashDone, setBootSplashDone] = useState(true);

  useEffect(() => {
    const splashTimer = window.setTimeout(() => setBootSplashDone(true), 80);
    const stopPwaCoordinator = installPwaUpdateCoordinator();
    const applySavedTheme = () => applyCrewThemeMode(loadCrewThemeMode());
    applyDocumentLanguage(); installGlobalStaticTranslations(); applySavedTheme();
    try {
      window.localStorage.setItem('crewcheck_last_loaded_version', '14.3.74');
    } catch {}
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const handleSystemTheme = () => { if (loadCrewThemeMode() === 'system') applySavedTheme(); };
    media?.addEventListener?.('change', handleSystemTheme);
    window.addEventListener('crewcheck:theme-change', applySavedTheme);
    window.addEventListener('storage', applySavedTheme);
    try {
      const params = new URLSearchParams(window.location.search);
      const enabled = params.get('app') === '1' || params.get('android') === '1' || window.localStorage.getItem('crewcheck_app_mode') === '1';
      if (enabled) { window.localStorage.setItem('crewcheck_app_mode', '1'); document.documentElement.classList.add('crewcheck-android'); document.body.classList.add('crewcheck-android-body'); }
      setAppMode(enabled);
    } catch { setAppMode(false); }
    return () => {
      window.clearTimeout(splashTimer);
      stopPwaCoordinator();
      media?.removeEventListener?.('change', handleSystemTheme);
      window.removeEventListener('crewcheck:theme-change', applySavedTheme);
      window.removeEventListener('storage', applySavedTheme);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const loadMaintenance = () => fetch('/api/maintenance/status', { cache: 'no-store' }).then((response) => response.ok ? response.json() : null).then((payload) => { if (alive && payload) setMaintenanceState(payload); }).catch(() => undefined);
    loadMaintenance();
    const timer = window.setInterval(loadMaintenance, 60_000);
    const handler = () => loadMaintenance();
    window.addEventListener('crewcheck:maintenance-updated', handler);
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener('crewcheck:maintenance-updated', handler); };
  }, []);

  const storedUser = getStoredUser();
  const storedRole = String((storedUser as any)?.role || localStorage.getItem('crewcheck_role') || '').toLowerCase();
  const storedEmail = String(storedUser?.email || '').toLowerCase();
  const clientAdmin = storedRole.includes('admin') || ['bmedeiros1987@gmail.com', 'bruno@crewcheck.local'].includes(storedEmail);
  const currentPath = typeof window !== 'undefined' ? window.location.pathname : '/';
  const publicPaths = ['/atualizacoes', '/voyage', '/privacy', '/terms', '/about', '/sobre', '/status', '/system-status', '/oauth-verification', '/google-calendar', '/delete-account', '/guardian', '/visitor', '/share/'];
  const maintenanceBlocks = Boolean(maintenanceState?.enabled && !clientAdmin && currentPath !== '/login' && !isPublicHomepage() && !publicPaths.some((path) => currentPath.startsWith(path)));

  if (!bootSplashDone) return <CrewCheckOpeningSplash label="CrewCheck Premium" />;
  if (maintenanceBlocks) return <ErrorBoundary><Toaster richColors position={appMode ? "top-center" : "top-right"} /><MaintenanceModePage state={maintenanceState || undefined} onAdminAccess={() => setLocation('/login')} /></ErrorBoundary>;

  return <ErrorBoundary>
    <Toaster richColors position={appMode ? "top-center" : "top-right"} />
    <NativePlayUpdateNotice /><PwaInstallNotice /><Router /><CrewCheckGlobalBottomMenu /><BackToTop /><WhatsNewNotice />
  </ErrorBoundary>;
}
