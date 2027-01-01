import { FlightCrewDetails } from '@/components/roster/FlightCrewDetails';
import { formatWeatherNoticeDetails } from '../../../shared/weatherNoticeDetails.mjs';
import { openStayProgramEditor as editOperationalStay } from '@/lib/stayEditorNavigation';
import { readStayOperationalProjection, selectCurrentStayOperationalProjection } from '@/lib/stayOperationalProjection';
import { useDutyMarginPulse } from '@/lib/useDutyMarginPulse';
import {resolveRegulationProgram,regulationProgramDay} from '@shared/regulationScenarioPrefill.mjs';
import {cabinSalaryRateReference,cabinSalaryRatePendingScope,pilotSalaryRates} from '@/lib/cabinSalaryRateReference';
import { EscalaContactButton } from '@/components/EscalaContact';
import { WorkHourBars } from '@/components/load/WorkHourBars';
import ConciergeFinancialPreview from '@/components/finance/ConciergeFinancialPreview';
import {HomeFinancialEstimateProvider} from '@/components/finance/HomeFinancialEstimate';
import CurrencyCalculator from '@/components/finance/CurrencyCalculator';
import FinancialHistoryWithoutRoster from '@/components/finance/FinancialHistoryWithoutRoster';
import {validFinancialDay} from '@/lib/financialHistoryPeriods';
import {parseFinancialDecimal,projectAllowanceFxRows} from '@shared/financialFx.mjs';
import {useFinancialFx,FinancialFxSourceControl} from '@/components/finance/FinancialFxProvider';
import type {FxQuote} from '@/lib/financialFxReference';
import { AlertRosterNavigation } from '@/components/alerts/AlertRosterNavigation';
import * as rawNavigationContext from '@/lib/navigationContext';
import { peekPendingNavigationContext as peekAlertRosterContext } from '@/lib/navigationContext';
import { isGroundAlertIgnored, GROUND_DISPOSITION_EVENT } from '@/lib/groundAlertDispositions';
import { gateNoticeRosterEvent, readGateNoticeFromLocation, type GateNoticeTarget } from '@/lib/gateNoticeTarget';
import { alertRosterOwned } from '@/lib/alertRosterOwnership';
import { phoneNoticeDue, recordPhoneNotice } from '@/lib/alertPhoneNotice';
import { AlertCenter } from '@/components/alerts/AlertCenter';
import { alertAccount, alertDigest, alertIsReviewed, complianceAlertIdentity, ALERT_REVIEW_EVENT } from '@/lib/alertReviewStore';
import { alertLocale, alertText } from '@/lib/alertExperienceText';
import { reconcileCrewCheckPulse } from '@/components/pulse/pulseRuntime';
import { radarFailurePayload, radarAvailabilityLabel, radarFailureKeepsReading } from '@/lib/radarAvailability';
import { gateQueryDay, gateQuerySuppressed, originFlightDate, radarResultDecision, publishedGateDate, radarSourceEpoch } from '../../../shared/gate-query-day.mjs';
import { evaluateWeatherObservation, weatherFlightWindow } from '../../../server/weather/critical-observation.mjs';
import {NotificationCenter,openNotificationSettings} from '@/components/notifications/NotificationCenter';
import {OperationalBriefing} from '@/components/notifications/OperationalBriefing';
import {AdminAsaasCheck} from '@/components/admin/AdminAsaasCheck';
import {ConciergeChannels} from '@/components/concierge/ConciergeChannels';
import {ConciergeFlightDashboard} from '@/components/concierge/ConciergeFlightDashboard';
import { conciergeRosterPreview, reduceConciergeStatus } from '@/components/concierge/rosterPreview';
import {readAccountNotificationSetting} from '@/lib/notificationPreferences';
import {useFreeDayPostponementReview,type FreeDayPostponementEvaluation} from '@/lib/useFreeDayPostponementReview';
import FinancialFreeDayComparison from '@/components/finance/FinancialFreeDayComparison';
import {FreeDaySourceConsent} from '@/components/FreeDaySourceConsent';
import { FreeDayPostponementAlerts } from '@/components/FreeDayPostponementAlerts';
import { RosterImportScene } from '@/components/roster/RosterImportScene';
import { activatePublishedRoster, beginOwnedPlannedImport, loadOwnedPlannedRoster, saveOwnedPlannedRoster, clearOwnedPlannedRoster, isCurrentPlannedRoster, type OwnedPlannedRoster } from '@/lib/plannedRosterStore';
import { payableReserveHours } from '@/lib/financialReserveCredits';
import { premiumKmFraction } from '@/lib/salaryKmClock';
import { airportDistancePoint } from '@/lib/airportDistancePoints';
import { EQUIPMENT_PAY_LABEL, actBasePay, actEquipmentPay, actSalaryRole } from '@/lib/personalFixedPay';
import { CHIEF_LEGS_SETTING, CHIEF_MONTHS_SETTING, INSTRUCTION_LEGS_SETTING, flightRole, estimateChiefGratification, estimateInstruction, parseChiefChoices, parseChiefMonths, type ChiefChoices } from '@/lib/chiefGratification';
import { AbsenceImpact, type AbsenceEstimate } from '@/components/finance/AbsenceImpact';
import { isAbsenceDay, rosterWithExecutedDays } from '@/lib/absenceImpact';
import { FlightRolesPanel } from '@/components/finance/FlightRolesPanel';
import { isCabinChief } from '@/lib/cabinFunction';
import { readStoredProfileFunction } from '@/lib/actRules';
import { rememberRosterCrewProfile } from '@/lib/crewProfile';
import CabinFunctionSetting from '@/components/preferences/CabinFunctionSetting';
import type { HomeFlightRole } from '@/components/roster/DutyRoleToggle';
import { assessSalaryActivities } from '@/lib/salaryActivityEvidence';
import { CanonicalDutyCard, openCanonicalDutyDetails } from '@/components/CanonicalDutyCard';
import { measureCanonicalDuty } from '@/lib/canonicalDutyMeasurement';
import { financialIntervalEvidenceIssue, financialPublishedFlightIntervalIssue, aimsFlightSourceCoveragePending } from '@/lib/financialIntervalEvidence';
import { NotificationReadiness } from '@/components/notifications/NotificationReadiness';
import { isFinancialSetting, readFinancialSetting, writeFinancialSetting } from '@/lib/financialSettingStore';
import { AccountBoundary, canBeConfirmed, confirmAccount, confirmedAccountId, ownsRecord, personalRecords, recordOwner, useAccountSession, whenAccountConfirmed } from '@/lib/confirmedAccount';
import { bindNearbyPlacesOwner } from '@/lib/nearbyPlacesOrigin';
import { readHealthPlanSetting, rememberHealthPlanRegion, writeHealthPlanSetting } from '@/lib/healthPlanPreference';
import { useReducer, type ReactNode } from 'react';
import '@/styles/per-diem-content.css';
import '@/styles/compact-navigation.css';
import TextSizeSetting from '@/components/TextSizeSetting';
import MoneyText from '@/components/MoneyText';
import { FinancialPrivacyToggle, useFinancialPrivacy, hiddenValue } from '@/components/finance/FinancialPrivacy';
import { acquireOverlayLifecycle } from '@/lib/overlayLifecycle';
import NotificationSoundSetting from '@/components/pulse/NotificationSoundSetting';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useLocation } from 'wouter';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Bell,
  BriefcaseBusiness,
  CalendarDays,
  Car,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudSun,
  DollarSign,
  FileText,
  Home as HomeIcon,
  Lock,
  LogOut,
  Map as MapIcon,
  Menu,
  Moon,
  Plane,
  Radar,
  Settings,
  Star, ShieldCheck,
  Sun,
  Upload,
  UserRound,
  Wifi,
  X,
  Database,
  Mail,
  Share2,
  Copy,
  Send,
  Save,
  RotateCcw,
  Building2,
  Phone,
  Globe2,
  GraduationCap,
  GitCompareArrows,
  ToggleRight,
  PlayCircle,
  Dumbbell,
  Hotel,
  Hospital,
  Pill,
  WashingMachine,
  Navigation,
  Trash2,
  LocateFixed,
  MapPin,
  Plus,
  Search,
} from 'lucide-react';
import { analyzeCompliance, analyzeDayLoads, getGymRecommendations, getPublishedDutyLimitSummary, type ComplianceResult } from '@/lib/complianceEngine';
import { parsePDF, type CrewRoster, type FlightLeg, type RosterDay } from '@/lib/pdfParser';
import { authFetch, getStoredUser, getToken, logout } from '@/lib/authClient';
import { captureAuthSession, confirmDeletionOwner, DELETION_MISMATCH_TEXT, DELETION_UNAVAILABLE_TEXT } from '@/lib/authClient';
import { radarProviderLines } from '@/lib/radarAdminDiagnostics';
import { exportReport, PdfExportSessionChanged } from '@/lib/pdfExport';
import { RosterFridgeValidationError } from '@/lib/rosterFridgePdf';
import { generateICalendar, downloadCalendarFile } from '@/lib/calendarExport';
import { shareToWhatsApp, shareToTelegram, copyToClipboard, shareExportedPdfNative } from '@/lib/sharing';
import { buildRoutineSuggestions, defaultRoutineActivities } from '@/lib/routinePlanner';
import { sendRosterByEmail } from '@/lib/emailClient';
import { connectGoogleCalendar, syncRosterToGoogleCalendar, loadGoogleCalendarSettings, saveGoogleCalendarSettings, listGoogleCalendars, googleCalendarIntegrationDiagnostics, type GoogleCalendarOption, type GoogleCalendarSettings } from '@/lib/googleCalendarSync';
import { saveRosterAnalysis, listSavedRosters, openSavedRoster, openActiveRoster, getDatabaseStatus } from '@/lib/databaseClient';
import { DATABASE_STATUS_MESSAGES } from '@/lib/databaseClient';
import { announcePendingAccountRosters } from '@/lib/rosterAccountPending';
import { RosterAccountPendingNotice } from '@/components/roster/RosterAccountPendingNotice';
import { airportCity } from '@/lib/airports';
import { MonthMapActions, MonthMapCities } from '@/components/roster/MonthMapPanel';
import { monthMapPaths } from '@/lib/monthMapPaths';
import { YearRecap } from '@/components/roster/YearRecap';
import type { MonthChange } from '@/lib/yearRecap';
import { buildCanonicalRosterEvents, normalizeRosterDays, selectNextRosterEvent, rosterCounters, type CanonicalRosterEvent } from '@/lib/canonicalRoster';
import { isOperationalCanonicalEvent } from '@/lib/canonicalRoster';
import { startInBrasiliaClock, withImportedDocument } from '@/lib/rosterClockBasis';
import { isSmartDepartureEligible, publishedPresentationOf } from '@/lib/scheduleActivityClassification';
import { resolveActFinancialRules, resolvePerDiemRule, type AirportPerDiemOverrides, type PerDiemCurrency, type PerDiemRateKey } from '@/lib/financialRules';
import { SalaryCalculationStatus } from '@/components/finance/SalaryCalculationStatus';
import { salaryCalculationDiagnostic } from '@/lib/salaryCalculationDiagnostic';
import FinancialStatementImporter from '@/components/finance/FinancialStatementImporter';
import FinancialHistoryExplorer from '@/components/finance/FinancialHistoryExplorer';
import NextPaymentCard from '@/components/finance/NextPaymentCard';
import {useSalaryDisplayBasis} from '@/components/finance/SalaryDisplayBasis';
import { consumeSalaryDsr, salaryDsrReceipt, invalidateSalaryDsrReceipt, observedSalaryFlightSubtotal } from '@/lib/salaryDsrConsumer';
import {payrollOperationalCoverage} from '@/lib/payrollPaymentComposition';
import {salaryDisplaySummary,sumSalaryDisplaySummaries} from '@/lib/salaryDisplayBasis';
import PayrollPaymentCard from '@/components/finance/PayrollPaymentCard';
import VacationForecast from '@/components/finance/VacationForecast';
import ThirteenthForecast from '@/components/finance/ThirteenthForecast';
import SalaryBreakdownChart, { salaryDeductionEvidence } from '@/components/finance/SalaryBreakdownChart';
import FinancialScreen, {useFinancialScreen} from '@/components/finance/FinancialScreen';
import { nextAllowancePayment, type NextPayment } from '@/lib/nextFinancialPayment';
import {createFinancialCalculationCache,financialInputSignature,eraseFinancialCalculationCache} from '@/lib/financialCalculationCache';
import {eraseDeletedOwnerForecastDrafts} from '@/lib/financialForecastDrafts';
import {deletedAccountNotice,eraseDeletedAccountRecords,eraseOpenRoster} from '@/lib/deletedAccountRecords';
import {readMonthlyFinancialSettings} from '@/lib/financialMonthlySettings';
import {applyMonthlySalaryInputs} from '@/lib/monthlySalaryInputs';
import PersonalAllowanceReference from '@/components/finance/PersonalAllowanceReference';
import FinancialActApplicability, { AllowanceMinimumReference } from '@/components/finance/FinancialActApplicability';
import { readFinancialActApplicability, type FinancialActSnapshot } from '@/lib/financialActApplicability';
import { financialPresetScope } from '@/lib/payrollProjectionPeriods';
import { latamCabinBreakfastKeyStart, latamCabinBreakfastStartOnly, latamSupperReference, resolveLatamCabinAllowanceJourney, resolveAllowanceOccurrenceGeography, resolveSharedAllowanceSlot, summarizeMinimumAllowanceRows, type FinancialActPendingCause, type OwnedAllowanceValue } from '@/lib/sharedAllowanceResolution';
import { allowanceRowMark, type AllowanceSlot } from '@/lib/latamAllowanceCatalog';
import FinancialStatementReconciliation from '@/components/finance/FinancialStatementReconciliation';
import CanonicalForecastCapture from '@/components/finance/CanonicalForecastCapture';
import { financialRowsInRange, financialWeeks, financialRange, financialDayCoverage, allowanceSourceRange, nominalFinancialDays, type FinancialRange } from '@/lib/financialHistoryPeriods';
import { rosterDisplayIso, rosterStrictInstant, rosterInstantIso, ROSTER_DISPLAY_TIME_ZONE } from '@/lib/rosterDisplayDate';
import { confirmedPerDiemReferencesAt, confirmedPayrollDsrContext, financialRateOwner, confirmedRateAt, confirmedRateValueAt, reviewedPayrollCycleForOperationalMonth, financialRateSession } from '@/lib/financialStatementLearning';
import { perDiemSlotAmount } from '@/lib/financialAmounts';
import { comparableRosterEvents, compareRosters, rosterFingerprint, sameRosterPeriod, type ComparableRosterEvent, type RosterChange } from '@/lib/rosterComparison';
import { allowanceIntervalState, rosterOperationalIso, rosterOperationalDateAt, rosterPresentationBeforeDeparture, taxiPresentationOccurrence, classifyAllowanceWindows, freeDayPostponementIndemnity } from '@/lib/compensationPolicy';
import { observedAllowancePeriods, rowsInObservedCycle, summarizeForecastRows, summarizeNativeForecastRows, nativeForecastDelta, forecastSummaryValue, aggregateAllowanceEvidence, allowancePendingInRange } from '@/lib/financialForecastPeriods';
import { classifyBrazilCalendarDate } from '@/lib/brazilNationalHolidays';
import { financialJourneyGroupKey, rowsForNominalFinancialCompetence, nominalFinancialCompetencePrefix } from '@/lib/financialJourneyGrouping';
import PlatformCenter from '@/components/platform/PlatformCenter';
import { getConfirmedPlatformProfile, getPlatformProfile, getPlatformBilling, savePlatformProfile, syncPlatformRoster, listPlatformStays, updatePlatformStay, findHotelCompanions, gymCheckIn, listGymCrowding, getParkingPosition, saveParkingPosition, deleteParkingPosition, deleteCrewCheckAccount, type CrewCheckLocale, type PlatformProfile } from '@/lib/platformClient';
import {TimezoneChoice} from '@/components/preferences/TimezoneChoice';
import {deviceTimeZone} from '@shared/timezone-choice.mjs';
import { getCurrentTerms, grantUnlimited, publishTerms } from '@/lib/termsClient';
import { CREW_HOTEL_CATALOG, type CrewHotelCatalogEntry } from '@/data/crewHotels';
import { consumePendingRosterFocus, setPendingRosterFocus } from '@/lib/rosterFocus';
import { buildCrewCheckWatchSnapshot } from '@/lib/watchContext';
import {savedStayEditorEvent} from '@/lib/stayEditorStore';
import {stayEditorKey} from '@shared/stay-editor-store.mjs';
import {setOperationalRadarContext,beginOperationalRadarRead,retainOperationalRadarResponse,originalOperationalRadarSnapshot,readOperationalRadarAdmission} from '@/lib/operationalRadarAdmission';
import { retainLatestGateEvidence, nextGateUpdateWatermark, type GateSourceUpdate, type GateUpdateWatermark, providerLabel, canonicalFlightId, RADAR_GATE_STALE_MS, MANUAL_GATE_EVENT, manualGateIdentity, flightOperationalDate, gateChangeAlertAllowed, manualGateAccountKey, resolveNextFlightGate, radarSnapshotStorageKey, readCachedRadarForFlight, readManualGate, selectNextFlight } from '@/lib/nextFlightGate';
import { applyNextFlightToWatchSnapshot } from '@/lib/nextFlightWatch';
import { manualGateNoticeIdentity, manualGateNoticeScope, claimManualGateNotice } from '@/lib/manualGateNotices';
import { ManualGateEditor } from '@/components/nextflight/ManualGateEditor';
import CrewCheckPulse from '@/components/pulse/CrewCheckPulse';
import { crewCheckNotificationPermission, publishCrewCheckNotice, publishCrewCheckPulse, requestCrewCheckNotificationPermission, setCrewCheckDeviceNotificationsEnabled } from '@/components/pulse/pulseRuntime';
import ManualRegulationView from '@/components/v1392/ManualRegulationView';
import { isActionableComplianceAlert, informationalComplianceDiagnostics } from '@/lib/complianceAlertSemantics';
import { criticalAlertDays } from '@/lib/rosterListAlerts';
import '@/components/v1393/weather.css';
import '@/components/v1394/v1394.css';
import '@/components/v1399/premium.css';

type ZeroView =
  | 'recap'
  | 'cockpit' | 'roster' | 'alerts' | 'departure' | 'settings' | 'notifications' | 'maintenance' | 'import' | 'features'
  | 'currency' | 'radar' | 'weather' | 'perdiem' | 'salary' | 'reports' | 'calendar' | 'exports' | 'routine' | 'database' | 'crew' | 'load' | 'wakeup' | 'hotels' | 'presentation' | 'map' | 'mycar' | 'gyms' | 'iflight' | 'updates' | 'concierge' | 'plans' | 'community' | 'compare' | 'regulation' | 'bids' | 'admin';

type ZeroLeg = {
  stayWakeup?: { plannedAt: string | null; hotelName: string; apzAt: string | null; timeZone: string };
  id: string;
  salaryClockKnown?: boolean;
  day: RosterDay;
  leg?: FlightLeg;
  kind: 'flight' | 'stay' | 'duty' | 'journey-rest';
  title: string;
  subtitle: string;
  date: Date;
  origin: string;
  destination: string;
  flightNumber: string;
  presentation: string;
  departure: string;
  arrival: string;
  aircraft?: string;
  registration?: string;
  gate?: string;
  terminal?: string;
  status?: string;
  airlineCode?: string;
  airlineName?: string;
  hotel?: string;
  crew?: string[];
  routine?: string[];
  timeRange: string;
  placeholder?: boolean;
  canonical?: CanonicalRosterEvent;
  presentationSource?: string;
  workMode?: 'operating' | 'extra';
  groundBeforeMinutes?: number | null;
};

type BundleState = { roster: CrewRoster; compliance: ComplianceResult | null; source: string };
type QuickActions = {
  upload: () => void;
  pdf: () => void | Promise<void>;
  pdfFridge: () => void | Promise<void>;
  ics: () => void;
  whatsapp: () => void;
  telegram: () => void;
  copy: () => void;
  email: () => void;
  sharePdf: () => void;
  google: () => void;
  save: () => void;
  openActive: () => void;
  logout: () => void;
  replayIntro: () => void;
};

const DEFAULT_VERSION = '14.1.7';
const CREWCHECK_UI_CORE_NOTE = 'v14.1.7: notificações persistentes, Telegram em fila, meteorologia legível e rota ao vivo';
const ADMIN_EMAILS = ['bmedeiros1987@gmail.com', 'bruno@crewcheck.local'];

const storage = {
  get(key: string, fallback = '') {
    const preference=readAccountNotificationSetting(key,fallback);if(preference!==undefined)return preference;
    if (isFinancialSetting(key)) return readFinancialSetting(key, fallback);
    try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
  },
  set(key: string, value: string) {
    if (isFinancialSetting(key)) return writeFinancialSetting(key, value);
    try { localStorage.setItem(key, value); return true; } catch { return false; }
  },
};

function pad2(n: number) { return String(n).padStart(2, '0'); }
function safe(value: unknown, fallback = '—') { const text = String(value ?? '').trim(); return text || fallback; }
function city(code?: string) { return airportCity(code); }

const AIRLINE_NAMES: Record<string, string> = {
  LA: 'LATAM', JJ: 'LATAM Brasil', G3: 'GOL', AD: 'Azul', '2Z': 'VOEPASS',
  AA: 'American Airlines', DL: 'Delta', UA: 'United', AC: 'Air Canada',
  TP: 'TAP Air Portugal', AV: 'Avianca', CM: 'Copa Airlines', AR: 'Aerolíneas Argentinas',
  H2: 'SKY Airline', JA: 'JetSMART', FO: 'Flybondi', UX: 'Air Europa',
  IB: 'Iberia', BA: 'British Airways', AF: 'Air France', KL: 'KLM',
  LH: 'Lufthansa', LX: 'SWISS', EK: 'Emirates', QR: 'Qatar Airways',
};
function normalizedAirlineCode(...values: unknown[]): string {
  for (const rawValue of values) {
    const raw = String(rawValue || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!raw) continue;
    if (/^(LAN|LATAM)/.test(raw)) return 'LA';
    if (/^(TAM)/.test(raw)) return 'JJ';
    const explicit = raw.match(/^([A-Z0-9]{2})(?=\d|$)/)?.[1];
    if (explicit) return explicit;
    if (/^[A-Z0-9]{2}$/.test(raw)) return raw;
  }
  return '';
}
function airlineNameFor(code?: string, explicit?: unknown): string {
  const given = String(explicit || '').trim();
  return given || AIRLINE_NAMES[String(code || '').toUpperCase()] || 'Companhia aérea';
}
function airlineLogoUrl(code?: string): string {
  const normalized = String(code || '').trim().toUpperCase();
  return normalized ? `https://images.kiwi.com/airlines/64/${encodeURIComponent(normalized)}.png` : '';
}
function addMinutesToTime(value: string, minutes: number) {
  const m = String(value || '').match(/(\d{1,2}):(\d{2})/);
  if (!m) return '—';
  const d = new Date();
  d.setHours(Number(m[1]), Number(m[2]) + minutes, 0, 0);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}


type ParkingPosition = {
  lat: number;
  lng: number;
  accuracy?: number;
  label?: string;
  level?: string;
  spot?: string;
  reference?: string;
  notes?: string;
  savedAt: string;
  localOnly?: boolean;
};

const CAR_PARKING_STORAGE_KEY = 'crewcheck_my_car_parking_position_v1';

function mapsBrowserKey(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
    return String(env.VITE_GOOGLE_MAPS_API_KEY || env.VITE_GOOGLE_MAPS_EMBED_KEY || env.VITE_GOOGLE_MAPS_BROWSER_KEY || '').trim();
  } catch {
    return '';
  }
}
function coordsLabel(lat: number, lng: number) {
  return `${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
}
function buildGoogleMapsSearchUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordsLabel(lat, lng))}`;
}
function buildGoogleMapsWalkingDirectionsUrl(originLat: number, originLng: number, destLat: number, destLng: number): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(coordsLabel(originLat, originLng))}&destination=${encodeURIComponent(coordsLabel(destLat, destLng))}&travelmode=walking`;
}
function buildGoogleMapsWalkingDestinationUrl(destLat: number, destLng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(coordsLabel(destLat, destLng))}&travelmode=walking`;
}
function buildGoogleMapsDirectionsUrl(origin: string, destination: string, travelmode: 'driving' | 'walking' | 'transit' = 'driving'): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}&travelmode=${travelmode}`;
}
function buildGoogleMapsEmbedDirectionsUrl(origin: string, destination: string, travelmode: 'driving' | 'walking' | 'transit' = 'driving'): string {
  const key = mapsBrowserKey();
  if (!origin || !destination) return '';
  if (key) return `https://www.google.com/maps/embed/v1/directions?key=${encodeURIComponent(key)}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}&mode=${travelmode}`;
  const dirFlag = travelmode === 'walking' ? 'w' : travelmode === 'transit' ? 'r' : 'd';
  return `https://www.google.com/maps?output=embed&saddr=${encodeURIComponent(origin)}&daddr=${encodeURIComponent(destination)}&dirflg=${dirFlag}`;
}
function buildGoogleMapsEmbedSearchUrl(query: string): string {
  const key = mapsBrowserKey();
  if (!query) return '';
  if (key) return `https://www.google.com/maps/embed/v1/search?key=${encodeURIComponent(key)}&q=${encodeURIComponent(query)}`;
  return `https://www.google.com/maps?q=${encodeURIComponent(query)}&output=embed`;
}
function getCurrentGeoPosition(): Promise<{ lat: number; lng: number; accuracy?: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Permissão de localização indisponível neste dispositivo.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = Number(position.coords.latitude);
        const lng = Number(position.coords.longitude);
        const accuracy = Number(position.coords.accuracy || 0);
        storage.set('crewcheck_last_geo', coordsLabel(lat, lng));
        resolve({ lat, lng, accuracy: Number.isFinite(accuracy) ? accuracy : undefined });
      },
      () => reject(new Error('Não consegui acessar sua localização. Ative a permissão e tente novamente.')),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  });
}
type NearbyAddress = { address: string; shortAddress: string; city?: string; state?: string; coordinates: { latitude: number; longitude: number }; updatedAt: string; accountId?: string | null };
const LAST_ADDRESS_STORAGE_KEY = 'crewcheck_last_address';
function coordinatePair(value = ''): { lat: number; lng: number } | null {
  const match = String(value).match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}
function loadNearbyAddress(origin = ''): NearbyAddress | null {
  try {
    const saved = JSON.parse(personalRecords.get(LAST_ADDRESS_STORAGE_KEY, 'null')) as NearbyAddress | null;
    if (!saved?.shortAddress || !saved.coordinates) return null;
    // An address belongs to the account that looked it up; one without an owner says nothing about whose it is.
    if (!ownsRecord(saved.accountId)) return null;
    const pair = coordinatePair(origin);
    if (!pair) return saved;
    const samePoint = Math.abs(pair.lat - Number(saved.coordinates.latitude)) < 0.001 && Math.abs(pair.lng - Number(saved.coordinates.longitude)) < 0.001;
    return samePoint ? saved : null;
  } catch {
    return null;
  }
}
async function reverseGeocodePosition(lat: number, lng: number, isLatest = () => true): Promise<NearbyAddress | null> {
  const session = captureAuthSession();
  try {
    const params = new URLSearchParams({ latitude: String(lat), longitude: String(lng) });
    const response = await fetch(`/api/maps/reverse-geocode?${params.toString()}`, { cache: 'no-store' });
    const payload = await response.json().catch(() => null);
    if (!payload?.ok || !payload?.address) return null;
    const address: NearbyAddress = {
      address: String(payload.address),
      shortAddress: String(payload.shortAddress || payload.address),
      city: String(payload.city || ''),
      state: String(payload.state || ''),
      coordinates: { latitude: lat, longitude: lng },
      updatedAt: new Date().toISOString(),
      accountId: recordOwner(),
    };
    // The account changed, or a newer request was made, while the answer was on its way: it is neither saved nor shown.
    if (!session.isCurrent() || !isLatest()) return null;
    personalRecords.set(LAST_ADDRESS_STORAGE_KEY, JSON.stringify(address));
    rememberHealthPlanRegion(address.state, address.city);
    return address;
  } catch {
    return null;
  }
}
function saveCarParkingPosition(position: ParkingPosition): boolean {
  return personalRecords.set(CAR_PARKING_STORAGE_KEY, JSON.stringify({ ...position, accountId: recordOwner() }));
}
function loadCarParkingPosition(): ParkingPosition | null {
  try {
    const parsed = JSON.parse(personalRecords.get(CAR_PARKING_STORAGE_KEY, 'null')) as (ParkingPosition & { accountId?: string }) | null;
    if (!parsed || !ownsRecord(parsed.accountId) || !Number.isFinite(Number(parsed.lat)) || !Number.isFinite(Number(parsed.lng))) return null;
    return { ...parsed, lat: Number(parsed.lat), lng: Number(parsed.lng) };
  } catch {
    return null;
  }
}
function clearCarParkingPosition(): void {
  personalRecords.remove(CAR_PARKING_STORAGE_KEY);
}
function airportRouteQuery(code?: string): string {
  const point = airportPoint(code);
  if (point) return coordsLabel(point.lat, point.lon);
  const clean = String(code || '').trim().toUpperCase();
  return clean ? `${clean} aeroporto` : 'aeroporto';
}
function eventRouteOrigin(event: ZeroLeg): string {
  const manual = storage.get('crewcheck_manual_route_origin', '');
  if (manual) return manual;
  const saved = storage.get('crewcheck_last_geo', '');
  if (saved) return saved;
  if (event.hotel) return event.hotel;
  return 'Minha localização';
}
function eventRouteOriginLabel(event: ZeroLeg): string {
  const origin = eventRouteOrigin(event);
  if (storage.get('crewcheck_manual_route_origin', '')) return origin;
  if (!coordinatePair(origin)) return origin;
  return loadNearbyAddress(origin)?.shortAddress || 'Localização atual';
}
function eventRouteDestination(event: ZeroLeg): string {
  return airportRouteQuery(event.origin || event.destination);
}
function monthlyMapDestinations(events: ZeroLeg[]) {
  const data = monthlyRouteData(events);
  const byCode = new Map<string, AirportMapPoint & { count: number }>();
  data.destinations.forEach((point) => byCode.set(point.code, point));
  events.filter((event) => !event.placeholder && (event.kind === 'stay' || event.hotel)).forEach((event) => {
    [event.origin, event.destination].forEach((code) => {
      const point = airportPoint(code);
      if (!point) return;
      const current = byCode.get(point.code) || { ...point, count: 0 };
      current.count += 1;
      byCode.set(point.code, current);
    });
  });
  return [...byCode.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}
function monthlyMapQuery(destinations: Array<AirportMapPoint & { count: number }>): string {
  if (!destinations.length) return 'Brasil aeroportos';
  return destinations.slice(0, 8).map((point) => `${point.code} ${city(point.code)}`).join(' | ');
}
function openMonthlyGoogleMap(destinations: Array<AirportMapPoint & { count: number }>) {
  const query = monthlyMapQuery(destinations);
  window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`, '_blank', 'noopener,noreferrer');
}


function buildGoogleStaticMonthlyMapUrl(destinations: Array<AirportMapPoint & { count: number }>, segments: Array<{ from: AirportMapPoint; to: AirportMapPoint }>, limit = 18): string {
  const key = mapsBrowserKey();
  if (!key || !destinations.length) return '';
  const points = destinations.slice(0, limit);
  const markers = points.map((point, index) => `markers=${encodeURIComponent(`color:${index === 0 ? 'blue' : 'red'}|label:${point.code.slice(0, 1)}|${point.lat},${point.lon}`)}`).join('&');
  const path = monthMapPaths(segments).map((value) => `&path=${encodeURIComponent(value)}`).join('');
  return `https://maps.googleapis.com/maps/api/staticmap?size=900x520&scale=2&maptype=roadmap&${markers}${path}&key=${encodeURIComponent(key)}`;
}
function buildGoogleStaticRouteMapUrl(origin: string, destination: string, route?: RoutePreviewInfo | null): string {
  const key = mapsBrowserKey();
  if (!key || !origin || !destination) return '';
  const markers = [
    `markers=${encodeURIComponent(`color:blue|label:A|${origin}`)}`,
    `markers=${encodeURIComponent(`color:red|label:B|${destination}`)}`,
  ].join('&');
  const path = route?.polyline
    ? `&path=${encodeURIComponent(`color:0x22d3eeff|weight:5|enc:${route.polyline}`)}`
    : '';
  return `https://maps.googleapis.com/maps/api/staticmap?size=900x520&scale=2&maptype=roadmap&${markers}${path}&key=${encodeURIComponent(key)}`;
}

type WeatherSnapshot = {
  ok?: boolean;
  airport?: string;
  city?: string;
  temperature?: number;
  wind?: number;
  rainChance?: number;
  condition?: string;
  updatedAt?: string;
  message?: string;
};

async function fetchAirportWeatherSnapshot(airport: string): Promise<WeatherSnapshot | null> {
  const code = String(airport || '').trim().toUpperCase();
  if (!code) return null;
  try {
    const response = await fetch(`/api/weather/airport?airport=${encodeURIComponent(code)}`, { cache: 'no-store' });
    const payload = await response.json().catch(() => null);
    if (payload && typeof payload === 'object') return payload as WeatherSnapshot;
  } catch {}
  return null;
}
function weatherTemperatureText(value?: number) {
  return Number.isFinite(Number(value)) ? `${Math.round(Number(value))}°C` : 'A confirmar';
}


type RoutePreviewInfo = {
  ok?: boolean;
  configured?: boolean;
  provider?: string;
  liveTraffic?: boolean;
  distanceText?: string;
  durationText?: string;
  durationInTrafficText?: string;
  durationSeconds?: number;
  baselineDurationSeconds?: number;
  trafficDelaySeconds?: number;
  trafficDelayText?: string;
  trafficAware?: boolean;
  incidents?: Array<{ id?: string; category?: string; title?: string; delaySeconds?: number; delayText?: string; severity?: string; roadClosure?: boolean; timeValidity?: string; startTime?: string; endTime?: string }>;
  hasRoadClosure?: boolean;
  updatedAt?: string;
  refreshAfterSeconds?: number;
  learningEligible?: boolean;
  message?: string;
  polyline?: string;
  distanceMeters?: number;
};

type NearbyPlace = {
  id?: string;
  name: string;
  category?: PlaceCategory;
  address?: string;
  rating?: number;
  mapsUrl?: string;
  openNow?: boolean;
  latitude?: number;
  longitude?: number;
  distanceMeters?: number;
  phone?: string;
  website?: string;
  openingHours?: string[];
  manual?: boolean;
};

type AmilProvider = {
  id?: string;
  name: string;
  serviceType?: string;
  serviceCodes?: string[];
  care?: string[];
  address?: string;
  city?: string;
  region?: string;
  state?: string;
  phone?: string;
  open24Hours?: boolean | null;
  planCode?: 'S450' | 'S750';
  covered?: boolean;
  sourcePrintedAt?: string;
  sourceUrl?: string;
  sourcePage?: number;
  mapsQuery?: string;
};

type PlaceCategory = 'hotel' | 'gym' | 'hospital' | 'pharmacy' | 'laundry';

const PLACE_CATEGORY_META: Record<PlaceCategory, { label: string; plural: string; query: string }> = {
  hotel: { label: 'Hotel', plural: 'Hotéis', query: 'hotel hospedagem' },
  gym: { label: 'Academia', plural: 'Academias', query: 'academia fitness' },
  hospital: { label: 'Hospital', plural: 'Hospitais', query: 'hospital pronto atendimento emergência' },
  pharmacy: { label: 'Farmácia', plural: 'Farmácias', query: 'farmácia drogaria' },
  laundry: { label: 'Lavanderia', plural: 'Lavanderias', query: 'lavanderia' },
};
const BRAZIL_STATE_CODES = ['AC','AL','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];

// One list per account. The list of older versions names nobody: it is neither shown nor erased.
bindNearbyPlacesOwner({ current: recordOwner, owns: ownsRecord });
const MANUAL_PLACES_PREFIX = 'crewcheck:manual-places:v2:';
const manualPlacesKey = () => MANUAL_PLACES_PREFIX + encodeURIComponent(recordOwner().toLowerCase());

function normalizedSearch(value: unknown) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();
}

function searchCrewHotels(query: string, airport = ''): CrewHotelCatalogEntry[] {
  const words = normalizedSearch(query).split(/\s+/).filter(Boolean);
  const airportCode = normalizedSearch(airport);
  return CREW_HOTEL_CATALOG
    .map((hotel) => {
      const haystack = normalizedSearch([hotel.name, hotel.airport, hotel.alternateAirport, hotel.city, hotel.region, hotel.country].join(' '));
      const wordScore = words.reduce((score, word) => score + (haystack.includes(word) ? 2 : -6), 0);
      const airportScore = airportCode && [normalizedSearch(hotel.airport), normalizedSearch(hotel.alternateAirport)].includes(airportCode) ? 12 : 0;
      const nameScore = words.length && normalizedSearch(hotel.name).includes(words.join(' ')) ? 8 : 0;
      return { hotel, score: wordScore + airportScore + nameScore };
    })
    .filter((item) => (!words.length && !airportCode) || item.score > 0)
    .sort((a, b) => b.score - a.score || a.hotel.name.localeCompare(b.hotel.name, 'pt-BR'))
    .slice(0, 24)
    .map((item) => item.hotel);
}

function parseManualPlaces(value: string | null): NearbyPlace[] {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.filter((place) => place && place.name && place.category) : [];
  } catch {
    return [];
  }
}
// Without a valid proof the list is only what was typed in this session; personalRecords joins it to the account's own later.
const loadManualPlaces = (): NearbyPlace[] => parseManualPlaces(personalRecords.get(manualPlacesKey(), '[]'));
const saveManualPlaces = (places: NearbyPlace[]): boolean => personalRecords.set(manualPlacesKey(), JSON.stringify(places.slice(0, 120)));

function todayRosterKey(now = new Date()) {
  return dateChip(now);
}
async function fetchRoutePreviewInfo(origin: string, destination: string, mode: 'driving' | 'transit' = 'driving'): Promise<RoutePreviewInfo | null> {
  try {
    const params = new URLSearchParams({ origin, destination, mode });
    const response = await fetch(`/api/maps/route-preview?${params.toString()}`, { cache: 'no-store' });
    const payload = await response.json().catch(() => null);
    if (payload && typeof payload === 'object') return payload as RoutePreviewInfo;
  } catch {}
  return null;
}
async function fetchNearbyPlaces(location: string, category: PlaceCategory, query = ''): Promise<NearbyPlace[]> {
  try {
    const params = new URLSearchParams({ location, category });
    if (query) params.set('query', query);
    const response = await fetch(`/api/places/search?${params.toString()}`, { cache: 'no-store' });
    const payload = await response.json().catch(() => null) as { places?: NearbyPlace[] } | null;
    return Array.isArray(payload?.places) ? payload!.places!.slice(0, 12) : [];
  } catch {
    return [];
  }
}
async function fetchAmilProviders(options: { location?: string; coordinates?: { lat: number; lon: number } | null; planCode: 'S450' | 'S750'; state?: string; city?: string; query?: string; care: string }): Promise<{ providers: AmilProvider[]; configured: boolean; message?: string; total?: number; sourcePage?: string }> {
  try {
    const params = new URLSearchParams({ planCode: options.planCode, care: options.care, limit: '60' });
    if (options.coordinates) { params.set('latitude', String(options.coordinates.lat)); params.set('longitude', String(options.coordinates.lon)); }
    if (options.state) params.set('state', options.state);
    if (options.city) params.set('city', options.city);
    if (options.query) params.set('query', options.query);
    const response = await authFetch<any>(`/api/platform/health/amil/search?${params.toString()}`, { cache: 'no-store' });
    return { providers: Array.isArray(response.providers) ? response.providers : [], configured: true, message: response.disclaimer, total: Number(response.total || response.count || 0), sourcePage: response.sourcePage };
  } catch (error) {
    return { providers: [], configured: false, message: error instanceof Error ? error.message : 'Rede Amil indisponível agora.' };
  }
}
function hotelSearchLocation(event: ZeroLeg): string {
  return event.hotel || `${city(event.destination || event.origin)} ${event.destination || event.origin}`;
}
function openNearbyPlaces(category: PlaceCategory, location = '', mode: 'layover' | 'current' = location ? 'layover' : 'current') {
  storage.set('crewcheck:places-category', category);
  storage.set('crewcheck:places-mode', mode);
  storage.set('crewcheck:places-location', mode === 'layover' ? location : '');
  window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'gyms' }));
}
function openPlacesInGoogleMaps(category: PlaceCategory, location: string) {
  const meta = PLACE_CATEGORY_META[category];
  window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${meta.query} perto de ${location}`)}`, '_blank', 'noopener,noreferrer');
}
function operationalAuditScore(bundle: BundleState) {
  const events = buildLegs(bundle.roster);
  const compliance = currentCompliance(bundle) as any;
  const finance = financeSnapshot(bundle.roster);
  return {
    events: events.filter((event) => !event.placeholder).length,
    flights: events.filter((event) => event.kind === 'flight' && !event.placeholder).length,
    stays: events.filter((event) => event.kind === 'stay' || event.hotel).length,
    alerts: actionableComplianceAlerts(compliance).length,
    perdiem: finance.perdiem.monthly,
    salary: finance.salary.gross,
    routine: currentGym(bundle).length,
  };
}
function time(value?: string | null, fallback = '—') {
  const text = String(value || '').trim();
  const match = text.match(/(\d{1,2})[:hH](\d{2})/);
  return match ? `${pad2(Number(match[1]))}:${match[2]}` : fallback;
}
function parseDate(day?: RosterDay): Date {
  const rawAny = String((day as any)?.date || (day as any)?.data || '').trim();
  const monthNames: Record<string, number> = { JAN:1, FEV:2, FEB:2, MAR:3, ABR:4, APR:4, MAI:5, MAY:5, JUN:6, JUL:7, AGO:8, AUG:8, SET:9, SEP:9, OUT:10, OCT:10, NOV:11, DEZ:12, DEC:12 };
  let m = rawAny.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  m = rawAny.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?/);
  if (m) {
    const inferredYear = Number((day as any)?.year || (m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : new Date().getFullYear()));
    return new Date(inferredYear, Number(m[2]) - 1, Number(m[1]), 12, 0, 0);
  }
  m = rawAny.toUpperCase().match(/^(\d{1,2})\s*([A-ZÇ]{3})\s*(\d{2,4})?/);
  if (m && monthNames[m[2]]) {
    const inferredYear = Number((day as any)?.year || (m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : new Date().getFullYear()));
    return new Date(inferredYear, monthNames[m[2]] - 1, Number(m[1]), 12, 0, 0);
  }
  const dayNumber = Number((day as any)?.dayNumber || (day as any)?.day || String(rawAny).slice(0,2) || 0);
  const month = Number((day as any)?.month || (day as any)?.mes || 0);
  const year = Number((day as any)?.year || (day as any)?.ano || new Date().getFullYear());
  if (dayNumber > 0 && month > 0) return new Date(year, month - 1, dayNumber, 12, 0, 0);
  return new Date(year, Math.max(0, month - 1), 1, 12, 0, 0);
}
function dateChip(date: Date) { return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}`; }
function weekday(date: Date) { return new Intl.DateTimeFormat('pt-BR', { weekday: 'short' }).format(date).replace('.', '').toUpperCase(); }
function monthLong(roster: CrewRoster) {
  try {
    const firstDate = Array.isArray(roster.days) && roster.days.length
      ? parseDate([...roster.days].sort((a, b) => parseDate(a).getTime() - parseDate(b).getTime())[0])
      : null;
    const month = firstDate && !Number.isNaN(firstDate.getTime()) ? firstDate.getMonth() + 1 : (roster.month || 7);
    const year = firstDate && !Number.isNaN(firstDate.getTime()) ? firstDate.getFullYear() : (roster.year || 2026);
    return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(new Date(year, month - 1, 1));
  } catch {
    return 'Julho 2026';
  }
}
function dayTitle(day: RosterDay) {
  const d = parseDate(day);
  return `${weekday(d)} ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
}

type PresentationLearningRule = {
  key: string;
  label: string;
  presentation: string;
  samples: number;
  confidence: number;
  lastUsedAt: string;
  updatedAt: string;
  source: 'manual' | 'aprendido';
};
const PRESENTATION_RULES_KEY = 'crewcheck_presentation_rules_v1341';
const PRESENTATION_OVERRIDES_KEY = 'crewcheck_presentation_overrides_v1341';

function parseTimeStrict(value?: string | null): string | null {
  const match = String(value || '').trim().match(/^(\d{1,2})[:hH](\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${pad2(h)}:${pad2(m)}`;
}
function readJsonRecord<T>(key: string): Record<string, T> {
  try {
    const parsed = JSON.parse(storage.get(key, '{}'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}
function writeJsonRecord<T>(key: string, value: Record<string, T>) {
  storage.set(key, JSON.stringify(value));
}
function presentationLearningKey(event: Pick<ZeroLeg, 'hotel' | 'origin' | 'destination' | 'day'>): string {
  const hotel = String(event.hotel || (event.day as any)?.hotel || '').trim();
  if (hotel) return `hotel:${hotel.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')}`;
  const base = String((event.day as any)?.base || event.origin || event.destination || '').trim().toUpperCase();
  const cityName = city(base);
  return `local:${base || cityName}`.toLowerCase();
}
function presentationLearningLabel(event: Pick<ZeroLeg, 'hotel' | 'origin' | 'destination' | 'day'>): string {
  const hotel = String(event.hotel || (event.day as any)?.hotel || '').trim();
  if (hotel) return hotel;
  const base = String((event.day as any)?.base || event.origin || event.destination || '').trim().toUpperCase();
  return `${base || 'Local'} · ${city(base)}`;
}
function presentationOverrideKey(event: ZeroLeg): string {
  const d = event.canonical ? new Date(event.canonical.startDateTime) : event.date;
  return [dateChip(d), event.flightNumber, event.origin, event.destination, event.departure].join('|');
}
function loadPresentationRules() {
  return readJsonRecord<PresentationLearningRule>(PRESENTATION_RULES_KEY);
}
function loadPresentationOverrides() {
  return readJsonRecord<{ presentation: string; updatedAt: string; label: string }>(PRESENTATION_OVERRIDES_KEY);
}
function managedPresentationForEvent(event: ZeroLeg): { presentation: string; source: string } {
  if (event.placeholder) return { presentation: event.presentation, source: 'Escala' };
  if (!event.presentation || event.presentation === '—' || event.presentation === 'Conexão/Solo') return { presentation: event.presentation, source: 'Escala' };
  const override = loadPresentationOverrides()[presentationOverrideKey(event)];
  if (override?.presentation) return { presentation: override.presentation, source: 'Manual desta programação' };
  const rule = loadPresentationRules()[presentationLearningKey(event)];
  if (rule?.presentation) return { presentation: rule.presentation, source: `Aprendido: ${rule.label}` };
  return { presentation: event.presentation, source: 'Escala publicada' };
}
function savePresentationOverride(event: ZeroLeg, presentation: string, saveAsLearning = false) {
  const clean = parseTimeStrict(presentation);
  if (!clean) throw new Error('Informe um horário válido no formato HH:MM.');
  const overrides = loadPresentationOverrides();
  overrides[presentationOverrideKey(event)] = { presentation: clean, updatedAt: new Date().toISOString(), label: rosterEventTitle(event) };
  writeJsonRecord(PRESENTATION_OVERRIDES_KEY, overrides);

  if (saveAsLearning) {
    const rules = loadPresentationRules();
    const key = presentationLearningKey(event);
    const previous = rules[key];
    const samples = (previous?.samples || 0) + 1;
    rules[key] = {
      key,
      label: presentationLearningLabel(event),
      presentation: clean,
      samples,
      confidence: Math.min(0.98, 0.55 + samples * 0.08),
      lastUsedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      source: 'manual',
    };
    writeJsonRecord(PRESENTATION_RULES_KEY, rules);
  }
  toast.success('Apresentação atualizada.', { description: `${rosterEventTitle(event)} · ${clean}${saveAsLearning ? ' · padrão aprendido' : ''}` });
  window.dispatchEvent(new Event('crewcheck:presentation-updated'));
}
function clearPresentationOverride(event: ZeroLeg) {
  const overrides = loadPresentationOverrides();
  delete overrides[presentationOverrideKey(event)];
  writeJsonRecord(PRESENTATION_OVERRIDES_KEY, overrides);
  toast.message('Apresentação restaurada.', { description: `${rosterEventTitle(event)} voltou ao horário publicado/aprendido.` });
  window.dispatchEvent(new Event('crewcheck:presentation-updated'));
}
function clearPresentationLearning(event: ZeroLeg) {
  const rules = loadPresentationRules();
  delete rules[presentationLearningKey(event)];
  writeJsonRecord(PRESENTATION_RULES_KEY, rules);
  window.dispatchEvent(new Event('crewcheck:presentation-updated'));
}
function applyPresentationManagement(event: ZeroLeg): ZeroLeg {
  if (event.canonical?.kind === 'journey-rest') return event;
  const managed = managedPresentationForEvent(event);
  if (!managed.presentation || managed.presentation === event.presentation) {
    return { ...event, presentationSource: managed.source };
  }
  const updatedRoutine = Array.isArray(event.routine)
    ? event.routine.map((item) => item.startsWith('Despertador ') ? `Despertador ${addMinutesToTime(managed.presentation, -90)}` : item)
    : event.routine;
  const updatedSubtitle = String(event.subtitle || '').replace(/Apres\. \d{2}:\d{2}/, `Apres. ${managed.presentation}`);
  return {
    ...event,
    presentation: managed.presentation,
    presentationSource: managed.source,
    subtitle: updatedSubtitle,
    routine: updatedRoutine,
  };
}
function promptPresentation(event: ZeroLeg, saveAsLearning = false) {
  const current = managedPresentationForEvent(event).presentation || event.presentation || '';
  const label = saveAsLearning ? 'Salvar como padrão deste hotel/local' : 'Alterar somente esta programação';
  const next = window.prompt(`${label}\nInforme o horário no formato HH:MM`, current === 'Conexão/Solo' ? event.departure : current);
  if (!next) return false;
  savePresentationOverride(event, next, saveAsLearning);
  return true;
}

function programDateLabel(event: ZeroLeg): string {
  const d = event.canonical ? new Date(event.canonical.startDateTime) : event.date;
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return 'Data a confirmar';
  return `${weekday(d)} ${pad2(d.getDate())}/${pad2(d.getMonth()+1)}`;
}


type ImportGuardianDecision = {
  ok: boolean;
  summaryText: string;
  toastText: string;
  hasFuture: boolean;
  periodLabel: string;
};

function monthNameBR(month?: number | null): string {
  const names = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  const index = Number(month || 0) - 1;
  return names[index] || 'Mês a confirmar';
}
function rosterPeriodFromDays(roster: CrewRoster): { month: number; year: number } {
  const days = Array.isArray(roster.days) ? roster.days : [];
  const counts = new Map<string, { month: number; year: number; score: number }>();
  for (const day of days) {
    const month = Number((day as any).month || roster.month || 0);
    const year = Number((day as any).year || roster.year || 0);
    if (!month || !year) continue;
    const key = `${month}|${year}`;
    const current = counts.get(key) || { month, year, score: 0 };
    current.score += Math.max(1, Array.isArray((day as any).legs) ? (day as any).legs.length : 1);
    counts.set(key, current);
  }
  const best = [...counts.values()].sort((a, b) => b.score - a.score)[0];
  return best || { month: Number(roster.month || new Date().getMonth() + 1), year: Number(roster.year || new Date().getFullYear()) };
}
function rosterPeriodLabel(roster: CrewRoster): string {
  const period = rosterPeriodFromDays(roster);
  return `${monthNameBR(period.month)}/${period.year}`;
}
function currentPeriodLabel(): string {
  const now = new Date();
  return `${monthNameBR(now.getMonth() + 1)}/${now.getFullYear()}`;
}
function isCurrentRosterPeriod(roster: CrewRoster): boolean {
  const period = rosterPeriodFromDays(roster);
  const now = new Date();
  return period.month === now.getMonth() + 1 && period.year === now.getFullYear();
}
function chronologicalNextRosterLeg(events: ZeroLeg[], now = new Date()): ZeroLeg | null {
  const real = events
    .filter((event) => !event.placeholder && isOperationalEvent(event))
    .sort((a, b) => eventStartDateTime(a).getTime() - eventStartDateTime(b).getTime());

  const active = real.find((event) => eventStartDateTime(event).getTime() <= now.getTime() && eventEndDateTime(event).getTime() >= now.getTime());
  if (active) return active;

  return real.find((event) => eventStartDateTime(event).getTime() > now.getTime()) || null;
}
function importGuardianSummary(roster: CrewRoster, sourceFileName: string): ImportGuardianDecision {
  const events = buildLegs(roster);
  const flights = events.filter((event) => event.kind === 'flight').length;
  const days = Array.isArray(roster.days) ? roster.days.length : 0;
  const activities = events.filter((event) => event.kind !== 'flight' && event.canonical?.kind !== 'rest').length;
  const rest = events.filter((event) => event.canonical?.kind === 'rest').length;
  const future = chronologicalNextRosterLeg(events);
  const periodLabel = rosterPeriodLabel(roster);
  const lines = [
    'CrewCheck detectou esta escala:',
    '',
    `Arquivo: ${sourceFileName}`,
    `Período: ${periodLabel}`,
    `Tripulante: ${safe(roster.crewName, 'Tripulante')}`,
    `Base: ${safe(roster.base, '—')}`,
    `Dias publicados: ${days}`,
    `Voos: ${flights}`,
    `Atividades: ${activities}`,
    `Folgas/descanso: ${rest}`,
    future ? `Próxima programação: ${rosterEventTitle(future)} · ${programDateLabel(future)} · ${safe(future.departure, '—')} → ${safe(future.arrival, '—')}` : 'Próxima programação: nenhuma programação futura detectada',
  ];

  if (!isCurrentRosterPeriod(roster)) {
    lines.push('', `Atenção: o período detectado é ${periodLabel}, mas o período atual é ${currentPeriodLabel()}.`);
  }
  if (!future) {
    lines.push('', 'Atenção: esta escala não possui evento operacional futuro após agora.');
  }
  lines.push('', 'Deseja ativar esta escala no CrewCheck?');

  return {
    ok: true,
    summaryText: lines.join('\n'),
    toastText: future ? `Escala ${periodLabel} importada.` : `Escala ${periodLabel} importada sem programação futura.`,
    hasFuture: Boolean(future),
    periodLabel,
  };
}
function confirmRosterImport(roster: CrewRoster, sourceFileName: string): ImportGuardianDecision {
  const decision = importGuardianSummary(roster, sourceFileName);
  const days = Array.isArray(roster.days) ? roster.days.length : 0;
  if (!days) {
    return {
      ...decision,
      ok: false,
      summaryText: 'O arquivo foi lido, mas nenhuma data de escala foi detectada. Verifique se é o PDF oficial da escala.',
      toastText: 'Nenhuma data de escala detectada.',
    };
  }

  const confirmed = window.confirm(decision.summaryText);
  return { ...decision, ok: confirmed };
}

function emptyRoster(): CrewRoster {
  return {
    crewName: getStoredUser()?.name || 'Tripulante',
    crewId: 'sem-escala',
    base: storage.get('crewcheck_virtual_base', 'BSB'),
    rank: 'Tripulante',
    airline: 'LATAM',
    month: new Date().getMonth() + 1,
    year: new Date().getFullYear(),
    rawText: '',
    days: [] as any,
  } as CrewRoster;
}

function placeholderLeg(): ZeroLeg {
  const now = new Date();
  return {
    id: 'placeholder-import',
    day: { date: `${pad2(now.getDate())}/${pad2(now.getMonth()+1)}/${now.getFullYear()}`, dayNumber: now.getDate(), month: now.getMonth()+1, year: now.getFullYear(), type: 'IMPORTAR', legs: [] } as any,
    kind: 'duty',
    title: 'Importe sua escala real',
    subtitle: 'Nenhum dado fictício será exibido. Envie o PDF oficial para ativar Cockpit, escala completa, diárias, salário, rotina e alertas.',
    date: now,
    origin: safe(storage.get('crewcheck_virtual_base', 'BSB'), 'BSB'),
    destination: safe(storage.get('crewcheck_virtual_base', 'BSB'), 'BSB'),
    flightNumber: 'IMPORTAR',
    presentation: '—',
    departure: '—',
    arrival: '—',
    timeRange: 'Aguardando PDF',
    placeholder: true,
  };
}

function neutralCompliance(roster: CrewRoster): ComplianceResult {
  return {
    isCompliant: true,
    score: Array.isArray(roster.days) && roster.days.length ? 100 : 0,
    alerts: [],
    warnings: [],
    summary: Array.isArray(roster.days) && roster.days.length ? 'Nenhuma irregularidade confirmada.' : 'Carregue uma escala real para análise regulatória.',
  } as any;
}

function actionableComplianceAlerts(compliance: ComplianceResult | null, includeReviewed = false): any[] {
  const source = Array.isArray((compliance as any)?.alerts) ? (compliance as any).alerts : [];
  const seen = new Set<string>();
  return source.filter((alert: any) => {
    if (!includeReviewed && alert?.reviewIdentity && (alertIsReviewed(alert.reviewIdentity) || isGroundAlertIgnored(alert.reviewIdentity))) return false;
    if (!alert || alert.dismissed || alert.falsePositive || alert.active === false || !isActionableComplianceAlert(alert)) return false;
    const title = String(alert.title || '').trim();
    const description = String(alert.description || '').trim();
    const severity = String(alert.severity || '').toLowerCase();
    if ((!title && !description) || !['error', 'warning'].includes(severity)) return false;
    const signature = `${severity}|${alert.code || title}|${alert.date || ''}|${alert.journeyId || ''}|${description}|${String(alert.legalReference || '')}`;
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
}

type ComplianceAlertDisposition = {
  reason: 'user_schedule_change';
  ignoredAt: string;
  alertTitle: string;
  alertDate: string;
};
const COMPLIANCE_ALERT_DISPOSITIONS_KEY = 'crewcheck_compliance_alert_dispositions_v1';
function complianceAlertFingerprint(alert: any): string {
  return [alert?.title, alert?.date, alert?.description, alert?.legalReference].map((value) => String(value || '').trim()).join('|');
}
function loadComplianceAlertDispositions(): Record<string, ComplianceAlertDisposition> {
  try { return JSON.parse(storage.get(COMPLIANCE_ALERT_DISPOSITIONS_KEY, '{}')) || {}; } catch { return {}; }
}
function saveComplianceAlertDispositions(value: Record<string, ComplianceAlertDisposition>) {
  storage.set(COMPLIANCE_ALERT_DISPOSITIONS_KEY, JSON.stringify(value));
}
function isGroundLimitAlert(alert: any): boolean {
  return String(alert?.title || '').trim() === 'Tempo em solo entre etapas acima do limite ACT';
}

function analyzeSafe(roster: CrewRoster): ComplianceResult {
  try {
    if (!Array.isArray(roster.days) || !roster.days.length) return neutralCompliance(roster);
    return analyzeCompliance(roster);
  } catch { return neutralCompliance(roster); }
}
function loadRoster(): BundleState {
  const candidates = [
    () => sessionStorage.getItem('crewcheck_roster'),
    () => localStorage.getItem('crewcheck_latest_roster_bundle'),
    () => localStorage.getItem('crewcheck_roster_sync_latest_v108134'),
    () => localStorage.getItem('crewcheck_last_roster'),
  ];
  for (const read of candidates) {
    try {
      const raw = read();
      if (!raw) continue;
      const payload = JSON.parse(raw);
      const roster = payload?.roster ? payload.roster as CrewRoster : payload as CrewRoster;
      if (Array.isArray(roster.days) && roster.days.length) {
        // Recalcula sempre: versões antigas podiam manter contadores de alerta obsoletos.
        const compliance = analyzeSafe(roster);
        const source = payload?.sourceFileName || payload?.source || sessionStorage.getItem('crewcheck_source_file') || 'Escala ativa';
        return { roster, compliance, source };
      }
    } catch {}
  }
  const roster = emptyRoster();
  return { roster, compliance: neutralCompliance(roster), source: 'Nenhuma escala carregada' };
}
function saveRoster(roster: CrewRoster, source: string): ComplianceResult {
  const compliance = analyzeSafe(roster);
  try {
    sessionStorage.setItem('crewcheck_roster', JSON.stringify(roster));
    sessionStorage.setItem('crewcheck_compliance', JSON.stringify(compliance));
    sessionStorage.setItem('crewcheck_source_file', source);
    localStorage.setItem('crewcheck_latest_roster_bundle', JSON.stringify({ roster, compliance, sourceFileName: source, updatedAt: new Date().toISOString(), source: 'crewcheck-v13.8.0-canonical' }));
    localStorage.setItem('crewcheck_last_roster', JSON.stringify(roster));
    window.dispatchEvent(new CustomEvent('crewcheck:roster-updated', { detail: { roster, compliance, source } }));
  } catch {}
  return compliance;
}

type PlannedRosterSnapshot = OwnedPlannedRoster;

function loadPlannedRoster(): PlannedRosterSnapshot | null { return loadOwnedPlannedRoster(); }
function savePlannedRoster(roster: CrewRoster, source: string, expectedSession = financialRateSession()): PlannedRosterSnapshot | null {
  return saveOwnedPlannedRoster(roster, source, expectedSession);
}
function clearPlannedRoster(expectedSession = financialRateSession()): boolean { return clearOwnedPlannedRoster(expectedSession); }

/** A primeira escala importada do mês é a publicada; as seguintes são a executada.
 * Cada mês guarda a sua, então importar janeiro não apaga a publicada de dezembro. */
function preservePlannedRosterBeforeImport(current: BundleState, incoming: CrewRoster, expectedSession: string | null = null): PlannedRosterSnapshot | null {
  if (!expectedSession || expectedSession !== financialRateSession()) return null;
  const published = activatePublishedRoster(incoming, expectedSession);
  if (published) return published;
  const currentHasDays = Array.isArray(current.roster.days) && current.roster.days.length > 0;
  if (!currentHasDays || !sameRosterPeriod(current.roster, incoming)) return loadPlannedRoster();
  if (rosterFingerprint(current.roster) === rosterFingerprint(incoming)) return loadPlannedRoster();
  return savePlannedRoster(current.roster, current.source, expectedSession);
}

function currentCompliance(bundle: BundleState) { return bundle.compliance || analyzeSafe(bundle.roster); }
function reviewableCompliance(compliance: ComplianceResult, roster: CrewRoster) {
  return { ...compliance, alerts: (compliance.alerts || []).map(alert => ({ ...alert, reviewIdentity: complianceAlertIdentity(alert, roster) })) };
}
function currentGym(bundle: BundleState) { try { return getGymRecommendations(bundle.roster); } catch { return []; } }

function buildLegs(roster: CrewRoster): ZeroLeg[] {
  // Capture salary clock evidence before canonical midnight/arrival fallbacks.
  // This financial-only annotation never changes regulatory normalization.
  const clock = (value: unknown) => /^(?:[01]?\d|2[0-3]):[0-5]\d(?:\(\+\d+\))?$/.test(String(value || ''));
  const clockSourceRoster = { ...roster, days: roster.days.map(day => ({ ...day,
    legs: (day.legs || []).map(leg => ({ ...leg,
      salaryClockKnown: clock(leg.departureTime) && clock(leg.arrivalTime),
    })),
  })) };
  const normalized = normalizeRosterDays(clockSourceRoster);
  const canonicalEvents = buildCanonicalRosterEvents(normalized);

  const legs = canonicalEvents.map((event): ZeroLeg => {
    const day = event.publishedDay;
    const leg = event.leg;
    const d = event.startDateTime ? new Date(event.startDateTime) : parseDate(day);

    if (event.kind === 'flight' && leg) {
      const anyLeg = leg as any;
      const airlineCode = normalizedAirlineCode(anyLeg.airlineCode, anyLeg.carrierCode, anyLeg.marketingCarrier, anyLeg.operatingCarrier, event.flightNumber);
      const airlineName = airlineNameFor(airlineCode, anyLeg.airlineName || anyLeg.carrierName || anyLeg.operatorName);
      const suffix = event.isNextDay ? ' +1' : '';
      const workType = safe(anyLeg.workType || (leg as any).workType, 'OP').toUpperCase();
      const workMode: 'operating' | 'extra' = /(^|\s)(PS|PAX|DH|EXTRA|PASSAGEIRO)(\s|$)/.test(workType) ? 'extra' : 'operating';
      const title = event.flightNumber;
      const subtitle = event.showPresentation
        ? `Apres. ${event.presentation} · ${event.departure} → ${event.arrival}${suffix} · ${city(event.origin)} → ${city(event.destination)}`
        : `Conexão/Solo ${event.groundBeforeMinutes ?? '—'} min · ${event.departure} → ${event.arrival}${suffix} · ${city(event.origin)} → ${city(event.destination)}`;

      return {
        id: event.id,
        day,
        leg,
        kind: 'flight',
        salaryClockKnown: anyLeg.salaryClockKnown === true,
        date: d,
        title,
        subtitle,
        origin: event.origin,
        destination: event.destination,
        flightNumber: event.flightNumber,
        presentation: event.showPresentation ? event.presentation : 'Conexão/Solo',
        departure: event.departure,
        arrival: event.arrival,
        aircraft: safe(anyLeg.aircraft || anyLeg.aircraftType || anyLeg.equipment, 'A confirmar'),
        registration: safe(anyLeg.registration || anyLeg.tailNumber || anyLeg.matricula, 'A confirmar'),
        gate: safe(anyLeg.gate || (day as any).gate, 'A confirmar'),
        terminal: safe(anyLeg.terminal || (day as any).terminal, 'A confirmar'),
        status: safe(anyLeg.status || (day as any).status, 'Programado'),
        airlineCode,
        airlineName,
        workMode,
        groundBeforeMinutes: event.groundBeforeMinutes,
        hotel: safe((day as any).hotel || anyLeg.hotel, ''),
        crew: Array.isArray(anyLeg.crew) ? anyLeg.crew.map((c:any) => safe(c.name || c.employeeName || c.role || c, '')).filter(Boolean) : [],
        routine: [
          event.showPresentation ? `Despertador ${addMinutesToTime(event.presentation, -90)}` : '',
          anyLeg.hotel || (day as any).hotel ? `Hotel ${safe(anyLeg.hotel || (day as any).hotel)}` : '',
          `Descanso após chegada ${event.arrival}`,
        ].filter(Boolean),
        timeRange: `${event.departure} → ${event.arrival}${suffix}`,
        canonical: event,
      };
    }

    if (event.kind === 'journey-rest') {
      const restMinutes = event.restMinutes;
      const restLabel = restMinutes == null
        ? 'Intervalo entre jornadas · duração a confirmar'
        : `Repouso entre jornadas · ${Math.floor(restMinutes / 60)}h${restMinutes % 60 ? ` ${restMinutes % 60}min` : ''}`;
      const location = safe(event.origin, 'Local não comprovado');
      return {
        id: event.id,
        day,
        kind: 'journey-rest',
        date: d,
        title: 'Repouso entre jornadas',
        subtitle: restLabel,
        origin: location,
        destination: location,
        flightNumber: '',
        presentation: '',
        departure: '',
        arrival: '',
        hotel: '',
        timeRange: restMinutes == null ? 'Duração a confirmar' : `${restMinutes} min`,
        canonical: event,
      };
    }

    const base = safe((day as any).base || (day as any).airport || (day as any).hotel || event.origin, roster.base || '—');
    const kind = event.kind === 'stay' ? 'stay' : 'duty';
    return {
      id: event.id,
      day,
      kind,
      date: d,
      title: kind === 'stay' ? `Estadia diurna · ${base}` : safe((day as any).pairingCode || (day as any).type || event.flightNumber, 'Programação'),
      subtitle: kind === 'stay' ? `Hotel/pernoite em ${safe((day as any).hotel || city(base), city(base))}` : safe((day as any).description || (day as any).rawText, 'Programação operacional'),
      origin: base,
      destination: base,
      flightNumber: event.flightNumber,
      presentation: event.presentation,
      departure: event.departure,
      arrival: event.arrival,
      hotel: safe((day as any).hotel, ''),
      timeRange: `${event.departure} → ${event.arrival}`,
      canonical: event,
    };
  });

  const projected = legs.map(applyPresentationManagement)
    .sort((a, b) => (a.canonical ? new Date(a.canonical.startDateTime).getTime() : a.date.getTime()) - (b.canonical ? new Date(b.canonical.startDateTime).getTime() : b.date.getTime()));
  return dedupeProjectedLegs(projected);
}

function projectedFlightQuality(event: ZeroLeg): number {
  const hours = durationHours(event);
  const plausibleDuration = hours > 0 && hours <= 16 ? 120 - hours : 0;
  const hasTimes = /^\d{2}:\d{2}$/.test(event.departure) && /^\d{2}:\d{2}$/.test(event.arrival) ? 10 : 0;
  const hasRoute = event.origin && event.destination && event.origin !== event.destination ? 10 : 0;
  return plausibleDuration + hasTimes + hasRoute;
}

function dedupeProjectedLegs(events: ZeroLeg[], pendingRotations?: Set<ZeroLeg>): ZeroLeg[] {
  // Compare intervals only inside this projection. A revised clock must never
  // become a persistent identity or move a flight's published competence.
  type Candidate = { index: number; day: string; start: number; end: number; quality: number; timed: boolean };
  const routes = new Map<string, Candidate[]>();
  const arrivals = new Map<string, Candidate[]>();
  const clock = (value?: string | null) => /^(?:[01]?\d|2[0-3]):[0-5]\d(?:\(\+\d+\))?$/.test(String(value || ''));
  events.forEach((event, index) => {
    if (event.kind !== 'flight') return;
    const key = [
      String(event.flightNumber || '').replace(/\s+/g, '').toUpperCase(),
      String(event.origin || '').toUpperCase(),
      String(event.destination || '').toUpperCase(),
    ].join('|');
    const group = routes.get(key) || [];
    const start = Date.parse(event.canonical?.startDateTime || '');
    const end = Date.parse(event.canonical?.endDateTime || '');
    // A canonical midnight placeholder is not evidence of another departure.
    const timed = end > start && clock(event.leg?.departureTime) && clock(event.leg?.arrivalTime);
    const candidate = { index, day: event.canonical?.date || dateChip(event.date), start, end, timed, quality: projectedFlightQuality(event) };
    group.push(candidate);
    if (timed && event.destination && event.origin && event.origin !== event.destination) {
      const incoming = arrivals.get(event.destination) || [];
      incoming.push(candidate);
      arrivals.set(event.destination, incoming);
    }
    routes.set(key, group);
  });
  // Only the payroll projection narrows the estimate. Keep the original
  // schedule (including both published days) available to other consumers.
  const connections = pendingRotations ? [...arrivals.values()].flat()
    .filter(leg => events[leg.index].salaryClockKnown !== false)
    .sort((a, b) => a.start - b.start) : [];
  const departureDay = (candidate: Candidate) => {
    const event = events[candidate.index];
    return rosterInstantIso(new Date(candidate.start), (event as any).operationalTimeZone ?? ROSTER_DISPLAY_TIME_ZONE);
  };
  const connectedReturn = (first: Candidate, last: Candidate) => {
    // Reach the next origin from the previous destination in time order.
    // An unrelated inbound leg alone cannot establish a second rotation.
    const reached = new Map([[events[first.index].destination, first.end]]);
    for (const leg of connections) {
      if (leg.start >= last.start) break;
      const { origin, destination } = events[leg.index];
      if (leg.end > last.start || leg.start < (reached.get(origin) ?? Infinity)) continue;
      if (destination === events[last.index].origin) return true;
      reached.set(destination, Math.min(leg.end, reached.get(destination) ?? Infinity));
    }
    return false;
  };
  const selected = new Set<number>();
  for (const group of routes.values()) {
    // Prefer the existing quality ranking for overlapping versions. Disjoint
    // returns on the same route survive, even on the same published day.
    const timedRows = group.filter(item => item.timed);
    const coveredDays = new Set(timedRows.map(item => item.day));
    const retained: Candidate[] = [];
    group.sort((a, b) => Number(b.timed) - Number(a.timed) || b.quality - a.quality || (a.timed ? a.start - b.start : 0));
    for (const item of group) {
      if (item.timed) {
        const returns = arrivals.get(events[item.index].origin);
        const duplicate = retained.some(other => {
          if (item.start < other.end && other.start < item.end) return true;
          const [first, last] = item.start < other.start ? [item, other] : [other, item];
          if (!pendingRotations) {
            return item.day === other.day && !returns?.some(leg => leg.start >= first.end && leg.end <= last.start);
          }
          // APZ before midnight can put two different publication dates on
          // the same operational departure day. Never compare UTC slices.
          if (item.day !== other.day && departureDay(item) !== departureDay(other)) return false;
          if (connectedReturn(first, last)) return false;
          pendingRotations.add(events[other.index]);
          return true;
        });
        if (duplicate) continue;
        retained.push(item);
      } else {
        // Preserve at most one incomplete row if this day has no timed source.
        if (coveredDays.has(item.day)) continue;
        const leg = events[item.index].leg;
        if (timedRows.some(flight => (clock(leg?.departureTime) && flight.start === item.start) ||
          (clock(leg?.arrivalTime) && flight.end === item.end))) continue;
        coveredDays.add(item.day);
      }
      selected.add(item.index);
    }
  }
  return events.filter((event, index) => event.kind !== 'flight' || selected.has(index));
}

function eventStartDateTime(event: ZeroLeg): Date {
  return event.canonical ? new Date(event.canonical.startDateTime) : new Date(event.date);
}
function eventEndDateTime(event: ZeroLeg): Date {
  return event.canonical ? new Date(event.canonical.endDateTime) : eventStartDateTime(event);
}
function isOperationalEvent(event: ZeroLeg) {
  if (event.placeholder) return false;
  if (event.canonical && !isOperationalCanonicalEvent(event.canonical)) return false;
  if (event.kind !== 'flight' && isAbsenceDay(event.day)) return false;
  const code = `${event.flightNumber} ${(event.day as any)?.type || ''} ${(event.day as any)?.pairingCode || ''}`.toUpperCase();
  if (/(^|\s)(DO|DOF|DOP|OFF|FOLGA|FÉRIAS|FERIAS|EAD)(\s|$)/.test(code)) return false;
  if (code.includes('SOBREAVISO') && !/(VOO|RESERVA|ACION|CHAMAD|LA\d+)/.test(code)) return false;
  return ['flight', 'duty', 'stay'].includes(event.kind);
}
function eventIsNow(event: ZeroLeg, now = new Date()) {
  const start = eventStartDateTime(event).getTime();
  const end = eventEndDateTime(event).getTime();
  return now.getTime() >= start && now.getTime() <= end;
}
function noFutureLeg(events: ZeroLeg[]): ZeroLeg {
  const base = events.find((e) => !e.placeholder) || placeholderLeg();
  const today = new Date();
  return {
    ...base,
    id: 'no-future-canonical-event',
    placeholder: true,
    kind: 'duty',
    date: today,
    title: 'Nenhuma programação futura',
    subtitle: 'A escala carregada não possui evento operacional futuro após agora. Se houver divergência, confira o período importado ou reimporte o PDF oficial.',
    origin: safe((base as any).origin, '—'),
    destination: safe((base as any).destination, '—'),
    flightNumber: '—',
    presentation: '—',
    departure: '—',
    arrival: '—',
    timeRange: '—',
    canonical: undefined,
  };
}
function nextFlight(events: ZeroLeg[]) {
  const canonicalEvents = events
    .filter((event) => !event.placeholder && isOperationalEvent(event))
    .map((event) => event.canonical)
    .filter(Boolean) as CanonicalRosterEvent[];

  const selected = selectNextRosterEvent(canonicalEvents);
  if (selected) {
    const found = events.find((event) => event.canonical?.id === selected.id);
    if (found) return found;
  }

  const chronological = chronologicalNextRosterLeg(events);
  if (chronological) return chronological;

  return noFutureLeg(events);
}
function nextRealFlight(events: ZeroLeg[]) {
  const canonicalFlights = events
    .filter((event) => event.kind === 'flight' && !event.placeholder)
    .map((event) => event.canonical)
    .filter(Boolean) as CanonicalRosterEvent[];

  const selected = selectNextRosterEvent(canonicalFlights);
  if (selected) {
    const found = events.find((event) => event.canonical?.id === selected.id);
    if (found) return found;
  }

  return nextFlight(events);
}
function currentDayAnchor(events: ZeroLeg[]) {
  return nextFlight(events);
}


type AirportMapPoint = { code: string; lat: number; lon: number; label?: string };
const AIRPORT_MAP_POINTS: Record<string, AirportMapPoint> = {
  BSB:{code:'BSB',lat:-15.8711,lon:-47.9186}, GRU:{code:'GRU',lat:-23.4356,lon:-46.4731}, CGH:{code:'CGH',lat:-23.6261,lon:-46.6564}, VCP:{code:'VCP',lat:-23.0074,lon:-47.1345},
  SDU:{code:'SDU',lat:-22.9105,lon:-43.1631}, GIG:{code:'GIG',lat:-22.8099,lon:-43.2506}, CNF:{code:'CNF',lat:-19.6244,lon:-43.9719}, CWB:{code:'CWB',lat:-25.5317,lon:-49.1761},
  POA:{code:'POA',lat:-29.9944,lon:-51.1714}, FLN:{code:'FLN',lat:-27.6705,lon:-48.5525}, SSA:{code:'SSA',lat:-12.9086,lon:-38.3225}, REC:{code:'REC',lat:-8.1265,lon:-34.9236},
  FOR:{code:'FOR',lat:-3.7763,lon:-38.5326}, BEL:{code:'BEL',lat:-1.3793,lon:-48.4763}, MAO:{code:'MAO',lat:-3.0386,lon:-60.0497}, MAB:{code:'MAB',lat:-5.3686,lon:-49.1380},
  SLZ:{code:'SLZ',lat:-2.5854,lon:-44.2341}, NAT:{code:'NAT',lat:-5.7681,lon:-35.3761}, MCZ:{code:'MCZ',lat:-9.5108,lon:-35.7917}, AJU:{code:'AJU',lat:-10.9840,lon:-37.0703},
  PMW:{code:'PMW',lat:-10.2915,lon:-48.3569}, THE:{code:'THE',lat:-5.0599,lon:-42.8235}, VIX:{code:'VIX',lat:-20.2581,lon:-40.2864}, GYN:{code:'GYN',lat:-16.6320,lon:-49.2207},
  CGB:{code:'CGB',lat:-15.6529,lon:-56.1167}, CGR:{code:'CGR',lat:-20.4687,lon:-54.6725}, BVB:{code:'BVB',lat:2.8463,lon:-60.6901}, MCP:{code:'MCP',lat:0.0507,lon:-51.0722},
  RBR:{code:'RBR',lat:-9.8689,lon:-67.8981}, PVH:{code:'PVH',lat:-8.7093,lon:-63.9023}, IOS:{code:'IOS',lat:-14.8159,lon:-39.0332}, JPA:{code:'JPA',lat:-7.1458,lon:-34.9486}, RAO:{code:'RAO',lat:-21.1364,lon:-47.7767}, CXJ:{code:'CXJ',lat:-29.1971,lon:-51.1875},
  IGU:{code:'IGU',lat:-25.6003,lon:-54.4852}, NVT:{code:'NVT',lat:-26.8799,lon:-48.6514}, JOI:{code:'JOI',lat:-26.2245,lon:-48.7974}, LDB:{code:'LDB',lat:-23.3336,lon:-51.1301},
  MGF:{code:'MGF',lat:-23.4794,lon:-52.0122}, UDI:{code:'UDI',lat:-18.8836,lon:-48.2253}, SJP:{code:'SJP',lat:-20.8166,lon:-49.4065}, PNZ:{code:'PNZ',lat:-9.3624,lon:-40.5691},
  STM:{code:'STM',lat:-2.4247,lon:-54.7858}, IMP:{code:'IMP',lat:-5.5313,lon:-47.4600}, BPS:{code:'BPS',lat:-16.4386,lon:-39.0809}, AQA:{code:'AQA',lat:-21.8120,lon:-48.1320}, BAU:{code:'BAU',lat:-22.3450,lon:-49.0538},
};
function airportPoint(code?: string | null): AirportMapPoint | null {
  const key = String(code || '').trim().toUpperCase();
  return AIRPORT_MAP_POINTS[key] || null;
}
function projectSouthAmerica(point: AirportMapPoint): { x: number; y: number } {
  const minLon = -82, maxLon = -30, minLat = -35, maxLat = 14;
  const x = ((point.lon - minLon) / (maxLon - minLon)) * 100;
  const y = ((maxLat - point.lat) / (maxLat - minLat)) * 100;
  return { x: Math.max(3, Math.min(97, x)), y: Math.max(3, Math.min(97, y)) };
}
function routeDistanceKm(a: AirportMapPoint, b: AirportMapPoint): number {
  const rad = (value: number) => value * Math.PI / 180;
  const r = 6371;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const s1 = Math.sin(dLat / 2) ** 2;
  const s2 = Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(s1 + s2));
}
function monthlyRouteData(events: ZeroLeg[]) {
  const segments = events
    .filter((event) => event.kind === 'flight' && !event.placeholder)
    .map((event) => ({ event, from: airportPoint(event.origin), to: airportPoint(event.destination) }))
    .filter((item): item is { event: ZeroLeg; from: AirportMapPoint; to: AirportMapPoint } => Boolean(item.from && item.to));
  const destinations = new Map<string, AirportMapPoint & { count: number }>();
  segments.forEach(({ from, to }) => {
    [from, to].forEach((point) => {
      const current = destinations.get(point.code) || { ...point, count: 0 };
      current.count += 1;
      destinations.set(point.code, current);
    });
  });
  const totalKm = Math.round(segments.reduce((sum, segment) => sum + routeDistanceKm(segment.from, segment.to), 0));
  return { segments, destinations: [...destinations.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)), totalKm };
}
function openMapRoute(event: ZeroLeg) {
  const origin = eventRouteOrigin(event);
  const destination = eventRouteDestination(event);
  window.open(buildGoogleMapsDirectionsUrl(origin, destination, 'driving'), '_blank', 'noopener,noreferrer');
}
function openRoadNetwork(event: ZeroLeg) {
  const point = airportPoint(event.origin) || airportPoint(event.destination) || AIRPORT_MAP_POINTS.BSB;
  const query = `[out:json][timeout:25];(way["highway"](around:4500,${point.lat},${point.lon});node["amenity"~"parking|fuel|taxi"](around:4500,${point.lat},${point.lon}););out geom;`;
  window.open(`https://overpass-turbo.eu/?Q=${encodeURIComponent(query)}&R`, '_blank', 'noopener,noreferrer');
}
function RouteVisual({ event, compact = false }: { event: ZeroLeg; compact?: boolean }) {
  const destination = `${safe(event.origin, 'Aeroporto')} · ${city(event.origin)}`;
  const origin = event.hotel ? `Hotel · ${event.hotel}` : 'Localização atual / hotel';
  return <div className={`cz-route-visual ${compact ? 'compact' : ''}`}>
    <svg viewBox="0 0 360 170" role="img" aria-label="Representação visual do trajeto hotel aeroporto">
      <defs>
        <linearGradient id="czRouteGradient" x1="0" x2="1" y1="0" y2="0"><stop offset="0%" stopColor="#a855f7"/><stop offset="52%" stopColor="#6366f1"/><stop offset="100%" stopColor="#22d3ee"/></linearGradient>
        <filter id="czRouteGlow"><feGaussianBlur stdDeviation="5" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      </defs>
      <path d="M62 112 C126 155, 234 155, 298 112" fill="none" stroke="url(#czRouteGradient)" strokeWidth="12" strokeLinecap="round" opacity=".95" filter="url(#czRouteGlow)"/>
      <circle cx="72" cy="78" r="30" fill="#a855f7" filter="url(#czRouteGlow)"/>
      <circle cx="288" cy="78" r="30" fill="#22d3ee" filter="url(#czRouteGlow)"/>
      <text x="72" y="130" textAnchor="middle">Origem</text>
      <text x="288" y="130" textAnchor="middle">Aeroporto</text>
    </svg>
    {!compact && <div className="cz-route-visual-copy"><strong>{origin}</strong><span>→</span><strong>{destination}</strong><small>Mapa apenas visual para rota. Tempo de trânsito fica separado quando o serviço estiver configurado.</small></div>}
  </div>;
}


function GoogleMapsRoutePreview({ event, mode = 'driving', margin = 25, onRoute, onOriginLabel }: { event: ZeroLeg; mode?: string; margin?: number; onRoute?: (route: RoutePreviewInfo | null) => void; onOriginLabel?: (label: string) => void }) {
  const [origin, setOrigin] = useState(() => eventRouteOrigin(event));
  const [originLabel, setOriginLabel] = useState(() => eventRouteOriginLabel(event));
  const [route, setRoute] = useState<RoutePreviewInfo | null>(null);
  const [monitor, setMonitor] = useState<{ message?: string; telegramLinked?: boolean; learning?: { samples?: number; expectedMinutes?: number | null } } | null>(null);
  const lastAlertedIncidentFingerprintRef = useRef<string | null>(null);
  const destination = eventRouteDestination(event);
  const mapsMode = mode.includes('transit') ? 'transit' : 'driving';
  const routeModeLabel = mode === 'automatic' ? 'mais rápido' : mode.includes('transit') ? 'transporte público' : mode.includes('uber') ? 'Uber/99' : mode.includes('flight') ? 'carro + voo' : 'carro';
  const embedUrl = buildGoogleMapsEmbedDirectionsUrl(origin, destination, mapsMode);
  useEffect(() => {
    let alive = true;
    const refresh = () => fetchRoutePreviewInfo(origin, destination, mapsMode).then((info) => {
      if (!alive) return;
      setRoute(info);
      onRoute?.(info);
    });
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [origin, destination, mapsMode]);
  useEffect(() => {
    if (mapsMode !== 'driving') { setMonitor(null); return; }
    const presentationAt = eventClockDate(event, event.presentation);
    if (!Number.isFinite(presentationAt.getTime()) || presentationAt.getTime() <= Date.now() || presentationAt.getTime() > Date.now() + 7 * 86_400_000) return;
    let alive = true;
    authFetch<any>('/api/commute/monitor', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ origin, destination, mode: mapsMode, presentationAt: presentationAt.toISOString(), marginMinutes: margin }),
    }).then((payload) => { if (alive) setMonitor(payload); }).catch(() => { if (alive) setMonitor(null); });
    return () => { alive = false; };
  }, [event.id, event.presentation, origin, destination, mapsMode, margin]);
  useEffect(() => {
    // Pending/failed responses do not establish a new traffic incident.
    if (!route?.ok) return;
    const incidents = route?.incidents || [];
    // Arrival delay is refreshed independently; a few seconds or a different
    // provider ordering do not turn the same incident into a new alert.
    const fingerprint = incidents.map((item) => JSON.stringify([item.id || item.title, item.category, item.severity, Boolean(item.roadClosure)])).sort().join('|');
    if (!fingerprint) return;
    // Persisted across mounts/reloads (not just component-scoped) so a remount of the
    // same still-active incident does not re-alert; only a genuine fingerprint change does.
    // The in-memory ref is kept as a fallback for when localStorage is unavailable/quota-full,
    // so a broken storage never causes either total silence or a repeat alert every refresh.
    const signatureKey = `crewcheck_route_incident_signature_${event.id}`;
    const previous = lastAlertedIncidentFingerprintRef.current ?? storage.get(signatureKey, '');
    if (previous === fingerprint) return;
    lastAlertedIncidentFingerprintRef.current = fingerprint;
    storage.set(signatureKey, fingerprint);
    const critical = incidents.find((item) => item.roadClosure || item.severity === 'critical');
    if (!previous && !critical) return;
    const title = critical ? 'Bloqueio ou ocorrência crítica na rota' : 'Nova ocorrência na rota';
    const body = (critical || incidents[0])?.title || 'Revise o trajeto antes de sair.';
    notifyCrewCheck(title, body);
    toast.warning(title, { description: body });
  }, [route?.updatedAt, event.id]);
  useEffect(() => {
    const pair = coordinatePair(origin);
    if (!pair) {
      setOriginLabel(origin);
      onOriginLabel?.(origin);
      return;
    }
    const cached = loadNearbyAddress(origin);
    if (cached) {
      setOriginLabel(cached.shortAddress);
      onOriginLabel?.(cached.shortAddress);
      return;
    }
    let alive = true;
    reverseGeocodePosition(pair.lat, pair.lng).then((address) => {
      if (!alive) return;
      const label = address?.shortAddress || 'Localização atual';
      setOriginLabel(label);
      onOriginLabel?.(label);
    });
    return () => { alive = false; };
  }, [origin]);
  async function refreshLocation() {
    try {
      const position = await getCurrentGeoPosition();
      const next = coordsLabel(position.lat, position.lng);
      setOrigin(next);
      setOriginLabel('Localizando endereço próximo…');
      onOriginLabel?.('Localizando endereço próximo…');
      const address = await reverseGeocodePosition(position.lat, position.lng);
      const label = address?.shortAddress || 'Localização atual';
      setOriginLabel(label);
      onOriginLabel?.(label);
      toast.success(address ? 'Localização atualizada com o endereço próximo.' : 'Localização atualizada para a prévia da rota.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui atualizar sua localização.');
    }
  }
  const mapsUrl = buildGoogleMapsDirectionsUrl(origin, destination, mapsMode);
  const staticRouteUrl = buildGoogleStaticRouteMapUrl(origin, destination, route);
  const trafficText = route?.trafficAware ? safe(route.durationInTrafficText || route.durationText, 'Tempo atualizado') : 'Ao abrir no Google Maps';
  const updatedLabel = route?.updatedAt ? new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(route.updatedAt)) : 'aguardando';
  const distanceKm = Number(route?.distanceMeters || 0) / 1000;
  const uberReference = distanceKm > 0 ? `R$ ${Math.max(8, distanceKm * 2.1 + 6).toFixed(0)} a R$ ${Math.max(12, distanceKm * 3.1 + 9).toFixed(0)}` : '';
  function openUber() {
    const params = new URLSearchParams({ action: 'setPickup', pickup: 'my_location' });
    params.set('dropoff[formatted_address]', destination);
    window.open(`https://m.uber.com/ul/?${params.toString()}`, '_blank', 'noopener,noreferrer');
  }
  return <article className="cz-google-route-card">
    <header><div><b>Rota ao vivo</b><span>{routeModeLabel} · atualização automática a cada minuto · {route?.provider || 'melhor fonte disponível'}</span></div><button onClick={refreshLocation}><Radar/> Atualizar localização</button></header>
    <div className="cz-route-kpis">
      <div><small>Origem</small><strong>{originLabel}</strong></div>
      <div><small>Destino</small><strong>{safe(event.origin || event.destination, 'Aeroporto')}</strong></div>
      <div><small>Distância</small><strong>{route?.distanceText || 'Abrir Maps'}</strong></div>
      <div><small>Tempo com trânsito</small><strong>{trafficText}</strong></div>
      <div><small>Atraso do trânsito</small><strong>{route?.trafficDelayText || 'Calculando'}</strong></div>
      <div><small>Última leitura</small><strong>{updatedLabel}</strong></div>
      {mode.includes('uber') && <div><small>Uber/99 estimado</small><strong>{uberReference || 'Calcular rota'}</strong></div>}
    </div>
    {!!route?.incidents?.length && <section className={`cc-route-incidents ${route.hasRoadClosure ? 'critical' : ''}`}><AlertTriangle/><div><strong>{route.hasRoadClosure ? 'Bloqueio detectado no trajeto' : `${route.incidents.length} ocorrência(s) no trajeto`}</strong>{route.incidents.slice(0, 3).map((incident) => <span key={incident.id || incident.title}>{incident.title}{incident.delayText ? ` · ${incident.delayText}` : ''}</span>)}</div></section>}
    {monitor && <section className="cc-route-monitor"><Bell/><div><strong>{monitor.telegramLinked ? 'Monitoramento em segundo plano ativo' : 'Monitoramento do servidor ativo'}</strong><span>{monitor.message}</span>{Number(monitor.learning?.samples || 0) >= 3 && <small>Tendência aprendida: cerca de {monitor.learning?.expectedMinutes} min neste dia e horário.</small>}</div></section>}
    <div className="cz-google-map-preview">
      {route?.ok && embedUrl ? <iframe title="Prévia da rota pelo Google Maps" loading="lazy" src={embedUrl} referrerPolicy="strict-origin-when-cross-origin"/> : route?.ok && staticRouteUrl ? <img className="cz-static-map-img" src={staticRouteUrl} alt="Mapa estático da rota" loading="lazy"/> : <div className="cz-map-fallback"><MapIcon/><strong>Mapa estático aguardando configuração.</strong><span>Abra a rota no Google Maps para visualizar caminho e trânsito pelo Maps.</span></div>}
    </div>
    {route?.message && <p className="cz-mini-status">{route.message} O horário de saída se ajusta sozinho enquanto esta tela estiver aberta; com Telegram vinculado, o servidor continua monitorando.</p>}
    <footer><button onClick={() => window.open(mapsUrl, '_blank', 'noopener,noreferrer')}><MapIcon/> Abrir no Google Maps</button>{mode.includes('uber') && <button onClick={openUber}><Car/> Chamar Uber</button>}<button onClick={() => { const manual = window.prompt('Endereço de origem para a rota') || ''; if (manual.trim()) { storage.set('crewcheck_manual_route_origin', manual.trim()); setOrigin(manual.trim()); setOriginLabel(manual.trim()); onOriginLabel?.(manual.trim()); toast.success(personalRecords.onDevice() ? 'Origem manual aplicada.' : 'Origem manual aplicada só enquanto o app estiver aberto, até confirmarmos sua conta.'); } }}><HomeIcon/> Usar endereço manual</button></footer>
  </article>;
}

function isAdmin() {
  const u = getStoredUser();
  const role = String((u as any)?.role || storage.get('crewcheck_role')).toLowerCase();
  const email = String(u?.email || '').toLowerCase();
  return role.includes('admin') || ADMIN_EMAILS.includes(email);
}


async function openTelegramBinding() {
  const identity = telegramConciergeIdentity();
  try {
    const response = await fetch('/api/telegram/link/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(identity),
    });
    const payload = await response.json().catch(() => null);
    if (!payload || payload.ok === false) {
      const command = payload?.command ? ` Comando: ${payload.command}` : '';
      toast.message((payload?.message || 'Vínculo Telegram aguardando configuração.') + command);
      return;
    }
    if (payload.code) storage.set('crewcheck_telegram_link_code', String(payload.code));
    if (payload.link) {
      window.open(String(payload.link), '_blank', 'noopener,noreferrer');
      toast.success('Telegram aberto. Toque em Start no bot para concluir o vínculo.');
      return;
    }
    toast.message(payload.message || 'Use o comando gerado no bot do CrewCheck.');
  } catch {
    toast.error('Não consegui iniciar o vínculo Telegram agora.');
  }
}

function telegramConciergeIdentity() {
  const user = getStoredUser();
  let conciergeKey = storage.get('crewcheck_telegram_access_key', '');
  if (!conciergeKey) {
    conciergeKey = `${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`}-${globalThis.crypto?.randomUUID?.() || Math.random()}`;
    storage.set('crewcheck_telegram_access_key', conciergeKey);
  }
  return {
    email: String(user?.email || '').trim(),
    name: String(user?.name || user?.email || 'Tripulante CrewCheck').trim(),
    conciergeKey,
  };
}
let conciergeRosterSyncSerial = 0;
async function syncRosterWithTelegramConcierge(roster: CrewRoster, source = 'CrewCheck app', isCurrent: () => boolean = () => true) {
  if (!Array.isArray(roster?.days) || !roster.days.length) throw new Error('Importe uma escala antes de sincronizar.');
  const session = captureAuthSession(), serial = ++conciergeRosterSyncSerial;
  const revision = JSON.stringify(roster), stored = sessionStorage.getItem('crewcheck_roster');
  let publicationCurrent = true;
  const invalidate = () => { publicationCurrent = false; };
  window.addEventListener('crewcheck:roster-updated', invalidate);
  const current = () => publicationCurrent && session.isCurrent() && serial === conciergeRosterSyncSerial
    && isCurrent() && revision === JSON.stringify(roster) && stored === sessionStorage.getItem('crewcheck_roster');
  try {
    const response = await fetch('/api/telegram/roster-sync', {
      method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', cache: 'no-store',
      body: JSON.stringify({ ...telegramConciergeIdentity(), roster, source }),
    });
    const payload = await response.json().catch(() => null);
    if (!current()) return null;
    if (!response.ok || payload?.ok !== true || payload.persistence !== 'confirmed') throw Error('CONCIERGE_ROSTER_SYNC_UNCONFIRMED');
    return payload;
  } catch {
    if (!current()) return null;
    throw new Error('Sincronização do Concierge não confirmada. A escala continua no app.');
  } finally {
    window.removeEventListener('crewcheck:roster-updated', invalidate);
  }
}
async function fetchTelegramConciergeRoster() {
  const identity = telegramConciergeIdentity();
  const params = new URLSearchParams(identity);
  const response = await fetch(`/api/telegram/roster?${params.toString()}`, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.message || 'Não consegui consultar a escala do Telegram.');
  return payload;
}
async function askTelegramConcierge(text: string) {
  const response = await fetch('/api/telegram/concierge/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ ...telegramConciergeIdentity(), text }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) throw new Error(payload?.message || 'O Concierge não respondeu agora.');
  return payload;
}

function Brand({ back, onMenu, pulse = false, backLabel, global = false }: { back?: boolean; onMenu?: () => void; pulse?: boolean; backLabel?: string; global?: boolean }) {
  if (!global && !pulse) return null;
  const click = onMenu || (back ? (() => { if (['perdiem','salary'].includes(new URLSearchParams(location.search).get('view') || '') && history.state?.ccEnteredFromConcierge) history.back(); else window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'cockpit' })); }) : (() => window.dispatchEvent(new Event('crewcheck:open-menu'))));
  const lockup = <div className="cz-brand-lockup"><CrewCheckPulse compact brandMark fallback={<span className="cz-logo"><Plane size={26}/></span>}/><div><strong>CrewCheck</strong><small>ROSTER INTELLIGENCE</small></div></div>;
  return <header className="cz-brand-row">
    <button className="cz-menu-btn" onClick={click} aria-label={back ? backLabel || alertText().back : alertText().menu}>{back ? '←' : <Menu size={28}/>}</button>
    <div className="cc-brand-and-notice">{lockup}<CrewCheckPulse compact/></div>
  </header>;
}
function complianceAlertSignature(compliance: ComplianceResult | null): string {
  return actionableComplianceAlerts(compliance).map(alert => alert.reviewIdentity ? `${alert.reviewIdentity.occurrence}:${alert.reviewIdentity.version}` : String(alert.code || alert.title)).sort().join('|');
}

function BottomNav({ view, setView, openMenu, alertCount = 0, alertSignature = '' }: { view: ZeroView; setView: (v: ZeroView) => void; openMenu: () => void; alertCount?: number; alertSignature?: string }) {
  const visibleAlertCount = alertCount;
  const items: Array<[ZeroView, string, any]> = [['cockpit','Cockpit',HomeIcon],['roster','Escala',CalendarDays],['alerts','Alertas',Bell],['load','Carga',BriefcaseBusiness],['settings','Menu',Menu]];
  return <nav className="cz-bottom-nav" aria-label="Navegação principal">{items.map(([v, label, Icon]) => {
    const isMenu = v === 'settings';
    const active = view===v || (isMenu && ['settings','notifications','features','exports','calendar','database','routine','crew','radar','weather','perdiem','salary','reports','wakeup','hotels','presentation','map','mycar','gyms','iflight','updates','plans','community','regulation','bids','admin','maintenance'].includes(view));
    return <button key={v} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} onClick={() => { isMenu ? openMenu() : setView(v); }}><Icon size={23}/><span>{label}</span>{v==='alerts' && visibleAlertCount > 0 && <em aria-label={`${visibleAlertCount} alerta(s) novo(s)`}>{visibleAlertCount}</em>}</button>;
  })}</nav>;
}
function KpiCard({ icon: Icon, title, value, detail, tone = '' }: { icon: any; title: string; value: string; detail: string; tone?: string }) {
  return <article className={`cz-kpi ${tone}`}><span><Icon size={24}/></span><div><small>{title}</small><strong><MoneyText value={value}/></strong><p>{detail}</p></div></article>;
}
type RadarSnapshot = {
  refusedAt?: number;
  provider?: string;
  radarRouting?: string;
  sourceStatusUpdatedAt?: string;
  cached?: boolean;
  sourceTrail?: Array<{provider?:string; outcome?:string; cached?:boolean; networkAttempted?:boolean; receivedAt?:number|string}>;
  gateUpdate?: GateSourceUpdate | null;
  gateUpdateWatermark?: GateUpdateWatermark | null;
  gateEvidenceReceivedAt?: number;
  httpStatus?: number;
  querySuppressed?: boolean;
  queryReason?: string;
  ok?: boolean;
  flight?: string;
  gate?: string;
  terminal?: string;
  status?: string;
  departure?: string;
  scheduledDepartureUtc?: string;
  operationalDeparture?: string;
  actualDepartureUtc?: string;
  sourceReceivedAt?: number;
  sourceOrigin?: string;
  sourceDestination?: string;
  arrival?: string;
  arrivalMilestones?: unknown;
  statusCode?: string;
  departureDate?: string;
  aircraft?: string;
  registration?: string;
  quality?: number;
  latencyMs?: number;
  alternatives?: number;
  message?: string;
  updatedAt?: number;
  operationalDate?: string;
  origin?: string;
  destination?: string;
};
const RADAR_CARD_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const RADAR_CARD_REFRESH_MS = 5 * 60 * 1000;
function validatedRadarForEvent(event: ZeroLeg, snapshot: RadarSnapshot | null): RadarSnapshot | null {
  const utc = event.canonical?.startDateTime;
  const observed = Number(snapshot?.updatedAt ?? snapshot?.sourceReceivedAt);
  if (typeof utc !== 'string' || !Number.isFinite(observed) || observed > Date.now() || Date.now()-observed>RADAR_GATE_STALE_MS) return null;
  if (snapshot?.operationalDate && (!snapshot.sourceOrigin || !snapshot.sourceDestination)) return null;
  const identity = {flight:String(event.flightNumber || ''),origin:String(event.origin || ''),destination:String(event.destination || ''),departureDate:originFlightDate(utc,String(event.origin || '')),scheduledDepartureUtc:utc};
  return radarResultDecision(snapshot,identity,Date.now(),RADAR_GATE_STALE_MS).allowed ? snapshot : null;
}
function radarGateInfo(event: ZeroLeg, snapshot: RadarSnapshot | null) {
  const verified = validatedRadarForEvent(event,snapshot);
  const manual = readManualGate(localStorage,manualGateAccountKey(getStoredUser()),event);
  return resolveNextFlightGate({event,manual,radar:verified ? {...verified,departure:verified.scheduledDepartureUtc ?? verified.departure,updatedAt:Number(verified.updatedAt ?? verified.sourceReceivedAt)} : null});
}
function radarFlightDateLabel(event: ZeroLeg): string {
  const published = publishedGateDate(event.day?.date || event.canonical?.date);
  const utc = event.canonical?.startDateTime;
  const originDate = typeof utc==='string' ? originFlightDate(utc,String(event.origin || '')) : '';
  const zone = gateQueryDay({flight:String(event.flightNumber || ''),origin:String(event.origin || ''),destination:String(event.destination || ''),departureDate:originDate,scheduledDepartureUtc:utc}).originTimeZone;
  const br = (date:string) => date ? `${date.slice(8,10)}/${date.slice(5,7)}/${date.slice(0,4)}` : 'não confirmada';
  return `Escala ${br(published)} (BRT) · Origem ${br(originDate)} (${zone || 'fuso não confirmado'})`;
}
function radarSnapshotKey(event: ZeroLeg): string {
  return radarSnapshotStorageKey(event);
}
function radarEventOperationalDate(event: ZeroLeg): string {
  return flightOperationalDate(event);
}
function radarSnapshotMatchesEvent(snapshot: RadarSnapshot, event: ZeroLeg): boolean {
  return Boolean(radarEventOperationalDate(event)) && canonicalFlightId(snapshot.flight) === canonicalFlightId(event.flightNumber)
    && snapshot.operationalDate === radarEventOperationalDate(event)
    && String(snapshot.origin || '').trim().toUpperCase() === String(event.origin || '').trim().toUpperCase()
    && String(snapshot.destination || '').trim().toUpperCase() === String(event.destination || '').trim().toUpperCase();
}
// A definitive refusal marks the saved reading (`refusedAt`) instead of deleting it: no screen,
// alert or watch reads it again, and only the saver asks for it, for its update watermark.
function readRadarSnapshot(event: ZeroLeg, refused = false): RadarSnapshot | null {
  if (event.kind !== 'flight' || event.placeholder) return null;
  try {
    const parsed = JSON.parse(storage.get(radarSnapshotKey(event), 'null')) as RadarSnapshot | null;
    if (!parsed || !parsed.updatedAt || Boolean(parsed.refusedAt) !== refused || Date.now() - parsed.updatedAt > RADAR_CARD_CACHE_TTL_MS || !radarSnapshotMatchesEvent(parsed, event)) return null;
    return validatedRadarForEvent(event,originalOperationalRadarSnapshot(radarSnapshotKey(event),parsed));
  } catch {
    return null;
  }
}
// Presentation continuity only. This registry is not an operational admission,
// grant or disk cache: only the accepted authenticated fetch below can add a record.
type BrowserRadarContext = {
  owner: string; revision: string; session: ReturnType<typeof captureAuthSession>;
  primary: CrewRoster | null; primaryRevision: string; publication: CrewRoster | null; signatures: ReadonlySet<string> | null;
};
let browserRadarContext: BrowserRadarContext = { owner: '', revision: '', session: captureAuthSession(), primary: null, primaryRevision: '', publication: null, signatures: null };
type BrowserRadarRecord = {
  context: typeof browserRadarContext; session: ReturnType<typeof captureAuthSession>;
  signature: string; serial: number; bytes: string; snapshot: RadarSnapshot;
};
const browserRadarResponses = new Map<string, BrowserRadarRecord>();
const browserRadarInvalidations = new Map<string, { value: number }>();
function browserRadarGeneration(key: string) {
  let generation = browserRadarInvalidations.get(key);
  if (!generation) {
    // Eviction invalidates captured references too; it cannot reset an old read
    // to a numerically equal generation or make the registry grow indefinitely.
    if (browserRadarInvalidations.size >= 128) browserRadarInvalidations.delete(browserRadarInvalidations.keys().next().value!);
    generation = { value: 0 };
    browserRadarInvalidations.set(key, generation);
  }
  return generation;
}
function setBrowserRadarContext(revision: string) {
  const session = captureAuthSession();
  const owner = session.token ? session.owner : '';
  if (owner !== browserRadarContext.owner || revision !== browserRadarContext.revision || !browserRadarContext.session.isCurrent()) {
    browserRadarContext = { owner, revision, session, primary: null, primaryRevision: '', publication: null, signatures: null };
    browserRadarResponses.clear();
  }
}
// The materialized display-window reader calls these private lifecycle hooks.
// A UI selection/disk snapshot cannot establish ownership or mint a response.
function invalidateBrowserRadarWindow(primary: CrewRoster, primaryRevision: string, notify = true) {
  const session = captureAuthSession();
  browserRadarContext = { owner: session.token ? session.owner : '', revision: '', session,
    primary, primaryRevision, publication: null, signatures: new Set<string>() };
  browserRadarResponses.clear();
  if (notify) window.dispatchEvent(new Event('crewcheck:radar-presentation-context-changed'));
  return browserRadarContext;
}
function syncBrowserRadarWindow(primary: CrewRoster, primaryRevision: string) {
  if (browserRadarContext.primary !== primary || browserRadarContext.primaryRevision !== primaryRevision || !browserRadarContext.session.isCurrent())
    invalidateBrowserRadarWindow(primary, primaryRevision, false); // Parent render already invalidates visible state; never set child state during render.
}
function acceptBrowserRadarWindow(read: BrowserRadarContext, publication: CrewRoster) {
  if (read !== browserRadarContext || !read.session.token || !read.session.isCurrent() || !read.primary
    || !String(read.primary.crewId || '').trim() || !alertRosterOwned(read.primary) || read.primaryRevision !== JSON.stringify(read.primary)
    || publication?.crewId !== read.primary.crewId || publication?.year !== read.primary.year || publication?.month !== read.primary.month
    || !Array.isArray(publication?.days) || !publication.days.length) return false;
  const signatures = new Set([...buildLegs(read.primary), ...buildLegs(publication)]
    .filter(event => event.kind === 'flight' && !event.placeholder).map(browserRadarSignature));
  browserRadarContext = { ...read, revision: JSON.stringify(publication), publication, signatures };
  browserRadarResponses.clear();
  window.dispatchEvent(new Event('crewcheck:radar-presentation-context-changed'));
  return true;
}
function browserRadarContextIsCurrent(context: BrowserRadarContext) {
  return context === browserRadarContext && context.session.isCurrent()
    && (!context.primary || context.primaryRevision === JSON.stringify(context.primary))
    && (!context.publication || context.revision === JSON.stringify(context.publication));
}
function invalidateBrowserRadarResponse(key: string) {
  browserRadarResponses.delete(key);
  browserRadarGeneration(key).value += 1;
}
function browserRadarSignature(event: ZeroLeg): string {
  return JSON.stringify([event.id, event.flightNumber, event.origin, event.destination, event.canonical]);
}
function readBrowserRadarSnapshot(event: ZeroLeg): RadarSnapshot | null {
  const key = radarSnapshotKey(event), record = browserRadarResponses.get(key);
  if (!record) return null;
  if (!browserRadarContextIsCurrent(record.context) || !record.context.revision || !record.session.token || !record.session.isCurrent()
    || record.session.owner !== record.context.owner || record.signature !== browserRadarSignature(event)
    || (record.context.signatures !== null && !record.context.signatures.has(record.signature))
    || storage.get(key, 'null') !== record.bytes || JSON.stringify(record.snapshot) !== record.bytes
    || !readRadarSnapshot(event) || !validatedRadarForEvent(event, record.snapshot)
    || !gateQueryDay({ flight: String(event.flightNumber || ''), origin: String(event.origin || ''), destination: String(event.destination || ''),
      departureDate: originFlightDate(event.canonical?.startDateTime || '', String(event.origin || '')), scheduledDepartureUtc: event.canonical?.startDateTime }).allowed) {
    invalidateBrowserRadarResponse(key);
    return null;
  }
  return record.snapshot;
}
// One local expiry wake-up, never a fetch/poll. Field expiry and origin midnight
// can precede receipt expiry; preserve each existing validator's own boundary.
function browserRadarDisplayDeadline(event: ZeroLeg, snapshot: RadarSnapshot): number {
  const now = Date.now();
  const deadlines = [Number(snapshot.updatedAt) + RADAR_GATE_STALE_MS,
    ...Object.values(radarGateInfo(event, snapshot).automaticFieldValidUntilEpochMs).filter((x): x is number => typeof x === 'number' && x >= now)];
  let end = Math.min(...deadlines);
  const identity = { flight: String(event.flightNumber || ''), origin: String(event.origin || ''), destination: String(event.destination || ''),
    departureDate: originFlightDate(event.canonical?.startDateTime || '', String(event.origin || '')), scheduledDepartureUtc: event.canonical?.startDateTime };
  if (!gateQueryDay(identity, end).allowed) {
    let lo = now, hi = end;
    while (hi - lo > 1) { const mid = Math.floor((hi + lo) / 2); if (gateQueryDay(identity, mid).allowed) lo = mid; else hi = mid; }
    end = hi;
  }
  return end;
}
function confirmedRadarGate(value?: string): string {
  const normalized = String(value || '').trim().toUpperCase();
  if (!normalized || normalized === '—' || normalized === '-' || /CONFIRMAR|INFORMAD|UNKNOWN|N\/A/.test(normalized)) return '';
  return normalized;
}
function saveRadarSnapshot(event: ZeroLeg, payload: RadarSnapshot, readTicket: ReturnType<typeof beginOperationalRadarRead> = null, receipt = "", emitUpdate = true): RadarSnapshot {
  const previous = readRadarSnapshot(event);
  const refusedWatermark = previous ? null : readRadarSnapshot(event, true)?.gateUpdateWatermark;
  const history = refusedWatermark ? { gateUpdateWatermark: refusedWatermark } as RadarSnapshot : previous;
  // Âncora da janela de 30 min do portão: o recebimento original da fonte, o mesmo que a
  // admissão conferiu (nunca no futuro do celular; sem ele, agora). Gravar no celular não
  // renova a idade da fonte, e recebimento não é hora observada do portão.
  const savedAt = Date.now(), sourceReceipt: unknown = payload.sourceReceivedAt ?? payload.updatedAt;
  const sourceAt = typeof sourceReceipt === 'number' ? sourceReceipt : typeof sourceReceipt === 'string' ? radarSourceEpoch(sourceReceipt) : NaN;
  const receivedAt = Number.isFinite(sourceAt) && sourceAt > 0 ? Math.min(sourceAt, savedAt) : savedAt;
  const incoming = { ...payload, sourceReceivedAt: receivedAt, updatedAt: receivedAt };
  // A origem/destino da fonte ficam preservados para recusar portão de outro trecho.
  const evidence = previous?.gateUpdate ? retainLatestGateEvidence(event, previous, incoming) : incoming;
  const snapshot = { ...evidence, gateUpdateWatermark: (payload.gateUpdate || history?.gateUpdateWatermark) ? nextGateUpdateWatermark(event, history, incoming) : null, operationalDeparture: evidence.operationalDeparture ?? evidence.departure, departure: evidence.scheduledDepartureUtc ?? evidence.departure, sourceOrigin: payload.origin, sourceDestination: payload.destination, flight: evidence.flight || event.flightNumber, operationalDate: radarEventOperationalDate(event), origin: event.origin, destination: event.destination, updatedAt: receivedAt };
  const key = radarSnapshotKey(event);
  invalidateBrowserRadarResponse(key); // Generic saves revoke; they never create a presentation binding.
  storage.set(key, JSON.stringify(snapshot));
  retainOperationalRadarResponse(snapshot,key,JSON.stringify(event.canonical),readTicket,receipt);
  if (emitUpdate) window.dispatchEvent(new CustomEvent('crewcheck:radar-updated', { detail: { key, snapshot } }));

  const manualEntry = readManualGate(localStorage, manualGateAccountKey(getStoredUser()), event);
  const manualGate = manualEntry?.gate || '';
  // Alerts must accept exactly the same source/occurrence as the phone/watch decision.
  const before = resolveNextFlightGate({ event, radar: previous });
  const after = resolveNextFlightGate({ event, radar: snapshot });
  // A provider-reported gate never starts or anchors a change alert.
  const previousGate = manualGate || (before.gateSource === 'radar' ? before.gate : '');
  const nextGate = after.operationalDate && after.gateSource === 'radar' && !after.radarRejected && !after.stale ? after.gate : '';
  const previousRadarGate = before.gateSource === 'radar' && !before.radarRejected ? before.gate : '';
  const reviewAfter = manualEntry ? resolveNextFlightGate({ event, radar: snapshot, manual: manualEntry }).manualReview : null;
  const manualChange = Boolean(reviewAfter?.state === 'newer' && reviewAfter.candidate);
  const automaticChange = !manualEntry && previousGate && nextGate && previousGate !== nextGate && previousRadarGate !== nextGate;
  const manualOwner = manualGateAccountKey(getStoredUser());
  const activeManualNotice = manualChange ? manualGateNoticeIdentity(event, manualEntry!, reviewAfter!.candidate!, manualOwner) : undefined;
  reconcileCrewCheckPulse(manualGateNoticeScope(event, manualOwner), activeManualNotice ? [activeManualNotice] : []);
  if (manualChange || automaticChange) {
    const noticeKey = `gate-change:${event.id}:${nextGate}${manualChange ? ':' + reviewAfter!.candidate!.sourceUpdatedAtEpochMs : ''}`;
    const noticeReview = manualChange ? manualGateNoticeIdentity(event, manualEntry!, reviewAfter!.candidate!, manualGateAccountKey(getStoredUser())) : undefined;
    const publish = manualChange && !claimManualGateNotice(localStorage, manualGateAccountKey(getStoredUser()), event, manualEntry!, reviewAfter!.candidate!) ? publishCrewCheckPulse : publishCrewCheckNotice;
    publish({
      id: noticeKey,
      dedupeKey: noticeKey,
      scope: manualChange ? manualGateNoticeScope(event, manualGateAccountKey(getStoredUser())) : undefined,
      review: noticeReview,
      category: 'gate',
      tone: 'atencao',
      priority: 'alta',
      title: manualGate ? `Possível mudança · fonte indica ${nextGate}` : `Portão alterado · ${nextGate}`,
      detail: [event.flightNumber, manualGate ? `informado ${manualGate} · fonte ${nextGate}` : `${previousGate} → ${nextGate}`, snapshot.terminal].filter(Boolean).join(' · '),
      pulseCooldownMs: 60_000,
      // A notificação do sistema (espelhada e vibrando no relógio) só ocorre na janela do voo.
      systemNotification: gateChangeAlertAllowed(eventStartDateTime(event).getTime()) ? 'background' : 'never',
      notificationTag: `crewcheck:gate:${event.id}${manualChange ? ':' + reviewAfter!.candidate!.sourceUpdatedAtEpochMs : ''}`,
      notificationCooldownMs: 2 * 60_000,
      action: { label: 'Abrir Radar', view: 'radar', context: { programId: event.id, dateEpochMs: Date.parse(event.canonical?.startDateTime || ''), journeyId: event.canonical?.journeyId, flightKey: event.flightNumber, airportCode: event.origin } },
    });
  }
  return snapshot;
}
const radarQuerySerial = new Map<string, number>();
async function fetchRadarSnapshot(event: ZeroLeg, force = false): Promise<RadarSnapshot> {
  const flight = String(event.flightNumber || '').trim();
  if (event.kind !== 'flight' || event.placeholder || !/\d/.test(flight)) return { ok: false, message: 'Radar disponível apenas para voo publicado.' };
  const scheduledDepartureUtc = event.canonical?.startDateTime;
  if (typeof scheduledDepartureUtc !== 'string') return readRadarSnapshot(event) || gateQuerySuppressed({reason:'published-instant-unverified'});
  const queryIdentity = { flight, origin: String(event.origin || ''), destination: String(event.destination || ''), departureDate: originFlightDate(scheduledDepartureUtc, String(event.origin || '')), scheduledDepartureUtc };
  const decision = gateQueryDay(queryIdentity);
  if (!decision.allowed) return readRadarSnapshot(event) || gateQuerySuppressed(decision);
  const account = manualGateAccountKey(getStoredUser());
  const sessionToken = getToken();
  if (!sessionToken || account === 'local') return readRadarSnapshot(event) || gateQuerySuppressed({ reason: 'account-unverified' });
  const serialKey = account + '|' + manualGateIdentity(event);
  const serial = (radarQuerySerial.get(serialKey) || 0) + 1;
  radarQuerySerial.set(serialKey, serial);
  const identity = telegramConciergeIdentity();
  const params = new URLSearchParams({ flight, origin: String(event.origin || ''), destination: String(event.destination || ''), force: force ? '1' : '0', email: identity.email, name: identity.name, conciergeKey: identity.conciergeKey });
  params.set('departureDate', queryIdentity.departureDate);
  params.set('scheduledDepartureUtc', queryIdentity.scheduledDepartureUtc);
  // Preserve the legacy preparation anchor, then pin its outgoing instant to canonical UTC.
  params.set('scheduledDeparture', queryIdentity.scheduledDepartureUtc);
  const readTicket=beginOperationalRadarRead();
  const browserSession = captureAuthSession(), browserContext = browserRadarContext;
  const browserSignature = browserRadarSignature(event), browserKey = radarSnapshotKey(event);
  const browserGeneration = browserRadarGeneration(browserKey), browserInvalidation = browserGeneration.value;
  const browserBytes = storage.get(browserKey, 'null');
  if (browserContext.signatures !== null && !browserContext.signatures.has(browserSignature)) return gateQuerySuppressed({reason:'published-revision-unverified'});
  let payload: RadarSnapshot;
  try { payload = await authFetch<RadarSnapshot>(`/api/radar-flight?${params.toString()}`, { cache: 'no-store' }); }
  catch (error) { payload = radarFailurePayload(error); }
  if (getToken() !== sessionToken || manualGateAccountKey(getStoredUser()) !== account || radarQuerySerial.get(serialKey) !== serial || !gateQueryDay(queryIdentity).allowed
    || !browserSession.isCurrent() || browserContext !== browserRadarContext
    || (browserContext.signatures !== null && !browserRadarContextIsCurrent(browserContext)) || browserSignature !== browserRadarSignature(event)
    || (browserRadarInvalidations.get(browserKey) !== browserGeneration || browserGeneration.value !== browserInvalidation) || storage.get(browserKey, 'null') !== browserBytes)
    return { ...gateQuerySuppressed({ reason: 'response-context-expired' }), httpStatus: payload.httpStatus };
  const refuse = (answer: RadarSnapshot) => {
    if (radarFailureKeepsReading(answer)) return answer;
    invalidateBrowserRadarResponse(browserKey);
    let saved: RadarSnapshot | null = null;
    try { saved = JSON.parse(browserBytes); } catch { /* An unreadable reading is never shown. */ }
    if (saved && !saved.refusedAt) {
      storage.set(browserKey, JSON.stringify({ ...saved, refusedAt: Date.now() }));
      window.dispatchEvent(new CustomEvent('crewcheck:radar-updated', { detail: { key: browserKey, snapshot: null, refused: true } }));
    }
    return answer;
  };
  if (payload?.ok !== true || payload?.querySuppressed) return refuse(payload);
  if (payload?.ok && !radarResultDecision(payload,queryIdentity,Date.now(),RADAR_GATE_STALE_MS).allowed) return refuse(gateQuerySuppressed(radarResultDecision(payload,queryIdentity,Date.now(),RADAR_GATE_STALE_MS)));
  const snapshot = saveRadarSnapshot(event, payload, readTicket, new Date().toISOString(), false);
  const bytes = JSON.stringify(snapshot);
  // Sole writer: neither events, a generic saver nor caller-supplied owners can
  // mint this binding. Recheck after saver side-effects and bind final bytes.
  if (browserSession.isCurrent() && browserRadarContextIsCurrent(browserContext) && browserContext.revision
    && browserContext.owner === browserSession.owner && browserSignature === browserRadarSignature(event)
    && (browserContext.signatures === null || browserContext.signatures.has(browserSignature))
    && radarQuerySerial.get(serialKey) === serial && browserRadarInvalidations.get(browserKey) === browserGeneration
    && browserGeneration.value === browserInvalidation + 1 && storage.get(browserKey, 'null') === bytes
    && validatedRadarForEvent(event, snapshot) && gateQueryDay(queryIdentity).allowed) {
    if (browserRadarResponses.size >= 128 && !browserRadarResponses.has(browserKey)) browserRadarResponses.delete(browserRadarResponses.keys().next().value!);
    browserRadarResponses.set(browserKey, { context: browserContext, session: browserSession, signature: browserSignature, serial, bytes, snapshot });
  }
  window.dispatchEvent(new CustomEvent('crewcheck:radar-updated', { detail: { key: browserKey, snapshot } }));
  return snapshot;
}
function useRadarSnapshot(event: ZeroLeg): RadarSnapshot | null {
  const [snapshot, setSnapshot] = useState<RadarSnapshot | null>(() => readRadarSnapshot(event));
  useEffect(() => {
    let alive = true;
    const key = radarSnapshotKey(event);
    const cached = readRadarSnapshot(event);
    setSnapshot(cached);
    const onRadar = (incoming: Event) => {
      const detail = (incoming as CustomEvent).detail;
      if (detail?.key === key && alive) setSnapshot(detail.snapshot || null);
    };
    window.addEventListener('crewcheck:radar-updated', onRadar as EventListener);
    const needsRefresh = event.kind === 'flight' && !event.placeholder && (!cached?.updatedAt || Date.now() - cached.updatedAt > RADAR_CARD_REFRESH_MS);
    if (needsRefresh) fetchRadarSnapshot(event, false).then((next) => { if (alive) setSnapshot(radarFailureKeepsReading(next) ? readRadarSnapshot(event) || next : next); }).catch(() => undefined);
    return () => { alive = false; window.removeEventListener('crewcheck:radar-updated', onRadar as EventListener); };
  }, [event.id, event.kind, event.placeholder, event.flightNumber, event.origin, event.destination]);
  return snapshot;
}
function AirlineLogo({ code, name }: { code?: string; name: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [code]);
  const url = airlineLogoUrl(code);
  return <span className="cz-airline-logo" title={name}>{url && !failed ? <img src={url} alt={`Logo ${name}`} loading="lazy" onError={() => setFailed(true)}/> : <Plane size={24} aria-label={name}/>}</span>;
}
function FlightCard({ event, compact = false }: { event: ZeroLeg; compact?: boolean }) {
  const d = event.canonical ? new Date(event.canonical.startDateTime) : event.date;
  const radar = validatedRadarForEvent(event,useRadarSnapshot(event));
  const gateInfo = radarGateInfo(event,radar);
  const airlineCode = event.airlineCode || normalizedAirlineCode(event.flightNumber);
  const airlineName = airlineNameFor(airlineCode, event.airlineName);
  const gate = safe(gateInfo.gate, 'Não confirmado');
  const terminal = safe(gateInfo.terminal, 'Não confirmado');
  const status = event.kind === 'flight' ? safe(gateInfo.status, 'Não confirmado') : safe(event.status, 'Programação publicada');
  const aircraft = safe(event.aircraft, 'Não informada');
  const registration = safe(gateInfo.registration, 'Não confirmada');
  const isFlight = event.kind === 'flight';
  const workType = flightWorkType(event);
  return <article className={`cz-flight-card ${compact ? 'compact' : ''} ${isFlight ? 'is-flight' : 'is-activity'} ${flightWorkClass(event)}`}>
    <div className="cz-flight-head">{isFlight ? <div className="cz-airline"><AirlineLogo code={airlineCode} name={airlineName}/><span><strong>{airlineName}</strong><em>{event.flightNumber}</em></span></div> : <div className="cz-airline cz-activity-brand"><span className="cz-airline-logo"><BriefcaseBusiness size={24}/></span><span><strong>{rosterEventTitle(event)}</strong><em>{safe(rosterCode(event.day), 'ATIVIDADE')}</em></span></div>}<div className="cz-date-chip"><CalendarDays size={16}/><b>{dateChip(d)}</b><small>{weekday(d)}</small></div></div>
    <div className="cz-route"><div><strong>{event.origin}</strong><span>{city(event.origin)}</span></div><div className="cz-route-arc"><i/><Plane size={20}/><i/></div><div><strong>{event.destination}</strong><span>{city(event.destination)}</span></div></div>
    {isFlight ? <div className="cz-flight-pills"><span className="cz-work-type-badge"><b>Operação</b>{workTypeLabel(workType)}</span><span><b>Apresentação</b>{event.presentation}</span><span><b>METAR/TAF Origem</b>{event.origin}</span><span><b>METAR/TAF Destino</b>{event.destination}</span><span><b>Chegada planejada</b>{event.arrival}</span></div> : <div className="cz-flight-pills"><span><b>Programação</b>{rosterEventTitle(event)}</span><span><b>Local</b>{city(event.origin)}</span><span><b>Status</b>{status}</span></div>}
    <div className="cz-time-trio"><div><span>Apresentação</span><strong>{event.presentation}</strong><small>◷ Local</small></div><div><span>{isFlight ? 'Decolagem' : 'Início'}</span><strong>{event.departure}</strong><small>◷ Prevista</small></div><div><span>{isFlight ? 'Chegada' : 'Fim'}</span><strong>{event.arrival}</strong><small>◷ Prevista</small></div></div>
    {!compact && <div className="cz-info-duo">{isFlight && <div><Lock size={25}/><span>Portão</span><strong>{gate}</strong><small>{gateInfo.gateSource === 'manual' ? 'Informado por você' : gateInfo.gateSource === 'radar' ? 'Fonte com evidência válida' : gateInfo.gateSource === 'reported' ? `Informado por ${gateInfo.reportedProvider} · a confirmar` : 'Sem confirmação operacional'}{gateInfo.gate ? ` · ${terminal}` : ''}</small><small>{radarFlightDateLabel(event)}</small></div>}<div><Plane size={25}/><span>Status</span><strong>{status}</strong>{isFlight && <small>{gateInfo.statusSource === 'manual' ? 'Informado por você' : gateInfo.statusSource === 'radar' ? 'Fonte operacional com evidência válida' : 'Sem confirmação operacional'}</small>}<small>{isFlight ? `Aeronave planejada: ${aircraft} · Matrícula: ${registration}${gateInfo.registrationSource === 'manual' ? ' · informada por você' : gateInfo.registrationSource === 'radar' ? ' · fonte com evidência válida' : ''}` : safe(event.subtitle, 'Programação publicada')}</small></div></div>}
    {!compact && gateInfo.manualGateUnlinked && <p role="note">Portão manual anterior preservado; confirme o vínculo com este voo no editor.</p>}
    {!compact && Boolean(gateInfo.operationalConflicts?.length) && <p role="note">Há divergência nos dados operacionais. Valores manuais preservados; confirme a informação.</p>}
    {!compact && isFlight && <FlightCrewDetails leg={event.leg} fallback={event.crew}/>}
    {!compact && Boolean(event.hotel) && <div className="cz-crew-line"><Hotel size={18}/><span>Hotel</span><strong>{event.hotel}</strong></div>}
    {!compact && Boolean(event.routine?.length) && <div className="cz-routine-strip">{event.routine?.slice(0, 4).map((item) => <span key={item}>{item}</span>)}</div>}
    {!compact && <div className="cz-roster-actions"><button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'weather' }))}><CloudSun/> Meteorologia</button>{isFlight && <button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'radar' }))}><Radar/> Radar</button>}<button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'map' }))}><MapIcon/> Mapa do mês</button><button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'routine' }))}><Dumbbell/> Rotina</button><button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'wakeup' }))}><Bell/> Despertador</button></div>}
  </article>;
}
function SmartCard({ event, setView }: { event: ZeroLeg; setView: (v: ZeroView) => void }) {
  if (event.placeholder) {
    return <article className="cz-smart-card" onClick={() => setView('import')}><div className="cz-smart-title"><span><Upload size={26}/></span><div><h2>Importar escala real</h2><p>PDF oficial de julho</p></div><ChevronRight/></div><div className="cz-smart-content"><strong>PDF</strong><em>REAL</em><p>Nenhum dado fictício será usado.</p><div><small>Status</small><b>Aguardando escala</b></div></div></article>;
  }
  if (!smartDepartureEligible(event)) return null;
  return <article className="cz-smart-card" onClick={() => setView('departure')}><div className="cz-smart-title"><span><Car size={26}/></span><div><h2>Planejador de Saída</h2><p>Calcula quando sair usando trânsito, margem e apresentação</p></div><ChevronRight/></div><div className="cz-smart-content"><strong>{event.presentation !== '—' ? event.presentation : 'Calcular'}</strong><em>ROTA</em><p>Localização atual / hotel → {event.origin}</p><div><small>Tempo real</small><b>Trânsito</b></div></div></article>;
}

function smartDepartureEligible(event: ZeroLeg): boolean {
  if (event.canonical && !isOperationalCanonicalEvent(event.canonical)) return false;
  if (event.placeholder || publishedPresentationOf(event) === null) return false;
  return isSmartDepartureEligible(event);
}



function UpdateCenterView() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState(() => storage.get('crewcheck_update_token', ''));
  const [title, setTitle] = useState('Hotfix visual CrewCheck');
  const [version, setVersion] = useState('runtime');
  const [notes, setNotes] = useState('');
  const [css, setCss] = useState(DEFAULT_RUNTIME_MENU_SCROLL_CSS);
  const [current, setCurrent] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  async function refreshCurrent() {
    try {
      const response = await fetch('/api/admin/runtime-patch/current', { cache: 'no-store', credentials: 'include' });
      const payload = await response.json().catch(() => null);
      setCurrent(payload);
      if (payload?.css) injectCrewCheckRuntimePatch(String(payload.css));
    } catch {
      setCurrent({ ok: false, message: 'Não consegui consultar hotfix ativo.' });
    }
  }

  useEffect(() => { refreshCurrent(); }, []);

  async function loadUpdatePackage(file: File) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.zip')) {
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(file);
      const manifestEntry = zip.file('manifest.json') || Object.values(zip.files).find((entry) => entry.name.toLowerCase().endsWith('manifest.json') && !entry.dir);
      const cssEntry = zip.file('patch.css') || Object.values(zip.files).find((entry) => entry.name.toLowerCase().endsWith('.css') && !entry.dir);
      const notesEntry = zip.file('release-notes.md') || Object.values(zip.files).find((entry) => entry.name.toLowerCase().endsWith('.md') && !entry.dir);
      if (!cssEntry) throw new Error('Pacote sem patch.css ou arquivo .css.');
      const cssText = await cssEntry.async('string');
      setCss(cssText);
      if (manifestEntry) {
        const manifestText = await manifestEntry.async('string');
        const manifest = JSON.parse(manifestText);
        setTitle(String(manifest.title || manifest.name || 'Pacote CrewCheck'));
        setVersion(String(manifest.version || manifest.packageVersion || 'runtime'));
      }
      if (notesEntry) setNotes(await notesEntry.async('string'));
      toast.success('Pacote ZIP lido. Revise e aplique o hotfix.');
      return;
    }

    const text = await file.text();
    if (name.endsWith('.json')) {
      const payload = JSON.parse(text);
      setTitle(String(payload.title || 'Pacote CrewCheck'));
      setVersion(String(payload.version || 'runtime'));
      setNotes(String(payload.notes || ''));
      setCss(String(payload.css || payload.patchCss || ''));
      toast.success('Pacote JSON lido.');
      return;
    }

    setCss(text);
    setTitle(file.name.replace(/\.[^.]+$/, ''));
    toast.success('Arquivo CSS/TXT carregado.');
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try { await loadUpdatePackage(file); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Não consegui ler o pacote.'); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  }

  async function applyPatch() {
    setBusy(true);
    try {
      storage.set('crewcheck_update_token', token);
      const payload = await crewcheckUpdateFetch('/api/admin/runtime-patch', token, { title, version, notes, css });
      injectCrewCheckRuntimePatch(css);
      setCurrent(payload);
      toast.success(payload.message || 'Hotfix visual aplicado.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui aplicar o hotfix.');
    } finally {
      setBusy(false);
    }
  }

  async function clearPatch() {
    setBusy(true);
    try {
      storage.set('crewcheck_update_token', token);
      const payload = await crewcheckUpdateFetch('/api/admin/runtime-patch/clear', token, {});
      injectCrewCheckRuntimePatch('');
      setCurrent(payload);
      toast.success(payload.message || 'Hotfix removido.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui remover o hotfix.');
    } finally {
      setBusy(false);
    }
  }

  return <><Brand back/><section className="cz-panel-head"><h1>Atualizações internas</h1><p>Central Admin para hotfix visual, pacote ZIP seguro, rollback e correções rápidas sem novo deploy para ajustes de interface.</p></section>
    <section className="cz-finance-grid">
      <KpiCard icon={Upload} title="Pacote" value="ZIP/CSS" detail="manifest + patch.css"/>
      <KpiCard icon={ShieldCheck} title="Segurança" value="CSS only" detail="sem JS e sem token"/>
      <KpiCard icon={RotateCcw} title="Rollback" value="1 toque" detail="remove hotfix runtime"/>
    </section>
    <section className="cz-toolbox cz-update-upload">
      <h2>Leitor de pacote CrewCheck</h2>
      <p>Envie um .zip com manifest.json e patch.css, ou cole CSS diretamente. Para produção, configure CREWCHECK_ADMIN_UPDATE_TOKEN no Render e informe o token abaixo.</p>
      <input ref={fileRef} hidden type="file" accept=".zip,.json,.css,.txt,.crewcheck-update" onChange={handleFile}/>
      <div className="cz-form-grid">
        <label><span>Token de atualização</span><input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="CREWCHECK_ADMIN_UPDATE_TOKEN"/></label>
        <label><span>Título</span><input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Hotfix visual CrewCheck"/></label>
        <label><span>Versão do pacote</span><input value={version} onChange={(event) => setVersion(event.target.value)} placeholder="13.7.4-menu-scroll"/></label>
      </div>
      <label><span>Notas do pacote</span><textarea className="cz-update-textarea" style={{ minHeight: 96 }} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Notas de atualização"/></label>
      <label><span>CSS runtime seguro</span><textarea className="cz-update-textarea" value={css} onChange={(event) => setCss(event.target.value)} placeholder="Cole o CSS do hotfix"/></label>
      <div className="cz-tool-actions">
        <button onClick={() => fileRef.current?.click()} disabled={busy}><Upload/> Enviar pacote ZIP/CSS</button>
        <button onClick={applyPatch} disabled={busy || !css.trim()}><Save/> Aplicar hotfix visual</button>
        <button onClick={refreshCurrent} disabled={busy}><RotateCcw/> Ver hotfix ativo</button>
        <button className="danger" onClick={clearPatch} disabled={busy}><LogOut/> Remover hotfix</button>
      </div>
    </section>
    <section className="cz-toolbox cz-update-status">
      <h2>Status runtime</h2>
      <p>{current?.message || 'Consulte o status atual para ver se há hotfix ativo.'}</p>
      <div className="cz-routine-strip">
        <span>{current?.configured ? 'Hotfix ativo' : 'Sem hotfix ativo'}</span>
        <span>{current?.patch?.version || 'Sem versão runtime'}</span>
        <span>{current?.patch?.cssLength ? `${current.patch.cssLength} caracteres` : 'CSS vazio'}</span>
      </div>
    </section>
  </>;
}


function MenuDrawer({ open, close, view, setView, actions }: { open: boolean; close: () => void; view: ZeroView; setView: (v: ZeroView) => void; actions: QuickActions }) {
  const storedUser = getStoredUser();
  const admin = isAdmin();
  const [profileName] = useState(() => storage.get('crewcheck_profile_display_name', String(storedUser?.name || storedUser?.email || 'Tripulante CrewCheck')));
  const [profileAvatar] = useState(() => storage.get('crewcheck_profile_avatar', ''));
  const initials = profileName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'CC';
  function openProfile() { setView('settings'); close(); }
  if (!open) return null;
  const nav: Array<[ZeroView, string, string, any]> = [
    ['cockpit','Cockpit','Próxima programação',HomeIcon], ['roster','Escala completa','Todos os dias e eventos',CalendarDays], ['compare','Publicada x executada','Mudanças e impacto financeiro',GitCompareArrows], ['bids','BIDS','Preferências para a próxima escala',CalendarDays], ['alerts','Irregularidades','Alertas confirmados',AlertTriangle], ['regulation','Regulamentação','RBAC 117, ACT e limites',ShieldCheck], ['load','Carga de trabalho','Horas usadas x limites',BriefcaseBusiness], ['plans','Assinaturas','Planos, recursos e ligações',ShieldCheck], ['community','Pessoas e compartilhar','QR, visitantes, comparação e chat',UserRound], ['departure','Planejador de Saída','Quando sair, rota e trânsito',Car], ['mycar','Meu carro','Estacionamento e rota',Car], ['iflight','Push iFlight','Importação assistida',Upload],
    ['concierge','Concierge','Vínculos, briefing e consultas',Send], ['radar','Radar de voos','Portão e status',Radar], ['weather','Meteorologia','METAR/TAF e alertas',CloudSun], ['wakeup','Despertador','Alarmes inteligentes',Bell], ['presentation','Gerenciador de apresentação','Hotel/local e ajuste manual',Clock], ['hotels','Hotéis','Pernoite e entorno',Hotel], ['gyms','Locais próximos','Academias, saúde e serviços',MapIcon], ['perdiem','Diárias','Semanal/mensal',BriefcaseBusiness], ['salary','Salário','Previsões e adicionais',DollarSign],
    ['reports','Relatórios','Indicadores premium',FileText], ['routine','Rotina','Academia e descanso',ShieldCheck], ['crew','Crew / Chefe','Tripulação e adicional',UserRound], ['calendar','Calendário','Google/ICS',CalendarDays],
    ['exports','Exportar','PDF e compartilhamento',Share2], ['database','Histórico','Escalas salvas',Database], ['notifications','Notificações','O que, por onde e quando',Bell], ['settings','Configurações','Perfil e preferências',Settings],
  ];
  if (admin) nav.push(['updates','Atualizações','Hotfix e pacote ZIP',Upload], ['maintenance','Manutenção','Prévia administrativa',Lock], ['admin', 'Admin', 'Saúde, APIs, termos e operação', ShieldCheck]);
  const jump = (v: ZeroView) => { setView(v); close(); };
  return <div className="cz-menu-overlay" role="dialog" aria-modal="true">
    <button className="cz-menu-backdrop" onClick={close} aria-label="Fechar menu" />
    <aside className="cz-menu-panel" data-crew-menu-panel="true" onWheel={(event) => event.stopPropagation()} onTouchMove={(event) => event.stopPropagation()}>
      <header className="cz-menu-header">
        <div className="cz-menu-identity" aria-label="CrewCheck">
          <span className="cz-menu-brandmark" title="CrewCheck"><Plane size={22}/></span>
          <button className="cz-menu-profile" onClick={openProfile} type="button" aria-label="Abrir perfil">
            <span className="cz-menu-avatar">{profileAvatar ? <img src={profileAvatar} alt="" /> : initials}</span>
            <span><strong>{profileName}</strong><small>{admin ? 'Administrador · Premium Unlimited' : 'Abrir perfil'}</small></span>
          </button>
        </div>
        <button className="cz-menu-close" onClick={close} aria-label="Fechar menu"><X/></button>
      </header>
      <div className="cz-menu-scroll" data-crew-menu-scroll="true">
      <section className="cz-menu-section"><h3>Navegação</h3>{nav.map(([v, label, desc, Icon]) => <button key={v} className={view === v ? 'active' : ''} onClick={() => jump(v)}><Icon/><span><strong>{label}</strong><small>{desc}</small></span><ChevronRight/></button>)}</section>
      </div>
    </aside>
  </div>;
}

function Cockpit({ events, compliance, setView, onUpload, openMenu }: { events: ZeroLeg[]; compliance: ComplianceResult | null; setView: (v: ZeroView) => void; onUpload: () => void; openMenu: () => void }) {
  const event = nextFlight(events);
  const loaded = events.some((event) => !event.placeholder);
  const alertCount = actionableComplianceAlerts(compliance).length;
  const dutyMeasurement = !event.placeholder && event.canonical ? measureCanonicalDuty(events.flatMap(item => item.canonical ? [item.canonical] : []), event.canonical.id) : null;
  const counters = loaded && events[0]?.day ? {
    days: new Set(events.map((e) => e.day.date)).size,
    flights: events.filter((e) => e.kind === 'flight').length,
    activities: events.filter((e) => e.kind !== 'flight' && e.canonical?.kind !== 'rest').length,
    rest: events.filter((e) => e.canonical?.kind === 'rest').length,
  } : { days: 0, flights: 0, activities: 0, rest: 0 };

  return <><Brand onMenu={openMenu}/><section className="cz-title"><small>Cockpit</small><i/></section><section className="cz-kpi-row"><KpiCard icon={CalendarDays} title="Dias publicados" value={String(counters.days)} detail="Datas reais"/><KpiCard icon={Plane} title="Voos" value={String(counters.flights)} detail="Pernas detectadas" tone="blue"/><KpiCard icon={BriefcaseBusiness} title="Atividades" value={String(counters.activities)} detail={`Folgas ${counters.rest}`} tone="blue"/><KpiCard icon={Bell} title="Alertas" value={String(alertCount)} detail="Confirmados" tone="pink"/></section><FinancialPrivacyToggle/><section className="cz-money-row"><div onClick={() => setView('perdiem')}><BriefcaseBusiness/><span>Diárias</span><strong>Abrir</strong></div><div onClick={() => setView('salary')}><DollarSign/><span>Salário</span><strong>Financeiro</strong></div></section><section className="cz-section-head"><h2>Próxima Programação</h2><button onClick={() => setView(loaded ? 'roster' : 'import')}>{loaded ? 'Ver todas' : 'Importar'} <ChevronRight size={18}/></button></section>{loaded && !event.placeholder ? <FlightCard event={event}/> : <article className="cz-empty-real"><Upload/><h2>{loaded ? 'Nenhuma programação futura' : 'Nenhuma escala real carregada'}</h2><p>{loaded ? 'A escala foi carregada, mas não há evento operacional futuro após agora. Confira se o período importado está correto.' : 'Suba o PDF oficial para ativar a escala completa e os recursos operacionais com dados reais.'}</p><button onClick={onUpload}>Importar PDF agora</button></article>}{loaded && !event.placeholder && <CanonicalDutyCard measurement={dutyMeasurement} onOpen={() => openCanonicalDutyDetails(event.canonical, setView)}/>}<SmartCard event={event} setView={setView}/></>;
}

function rosterCode(day?: RosterDay): string {
  return String((day as any)?.pairingCode || (day as any)?.type || '').trim().toUpperCase();
}
function workTypeLabel(value?: string | null): string {
  const normalized = String(value || '').trim().toUpperCase();
  if (normalized === 'OP') return 'Tripulando';
  if (normalized === 'PS') return 'Extra';
  if (normalized === 'DH') return 'Deslocamento';
  return normalized || 'Operação';
}
function flightWorkType(event: ZeroLeg): string {
  return String((event.leg as any)?.workType || '').trim().toUpperCase();
}
function flightWorkClass(event: ZeroLeg): string {
  const workType = flightWorkType(event);
  return workType === 'PS' ? 'work-ps' : workType === 'OP' ? 'work-op' : workType ? 'work-other' : '';
}
function rosterCodeLabel(code: string): string {
  const normalized = String(code || '').trim().toUpperCase();
  const labels: Record<string, string> = {
    DR: 'Descanso regulamentar',
    DO: 'Folga',
    DOF: 'Folga',
    DOP: 'Folga programada',
    OFF: 'Folga',
    FERIAS: 'Férias',
    FÉRIAS: 'Férias',
    HSB: 'Sobreaviso',
    SA: 'Sobreaviso',
    RES: 'Reserva',
    RSV: 'Reserva',
    RCFI: 'Treinamento',
    CRM: 'Treinamento',
    EAD: 'Treinamento EAD',
    MT: 'Reunião',
  };
  return labels[normalized] || normalized || 'Atividade';
}
function rosterTimeRange(day: RosterDay, fallback?: ZeroLeg): string {
  const start = time((day as any).dutyReport || (day as any).startTime || fallback?.departure || fallback?.presentation, '');
  const end = time((day as any).dutyDebrief || (day as any).endTime || fallback?.arrival, '');
  if (start && end) return `${start} → ${end}`;
  if (start) return `Início ${start}`;
  if (end) return `Fim ${end}`;
  return '';
}
function rosterDaySummary(day: RosterDay, dayEvents: ZeroLeg[]): string {
  const flights = dayEvents.filter((event) => event.kind === 'flight').length;
  const code = rosterCode(day);
  const label = rosterCodeLabel(code);
  const range = rosterTimeRange(day, dayEvents[0]);
  if (flights > 0) {
    const plural = flights === 1 ? 'voo' : 'voos';
    const pieces = [`${flights} ${plural}`];
    if (code) pieces.push(code);
    if (range) pieces.push(range);
    return pieces.join(' · ');
  }
  if (['DR', 'DO', 'DOF', 'DOP', 'OFF', 'FERIAS', 'FÉRIAS'].includes(code)) return label;
  if (['HSB', 'SA', 'RES', 'RSV'].includes(code)) return range ? `${label} · ${range}` : label;
  return range ? `${label} · ${range}` : label;
}
function rosterEventTitle(event: ZeroLeg): string {
  if (event.kind === 'flight') return event.title;
  if (event.canonical?.kind === 'journey-rest') return 'Repouso entre jornadas';
  const code = rosterCode(event.day);
  if (code === 'DR') return 'Descanso';
  return rosterCodeLabel(code);
}
function rosterEventLine(event: ZeroLeg): string {
  if (event.kind === 'flight') return `${event.origin} → ${event.destination} · ${event.timeRange} · ${city(event.origin)} → ${city(event.destination)}`;
  if (event.canonical?.kind === 'journey-rest') return `${event.subtitle} · ${city(event.origin)}`;
  const code = rosterCode(event.day);
  const label = rosterCodeLabel(code);
  const range = rosterTimeRange(event.day, event);
  const base = safe(event.origin || (event.day as any)?.base, 'BSB');
  if (['DR', 'DO', 'DOF', 'DOP', 'OFF', 'FERIAS', 'FÉRIAS'].includes(code)) return `${label} · Sem programação operacional · Base ${base} · ${city(base)}`;
  if (['HSB', 'SA'].includes(code)) return `${label}${range ? ` · ${range}` : ''} · Base ${base} · ${city(base)}`;
  if (['RES', 'RSV'].includes(code)) return `${label}${range ? ` · ${range}` : ''} · Base ${base} · ${city(base)}`;
  return `${label}${range ? ` · ${range}` : ''} · ${city(base)}`;
}

function inlineEventEndDateTime(event: ZeroLeg): Date {
  if (event.canonical?.endDateTime) return new Date(event.canonical.endDateTime);
  const base = new Date(event.date);
  const raw = event.arrival || event.departure || event.presentation;
  const match = String(raw || '').match(/(\d{1,2}):(\d{2})/);
  if (match) base.setHours(Number(match[1]), Number(match[2]), 0, 0);
  else base.setHours(23, 59, 0, 0);
  if (base.getTime() < eventStartDateTime(event).getTime()) base.setDate(base.getDate() + 1);
  return base;
}
function inlineDurationLabel(event: ZeroLeg): string {
  if (event.canonical?.kind === 'journey-rest' && event.canonical.restMinutes == null) return 'Duração a confirmar';
  if (event.canonical?.kind === 'journey-rest' && event.canonical.restMinutes != null) {
    const total = event.canonical.restMinutes;
    return `${Math.floor(total / 60)}:${pad2(total % 60)}`;
  }
  const start = eventStartDateTime(event).getTime();
  const end = inlineEventEndDateTime(event).getTime();
  const total = Math.max(0, Math.round((end - start) / 60000));
  if (!total) return 'Duração a confirmar';
  return `${Math.floor(total / 60)}:${pad2(total % 60)}`;
}
function inlinePresentationSource(event: ZeroLeg): string {
  try { return managedPresentationForEvent(event).source || event.presentationSource || 'Escala publicada'; }
  catch { return event.presentationSource || 'Escala publicada'; }
}
function RosterInlineDetails({ event, setView }: { event: ZeroLeg; setView: (v: ZeroView) => void }) {
  const isFlight = event.kind === 'flight';
  const isJourneyRest = event.canonical?.kind === 'journey-rest';
  const presentation = event.presentation === 'Conexão/Solo' ? event.departure : event.presentation;
  const base = safe(event.origin || (event.day as any)?.base, 'BSB');
  const route = isFlight ? `${event.origin} → ${event.destination}` : `${base} · ${city(base)}`;
  const date = programDateLabel(event);
  const source = inlinePresentationSource(event);
  const radar = useRadarSnapshot(event);
  const detailStyle = {
    margin: '-8px 0 18px 0',
    border: '1px solid rgba(126, 200, 255, .22)',
    background: 'linear-gradient(180deg, rgba(7, 19, 39, .94), rgba(5, 14, 29, .98))',
    borderRadius: 24,
    padding: 16,
    boxShadow: '0 22px 55px rgba(0,0,0,.28)',
  } as React.CSSProperties;

  return <section className="cz-inline-detail" style={detailStyle}>
    <header className="cz-day-group-head" style={{ marginBottom: 12 }}>
      <span className="cz-day-headline"><strong>{date}</strong>{' · '}{rosterEventTitle(event)}{' · '}{route}</span>
    </header>
    {isJourneyRest ? <div className="cz-detail-grid">
      <div><span>Categoria</span><strong>Repouso entre jornadas</strong></div>
      <div><span>Local físico</span><strong>{safe(event.origin, 'Não comprovado')}</strong></div>
      <div><span>Duração</span><strong>{inlineDurationLabel(event)}</strong></div>
      <div><span>Programação</span><strong>Não operacional</strong></div>
    </div> : <div className="cz-detail-grid">
      <div><span>Apresentação</span><strong>{safe(presentation, 'A confirmar')}</strong></div>
      <div><span>Decolagem/Início</span><strong>{safe(event.departure, 'A confirmar')}</strong></div>
      <div><span>Chegada/Fim</span><strong>{safe(event.arrival, 'A confirmar')}</strong></div>
      <div><span>Duração</span><strong>{inlineDurationLabel(event)}</strong></div>
      <div><span>Fonte apresentação</span><strong>{source}</strong></div>
      <div><span>Status planejado da escala</span><strong>{safe(event.status, 'Não informado')}</strong></div>
      <div><span>Aeronave</span><strong>{safe(event.aircraft, 'A confirmar')}</strong></div>
      <div><span>Matrícula planejada da escala</span><strong>{safe(event.registration, 'Não informada')}</strong></div>
      <div><span>Portão/terminal planejados da escala</span><strong>{safe(event.gate, 'Não informado')} · {safe(event.terminal, 'Não informado')}</strong><small>Não confirma portão operacional.</small></div>
      <div><span>Hotel</span><strong>{safe(event.hotel, '—')}</strong></div>
    </div>}
    {!isJourneyRest && <RosterInlineWeatherBlock event={event}/>}
    {isJourneyRest && <p className="cz-mini-status">Este intervalo permanece visível na timeline, mas não alimenta programação atual/próxima, despertador, deslocamento, Radar, hotel, diárias ou salário.</p>}
    {event.kind === 'flight' && <FlightCrewDetails leg={event.leg} fallback={event.crew}/>}
    {Boolean(event.routine?.length) && <div className="cz-routine-strip">{event.routine?.slice(0, 4).map((item) => <span key={item}>{item}</span>)}</div>}
    {!isJourneyRest && <div className="cz-tool-actions" style={{ marginTop: 14 }}>
      <button onClick={() => setView('presentation')}><Clock/> Gerenciador de apresentação</button>
      <button onClick={() => setView('departure')}><Car/> Saída</button>
      <button onClick={() => setView('radar')}><Radar/> Radar</button>
      <button onClick={() => setView('weather')}><CloudSun/> Meteo</button>
      <button onClick={() => setView('map')}><MapIcon/> Mapa do mês</button>
      <button onClick={() => setView('perdiem')}><BriefcaseBusiness/> Diárias</button>
      <button onClick={() => setView('salary')}><DollarSign/> Salário</button>
    </div>}
  </section>;
}

function airportIcao(code?: string): string {
  const map: Record<string, string> = {
    BSB:'SBBR', GRU:'SBGR', CGH:'SBSP', GIG:'SBGL', SDU:'SBRJ', CNF:'SBCF', CWB:'SBCT', POA:'SBPA', FOR:'SBFZ', SSA:'SBSV', REC:'SBRF', BEL:'SBBE', MAO:'SBEG', NAT:'SBSG', SLZ:'SBSL', PMW:'SBPJ', CXJ:'SBCX', RAO:'SBRP', VCP:'SBKP', MAB:'SBMA', THE:'SBTE', AJU:'SBAR', VIX:'SBVT', MCZ:'SBMO'
  };
  return map[String(code || '').toUpperCase()] || String(code || 'SB').toUpperCase();
}
function weatherStoredReport(airport: string, kind: 'metar' | 'taf'): string {
  const code = String(airport || '').toUpperCase();
  const icao = airportIcao(code);
  const key = `crewcheck_${kind}_${code}`;
  const stored = storage.get(key, '').trim();
  if (stored && !/TAF tendência operacional/i.test(stored)) return stored;
  const fallback = kind === 'metar'
    ? `${icao} METAR indisponível · aguardando atualização da fonte oficial`
    : `${icao} TAF indisponível · aguardando atualização da fonte oficial`;
  return fallback;
}
function weatherLooksWorse(report: string): boolean {
  const value = String(report || '').toUpperCase();
  return /\b(SPECI|TS|CB|RA|SHRA|FG|BR|BKN00|OVC00|WS|TEMPO|BECMG)\b/.test(value);
}
function compactWeatherLine(event: ZeroLeg): string {
  if (event.kind === 'flight') return `${airportIcao(event.origin)} METAR · ${airportIcao(event.destination)} TAF`;
  const base = safe(event.destination || event.origin || (event.day as any)?.base, 'BSB');
  return `Previsão ${city(base)} · atualização automática`;
}

function LayoverWeatherBadge({ event }: { event: ZeroLeg }) {
  const isStay = event.kind === 'stay' || Boolean(event.hotel);
  const airport = safe(event.destination || event.origin, '');
  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);
  useEffect(() => {
    if (!isStay || !airport) return;
    let alive = true;
    fetchAirportWeatherSnapshot(airport).then((payload) => { if (alive) setWeather(payload); });
    return () => { alive = false; };
  }, [isStay, airport, event.id]);
  if (!isStay) return null;
  const condition = weather?.condition || 'Previsão local';
  const temp = weatherTemperatureText(weather?.temperature);
  const rain = Number.isFinite(Number(weather?.rainChance)) ? `${Math.round(Number(weather?.rainChance))}% chuva` : 'Chuva a confirmar';
  const wind = Number.isFinite(Number(weather?.wind)) ? `vento ${Math.round(Number(weather?.wind))} km/h` : 'vento a confirmar';
  return <div className="cz-layover-weather-badge" onClick={(click) => click.stopPropagation()}>
    <CloudSun size={16}/>
    <span><strong>{temp} · {condition}</strong><small>{city(airport)} · {rain} · {wind}</small></span>
  </div>;
}

function RosterEventChips({ event }: { event: ZeroLeg }) {
  if (event.canonical?.kind === 'journey-rest') {
    return <div className="cz-roster-linked-chips" onClick={(click) => click.stopPropagation()}><span><Moon size={14}/> {event.subtitle}</span><span>Não é programação operacional</span></div>;
  }
  const presentation = event.presentation === 'Conexão/Solo' ? event.departure : event.presentation;
  const isStay = event.kind === 'stay' || Boolean(event.hotel);
  return <div className="cz-roster-linked-chips" onClick={(click) => click.stopPropagation()}>
    <span><Clock size={14}/> Apresentação {safe(presentation, 'A confirmar')}</span>
    {isStay && <span><Hotel size={14}/> {safe(event.hotel, `Hotel em ${city(event.destination || event.origin)}`)}</span>}
    <span><CloudSun size={14}/> {compactWeatherLine(event)}</span>
    {event.kind === 'flight' && <span><Radar size={14}/> Alertas até pouso</span>}
  </div>;
}
function RosterInlineWeatherBlock({ event }: { event: ZeroLeg }) {
  const isFlight = event.kind === 'flight';
  const cityTarget = city(event.destination || event.origin);
  return <section className="cz-weather-inline">
    <header><CloudSun/><strong>{isFlight ? 'Meteorologia do voo' : 'Meteorologia do pernoite'}</strong><span>{cityTarget}</span></header>
    {isFlight ? <div className="cz-weather-metar-grid">
      <article><small>Origem · METAR</small><strong>{airportIcao(event.origin)}</strong><p>{weatherStoredReport(event.origin, 'metar')}</p></article>
      <article><small>Destino · TAF chegada</small><strong>{airportIcao(event.destination)}</strong><p>{weatherStoredReport(event.destination, 'taf')}</p></article>
    </div> : <div className="cz-weather-metar-grid">
      <article><small>Hotel/pernoite</small><strong>{safe(event.hotel, cityTarget)}</strong><p>Previsão local, chuva, vento e temperatura para descanso, deslocamento e apresentação.</p></article>
      <article><small>Apresentação</small><strong>{safe(event.presentation, 'A confirmar')}</strong><p>Use o Gerenciador de Apresentação para ajustar hotel, horário e padrão aprendido.</p></article>
    </div>}
    <footer><span>Notifica piora somente em novo METAR ou SPECI até o pouso.</span></footer>
  </section>;
}
function timelineStateClass(event: ZeroLeg): string {
  const now = new Date().getTime();
  const start = eventStartDateTime(event).getTime();
  const end = eventEndDateTime(event).getTime();
  if (now >= start && now <= end) return 'now';
  if (start > now) return 'future';
  return 'past';
}
function homeAllowancePayment(sources: readonly CrewRoster[], now: Date) {
  const evidence = aggregateAllowanceEvidence(sources.map(roster => financeSnapshot(roster)));
  const months = sources.map(roster => `${roster.year}-${String(roster.month).padStart(2,'0')}`);
  return nextAllowancePayment(evidence.rows,evidence.unclassifiedItems,months,now,nominalFinancialDays(sources),sources);
}
const FINANCIAL_CACHE_BUILD=import.meta.env.VITE_CREWCHECK_BUILD_COMMIT||'local';
const financialCalculationCache=createFinancialCalculationCache();
function financeSnapshot(roster: CrewRoster, salaryScope = 'forecast') {
  const fence=captureAuthSession();
  const calculate=()=>{
    const events=buildLegs(roster);
    const {dsr,gross:_gross,net:_net,...salary}=calculateSalary(events,roster,salaryScope);
    // Cache only observed monetary inputs; never persist an ephemeral DSR receipt/fence.
    const dsrParts=dsr.components.map(component=>({key:component.key,amount:component.amountMinor===null?null:component.amountMinor/100,complete:component.amountMinor!==null,knownAmount:(dsr.observedParts.find(part=>part.key===component.key)?.amountMinor??null)===null?null:dsr.observedParts.find(part=>part.key===component.key)!.amountMinor!/100}));
    return {perdiem:calculatePerDiem(events,roster),salary,dsrParts};
  };
  const context=()=>{
    const user=getStoredUser(),token=getToken(),owner=financialRateOwner()||'';
    if(!fence.isCurrent()||!owner||!token||['guest','visitor'].includes(user?.role||''))return null;
    const inputs:Record<string,string|null>={};
    for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key&&/^crewcheck_(financial_|personal_allowance_|act_|salary_|perdiem_|fx_|profile_rank|local_holiday_dates|instructor)/.test(key)&&!key.startsWith('crewcheck_financial_calculation_cache_'))inputs[key]=localStorage.getItem(key);}
    return {owner,session:owner+':'+token,period:`${roster.year}-${String(roster.month).padStart(2,'0')}`,scope:salaryScope,
      version:FINANCIAL_CACHE_BUILD,
      signature:financialInputSignature({roster,inputs,profile:{id:user?.id,email:user?.email,name:user?.name,role:user?.role},day:rosterOperationalIso(new Date())})};
  };
  let initial:ReturnType<typeof context>=null;try{initial=context();}catch{}
  // Unavailable storage/identity cannot make caching a prerequisite for the existing calculator.
  if(!initial){const events=buildLegs(roster);return {roster,perdiem:calculatePerDiem(events,roster),salary:calculateSalary(events,roster,salaryScope)};}
  let first=true;const currentContext=()=>{if(first){first=false;return initial;}return context();};
  let cacheStorage:Storage|undefined;try{if(!['local','unknown'].includes(FINANCIAL_CACHE_BUILD))cacheStorage=localStorage;}catch{}
  const cached=financialCalculationCache.read(currentContext,calculate,cacheStorage,value=>Boolean(value&&Array.isArray(value.perdiem?.rows)&&Array.isArray(value.perdiem?.monthlyRows)&&value.perdiem?.nativeSummary&&Array.isArray(value.salary?.rows)&&value.salary?.config&&Array.isArray(value.dsrParts)&&value.dsrParts.length===7));
  if(cached.state==='changed'||!fence.isCurrent())throw Error('FINANCIAL_CALCULATION_CONTEXT_CHANGED');
  const assertSource=()=>{let next:ReturnType<typeof context>=null;try{next=context();}catch{}if(!next||next.signature!==initial.signature||next.owner!==initial.owner||next.session!==initial.session||!fence.isCurrent()){invalidateSalaryDsrReceipt(initial.owner,initial.period,salaryScope);throw Error('FINANCIAL_CALCULATION_CONTEXT_CHANGED');}return next;};
  const current=assertSource(),month=`${roster.year}-${String(roster.month).padStart(2,'0')}`,owner=financialRateOwner()||'';
  const receipt=salaryDsrReceipt(owner,month,'cached-calculation:v1:'+(current?.signature||''),fence,salaryScope);
  const dsr=consumeSalaryDsr({ownerId:owner,month,receipt,parts:cached.value.dsrParts,context:fence.isCurrent()?confirmedPayrollDsrContext(month):null,isCurrent:fence.isCurrent});
  const gross=dsr.current&&dsr.composition.grossMinor!==null?dsr.composition.grossMinor/100:NaN;
  const net=salaryDisplaySummary('net',Number.isFinite(gross)?gross:null,Number.isFinite(gross),[month],[readMonthlyFinancialSettings(month)]).amount??NaN;
  assertSource();
  return {roster,perdiem:cached.value.perdiem,salary:{...cached.value.salary,dsr,gross,net}};
}
function notifyCrewCheck(title: string, body: string, displayDetail = body) {
  const reminder = /despertador|soneca/i.test(title);
  const lower = `${title} ${body}`.toLowerCase();
  const category = /portão|portao|gate/.test(lower)
    ? 'gate'
    : /metar|speci|meteorologia|tempo/.test(lower)
      ? 'weather'
      : /rota|trânsito|transito|trajeto|bloqueio/.test(lower)
        ? 'traffic'
        : reminder
          ? 'wakeup'
          : 'general';
  const action = category === 'gate'
    ? { label: 'Abrir Radar', view: 'radar' }
    : category === 'weather'
      ? { label: 'Ver tempo', view: 'weather' }
      : category === 'traffic'
        ? { label: 'Ver saída', view: 'departure' }
        : reminder
          ? { label: 'Ver despertador', view: 'wakeup' }
          : undefined;
  publishCrewCheckNotice({
    id: `local:${title}:${body}`,
    dedupeKey: `local:${title}:${body}`,
    category,
    tone: reminder ? 'lembrete' : 'atencao',
    priority: 'alta',
    title,
    detail: displayDetail,
    // Preserve existing dispositions/dedupe when only weather presentation changes.
    ...(displayDetail !== body ? { review: { occurrence: alertDigest(['notice', `local:${title}:${body}`]), version: alertDigest([`local:${title}:${body}`, body]) } } : {}),
    pulseCooldownMs: 60_000,
    systemNotification: 'background',
    notificationTag: `crewcheck:${title}`,
    notificationCooldownMs: 5 * 60_000,
    action,
  });
}
function weatherEventWindow(event: ZeroLeg, role: 'origin' | 'destination', now: number) {
  if (!event || event.placeholder || event.kind !== 'flight' || event.canonical?.kind !== 'flight') return { eligible: false };
  const publishedClock = (value?: string) => {
    const match = String(value || '').trim().match(/^(\d{1,2})[:hH](\d{2})(?:\s*(?:\+1|\(\+1\)))?$/);
    return Boolean(match && ((Number(match[1]) < 24 && Number(match[2]) < 60) || (Number(match[1]) === 24 && Number(match[2]) === 0)));
  };
  if (!publishedClock(event.canonical.leg?.departureTime) || !publishedClock(event.canonical.leg?.arrivalTime)) return { eligible: false };
  // A roster whose clock the source did not prove: the window only counts when it is
  // open under every reading of the printed times, and never around an unproven endpoint.
  const { clockUnproven, localReading } = event.canonical;
  if (clockUnproven?.includes(role === 'origin' ? 'start' : 'end')) return { eligible: false };
  const windowOf = (reading: { startDateTime: string; endDateTime: string }) => weatherFlightWindow({ departure: reading.startDateTime, arrival: reading.endDateTime, role, now });
  if (localReading && !windowOf(localReading).eligible) return { eligible: false };
  return windowOf(event.canonical);
}

function useWeatherLandingMonitor(event: ZeroLeg) {
  useEffect(() => {
    if (!event || event.placeholder || event.kind !== 'flight') return;
    if (storage.get('crewcheck_weather_landing_alerts', '1') === '0') return;
    const airport = String(event.destination || '').toUpperCase();
    if (!airport) return;
    const signatureKey = `crewcheck_weather_signature_${airport}_${event.id}`;
    const check = () => {
      if (!weatherEventWindow(event, 'destination', Date.now()).eligible) return;
      // Legacy raw-only cache has no source/observation proof; never alert from it.
      let report: any;
      try { report = JSON.parse(storage.get(`crewcheck_latest_weather_report_${airport}`, 'null')); } catch { return; }
      if (!evaluateWeatherObservation({ report, station: airportIcao(airport), now: Date.now() }).accepted) return;
      const upper = String(report.raw || '').toUpperCase();
      if (!upper.startsWith('METAR') && !upper.startsWith('SPECI')) return;
      const signature = `${airport}|${upper}`;
      const previous = storage.get(signatureKey, '');
      if (previous && previous !== signature && weatherLooksWorse(upper)) {
        notifyCrewCheck('Meteorologia mudou', `${airport}: novo ${upper.startsWith('SPECI') ? 'SPECI' : 'METAR'} com atenção operacional até o pouso.`, `${airport} · ${formatWeatherNoticeDetails({ raw: upper, station: airportIcao(airport) })}`);
      }
      storage.set(signatureKey, signature);
    };
    if (weatherEventWindow(event, 'destination', Date.now()).eligible) {
      try { navigator.geolocation?.getCurrentPosition((pos) => storage.set('crewcheck_last_geo', `${pos.coords.latitude},${pos.coords.longitude}`), () => {}, { enableHighAccuracy: false, timeout: 2500 }); } catch {}
    }
    check();
    const timer = window.setInterval(check, 60000);
    return () => window.clearInterval(timer);
  }, [event?.id, event?.destination, event?.kind, event?.canonical?.startDateTime, event?.canonical?.endDateTime]);
}


function useOperationalRadarPulse(events: ZeroLeg[]) {
  useEffect(() => {
    let alive = true;
    let lastTargetId = '';
    const check = () => {
      // Keep the active flight and the boarding card current within the SAME
      // budget: at most one fetch per existing five-minute check, never two.
      const targets: ZeroLeg[] = [];
      for (const event of [selectNextFlight(events), nextRealFlight(events)]) {
        if (event && !event.placeholder && event.kind === 'flight' && /\d/.test(String(event.flightNumber || '')) && !targets.some(target => target.id === event.id)) targets.push(event);
      }
      const previous = targets.findIndex(event => event.id === lastTargetId);
      for (let step = 1; step <= targets.length; step += 1) {
        const event = targets[(previous + step) % targets.length];
        const cached = readRadarSnapshot(event);
        if (cached?.updatedAt && Date.now() - cached.updatedAt < RADAR_CARD_REFRESH_MS) continue;
        lastTargetId = event.id;
        fetchRadarSnapshot(event, false).catch(() => undefined);
        break;
      }
    };
    check();
    const timer = window.setInterval(() => { if (alive) check(); }, RADAR_CARD_REFRESH_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [events]);
}

/** Last flight whose published arrival has passed while its destination window is
 * still open. A late flight is still airborne then, but the roster selection has
 * already moved on, so its destination would silently stop being watched. */
function weatherArrivalTail(events: readonly ZeroLeg[], now: number): ZeroLeg | null {
  let tail: ZeroLeg | null = null, latest = -Infinity;
  for (const event of events) {
    const arrival = Date.parse(event?.canonical?.endDateTime || '');
    if (!(arrival < now) || arrival <= latest || !weatherEventWindow(event, 'destination', now).eligible) continue;
    tail = event; latest = arrival;
  }
  return tail;
}

function useOperationalWeatherPulse(selected: ZeroLeg, events: readonly ZeroLeg[] = []) {
  const roster = useRef(events);
  roster.current = events;
  const tailId = weatherArrivalTail(events, Date.now())?.id || '';
  useEffect(() => {
    const selectedIsFlight = Boolean(selected && !selected.placeholder && selected.kind === 'flight');
    if (!selectedIsFlight && !roster.current.length) return;
    // Selected flight first: an airport it already covers is never watched twice.
    // Read on every use: turning the notice off also stops the timer and an answer on its way.
    const eligibleTargets = () => {
      if (storage.get('crewcheck_weather_hourly', '1') === '0') return [];
      const now = Date.now();
      const tail = weatherArrivalTail(roster.current, now);
      const targets = [
        ...(selectedIsFlight ? [{ event: selected, airport: selected.origin, role: 'origin' as const }, { event: selected, airport: selected.destination, role: 'destination' as const }] : []),
        ...(tail && tail.id !== selected?.id ? [{ event: tail, airport: tail.destination, role: 'destination' as const }] : []),
      ];
      const seen = new Set<string>();
      return targets.flatMap(target => {
        const airport = String(target.airport || '').trim().toUpperCase();
        if (!airport || seen.has(airport) || !weatherEventWindow(target.event, target.role, now).eligible) return [];
        seen.add(airport);
        return [{ event: target.event, airport }];
      });
    };

    let alive = true;
    const check = async () => {
      try {
        if (!alive) return;
        const requested = eligibleTargets();
        const airports = requested.map(target => target.airport);
        if (!airports.length) return;
        const response = await fetch(`/api/aviation-weather?airports=${encodeURIComponent(airports.join(','))}&type=all&view=decoded&v=1393`, { cache: 'no-store' });
        const payload = await response.json().catch(() => null);
        if (!alive || !payload?.stations) return;

        for (const { event, airport } of requested) {
          // The answer may arrive after the window closed or the flight changed.
          if (!eligibleTargets().some(target => target.airport === airport && target.event.id === event.id)) continue;
          const station = payload.stations?.[airport];
          const severity = Number(station?.monitoring?.severity || 0);
          if (!station || !Number.isInteger(severity) || severity < 2 || severity > 3) continue;
          const observation = evaluateWeatherObservation({ report: { ok: station.available?.metar === true, official: station.official?.metar === true, provider: station.provider?.metar, station: station.icao, raw: station.metar, observedAt: station.observedAt?.metar }, station: airportIcao(airport), now: Date.now() });
          if (!observation.accepted) continue;
          const hazards = Array.isArray(station.monitoring?.hazards) ? station.monitoring.hazards : [];
          const hazardText = hazards.map((item: any) => String(item?.label || item?.code || '').trim()).filter(Boolean).slice(0, 3).join(' · ');
          const signature = [severity, station.metar || '', hazardText].join('|');
          const signatureKey = (flight: ZeroLeg) => `crewcheck_weather_pulse_signature_${flight.id}_${airport}`;
          // On a connection two flights share this airport: the same report is shown once, a new one still shows.
          const sharing = roster.current.filter(flight => [flight?.origin, flight?.destination].some(code => String(code || '').trim().toUpperCase() === airport));
          const alreadyShown = [event, ...sharing].some(flight => storage.get(signatureKey(flight), '') === signature);
          storage.set(signatureKey(event), signature);
          if (alreadyShown) continue;

          publishCrewCheckNotice({
            id: `weather:${event.id}:${airport}:${signature}`,
            dedupeKey: `weather:${event.id}:${airport}:${signature}`,
            category: 'weather',
            tone: severity >= 3 ? 'erro' : 'atencao',
            priority: severity >= 3 ? 'critica' : 'alta',
            title: severity >= 3 ? `Meteorologia crítica · ${airport}` : `Meteorologia requer atenção · ${airport}`,
            detail: formatWeatherNoticeDetails({ raw: station.metar, observedAt: station.observedAt?.metar, station: station.icao || airportIcao(airport) }),
            // Copy-only patch: keep the pre-existing review identity, including old dismissals.
            review: { occurrence: alertDigest(['notice', `weather:${event.id}:${airport}:${signature}`]), version: alertDigest([`weather:${event.id}:${airport}:${signature}`, hazardText || `${event.flightNumber || 'Próximo voo'} · METAR/TAF com critério operacional relevante.`]) },
            pulseCooldownMs: 10 * 60_000,
            systemNotification: 'background',
            notificationTag: `crewcheck:weather:${event.id}:${airport}`,
            notificationCooldownMs: 15 * 60_000,
            action: { label: 'Ver meteorologia', view: 'weather', context: { programId: event.id, dateEpochMs: Date.parse(event.canonical?.startDateTime || ''), journeyId: event.canonical?.journeyId, flightKey: event.flightNumber, airportCode: airport } },
          });
        }
      } catch {
        // Alert monitoring is auxiliary; never block roster rendering.
      }
    };

    void check();
    const timer = window.setInterval(() => { void check(); }, 60 * 60_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [selected?.id, selected?.kind, selected?.placeholder, selected?.flightNumber, selected?.origin, selected?.destination, selected?.canonical?.startDateTime, selected?.canonical?.endDateTime, tailId]);
}

function Roster({ roster, events, setView }: { roster: CrewRoster; events: ZeroLeg[]; setView: (v: ZeroView) => void }) {
  const privacy = useFinancialPrivacy();
  const moneyBRL = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? privacy.amount(`R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`) : 'Não calculável';
  const normalizedRoster = normalizeRosterDays(roster);
  const days = Array.isArray(normalizedRoster.days) ? normalizedRoster.days : [];
  const groupedEvents = days
    .map((day) => ({ day, events: events.filter((event) => event.day.date === day.date) }))
    .filter((group) => group.events.length);
  const first = currentDayAnchor(events);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const hasRoster = days.length > 0;
  const finance = financeSnapshot(normalizedRoster);
  const todayKey = todayRosterKey();
  const todayGroup = groupedEvents.find((group) => dateChip(parseDate(group.day)) === todayKey);
  // #560: quem chegou por "Ver Escala" trouxe a data da programação exibida. O
  // repasse é de uma leitura só, então abrir a escala pelo rodapé ou pelo menu
  // não herda o foco de uma navegação anterior.
  useEffect(() => {
    if (peekAlertRosterContext('roster')?.sourceView === 'alerts') return;
    const focus = consumePendingRosterFocus();
    if (!focus) return;
    const key = dateChip(focus);
    const group = groupedEvents.find((item) => dateChip(parseDate(item.day)) === key);
    const target = group?.events?.[0];
    if (target) {
      setExpandedId(target.id);
    } else {
      // Dia publicado sem programação. O pedido continua sendo honrado: a escala
      // rola até a data pedida — a seção "Todos os dias publicados" ancora todos
      // os dias, inclusive os vazios — e o aviso explica por que não há evento
      // para expandir. Avisar e parar no topo deixaria o pedido pela metade.
      toast.info(`Sem programação publicada em ${pad2(focus.getDate())}/${pad2(focus.getMonth() + 1)} nesta escala.`);
    }
    requestAnimationFrame(() => document.querySelector(`[data-roster-day="${key}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, []);

  function focusAlertDate(date: string) {
    const group = groupedEvents.find(item => item.day.date === date);
    setExpandedId(group?.events[0]?.id || null);
    const day = days.find(item => item.date === date);
    if (day) requestAnimationFrame(() => document.querySelector(`[data-roster-day="${dateChip(parseDate(day))}"]`)?.scrollIntoView({ block: 'start' }));
  }

  function openToday() {
    const firstToday = todayGroup?.events?.[0];
    if (!firstToday) {
      toast.info('Não há programação publicada para hoje nesta escala.');
      return;
    }
    setExpandedId(firstToday.id);
    requestAnimationFrame(() => document.querySelector(`[data-roster-day="${todayKey}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  return <><Brand back/><AlertRosterNavigation roster={roster} onFocus={focusAlertDate}/><section className="cz-panel-head"><h1>Escala completa</h1><p>{safe(roster.crewName, 'Tripulante')} · {hasRoster ? monthLong(normalizedRoster) : 'sem escala real'} · Base {safe(roster.base, '—')}</p></section>{hasRoster ? <><section className="cz-roster-date"><span>{weekday(first.date)}</span><strong>{pad2(first.date.getDate())}</strong><em>{new Intl.DateTimeFormat('pt-BR',{month:'short'}).format(first.date).replace('.','').toUpperCase()}</em><b>{first.date.toDateString() === new Date().toDateString() ? 'Hoje' : 'Próximo evento'}</b></section><FinancialPrivacyToggle/><section className="cz-money-row"><div><CalendarDays/><span>Dias</span><strong>{days.length}</strong></div><div><Plane/><span>Voos</span><strong>{events.filter(e => e.kind === 'flight').length}</strong></div><div onClick={() => setView('perdiem')}><BriefcaseBusiness/><span>Diárias</span><strong>{privacy.text(!finance.perdiem.nativeSummary.complete ? finance.perdiem.currencySummary : finance.perdiem.currencyCount > 1 ? finance.perdiem.currencyCount + ' moedas' : finance.perdiem.currencySummary)}</strong></div><div onClick={() => setView('salary')}><DollarSign/><span>Salário</span><strong>{moneyBRL(finance.salary.gross)}</strong></div></section><section className="cz-roster-actions"><button onClick={openToday}><CalendarDays/> Hoje</button><button onClick={() => setView('compare')}><GitCompareArrows/> Comparar</button><button onClick={() => setView('import')}><Upload/> Importar PDF</button><button onClick={() => setView('map')}><MapIcon/> Mapa do mês</button><button onClick={() => setView('exports')}><Share2/> Exportar</button><button onClick={() => setView('calendar')}><CalendarDays/> Calendário</button></section><section className="cz-stack-list">{groupedEvents.map(({ day, events: dayEvents }) => { const d = parseDate(day); return <div className="cz-day-group cz-day-linked" data-roster-day={dateChip(d)} key={day.date}><header className="cz-day-group-head"><span className="cz-day-headline"><strong>{weekday(d)} {pad2(d.getDate())}/{pad2(d.getMonth()+1)}</strong>{' · '}{rosterDaySummary(day, dayEvents)}</span></header>{dayEvents.map(e => <div className="cz-roster-expand-wrap" key={e.id}><article className={`cz-roster-card compact ${e.kind === 'stay' ? 'stay' : ''} ${e.kind === 'flight' ? flightWorkClass(e) : ''} ${timelineStateClass(e)} ${expandedId === e.id ? 'expanded' : ''}`} onClick={() => setExpandedId(expandedId === e.id ? null : e.id)}><div className="cz-roster-main"><span className="cz-roster-icon">{e.kind === 'flight' ? <Plane/> : e.kind === 'stay' ? <Hotel/> : <BriefcaseBusiness/>}</span><div className="cz-roster-copy"><h3>{rosterEventTitle(e)}</h3><p>{rosterEventLine(e)}</p></div><ChevronDown className="cz-roster-chevron"/></div><RosterEventChips event={e}/><LayoverWeatherBadge event={e}/></article>{expandedId === e.id && <RosterInlineDetails event={e} setView={setView}/>}</div>)}</div>; })}</section><section className="cz-complete-days"><h2>Todos os dias publicados</h2>{days.map((day, index) => { const dayEvents = events.filter(e => e.day.date === day.date); const d = parseDate(day); return <article key={`${day.date}-${index}`} data-roster-day={dateChip(d)} onClick={() => dayEvents[0] && setExpandedId(expandedId === dayEvents[0].id ? null : dayEvents[0].id)}><header><strong>{weekday(d)} {pad2(d.getDate())}/{pad2(d.getMonth()+1)}</strong><span>{' · '}{rosterCodeLabel(rosterCode(day))}</span></header><p>{rosterDaySummary(day, dayEvents)}</p><small>{dayEvents.filter(e => e.kind === 'flight').length ? `Voos ${dayEvents.filter(e => e.kind === 'flight').length}` : 'Dia sem voo operacional'}</small></article>; })}</section></> : <article className="cz-empty-real"><Upload/><h2>Escala real não carregada</h2><p>Os dados fictícios foram removidos. Use o botão de importar para carregar o PDF oficial de julho e abrir os detalhes reais.</p><button onClick={() => setView('import')}>Importar escala PDF</button></article>}</>;
}

function comparisonEventSummary(event: ComparableRosterEvent | null): string {
  if (!event) return 'Não consta';
  const time = event.departure || event.arrival
    ? (event.departure || '—') + ' → ' + (event.arrival || '—')
    : 'sem horário publicado';
  if (event.kind === 'flight') {
    return (event.flightNumber || 'Voo') + ' · ' + (event.workType || 'função pendente') + ' · '
      + (event.origin || '—') + ' → ' + (event.destination || '—') + ' · ' + time;
  }
  return (event.pairingCode || event.dayType || 'Atividade') + ' · ' + time;
}

function comparisonChangeLabel(change: RosterChange): string {
  if (change.kind === 'added') return 'Adicionado';
  if (change.kind === 'removed') return 'Retirado';
  if (change.restImpact === 'lost') return 'Folga retirada';
  if (change.restImpact === 'gained') return 'Folga adicionada';
  return 'Alterado';
}

/** What only these days changed in the published month: the same engine, run with and without them. */
function estimateAbsence(planned: CrewRoster, executed: CrewRoster, dates: readonly string[]): AbsenceEstimate {
  const [before, after] = [planned, rosterWithExecutedDays(planned, executed, dates)].map(roster => {
    const events = buildLegs(roster), salary = calculateSalary(events, roster, 'comparison-absence'), perdiem = calculatePerDiem(events, roster);
    const known = salary.rows.filter(row => row.timeKnown && row.distanceKnown);
    const pending = salary.rows.length - known.length + salary.reserveAssessment.pendingCount + salary.standbyAssessment.pendingCount;
    return { salary, perdiem, pending, variable: known.reduce((sum, row) => sum + row.total, 0) + salary.reserveAssessment.knownAmount + salary.standbyAssessment.knownAmount };
  });
  const { config } = before.salary, delta = after.variable - before.variable;
  // Work without a time or distance is worth zero inside the engine; if these days hold any, the difference is unknown.
  const variable = config.requiresManualFunction || !before.salary.configured || before.pending !== after.pending || !Number.isFinite(delta) ? null : delta;
  const totals = [before.perdiem.nativeSummary, after.perdiem.nativeSummary], unclear = totals.some(item => item.state === 'invalid_amount') || before.perdiem.unclassifiedItems.length !== after.perdiem.unclassifiedItems.length;
  const allowances = unclear ? null : [...new Set(totals.flatMap(item => Object.keys(item.knownTotalsByCurrency)))]
    .map(currency => ({ currency, value: (totals[1].knownTotalsByCurrency[currency] || 0) - (totals[0].knownTotalsByCurrency[currency] || 0) })).filter(item => Math.abs(item.value) >= 0.005);
  return { variable, allowances, fixedDay: config.baseConfigured ? (config.basePay + config.fixedAdditions) / 30 : null };
}

/** The recap's version of the comparison below. A day one of the rosters does not bring is missing data, not a change. */
function recapMonthChange(planned: CrewRoster, executed: CrewRoster): MonthChange {
  const datesOf = (roster: CrewRoster) => new Set(comparableRosterEvents(roster).map(event => event.date));
  const before = datesOf(planned), after = datesOf(executed), period = `${planned.year}-${pad2(planned.month)}`;
  // Rosters also print days of the neighbouring months; each day is counted in its own month only.
  const both = (iso: string) => iso.startsWith(period) && before.has(iso) && after.has(iso);
  const { changes, summary } = compareRosters(planned, executed), counted = changes.filter(change => both(change.date));
  const dates = [...new Set(counted.map(change => change.date))], shown = new Set([...before].filter(both).map(iso => `${iso.slice(8)}/${iso.slice(5, 7)}`));
  const { variable, allowances } = dates.length ? estimateAbsence(planned, executed, dates) : { variable: 0, allowances: [] };
  return { period, changes: counted.length, days: dates.length, daysOffLost: summary.lostDaysOff.filter(label => shown.has(label)).length, variable, allowances };
}

function CompareRosterView({ bundle, onUpload }: { bundle: BundleState; onUpload: () => void }) {
  const privacy = useFinancialPrivacy();
  const moneyBRL = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? privacy.amount(`R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`) : 'Não calculável';
  const moneyCurrency = (value: number, currency: PerDiemCurrency) => privacy.amount(new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value));
  const [storedPlanned, setPlanned] = useState<PlannedRosterSnapshot | null>(() => loadPlannedRoster());
  const [plannedSession, setPlannedSession] = useState(() => financialRateSession());
  const liveSession = financialRateSession();
  const planned = plannedSession && plannedSession === liveSession && isCurrentPlannedRoster(storedPlanned) ? storedPlanned : null;
  const [filter, setFilter] = useState<'all' | 'financial' | 'days_off'>('all');
  const [freeDayDelay, setFreeDayDelay] = useState(() => readNumberSetting('crewcheck_free_day_delay_hours', 0));
  const [exceptionalNeed, setExceptionalNeed] = useState(() => storage.get('crewcheck_free_day_exceptional_need', '0') === '1');
  useEffect(() => {
    const sync = () => {
      setPlannedSession(financialRateSession());
      setPlanned(loadPlannedRoster());
      setFilter('all');
    };
    const onStorage = (event: StorageEvent) => {
      if (!event.key || ['crewcheck_auth_user', 'crewcheck_auth_token'].includes(event.key) || event.key.startsWith('crewcheck_planned_roster_snapshot_v2:')) sync();
    };
    for (const name of ['crewcheck:auth-changed', 'crewcheck:auth-expired', 'crewcheck:planned-roster-updated']) window.addEventListener(name, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      for (const name of ['crewcheck:auth-changed', 'crewcheck:auth-expired', 'crewcheck:planned-roster-updated']) window.removeEventListener(name, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  const hasCurrent = Array.isArray(bundle.roster.days) && bundle.roster.days.length > 0;
  const comparison = useMemo(
    () => planned && hasCurrent ? compareRosters(planned.roster, bundle.roster) : null,
    [planned, bundle.roster, hasCurrent]
  );
  const financial = useMemo(() => {
    if (!planned || !comparison?.summary.periodMatches) return null;
    const before = financeSnapshot(planned.roster,'comparison-before');
    const after = financeSnapshot(bundle.roster,'comparison-after');
    const beforeVariable = before.salary.production + before.salary.reserve + before.salary.standby
      + before.salary.chief + before.salary.instructorPay;
    const afterVariable = after.salary.production + after.salary.reserve + after.salary.standby
      + after.salary.chief + after.salary.instructorPay;
    const perDiemDelta = nativeForecastDelta(before.perdiem.nativeSummary, after.perdiem.nativeSummary);
    const salaryReady = before.salary.dsr.inventoryComplete && after.salary.dsr.inventoryComplete
      && before.salary.configured && after.salary.configured
      && !before.salary.config.requiresManualFunction && !after.salary.config.requiresManualFunction
      && Number.isFinite(beforeVariable) && Number.isFinite(afterVariable)
      && [...(before.salary.rows || []), ...(after.salary.rows || [])].every(row => row.timeKnown === true && row.distanceKnown === true && Number.isFinite(row.total));
    // Name what is missing in each roster; the amount itself stays withheld.
    const pendingFor = (name: string, salary: typeof before.salary) => {
      const rows = salary.rows || [];
      const missing = [
        ...(!salary.configured || salary.config.requiresManualFunction ? ['função ou tarifa'] : []),
        ...(rows.some(row => row.timeKnown !== true) ? ['horário de voo'] : []),
        ...(rows.some(row => row.distanceKnown !== true) ? ['distância de trecho'] : []),
        ...(!salary.dsr.inventoryComplete ? ['dias ou atividades do mês'] : []),
      ];
      return missing.length ? [`${name}: ${missing.join(', ')}`] : [];
    };
    const salaryPending = salaryReady ? [] : [...pendingFor('Publicada', before.salary), ...pendingFor('Executada', after.salary)];
    if (!salaryReady && !salaryPending.length) salaryPending.push('valores das parcelas');
    return {
      salaryPending,
      variableDelta: salaryReady ? afterVariable - beforeVariable : null,
      plannedVariable: salaryReady ? beforeVariable : null,
      currentVariable: salaryReady ? afterVariable : null,
      plannedGuaranteeReview: salaryReady ? afterVariable + 0.005 < beforeVariable : null,
      perDiemDelta,
      salaryReady,
    };
  }, [planned, bundle.roster, comparison?.summary.periodMatches]);

  function markCurrentAsPlanned() {
    if (!hasCurrent) return;
    const snapshot = savePlannedRoster(bundle.roster, bundle.source, plannedSession);
    if (!snapshot) return;
    setPlanned(snapshot);
    toast.success('Escala atual marcada como publicada.');
  }

  function resetPlanned() {
    if (!window.confirm('Remover a escala publicada guardada neste dispositivo? A escala atual continuará ativa.')) return;
    if (!clearPlannedRoster(plannedSession)) return;
    setPlanned(null);
    toast.success('Escala publicada removida.');
  }

  if (!liveSession) return <><Brand back/><section className="cz-empty-real"><h2>Acesse sua conta para comparar escalas</h2></section></>;

  if (!hasCurrent) {
    return <><Brand back/><section className="cz-panel-head"><h1>Publicada x executada</h1><p>A primeira escala do mês é a publicada. As próximas são a executada.</p></section><article className="cz-empty-real"><GitCompareArrows/><h2>Importe a primeira escala</h2><p>Ela fica guardada como a escala publicada do mês.</p><button onClick={onUpload}>Importar PDF</button></article></>;
  }

  if (!planned) {
    return <><Brand back/><section className="cz-panel-head"><h1>Publicada x executada</h1><p>A primeira escala importada do mês fica guardada como publicada.</p></section><section className="cz-toolbox"><h2>Definir a escala publicada</h2><p>A escala ativa {rosterPeriodLabel(bundle.roster)} será a publicada. A próxima importação do mês entra como executada, com as mudanças.</p><div className="cz-tool-actions"><button onClick={markCurrentAsPlanned}><Save/> Marcar atual como publicada</button><button onClick={onUpload}><Upload/> Importar nova versão</button></div></section></>;
  }

  const filteredChanges = (comparison?.changes || []).filter((change) => {
    if (filter === 'financial') return change.affectsPay;
    if (filter === 'days_off') return change.restImpact !== 'none';
    return true;
  });
  const capturedDate = new Date(planned.capturedAt);
  const capturedAt = Number.isFinite(capturedDate.getTime())
    ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(capturedDate)
    : 'data não informada';
  const perDiemDeltaText = !financial || financial.perDiemDelta === null ? 'Não calculável' : financial.perDiemDelta.length
    ? financial.perDiemDelta.map((item) => moneyCurrency(item.value, item.currency as PerDiemCurrency)).join(' · ')
    : 'Sem diferença';
  const freeDayIndemnity = freeDayPostponementIndemnity(freeDayDelay, exceptionalNeed);

  return <><Brand back/>
    <section className="cz-panel-head">
      <h1>Publicada x executada</h1><FinancialPrivacyToggle/>
      <p>{comparison?.currentPeriod || '—'}</p>
    </section>
    {!comparison?.summary.periodMatches && <section className="cz-toolbox cz-compare-warning">
      <h2>Períodos diferentes</h2>
      <p>A referência é {comparison?.plannedPeriod}; a escala ativa é {comparison?.currentPeriod}. O CrewCheck não cruza meses diferentes para evitar alertas e valores incorretos.</p>
      <div className="cz-tool-actions"><button onClick={markCurrentAsPlanned}><Save/> Usar a atual como publicada</button><button onClick={onUpload}><Upload/> Importar outra versão</button><button onClick={resetPlanned}><RotateCcw/> Remover referência</button></div>
    </section>}
    {comparison?.summary.periodMatches && <>
      <section className="cz-compare-source">
        <div><span>Publicada</span><strong>{planned.source}</strong><small>Guardada em {capturedAt}</small></div>
        <GitCompareArrows/>
        <div><span>Executada</span><strong>{comparison.summary.unchanged ? 'Sem mudanças até agora' : bundle.source}</strong><small>{comparison.summary.unchanged ? 'Importe a escala atualizada do mês' : 'Última importação do mês'}</small></div>
      </section>
      <section className="cz-finance-grid cz-compare-kpis">
        <KpiCard icon={CalendarDays} title="Dias alterados" value={String(comparison.summary.changedDays)} detail={comparison.summary.unchanged ? 'Nenhuma diferença' : 'no período comparado'}/>
        <KpiCard icon={Plane} title="Incluídos / retirados" value={comparison.summary.addedEvents + ' / ' + comparison.summary.removedEvents} detail={comparison.summary.changedEvents + ' evento(s) alterado(s)'}/>
        <KpiCard icon={Clock} title="Horários" value={String(comparison.summary.timeChanges)} detail={comparison.summary.routeChanges + ' mudança(s) de rota'}/>
        <KpiCard icon={DollarSign} title="Revisar valores" value={String(comparison.summary.financialReviewCount)} detail={comparison.summary.workTypeChanges + ' mudança(s) OP/PS'}/>
      </section>
      {(comparison.summary.lostDaysOff.length > 0 || comparison.summary.gainedDaysOff.length > 0) && <section className="cz-compare-days-off">
        {comparison.summary.lostDaysOff.length > 0 && <p className="lost"><AlertTriangle/><span><strong>Folgas retiradas</strong>{comparison.summary.lostDaysOff.join(' · ')}</span></p>}
        {comparison.summary.gainedDaysOff.length > 0 && <p className="gained"><ShieldCheck/><span><strong>Folgas adicionadas</strong>{comparison.summary.gainedDaysOff.join(' · ')}</span></p>}
      </section>}
      <section className="cz-finance-table cz-compare-financial">
        <h2>Possível impacto financeiro</h2>
        <div className="cz-finance-row"><span>Parcela variável</span><strong>Diferença prevista</strong><small data-comparison-pending={financial?.salaryPending.length || undefined}>{financial?.salaryPending.length ? 'Falta conferir · ' + financial.salaryPending.join(' · ') : 'KM diurno/noturno, reserva, sobreaviso e adicionais com as regras atuais'}</small><b>{financial?.salaryReady ? moneyBRL(financial.variableDelta) : 'Não calculável'}</b></div>
        <div className="cz-finance-row"><span>Garantia da publicada</span><strong>{!financial?.salaryReady ? 'Comparação financeira pendente' : financial.plannedGuaranteeReview ? 'Revisão necessária' : 'Sem redução detectada'}</strong><small>Quando a perda decorrer de motivo alheio ao tripulante e não houver programação equivalente, conferir o piso variável da escala inicialmente publicada</small><b>{financial?.plannedGuaranteeReview ? moneyBRL(financial.plannedVariable) : '—'}</b></div>
        <div className="cz-finance-row"><span>Diárias</span><strong>Diferença por moeda</strong><small>Sem somar moedas diferentes e sem presumir câmbio</small><b>{perDiemDeltaText}</b></div>
        <div className="cz-finance-row"><span>Início da folga</span><strong>{freeDayDelay.toFixed(2).replace('.', ',')} h de postergação</strong><small>{exceptionalNeed ? 'Exceção operacional comprovada: limite de 12 h' : 'Regra geral do ACT: acima de 4 h'} · uma indenização por sequência agrupada</small><b>{moneyBRL(freeDayIndemnity)}</b></div>
      </section>
      <AbsenceImpact planned={planned.roster} executed={bundle.roster} estimate={dates => estimateAbsence(planned.roster, bundle.roster, dates)}/>
      <section className="cz-toolbox">
        <h2>Conferir postergação/inversão de folga</h2>
        <p>Informe o atraso efetivo entre o início publicado e o início realizado da folga. O modo excepcional só deve ser marcado quando houver a hipótese do ACT documentada; falha administrativa comum não entra nessa exceção.</p>
        <div className="cz-form-grid">
          <label><span>Atraso do início da folga (horas)</span><input type="number" min="0" step="0.01" value={freeDayDelay} onChange={(event) => { const value = Math.max(0, Number(event.target.value) || 0); setFreeDayDelay(value); storage.set('crewcheck_free_day_delay_hours', String(value)); }}/></label>
          <label><span>Hipótese excepcional comprovada</span><select value={exceptionalNeed ? '1' : '0'} onChange={(event) => { const value = event.target.value === '1'; setExceptionalNeed(value); storage.set('crewcheck_free_day_exceptional_need', value ? '1' : '0'); }}><option value="0">Não — limite 4 h</option><option value="1">Sim — limite 12 h</option></select></label>
        </div>
      </section>
      <div className="cz-compare-tabs" role="tablist" aria-label="Filtrar alterações">
        <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>Todas</button>
        <button className={filter === 'financial' ? 'active' : ''} onClick={() => setFilter('financial')}>Revisar valores</button>
        <button className={filter === 'days_off' ? 'active' : ''} onClick={() => setFilter('days_off')}>Folgas</button>
      </div>
      <section className="cz-compare-list">
        {filteredChanges.map((change) => <article className={'cz-compare-change ' + change.kind + (change.restImpact === 'lost' ? ' lost-rest' : '')} key={change.id}>
          <header><span>{change.dateLabel}</span><strong>{change.title}</strong><em>{comparisonChangeLabel(change)}</em></header>
          <p>{change.descriptions.join(' · ')}</p>
          <div><span><b>Publicada</b>{comparisonEventSummary(change.planned)}</span><span><b>Executada</b>{comparisonEventSummary(change.current)}</span></div>
          {change.affectsPay && <small><DollarSign/> Conferir salário, produtividade ou diária</small>}
        </article>)}
        {!filteredChanges.length && <article className="cz-empty-real"><ShieldCheck/><h2>{comparison.summary.unchanged ? 'Escalas idênticas' : 'Nada neste filtro'}</h2><p>{comparison.summary.unchanged ? 'A executada está igual à publicada.' : 'As diferenças existem, mas não pertencem ao filtro selecionado.'}</p></article>}
      </section>
      <section className="cz-toolbox">
        <h2>Ações</h2>

        <div className="cz-tool-actions"><button onClick={onUpload}><Upload/> Importar nova versão</button><button onClick={markCurrentAsPlanned}><Save/> Usar a atual como publicada</button><button onClick={resetPlanned}><RotateCcw/> Remover referência</button></div>
      </section>
    </>}
  </>;
}

function Alerts({ compliance }: { compliance: ComplianceResult | null }) {
  const [dispositionRevision, setDispositionRevision] = useState(0);
  const dispositions = useMemo(() => loadComplianceAlertDispositions(), [dispositionRevision]);
  const source = actionableComplianceAlerts(compliance);
  const ignored = source.filter((alert) => dispositions[complianceAlertFingerprint(alert)]);
  const list = source.filter((alert) => !dispositions[complianceAlertFingerprint(alert)]).slice(0, 12);
  function ignoreAsUserScheduleChange(alert: any) {
    const next = loadComplianceAlertDispositions();
    next[complianceAlertFingerprint(alert)] = { reason: 'user_schedule_change', ignoredAt: new Date().toISOString(), alertTitle: String(alert.title || ''), alertDate: String(alert.date || '') };
    saveComplianceAlertDispositions(next);
    setDispositionRevision((value) => value + 1);
    toast.success('Alerta ocultado como alteração da sua programação.', { description: 'A análise original permanece preservada para auditoria.' });
  }
  function restoreIgnoredAlerts() {
    saveComplianceAlertDispositions({});
    setDispositionRevision((value) => value + 1);
  }
  return <><Brand back/><section className="cz-panel-head"><h1>Irregularidades e alertas</h1>{compliance?.metrics.flightHoursOriginPending && <p role="status">Origem da classificação de extra pendente. Reimporte a escala original para verificar OP/PS; o acumulado de voo operado não está confirmado.</p>}<p>RBAC 117, ACT, repouso, jornada, sobreaviso, reserva e acionamentos. Sem alertas fictícios.</p></section>{list.length ? <section className="cz-alert-stack">{list.map((a: any, idx: number) => <article className={a.severity === 'error' ? 'danger' : 'warn'} key={`${a.title}-${idx}`}><AlertTriangle/><div><h2>{a.title}</h2><p>{a.description}</p><span>{a.severity === 'error' ? 'Confirmada' : 'Atenção'}</span><b>Confiança: {a.severity === 'error' ? 'alta' : 'média'}</b>{isGroundLimitAlert(a) && <button type="button" onClick={() => ignoreAsUserScheduleChange(a)}>Ignorar — alteração da minha programação</button>}</div><ChevronRight/></article>)}</section> : <article className="cz-empty-real"><ShieldCheck/><h2>Nenhuma irregularidade confirmada</h2><p>{ignored.length ? 'Os alertas desta análise foram classificados por você como alterações da programação.' : 'Carregue a escala real para que o motor regulatório refaça a análise completa.'}</p></article>}{ignored.length > 0 && <article className="cz-alert-detail"><h2>Alterações informadas por você <b>{ignored.length}</b></h2><div><p><strong>Tratamento</strong>Esses itens ficam fora dos alertas ativos, sem apagar a análise da escala publicada.</p><p><strong>Rastreabilidade</strong>A classificação é uma preferência do usuário e não altera o motor regulatório canônico.</p></div><footer><button onClick={restoreIgnoredAlerts}><RotateCcw/> Restaurar alertas ignorados</button></footer></article>}<article className="cz-alert-detail"><h2>Detalhes regulatórios <b>{list.length ? 'Ativo' : 'Aguardando escala'}</b></h2><div><p><strong>O que o sistema avalia</strong>Jornada, repouso, madrugadas, limites, reserva, sobreaviso, acionamento, pernoite e alterações.</p><p><strong>Dados usados</strong>Somente a escala importada ou sincronizada. Dados demonstrativos foram removidos.</p></div><footer><button>Ver base regulatória</button></footer></article></>;
}
// The legacy Alerts above remains only for historical preparation anchors.
function ReviewedAlerts({ compliance, roster, onImport, onChoose }: { compliance: ComplianceResult | null; roster: CrewRoster; onImport(): void; onChoose(): void }) {
  return <AlertCenter alerts={alertRosterOwned(roster) ? actionableComplianceAlerts(compliance, true) : []} roster={roster} onImport={onImport} onChoose={onChoose} pendingAnalysis={informationalComplianceDiagnostics(compliance?.alerts)} checks={compliance?.checks}/>;
}
function routeDurationMinutes(route: RoutePreviewInfo | null): number {
  const text = String(route?.durationInTrafficText || route?.durationText || '').toLowerCase();
  const hours = Number(text.match(/(\d+(?:[.,]\d+)?)\s*h/)?.[1]?.replace(',', '.') || 0);
  const minutes = Number(text.match(/(\d+)\s*min/)?.[1] || 0);
  return Math.round(hours * 60 + minutes);
}
function eventClockDate(event: ZeroLeg, clock: string): Date {
  const match = String(clock || '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  const base = eventStartDateTime(event).getTime();
  if (!match || !Number.isFinite(base)) return new Date(NaN);
  // Unproven source clock: no time to leave, traffic monitor or notice is set from it.
  if (event.canonical && !startInBrasiliaClock(event.canonical)) return new Date(NaN);
  // canonicalRoster publishes its civil clock in UTC-03. Never reinterpret it
  // with device-local setters (or borrow a presentation from another day).
  const civilDate = new Date(base - 3 * 60 * 60_000).toISOString().slice(0, 10);
  let instant = Date.parse(`${civilDate}T${match[1].padStart(2, '0')}:${match[2]}:00-03:00`);
  if (event.kind === 'flight' && clock === event.presentation && instant > base) instant -= 24 * 60 * 60_000;
  return new Date(instant);
}

function Departure({ event }: { event: ZeroLeg }) {
  const departureModes = [
    { id: 'automatic', label: 'Automático', detail: 'Meio mais rápido', icon: Navigation },
    { id: 'car-flight', label: 'Carro + voo', detail: 'Casa até o aeroporto', icon: Car },
    { id: 'uber-flight', label: 'Uber/99 + voo', detail: 'Corrida até o aeroporto', icon: Car },
    { id: 'transit-flight', label: 'Transporte + voo', detail: 'Etapas até o aeroporto', icon: MapIcon },
    { id: 'driving', label: 'Carro', detail: 'Rota rodoviária', icon: Car },
    { id: 'uber', label: 'Uber/99', detail: 'Estimativa e chamada', icon: Car },
    { id: 'transit', label: 'Transporte público', detail: 'Itinerário detalhado', icon: MapIcon },
  ];
  const [mode, setMode] = useState(() => storage.get('crewcheck_departure_mode', 'automatic'));
  const [margin, setMargin] = useState(() => Number(storage.get('crewcheck_departure_margin', '25')) || 25);
  const [stopAlerts, setStopAlerts] = useState(() => storage.get('crewcheck_transit_stop_alerts', '0') === '1');
  const [route, setRoute] = useState<RoutePreviewInfo | null>(null);
  const [originLabel, setOriginLabel] = useState(() => eventRouteOriginLabel(event));
  if (event.placeholder) return <><Brand back/><article className="cz-empty-real"><Car/><h2>Planejador de Saída aguardando a escala</h2><p>Importe o PDF para calcular quando sair usando sua origem, apresentação, margem e trânsito ao vivo.</p></article></>;
  if (!smartDepartureEligible(event)) return <><Brand back/><article className="cz-empty-real"><Car/><h2>Esta programação não exige planejamento de saída</h2><p>Este compromisso não possui apresentação ou deslocamento operacional publicável. A próxima atividade elegível aparecerá automaticamente.</p></article></>;
  const travelMinutes = routeDurationMinutes(route);
  const presentationDate = eventClockDate(event, event.presentation);
  const leaveDate = travelMinutes && Number.isFinite(presentationDate.getTime()) ? new Date(presentationDate.getTime() - (travelMinutes + margin) * 60000) : null;
  const leaveLabel = leaveDate ? new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(leaveDate) : 'Calcular';
  const modeLabel = departureModes.find((item) => item.id === mode)?.label || 'Automático';
  function chooseMode(next: string) { setMode(next); storage.set('crewcheck_departure_mode', next); }
  function chooseMargin(next: number) { setMargin(next); storage.set('crewcheck_departure_margin', String(next)); }
  return <><Brand back/><section className="cz-departure"><section className="cc-departure-explainer"><Navigation/><div><h1>Planejador de Saída</h1><p>Combina a apresentação, o trânsito ao vivo e sua margem. Se o trânsito mudar, a hora recomendada muda também.</p></div></section><article className="cz-depart-hero"><span>HORA RECOMENDADA PARA SAIR</span><strong>{leaveLabel}</strong><em>{travelMinutes ? 'ATUALIZADA' : 'CALCULANDO ROTA'}</em><h2>{originLabel} → {event.origin}</h2><p>{modeLabel} · {travelMinutes ? `${travelMinutes} min de deslocamento` : 'aguardando trânsito'} · margem {margin} min</p></article><div className="cz-depart-kpis"><div><Navigation/>Sair às<strong>{leaveLabel}</strong></div><div><Clock/>Deslocamento<strong>{travelMinutes ? `${travelMinutes} min` : 'Calculando'}</strong></div><div><ShieldCheck/>Margem<strong>{margin} min</strong></div></div><section className="cz-toolbox"><h2>Como você vai sair</h2><p>Escolha o trajeto completo. Nos modos combinados, o trecho terrestre termina no aeroporto da programação real.</p><div className="cc-departure-mode-grid">{departureModes.map(({ id, label, detail, icon: Icon }) => <button key={id} className={mode === id ? 'active' : ''} onClick={() => chooseMode(id)}><Icon/><span><strong>{label}</strong><small>{detail}</small></span></button>)}</div>{mode.includes('transit') && <label className="cc-stop-alert"><input type="checkbox" checked={stopAlerts} onChange={(event) => { setStopAlerts(event.target.checked); storage.set('crewcheck_transit_stop_alerts', event.target.checked ? '1' : '0'); }}/><span><strong>Avisar o ponto de descida</strong><small>Notificação local; Telegram será usado quando vinculado e o navegador permitir localização em segundo plano.</small></span></label>}<div className="cz-tool-actions cz-margin-actions"><span>Margem operacional:</span>{[15, 25, 35, 45].map((value) => <button className={margin === value ? 'active' : ''} key={value} onClick={() => chooseMargin(value)}>{value} min</button>)}</div></section><GoogleMapsRoutePreview event={event} mode={mode} margin={margin} onRoute={setRoute} onOriginLabel={setOriginLabel}/></section></>;
}

function MonthlyMapView({ events, actions }: { events: ZeroLeg[]; actions: QuickActions }) {
  const data = monthlyRouteData(events);
  const destinations = monthlyMapDestinations(events);
  const currentMonth = events.find((event) => !event.placeholder)?.date || new Date();
  const query = monthlyMapQuery(destinations);
  const embedUrl = buildGoogleMapsEmbedSearchUrl(query);
  const staticMapUrl = buildGoogleStaticMonthlyMapUrl(destinations, data.segments);
  return <><Brand back/><section className="cz-panel-head"><h1>Mapa do mês</h1><p>Disponível dentro de Escala · {new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(currentMonth)} · {destinations.length} cidade(s) · {data.totalKm.toLocaleString('pt-BR')} km estimados</p></section><section className="cz-month-map-card cz-google-month-card"><header><div><strong>Destinos da escala vigente</strong><span>Cidades do mês marcadas a partir da escala importada.</span></div><MonthMapActions onOpen={() => openMonthlyGoogleMap(destinations)} onPdf={actions.sharePdf} onEmail={actions.email}/></header><div className="cz-google-map-preview cz-world-map">{staticMapUrl ? <img className="cz-static-map-img" src={staticMapUrl} alt="Mapa estático dos destinos do mês" loading="lazy"/> : embedUrl ? <iframe title="Mapa do mês pelo Google Maps" loading="lazy" src={embedUrl} referrerPolicy="no-referrer-when-downgrade"/> : <div className="cz-map-fallback"><Globe2/><strong>Mapa aguardando configuração.</strong><span>Use Abrir mapa para visualizar os destinos da escala vigente.</span></div>}</div><MonthMapCities cities={destinations.slice(0, 18).map((point) => ({ code: point.code, name: city(point.code), count: point.count }))}/>{!destinations.length && <article className="cz-empty-real"><MapIcon/><h2>Sem destinos mapeáveis</h2><p>Importe a escala oficial para exibir e compartilhar as cidades do mês.</p></article>}</section></>;
}

/** Same map as Mapa do mês, for every airport of the year. */
function yearRecapMap(airports: Array<{ code: string; count: number }>, pairs: Array<{ from: string; to: string }>) {
  const destinations = airports.flatMap(({ code, count }) => { const point = airportPoint(code); return point ? [{ ...point, count }] : []; });
  const segments = pairs.flatMap((pair) => { const from = airportPoint(pair.from), to = airportPoint(pair.to); return from && to ? [{ from, to }] : []; });
  const staticMapUrl = buildGoogleStaticMonthlyMapUrl(destinations, segments, 45);
  const embedUrl = buildGoogleMapsEmbedSearchUrl(monthlyMapQuery(destinations));
  return <div className="cz-month-map-card cz-google-month-card"><div className="cz-google-map-preview cz-world-map">{staticMapUrl ? <img className="cz-static-map-img" src={staticMapUrl} alt="Mapa das cidades do ano" loading="lazy"/> : embedUrl ? <iframe title="Mapa do ano pelo Google Maps" loading="lazy" src={embedUrl} referrerPolicy="no-referrer-when-downgrade"/> : <div className="cz-map-fallback"><Globe2/><strong>Mapa aguardando configuração.</strong></div>}</div></div>;
}
function YearRecapView({ roster, setView }: { roster: CrewRoster; setView: (view: ZeroView) => void }) {
  return <><Brand back/><section className="cz-panel-head"><h1>Retrospectiva</h1></section><YearRecap roster={roster} pointOf={airportPoint} renderMap={yearRecapMap} compareMonth={recapMonthChange} onAddRosters={() => setView('database')}/></>;
}

/** Last mark or deletion of the car, shared by every opening of the screen: an earlier answer never undoes it. */
const parkingAction = { current: 0, deleted: 0 };
function CarView({ event }: { event: ZeroLeg }) {
  const [parking, setParking] = useState<ParkingPosition | null>(() => loadCarParkingPosition());
  const [busy, setBusy] = useState(false);
  const [routeOrigin, setRouteOrigin] = useState(() => storage.get('crewcheck_last_geo', ''));
  const [details, setDetails] = useState(() => ({
    level: loadCarParkingPosition()?.level || '',
    spot: loadCarParkingPosition()?.spot || '',
    reference: loadCarParkingPosition()?.reference || loadCarParkingPosition()?.label || '',
    notes: loadCarParkingPosition()?.notes || '',
  }));
  const shown = useRef(details);

  useEffect(() => {
    const session = captureAuthSession();
    let open = true;
    const opened = parkingAction.current, latest = () => parkingAction.current === opened;
    const show = (restored: ParkingPosition) => {
      setParking(restored);
      const saved = { level: restored.level || '', spot: restored.spot || '', reference: restored.reference || restored.label || '', notes: restored.notes || '' };
      // Only the fields the person did not edit, counting the ones cleared on purpose.
      const before = shown.current, kept = (field: keyof typeof saved, now: typeof saved) => now[field] === before[field] ? saved[field] : now[field];
      setDetails(now => ({ level: kept('level', now), spot: kept('spot', now), reference: kept('reference', now), notes: kept('notes', now) }));
      shown.current = saved;
    };
    const restore = async () => { if (latest()) await getParkingPosition(latest).then((payload: any) => {
      if (!open || !latest() || !session.isCurrent()) return;
      const cloud = payload?.position;
      if (!cloud || !Number.isFinite(Number(cloud.lat)) || !Number.isFinite(Number(cloud.lng))) return;
      const restored: ParkingPosition = { ...cloud, lat: Number(cloud.lat), lng: Number(cloud.lng), savedAt: cloud.savedAt || new Date().toISOString(), localOnly: Boolean(payload.localOnly) };
      saveCarParkingPosition(restored);
      show(restored);
    }).catch(() => undefined); };
    void restore();
    // Opened before the server said whose session it is: the account's own car arrives later.
    const stop = whenAccountConfirmed(confirmedAccountId() !== null, () => open && session.isCurrent(), () => { const own = latest() ? loadCarParkingPosition() : null; if (own) show(own); void restore(); });
    return () => { open = false; stop(); };
  }, []);

  async function markCar() {
    const session = captureAuthSession();
    const before = parkingAction.current;
    setBusy(true);
    try {
      const position = await getCurrentGeoPosition();
      if (!session.isCurrent() || parkingAction.current !== before) return;
      const mine = ++parkingAction.current, latest = () => parkingAction.current === mine;
      const saved: ParkingPosition = { lat: position.lat, lng: position.lng, accuracy: position.accuracy, level: details.level.trim(), spot: details.spot.trim(), reference: details.reference.trim(), notes: details.notes.trim(), label: details.reference.trim(), savedAt: new Date().toISOString(), localOnly: true };
      setRouteOrigin(coordsLabel(position.lat, position.lng));
      const synced = await saveParkingPosition(saved, latest).catch(() => ({ localOnly: true }));
      if (!session.isCurrent()) return;
      if (!latest()) {
        // Deleted while this was being saved: the save that arrived later leaves the account too.
        if (parkingAction.deleted === parkingAction.current) await deleteParkingPosition().catch(() => undefined);
        return;
      }
      const next = { ...saved, localOnly: Boolean((synced as any)?.localOnly) };
      const kept = saveCarParkingPosition(next) && personalRecords.onDevice();
      setParking(next);
      toast.success(next.localOnly && !kept ? 'Carro marcado. Guardado só enquanto o app estiver aberto, até confirmarmos sua conta.' : next.localOnly ? 'Carro marcado neste dispositivo. A nuvem sincronizará quando voltar.' : 'Carro marcado e sincronizado.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui marcar a posição.');
    } finally {
      setBusy(false);
    }
  }
  async function updateWalkingOrigin() {
    if (!parking) { toast.info('Marque primeiro a posição atual do carro.'); return; }
    try {
      const current = await getCurrentGeoPosition();
      setRouteOrigin(coordsLabel(current.lat, current.lng));
      toast.success('Rota a pé atualizada dentro do CrewCheck.');
    } catch {
      toast.message('Usando a última localização disponível para a rota.');
    }
  }
  async function resetCar() {
    parkingAction.deleted = ++parkingAction.current;
    clearCarParkingPosition();
    setParking(null);
    await deleteParkingPosition().catch(() => undefined);
    toast.success(personalRecords.onDevice() ? 'Posição do carro resetada. Você pode marcar uma nova.' : 'Marcação apagada desta tela. Ela sai do aparelho quando confirmarmos sua conta, com o app aberto.');
  }
  function parkingShareText() {
    if (!parking) return '';
    const detail = [parking.level && `nível ${parking.level}`, parking.spot && `vaga ${parking.spot}`, parking.reference, parking.notes].filter(Boolean).join(' · ');
    return `Meu carro está marcado aqui${detail ? ` (${detail})` : ''}: ${buildGoogleMapsSearchUrl(parking.lat, parking.lng)}`;
  }
  async function shareParkingNative() {
    const text = parkingShareText();
    if (!text) return;
    if (navigator.share) {
      try { await navigator.share({ title: 'Localização do meu carro', text }); return; } catch {}
    }
    try { await navigator.clipboard.writeText(text); toast.success('Localização copiada para compartilhar.'); } catch { toast.error('Não consegui abrir o compartilhamento.'); }
  }
  function shareParkingWhatsApp() { const text = parkingShareText(); if (text) window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer'); }
  function shareParkingTelegram() { const text = parkingShareText(); if (text) window.open(`https://t.me/share/url?url=${encodeURIComponent(buildGoogleMapsSearchUrl(parking!.lat, parking!.lng))}&text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer'); }
  const savedDate = parking ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(parking.savedAt)) : '';
  const destination = parking ? coordsLabel(parking.lat, parking.lng) : '';
  const mapUrl = parking ? (routeOrigin ? buildGoogleMapsEmbedDirectionsUrl(routeOrigin, destination, 'walking') : buildGoogleMapsEmbedSearchUrl(destination)) : '';
  return <><Brand back/><section className="cz-panel-head"><h1>Meu carro</h1><p>Marque a vaga, guarde os detalhes e volte a pé pelo mapa interno do CrewCheck.</p></section><section className="cz-car-grid cz-parking-grid">
    <article className="cz-car-card cz-parking-editor"><header><span className="cz-card-icon"><Car/></span><div><small>MARCAÇÃO DE ESTACIONAMENTO</small><h2>{parking ? 'Carro marcado' : 'Onde você estacionou?'}</h2><p>{parking ? `Marcado em ${savedDate}${parking.localOnly ? ' · salvo localmente' : ' · sincronizado'}` : 'Preencha os detalhes e use sua localização atual.'}</p></div></header><div className="cz-parking-form"><label><span>Nível / piso</span><input value={details.level} onChange={(e) => setDetails({ ...details, level: e.target.value })} placeholder="Ex.: G2"/></label><label><span>Vaga</span><input value={details.spot} onChange={(e) => setDetails({ ...details, spot: e.target.value })} placeholder="Ex.: B-214"/></label><label className="wide"><span>Ponto de referência</span><input value={details.reference} onChange={(e) => setDetails({ ...details, reference: e.target.value })} placeholder="Ex.: próximo ao elevador azul"/></label><label className="wide"><span>Observações</span><textarea value={details.notes} onChange={(e) => setDetails({ ...details, notes: e.target.value })} placeholder="Setor, entrada, foto mental ou outra indicação" rows={3}/></label></div><div className="cz-tool-actions cz-parking-primary-actions"><button className="primary" onClick={markCar} disabled={busy}><LocateFixed/> {busy ? 'Obtendo localização…' : parking ? 'Atualizar marcação' : 'Marcar localização do carro'}</button>{parking && <button className="danger" onClick={resetCar}><Trash2/> Apagar marcação</button>}</div></article>
    {parking && <article className="cz-car-card cz-parking-map-card"><header><div><Navigation/><span><small>ROTA A PÉ</small><h2>Voltar ao carro</h2></span></div><strong>{parking.accuracy ? `Precisão ~${Math.round(parking.accuracy)} m` : 'Ponto salvo'}</strong></header><div className="cz-google-map-preview cz-parking-map">{mapUrl ? <iframe title="Rota a pé até o carro" loading="lazy" src={mapUrl} referrerPolicy="no-referrer-when-downgrade"/> : <div className="cz-map-fallback"><MapIcon/><strong>Mapa interno</strong><span>Atualize sua localização para traçar a rota a pé.</span></div>}</div><div className="cz-parking-data"><span><b>Nível</b>{safe(parking.level, 'Não informado')}</span><span><b>Vaga</b>{safe(parking.spot, 'Não informada')}</span><span><b>Referência</b>{safe(parking.reference || parking.label, 'Sem referência')}</span><span><b>Coordenadas</b>{destination}</span></div><div className="cz-tool-actions"><button className="primary" onClick={updateWalkingOrigin}><Navigation/> Atualizar rota a pé</button><button onClick={() => window.open(buildGoogleMapsWalkingDestinationUrl(parking.lat, parking.lng), '_blank', 'noopener,noreferrer')}><MapIcon/> Google Maps</button></div></article>}
    {parking && <article className="cz-car-card cz-parking-share"><Share2/><h2>Compartilhar marcação</h2><p>Envie a localização com vaga e referência para quem você escolher.</p><div className="cz-tool-actions"><button onClick={shareParkingWhatsApp}><Share2/> WhatsApp</button><button onClick={shareParkingTelegram}><Send/> Telegram</button><button onClick={shareParkingNative}><Share2/> Outros apps</button></div></article>}
    <article className="cz-car-card"><ShieldCheck/><h2>Privacidade</h2><p>A marcação é local-first e o CrewCheck não rastreia você em segundo plano. A sincronização usa somente o ponto salvo e os detalhes informados.</p><small>A permissão de localização é solicitada apenas ao marcar ou atualizar a rota.</small></article><article className="cz-car-card"><Plane/><h2>Operação</h2><p>{event.placeholder ? 'Aguardando escala real para integrar aeroporto/hotel.' : `Próxima origem: ${event.origin} · ${city(event.origin)}`}</p><div className="cz-tool-actions"><button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'departure' }))}><Car/> Planejador de Saída</button><button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'map' }))}><Globe2/> Mapa do mês</button></div></article></section></>;
}

function IFlightPushView({ actions }: { actions: QuickActions }) {
  const [step, setStep] = useState<'ready' | 'portal' | 'local-time' | 'download'>('ready');
  function openPortal() {
    setStep('portal');
    window.open('https://iflightla.ibsplc.aero/iflight-cwp/web/getMainPage', 'crewcheck-iflight', 'noopener,noreferrer');
  }
  function importDownloaded() { setStep('download'); actions.upload(); }
  const steps = [
    ['portal', 'Login e MFA', 'Digite diretamente no portal corporativo.'],
    ['local-time', 'Calendário em LT', 'Confirme Local Time antes de gerar o arquivo.'],
    ['download', 'Importar arquivo', 'O parser canônico processa o PDF autorizado.'],
  ] as const;
  return <><Brand back/><section className="cz-panel-head"><h1>Importar do iFlight</h1><p>Fluxo assistido para Web e Android, sem armazenar usuário, senha, MFA, cookie ou sessão.</p></section>
    <section className="cz-toolbox cc-iflight-wizard"><header><ShieldCheck/><div><small>SESSÃO CORPORATIVA EFÊMERA</small><h2>Importação protegida</h2></div></header><div className="cc-iflight-steps">{steps.map(([id, title, detail], index) => <article className={step === id || (step === 'ready' && index === 0) ? 'active' : ''} key={id}><span>{index + 1}</span><div><strong>{title}</strong><small>{detail}</small></div></article>)}</div><div className="cz-tool-actions"><button className="primary" onClick={openPortal}><Globe2/> Abrir ambiente corporativo</button><button onClick={() => setStep('local-time')}><Clock/> Confirmar calendário em LT</button><button onClick={importDownloaded}><Upload/> Selecionar PDF baixado</button></div></section>
    <section className="cz-mini-status"><p><strong>Na Web:</strong> o portal abre em uma janela separada por proteção do navegador. Depois do download, volte ao CrewCheck e selecione o PDF.</p><p><strong>No Android:</strong> o mesmo fluxo pode usar WebView efêmera quando o wrapper corporativo estiver autorizado. O CrewCheck não lê os campos de login.</p></section>
  </>;
}


function dutyHoursForRosterDay(day: RosterDay): number {
  const minutes = (value: unknown) => { const match = String(value || '').match(/(\d{1,2}):(\d{2})/); return match ? Number(match[1]) * 60 + Number(match[2]) : null; };
  const start = minutes((day as any).dutyReport || (day as any).presentation || (day as any).startTime || (day as any).legs?.[0]?.departureTime);
  const end = minutes((day as any).dutyDebrief || (day as any).endTime || (day as any).legs?.at?.(-1)?.arrivalTime);
  if (start === null || end === null) return Number((day as any).dutyHours || 0) || 0;
  let total = end - start;
  if (total < 0) total += 24 * 60;
  return Math.round(total / 6) / 10;
}

function rosterDayIso(day: RosterDay): string {
  const raw = String((day as any).date || '');
  const br = raw.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (br) return `${br[3].length === 2 ? `20${br[3]}` : br[3]}-${pad2(Number(br[2]))}-${pad2(Number(br[1]))}`;
  return raw.slice(0, 10);
}

function LoadView({ bundle }: { bundle: BundleState }) {
  const compliance = currentCompliance(bundle) as any;
  const canonicalEvents = buildCanonicalRosterEvents(bundle.roster);
  const journeys = new Map<string, CanonicalRosterEvent>();
  for (const event of canonicalEvents) {
    if (event.kind !== 'flight' && event.kind !== 'duty') continue;
    if (event.kind === 'duty' && /\b(?:HSB|HSBE|ASB|RES|RESERVA|RSV)\b/.test(`${event.publishedDay.type} ${event.publishedDay.pairingCode}`.toUpperCase())) continue;
    if (!journeys.has(event.journeyId)) journeys.set(event.journeyId, event);
  }
  const measurements = [...journeys.values()].map(event => ({ event, measurement: measureCanonicalDuty(canonicalEvents, event.id) }));
  const measurementComplete = measurements.length > 0 && measurements.every(item => item.measurement?.state === 'available');
  const rows = measurements.flatMap(({ event, measurement }) => measurement?.minutes !== null && measurement?.state === 'available'
    ? [{ date: rosterDayIso(event.publishedDay), hours: measurement.minutes / 60, sectors: canonicalEvents.filter(item => item.kind === 'flight' && item.journeyId === event.journeyId).length, journeyId: event.journeyId }] : []);
  const heaviest = [...rows].sort((a, b) => (b.hours + b.sectors * .35) - (a.hours + a.sectors * .35)).slice(0, 6);
  return <><Brand back/><section className="cz-panel-head"><h1>Carga e limites</h1><p>Suas horas de trabalho e de voo diante de cada limite, com os mesmos números dos alertas.</p></section><WorkHourBars roster={bundle.roster} compliance={compliance}/><section className="cz-toolbox"><h2>Referências e confiabilidade</h2>{compliance.metrics?.flightHoursOriginPending && <p role="status">Origem da classificação de extra pendente. Reimporte a escala original para verificar OP/PS; o acumulado de voo operado não está confirmado.</p>}<p>A soma conta a jornada, a reserva e o treinamento por inteiro e um terço do sobreaviso não acionado, como na Lei 13.475/2017, art. 41. Programações sem início e fim publicados ficam fora e são indicadas em cada barra.</p><div className="cz-tool-actions"><button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'alerts' }))}><AlertTriangle/> Abrir análise regulatória</button></div></section><section className="cz-finance-table"><h2>Dias mais puxados da escala</h2>{measurementComplete && heaviest.length ? heaviest.map((row, index) => <div className="cz-finance-row" key={`${row.journeyId}-${index}`}><span>#{index + 1}</span><strong>{row.date}</strong><small>{row.hours.toFixed(1).replace('.', ',')} h de jornada · {row.sectors} trecho(s)</small></div>) : <article className="cz-empty-real"><BriefcaseBusiness/><h2>Sem jornada calculável</h2><p>Importe uma escala com apresentação e término para calcular as relações de horas.</p></article>}</section><section className="cz-report-grid"><article><h2>Score de conformidade</h2><strong>{compliance.score ?? '—'}</strong><p>{compliance.summary || 'Aguardando análise.'}</p></article><article><h2>Alertas válidos</h2><strong>{actionableComplianceAlerts(compliance).length}</strong><p>Sem contadores antigos ou duplicados.</p></article><article><h2>Fonte</h2><strong>Escala ativa</strong><p>Todos os cálculos usam o mesmo motor canônico.</p></article><article><h2>Solo entre etapas</h2><strong>{Number(compliance.metrics?.totalGroundHours || 0).toFixed(1).replace('.', ',')} h</strong><p>Maior intervalo: {Number(compliance.metrics?.maxGroundIntervalMinutes || 0)} min · {Number(compliance.metrics?.groundLimitExceedances || 0)} acima do ACT. Solo permanece dentro da jornada, sem somar novamente.</p></article></section></>;
}

function ToggleSetting({ icon: Icon, label, storageKey, defaultOn = true, detail }: { icon: any; label: string; storageKey: string; defaultOn?: boolean; detail?: string }) {
  const [on, setOn] = useState(() => storage.get(storageKey, defaultOn ? '1' : '0') !== '0');
  const toggle = () => { const next = !on; setOn(next); storage.set(storageKey, next ? '1' : '0'); if (storageKey === 'crewcheck_light_premium') { localStorage.setItem('crewcheck_theme_mode', next ? 'light' : 'dark'); document.documentElement.dataset.crewTheme = next ? 'light' : 'dark'; document.documentElement.classList.toggle('dark', !next); document.documentElement.style.colorScheme = next ? 'light' : 'dark'; window.dispatchEvent(new Event('crewcheck:theme-change')); } toast.success(`${label}: ${next ? 'ativado' : 'desativado'}`); };
  return <button className="cz-setting" onClick={toggle}><Icon/><div><strong>{label}</strong><small>{detail || (on ? 'Ativo' : 'Inativo')}</small></div><span className={on ? 'on' : ''}/></button>;
}
function NotificationPermissionSetting() {
  const [enabled, setEnabled] = useState(() => storage.get('crewcheck_device_notifications', '0') === '1');
  const [permission, setPermission] = useState(() => crewCheckNotificationPermission());
  const refresh = () => setPermission(crewCheckNotificationPermission());

  useEffect(() => {
    const onPermission = () => refresh();
    window.addEventListener('focus', onPermission);
    window.addEventListener('crewcheck:notification-permission', onPermission);
    return () => {
      window.removeEventListener('focus', onPermission);
      window.removeEventListener('crewcheck:notification-permission', onPermission);
    };
  }, []);

  async function toggle() {
    if (enabled && permission === 'granted') {
      setCrewCheckDeviceNotificationsEnabled(false);
      storage.set('crewcheck_device_notifications', '0');
      setEnabled(false);
      toast.success('Notificações do aparelho desativadas no CrewCheck.');
      return;
    }

    setCrewCheckDeviceNotificationsEnabled(true);
    storage.set('crewcheck_device_notifications', '1');
    setEnabled(true);
    const ok = await requestCrewCheckNotificationPermission();
    refresh();
    if (ok) toast.success('Notificações do aparelho autorizadas.');
    else if (crewCheckNotificationPermission() === 'denied') toast.info('Permissão negada pelo sistema. Você pode alterá-la nas configurações do aparelho.');
    else toast.info('As notificações ficam ativas quando a permissão do sistema for concedida.');
  }

  const detail = !enabled
    ? 'Desativadas no CrewCheck'
    : permission === 'granted'
      ? 'Ativas · somente avisos relevantes em segundo plano'
      : permission === 'denied'
        ? 'Ativas no CrewCheck · bloqueadas pelo sistema'
        : permission === 'unsupported'
          ? 'Não disponíveis neste navegador'
          : 'Toque para autorizar no aparelho';

  return <button className="cz-setting" onClick={() => void toggle()} aria-pressed={enabled && permission === 'granted'}><Bell/><div><strong>Notificações do aparelho</strong><small>{detail}</small></div><span className={enabled && permission === 'granted' ? 'on' : ''}/></button>;
}
function FieldSetting({ icon: Icon, label, storageKey, placeholder }: { icon: any; label: string; storageKey: string; placeholder: string }) {
  const privacy = useFinancialPrivacy();
  const concealed = privacy.hidden && isFinancialSetting(storageKey);
  const [value, setValue] = useState(() => storage.get(storageKey, ''));
  useEffect(() => { const sync = () => setValue(storage.get(storageKey, '')); window.addEventListener('crewcheck:auth-changed', sync); window.addEventListener('crewcheck:auth-expired', sync); window.addEventListener('storage', sync); return () => { window.removeEventListener('crewcheck:auth-changed', sync); window.removeEventListener('crewcheck:auth-expired', sync); window.removeEventListener('storage', sync); }; }, [storageKey]);
  return <label className="cz-setting cz-field-setting"><Icon/><div><strong>{label}</strong><input aria-label={label} disabled={concealed} value={concealed ? '' : value} onChange={(event) => { if (storage.set(storageKey, event.target.value)) setValue(event.target.value); else toast.error('Não foi possível salvar a configuração nesta conta.'); }} placeholder={concealed ? hiddenValue : placeholder}/></div><ChevronRight/></label>;
}

function PlatformPreferences() {
  const deviceLocale = (() => { const value = String(navigator.language || 'pt-BR'); return value.startsWith('en') ? 'en-US' : value.startsWith('es') ? 'es-ES' : 'pt-BR'; })() as CrewCheckLocale;
  const deviceTimezone = deviceTimeZone();
  const [profile, setProfile] = useState<PlatformProfile | null>(null);
  const [locale, setLocale] = useState<CrewCheckLocale>(() => (storage.get('crewcheck_language', deviceLocale) as CrewCheckLocale));
  const [timezone, setTimezone] = useState(() => storage.get('crewcheck_timezone', ''));
  const [busy, setBusy] = useState(false);
  const [timezoneReset, setTimezoneReset] = useState(0);
  useEffect(() => { getPlatformProfile().then((result) => { setProfile(result.profile); setLocale(result.profile.locale || deviceLocale); setTimezone(result.profile.timezone || ''); }).catch(() => undefined); }, []);
  async function save() {
    setBusy(true);
    try {
      const effectiveTimezone = timezone || deviceTimezone;
      const result = await savePlatformProfile({ locale, timezone: effectiveTimezone });
      setProfile(result.profile);
      storage.set('crewcheck_language', locale);
      storage.set('crewcheck_timezone', effectiveTimezone);
      setTimezone(effectiveTimezone);
      document.documentElement.lang = locale;
      window.dispatchEvent(new CustomEvent('crewcheck:locale-change', { detail: { locale, timezone: effectiveTimezone } }));
      toast.success('Idioma e fuso horário salvos na conta.');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Não consegui salvar idioma e fuso.'); }
    finally { setBusy(false); }
  }
  return <section className="cz-toolbox"><h2>Idioma e fuso horário</h2><p>O primeiro acesso segue o aparelho. Uma escolha salva é preservada; mudar o fuso pessoal não altera os instantes da escala nem o fuso operacional.</p><div className="cz-form-grid"><label><span>Idioma</span><select value={locale} onChange={(event) => setLocale(event.target.value as CrewCheckLocale)}><option value="pt-BR">Português (Brasil)</option><option value="en-US">English (United States)</option><option value="es-ES">Español</option></select></label><TimezoneChoice key={`${profile?.publicId || "loading"}:${timezoneReset}`} value={timezone} onChange={setTimezone}/></div><div className="cz-tool-actions"><button onClick={() => { setLocale(deviceLocale); setTimezone(''); setTimezoneReset(value=>value+1); }}><Globe2/> Usar padrão do dispositivo</button><button onClick={save} disabled={busy}><Save/> {busy ? 'Salvando...' : 'Salvar na conta'}</button></div><div className="cz-routine-strip"><span>Conta {profile?.publicId || 'sincronizando'}</span><span>UTF-8</span><span>{locale}</span><span>{timezone || deviceTimezone}</span></div></section>;
}
function DatabaseConnectionCard({ admin }: { admin: boolean }) {
  const [status, setStatus] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setBusy(true);
    try {
      setStatus(await getDatabaseStatus());
    } catch {
      setStatus({ ok: false, connected: false, message: 'Sincronização em nuvem indisponível. O histórico local continua ativo neste dispositivo.' });
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { refresh(); }, []);
  const connected = Boolean(status?.connected);
  const degraded = Boolean(status?.degraded || status?.localOnly);
  return <section className={'cz-toolbox cz-database-status ' + (connected ? 'connected' : 'offline')}>
    <header><span><Database/></span><div><h2>{connected ? degraded ? 'Banco conectado · modo resiliente' : 'Banco conectado' : 'Modo local protegido'}</h2><p>{status?.message || (connected ? 'Sincronização segura disponível para os módulos internos.' : DATABASE_STATUS_MESSAGES.unavailable)}</p></div></header>
    <div className="cz-routine-strip">
      <span>{connected ? 'Aiven MySQL ativo' : 'Histórico local ativo'}</span>
      <span>{connected ? degraded ? 'Fallback local ativo' : 'Sincronização liberada' : 'Sincronização pendente'}</span>
      {admin && <span>{connected ? status?.migrationRequired ? <>{status?.missingOptionalCount || 0} módulo(s) aguardando migração</> : String(status?.database || 'Banco principal') : 'Verifique conexão e migração'}</span>}
    </div>
    <div className="cz-tool-actions"><button onClick={refresh} disabled={busy}><RotateCcw/> {busy ? 'Verificando…' : 'Verificar conexão'}</button></div>
  </section>;
}

function AdminFinancialCalibration() {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const listener = () => { setRevision((value) => value + 1); toast.success('Calibração confirmada e aplicada às próximas previsões.'); };
    window.addEventListener('crewcheck:finance-calibrated', listener);
    return () => window.removeEventListener('crewcheck:finance-calibrated', listener);
  }, []);
  return <section className="cz-admin-calibration" data-revision={revision}>
    <section className="cz-toolbox cz-admin-calibration-intro">
      <div><Lock/><span><small>Somente administrador</small><h2>Calibração financeira</h2></span></div>
      <p>Importe demonstrativos ou ajuste os valores efetivos. PDFs são processados no dispositivo e só as tarifas confirmadas ficam salvas.</p>
    </section>
    <div className="cz-admin-calibration-grid">
      <FinancialStatementImporter mode="payroll"/>
      <FinancialStatementImporter mode="per_diem"/>
    </div>
    <section className="cz-toolbox">
      <h2>Ajuste manual do cálculo</h2>
      <p>Os valores manuais têm prioridade sobre o demonstrativo confirmado e sobre a tabela-base do ACT.</p>
      <div className="cz-admin-field-grid">
        <FieldSetting icon={DollarSign} label="KM diurno" storageKey="crewcheck_act_day_km_metric_brl" placeholder="R$/km"/>
        <FieldSetting icon={Moon} label="KM noturno" storageKey="crewcheck_act_night_km_metric_brl" placeholder="R$/km"/>
        <FieldSetting icon={Clock} label="Hora de reserva" storageKey="crewcheck_act_reserve_hour_brl" placeholder="R$/h"/>
        <FieldSetting icon={Bell} label="Hora de sobreaviso" storageKey="crewcheck_act_standby_hour_brl" placeholder="R$/h"/>
        <FieldSetting icon={BriefcaseBusiness} label="Refeição nacional" storageKey="crewcheck_perdiem_rate_domestic" placeholder="R$"/>
        <FieldSetting icon={DollarSign} label="Salário-base" storageKey="crewcheck_salary_base_brl" placeholder="R$"/>
        <FieldSetting icon={UserRound} label="Chefe: valor por trecho" storageKey="crewcheck_act_chief_sector_brl" placeholder="Automático"/>
        <FieldSetting icon={GraduationCap} label="Adicional instrutor/setor" storageKey="crewcheck_act_instructor_sector_brl" placeholder="R$"/>
      </div>
    </section>
    <section className="cz-toolbox">
      <h2>Pesquisa interna de academias</h2>
      <p>Esta lista orienta a busca e não aparece para os demais usuários.</p>
      <FieldSetting icon={Dumbbell} label="Redes priorizadas" storageKey="crewcheck:gym-partner-chains" placeholder="Selfit, Bluefit, Bodytech…"/>
    </section>
  </section>;
}

type AdminHealthItem = { id: string; label: string; ok: boolean; configured: boolean; detail: string; payload?: any };

function AdminSystemHealthDashboard() {
  const [items, setItems] = useState<AdminHealthItem[]>([]);
  const [busy, setBusy] = useState(false);
  const checks = [
    ['/api/reliability/health', 'Núcleo e rotas'],
    ['/api/reliability/env', 'Variáveis e módulos'],
    ['/api/platform/database/health', 'Banco e sincronização'],
    ['/api/telegram/diagnostic', 'Telegram e webhook'],
    ['/api/alarm/health', 'Despertador e Infobip'],
    ['/api/radar-health', 'Radar de voos'],
    ['/api/email/health', 'E-mail e anexos'],
    ['/api/osm/health', 'Mapas e rotas'],
  ] as const;

  async function refresh() {
    setBusy(true);
    const next = await Promise.all(checks.map(async ([path, label]) => {
      try {
        const response = await fetch(path, { credentials: 'include', cache: 'no-store' });
        const payload = await response.json().catch(() => ({}));
        const configured = payload.configured !== false && (payload.connected !== false || path !== '/api/platform/database/health');
        const ok = response.ok && payload.ok !== false && configured;
        const detail = String(payload.phoneCallMessage || payload.message || (payload.summary ? `${payload.summary.configured || 0}/${payload.summary.total || 0} módulos configurados` : ok ? 'Operacional' : 'Requer atenção'));
        return { id: path, label, ok, configured, detail, payload };
      } catch {
        return { id: path, label, ok: false, configured: false, detail: 'Sem resposta nesta verificação.' };
      }
    }));
    setItems(next);
    setBusy(false);
  }

  useEffect(() => { refresh(); }, []);
  const operational = items.filter((item) => item.ok).length;
  const modules = items.find((item) => item.id === '/api/reliability/env')?.payload?.items || [];
  return <section className="cz-toolbox cc-admin-health-v1399">
    <header><span><Wifi/></span><div><small>OBSERVABILIDADE ADMIN</small><h2>Saúde do sistema e das APIs</h2><p>Visão protegida da operação, sem exibir chaves, tokens ou credenciais.</p></div><strong>{items.length ? `${operational}/${items.length}` : '—'}</strong></header>
    <div className="cc-admin-health-grid-v1399">{items.map((item) => <article key={item.id} data-ok={item.ok}><i/><div><small>{item.ok ? 'OPERACIONAL' : item.configured ? 'DEGRADADO' : 'PENDENTE'}</small><h3>{item.label}</h3><p>{item.detail}</p>{item.id === '/api/radar-health' && radarProviderLines(item.payload).map((line) => <p key={line.key}><b>{line.name}</b>: {line.text}</p>)}</div></article>)}</div>
    {modules.length > 0 && <details><summary>Todos os módulos configuráveis</summary><div className="cc-admin-module-grid-v1399">{modules.map((module: any) => <span key={module.id} data-ok={module.configured}><i/>{module.label}<b>{module.configured ? 'Pronto' : 'Pendente'}</b></span>)}</div></details>}
    <div className="cz-tool-actions"><button onClick={refresh} disabled={busy}><RotateCcw/> {busy ? 'Verificando…' : 'Atualizar diagnóstico'}</button></div>
  </section>;
}

function AdminControlView() {
  const [memberEmail, setMemberEmail] = useState('');
  const [memberName, setMemberName] = useState('');
  const [termsTitle, setTermsTitle] = useState('Termos de Uso e Privacidade CrewCheck');
  const [termsBody, setTermsBody] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    getCurrentTerms().then((terms) => {
      if (!terms) return;
      setTermsTitle(terms.title);
      setTermsBody(terms.body);
    }).catch(() => undefined);
  }, []);
  async function saveUnlimited() {
    if (!memberEmail.trim()) return toast.info('Informe o e-mail do usuário.');
    setBusy('unlimited');
    try {
      const payload = await grantUnlimited({ email: memberEmail.trim(), name: memberName.trim() });
      toast.success(payload.message || 'Premium Unlimited concedido.');
      setMemberEmail(''); setMemberName('');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Não consegui atualizar o plano.'); }
    finally { setBusy(''); }
  }
  async function saveTerms() {
    if (termsBody.trim().length < 300) return toast.info('O texto precisa ter pelo menos 300 caracteres.');
    if (!confirm('Publicar uma nova versão? Todos os usuários precisarão aceitá-la uma vez.')) return;
    setBusy('terms');
    try {
      const terms = await publishTerms({ title: termsTitle.trim(), body: termsBody.trim() });
      toast.success(`Termos versão ${terms.version} publicados.`);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Não consegui publicar os Termos.'); }
    finally { setBusy(''); }
  }
  if (!isAdmin()) return <><Brand back/><article className="cz-empty-real"><Lock/><h2>Acesso restrito</h2><p>Este painel é exclusivo da administração.</p></article></>;
  return <><Brand back/><section className="cz-panel-head"><h1>Admin CrewCheck</h1><p>Operação, termos e concessões protegidas. Sua conta possui Premium Unlimited como agradecimento por construir o CrewCheck.</p></section>
    <section className="cz-toolbox cc-admin-honor"><ShieldCheck/><div><small>CONDECORAÇÃO CREWCHECK</small><h2>Fundador · Premium Unlimited</h2><p>Obrigado por transformar a rotina de tripulantes em um produto mais seguro, humano e útil.</p></div></section>
    <AdminSystemHealthDashboard/>
    <AdminAsaasCheck/>
    <section className="cz-toolbox"><h2>Conceder Premium Unlimited</h2><p>Este plano não aparece na vitrine pública. Somente a administração pode concedê-lo a uma conta cadastrada.</p><div className="cz-form-grid"><label><span>Nome</span><input value={memberName} onChange={(event) => setMemberName(event.target.value)} placeholder="Nome do usuário"/></label><label><span>E-mail</span><input type="email" value={memberEmail} onChange={(event) => setMemberEmail(event.target.value)} placeholder="usuario@exemplo.com"/></label></div><div className="cz-tool-actions"><button className="primary" onClick={saveUnlimited} disabled={Boolean(busy)}><ShieldCheck/> {busy === 'unlimited' ? 'Atualizando...' : 'Conceder acesso'}</button></div></section>
    <section className="cz-toolbox"><h2>Termos de Uso e Privacidade</h2><p>Edite com cuidado. Publicar cria uma nova versão e solicita novo aceite somente quando o conteúdo muda.</p><div className="cz-form-grid"><label><span>Título</span><input value={termsTitle} onChange={(event) => setTermsTitle(event.target.value)}/></label><label className="wide"><span>Texto completo</span><textarea className="cz-update-textarea" rows={16} value={termsBody} onChange={(event) => setTermsBody(event.target.value)}/></label></div><div className="cz-tool-actions"><button className="primary" onClick={saveTerms} disabled={Boolean(busy)}><FileText/> {busy === 'terms' ? 'Publicando...' : 'Publicar nova versão'}</button></div></section>
    <AdminFinancialCalibration/>
  </>;
}

// Display confirmed profile name without modifying authentication identity.
function useConfirmedProfileName(fallback: string) {
  const [confirmed, setConfirmed] = useState<{ owner: string; name: string; isCurrent: () => boolean } | null>(null);
  const owner = captureAuthSession().owner;
  useEffect(() => {
    let generation = 0;
    const load = async () => {
      const current = ++generation, session = captureAuthSession();
      setConfirmed(null);
      try {
        const profile = await getConfirmedPlatformProfile();
        if (current === generation && session.isCurrent()) setConfirmed({ owner: session.owner, name: profile.displayName, isCurrent: session.isCurrent });
      } catch { /* Keep the existing account label until remote confirmation. */ }
    };
    const storage = (event: StorageEvent) => { if (!event.key || ['crewcheck_auth_user', 'crewcheck_auth_token'].includes(event.key)) void load(); };
    const events = ['crewcheck:profile-name-confirmed', 'crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired'];
    void load(); events.forEach(event => window.addEventListener(event, load)); window.addEventListener('storage', storage);
    return () => { generation++; events.forEach(event => window.removeEventListener(event, load)); window.removeEventListener('storage', storage); };
  }, []);
  return confirmed?.owner === owner && confirmed.isCurrent() ? confirmed.name : fallback;
}

function SettingsView({ setView, actions }: { setView: (v: ZeroView) => void; actions: QuickActions }) {
  const admin = isAdmin();
  const user = getStoredUser();
  const [profileAvatar, setProfileAvatar] = useState(() => storage.get('crewcheck_profile_avatar', ''));
  const [planLabel, setPlanLabel] = useState('Verificando assinatura…');
  useEffect(() => {
    getPlatformBilling().then((billing) => {
      const labels: Record<string, string> = { free: 'Plano gratuito', premium_monthly: 'Premium mensal', premium_annual: 'Premium anual', premium_unlimited: 'Premium Unlimited' };
      setPlanLabel(labels[billing.plan] || 'Plano gratuito');
    }).catch(() => setPlanLabel('Conta em modo local'));
  }, []);
  async function enableMaintenance(enabled: boolean) {
    try {
      const response = await fetch('/api/admin/maintenance', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled, title: 'Site em manutenção', message: 'Estamos realizando melhorias e atualizações no CrewCheck.' }) });
      if (!response.ok) throw new Error('Falhou');
      toast.success(enabled ? 'Modo manutenção ativado.' : 'Modo manutenção desativado.');
      window.dispatchEvent(new CustomEvent('crewcheck:maintenance-updated'));
    } catch {
      toast.error('Não consegui alterar o modo manutenção.');
    }
  }
  function saveProfile() { toast.success('Configurações salvas no CrewCheck.'); }
  function updateProfileAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/') || file.size > 2 * 1024 * 1024) return toast.error('Escolha JPG, PNG ou WebP com até 2 MB.');
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result || '');
      if (!data) return;
      storage.set('crewcheck_profile_avatar', data);
      setProfileAvatar(data);
      toast.success('Foto do perfil atualizada neste dispositivo.');
    };
    reader.onerror = () => toast.error('Não consegui ler a foto.');
    reader.readAsDataURL(file);
  }
  async function deleteAccount() {
    let deletionSession:ReturnType<typeof captureAuthSession>|undefined;
    try {
      deletionSession=captureAuthSession();
      // The server says, now, whose account this session would delete. It comes before the dialogs, because the
      // person confirms that account by name; the request repeats it and the server refuses any other session.
      const proof=await confirmDeletionOwner(deletionSession);
      if(proof.status==='mismatch'){toast.error(DELETION_MISMATCH_TEXT);return;}
      // Deleting cannot be undone: without the server's answer nothing is requested.
      if(proof.status==='unavailable'||proof.status==='expired'){toast.error(DELETION_UNAVAILABLE_TEXT);return;}
      if(proof.status==='changed'||!deletionSession.isCurrent())return;
      if (!confirm(`Excluir permanentemente a conta ${proof.email}, com escalas, visitantes, hotéis, chat e histórico? Esta ação não pode ser desfeita.`)||!deletionSession.isCurrent()) return;
      const confirmation = prompt(`Conta que será excluída: ${proof.email}. Para confirmar, digite EXCLUIR`) || '';
      if(!deletionSession.isCurrent())return;
      if (confirmation.trim().toUpperCase() !== 'EXCLUIR') { toast.message('Exclusão cancelada.'); return; }
      const deletingOwner=proof.status==='confirmed'&&financialRateOwner()===proof.owner?proof.owner:null;
      const deletingEmail=deletingOwner&&proof.status==='confirmed'?proof.email:null;
      const result = await deleteCrewCheckAccount(confirmation,proof.email);
      if(result?.ok!==true||result?.deleted!==true)throw Error('ACCOUNT_DELETION_UNCONFIRMED');
      let signedOut:ReturnType<typeof captureAuthSession>|undefined;
      try {
        const current=captureAuthSession();
        const initiatedHere=deletionSession.isCurrent();
        // A return to the deleted session can still have queued draft writes. Another
        // credential beside the same stored identity may belong to someone else.
        if((initiatedHere||(deletingOwner&&current.token===deletionSession.token&&financialRateOwner()===deletingOwner))&&current.isCurrent()){
          if(deletingOwner)eraseOpenRoster();
          localStorage.removeItem('crewcheck_auth_token');
          if(!getToken())localStorage.removeItem('crewcheck_auth_user');
          signedOut=captureAuthSession();
        }
      } catch {}
      const records=eraseDeletedAccountRecords(deletingOwner,deletingEmail,localStorage);
      let cacheCleared=false;
      try { cacheCleared=typeof deletingOwner==='string'&&eraseFinancialCalculationCache(deletingOwner,localStorage); } catch {}
      const cleared=await eraseDeletedOwnerForecastDrafts(deletingOwner);
      if(!signedOut?.isCurrent()||signedOut.token)return;
      const notice=deletedAccountNotice(cleared&&cacheCleared,records);
      if(notice)alert('Conta excluída. '+notice);
      if(!signedOut.isCurrent())return;
      if(result.manageGooglePlayUrl&&confirm('Os dados foram excluídos. Deseja abrir a Play Store para cancelar a assinatura Google Play separadamente?')&&signedOut.isCurrent())window.open(result.manageGooglePlayUrl,'_blank','noopener,noreferrer');
      if(signedOut.isCurrent())window.location.assign('/login');
    } catch (error) {
      try {
        if(!deletionSession||deletionSession.isCurrent())toast.error((error as {status?:number}|null)?.status===409?DELETION_MISMATCH_TEXT:'Não foi possível confirmar a exclusão agora.');
      } catch {}
    }
  }
  const profileName = useConfirmedProfileName(String(user?.name || user?.email?.split('@')[0] || 'Tripulante CrewCheck'));
  return <><Brand back/><section className="cz-settings">
    <article className="cz-profile"><label className="cc-profile-photo" title="Alterar foto"><span>{profileAvatar ? <img src={profileAvatar} alt="Foto do perfil"/> : <UserRound/>}</span><input hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={updateProfileAvatar}/></label><div><h2>{profileName}</h2><p>{safe((user as any)?.role, 'Tripulante')}</p><span>{planLabel}</span><small>Versão CrewCheck {DEFAULT_VERSION}</small></div><ChevronRight/></article>
    {admin && <DatabaseConnectionCard admin/>}
    <CabinFunctionSetting/>
    <PlatformPreferences/>
    <section className="cz-settings-actions"><button onClick={() => setView('plans')}><ShieldCheck/> Assinaturas e limites</button><button onClick={() => setView('community')}><UserRound/> Pessoas, visitantes e chat</button></section>

    <h3>Operacional</h3>
    <ToggleSetting icon={Radar} label="Mapa visual para rotas" storageKey="crewcheck_tomtom_primary"/>
    <ToggleSetting icon={MapIcon} label="Atualizar localização em rota" storageKey="crewcheck_live_location"/>
    <ToggleSetting icon={Plane} label="Pausar ao chegar no aeroporto" storageKey="crewcheck_pause_at_airport"/>
    <ToggleSetting icon={Building2} label="Após pouso calcular tempo até hotel" storageKey="crewcheck_after_landing_hotel"/>
    <ToggleSetting icon={CloudSun} label="Atualização de meteorologia" storageKey="crewcheck_weather_hourly" detail="Novo METAR/SPECI"/>
    <ToggleSetting icon={CloudSun} label="Alertar piora até o pouso" storageKey="crewcheck_weather_landing_alerts" detail="Somente novo METAR ou SPECI"/>
    <ToggleSetting icon={Upload} label="Push iFlight assistido" storageKey="crewcheck_iflight_push_enabled" detail="sem salvar credenciais"/>
    <ToggleSetting icon={Dumbbell} label="Autocheck-in em academia" storageKey="crewcheck:gym-auto-checkin" defaultOn={false} detail="Compartilha presença por 90 min somente ao entrar no raio configurado"/>
    <ToggleSetting icon={Sun} label="Modo claro premium" storageKey="crewcheck_light_premium" defaultOn={false}/>

    <section aria-label="Acessibilidade"><h3>Acessibilidade</h3><TextSizeSetting/></section>
    <h3>Perfil</h3>
    <FieldSetting icon={Globe2} label="País do telefone" storageKey="crewcheck_phone_country" placeholder="Brasil +55"/>



    <FieldSetting icon={Building2} label="Base virtual" storageKey="crewcheck_virtual_base" placeholder="Ex.: BSB / CGH / GRU"/>
    <ToggleSetting icon={GraduationCap} label="Sou instrutor" storageKey="crewcheck_instructor" defaultOn={false}/>

    <h3>Notificações</h3><button onClick={openNotificationSettings}>Definir o que, por onde e quando em Notificações</button>

    {admin && <><h3>Administração</h3><section className="cz-settings-actions"><button onClick={() => setView('admin')}><ShieldCheck/> Abrir painel Admin</button></section></>}

    <section className="cz-settings-actions">
      <button className="primary" onClick={saveProfile}><Save/> Salvar perfil</button>
      <button onClick={() => setView('features')}><Settings/> Central funcional</button>
      <button onClick={actions.replayIntro}><PlayCircle/> Reexibir introdução</button>
      <button onClick={actions.openActive}><RotateCcw/> Abrir escala ativa</button>
      <button onClick={actions.logout}><LogOut/> Sair</button>
      <button className="danger" onClick={deleteAccount}><AlertTriangle/> Excluir minha conta</button>
      {admin && <button onClick={() => setView('maintenance')}><Lock/> Prévia manutenção</button>}
      {admin && <button onClick={() => enableMaintenance(true)}><Lock/> Ativar manutenção</button>}
      {admin && <button onClick={() => enableMaintenance(false)}><ShieldCheck/> Desativar manutenção</button>}
    </section>
  </section></>;
}

function FeatureHub({ bundle, events, setBundle, setView, actions }: { bundle: BundleState; events: ZeroLeg[]; setBundle: (b: BundleState) => void; setView: (v: ZeroView) => void; actions: QuickActions }) {
  const compliance = currentCompliance(bundle);
  const gym = currentGym(bundle);
  return <><Brand back/><section className="cz-panel-head"><h1>Central funcional</h1><p>Operação, finanças, serviços próximos, mapas e histórico em uma experiência integrada. Versão {DEFAULT_VERSION}.</p></section><section className="cz-feature-grid"><button onClick={actions.upload}><Upload/><strong>Importar escala</strong><small>PDF AIMS / CrewRoster</small></button><button onClick={() => setView('roster')}><CalendarDays/><strong>Escala completa</strong><small>{events.length} eventos detectados</small></button><button onClick={() => setView('compare')}><GitCompareArrows/><strong>Publicada x executada</strong><small>Mudanças, folgas e valores</small></button><button onClick={() => setView('alerts')}><AlertTriangle/><strong>Irregularidades</strong><small>{actionableComplianceAlerts(compliance).length} alertas</small></button><button onClick={() => setView('load')}><BriefcaseBusiness/><strong>Carga</strong><small>Jornada e limites</small></button><button onClick={() => setView('departure')}><Navigation/><strong>Planejador de Saída</strong><small>Horário previsto e trânsito</small></button><button onClick={() => setView('mycar')}><Car/><strong>Meu carro</strong><small>Vaga, mapa e compartilhamento</small></button><button onClick={() => setView('iflight')}><Upload/><strong>Push iFlight</strong><small>Importação assistida</small></button><button onClick={() => setView('wakeup')}><Bell/><strong>Despertador Inteligente</strong><small>Antes da apresentação</small></button><button onClick={() => setView('radar')}><Radar/><strong>Radar de voos</strong><small>Portão e status</small></button><button onClick={() => setView('weather')}><CloudSun/><strong>Meteorologia</strong><small>METAR/TAF e Defesa Civil</small></button><button onClick={() => setView('perdiem')}><BriefcaseBusiness/><strong>Diárias</strong><small>Semanal e mensal</small></button><button onClick={() => setView('salary')}><DollarSign/><strong>Salário</strong><small>Chefe/instrutor/ganhos</small></button><button onClick={() => setView('routine')}><ShieldCheck/><strong>Rotina</strong><small>Academia e descanso</small></button><button onClick={() => setView('hotels')}><Hotel/><strong>Hotéis</strong><small>Pernoite e entorno</small></button><button onClick={() => setView('gyms')}><MapIcon/><strong>Locais próximos</strong><small>Academias, saúde e serviços</small></button><button onClick={() => setView('map')}><MapIcon/><strong>Mapa do mês</strong><small>Destinos da escala</small></button><button onClick={() => setView('crew')}><UserRound/><strong>Crew / Chefe</strong><small>Tripulação e adicional</small></button><button onClick={() => setView('calendar')}><CalendarDays/><strong>Calendário</strong><small>Google Calendar / ICS</small></button><button onClick={() => setView('exports')}><FileText/><strong>Exportar</strong><small>PDF, WhatsApp, e-mail</small></button><button onClick={() => setView('settings')}><Settings/><strong>Configurações</strong><small>Perfil completo</small></button><button onClick={() => setView('database')}><Database/><strong>Histórico</strong><small>Sincronização e offline</small></button></section><section className="cz-toolbox"><h2>Ações rápidas</h2><div className="cz-tool-actions"><button onClick={actions.pdf}>Gerar PDF</button><button onClick={actions.ics}>Gerar ICS</button><button onClick={actions.whatsapp}>WhatsApp</button><button onClick={actions.telegram}>Telegram</button><button onClick={actions.email}>E-mail</button><button onClick={actions.copy}>Copiar resumo</button><button onClick={actions.google}>Google Calendar</button><button onClick={actions.save}>Salvar histórico</button><button onClick={actions.openActive}>Abrir ativa</button></div></section><section className="cz-mini-status"><p><strong>Fonte:</strong> {bundle.source}</p><p><strong>Eventos:</strong> {events.length} · <strong>Alertas:</strong> {actionableComplianceAlerts(compliance).length} · <strong>Rotina:</strong> {gym.length}</p></section></>;
}


function RadarView({ event, noticeEntry = false }: { event: ZeroLeg; noticeEntry?: boolean }) {
  const [snapshot, setState] = useState<RadarSnapshot | null>(() => readBrowserRadarSnapshot(event));
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<RadarSnapshot | null>(null);
  const [displayTick, setDisplayTick] = useState(0);
  const [gateInfoOpenFor, setGateInfoOpenFor] = useState<string | null>(null);
  const flight = safe(event.flightNumber, '');
  const airlineCode = event.airlineCode || normalizedAirlineCode(flight);
  const airlineName = airlineNameFor(airlineCode, event.airlineName);
  const owner = manualGateAccountKey(getStoredUser());
  const token = getToken();
  const contextKey = [event.id, event.canonical?.startDateTime, flight, event.origin, event.destination, owner, browserRadarSignature(event)].join('|');
  const requestState = useRef({ key: contextKey, serial: 0, owner, token, live: Boolean(token && owner !== 'local'), skipAutomaticRead: false });
  if (requestState.current.key !== contextKey || requestState.current.token !== token) {
    const accountChanged = requestState.current.owner !== owner || requestState.current.token !== token;
    requestState.current = { ...requestState.current, key: contextKey, owner, token, serial: requestState.current.serial + 1, live: false, skipAutomaticRead: accountChanged };
  }
  const state = requestState.current.live && (!snapshot?.ok || readBrowserRadarSnapshot(event) === snapshot) ? snapshot : null;
  const sameContext = () => requestState.current.key === contextKey && getToken() === token && manualGateAccountKey(getStoredUser()) === owner;
  function currentCache() {
    if (!requestState.current.live || !sameContext()) return null;
    return readBrowserRadarSnapshot(event);
  }
  function settle(payload: RadarSnapshot) {
    const cached = payload.ok || radarFailureKeepsReading(payload) ? currentCache() : null;
    setState(payload.ok ? cached : cached || payload);
    setFailure(!payload.ok && cached ? payload : null);
  }
  async function refresh(force = false) {
    if (!sameContext() || !token || owner === 'local' || (!requestState.current.live && !force)) return;
    requestState.current.live = true;
    const serial = ++requestState.current.serial;
    const current = () => requestState.current.live && sameContext() && requestState.current.serial === serial;
    setLoading(true);
    try {
      const payload = await fetchRadarSnapshot(event, force);
      if (current()) settle(payload || { ok: false, message: 'Radar indisponível.' });
    } catch (error) {
      if (current()) settle(radarFailurePayload(error));
    } finally {
      if (current()) setLoading(false);
    }
  }
  useEffect(() => {
    const key = radarSnapshotKey(event);
    requestState.current.live = Boolean(token && owner !== 'local');
    setState(currentCache());
    setLoading(false);
    const onRadar = (incoming: Event) => {
      if ((incoming as CustomEvent).detail?.key !== key || !sameContext() || !requestState.current.live) return;
      // A refusal only removes; the read that received it still explains why.
      if ((incoming as CustomEvent).detail.refused) { setFailure(null); setState(currentCache()); return; }
      requestState.current.serial += 1;
      setFailure(null);
      const cached = currentCache();
      if (!cached) invalidateBrowserRadarResponse(key); // Removal/replacement also revokes a pending read when no binding exists yet.
      setState(cached); // The signal cannot supply or admit a snapshot.
      setDisplayTick(value => value + 1);
      setLoading(false);
    };
    const onAccount = (incoming: Event) => {
      if (incoming.type === 'storage' && (incoming as StorageEvent).key === key) { onRadar(new CustomEvent('crewcheck:radar-updated', {detail:{key}})); return; }
      if (incoming.type === 'storage' && ![null, 'crewcheck_auth_user', 'crewcheck_auth_token'].includes((incoming as StorageEvent).key)) return;
      requestState.current.serial += 1;
      requestState.current.skipAutomaticRead = true;
      requestState.current.live = incoming.type === 'crewcheck:auth-changed' && Boolean(token && owner !== 'local') && sameContext();
      setState(null);
      setLoading(false);
    };
    const accountEvents = ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired', 'storage'];
    const onPublication = () => {
      requestState.current.serial += 1;
      setState(currentCache());
      setLoading(false);
      setDisplayTick(value => value + 1);
    };
    window.addEventListener('crewcheck:radar-presentation-context-changed', onPublication);
    window.addEventListener('crewcheck:radar-updated', onRadar);
    for (const name of accountEvents) window.addEventListener(name, onAccount);
    if (!noticeEntry && !requestState.current.skipAutomaticRead) refresh(false);
    requestState.current.skipAutomaticRead = false;
    return () => {
      requestState.current.live = false;
      requestState.current.serial += 1;
      browserRadarGeneration(key).value += 1; // Cancel pending reads; keep an already accepted response for remount.
      window.removeEventListener('crewcheck:radar-presentation-context-changed', onPublication);
      window.removeEventListener('crewcheck:radar-updated', onRadar);
      for (const name of accountEvents) window.removeEventListener(name, onAccount);
    };
  }, [contextKey, token, noticeEntry]);
  useEffect(() => {
    const cached = currentCache();
    if (!cached) return;
    const expire = () => { setState(currentCache()); setDisplayTick(value => value + 1); };
    const timer = window.setTimeout(expire, Math.max(1, browserRadarDisplayDeadline(event, cached) - Date.now() + 1));
    window.addEventListener('focus', expire);
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', expire); };
  }, [snapshot, contextKey, token, displayTick]);
  const verified = validatedRadarForEvent(event,state);
  const gateInfo = radarGateInfo(event,verified);
  const status = gateInfo.status || 'Não confirmado';
  const operationalGate = gateInfo.gateSource === 'radar' && Boolean(gateInfo.gate);
  const manualGate = gateInfo.gateSource === 'manual' && Boolean(gateInfo.gate);
  const reportedGate = gateInfo.gateSource === 'reported' ? gateInfo.gate : '';
  const displayGate = operationalGate || manualGate ? gateInfo.gate : '';
  const visibleGate = displayGate || reportedGate;
  const gateInfoOpen = gateInfoOpenFor === contextKey;
  const gateSourceLabel = operationalGate ? 'Fonte operacional' : manualGate ? 'Informado por você' : '';
  const gateTime = displayGate && gateInfo.updatedAtEpochMs > 0
    ? new Intl.DateTimeFormat('pt-BR', {hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}).format(gateInfo.updatedAtEpochMs).replace(':','h')
    : '';
  const rosterDate = publishedGateDate(event.day?.date || event.canonical?.date);
  const rosterDay = rosterDate ? `${rosterDate.slice(8,10)}/${rosterDate.slice(5,7)}` : '';
  const latency = verified?.latencyMs ? `${verified.latencyMs} ms` : '—';
  const queryStatus = loading ? 'Atualizando Radar…' : displayGate && operationalGate ? 'Portão confirmado pelo Radar'
    : reportedGate ? ''
    : verified?.ok ? 'Voo localizado, sem portão confirmado' : radarAvailabilityLabel(state);
  // The last refresh brought no answer: the reading shown is the earlier one, with its own receipt.
  const keptGate = failure && verified && (operationalGate || reportedGate) && !loading ? new Intl.DateTimeFormat('pt-BR', {hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}).format(Number(verified.updatedAt)) : '';
  const queryDetail = (verified && failure?.message) || (state?.ok && !verified ? 'Resposta sem ocorrência atual confirmada.' : state?.message)
    || (loading ? 'Consultando fontes operacionais disponíveis.' : 'Nenhum dado operacional confirmado nesta consulta.');
  return <><Brand back/><section className="cz-panel-head"><h1>Radar de voos</h1><p>Voo da sua escala</p></section>
    <section className="cz-radar-screen" style={{gridTemplateColumns:'minmax(0,1fr)'}}>
      <article aria-label="Voo e portão de embarque">
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
          <strong>{airlineName} · {flight || 'Voo'}</strong>
          {rosterDay && <span>{rosterDay} · Escala (Brasília)</span>}
        </div>
        <h2 style={{marginBlock:'12px'}}>{event.origin} → {event.destination}</h2>
        <dl style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:12,margin:'0 0 16px',paddingBlockStart:12,borderTop:'1px solid var(--crew-border)'}}>
          <div><dt style={{color:'var(--crew-muted)'}}>Partida prevista</dt><dd style={{margin:0}}><strong>{safe(event.departure,'Não informada')}</strong></dd></div>
          <div><dt style={{color:'var(--crew-muted)'}}>Chegada prevista</dt><dd style={{margin:0}}><strong>{safe(event.arrival,'Não informada')}</strong></dd></div>
        </dl>
        <div style={{border:'1px solid var(--crew-border)',borderRadius:16,padding:14,background:'var(--crew-card-soft)'}} aria-live="polite">
          <div style={{fontSize:12,fontWeight:700,textTransform:'uppercase'}}>Portão de embarque</div>
          <div style={{display:'flex',alignItems:'center',gap:4}}>
            <strong data-radar-gate-value style={{display:'block',fontSize:'clamp(1.4rem,5vw,1.75rem)',color:operationalGate?'var(--crew-green)':visibleGate?'inherit':'var(--crew-warn)'}}>{visibleGate || 'Não confirmado'}</strong>
            {visibleGate && <button type="button" aria-label="Informações sobre o portão" aria-expanded={gateInfoOpen}
              onClick={() => setGateInfoOpenFor(gateInfoOpen ? null : contextKey)}
              style={{display:'inline-grid',placeItems:'center',minWidth:44,minHeight:44,padding:0,border:0,background:'transparent',color:'var(--crew-muted)',fontSize:'1.1rem',cursor:'pointer'}}><span aria-hidden="true">ⓘ</span></button>}
          </div>
          {reportedGate && verified?.radarRouting === 'oag-airlabs-v1' && <small>Fonte: {gateInfo.reportedProvider} · não confirmado{gateInfo.reportedCached === true ? ' · cache' : ''}</small>}
          {visibleGate && gateInfoOpen && <p style={{marginBlock:'4px 8px'}}>
            {reportedGate ? `Informado por ${gateInfo.reportedProvider || 'uma fonte do Radar'}${gateInfo.reportedCached === true ? ' (cache)' : ''}, sem confirmação operacional. ` : ''}
            O portão pode mudar. Confira no painel do aeroporto.
          </p>}
          {displayGate ? <div>{gateSourceLabel}{gateTime ? ` · ${manualGate ? 'Registrado' : 'Recebido'} às ${gateTime} (Brasília)` : ''}{gateInfo.terminal ? ` · Terminal ${gateInfo.terminal}` : ''}</div>
            : !reportedGate && <p style={{marginBlock:'6px 0'}}>{loading ? 'Consultando o portão deste voo.' : 'Confira o portão no canal oficial ou no painel do aeroporto.'}</p>}
        </div>
        {Boolean(gateInfo.operationalConflicts?.length) && <p role="note">Há divergência entre as informações. Os dados que você informou foram preservados.</p>}
      </article>
    </section>
    <section className="cz-toolbox" aria-label="Ações do Radar">
      <div className="cz-tool-actions">
        <button onClick={() => refresh(true)} disabled={loading}><Radar/> Atualizar Radar</button>
        <button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'weather' }))}><CloudSun/> Meteorologia</button>
      </div>
      {queryStatus && <p role="status">{queryStatus}</p>}
      {keptGate && <p role="status">Não foi possível atualizar agora. Portão recebido às {keptGate} (Brasília).</p>}
      <details>
        <summary>Detalhes do voo e da consulta</summary>
        <p>{radarFlightDateLabel(event)}</p>
        <p>Status: {gateInfo.reportedDetails?.status?.value || status}{gateInfo.statusSource === 'manual' ? ' · informado por você' : gateInfo.statusSource === 'radar' ? ' · fonte operacional' : gateInfo.reportedDetails?.status ? ` · informado por ${gateInfo.reportedDetails.status.provider}, a confirmar` : ' · sem confirmação operacional'}</p>
        <p>Matrícula: {gateInfo.registration || gateInfo.reportedDetails?.registration?.value || 'Não confirmada'}{gateInfo.registrationSource === 'manual' ? ' · informada por você' : gateInfo.registrationSource === 'radar' ? ' · fonte operacional' : gateInfo.reportedDetails?.registration ? ` · informada por ${gateInfo.reportedDetails.registration.provider}, a confirmar` : ''}</p>
        {event.status && <p>Planejamento da escala: {event.status}</p>}
        {gateInfo.plannedGate && <p>Portão na escala: {gateInfo.plannedGate} · não é confirmação em tempo real</p>}
        <p>{queryDetail}</p>
        {verified?.radarRouting === 'oag-airlabs-v1' && <div>
          {verified.provider && <p>Fonte da resposta: {providerLabel(verified.provider)}{verified.cached === true ? ' · cache' : ''}{verified.sourceReceivedAt ? ' · recebido às '+new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}).format(verified.sourceReceivedAt)+' (Brasília)' : ''}</p>}
          {verified.sourceTrail?.filter(x=>x.provider==='oag'||x.provider==='airlabs').map((x,i)=><p key={i}>{providerLabel(x.provider)}: {x.outcome==='reported-gate'?'portão informado, a confirmar':x.outcome==='no-gate'?'sem portão útil':x.outcome==='terminal-state'?'operação irregular ou cancelada':'sem resposta útil'}{x.cached===true?' · cache':x.networkAttempted===true?' · consultada nesta solicitação':''}</p>)}
        </div>}
        {verified?.latencyMs && <p>Tempo de resposta: {latency}</p>}
        <div className="cz-tool-actions">
          <button onClick={() => window.open(`https://www.google.com/search?q=${encodeURIComponent(`${flight} flight status ${event.origin} ${event.destination}`)}`, '_blank', 'noopener,noreferrer')}><Globe2/> Consultar voo</button>
        </div>
      </details>
    </section>
    <ManualGateEditor event={event}/></>;
}

type WeatherDisplayMode = 'both' | 'raw' | 'decoded';
type WeatherStationResult = {
  airport?: string;
  icao?: string;
  metar?: string;
  taf?: string;
  metarDecoded?: string[];
  tafDecoded?: string[];
  source?: { metar?: string; taf?: string };
  observedAt?: { metar?: string; taf?: string };
  monitoring?: { severity?: number; hazards?: Array<{ code: string; label: string }>; visibility?: number | null; ceiling?: number | null; windKt?: number; gustKt?: number };
  ok?: boolean;
};
function weatherSeverityLabel(value = 0) {
  if (value >= 3) return 'Mudança crítica';
  if (value >= 2) return 'Atenção operacional';
  if (value >= 1) return 'Acompanhar';
  return 'Sem critério crítico';
}
function WeatherDecoded({ lines }: { lines?: string[] }) {
  if (!lines?.length) return <p className="cc-weather-unavailable">Decodificação indisponível para este boletim.</p>;
  return <ul className="cc-weather-decoded">{lines.map((line, index) => <li key={`${line}-${index}`}>{line}</li>)}</ul>;
}
function WeatherReport({ title, raw, decoded, mode }: { title: string; raw?: string; decoded?: string[]; mode: WeatherDisplayMode }) {
  return <section className="cc-weather-report"><h3>{title}</h3>
    {mode !== 'decoded' && <pre>{raw || `${title} indisponível agora.`}</pre>}
    {mode !== 'raw' && <WeatherDecoded lines={decoded}/>}
  </section>;
}
function WeatherView({ event }: { event: ZeroLeg }) {
  const scheduled = [event.origin, event.destination].filter(Boolean).join(', ');
  const [query, setQuery] = useState(scheduled || 'SBBR');
  const [activeQuery, setActiveQuery] = useState(scheduled || 'SBBR');
  const [mode, setMode] = useState<WeatherDisplayMode>('decoded');
  const [weather, setWeather] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!scheduled) return;
    setQuery(scheduled);
    setActiveQuery(scheduled);
  }, [event.id, scheduled]);
  useEffect(() => {
    let alive = true;
    const airports = activeQuery.split(/[\s,;]+/).map((value) => value.trim().toUpperCase()).filter(Boolean).slice(0, 6).join(',');
    if (!airports) return;
    setLoading(true);
    fetch(`/api/aviation-weather?airports=${encodeURIComponent(airports)}&type=all&view=${mode}&v=1393`, { cache: 'no-store' })
      .then((response) => response.json())
      .then((payload) => { if (alive) setWeather(payload); })
      .catch((error) => { if (alive) setWeather({ ok: false, message: error?.message || 'Falha ao consultar meteorologia.' }); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [activeQuery, mode]);
  const requested = activeQuery.split(/[\s,;]+/).map((value) => value.trim().toUpperCase()).filter(Boolean).slice(0, 6);
  const stations: WeatherStationResult[] = requested.map((code) => weather?.stations?.[code]).filter(Boolean);
  const search = (submit: FormEvent) => {
    submit.preventDefault();
    const normalized = query.split(/[\s,;]+/).map((value) => value.trim().toUpperCase()).filter((value) => /^[A-Z]{3,4}$/.test(value)).slice(0, 6).join(', ');
    if (!normalized) return toast.error('Informe um código IATA ou ICAO válido, como BSB ou SBBR.');
    setQuery(normalized);
    setActiveQuery(normalized);
  };
  return <><Brand back/>
    <section className="cz-panel-head cc-weather-heading"><div><h1>Meteorologia</h1><p>Comece pela leitura fácil. O código METAR/TAF original continua disponível quando você precisar.</p></div><span><ShieldCheck/> Atualização operacional</span></section>
    <section className="cc-weather-console">
      <form onSubmit={search} className="cc-weather-search"><label><span>Aeroporto(s)</span><div><Search/><input value={query} onChange={(change) => setQuery(change.target.value.toUpperCase())} placeholder="Ex.: BSB, GRU ou SBBR"/><button type="submit" disabled={loading}>{loading ? 'Consultando…' : 'Pesquisar'}</button></div></label></form>
      <div className="cc-weather-mode" role="group" aria-label="Formato da meteorologia">
        <span>Exibição</span>
        <button className={mode === 'decoded' ? 'active' : ''} onClick={() => setMode('decoded')}>Leitura fácil</button>
        <button className={mode === 'raw' ? 'active' : ''} onClick={() => setMode('raw')}>Código original</button>
        <button className={mode === 'both' ? 'active' : ''} onClick={() => setMode('both')}>Os dois</button>
      </div>
      {scheduled && <div className="cc-weather-flight-window"><Plane/><div><strong>Consulta dos aeroportos da próxima etapa</strong><span>{rosterDisplayIso(event) || 'Data a confirmar'} · {event.origin} {safe(event.departure, 'horário a confirmar')} → {event.destination} {safe(event.arrival, 'horário a confirmar')}</span></div><small>Boletins disponíveis na consulta; não confirmam o tempo para a data do voo. METAR/SPECI é observação; TAF vale apenas no período informado no boletim.</small></div>}
    </section>
    {stations.length > 0 && <section className="cc-weather-stations">{stations.map((station) => {
      const severity = Number(station.monitoring?.severity || 0);
      const hazards = station.monitoring?.hazards || [];
      return <article key={`${station.airport}-${station.icao}`} className={`cc-weather-station severity-${Math.min(3, severity)}`}>
        <header><div><small>{station.airport && station.airport !== station.icao ? `${station.airport} · ` : ''}AERÓDROMO</small><h2>{station.icao || station.airport}</h2></div><span className="cc-weather-status">{weatherSeverityLabel(severity)}</span></header>
        <div className="cc-weather-source"><span><Wifi/> METAR: {station.source?.metar || 'fonte indisponível'}</span><span><CloudSun/> TAF: {station.source?.taf || 'fonte indisponível'}</span></div>
        {hazards.length > 0 && <div className="cc-weather-hazards">{hazards.map((hazard) => <span key={hazard.code}>{hazard.label}</span>)}</div>}
        <WeatherReport title="METAR / SPECI" raw={station.metar} decoded={station.metarDecoded} mode={mode}/>
        <WeatherReport title="TAF" raw={station.taf} decoded={station.tafDecoded} mode={mode}/>
      </article>;
    })}</section>}
    {!loading && !weather?.ok && <article className="cz-empty-real cc-weather-empty"><CloudSun/><h2>METAR/TAF indisponível agora</h2><p>{weather?.message || 'A fonte não respondeu. Tente novamente sem recarregar o sistema.'}</p></article>}
    <section className="cc-weather-alert-policy"><Bell/><div><h2>Alertas sem excesso</h2><p>O Telegram avisa somente piora crítica dentro da janela do voo: cruzamento de teto/visibilidade, trovoada, cortante, granizo, fenômeno congelante ou vento forte. Boletim repetido, melhora e mudança leve ficam silenciosos.</p><code>/alertameteo on</code><code>/alertameteo off</code></div></section>
    <p className="cc-weather-disclaimer">A decodificação é apoio de leitura e não substitui METAR/SPECI, TAF, ATIS, despacho, NOTAM nem orientação operacional oficial.</p>
  </>;
}
function moneyBRL(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Não calculável';
  return `R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function durationHours(event: ZeroLeg) {
  const start = eventStartDateTime(event).getTime();
  const end = eventEndDateTime(event).getTime();
  return Math.max(0, (end - start) / 36e5);
}
function currentWeekBounds() {
  const now = new Date();
  const start = new Date(now); start.setHours(0, 0, 0, 0); start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const end = new Date(start); end.setDate(start.getDate() + 7);
  return { start, end };
}

type ActCompensationConfig = {
  kmMetric: number;
  dayKmMetric: number;
  nightKmMetric: number;
  reserveHourMetric: number;
  standbyHourMetric: number;
  chiefPerSector: number;
  /** Cabin only, when the account has no manual amount per leg. */
  chiefEstimated?: boolean;
  chiefChoices?: ChiefChoices;
  chiefMonths?: readonly string[];
  chiefProfile?: boolean;
  instructionChoices?: ChiefChoices;
  instructionEstimated?: boolean;
  instructorPerSector: number;
  nightHourMetric: number;
  basePay: number;
  baseConfigured: boolean;
  /** The base is the ACT salary of the function: no amount typed or reviewed. */
  baseFromAct?: boolean;
  baseLabel?: string;
  fixedAdditionsConfigured: boolean;
  additionsLabel?: string;
  fixedAdditions: number;
  inssDeduction: number;
  irrfDeduction: number;
  otherDeductions: number;
  fgtsRate: number;
  configured: boolean;
  source: string;
  requiresManualFunction: boolean;
  pendingTariff?: { productionMonth: string; rateMonth: string; reason: 'awaiting_december_2026_inpc' };
  /** Default rates still in use that are estimates; reviewed and manual rates never are. */
  tariffEstimate?: { km: boolean };
};
type FlightEarningRow = {
  iso: string;
  id: string;
  date: string;
  flight: string;
  route: string;
  workType: string;
  km: number;
  distanceKnown: boolean;
  rotationPending?: boolean;
  distanceBasis?: 'geographic_estimate' | 'unavailable';
  confirmedRemunerableKm?: null;
  // Legacy numeric buckets select tariffs; they do not measure physical night KM.
  kmGrouping?: 'base_and_premium_tariff';
  timeKnown: boolean;
  dayKm: number;
  nightKm: number;
  metric: number;
  production: number;
  dayProduction: number;
  nightProduction: number;
  chief: number;
  instructor: number;
  night: number;
  total: number;
  chiefEligible: boolean;
  chiefKey?: string;
  chiefMarkable?: boolean;
  legKey?: string;
  instructing?: boolean;
  instructorEvidence?: boolean;
  dayRateApplied: number;
  nightRateApplied: number;
  payRule: string;
  extraFlight: boolean;
  source: string;
};
type PerDiemRow = {
  partial: boolean;
  eventId: string;
  originIso: string;
  occurrenceIso?: string;
  referenceDateBasis?: 'latam_observed_tuesday_flight_supper';
  date: string;
  iso: string;
  label: string;
  value: number;
  currency: PerDiemCurrency;
  convertedBRL: number | null;
  source: string;
  airport: string;
  rateKey: PerDiemRateKey;
  rateSource: string;
  rateVersion: string;
  exchangeRate: number | null;
  fxReferences?:FxQuote[];
  expectedPaymentDate?:string;
  expectedPaymentTimezone?:string;
  calculationStart: string;
  calculationEnd: string;
};
function readNumberSetting(key: string, fallback = 0): number {
  const raw = storage.get(key, String(fallback)).replace(',', '.');
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}
function readOptionalNumberSetting(key: string): number | null {
  const raw = storage.get(key, '').trim().replace(',', '.');
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}
function moneyCurrency(value: number, currency: PerDiemCurrency): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}
function loadAirportPerDiemOverrides(): AirportPerDiemOverrides {
  try {
    const parsed = JSON.parse(storage.get('crewcheck_perdiem_airport_rules_json', '{}'));
    return parsed && typeof parsed === 'object' ? parsed as AirportPerDiemOverrides : {};
  } catch {
    return {};
  }
}
function rosterFinancialDate(roster: CrewRoster): string {
  const year = Number(roster.year);
  const month = Number(roster.month);
  if (Number.isInteger(year) && year >= 2000 && Number.isInteger(month) && month >= 1 && month <= 12) {
    return year + '-' + String(month).padStart(2, '0') + '-01';
  }
  return new Date().toISOString().slice(0, 10);
}

function loadActCompensationConfig(roster: CrewRoster): ActCompensationConfig {
  const act = resolveActFinancialRules(roster);
  const effectiveDate = rosterFinancialDate(roster);
  const cabin=act.profileLabel==='Comissário(a) - ACT 2025/2027';
  const variableReference=cabin?cabinSalaryRateReference(`${roster.year}-${String(roster.month).padStart(2,'0')}`):null;
  const pilotReference=pilotSalaryRates(`${roster.year}-${String(roster.month).padStart(2,'0')}`,act.salary,act.requiresManualFunction);
  const defaultRates=cabin?(variableReference||{dayKm:NaN,nightKm:NaN,reserveHour:NaN,standbyHour:NaN}):pilotReference.rates;
  const estimatedDefaults=cabin?Boolean(variableReference?.estimated):pilotReference.estimated;
  const legacyMetric = readOptionalNumberSetting('crewcheck_act_km_metric_brl');
  const dayOverride = readOptionalNumberSetting('crewcheck_act_day_km_metric_brl');
  const nightOverride = readOptionalNumberSetting('crewcheck_act_night_km_metric_brl');
  const reserveOverride = readOptionalNumberSetting('crewcheck_act_reserve_hour_brl');
  const standbyOverride = readOptionalNumberSetting('crewcheck_act_standby_hour_brl');
  const learnedDay = confirmedRateValueAt('salary.dayKm', effectiveDate);
  const learnedNight = confirmedRateValueAt('salary.nightKm', effectiveDate);
  const learnedReserve = confirmedRateValueAt('salary.reserveHour', effectiveDate);
  const learnedStandby = confirmedRateValueAt('salary.standbyHour', effectiveDate);
  const learnedBase = confirmedRateValueAt('salary.base', effectiveDate);
  const kmEstimate = (dayOverride ?? legacyMetric ?? learnedDay) === null || (nightOverride ?? learnedNight) === null;
  const hourEstimate = (reserveOverride ?? learnedReserve) === null || (standbyOverride ?? learnedStandby) === null;
  const dayKmMetric = dayOverride ?? legacyMetric ?? learnedDay ?? defaultRates.dayKm;
  const nightKmMetric = nightOverride ?? learnedNight ?? defaultRates.nightKm;
  const reserveHourMetric = reserveOverride ?? learnedReserve ?? defaultRates.reserveHour;
  const standbyHourMetric = standbyOverride ?? learnedStandby ?? defaultRates.standbyHour;
  const chiefPerSector = readNumberSetting('crewcheck_act_chief_sector_brl', 0);
  const instructorPerSector = readNumberSetting('crewcheck_act_instructor_sector_brl', 0);
  const ownBase = readOptionalNumberSetting('crewcheck_salary_base_brl') ?? learnedBase;
  const actBase = ownBase === null && !act.requiresManualFunction ? actBasePay(actSalaryRole(roster, cabin ? '' : act.functionLabel), effectiveDate.slice(0, 7)) : null;
  const basePay = ownBase ?? actBase ?? 0;
  const ownAdditions = readOptionalNumberSetting('crewcheck_salary_fixed_additions_brl');
  const equipmentPay = ownAdditions === null && !cabin && !act.requiresManualFunction ? actEquipmentPay(actSalaryRole(roster, act.functionLabel), effectiveDate.slice(0, 7)) : null;
  const fixedAdditions = ownAdditions ?? equipmentPay ?? 0;
  const inssDeduction = readNumberSetting('crewcheck_salary_inss_brl', 0);
  const irrfDeduction = readNumberSetting('crewcheck_salary_irrf_brl', 0);
  const otherDeductions = readNumberSetting('crewcheck_salary_other_deductions_brl', 0);
  const fgtsRate = Math.min(100, Math.max(0, readNumberSetting('crewcheck_salary_fgts_rate', 0)));
  const configured = dayKmMetric > 0 || nightKmMetric > 0 || reserveHourMetric > 0
    || standbyHourMetric > 0 || chiefPerSector > 0 || instructorPerSector > 0
    || basePay > 0 || fixedAdditions > 0;
  const hasOverride = [dayOverride, nightOverride, reserveOverride, standbyOverride, legacyMetric].some((value) => value !== null);
  const hasLearned = [learnedDay, learnedNight, learnedReserve, learnedStandby, learnedBase].some((value) => value !== null);
  return applyMonthlySalaryInputs({
    // This reason is specific to the documented December/2026 adjustment;
    // it neither supplies a tariff nor extends the previous reference window.
    ...(estimatedDefaults && (kmEstimate || hourEstimate) ? { tariffEstimate: { km: kmEstimate } } : {}),
    pendingTariff: cabin && !act.requiresManualFunction && roster.year === 2026 && roster.month === 11 && cabinSalaryRatePendingScope(roster)
      && (!Number.isFinite(dayKmMetric) || !Number.isFinite(nightKmMetric))
      ? {productionMonth:'2026-11',rateMonth:'2026-12',reason:'awaiting_december_2026_inpc' as const} : undefined,
    kmMetric: dayKmMetric,
    dayKmMetric,
    nightKmMetric,
    reserveHourMetric,
    standbyHourMetric,
    chiefPerSector,
    ...(cabin && { chiefChoices: parseChiefChoices(storage.get(CHIEF_LEGS_SETTING, '')), chiefMonths: parseChiefMonths(storage.get(CHIEF_MONTHS_SETTING, '')), chiefProfile: isCabinChief(), chiefEstimated: readOptionalNumberSetting('crewcheck_act_chief_sector_brl') === null }),
    instructorPerSector,
    instructionChoices: parseChiefChoices(storage.get(INSTRUCTION_LEGS_SETTING, '')),
    instructionEstimated: cabin && readOptionalNumberSetting('crewcheck_act_instructor_sector_brl') === null,
    nightHourMetric: 0,
    basePay,
    baseConfigured: ownBase !== null || actBase !== null,
    baseFromAct: actBase !== null,
    fixedAdditionsConfigured: ownAdditions !== null || equipmentPay !== null,
    ...(equipmentPay !== null && { additionsLabel: EQUIPMENT_PAY_LABEL }),
    fixedAdditions,
    inssDeduction,
    irrfDeduction,
    otherDeductions,
    fgtsRate,
    configured,
    source: act.profileLabel + ' · ' + act.legalReference
      + (hasOverride ? ' · calibração manual da conta' : '') + (hasLearned ? ' · demonstrativo revisado da conta' : '')
      + (cabin?' · '+(variableReference?.description||'Reajuste/tarifa da competência sem evidência; não calculável'):' · '+pilotReference.description)
      + ' · tarifa majorada das 18:00 às 05:59 e em domingos e feriados, dividida por minuto dentro do trecho, como no demonstrativo mensal da empresa; distância geográfica estimada',
    requiresManualFunction: act.requiresManualFunction,
  },`${roster.year}-${String(roster.month).padStart(2,'0')}`,readMonthlyFinancialSettings(`${roster.year}-${String(roster.month).padStart(2,'0')}`));
}
function normalizeCrewNameForFinance(value: unknown): string {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
function currentUserNameTokens(roster: CrewRoster): string[] {
  const raw = normalizeCrewNameForFinance(getStoredUser()?.name || roster.crewName || '');
  return raw.split(' ').filter((part) => part.length >= 3);
}
function firstCrewListed(event: ZeroLeg): string {
  const crew = Array.isArray(event.crew) ? event.crew : [];
  return normalizeCrewNameForFinance(crew[0] || '');
}
function userIsFirstCcm(event: ZeroLeg, roster: CrewRoster): boolean {
  if (event.leg?.crewAssociation) return event.leg.ccmBonusStatus === 'confirmed'; // Preserve independent evidence; display names cannot mint it.
  const first = firstCrewListed(event);
  if (!first) return false;
  const tokens = currentUserNameTokens(roster);
  if (!tokens.length) return false;
  return tokens.some((token) => first.includes(token));
}
/** The role shown on the duty card. It must match the salary forecast, so both read flightRole. */
function homeFlightRole(event: ZeroLeg): HomeFlightRole {
  const facts = { iso: rosterDisplayIso({ ...event, operationalTimeZone: (event as any).operationalTimeZone || ROSTER_DISPLAY_TIME_ZONE }) || '', extra: financialFlightRule(event).extra, listedFirst: userIsFirstCcm(event, { crewName: '' } as CrewRoster) };
  const role = flightRole(event, facts, parseChiefChoices(storage.get(CHIEF_LEGS_SETTING, '')), parseChiefMonths(storage.get(CHIEF_MONTHS_SETTING, '')), isCabinChief());
  return { ...role, instructing: parseChiefChoices(storage.get(INSTRUCTION_LEGS_SETTING, ''))[role.legKey] === true };
}
function flightDistanceKmFromEvent(event: ZeroLeg): number {
  const from = airportPoint(event.origin) || airportDistancePoint(event.origin);
  const to = airportPoint(event.destination) || airportDistancePoint(event.destination);
  if (!from || !to) return 0;
  return Math.round(routeDistanceKm(from, to));
}
function perDiemConfig(roster: CrewRoster, effectiveDate: string, applicability: FinancialActSnapshot = readFinancialActApplicability()) {
  // Product preset is explicitly labelled and separate from employment proof.
  // Existing personal declarations/values retain their own source and fences.
  const act = resolveActFinancialRules(roster);
  const references = confirmedPerDiemReferencesAt(effectiveDate);
  const learnedMealRate = references.mainMeal, learnedMeal = learnedMealRate?.value ?? null;
  const domesticOverride = readOptionalNumberSetting('crewcheck_perdiem_rate_domestic');
  const rateArchiveIssue = references.state === 'invalid'
    ? 'Histórico local de tarifas inválido; valores preservados para revisão.'
    : references.state === 'unavailable' ? 'Referências locais indisponíveis; revise neste dispositivo.' : null;
  const owned = (value: number, personal: boolean, manual = false): OwnedAllowanceValue => ({
    value, source: manual ? 'manual' : personal ? 'personal_reference' : 'learned',
    description: manual ? 'Calibração manual desta conta; previsão não comprova pagamento.' + (references.state === 'missing' ? ' Referência revisada não salva neste dispositivo.' : '')
      : personal ? 'premissa pessoal recorrente para previsão; tarifa empresarial e pagamento não confirmados.'
      : 'Tarifa revisada nesta conta e dispositivo para o período; previsão não comprova pagamento.',
    version: manual ? 'account-manual-allowance-v1' : personal ? 'account-personal-allowance-v1' : 'account-reviewed-allowance-v1',
  });
  const resolveSlot = (category: PerDiemRateKey, slot: AllowanceSlot) => {
    let selected: OwnedAllowanceValue | null = null;
    if (category === 'domestic') {
      if (slot === 'taxi' && references.taxi !== null) selected = owned(references.taxi, Boolean(references.personal?.taxi));
      else if (slot === 'breakfast') {
        if (references.breakfast !== null) selected = owned(references.breakfast, Boolean(references.personal?.breakfast));
        else if (domesticOverride !== null) selected = owned(perDiemSlotAmount(domesticOverride, 'breakfast', act.breakfastPercent), false, true);
      } else if (slot === 'mainMeal') {
        const ownerConfirmed = learnedMealRate?.confirmed === true || references.personal?.mainMeal === true;
        if (ownerConfirmed && learnedMeal !== null) selected = owned(learnedMeal, Boolean(references.personal?.mainMeal));
        else if (domesticOverride !== null) selected = owned(domesticOverride, false, true);
        else if (learnedMeal !== null) selected = owned(learnedMeal, Boolean(references.personal?.mainMeal));
      }
    } else {
      const manual = readOptionalNumberSetting('crewcheck_perdiem_rate_' + category);
      if (manual !== null) selected = owned(perDiemSlotAmount(manual, slot === 'breakfast' ? 'breakfast' : 'mainMeal', act.breakfastPercent), false, true);
    }
    return resolveSharedAllowanceSlot({ category, slot, date: effectiveDate, context: applicability, owned: selected, archiveIssue: rateArchiveIssue,roster });
  };
  const domestic = resolveSlot('domestic', 'mainMeal'), breakfast = resolveSlot('domestic', 'breakfast'), taxi = resolveSlot('domestic', 'taxi');
  const rates = Object.fromEntries(act.perDiem.map(rule => {
    const selected = rule.key === 'domestic' ? domestic : resolveSlot(rule.key, 'mainMeal');
    return [rule.key, { ...rule, mainMeal: selected.kind === 'forecast' ? selected.value! : NaN }];
  })) as Record<PerDiemRateKey, { key: PerDiemRateKey; label: string; currency: PerDiemCurrency; mainMeal: number }>;
  return { act, rates, resolveSlot, breakfastPercent: act.breakfastPercent,
    domesticBreakfast: breakfast.kind === 'forecast' ? breakfast.value! : NaN,
    taxiRate: taxi.kind === 'forecast' ? taxi.value : null, personalReferences: references.personal, rateArchiveIssue,
    domesticMainMealSource: domestic.source, domesticBreakfastSource: breakfast.source,
    airportOverrides: loadAirportPerDiemOverrides(), source: domestic.reason,
  };
}
function calculatePerDiem(events: ZeroLeg[], roster: CrewRoster, now = new Date()) {
  const airportOverrides = loadAirportPerDiemOverrides();
  const rows: PerDiemRow[] = [];
  const applicability = readFinancialActApplicability();
  const referenceRows: PerDiemRow[] = [];
  const referenceInspections: Array<{iso:string;currency:string;publishedFloorMinor:number;reason:string}> = [];
  const seen = new Set<string>();
  const taxiDepartures = new Map<string, { iso: string; window: string; event: ZeroLeg; start: Date; end: Date }>();
  const breakfastKeyPending = new Map<string, { iso: string; originIso: string; airport: string; pendingKind: 'source_coverage'; reason: string }>();
  const pendingAirports = new Set<string>();
  const unclassifiedItems: Array<{ iso: string; airport: string; reason?: string; pendingKind?: 'taxi_rate' | 'source_coverage' | 'allowance_reference'; sourceIssueId?: string; actCause?: FinancialActPendingCause; originIso?: string }> = aimsFlightSourceCoveragePending(roster, events);
  const usedRateKeys = new Set<PerDiemRateKey>();
  const add = (event: ZeroLeg, iso: string, slot: string, label: string, source: string, calculationStart: Date, calculationEnd: Date, partial = false) => {
    const geography = resolveAllowanceOccurrenceGeography({ origin: event.origin, destination: event.destination, base: roster.base || '',
      breakfastAtProvenBase: slot === 'breakfast', overrides: airportOverrides, classify: resolvePerDiemRule });
    const classification = resolveLatamCabinAllowanceJourney({ geography, event, events, base: roster.base || '',
      airline: roster.airline || '', date: iso, context: applicability, classify: resolvePerDiemRule,roster });
    if (!classification.rateKey) {
      if (classification.airport) pendingAirports.add(classification.airport);
      unclassifiedItems.push({ iso, originIso:rosterOperationalIso(calculationStart), airport: classification.airport, reason: classification.reason });
      return;
    }
    const physicalIso=iso;
    const reference=latamSupperReference({event,slot,rateKey:classification.rateKey,iso,roster,context:applicability});
    if(reference.pendingReason){
      for(const candidate of new Set([physicalIso,reference.candidateIso].filter(Boolean)))unclassifiedItems.push({iso:candidate!,originIso:rosterOperationalIso(calculationStart),airport:classification.airport,reason:reference.pendingReason});
      return;
    }
    iso=reference.iso;
    // Entitlement dedup remains keyed by the physical meal window, even when
    // a documented financial reference belongs to the preceding cycle.
    const key = physicalIso + '-' + slot;
    if (seen.has(key)) return;
    seen.add(key);
    usedRateKeys.add(classification.rateKey);
    const cfg = perDiemConfig(roster, iso, applicability);
    const rate = cfg.rates[classification.rateKey];
    const selected = cfg.resolveSlot(classification.rateKey, slot === 'breakfast' ? 'breakfast' : 'mainMeal');
    if (selected.kind === 'pending' || selected.value === null || !selected.currency) {
      unclassifiedItems.push({ iso, originIso:rosterOperationalIso(calculationStart), airport: classification.airport, pendingKind: 'allowance_reference', reason: selected.reason, ...(selected.actCause ? { actCause: selected.actCause } : {}) });
      if (selected.reference?.state === 'unresolved_scope' && selected.reference.publishedFloorMinor !== null && selected.reference.currency) {
        referenceInspections.push({ iso, currency: selected.reference.currency, publishedFloorMinor: selected.reference.publishedFloorMinor, reason: selected.reason });
      }
      return;
    }
    const value = selected.value, currency = selected.currency;
    if (!Number.isFinite(value) || value < 0 || !rate) {
      unclassifiedItems.push({ iso, originIso:rosterOperationalIso(calculationStart), airport: classification.airport, reason: 'Valor da referência de diária inválido para o período.' });
      return;
    }
    if (selected.kind === 'reference') unclassifiedItems.push({ iso, originIso:rosterOperationalIso(calculationStart), airport: classification.airport, pendingKind: 'allowance_reference', reason: selected.reason });
    const target = selected.kind === 'reference' ? referenceRows : rows;
    target.push({
      eventId: event.id,
      originIso: rosterOperationalIso(calculationStart),
      ...reference,
      partial,
      ...(currency!=='BRL'&&event.kind==='flight'&&!financialPublishedFlightIntervalIssue([event])&&event.salaryClockKnown!==false?{expectedPaymentDate:rosterOperationalIso(eventStartDateTime(event)),expectedPaymentTimezone:'America/Sao_Paulo'}:{}),
      date: dateChip(new Date(iso + 'T12:00:00')),
      iso,
      label,
      value,
      currency: currency,
      // FX is projected separately from native entitlements using dated quotes.
      convertedBRL: currency === 'BRL' ? value : null,
      source: source + (reference.occurrenceIso ? ` · janela prevista pela escala em ${reference.occurrenceIso} · data de referência da previsão em ${reference.iso} · padrão observado em demonstrativo para trecho de terça` : '') + ' · relógio da escala BRT (UTC-03) · ' + rate.label + ' · ' + (classification !== geography ? classification.reason : selected.reference ? classification.reason : 'Categoria geográfica da ocorrência; sem declaração de aplicabilidade do ACT por esta classificação.') + ' · ' + selected.reason + ' · vigência consultada em ' + iso
        + ' · versão ' + selected.version + (selected.reference?.sourceUrls.length ? ' · fontes: ' + selected.reference.sourceUrls.join(' ; ') : '')
        + (classification.rateKey==='domestic'&&(slot==='breakfast'?cfg.personalReferences?.breakfast:cfg.personalReferences?.mainMeal)?' · premissa pessoal recorrente para previsão; tarifa empresarial e pagamento não confirmados':''),
      airport: classification.airport,
      rateKey: classification.rateKey,
      rateSource: selected.source,
      rateVersion: selected.version,
      exchangeRate: currency === 'BRL' ? 1 : null,
      calculationStart: calculationStart.toISOString(),
      calculationEnd: calculationEnd.toISOString(),
    });
  };
  const operational = events.filter(isOperationalEvent);
  const processedFlightJourneys = new Set<string>();
  for (const event of operational) {
    const code = financialEventCode(event);
    let activityKind: 'flight' | 'reserve' | 'standby' | 'training' | 'stay_external' | 'stay_base' | 'other' = 'other';
    let start = eventStartDateTime(event);
    let end = eventEndDateTime(event);
    let enginesOff: Date | null = null;
    let representative = event;
    let dutyFlights: ZeroLeg[] = [event];

    if (event.kind === 'flight') {
      const journeyKey = financialJourneyGroupKey(event);
      if (processedFlightJourneys.has(journeyKey)) continue;
      processedFlightJourneys.add(journeyKey);
      dutyFlights = operational.filter(candidate =>
        candidate.kind === 'flight' && financialJourneyGroupKey(candidate) === journeyKey
      ).sort((a, b) => eventStartDateTime(a).getTime() - eventStartDateTime(b).getTime());
      representative = dutyFlights[0] || event;
      const last = dutyFlights[dutyFlights.length - 1] || event;
      start = eventStartDateTime(representative);
      const report = String(representative.canonical?.leg?.presentationTime || (representative.day as any)?.dutyReport || '').trim();
      start = rosterPresentationBeforeDeparture(start, report) || new Date(NaN);
      enginesOff = eventEndDateTime(last);
      end = enginesOff;
      activityKind = 'flight';
    } else if (/\b(HSB|HSBE|SOBREAVISO)\b/.test(code)) {
      activityKind = 'standby';
    } else if (/\b(ASB|RES|RESERVA|RSV)\b/.test(code)) {
      activityKind = 'reserve';
    } else if (event.kind === 'stay' || event.canonical?.kind === 'stay' || (event.day as any)?.continuityInferred || event.hotel || /PERNOITE|LAYOVER|ESTADIA|DESCANSO_BASE_CONTINUIDADE/.test(code)) {
      const atBase = Boolean((event.day as any)?.continuityAtBase)
        || String((event.day as any)?.continuityLocation || event.destination || event.origin).toUpperCase() === String(roster.base || '').toUpperCase();
      activityKind = atBase ? 'stay_base' : 'stay_external';
    } else if (/\b(CRM|TREIN|TRAIN|SIM|CHECK|CBF|EMER|RCFI)\b/.test(code)) {
      activityKind = 'training';
    }

    // Calendar bounds keep a published stay visible, but cannot prove service
    // or availability during a meal window outside the contractual base.
    const evidenceIssue = financialIntervalEvidenceIssue(dutyFlights, { requireStayIntervalEvidence: activityKind === 'stay_external' });
    if (evidenceIssue || allowanceIntervalState(start, end) !== 'available') {
      const iso = rosterOperationalIso(eventStartDateTime(representative));
      unclassifiedItems.push({ iso, airport: String(representative.origin || ''), pendingKind:'source_coverage', reason: `Intervalo operacional incompleto: ${evidenceIssue || 'apresentação ou fim inválido'}. Relógio da escala BRT (UTC-03).` });
      // Preserve only meals proved by literal flight intervals. Unknown APZ
      // still blocks duty completeness, base breakfast and taxi. Do not extend
      // to preflight, connections or arrival+30 in this partial-evidence path.
      if (activityKind==='flight' && evidenceIssue==='Apresentação publicada ausente ou estimada.' && !financialPublishedFlightIntervalIssue(dutyFlights)) {
        for (const flight of dutyFlights) {
          const knownStart=eventStartDateTime(flight),knownEnd=eventEndDateTime(flight);
          if (allowanceIntervalState(knownStart,knownEnd)!=='available') continue;
          for (const occurrence of classifyAllowanceWindows({start:knownStart,end:knownEnd,kind:'flight',clockBasis:'roster_brt',breakfastIncluded:true})) {
            if (occurrence.slot==='breakfast') continue;
            const labels:Record<string,string>={lunch:'Almoço',dinner:'Jantar',supper:'Ceia'};
            add(flight,occurrence.iso,occurrence.slot,labels[occurrence.slot],`Trecho com partida/chegada publicadas · ${occurrence.window} · subtotal parcial; apresentação da jornada pendente`,knownStart,knownEnd,true);
          }
        }
      }
      continue;
    }

    const atContractualBase = (airport: string) => Boolean(roster.base) && String(airport || '').toUpperCase() === String(roster.base).toUpperCase();
    // Presence evidence, including intermediate base arrivals. Destination alone
    // does not establish presence during the breakfast window.
    const breakfastBasePresence: Array<{ start: Date; end: Date; eventId: string }> = [];
    if (activityKind === 'reserve' && atContractualBase(representative.origin)) breakfastBasePresence.push({ start, end, eventId: representative.id });
    if (activityKind === 'flight') {
      if (atContractualBase(representative.origin)) breakfastBasePresence.push({ start, end: eventStartDateTime(representative), eventId: representative.id });
      for (const flight of dutyFlights) if (atContractualBase(flight.destination)) {
        const arrival = eventEndDateTime(flight);
        breakfastBasePresence.push({ start: arrival, end: arrival, eventId: flight.id });
      }
    }

    // Taxi is a separate user-reported operational rule, never a meal percentage.
    // Existing interval evidence above excludes absent/estimated APZ.
    const taxi = (activityKind === 'flight' || activityKind === 'reserve')
      ? taxiPresentationOccurrence(start, atContractualBase(representative.origin)) : null;
    // An airport reserve and its activation prove the same commute, regardless
    // of input order. A later independent journey is not a duplicate commute.
    const activatedFromReserve = activityKind === 'flight' && operational.some(candidate => {
      const reserveCode = financialEventCode(candidate);
      if (candidate.kind === 'flight' || !/\b(ASB|RES|RESERVA|RSV)\b/.test(reserveCode)
        || /\b(HSB|HSBE|SOBREAVISO)\b/.test(reserveCode)
        || !atContractualBase(candidate.origin) || financialIntervalEvidenceIssue([candidate])) return false;
      const reserveStart = eventStartDateTime(candidate), reserveEnd = eventEndDateTime(candidate);
      return allowanceIntervalState(reserveStart, reserveEnd) === 'available'
        && start >= reserveStart && start <= reserveEnd;
    });
    // A published APZ at base is only a candidate: the dated multi-day key
    // must actually start here. An unknown key is a partial forecast, not zero.
    const breakfastStartOnly = breakfastBasePresence.length > 0 && latamCabinBreakfastStartOnly({ roster, date: rosterOperationalIso(start), context: applicability, classify: resolvePerDiemRule });
    const breakfastIncluded = Boolean((event.day as any)?.breakfastIncluded || (event.day as any)?.hotelBreakfastIncluded || (event as any)?.breakfastIncluded);
    if (breakfastStartOnly) {
      breakfastBasePresence.length = 0;
      if (!breakfastIncluded && atContractualBase(representative.origin) && !activatedFromReserve && (activityKind === 'reserve' || activityKind === 'flight')) {
        const keyEvidence=latamCabinBreakfastKeyStart({event:representative,start,kind:activityKind});
        if (keyEvidence==='start') breakfastBasePresence.push({start,end:start,eventId:representative.id});
        if (keyEvidence==='unknown') {
          const iso=rosterOperationalIso(start);
          breakfastKeyPending.set(iso,{iso,originIso:iso,airport:representative.origin,pendingKind:'source_coverage',reason:'Café pendente: apresentação na base dentro da janela, mas início da chave de programação publicada não comprovado. Critério operacional informado, sem homologação ACT.'});
        }
      }
    }
    if (taxi && !activatedFromReserve) {
      const identity = financialJourneyGroupKey(representative);
      if (identity === 'event:missing-id') {
        unclassifiedItems.push({ iso: taxi.iso, airport: representative.origin,
          reason: 'Táxi: identidade da ocorrência ausente; deslocamento não comprovado.' });
      } else {
        taxiDepartures.set(identity + ':departure:' + start.toISOString(), { ...taxi, event: representative, start, end });
      }
    }

    const occurrences = classifyAllowanceWindows({
      start,
      end,
      clockBasis: 'roster_brt',
      enginesOff,
      kind: activityKind,
      activated: event.kind === 'flight',
      originAtContractualBase: String(representative.origin || '').toUpperCase() === String(roster.base || '').toUpperCase(),
      destinationAtContractualBase: String((dutyFlights.at(-1) || representative).destination || '').toUpperCase() === String(roster.base || '').toUpperCase(),
      breakfastIncluded,
      breakfastBasePresence,
    });
    const source = activityKind === 'stay_external' ? 'Pernoite fora da base'
      : activityKind === 'reserve' ? 'Reserva no aeroporto'
      : activityKind === 'flight' ? 'Jornada: apresentação até motores cortados + 30 min'
      : 'Programação operacional';
    for (const occurrence of occurrences) {
      const labels: Record<string, string> = { breakfast: 'Café', lunch: 'Almoço', dinner: 'Jantar', supper: 'Ceia' };
      const slotHours: Record<string, [number, number]> = { breakfast: [5, 8], lunch: [11, 13], dinner: [19, 20], supper: [0, 1] };
      const [windowStartHour, windowEndHour] = slotHours[occurrence.slot] || [0, 23];
      const windowStart = rosterOperationalDateAt(occurrence.iso, windowStartHour);
      const windowEnd = rosterOperationalDateAt(occurrence.iso, windowEndHour);
      const occurrenceEvent = (occurrence.slot === 'breakfast' && occurrence.eventId ? dutyFlights.find(candidate => candidate.id === occurrence.eventId) : null) || dutyFlights.find((candidate, index) => {
        const candidateStart = eventStartDateTime(candidate).getTime();
        const candidateEnd = eventEndDateTime(candidate).getTime() + (index === dutyFlights.length - 1 ? 30 * 60_000 : 0);
        return candidateStart <= windowEnd.getTime() && candidateEnd >= windowStart.getTime();
      }) || (occurrence.slot === 'breakfast' && dutyFlights.at(-1)?.destination?.toUpperCase() === String(roster.base || '').toUpperCase() ? dutyFlights.at(-1)! : representative);
      add(occurrenceEvent, occurrence.iso, occurrence.slot, labels[occurrence.slot], `${source} · ${occurrence.window}${occurrence.slot === 'breakfast' ? (breakfastStartOnly ? ' · Critério operacional informado pelo usuário: início da chave de programação na base na janela do café; sem homologação ACT' : ' · Critério operacional informado pelo usuário: presença na base na janela do café; sem homologação ACT') : ''}`, start, end);
    }
  }
  // A later proven start on the same day resolves the one-café daily forecast.
  for (const [iso,item] of breakfastKeyPending) if (!seen.has(iso+'-breakfast')) unclassifiedItems.push(item);
  const taxiDays = new Set<string>();
  for (const taxi of [...taxiDepartures.values()].sort((a, b) => a.start.getTime() - b.start.getTime() || financialJourneyGroupKey(a.event).localeCompare(financialJourneyGroupKey(b.event)))) {
    // User-confirmed ceiling: one taxi allowance per operational BRT day.
    if (taxiDays.has(taxi.iso)) continue;
    taxiDays.add(taxi.iso);
    const cfg = perDiemConfig(roster, taxi.iso, applicability);
    const selected = cfg.resolveSlot('domestic', 'taxi');
    const value = selected.kind === 'forecast' ? selected.value : null;
    const source = 'Táxi previsto · Critério operacional informado pelo usuário: APZ na base · '
      + taxi.window + ' · máximo uma diária por dia · relógio da escala BRT (UTC-03) · sem homologação ACT';
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      unclassifiedItems.push({ iso: taxi.iso, airport: taxi.event.origin, pendingKind: 'taxi_rate', reason: source + ' · Tarifa de táxi para o período pendente. ' + selected.reason, ...(selected.actCause ? { actCause: selected.actCause } : {}) });
    } else {
      rows.push({ partial:false, eventId: taxi.event.id, originIso:taxi.iso, date: dateChip(new Date(taxi.iso + 'T12:00:00')), iso: taxi.iso,
        label: 'Táxi', value, currency: 'BRL', convertedBRL: value,
        source: source + ' · ' + selected.reason,
        airport: taxi.event.origin, rateKey: 'domestic', rateSource: selected.source, rateVersion: selected.version,
        exchangeRate: 1, calculationStart: taxi.start.toISOString(), calculationEnd: taxi.end.toISOString() });
    }
  }
  if (applicability.session && !applicability.isCurrent()) {
    rows.length = 0; referenceRows.length = 0; referenceInspections.length = 0;
    unclassifiedItems.push({ iso: '', airport: '', pendingKind: 'allowance_reference', reason: 'A sessão financeira mudou durante a consulta; atualize a previsão.' });
  }
  const monthlyRows = rowsForNominalFinancialCompetence(rows, roster);
  const monthlyReferenceRows = rowsForNominalFinancialCompetence(referenceRows, roster);
  const monthlyReferenceInspections = rowsForNominalFinancialCompetence(referenceInspections, roster);
  const referenceTotalsByCurrency = summarizeMinimumAllowanceRows(monthlyReferenceRows);
  const monthlyUnclassifiedItems = [...rowsForNominalFinancialCompetence(unclassifiedItems, roster), ...unclassifiedItems.filter(item => !item.iso)];
  const nativeSummary = summarizeNativeForecastRows(monthlyRows, monthlyUnclassifiedItems);
  const totalsByCurrency = nativeSummary.totalsByCurrency as Partial<Record<PerDiemCurrency, number>>;
  const monthlySummary = summarizeForecastRows(monthlyRows, monthlyUnclassifiedItems);
  const pendingCurrencies = monthlySummary.pendingCurrencies;
  const convertedTotalBRL = monthlySummary.convertedTotalBRL;
  const periods = observedAllowancePeriods(now, 'roster_brt');
  const cycle = periods.accumulation;
  const weeklyRows = rowsInObservedCycle(rows, cycle);
  const weeklySummary = summarizeForecastRows(weeklyRows, [...rowsInObservedCycle(unclassifiedItems, cycle), ...unclassifiedItems.filter(item => !item.iso)]);
  const weekly = weeklySummary.convertedTotalBRL;
  const previousWeeklyRows = rowsInObservedCycle(rows, periods.previous);
  const previousWeeklySummary = summarizeForecastRows(previousWeeklyRows, [...rowsInObservedCycle(unclassifiedItems, periods.previous), ...unclassifiedItems.filter(item => !item.iso)]);
  const currencySummary = !nativeSummary.complete ? (Object.keys(nativeSummary.knownTotalsByCurrency).length ? 'Subtotal estimado: '+Object.entries(nativeSummary.knownTotalsByCurrency).map(([currency,value])=>moneyCurrency(value,currency as PerDiemCurrency)).join(' · ') : nativeSummary.state === 'no_data' ? 'Sem itens previstos' : 'Não calculável') : (Object.entries(totalsByCurrency) as Array<[PerDiemCurrency, number]>)
    .map(([currency, value]) => moneyCurrency(value, currency))
    .join(' · ');
  return {
    rows,
    referenceRows: monthlyReferenceRows,
    referenceInspections: monthlyReferenceInspections,
    referenceTotalsByCurrency,
    unclassifiedItems,
    monthlyUnclassifiedItems,
    monthlyRows,
    monthly: convertedTotalBRL,
    monthlySummary,
    nativeSummary,
    weekly,
    weeklyRows,
    weeklySummary,
    previousWeeklyRows,
    previousWeeklySummary,
    periods,
    totalsByCurrency,
    currencySummary,
    currencyCount: Object.keys(totalsByCurrency).length,
    pendingCurrencies,
    pendingAirports: Array.from(pendingAirports).sort(),
    usedRateKeys: Array.from(usedRateKeys),
    convertedComplete: monthlySummary.convertedComplete,
    cycle,
    configured: rows.length > 0,
  };
}
function nightHoursInsideWindow(start: Date | string, end: Date | string, operationalTimeZone = ROSTER_DISPLAY_TIME_ZONE): number {
  const from = rosterStrictInstant(start), until = rosterStrictInstant(end);
  if (!from || !until || until < from || !operationalTimeZone) return NaN;
  let clock: Intl.DateTimeFormat;
  try { clock = new Intl.DateTimeFormat('en-GB', { timeZone: operationalTimeZone, hour: '2-digit', hourCycle: 'h23' }); }
  catch { return NaN; }
  // Canonical instants retain elapsed time through DST folds/gaps. Classify
  // each minute in the explicitly supplied operational clock, never device TZ.
  let cursor = from.getTime(), total = 0;
  while (cursor < until.getTime()) {
    const hour = Number(clock.formatToParts(new Date(cursor)).find(part => part.type === 'hour')?.value);
    const next = Math.min(until.getTime(), (Math.floor(cursor / 60000) + 1) * 60000);
    if (hour >= 22 || hour < 5) total += next - cursor;
    cursor = next;
  }
  return total / 36e5;
}

function financialEventCode(event: ZeroLeg): string {
  return [
    event.flightNumber,
    event.title,
    flightWorkType(event),
    (event.day as any)?.type,
    (event.day as any)?.pairingCode,
    (event.day as any)?.rawText,
  ].join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

function financialFlightRule(event: ZeroLeg): { extra: boolean; reason: string } {
  const code = financialEventCode(event);
  const extra = flightWorkType(event) === 'PS' || /\b(DFS|EXTRA|EXTRAORDINARIO|EXTRAORDINARIA)\b/.test(code);
  if (extra) return { extra: true, reason: 'tarifa extra/DFS' };
  return { extra: false, reason: /\b(ASB|RES|RESERVA|RSV|HSB|HSBE|SOBREAVISO)\b/.test(code)
    ? 'acionamento: voo calculado normalmente'
    : 'tarifa regular' };
}

function isSundayOrConfiguredHoliday(event: ZeroLeg): boolean | null {
  const iso = rosterInstantIso(event.canonical ? event.canonical.startDateTime : eventStartDateTime(event), (event as any).operationalTimeZone === undefined ? ROSTER_DISPLAY_TIME_ZONE : (event as any).operationalTimeZone);
  if (!iso) return null;
  return isSpecialSalaryDate(iso);
}

function isSpecialSalaryDate(iso: string): boolean {
  const configured = storage.get('crewcheck_local_holiday_dates', '').split(',').map(value => value.trim()).filter(Boolean);
  return classifyBrazilCalendarDate(iso, configured).special;
}

function calculateSalary(events: ZeroLeg[], roster: CrewRoster, salaryScope = 'forecast') {
  const competencePrefix = nominalFinancialCompetencePrefix(roster);
  events = events.filter(event => Boolean(competencePrefix && rosterDisplayIso({ ...event, operationalTimeZone: (event as any).operationalTimeZone || ROSTER_DISPLAY_TIME_ZONE })?.startsWith(competencePrefix + '-')));
  const dsrFence = captureAuthSession();
  const cfg = loadActCompensationConfig(roster);
  const pendingRotations = new Set<ZeroLeg>();
  const flightEvents = dedupeProjectedLegs(events.filter((event) => event.kind === 'flight' && !event.placeholder), pendingRotations);
  const instructor = storage.get('crewcheck_instructor', '0') !== '0';
  const rows: FlightEarningRow[] = flightEvents.map((event) => {
    const km = event.origin && event.destination && event.origin !== event.destination ? flightDistanceKmFromEvent(event) : 0;
    const block = Math.max(0, durationHours(event));
    const nightHours = event.salaryClockKnown === false ? NaN : nightHoursInsideWindow(event.canonical ? event.canonical.startDateTime : eventStartDateTime(event), event.canonical ? event.canonical.endDateTime : eventEndDateTime(event), (event as any).operationalTimeZone === undefined ? ROSTER_DISPLAY_TIME_ZONE : (event as any).operationalTimeZone);
    const payRule = financialFlightRule(event);
    const holiday = isSundayOrConfiguredHoliday(event);
    // The tariff changes inside the leg, at 06:00, 18:00 and midnight.
    const premium = premiumKmFraction(event.canonical ? event.canonical.startDateTime : eventStartDateTime(event), event.canonical ? event.canonical.endDateTime : eventEndDateTime(event), (event as any).operationalTimeZone === undefined ? ROSTER_DISPLAY_TIME_ZONE : (event as any).operationalTimeZone, iso => isSpecialSalaryDate(iso));
    const timeKnown = event.salaryClockKnown !== false && Number.isFinite(nightHours) && holiday !== null && premium !== null;
    const nightKm = payRule.extra ? km : Math.min(km, Math.max(0, Math.round(km * (premium ?? 0))));
    const dayKm = Math.max(0, km - nightKm);
    const dayRateApplied = payRule.extra ? cfg.nightKmMetric : cfg.dayKmMetric;
    const nightRateApplied = cfg.nightKmMetric;
    const dayProduction = dayKm === 0 ? 0 : dayKm * dayRateApplied;
    const nightProduction = nightKm === 0 ? 0 : nightKm * nightRateApplied;
    const production = timeKnown ? dayProduction + nightProduction : NaN;
    const { legKey, chiefMarkable, chiefEligible } = flightRole(event, { iso: rosterDisplayIso({ ...event, operationalTimeZone: (event as any).operationalTimeZone || ROSTER_DISPLAY_TIME_ZONE }) || '', extra: payRule.extra, listedFirst: userIsFirstCcm(event, roster) }, cfg.chiefChoices, cfg.chiefMonths, cfg.chiefProfile);
    const chiefKey = cfg.chiefChoices && legKey;
    const chief = chiefEligible ? cfg.chiefPerSector : 0;
    const instructing = instructor && cfg.instructionChoices?.[legKey] === true;
    const instructorPay = instructing ? cfg.instructorPerSector : 0;
    const workType = flightWorkType(event) || 'OP';
    return {
      id: event.id,
      date: dateChip(event.date),
      iso: rosterDisplayIso({ ...event, operationalTimeZone: (event as any).operationalTimeZone || ROSTER_DISPLAY_TIME_ZONE }) || '',
      flight: safe(event.flightNumber, 'Voo'),
      route: safe(event.origin, '—') + ' → ' + safe(event.destination, '—'),
      workType,
      km,
      distanceKnown: Number.isFinite(km) && km > 0,
      ...(pendingRotations.has(event) && { rotationPending: true }),
      distanceBasis: Number.isFinite(km) && km > 0 ? 'geographic_estimate' : 'unavailable',
      confirmedRemunerableKm: null,
      kmGrouping: 'base_and_premium_tariff',
      timeKnown,
      dayKm,
      nightKm,
      metric: km > 0 ? production / km : 0,
      production,
      dayProduction,
      nightProduction,
      chief,
      instructor: instructorPay,
      night: nightProduction,
      total: production + chief + instructorPay,
      chiefEligible,
      ...(chiefKey && { chiefKey, chiefMarkable }),
      legKey,
      ...(instructing && { instructing, instructorEvidence: cfg.instructionEstimated ? cfg.baseConfigured : cfg.instructorPerSector > 0 }),
      dayRateApplied,
      nightRateApplied,
      payRule: isSundayOrConfiguredHoliday(event) ? `${payRule.reason} · domingo/feriado na tarifa dobrada` : payRule.reason,
      extraFlight: payRule.extra,
      source: cfg.source,
    };
  });
  const dutyOf = (index: number) => flightEvents[index].canonical?.journeyId || rows[index].iso;
  const chiefAmounts = cfg.chiefEstimated ? estimateChiefGratification(rows.map((row, index) => ({ duty: dutyOf(index), chief: row.chiefEligible, production: row.production })), cfg.baseConfigured ? cfg.basePay : null) : null;
  chiefAmounts?.forEach((amount, index) => { rows[index].chief = amount; rows[index].total += amount; });
  const instructionAmounts = cfg.instructionEstimated ? estimateInstruction(rows.map((row, index) => ({ duty: dutyOf(index), marked: row.instructing === true })), cfg.baseConfigured ? cfg.basePay : null) : null;
  instructionAmounts?.forEach((amount, index) => { rows[index].instructor = amount; rows[index].total += amount; });
  const activityEvents = events.filter((event) => event.kind !== 'flight' && isOperationalEvent(event));
  const reserveEvents = activityEvents.filter((event) => /\b(ASB|RES|RESERVA|RSV)\b/i.test(financialEventCode(event)));
  const standbyEvents = activityEvents.filter((event) => /\b(HSB|HSBE|SOBREAVISO)\b/i.test(financialEventCode(event)));
  const reserveFlightStarts = flightEvents.map((event) => eventStartDateTime(event));
  const reserveAssessment = assessSalaryActivities(reserveEvents, event => payableReserveHours(eventStartDateTime(event), eventEndDateTime(event), reserveFlightStarts), cfg.reserveHourMetric);
  const standbyAssessment = assessSalaryActivities(standbyEvents, durationHours, cfg.standbyHourMetric);
  const reserveHours = reserveAssessment.hours;
  const standbyHours = standbyAssessment.hours;
  const reserve = reserveAssessment.amount;
  const standby = standbyAssessment.amount;
  const sectors = flightEvents.length;
  const kmTotal = rows.reduce((sum, row) => sum + row.km, 0);
  const dayKmTotal = rows.reduce((sum, row) => sum + row.dayKm, 0);
  const nightKmTotal = rows.reduce((sum, row) => sum + row.nightKm, 0);
  const blockHours = flightEvents.reduce((sum, event) => sum + durationHours(event), 0);
  const chiefSectors = rows.filter((row) => row.chiefEligible).length;
  const nightHours = flightEvents.reduce((sum, event) => sum + (event.salaryClockKnown === false ? NaN : nightHoursInsideWindow(event.canonical ? event.canonical.startDateTime : eventStartDateTime(event), event.canonical ? event.canonical.endDateTime : eventEndDateTime(event), (event as any).operationalTimeZone === undefined ? ROSTER_DISPLAY_TIME_ZONE : (event as any).operationalTimeZone)), 0);
  const dayProduction = rows.reduce((sum, row) => sum + row.dayProduction, 0);
  const nightProduction = rows.reduce((sum, row) => sum + row.nightProduction, 0);
  const production = rows.reduce((sum, row) => sum + row.production, 0);
  const chief = rows.reduce((sum, row) => sum + row.chief, 0);
  const instructorPay = rows.reduce((sum, row) => sum + row.instructor, 0);
  const dsrMonth = competencePrefix || '';
  const dsrOwner = financialRateOwner() || '';
  const dsrContext = dsrFence.isCurrent() ? confirmedPayrollDsrContext(dsrMonth) : null;
  const monthlyInputs = readMonthlyFinancialSettings(dsrMonth);
  // Rates are source metadata only; amounts above remain produced by the existing engine.
  const rateInputs = ['salary.dayKm','salary.nightKm','salary.reserveHour','salary.standbyHour','salary.base'].map(key=>{const rate=confirmedRateAt(key,rosterFinancialDate(roster));return rate?{key,sourceFingerprint:rate.sourceFingerprint,revision:rate.revision,value:rate.value,effectiveFrom:rate.effectiveFrom,effectiveTo:rate.effectiveTo}:null;});
  const manualInputs = ['crewcheck_act_km_metric_brl','crewcheck_act_day_km_metric_brl','crewcheck_act_night_km_metric_brl','crewcheck_act_reserve_hour_brl','crewcheck_act_standby_hour_brl','crewcheck_act_chief_sector_brl','crewcheck_act_instructor_sector_brl','crewcheck_salary_base_brl','crewcheck_salary_fixed_additions_brl','crewcheck_salary_inss_brl','crewcheck_salary_irrf_brl','crewcheck_salary_other_deductions_brl','crewcheck_salary_fgts_rate'].map(key=>({key,value:readOptionalNumberSetting(key)}));
  const receipt = salaryDsrReceipt(dsrOwner,dsrMonth,JSON.stringify({version:'salary-engine-dsr-consumer:v1',roster:rosterFingerprint(roster),cfg,rateInputs,manualInputs,monthlyInputs,rows,reserveAssessment,standbyAssessment,dsrContext}),dsrFence,salaryScope);
  const knownFlight = (key:'production'|'chief'|'instructor')=>observedSalaryFlightSubtotal(rows,key);
  const dsr = consumeSalaryDsr({ownerId:dsrOwner,month:dsrMonth,receipt,context:dsrContext,isCurrent:dsrFence.isCurrent,parts:[
    {key:'base',amount:cfg.basePay,knownAmount:cfg.baseConfigured?cfg.basePay:null,complete:cfg.baseConfigured===true},
    {key:'fixedAdditions',amount:cfg.fixedAdditions,knownAmount:cfg.fixedAdditionsConfigured?cfg.fixedAdditions:null,complete:cfg.fixedAdditionsConfigured===true},
    // Current imports prove observed work, not an exhaustive category inventory.
    {key:'production',amount:null,knownAmount:!cfg.requiresManualFunction?knownFlight('production'):null,complete:false},
    {key:'reserve',amount:null,knownAmount:reserveAssessment.knownCount&&!cfg.requiresManualFunction?reserveAssessment.knownAmount:null,complete:false},
    {key:'standby',amount:null,knownAmount:standbyAssessment.knownCount&&!cfg.requiresManualFunction?standbyAssessment.knownAmount:null,complete:false},
    {key:'chief',amount:null,knownAmount:chiefAmounts||readOptionalNumberSetting('crewcheck_act_chief_sector_brl')!==null?knownFlight('chief'):null,complete:false},
    // The instructor switch only shows the choice; the legs marked in this account are the evidence.
    {key:'instructor',amount:null,knownAmount:knownFlight('instructor'),complete:false},
  ]});
  const gross = dsr.current&&dsr.composition.grossMinor!==null?dsr.composition.grossMinor/100:NaN;
  const inss = Math.max(0, cfg.inssDeduction);
  const irrf = Math.max(0, cfg.irrfDeduction);
  const otherDeductions = Math.max(0, cfg.otherDeductions);
  const fgts = gross * cfg.fgtsRate / 100;
  const net = salaryDisplaySummary('net',Number.isFinite(gross)?gross:null,Number.isFinite(gross),[dsrMonth],[monthlyInputs]).amount ?? NaN;
  return {
    rows,
    sectors,
    kmTotal,
    dayKmTotal,
    nightKmTotal,
    blockHours,
    chiefSectors,
    nightHours,
    reserveHours,
    standbyHours,
    reserveAssessment,
    standbyAssessment,
    production,
    dayProduction,
    nightProduction,
    reserve,
    standby,
    chief,
    instructorPay,
    night: nightProduction,
    gross,
    inss,
    irrf,
    otherDeductions,
    fgts,
    net,
    config: cfg,
    configured: cfg.configured,
    dsr,
  };
}
function PerDiemMonthView({ bundle, forecastOverride, controls, graph, rangeLabel, nextPayment, fxControl, onExchangeConfigured }: { bundle: BundleState; forecastOverride?: ReturnType<typeof calculatePerDiem> & { scopeIncomplete?: boolean }; controls?: ReactNode; graph?: ReactNode; rangeLabel?: string; nextPayment?: ReactNode; fxControl?:ReactNode; onExchangeConfigured?:()=>void }) {
  const privacy = useFinancialPrivacy();
  const moneyBRL = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? privacy.amount(`R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`) : 'Não calculável';
  const moneyCurrency = (value: number, currency: PerDiemCurrency) => privacy.amount(new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value));
  const [revision, setRevision] = useState(0);
  // A supplied scoped forecast is authoritative even when its coverage is partial.
  const forecast = useMemo(() => forecastOverride || calculatePerDiem(buildLegs(bundle.roster), bundle.roster), [forecastOverride, bundle.roster, revision]);

  const pendingTaxiRows = forecast.monthlyUnclassifiedItems.filter(item => item.pendingKind === 'taxi_rate');
  const itemCount = forecast.monthlyRows.length + pendingTaxiRows.length;
  const itemLabel = `${itemCount} ${itemCount === 1 ? 'item' : 'itens'}`;
  const currencyLabel = `${forecast.currencyCount} ${forecast.currencyCount === 1 ? 'moeda' : 'moedas'}`;
  const year = Number(bundle.roster.year), month = Number(bundle.roster.month);
  const competence = Number.isInteger(year) && year >= 2000 && Number.isInteger(month) && month >= 1 && month <= 12
    ? new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)))
    : 'não informada';

  function configureExchange() {
    const session = financialRateSession();
    if (!session) return;
    const currencies = (Object.keys(forecast.totalsByCurrency) as PerDiemCurrency[]).filter((currency) => currency !== 'BRL');
    let changed = false;
    for (const currency of currencies) {
      if (session !== financialRateSession()) { toast.error('A sessão mudou. O câmbio não foi aplicado à outra conta.'); return; }
      const key = 'crewcheck_fx_' + currency.toLowerCase() + '_brl';
      const value = prompt('Cotação de referência: 1 ' + currency + ' em BRL (use vírgula decimal)', privacy.hidden ? '' : storage.get(key, '').replace('.', ','));
      if (value === null) continue;
      if (session !== financialRateSession()) { toast.error('A sessão mudou. O câmbio não foi aplicado à outra conta.'); return; }
      const normalized = parseFinancialDecimal(value);
      if (!normalized || !Number.isFinite(Number(normalized)) || Number(normalized) <= 0) { toast.error('Informe uma cotação positiva válida.'); continue; }
      const asOf = prompt('Data de referência da cotação (AAAA-MM-DD)', '');
      if (asOf === null) continue;
      if (!validFinancialDay(asOf) || asOf > new Date().toISOString().slice(0, 10)) { toast.error('Informe uma data de referência válida, sem data futura.'); continue; }
      if (!writeFinancialSetting(key, normalized, session) || !writeFinancialSetting(key + '_reference', JSON.stringify({rate: normalized, asOf, source: 'Cotação informada nesta conta'}), session)) { toast.error('Não foi possível salvar o câmbio na sessão que abriu a revisão.'); return; }
      changed = true;
    }
    if (changed) { onExchangeConfigured?.(); setRevision((value) => value + 1); toast.success('Referência de câmbio atualizada para esta previsão.'); }
  }

  return <><Brand back/><section className="cc-per-diem-content" aria-label="Previsão de diárias">
    <FinancialScreen names={['overview']}><section className="cz-panel-head cz-panel-head-compact">
      <h1>Diárias</h1>
      {!controls && <p className="cc-per-diem-competence">Competência: {competence}</p>}
      {rangeLabel && !controls && <p>{rangeLabel}</p>}
      <p>Estimativa por moeda · sem confirmação de pagamento.</p>
      {forecast.monthlyRows.some(row => allowanceRowMark(row) === 'estimativa') && <p data-tariff-estimate>Café nacional estimado em 25% da refeição. Confira com o demonstrativo da LATAM.</p>}
      {forecast.monthlyRows.some(row => allowanceRowMark(row) === 'mínimo do ACT') && <p data-international-estimate>Diária internacional pelo mínimo do ACT, na moeda do país. Confira com o demonstrativo.</p>}
      {forecast.monthlyRows.some(row => allowanceRowMark(row) === 'reajuste não confirmado') && <p data-taxi-unconfirmed>Táxi no último valor conhecido; reajuste não confirmado.</p>}
    </section>
    </FinancialScreen>
    <FinancialActApplicability pending={forecast.monthlyUnclassifiedItems.filter(item => item.actCause && item.iso)} preset={forecast.monthlyRows.some(item=>item.rateSource?.startsWith('system_default:'))}/>
    {nextPayment}
    <FinancialScreen names={['statement']}>
    <section className="cz-finance-grid cc-per-diem-summary" aria-label="Resumo da competência">
      <KpiCard icon={BriefcaseBusiness} title={rangeLabel ? 'Período consultado' : 'Previsão do mês'} value={privacy.text(forecast.currencySummary || 'Sem itens previstos')} detail={forecast.nativeSummary.complete ? `${itemLabel} · ${currencyLabel} · valores na moeda original` : forecast.nativeSummary.state === 'no_data' ? 'Não há diárias previstas nesta competência' : 'Há dados financeiros pendentes nesta competência'}/>
    </section>
    {forecast.monthlyRows.some(row => row.currency !== 'BRL') && fxControl}
    {forecast.pendingCurrencies.length > 0 && <section className="cz-toolbox cz-finance-attention">
      <h2>Câmbio necessário</h2>
      <p>A conversão em reais depende da cotação de {forecast.pendingCurrencies.join(', ')}.</p>
      <div className="cz-tool-actions"><button onClick={configureExchange} disabled={!forecast.nativeSummary.complete}><DollarSign/> Informar câmbio</button></div>
    </section>}
    {!forecast.nativeSummary.complete && forecast.nativeSummary.state !== 'no_data' && <section className="cz-toolbox cz-finance-attention">
      <h2>Dados financeiros pendentes</h2>
      <p>{forecastOverride?.scopeIncomplete ? 'Há períodos sem escala disponível ou datas inválidas. O total não foi presumido.' : 'Há itens sem classificação ou valores válidos. Confira a origem antes de usar o total.'}</p>
      {[...new Set(forecast.monthlyUnclassifiedItems.map(item => item.reason).filter(Boolean))].map(reason => <p key={reason}>{reason}</p>)}
    </section>}
    </FinancialScreen>
    <FinancialScreen names={['payment']}>{graph}</FinancialScreen>
    <FinancialScreen names={['charts']}>
    <section className="cz-toolbox cc-per-diem-periods">
      <h3>{forecastOverride ? 'Conversão da previsão' : 'Conversão e semanas de referência'}</h3>
      <section className="cz-finance-grid" aria-label="Previsões convertidas">
        <KpiCard icon={CalendarDays} title={forecastOverride ? 'Convertido em reais no período' : 'Convertido em reais no mês'} value={forecastSummaryValue(forecast.monthlySummary, moneyBRL)} detail={forecast.pendingCurrencies.length ? 'Cotação pendente: ' + forecast.pendingCurrencies.join(', ') : forecastOverride ? (rangeLabel || 'Intervalo selecionado') : 'Competência: ' + competence}/>
        {!forecastOverride && <KpiCard icon={Plane} title="Semana em andamento" value={forecastSummaryValue(forecast.weeklySummary, moneyBRL)} detail={`${dateChip(new Date(rosterOperationalIso(forecast.cycle.start) + 'T12:00:00'))}–${dateChip(new Date(rosterOperationalIso(forecast.cycle.end) + 'T12:00:00'))}`}/>}
      </section>
      <p>{forecastOverride ? 'Conversão com as cotações configuradas nesta consulta; não comprova câmbio histórico ou pagamento.' : 'A semana vai de quarta a terça e pode cruzar o mês selecionado.'}</p>
      {!forecastOverride && <p>Semana anterior ({dateChip(new Date(rosterOperationalIso(forecast.periods.previous.start) + 'T12:00:00'))}–{dateChip(new Date(rosterOperationalIso(forecast.periods.previous.end) + 'T12:00:00'))}): {forecastSummaryValue(forecast.previousWeeklySummary, moneyBRL)}.</p>}
      {!forecastOverride && forecast.weeklySummary.pendingCurrencies.length > 0 && <p>Cotação pendente na semana: {forecast.weeklySummary.pendingCurrencies.join(', ')}.</p>}
    </section>
    </FinancialScreen>
    <FinancialScreen names={['statement']}>
    <section className="cz-finance-table cc-per-diem-items">
      <header><h2>Extrato previsto de diárias</h2><span>{itemLabel}</span></header>
      <p className="cc-per-diem-scope">{rangeLabel || `Competência: ${competence}. Os itens abaixo pertencem ao mês selecionado.`}</p>
      <PersonalAllowanceReference/>
      <AllowanceMinimumReference rows={forecast.referenceRows || []} totals={forecast.referenceTotalsByCurrency || {}} inspections={forecast.referenceInspections || []}/>
      {pendingTaxiRows.map(row => <div className="cz-finance-row" data-financial-iso={row.iso} data-taxi-rate-pending="true" key={'taxi-pending-'+row.iso}>
        <span>{dateChip(new Date(row.iso+'T12:00:00'))}</span><strong>Táxi · tarifa pendente · {row.airport}</strong><b aria-label="Valor não calculável">—</b>
        <details className="cc-per-diem-source"><summary>Origem e regra</summary><small>{privacy.text(row.reason || '')}</small></details>
      </div>)}
      {pendingTaxiRows.length > 0 && <details className="cc-per-diem-source" data-taxi-rate-review><summary>Revisar tarifa de táxi</summary><FinancialStatementImporter mode="per_diem"/></details>}
      {forecast.monthlyRows.length ? [...forecast.monthlyRows].sort((a,b)=>a.iso.localeCompare(b.iso)).map((row, index) =>
        <div className="cz-finance-row" data-financial-iso={row.iso} data-financial-currency={row.currency} key={row.iso + '-' + row.label + '-' + index}>
          <span>{row.date}</span>
          <strong>{row.label} · {row.airport}{allowanceRowMark(row) && ' · ' + allowanceRowMark(row)}</strong>
          <b><MoneyText value={moneyCurrency(row.value, row.currency)}/></b>
          <details className="cc-per-diem-source"><summary>Origem e regra{row.convertedBRL === null ? ' · cotação pendente' : ''}</summary><small>{privacy.text(row.source)}</small>{row.currency!=='BRL'&&row.convertedBRL!==null&&<small>Estimativa em reais: {moneyBRL(row.convertedBRL)}</small>}{row.fxReferences?.map((quote,index)=><small key={index}>{quote.source} · referência {quote.asOf}{quote.retrievedAt?` · consulta ${quote.retrievedAt}`:''}</small>)}</details>
        </div>
      ) : pendingTaxiRows.length ? null : <article className="cz-empty-real"><BriefcaseBusiness/><h2>{forecast.nativeSummary.state === 'no_data' ? 'Sem itens previstos' : 'Previsão pendente'}</h2><p>{forecast.nativeSummary.state === 'no_data' ? 'A escala selecionada não contém diárias previstas nesta competência.' : 'Os dados incompletos não foram tratados como ausência de diárias.'}</p></article>}
    </section>
    </FinancialScreen>
  </section></>;
}

function scopedFinancialForecast(snapshots: ReturnType<typeof financeSnapshot>[], range: FinancialRange, missing: string[], quotes?:Record<string,FxQuote>,today=new Date().toISOString().slice(0,10)) {
  const base = snapshots[0]?.perdiem || {};
  const evidence = aggregateAllowanceEvidence(snapshots);
  const nativeRows = financialRowsInRange(evidence.rows, range);
  const referenceRows = financialRowsInRange(snapshots.flatMap(snapshot => snapshot.perdiem.referenceRows || []), range);
  const referenceInspections = financialRowsInRange(snapshots.flatMap(snapshot => snapshot.perdiem.referenceInspections || []), range);
  const referenceTotalsByCurrency = summarizeMinimumAllowanceRows(referenceRows);
  const rows = quotes===undefined?nativeRows:projectAllowanceFxRows(nativeRows,quotes,today);
  const pending = evidence.unclassifiedItems;
  const unclassifiedItems = allowancePendingInRange(pending,range);
  const native = summarizeNativeForecastRows(rows, unclassifiedItems), converted = summarizeForecastRows(rows, unclassifiedItems);
  const coverage = financialDayCoverage(allowanceSourceRange(range), nominalFinancialDays(snapshots.map(snapshot=>snapshot.roster)));
  const scopeIncomplete = !coverage.valid || missing.length > 0 || coverage.missingDays.length > 0;
  const nativeSummary = scopeIncomplete ? { ...native, complete:false, totalsByCurrency:{}, state:'unclassified' } : native;
  const monthlySummary = scopeIncomplete ? { ...converted, convertedComplete:false, convertedTotalBRL:null, state:'invalid_amount' } : converted;
  const currencySummary = !nativeSummary.complete ? (Object.keys(nativeSummary.knownTotalsByCurrency).length ? 'Subtotal estimado: '+Object.entries(nativeSummary.knownTotalsByCurrency).map(([currency,value])=>moneyCurrency(value,currency as PerDiemCurrency)).join(' · ') : nativeSummary.state === 'no_data' ? 'Sem itens previstos' : 'Não calculável') : Object.entries(nativeSummary.totalsByCurrency).map(([currency,value])=>moneyCurrency(value,currency as PerDiemCurrency)).join(' · ');
  return { ...base, referenceRows, referenceInspections, referenceTotalsByCurrency, rows, monthlyRows:rows, unclassifiedItems, monthlyUnclassifiedItems:unclassifiedItems, nativeSummary, monthlySummary, monthly:monthlySummary.convertedTotalBRL, currencySummary, totalsByCurrency:nativeSummary.totalsByCurrency, currencyCount:Object.keys(nativeSummary.totalsByCurrency).length, pendingCurrencies:monthlySummary.pendingCurrencies, convertedComplete:monthlySummary.convertedComplete, scopeIncomplete } as ReturnType<typeof calculatePerDiem> & { scopeIncomplete:boolean };
}
function FinancialFreeDayDetails({evaluation}:{evaluation:FreeDayPostponementEvaluation}){
 const {session,review,boundCurrent,period}=evaluation;
 const {range}=useFinancialScreen();
 if(!session)return null;
 const outside=Boolean(range&&(!range.valid||period&&(period<range.start.slice(0,7)||period>range.end.slice(0,7))));
 const reference=boundCurrent&&period?period.split('-').reverse().join('/'):null;
 if(outside)return <section className="cc-financial-free-day" data-comparison-state="outside-period" aria-label="Início de folga"><strong>Início de folga{reference?` · ${reference}`:''}</strong><span role="status">{range?.valid?'Fora do período':'Período inválido'}</span></section>;
 // Presentation projection only: the canonical review and delivery owner stay unchanged.
 const visibleReview=range?{...review,alerts:review.alerts.filter(alert=>alert.date>=range.start&&alert.date<=range.end),pending:review.pending.filter(item=>!validFinancialDay(item.date)||item.date>=range.start&&item.date<=range.end)}:review;
 return <section data-free-day-reference-month={boundCurrent?period||undefined:undefined}>{reference&&<small>Referência · {reference}</small>}<FinancialFreeDayComparison key={session} session={session} review={visibleReview}><FreeDaySourceConsent key={session} session={session} bound={boundCurrent}/></FinancialFreeDayComparison></section>;
}
function PerDiemView({ bundle,freeDayEvaluation }: { bundle: BundleState;freeDayEvaluation:FreeDayPostponementEvaluation }) {
  const fx=useFinancialFx();
  return <FinancialHistoryExplorer roster={bundle.roster} calculate={financeSnapshot} changesDetails={<FinancialFreeDayDetails evaluation={freeDayEvaluation}/>} mode="allowance" metric={snapshot=>snapshot.perdiem.nativeSummary.totalsByCurrency} rangeMetric={(snapshot,range)=>scopedFinancialForecast([snapshot],range,[]).nativeSummary.totalsByCurrency}
    periodMetric={(snapshots,range,missing)=>scopedFinancialForecast(snapshots,range,missing).nativeSummary.totalsByCurrency}
    weeks={(snapshots,range)=>financialWeeks(range).map(week=>({range:week,value:scopedFinancialForecast(snapshots,week,[]).currencySummary}))}
    render={({snapshots,range,missing,controls,graph,coverageReady,requestRange})=>{
      const forecast = scopedFinancialForecast(snapshots.map(item=>item.snapshot),range,missing,fx.quotes);
      const evidence = aggregateAllowanceEvidence(snapshots.map(item=>item.snapshot));
      const rosters = snapshots.map(item=>item.roster);
      const coveredDays = nominalFinancialDays(rosters);
      // Capture identity and payload use native evidence only, never live FX projections.
      const captureRows = financialRowsInRange(evidence.rows,range).map(row=>({iso:row.iso,label:row.label,currency:row.currency,value:row.value,source:row.source,rateVersion:row.rateVersion}));
      const selected = snapshots.find(item=>`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`===range.start.slice(0,7)) || {roster:bundle.roster,source:bundle.source};
      const knownPeriods = new Set(snapshots.map(item=>`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`));
      const auditRows = projectAllowanceFxRows(evidence.rows,fx.quotes,new Date().toISOString().slice(0,10));
      const payment = nextAllowancePayment(auditRows, evidence.unclassifiedItems, coverageReady?[...knownPeriods]:[], new Date(), coveredDays, rosters);
      // The statement summarizes its selected scope, independently of today's next cycle.
      const statementPayment:NextPayment = {kind:'allowance',range,lines:forecast.monthlyRows,totals:forecast.nativeSummary.complete?forecast.nativeSummary.totalsByCurrency:null,calculationTotals:Object.keys(forecast.nativeSummary.knownTotalsByCurrency).length?forecast.nativeSummary.knownTotalsByCurrency:null,calculationPartial:!forecast.nativeSummary.complete,issues:forecast.monthlyUnclassifiedItems.map(item=>item.reason||'Dados do período pendentes.'),timing:'Crédito a confirmar para este período.',source:'Previsão da escala para o período selecionado; não confirma recebimento.',caption:'Diárias · período selecionado'};
      const captureFlights = [...new Map(snapshots.flatMap(item=>buildLegs(item.roster).filter(event=>event.kind==='flight'&&event.salaryClockKnown===true&&item.roster.days.some(day=>day.date===event.day.date&&(day.legs||[]).some(leg=>leg.flightNumber===event.flightNumber&&leg.origin===event.origin&&leg.destination===event.destination&&leg.departureTime===event.leg?.departureTime&&leg.arrivalTime===event.leg?.arrivalTime))&&/^\d{2}\/\d{2}\/\d{4}$/.test(event.day.date)).map(event=>({id:event.id,published:true,localDate:event.day.date.split('/').reverse().join('-'),timezone:'America/Sao_Paulo',airport:event.origin,label:`${event.day.date} · ${event.flightNumber} · ${event.origin} → ${event.destination} · ${event.departure} BRT`}))).map(flight=>[flight.id,flight])).values()];
      return <><CanonicalForecastCapture key={JSON.stringify([getStoredUser()?.email,range,captureRows,captureFlights,forecast.nativeSummary.complete&&!forecast.scopeIncomplete])} flights={captureFlights} rows={captureRows} range={range} complete={forecast.nativeSummary.complete&&!forecast.scopeIncomplete} crewId={selected.roster.crewId} airline={selected.roster.airline||''} coveredDays={coveredDays}/><PerDiemMonthView bundle={{...bundle,roster:selected.roster,source:selected.source}} forecastOverride={forecast} fxControl={<FinancialFxSourceControl/>} onExchangeConfigured={()=>fx.setMode('manual')} nextPayment={<NextPaymentCard payment={payment} statementPayment={statementPayment} requestRange={requestRange} extraDetails={graph}/>} rangeLabel={`Trabalho: ${range.start} até ${range.end}`} controls={controls} graph={<><FinancialStatementReconciliation requestRange={requestRange} coveredMonths={coverageReady?[...knownPeriods]:[]} coveredDays={coverageReady?coveredDays:[]} quotes={fx.quotes} today={new Date().toISOString().slice(0,10)} rows={evidence.rows} unclassified={evidence.unclassifiedItems}/></>}/></>;
    }}/>
}
function salaryDiagnosticItem(snapshot: ReturnType<typeof financeSnapshot>) {
  const salary = snapshot.salary, roster = snapshot.roster;
  const month = `${roster.year}-${String(roster.month).padStart(2,'0')}`;
  return { month, days: roster.days.length, configured: salary.configured, baseConfigured: salary.config.baseConfigured, fixedAdditionsConfigured:salary.config.fixedAdditionsConfigured,
    requiresManualFunction: salary.config.requiresManualFunction,
    variableComplete: salary.rows.every(row => row.distanceKnown),
    pendingActivityCount: salary.reserveAssessment.pendingCount + salary.standbyAssessment.pendingCount,
    dsrPending: !salary.dsr.isCurrent()||salary.dsr.composition.state!=='complete',
    inventoryComplete: salary.dsr.inventoryComplete,
    variable: salary.production + salary.reserve + salary.standby + salary.chief + salary.instructorPay,
    fixedMonth: reviewedPayrollCycleForOperationalMonth(month)?.fixedMonth };
}
function salaryForecastMetric(snapshot: ReturnType<typeof financeSnapshot>, range: FinancialRange): Record<string,number> {
  return salaryCalculationDiagnostic([salaryDiagnosticItem(snapshot)],range,[]).ready && Number.isFinite(snapshot.salary.gross) ? {BRL:snapshot.salary.gross} : {};
}
function SalaryReliableView({ bundle,freeDayEvaluation }: { bundle: BundleState;freeDayEvaluation:FreeDayPostponementEvaluation }) {
  const {basis,choose:chooseBasis}=useSalaryDisplayBasis();
  const summaryForMonth=(snapshot:ReturnType<typeof financeSnapshot>,gross:number|null,complete:boolean)=>{
    const month=`${snapshot.roster.year}-${String(snapshot.roster.month).padStart(2,'0')}`;
    const coverage=payrollOperationalCoverage(month,snapshot.roster.days.map(day=>day.date));
    const summary=salaryDisplaySummary(basis,gross,complete&&(basis==='gross'||coverage.complete),[month],[readMonthlyFinancialSettings(month)]);
    return basis==='net'&&!coverage.complete?{...summary,reason:`Falta conferir ${coverage.missing.length} dia(s) da escala de ${month}.`}:summary;
  };
  const metricForBasis=(snapshot:ReturnType<typeof financeSnapshot>,range:FinancialRange):Record<string,number>=>{
    const gross=salaryForecastMetric(snapshot,range).BRL??null;
    const summary=summaryForMonth(snapshot,gross,gross!==null);
    return summary.amount===null?{}:{BRL:summary.amount};
  };
  const privacy = useFinancialPrivacy();
  const moneyBRL = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? privacy.amount(`R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`) : 'Não calculável';
  const moneyCurrency = (value: number, currency: PerDiemCurrency) => privacy.amount(new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value));
  return <FinancialHistoryExplorer roster={bundle.roster} calculate={financeSnapshot} changesDetails={<FinancialFreeDayDetails evaluation={freeDayEvaluation}/>} mode="salary" rangeMetric={metricForBasis} metric={snapshot=>metricForBasis(snapshot,financialRange('month',`${snapshot.roster.year}-${String(snapshot.roster.month).padStart(2,'0')}`,'','',''))}
    render={({snapshots,availableMonths,selectReferenceMonth,range,missing,controls,graph,requestRange})=>{
      const fullMonths = range.valid && range.start.endsWith('-01') && range.end===financialRange('month',range.end.slice(0,7),'','','').end;
      const selected = snapshots.filter(item=>`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`>=range.start.slice(0,7)&&`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`<=range.end.slice(0,7));
      const diagnosticItems = selected.map(item => salaryDiagnosticItem(item.snapshot));
      const diagnostic = salaryCalculationDiagnostic(diagnosticItems, range, missing);
      const available = diagnostic.ready;
      const deductionScopeReady = fullMonths && missing.length===0 && selected.length>0 && selected.every(item=>item.snapshot.salary.dsr.isCurrent());
      const gross = available ? selected.reduce((sum,item)=>sum+item.snapshot.salary.gross,0) : null;
      // A monthly observed subtotal is independently valid even when the
      // exhaustive inventory/DSR gate prevents a complete salary. Never rate it
      // over a partial month or reuse a revoked/different account projection.
      const observed = selected.map(item=>item.snapshot.salary.dsr);
      const observedOwner = financialRateOwner();
      const observedMinor = fullMonths && observed.length>0 && new Set(selected.map(item=>`${item.roster.year}-${item.roster.month}`)).size===selected.length && observed.every((dsr,index)=>dsr.isCurrent()&&dsr.composition.ownerId===observedOwner&&dsr.composition.competence===`${selected[index].roster.year}-${String(selected[index].roster.month).padStart(2,'0')}`) ? observed.flatMap(dsr=>dsr.observedSubtotalMinor===null?[]:[dsr.observedSubtotalMinor]) : [];
      const observedSum = observedMinor.reduce((sum,value)=>sum+value,0);
      const statementGross = gross ?? (observedMinor.length>0&&observedMinor.every(value=>Number.isSafeInteger(value)&&value>=0)&&Number.isSafeInteger(observedSum)?observedSum/100:null);
      const completeNetScope=available&&fullMonths&&selected.length>0&&selected.every(item=>payrollOperationalCoverage(`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`,item.roster.days.map(day=>day.date)).complete);
      const displaySummary=basis==='gross'?salaryDisplaySummary(basis,statementGross,available&&fullMonths,[],[]):sumSalaryDisplaySummaries(basis,selected.map(item=>summaryForMonth(item.snapshot,item.snapshot.salary.gross,available&&fullMonths)));
      const rows = financialRowsInRange(snapshots.flatMap(item=>item.snapshot.salary.rows),range);
      const rowAvailable = (row: FlightEarningRow) => row.distanceKnown && row.timeKnown && Number.isFinite(row.total) && selected.some(item=>item.snapshot.salary.rows.includes(row) && item.snapshot.salary.configured && !item.snapshot.salary.config.requiresManualFunction);
      const payrollSnapshots=snapshots.map(item=>({month:`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`,salary:item.snapshot.salary,publishedDays:item.roster.days.map(day=>day.date),aircraft:item.roster.days.flatMap(day=>(day.legs||[]).map(leg=>leg.aircraftType)),presetScope:financialPresetScope(item.roster,readFinancialActApplicability())}));
      return <><Brand back/><section className="cc-per-diem-content cc-salary-history" aria-label="Previsão salarial">
        <FinancialScreen names={['overview']}><section className="cz-panel-head cz-panel-head-compact"><h1>Salário</h1><p>Estimativa do próximo ciclo</p>{selected.some(item=>item.snapshot.salary.config.tariffEstimate)&&<p data-tariff-estimate>Tarifas estimadas pelo INPC de dezembro/2026. Confira com a folha da LATAM.</p>}</section></FinancialScreen>
        <PayrollPaymentCard basis={basis} chooseBasis={chooseBasis} availableMonths={availableMonths} selectReferenceMonth={selectReferenceMonth} snapshots={payrollSnapshots} requestRange={requestRange} extraDetails={<><SalaryBreakdownChart gross={gross} deductions={deductionScopeReady?selected.reduce((sum,item)=>sum+item.snapshot.salary.inss+item.snapshot.salary.irrf+item.snapshot.salary.otherDeductions,0):null} net={completeNetScope?selected.reduce((sum,item)=>sum+item.snapshot.salary.net,0):null} period={`${range.start} a ${range.end}`} entries={deductionScopeReady?selected.map(item=>({month:`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`,inss:item.snapshot.salary.inss,irrf:item.snapshot.salary.irrf,otherDeductions:item.snapshot.salary.otherDeductions})):[]}/>{graph}</>}/>
        <FinancialScreen names={['overview','payment']}><VacationForecast rosterRange={range} rosterSources={selected.map(({roster,snapshot:{salary:{dsr}}})=>({
          roster,ownerId:dsr.composition.ownerId||'',competence:dsr.composition.competence||'',isCurrent:dsr.isCurrent,
        }))}/></FinancialScreen>
        <FinancialScreen names={['overview','payment']}><ThirteenthForecast snapshots={payrollSnapshots}/></FinancialScreen>
        <FinancialScreen names={['statement']}><section className="cz-finance-grid cc-per-diem-summary"><KpiCard icon={DollarSign} title={basis==='gross'?(displaySummary.complete?'Bruto previsto no período':'Subtotal bruto estimado no período'):'Líquido previsto no período'} value={moneyBRL(displaySummary.amount)} detail={basis==='gross'&&!displaySummary.complete?'Parcelas observadas, sem DSR. Inventário integral ainda não comprovado.':displaySummary.reason||(fullMonths?'Salário-base exige fonte ou calibração; somente competências completas são somadas.':'A fonte mensal não permite distribuir salário-base e descontos por semana.')}/></section>
        </FinancialScreen>
        <FinancialScreen names={['payment']}>
        <SalaryCalculationStatus items={diagnosticItems} range={range} missing={missing}/>
        <section data-salary-dsr aria-label="DSR e parcelas conhecidas">{selected.map(item=>{const dsr=item.snapshot.salary.dsr;if(!dsr.isCurrent())return null;return <div key={`${item.roster.year}-${item.roster.month}`}><strong>{item.roster.month}/{item.roster.year} · DSR conferido: {dsr.composition.dsr.amountMinor===null?'sem holerite':moneyBRL(dsr.composition.dsr.amountMinor/100)}</strong><p>Subtotal conhecido, sem DSR: {moneyBRL(dsr.observedSubtotalMinor===null?null:dsr.observedSubtotalMinor/100)}</p><details><summary>Detalhes do DSR</summary><p>Inventário de atividades incompleto; ausência de registro não confirma zero. Bruto e líquido completos permanecem pendentes.</p>{dsr.composition.reportedDsrMinor!==null&&<p data-reported-dsr>DSR informado no demonstrativo: {moneyBRL(dsr.composition.reportedDsrMinor/100)} · folha {dsr.sourcePayrollMonth} · trabalho {dsr.sourceOperationalMonth}. Separado desta previsão.</p>}</details></div>;})}</section>
        <details className="cz-toolbox"><summary>Composição mensal e descontos informados</summary>{selected.length?selected.map(item=>{const salary=item.snapshot.salary, itemDiagnostic=salaryCalculationDiagnostic([salaryDiagnosticItem(item.snapshot)],financialRange('month',`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`,'','',''),[]), cycle=reviewedPayrollCycleForOperationalMonth(`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`), deductionsKnown=salaryDeductionEvidence(`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`,salary), observedPart=(key:string)=>{const value=salary.dsr.observedParts.find(part=>part.key===key)?.amountMinor;return salary.dsr.isCurrent()&&value!==null&&value!==undefined?moneyBRL(value/100):'Não informado';};return <article key={`${item.roster.year}-${item.roster.month}`}><h2>{item.roster.month}/{item.roster.year}</h2>{cycle && <p data-payroll-competences="reviewed-company-cycle">Variáveis operacionais: {cycle.operationalVariableMonth}. Fixos e competência da folha: {cycle.fixedMonth}. Mês esperado de crédito: {cycle.expectedCreditMonth}; data exata e liquidação não confirmadas. Origem: orientação empresarial fornecida pelo usuário e revisada nesta conta.</p>}<p>Fonte operacional: {item.source}. {privacy.text(salary.config.source)}</p><p>{salary.config.baseLabel||'Salário-base'}: {salary.config.baseConfigured?moneyBRL(salary.config.basePay)+(salary.config.baseFromAct?' (ACT)':''):'Não informado'}. Fixos informados: {salary.config.fixedAdditionsConfigured?moneyBRL(salary.config.fixedAdditions):'Não informado'}.</p>{itemDiagnostic.variable===null&&<p>Variáveis e total: não calculáveis; há dados ou função profissional pendentes.</p>}<p data-salary-observed-parts>Parcelas observadas: voos {observedPart('production')}, chefe {observedPart('chief')}, instrutor {observedPart('instructor')}, reserva {observedPart('reserve')}, sobreaviso {observedPart('standby')}.</p>{[salary.reserveAssessment,salary.standbyAssessment].map((assessment,index)=>assessment.pendingCount>0&&<p key={index} data-salary-activity-pending={index===0?'reserve':'standby'}>{index===0?'Reserva':'Sobreaviso'}: {assessment.knownCount>0?`subtotal com horários comprovados ${moneyBRL(assessment.knownAmount)}; `:''}{assessment.pendingCount} intervalo(s) sem horários publicados comprovados. O subtotal não representa a parcela completa.</p>)}{(salary.reserveAssessment.rows.length>0||salary.standbyAssessment.rows.length>0)&&<details className="cc-per-diem-source"><summary>Horários de reservas e sobreaviso</summary>{[...salary.reserveAssessment.rows,...salary.standbyAssessment.rows].map(row=><p key={row.id}>{row.date} · {row.code} · {row.timeKnown?moneyBRL(row.value!):'Não calculável'}<small>{row.report||'Início ausente'} até {row.release||'Fim ausente'} · {row.issue||'Intervalo publicado; previsão sem confirmação de pagamento.'}</small></p>)}</details>}<p>Descontos informados: INSS {deductionsKnown.inss?moneyBRL(salary.inss):'Não informado'}, IRRF {deductionsKnown.irrf?moneyBRL(salary.irrf):'Não informado'}, outros {deductionsKnown.otherDeductions?moneyBRL(salary.otherDeductions):'Não informado'}. Líquido simulado da competência: {itemDiagnostic.ready&&deductionsKnown.complete&&payrollOperationalCoverage(`${item.roster.year}-${String(item.roster.month).padStart(2,'0')}`,item.roster.days.map(day=>day.date)).complete?moneyBRL(salary.net):'Não calculável'}.</p><p>Valores integrais da competência, sem rateio pelo filtro de dias.</p></article>}):<p>Nenhuma competência disponível.</p>}</details>
        </FinancialScreen>
        <FinancialScreen names={['statement']}><section className="cz-finance-table cc-per-diem-items" data-salary-items><h3>Extrato previsto · Componentes por voo · {rows.length} itens</h3><details className="cc-per-diem-source"><summary aria-label="Entender os KM da previsão salarial">?</summary><p data-km-source="operational-estimate">KM exibido nesta previsão é uma estimativa operacional pela distância entre aeroportos. Distância geográfica estimada não confirma KM remunerável. A quilometragem remunerável da folha pode usar a tabela corporativa por trecho. Confira o demonstrativo da empresa.</p><p>O grupo de tarifa majorada pode incluir noturno estimado, extra e domingo/feriado. Não representa KM noturno físico.</p></details><p>Somente as parcelas com vínculo a um voo. Salário-base, reserva, sobreaviso e descontos mensais não são rateados.</p><FlightRolesPanel rows={rows}/>{rows.length?[...rows].sort((a,b)=>a.iso.localeCompare(b.iso)).map(row=><div className="cz-finance-row" key={row.id}><span>{row.iso}</span><strong>{row.flight} · {row.route}{row.rotationPending&&<small data-salary-repeated-flight> · repetido na escala, somado uma vez</small>}</strong><b><MoneyText value={rowAvailable(row)?moneyBRL(row.total):'Não calculável'}/></b><details className="cc-per-diem-source"><summary>Origem e regra</summary><small><span data-salary-distance-basis={row.distanceBasis || 'unavailable'}>{row.distanceKnown?'Distância geográfica estimada entre aeroportos; KM remunerável não confirmado. ':'KM remunerável não confirmado. '}Grupos de tarifa base/majorada: o grupo majorado inclui noturno estimado, extra e domingo/feriado; não representa KM noturno físico.</span>{!row.timeKnown?'Horários ou fuso operacional ausentes ou ambíguos; parcela não calculável. ':''}{!row.distanceKnown?'Distância operacional desconhecida; os zeros internos do motor não são valores confirmados. ':''}{rowAvailable(row)?(privacy.hidden?hiddenValue:`${row.dayKm} km à tarifa base × R$ ${row.dayRateApplied.toLocaleString('pt-BR',{maximumFractionDigits:10})} · ${row.nightKm} km no grupo de tarifa majorada × R$ ${row.nightRateApplied.toLocaleString('pt-BR',{maximumFractionDigits:10})}`):'Parcela indisponível; distância, tarifas ou função profissional pendentes.'}{row.chiefEligible&&row.chiefKey?` · Chefe de cabine (estimativa: 40% do salário-base por jornada, dividido por 30, + 10% do KM do trecho): ${row.chief>0?moneyBRL(row.chief):'informe o salário-base'}`:''} · {privacy.text(row.payRule)} · {privacy.text(row.source)}</small></details></div>):<p>Sem parcelas por voo disponíveis no intervalo.</p>}</section></FinancialScreen>
      </section></>;
    }}/>
}
function ReportsView({ bundle }: { bundle: BundleState }) {
  const compliance = currentCompliance(bundle);
  return <><Brand back/><section className="cz-panel-head"><h1>Relatórios</h1><p>Indicadores premium de jornada, repouso, horas, carga, academia, rotina e alertas.</p></section><section className="cz-report-grid"><article><h2>Conformidade</h2><strong>{(compliance as any).score ?? '—'}/100</strong><p>{(compliance as any).summary || 'Resumo indisponível'}</p></article><article><h2>Carga</h2><strong>{(compliance as any).loadAnalysis?.intensityScore ?? '—'}</strong><p>{(compliance as any).loadAnalysis?.aggregateStatus === 'indeterminate' ? 'Índice indeterminado: disponibilidade pendente nos dias mensuráveis.' : (compliance as any).loadAnalysis?.aggregateStatus === 'partial' ? 'Índice parcial: datas com disponibilidade pendente fora do cálculo.' : 'Índice de intensidade da escala.'}</p></article><article><h2>Alertas</h2><strong>{actionableComplianceAlerts(compliance).length}</strong><p>Itens confirmados e para revisão.</p></article></section></>;
}
function CalendarToolsView({ actions, bundle, gym }: { actions: QuickActions; bundle: BundleState; gym: any[] }) {
  const [calendars, setCalendars] = useState<GoogleCalendarOption[]>([]);
  const [settings, setSettings] = useState<GoogleCalendarSettings>(() => loadGoogleCalendarSettings());
  const [busy, setBusy] = useState(false);
  async function loadCalendars() {
    setBusy(true);
    try {
      await connectGoogleCalendar();
      const list = await listGoogleCalendars();
      setCalendars(list);
      const current = list.find((item) => item.id === settings.selectedCalendarId) || list[0];
      if (current) {
        const saved = saveGoogleCalendarSettings({ ...settings, selectedCalendarId: current.id, selectedCalendarName: current.summary });
        setSettings(saved);
      }
      toast.success('Calendários carregados.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui carregar seus calendários.');
    } finally {
      setBusy(false);
    }
  }
  function selectCalendar(id: string) {
    const selected = calendars.find((calendar) => calendar.id === id) || { id, summary: id };
    const saved = saveGoogleCalendarSettings({ ...settings, selectedCalendarId: selected.id, selectedCalendarName: selected.summary });
    setSettings(saved);
    toast.success(`Calendário selecionado: ${selected.summary}`);
  }
  async function syncSelected() {
    setBusy(true);
    try {
      await connectGoogleCalendar();
      const saved = loadGoogleCalendarSettings();
      const result = await syncRosterToGoogleCalendar(bundle.roster, saved, { gymRecommendations: gym });
      toast.success(`Google Calendar: ${(result as any).total || 0} eventos sincronizados em ${saved.selectedCalendarName || saved.selectedCalendarId}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui sincronizar o Google Calendar.');
    } finally {
      setBusy(false);
    }
  }
  return <><Brand back/><section className="cz-panel-head"><h1>Calendário</h1><p>Escolha o calendário de destino, sincronize a escala e mantenha ICS como fallback.</p></section><section className="cz-toolbox"><h2>Calendário de destino</h2><p>{settings.selectedCalendarName || settings.selectedCalendarId || 'Calendário principal'}</p><div className="cz-tool-actions"><button onClick={loadCalendars} disabled={busy}><CalendarDays/> Carregar calendários</button><button onClick={syncSelected} disabled={busy}><CalendarDays/> Sincronizar selecionado</button><button onClick={actions.pdf}>Baixar PDF</button><button onClick={actions.ics}>Baixar ICS</button></div>{calendars.length > 0 && <select className="cz-calendar-select" value={settings.selectedCalendarId} onChange={(event) => selectCalendar(event.target.value)}>{calendars.map((calendar) => <option key={calendar.id} value={calendar.id}>{calendar.summary}{calendar.primary ? ' · principal' : ''}</option>)}</select>}</section>{isAdmin() && <section className="cz-diagnostics">{googleCalendarIntegrationDiagnostics().map((d: any) => <p key={d.label}><strong>{d.label}</strong><span>{d.value}</span></p>)}</section>}</>;
}
function ExportToolsView({ actions }: { actions: QuickActions }) {
  const [pdfBusy, setPdfBusy] = useState(false);
  const requestPdf = async (run: QuickActions['pdf']) => {
    if (pdfBusy) return;
    setPdfBusy(true);
    try { await run(); } finally { setPdfBusy(false); }
  };
  return <><Brand back/><section className="cz-panel-head"><h1>Exportar e compartilhar</h1><p>Escolha o formato ou como compartilhar.</p></section><section className="cz-toolbox"><div className="cz-tool-actions" aria-label="Exportar ou compartilhar escala">
    <button disabled={pdfBusy} onClick={() => requestPdf(actions.pdf)}><FileText aria-hidden="true"/>PDF regular</button>
    <button disabled={pdfBusy} onClick={() => requestPdf(actions.pdfFridge)}><CalendarDays aria-hidden="true"/>PDF geladeira</button>
    <button onClick={actions.sharePdf} aria-label="Compartilhar PDF regular"><Share2 aria-hidden="true"/>Compartilhar PDF</button>
    <button onClick={actions.email} aria-label="Enviar e-mail com PDF regular"><Mail aria-hidden="true"/>E-mail com PDF</button>
    <button onClick={actions.whatsapp}><Phone aria-hidden="true"/>WhatsApp</button>
    <button onClick={actions.telegram}><Send aria-hidden="true"/>Telegram</button>
    <button onClick={actions.copy} aria-label="Copiar resumo da escala"><Copy aria-hidden="true"/>Copiar</button>
    <button onClick={actions.ics}><CalendarDays aria-hidden="true"/>Calendário (.ics)</button>
    <button onClick={actions.google}><Globe2 aria-hidden="true"/>Google Calendar</button>
  </div></section></>;
}

function wakeupLeadMinutes(): number {
  const value = Number(storage.get('crewcheck_wakeup_lead_minutes', '90'));
  return Number.isFinite(value) && value >= 20 ? value : 90;
}
function wakeupChannel(): string {
  return storage.get('crewcheck_wakeup_channel', 'telegram') || 'telegram';
}
function wakeupChannelLabel(channel: string): string {
  const value = String(channel || '').toLowerCase();
  if (value === 'telegram-call') return 'Ligação via Telegram';
  if (value.includes('ambos') || value.includes('telegram+lig')) return 'Ligação telefônica + Telegram';
  if (value.includes('liga')) return 'Somente ligação telefônica';
  return 'Mensagem no Telegram';
}
function wakeupDateForEvent(event: ZeroLeg): Date | null {
  if (!event || event.placeholder) return null;
  const base = eventStartDateTime(event);
  const presentation = String(event.presentation || '').match(/(\d{1,2}):(\d{2})/);
  const d = new Date(base);
  if (presentation) d.setHours(Number(presentation[1]), Number(presentation[2]), 0, 0);
  d.setMinutes(d.getMinutes() - wakeupLeadMinutes());
  return d;
}
function wakeupDateLabel(date: Date | null): string {
  if (!date) return 'Aguardando escala';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}
async function postCrewCheckJson(url: string, payload: Record<string, unknown>): Promise<any> {
  return authFetch<any>(url, { method: 'POST', body: JSON.stringify(payload), cache: 'no-store' });
}

function StayAwareWakeupView({event,events,roster}:{event:ZeroLeg;events:ZeroLeg[];roster:CrewRoster}) {
  const [,refresh]=useState(0);
  useEffect(()=>{
    const update=()=>refresh(value=>value+1);
    const names=['crewcheck:stay-editor-saved','crewcheck:auth-will-change','crewcheck:auth-changed','crewcheck:auth-expired','storage'];
    names.forEach(name=>window.addEventListener(name,update));
    const clock=window.setInterval(update,30000);
    return()=>{names.forEach(name=>window.removeEventListener(name,update));window.clearInterval(clock);};
  },[]);
  const selected=alertRosterOwned(roster)?selectCurrentStayOperationalProjection(events):null;
  const projection=selected?.projection;
  const reference=selected&&selected.state!=='missing'?{
    plannedAt:projection?.isCurrent()&&projection.state==='calculated'?projection.calculation?.scheduledAt||null:null,
    hotelName:projection?.isCurrent()?projection.hotelName:'',
    apzAt:projection?.isCurrent()?projection.apzAt:null,
    timeZone:projection?.isCurrent()?projection.record?.timeZone||'UTC':'UTC',
  }:undefined;
  // Preserve the flight/job identity. A changed reference never mutates a saved job.
  return <><WakeupView event={reference?{...event,stayWakeup:reference}:event}/>{selected?.event&&<section className="cz-toolbox"><button onClick={()=>{if(alertRosterOwned(roster)&&projection?.isCurrent())editOperationalStay(selected.event);}}>Editar pernoite</button>{projection?.isCurrent()&&<details><summary>Detalhes do pernoite</summary><p>{projection.hotelName || 'Hotel a confirmar'}</p>{projection.room&&<p>Quarto {projection.room}</p>}</details>}</section>}</>;
}

function WakeupView({ event }: { event: ZeroLeg }) {
  const [lead, setLead] = useState(() => String(wakeupLeadMinutes()));
  const [channel, setChannel] = useState(() => wakeupChannel());
  const [chatId, setChatId] = useState(() => storage.get('crewcheck_telegram_chat_id', ''));
  const [phone, setPhone] = useState(() => storage.get('crewcheck_wakeup_phone', ''));
  const [health, setHealth] = useState<any>(null);
  const [activeTest, setActiveTest] = useState('');
  const admin = isAdmin();
  const planned = wakeupDateForEvent(event);
  const hotel = safe(event.hotel, event.kind === 'stay' ? `Hotel em ${city(event.destination || event.origin)}` : 'Sem hotel informado');
  // Continuação de jornada não tem apresentação própria; o despertador usa a
  // decolagem em vez de anunciar "Conexão/Solo" como horário (#512).
  const presentation = publishedPresentationOf(event) || safe(event.departure, 'A confirmar');
  useEffect(()=>{const updateNotificationChoices=()=>{setLead(String(wakeupLeadMinutes()));setChannel(wakeupChannel());setChatId(storage.get('crewcheck_telegram_chat_id',''));setPhone(storage.get('crewcheck_wakeup_phone',''));};updateNotificationChoices();window.addEventListener('crewcheck:notification-preferences-changed',updateNotificationChoices);window.addEventListener('crewcheck:auth-changed',updateNotificationChoices);return()=>{window.removeEventListener('crewcheck:notification-preferences-changed',updateNotificationChoices);window.removeEventListener('crewcheck:auth-changed',updateNotificationChoices);};},[]);

  useEffect(() => {
    Promise.all([
      fetch('/api/alarm/health', { cache: 'no-store' }).then((r) => r.json()),
      getPlatformBilling().catch(() => null),
    ])
      .then(([alarm, billing]) => setHealth({ ...(alarm || {}), usage: billing?.usage || null }))
      .catch(() => setHealth({ ok: false, message: 'Despertador aguardando conexão.' }));
  }, []);

  function savePrefs() { /* Account preferences are saved exclusively in Menu → Notificações. */ }

  async function testAlarm(testType: 'telegram-message' | 'telegram-call' | 'phone-call') {
    savePrefs();
    setActiveTest(testType);
    try {
      const payload = await postCrewCheckJson('/api/alarm/test', {
        testType,
        channel,
        chatId,
        phone: admin ? phone : '',
        message: `Teste do Despertador Inteligente CrewCheck. Próxima programação: ${rosterEventTitle(event)} · apresentação ${presentation}.`,
      });
      if (payload?.ok) toast.success(payload.message || 'Teste enviado.');
      else toast.message(payload?.message || 'Canal aguardando configuração.');
      setHealth((current: any) => ({ ...(current || {}), ...(payload?.health || {}), usage: payload?.usage || current?.usage || null, lastTest: payload }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui testar o despertador agora.');
    } finally {
      setActiveTest('');
    }
  }

  async function activateServerReminder() {
    savePrefs();
    const scheduled = wakeupDateForEvent(event);
    if (!scheduled) { toast.info('Importe uma escala para ativar o lembrete.'); return; }
    const delay = scheduled.getTime() - Date.now();
    if (delay <= 0) { toast.message('O horário calculado já passou para esta programação.'); return; }
    try {
      const serverChannel = channel === 'telegram-call' ? 'telegram-call' : channel === 'ligacao' ? 'phone' : channel === 'ambos' ? 'both' : 'telegram';
      const payload = await postCrewCheckJson('/api/alarm/schedule', {
        scheduledAt: scheduled.toISOString(),
        channel: serverChannel,
        chatId,
        phone: admin ? phone : '',
        jobKey: `wakeup:${event.id}:${scheduled.toISOString()}:${serverChannel}`,
        message: 'Despertador CrewCheck: confira sua preparação no aplicativo.',
      });
      window.dispatchEvent(new Event('crewcheck:notification-jobs-changed'));
      toast.success(payload?.message || 'Solicitação registrada no servidor; entrega não confirmada.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui ativar o despertador no servidor.');
    }
  }

  async function snoozeTelegram() {
    const next = new Date(Date.now() + 10 * 60000);
    try {
      await postCrewCheckJson('/api/alarm/schedule', {
        scheduledAt: next.toISOString(),
        channel: 'telegram',
        chatId,
        jobKey: `snooze:${event.id}:${next.toISOString()}`,
        message: 'Soneca CrewCheck encerrada. Confira sua apresentação e o Planejador de Saída.',
      });
      toast.success(`Soneca no servidor ativada até ${wakeupDateLabel(next)}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui ativar a soneca.');
    }
  }

  return <><Brand back/><section className="cz-panel-head"><h1>Despertador Inteligente</h1><NotificationReadiness/><p>Mensagens Telegram ficam disponíveis para todos; ligações via Telegram respeitam a franquia mensal do plano. O teste telefônico segue exclusivo do administrador.</p></section><section className="cz-finance-grid"><KpiCard icon={Clock} title="Horário calculado" value={wakeupDateLabel(planned)} detail={`${lead} min antes da apresentação`}/><KpiCard icon={Bell} title="Canal" value={wakeupChannelLabel(channel)} detail={(channel.includes('liga') || channel === 'ambos') ? (health?.phoneCallMessage || 'Verificando Infobip') : (health?.message || 'Verificando configuração')}/><KpiCard icon={Hotel} title="Hotel/local" value={hotel} detail={`Apresentação ${presentation}`}/></section><section className="cz-toolbox cz-wakeup-card"><h2>Configuração do despertador</h2><p>Vincule o bot para liberar mensagens e ligações via Telegram. Cada ligação via Telegram consome uma unidade da franquia mensal; mensagens e lembretes locais não consomem. O teste telefônico usa as credenciais da Infobip no servidor e só aparece para o administrador.</p><p>Preferências do despertador em Menu → Notificações.</p><button onClick={openNotificationSettings}>Revisar preferências de notificação</button><div className="cz-tool-actions"><button onClick={openTelegramBinding}><Send/> Vincular Telegram</button><button onClick={() => testAlarm('telegram-message')} disabled={Boolean(activeTest)}><Send/> {activeTest === 'telegram-message' ? 'Enviando...' : 'Testar Telegram'}</button><button onClick={() => testAlarm('telegram-call')} disabled={Boolean(activeTest)}><Phone/> {activeTest === 'telegram-call' ? 'Ligando...' : 'Testar ligação via Telegram'}</button>{admin && <button onClick={() => testAlarm('phone-call')} disabled={Boolean(activeTest)}><Phone/> {activeTest === 'phone-call' ? 'Ligando...' : 'Testar Infobip Premium'}</button>}<button onClick={activateServerReminder}><Bell/> Ativar no servidor</button><button onClick={snoozeTelegram}><Clock/> Soneca 10 min</button></div>{admin && <p><small>{health?.phoneCallMessage || 'Verificando a integração de ligação Premium…'}</small></p>}</section><section className="cz-stack-list"><article className="cz-roster-card"><div className="cz-roster-main"><span className="cz-roster-icon"><Bell/></span><div className="cz-roster-copy"><h3>{rosterEventTitle(event)}</h3><p>{programDateLabel(event)} · apresentação {presentation}</p><small>{event.origin} → {event.destination} · {health?.telegram ? 'Telegram configurado' : 'Telegram aguardando vínculo'} · {health?.telegramCall ? 'Ligação Telegram disponível' : 'Ligação Telegram requer usuário autorizado'} · {health?.phoneCall ? `${health?.phoneProvider?.selected === 'infobip' ? 'Infobip' : 'Ligação admin'} configurada` : (health?.phoneCallMessage || 'Ligação admin aguardando canal')}</small></div><ChevronRight className="cz-roster-chevron"/></div><div className="cz-routine-strip"><span>Telegram para todos</span><span>{health?.usage ? `${health.usage.used} / ${health.usage.limit} ligações no mês` : 'Franquia por plano'}</span><span>Teste admin protegido</span><span>Fallback local</span></div></article></section></>;
}

function PresentationManagerView({ events }: { events: ZeroLeg[] }) {
  const [revision, setRevision] = useState(0);
  const candidates = events.filter((event) => !event.placeholder && event.presentation && event.presentation !== '—' && event.presentation !== 'Conexão/Solo').slice(0, 40);
  const rules = useMemo(() => Object.values(loadPresentationRules()), [revision]);
  const overrides = useMemo(() => loadPresentationOverrides(), [revision]);
  const refresh = () => setRevision((value) => value + 1);
  function edit(event: ZeroLeg, learn: boolean) {
    try {
      if (!promptPresentation(event, learn)) return;
      refresh();
      toast.success(learn ? 'Horário aprendido para este hotel/local.' : 'Apresentação alterada nesta programação.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui alterar a apresentação.');
    }
  }
  function resetOverride(event: ZeroLeg) {
    clearPresentationOverride(event);
    refresh();
    toast.success('Ajuste desta programação removido.');
  }
  function resetLearning(event: ZeroLeg) {
    clearPresentationLearning(event);
    refresh();
    toast.success('Aprendizado deste hotel/local removido.');
  }
  return <><Brand back/><section className="cz-panel-head"><h1>Gerenciador de Apresentação</h1><p>Ajuste um evento ou ensine um horário recorrente por hotel/local. A escala publicada continua preservada e pode ser restaurada a qualquer momento.</p></section><section className="cz-finance-grid"><KpiCard icon={Clock} title="Programações" value={String(candidates.length)} detail="Com apresentação"/><KpiCard icon={Save} title="Ajustes manuais" value={String(Object.keys(overrides).length)} detail="Somente eventos escolhidos"/><KpiCard icon={Building2} title="Locais aprendidos" value={String(rules.length)} detail="Hotel ou base"/></section><section className="cz-toolbox"><h2>Aprendizado ativo</h2><p>{rules.length ? rules.map((rule) => `${rule.label}: ${rule.presentation} (${Math.round(rule.confidence * 100)}%)`).join(' · ') : 'Nenhum padrão aprendido. Use “Aprender hotel/local” em uma programação.'}</p></section><section className="cz-stack-list">{candidates.length ? candidates.map((event) => { const managed = managedPresentationForEvent(event); const learned = loadPresentationRules()[presentationLearningKey(event)]; const overridden = loadPresentationOverrides()[presentationOverrideKey(event)]; return <article className="cz-roster-card" key={`presentation-${event.id}-${revision}`}><div className="cz-roster-main"><span className="cz-roster-icon"><Clock/></span><div className="cz-roster-copy"><h3>{rosterEventTitle(event)}</h3><p>{programDateLabel(event)} · {event.origin} → {event.destination}</p><small>{presentationLearningLabel(event)} · fonte: {managed.source}</small></div><strong className="cz-roster-time">{managed.presentation}</strong></div><div className="cz-tool-actions"><button onClick={() => edit(event, false)}><Clock/> Alterar esta programação</button><button onClick={() => edit(event, true)}><Building2/> Aprender hotel/local</button>{overridden && <button onClick={() => resetOverride(event)}><RotateCcw/> Restaurar escala publicada</button>}{learned && <button onClick={() => resetLearning(event)}><X/> Esquecer hotel/local</button>}</div></article>; }) : <article className="cz-empty-real"><Clock/><h2>Sem apresentações ajustáveis</h2><p>Importe uma escala com programações futuras para gerenciar horários.</p></article>}</section></>;
}

function HotelsView({ events }: { events: ZeroLeg[] }) {
  const stays = events.filter((event) => event.kind === 'stay' || event.hotel);
  const [saved, setSaved] = useState<any[]>([]);
  const [companions, setCompanions] = useState<Record<string, any[]>>({});
  const [selectedEventId, setSelectedEventId] = useState(() => stays[0]?.id || '');
  const [query, setQuery] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState({ hotelName: '', airport: '', stayDate: '', room: '', presentationTime: '', leadMinutes: '90', shareSameHotel: false, shareWithVisitors: false });
  const selectedEvent = stays.find((event) => event.id === selectedEventId) || stays[0] || null;
  const targetAirport = selectedEvent?.destination || selectedEvent?.origin || '';
  const catalogResults = useMemo(() => searchCrewHotels(query, targetAirport), [query, targetAirport]);
  const refresh = () => listPlatformStays().then((payload) => setSaved(payload.stays || [])).catch(() => undefined);

  useEffect(() => { refresh(); }, []);
  useEffect(() => {
    if (!selectedEventId && stays[0]) setSelectedEventId(stays[0].id);
  }, [selectedEventId, stays]);

  function savedFor(event: ZeroLeg) {
    const date = rosterDayIso(event.day);
    const name = safe(event.hotel, `Hotel em ${city(event.destination)}`);
    return saved.find((item) => String(item.stayDate || '').slice(0, 10) === date && String(item.hotelName || '').toLocaleLowerCase() === name.toLocaleLowerCase())
      || saved.find((item) => String(item.stayDate || '').slice(0, 10) === date);
  }

  function openEditor(event = selectedEvent, hotel?: CrewHotelCatalogEntry) {
    const current = event ? savedFor(event) : null;
    setDraft({
      hotelName: hotel?.name || current?.hotelName || safe(event?.hotel, ''),
      airport: hotel?.airport || event?.destination || event?.origin || current?.airport || '',
      stayDate: event ? rosterDayIso(event.day) : new Date().toISOString().slice(0, 10),
      room: current?.room || '',
      presentationTime: current?.presentationTime || safe(event?.presentation, ''),
      leadMinutes: String(current?.leadMinutes || 90),
      shareSameHotel: Boolean(current?.shareSameHotel),
      shareWithVisitors: Boolean(current?.shareWithVisitors),
    });
    if (event) setSelectedEventId(event.id);
    setEditorOpen(true);
  }

  async function saveDraft() {
    if (!draft.hotelName.trim() || !draft.stayDate) return toast.error('Informe o hotel e a data do pernoite.');
    const current = selectedEvent ? savedFor(selectedEvent) : null;
    setSaving(true);
    try {
      await updatePlatformStay({
        id: current?.id,
        stayDate: draft.stayDate,
        hotelName: draft.hotelName.trim(),
        airport: draft.airport.trim().toUpperCase(),
        room: draft.room.trim(),
        presentationTime: draft.presentationTime.trim(),
        leadMinutes: Number(draft.leadMinutes) || 90,
        learnRule: true,
        shareSameHotel: draft.shareSameHotel,
        shareWithVisitors: draft.shareWithVisitors,
      });
      await refresh();
      setEditorOpen(false);
      toast.success('Hotel salvo no pernoite. O CrewCheck vai lembrar desta escolha.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui salvar o hotel.');
    } finally {
      setSaving(false);
    }
  }

  async function loadCompanions(event: ZeroLeg) {
    const current = savedFor(event);
    if (!current?.hotelKey) return toast.info('Salve primeiro este pernoite para consultar colegas.');
    try {
      const payload = await findHotelCompanions(current.hotelKey, String(current.stayDate).slice(0, 10));
      setCompanions((state) => ({ ...state, [event.id]: payload.companions || [] }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui consultar colegas.');
    }
  }

  return <><Brand back/>
    <section className="cz-panel-head cz-panel-head-compact"><h1>Hotéis e pernoites</h1><p>Escolha pela escala, catálogo de aeroportos, localização atual ou informe o hotel manualmente.</p></section>
    <section className="cz-toolbox cz-hotel-finder">
      <header><div><Search/><span><small>CATÁLOGO CREWCHECK</small><h2>Encontrar hotel</h2></span></div><strong>{CREW_HOTEL_CATALOG.length} hotéis cadastrados</strong></header>
      {stays.length > 1 && <label className="cz-field-wide"><span>Pernoite que deseja atualizar</span><select value={selectedEvent?.id || ''} onChange={(event) => setSelectedEventId(event.target.value)}>{stays.map((stay) => <option key={stay.id} value={stay.id}>{dateChip(stay.date)} · {stay.destination || stay.origin} · {safe(stay.hotel, 'Hotel a definir')}</option>)}</select></label>}
      <div className="cz-search-row"><label><Search/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Hotel, cidade ou aeroporto"/></label><button className="primary" onClick={() => openNearbyPlaces('hotel', '', 'current')}><LocateFixed/> Perto de mim</button><button onClick={() => openEditor()}><Plus/> Informar manualmente</button></div>
      <div className="cz-hotel-catalog-results">{catalogResults.map((hotel) => <article key={`${hotel.name}-${hotel.airport}`}><div><span className="cz-card-icon"><Hotel/></span><span><strong>{hotel.name}</strong><small>{[hotel.city, hotel.region, hotel.country].filter(Boolean).join(' · ')}</small></span></div><b>{[hotel.airport, hotel.alternateAirport].filter(Boolean).join(' / ')}</b><div className="cz-tool-actions"><button className="primary" onClick={() => openEditor(selectedEvent, hotel)}><Check/> Usar neste pernoite</button><button onClick={() => window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${hotel.name} ${hotel.city}`)}`, '_blank', 'noopener,noreferrer')}><MapPin/> Ver localização</button></div></article>)}</div>
      {!catalogResults.length && <div className="cz-inline-empty"><Hotel/><span><strong>Hotel não encontrado na lista</strong><small>Você ainda pode procurar perto da sua localização ou informar os dados manualmente.</small></span><button onClick={() => openEditor()}><Plus/> Cadastrar hotel</button></div>}
    </section>

    {editorOpen && <section className="cz-toolbox cz-manual-hotel-form"><header><div><Plus/><span><small>CADASTRO MANUAL</small><h2>Dados do hotel</h2></span></div><button className="cz-icon-button" aria-label="Fechar cadastro" onClick={() => setEditorOpen(false)}><X/></button></header><div className="cz-form-grid"><label className="wide"><span>Nome do hotel</span><input value={draft.hotelName} onChange={(event) => setDraft({ ...draft, hotelName: event.target.value })} placeholder="Ex.: Hotel próximo ao aeroporto"/></label><label><span>Aeroporto</span><input value={draft.airport} onChange={(event) => setDraft({ ...draft, airport: event.target.value.toUpperCase() })} placeholder="BSB" maxLength={8}/></label><label><span>Data</span><input type="date" value={draft.stayDate} onChange={(event) => setDraft({ ...draft, stayDate: event.target.value })}/></label><label><span>Apresentação/saída</span><input type="time" value={draft.presentationTime} onChange={(event) => setDraft({ ...draft, presentationTime: event.target.value })}/></label><label><span>Antecedência</span><input type="number" min="0" max="720" value={draft.leadMinutes} onChange={(event) => setDraft({ ...draft, leadMinutes: event.target.value })}/></label><label className="wide"><span>Quarto <small>privado e criptografado</small></span><input value={draft.room} onChange={(event) => setDraft({ ...draft, room: event.target.value })} placeholder="Opcional"/></label></div><div className="cz-consent-row"><label><input type="checkbox" checked={draft.shareSameHotel} onChange={(event) => setDraft({ ...draft, shareSameHotel: event.target.checked })}/><span>Mostrar presença a colegas no mesmo hotel, sem exibir o quarto</span></label><label><input type="checkbox" checked={draft.shareWithVisitors} onChange={(event) => setDraft({ ...draft, shareWithVisitors: event.target.checked })}/><span>Compartilhar o hotel com visitantes autorizados</span></label></div><div className="cz-tool-actions"><button className="primary" onClick={saveDraft} disabled={saving}><Save/> {saving ? 'Salvando…' : 'Salvar hotel'}</button><button onClick={() => setEditorOpen(false)}><X/> Cancelar</button></div></section>}

    <section className="cz-stack-list cz-hotel-stays">{stays.length ? stays.map((event) => { const loc = hotelSearchLocation(event); const current = savedFor(event); const people = companions[event.id] || []; return <article className="cz-roster-card cz-hotel-stay-card" key={`hotel-${event.id}`}><div className="cz-roster-main"><span className="cz-roster-icon"><Hotel/></span><div className="cz-roster-copy"><h3>{current?.hotelName || safe(event.hotel, `Hotel em ${city(event.destination)}`)}</h3><p>{dateChip(event.date)} · {event.origin} → {event.destination}</p><small>{safe((event.day as any).hotelAddress || (event.day as any).address, 'Endereço a confirmar')}</small></div><ChevronRight className="cz-roster-chevron"/></div><div className="cz-detail-grid"><div><span>Quarto</span><strong>{current?.room || 'Privado · não informado'}</strong></div><div><span>Apresentação</span><strong>{current?.presentationTime || safe(event.presentation, 'A confirmar')}</strong></div><div><span>Antecedência</span><strong>{current?.leadMinutes ? `${current.leadMinutes} min` : 'Ainda não aprendida'}</strong></div><div><span>Visibilidade</span><strong>{current?.shareSameHotel ? 'Colegas autorizados' : 'Somente você'}</strong></div></div><div className="cz-tool-actions"><button className="primary" onClick={() => openEditor(event)}><Save/> Editar pernoite</button><button onClick={() => loadCompanions(event)}><UserRound/> Colegas no hotel</button><button onClick={() => openNearbyPlaces('gym', loc)}><Dumbbell/> Academias</button><button onClick={() => openNearbyPlaces('laundry', loc)}><WashingMachine/> Lavanderias</button><button onClick={() => openNearbyPlaces('pharmacy', loc)}><Pill/> Farmácias</button></div>{people.length > 0 && <div className="cz-routine-strip">{people.map((person) => <span key={person.publicId}>{person.displayName} · {person.publicId}</span>)}</div>}{companions[event.id] && !people.length && <p className="cz-mini-status">Nenhum colega compartilhou presença neste hotel e data.</p>}</article>; }) : <article className="cz-empty-real"><Hotel/><h2>Nenhum pernoite detectado</h2><p>Você pode cadastrar um hotel manualmente mesmo antes de importar a próxima escala.</p><button onClick={() => openEditor()}><Plus/> Informar hotel</button></article>}</section>
  </>;
}

function RoutineView({ bundle }: { bundle: BundleState }) {
  let suggestions: any[] = [];
  try { suggestions = buildRoutineSuggestions(analyzeDayLoads(bundle.roster).days, defaultRoutineActivities()).slice(0, 8); } catch {}
  const events = buildLegs(bundle.roster).filter((event) => !event.placeholder);
  const next = chronologicalNextRosterLeg(events);
  const hoursUntil = next ? Math.max(0, (eventStartDateTime(next).getTime() - Date.now()) / 36e5) : 0;
  const intensity = !next ? 'Aguardando' : hoursUntil <= 12 ? 'Recuperação' : hoursUntil <= 24 ? 'Leve' : 'Moderada';
  const nextDuty = next ? durationHours(next) : 0;
  return <><Brand back/><section className="cz-panel-head"><h1>Rotina inteligente</h1><p>Academia, recuperação, alimentação e descanso em função da carga real e da próxima apresentação.</p></section><section className="cz-finance-grid"><KpiCard icon={Dumbbell} title="Treino sugerido" value={intensity} detail={next ? `${Math.round(hoursUntil)} h até a programação` : 'Importe a escala'}/><KpiCard icon={Clock} title="Próxima jornada" value={next ? `${nextDuty.toFixed(1).replace('.', ',')} h` : '—'} detail={next ? `${rosterEventTitle(next)} · ${next.presentation}` : 'Sem programação'}/><KpiCard icon={Moon} title="Prioridade" value={hoursUntil <= 12 && next ? 'Sono' : 'Equilíbrio'} detail="sem competir com a escala"/></section><section className="cz-toolbox"><h2>Ações conectadas</h2><p>A rotina usa a mesma próxima programação do Radar, Despertador e Planejador de Saída.</p><div className="cz-tool-actions"><button onClick={() => openNearbyPlaces('gym', next ? hotelSearchLocation(next) : '')}><Dumbbell/> Academias próximas</button><button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'wakeup' }))}><Bell/> Ajustar despertador</button><button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'presentation' }))}><Clock/> Ver apresentação</button></div></section><section className="cz-stack-list">{suggestions.length ? suggestions.map((s:any, i:number) => <article className="cz-roster-card" key={i}><div className="cz-roster-main"><span className="cz-roster-icon"><ShieldCheck/></span><div className="cz-roster-copy"><h3>{s.title || s.activity || 'Sugestão de rotina'}</h3><p>{s.reason || s.description || 'Ajustado pela escala.'}</p></div></div><strong className="cz-roster-time">{s.suggestedTime || s.duration || '—'}</strong></article>) : <article className="cz-roster-card"><div className="cz-roster-copy"><h3>Rotina aguardando escala</h3><p>Carregue uma escala para receber recomendações sem dados fictícios.</p></div></article>}</section></>;
}

function BidsView({ events }: { events: ZeroLeg[] }) {
  const [daysOff, setDaysOff] = useState(() => storage.get('crewcheck:bids-days-off', ''));
  const [preferredBase, setPreferredBase] = useState(() => storage.get('crewcheck:bids-base', ''));
  const [avoidEarly, setAvoidEarly] = useState(() => storage.get('crewcheck:bids-avoid-early', '0') === '1');
  const [preferLayovers, setPreferLayovers] = useState(() => storage.get('crewcheck:bids-prefer-layovers', '0') === '1');
  const flights = events.filter((event) => event.kind === 'flight' && !event.placeholder);
  const layovers = events.filter((event) => event.kind === 'stay' || Boolean(event.hotel));
  const destinations = [...new Set(flights.map((event) => event.destination).filter(Boolean))];
  function saveBids() {
    storage.set('crewcheck:bids-days-off', daysOff.trim());
    storage.set('crewcheck:bids-base', preferredBase.trim().toUpperCase());
    storage.set('crewcheck:bids-avoid-early', avoidEarly ? '1' : '0');
    storage.set('crewcheck:bids-prefer-layovers', preferLayovers ? '1' : '0');
    toast.success('Preferências de BIDS salvas neste dispositivo.');
  }
  return <><Brand back/><section className="cz-panel-head"><h1>BIDS</h1><p>Organize preferências para a próxima escala sem alterar a programação oficial publicada.</p></section><section className="cz-finance-grid"><KpiCard icon={Plane} title="Voos atuais" value={String(flights.length)} detail={`${destinations.length} destino(s)`}/><KpiCard icon={Hotel} title="Pernoites atuais" value={String(layovers.length)} detail="referência da escala ativa"/><KpiCard icon={CalendarDays} title="Folgas desejadas" value={daysOff.trim() ? daysOff.trim().split(/[,;]+/).filter(Boolean).length.toString() : '0'} detail="preferências informadas"/></section><section className="cz-toolbox cc-bids-panel"><h2>Preferências da próxima escala</h2><p>O CrewCheck guarda sua intenção para comparação e planejamento. A aceitação final continua sendo feita no sistema oficial da companhia.</p><div className="cz-form-grid"><label><span>Dias de folga prioritários</span><input value={daysOff} onChange={(event) => setDaysOff(event.target.value)} placeholder="Ex.: 05, 12, 20 e 21"/></label><label><span>Base ou destino preferido</span><input value={preferredBase} onChange={(event) => setPreferredBase(event.target.value)} placeholder="Ex.: BSB, GRU"/></label></div><div className="cc-bids-options"><label><input type="checkbox" checked={avoidEarly} onChange={(event) => setAvoidEarly(event.target.checked)}/><span><strong>Evitar madrugadas</strong><small>Priorizar apresentações após o início da manhã.</small></span></label><label><input type="checkbox" checked={preferLayovers} onChange={(event) => setPreferLayovers(event.target.checked)}/><span><strong>Priorizar pernoites</strong><small>Usar os pernoites atuais como referência de preferência.</small></span></label></div><div className="cz-tool-actions"><button className="primary" onClick={saveBids}><Save/> Salvar preferências</button><button onClick={() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'compare' }))}><GitCompareArrows/> Comparar com escala publicada</button></div></section></>;
}

const DEFAULT_GYM_PARTNER_CHAINS = ['Selfit', 'Panobianco', 'Bluefit', 'Corpo e Saúde', 'Pratique', 'Fórmula', 'Bodytech', 'Fábrica de Monstros', 'Ultra'];

function configuredGymPartnerChains(): string[] {
  const custom = storage.get('crewcheck:gym-partner-chains', '').split(/[,;\n]/).map((item) => item.trim()).filter(Boolean);
  return custom.length ? custom.slice(0, 30) : DEFAULT_GYM_PARTNER_CHAINS;
}

function coordinateDistanceMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const radians = (value: number) => value * Math.PI / 180;
  const earth = 6_371_000;
  const dLat = radians(b.lat - a.lat);
  const dLon = radians(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(h));
}

function GymsView({ events }: { events: ZeroLeg[] }) {
  const [accountKnown] = useState(() => confirmedAccountId() !== null);
  const account = useAccountSession(), searchRequest = useRef(0), locateRequest = useRef(0);
  const saveAmil = (key: string, value: string) => { if (account.isCurrent()) writeHealthPlanSetting(key, value); };
  const now = Date.now();
  const stays = events.filter((event) => event.kind === 'stay' || event.hotel)
    .sort((a, b) => eventStartDateTime(a).getTime() - eventStartDateTime(b).getTime());
  const currentStay = stays.find((event) => eventStartDateTime(event).getTime() <= now && eventEndDateTime(event).getTime() + 8 * 36e5 >= now);
  const upcomingStay = stays.find((event) => eventStartDateTime(event).getTime() > now);
  const target = currentStay || upcomingStay || null;
  const layoverLocation = target ? hotelSearchLocation(target) : '';
  const storedCategory = storage.get('crewcheck:places-category', 'gym') as PlaceCategory;
  const initialCategory: PlaceCategory = storedCategory in PLACE_CATEGORY_META ? storedCategory : 'gym';
  const storedLocation = storage.get('crewcheck:places-location', '');
  const storedMode = storage.get('crewcheck:places-mode', '') as 'layover' | 'current' | '';
  const [category, setCategory] = useState<PlaceCategory>(initialCategory);
  const [coordinates, setCoordinates] = useState<{ lat: number; lon: number } | null>(() => {
    const match = storage.get('crewcheck_last_geo', '').match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
    return match ? { lat: Number(match[1]), lon: Number(match[2]) } : null;
  });
  const [locationMode, setLocationMode] = useState<'layover' | 'current'>(() => storedMode || ((storedLocation || target) ? 'layover' : 'current'));
  const [places, setPlaces] = useState<NearbyPlace[]>([]);
  const [manualPlaces, setManualPlaces] = useState<NearbyPlace[]>(() => loadManualPlaces());
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDraft, setManualDraft] = useState({ name: '', address: '', openingHours: '' });
  const [searchTerm, setSearchTerm] = useState('');
  const [selected, setSelected] = useState<NearbyPlace | null>(null);
  const [crowding, setCrowding] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [amilProviders, setAmilProviders] = useState<AmilProvider[]>([]);
  const [amilMessage, setAmilMessage] = useState('');
  const [amilTotal, setAmilTotal] = useState(0);
  const [amilSourcePage, setAmilSourcePage] = useState('');
  const [amilPlan, setAmilPlan] = useState<'S450' | 'S750'>(() => readHealthPlanSetting('crewcheck:amil-plan', 'S750') === 'S450' ? 'S450' : 'S750');
  const [amilCare, setAmilCare] = useState(() => readHealthPlanSetting('crewcheck:amil-care', 'adult_emergency'));
  const [amilState, setAmilState] = useState(() => readHealthPlanSetting('crewcheck:amil-state', ''));
  const [amilCity, setAmilCity] = useState(() => readHealthPlanSetting('crewcheck:amil-city', ''));
  const [amilQuery, setAmilQuery] = useState('');
  // Opened before the server said whose session it is: the account's choices arrive later. State and city are one region:
  // the one the person set meanwhile stays whole, otherwise the saved one comes whole.
  const amilRegion = useRef({ state: '', city: '', edited: false });
  amilRegion.current.state = amilState; amilRegion.current.city = amilCity;
  const [regionRevision, setRegionRevision] = useState(0);
  const saveRegion = (state: string, city: string) => { amilRegion.current.edited = true; saveAmil('crewcheck:amil-state', state); saveAmil('crewcheck:amil-city', city); };
  // The plan on screen is not the person's yet: no automatic search shows its hospitals as covered.
  const planPending = useRef(!accountKnown && Boolean(captureAuthSession().token) && canBeConfirmed());
  useEffect(() => whenAccountConfirmed(accountKnown, account.isCurrent, () => {
    planPending.current = false;
    const region = amilRegion.current;
    if (region.edited) saveRegion(region.state, region.city);
    setAmilPlan(readHealthPlanSetting('crewcheck:amil-plan', 'S750') === 'S450' ? 'S450' : 'S750');
    setAmilCare(readHealthPlanSetting('crewcheck:amil-care', 'adult_emergency'));
    setAmilState(readHealthPlanSetting('crewcheck:amil-state', ''));
    setAmilCity(readHealthPlanSetting('crewcheck:amil-city', ''));
    setRegionRevision(value => value + 1);
    setManualPlaces(loadManualPlaces());
  }), []);
  const [plan, setPlan] = useState(() => storage.get('crewcheck:gym-provider-plan', 'wellhub'));
  const [onlyOpen, setOnlyOpen] = useState(() => storage.get('crewcheck:gym-only-open', '1') !== '0');
  const partnerChains = configuredGymPartnerChains();
  const autoCheckIn = storage.get('crewcheck:gym-auto-checkin', '0') !== '0';
  const coordinateLabel = coordinates ? coordinates.lat.toFixed(6) + ',' + coordinates.lon.toFixed(6) : '';
  const resolvedLayoverLocation = storedLocation || layoverLocation;
  const location = locationMode === 'current' ? coordinateLabel || resolvedLayoverLocation || 'localização atual' : resolvedLayoverLocation || coordinateLabel || 'localização atual';
  const categoryMeta = PLACE_CATEGORY_META[category];

  function chooseCategory(value: PlaceCategory) {
    setCategory(value);
    storage.set('crewcheck:places-category', value);
    setSelected(null);
    setPlaces([]);
    setSearchTerm('');
  }
  function choosePlan(value: string) {
    setPlan(value);
    storage.set('crewcheck:gym-provider-plan', value);
  }
  async function requestCurrentLocation() {
    const request = ++locateRequest.current, latest = () => request === locateRequest.current && account.isCurrent();
    if (!latest()) return;
    try {
      const position = await getCurrentGeoPosition();
      if (!latest()) return;
      const next = { lat: position.lat, lon: position.lng };
      setCoordinates(next);
      setLocationMode('current');
      storage.set('crewcheck:places-location', '');
      const address = await reverseGeocodePosition(position.lat, position.lng, latest);
      if (!latest()) return;
      if (address?.state || address?.city) {
        const before = amilRegion.current, state = address.state || before.state, city = address.city || (state === before.state ? before.city : '');
        setAmilState(state); setAmilCity(city); saveRegion(state, city);
        setRegionRevision(value => value + 1);
      }
      toast.success('Busca ajustada à sua localização atual.'); // no address: the message outlives this screen
    } catch (error) {
      if (!latest()) return;
      toast.error(error instanceof Error ? error.message : 'Autorize a localização para procurar serviços próximos.');
    }
  }
  async function search() {
    if (category === 'hospital') planPending.current = false; // only the person gets here while it is pending, with the plan on screen
    if (!location || (locationMode === 'current' && !coordinates)) return;
    const request = ++searchRequest.current, latest = () => request === searchRequest.current && account.isCurrent();
    if (!latest()) return;
    setLoading(true);
    try {
      const gymQuery = category === 'gym'
        ? plan === 'wellhub'
          ? partnerChains.join(' ') + ' academia parceira Wellhub'
          : plan === 'smartfit' ? 'Smart Fit academia'
          : partnerChains.join(' ') + ' Smart Fit academia'
        : '';
      const customQuery = [searchTerm.trim(), gymQuery].filter(Boolean).join(' ');
      const found = await fetchNearbyPlaces(location, category, customQuery);
      if (!latest()) return;
      setPlaces(found);
      setSelected((current) => current && found.some((place) => place.name === current.name) ? current : found[0] || null);
      if (category === 'gym') listGymCrowding().then((payload) => { if (latest()) setCrowding(payload.gyms || []); }).catch(() => undefined);
      if (category === 'hospital') {
        const amil = await fetchAmilProviders({ location, coordinates, planCode: amilPlan, state: amilState, city: amilCity, query: amilQuery, care: amilCare });
        if (!latest()) return;
        setAmilProviders(amil.providers);
        setAmilMessage(amil.message || '');
        setAmilTotal(Number(amil.total || amil.providers.length));
        setAmilSourcePage(amil.sourcePage || '');
      } else {
        setAmilProviders([]);
        setAmilMessage('');
      }
      if (!found.length) toast.message(`A busca interna de ${categoryMeta.plural.toLocaleLowerCase()} não retornou opções agora.`);
    } catch (error) {
      if (!latest()) return;
      toast.error(error instanceof Error ? error.message : 'A busca não respondeu agora. Tente novamente quando quiser.');
    } finally {
      if (latest()) setLoading(false);
    }
  }

  function saveManualPlace() {
    if (!manualDraft.name.trim()) return toast.error(`Informe o nome do ${categoryMeta.label.toLocaleLowerCase()}.`);
    const item: NearbyPlace = {
      id: `manual-${Date.now()}`,
      name: manualDraft.name.trim(),
      category,
      address: manualDraft.address.trim(),
      openingHours: manualDraft.openingHours.trim() ? [manualDraft.openingHours.trim()] : [],
      latitude: coordinates?.lat,
      longitude: coordinates?.lon,
      manual: true,
    };
    const next = [item, ...loadManualPlaces()]; // as stored now: the account may have been proven after this screen opened
    if (!saveManualPlaces(next)) { toast.error('Não consegui salvar o local neste aparelho.'); return; }
    setManualPlaces(shown => [item, ...shown]);
    setManualDraft({ name: '', address: '', openingHours: '' });
    setManualOpen(false);
    setSelected(item);
    toast.success(`${categoryMeta.label} adicionado por você.${personalRecords.onDevice() ? '' : ' Guardado só enquanto o app estiver aberto, até confirmarmos sua conta.'}`);
  }

  async function removeManualPlace(place: NearbyPlace) {
    // Without a valid proof the account's own list cannot be opened, so nothing could leave it.
    if (!loadManualPlaces().some((item) => item.id === place.id)) {
      const proven = await confirmAccount();
      if (!account.isCurrent()) return;
      if (!proven) { toast.error('Não consegui confirmar sua conta agora. Tente de novo com internet.'); return; }
    }
    if (!saveManualPlaces(loadManualPlaces().filter((item) => item.id !== place.id))) { toast.error('Não consegui atualizar sua lista neste aparelho.'); return; }
    setManualPlaces(shown => shown.filter((item) => item.id !== place.id));
    if (selected?.id === place.id) setSelected(null);
    toast.success('Local removido da sua lista.');
  }

  // Gym searches are explicit: changing a filter never starts another request.
  useEffect(() => {
    if (category === 'hospital' && planPending.current) {
      searchRequest.current++; setLoading(false); setPlaces([]);
      setAmilMessage('Confirmando sua conta para usar o plano salvo. Se preferir, escolha o plano e toque em Pesquisar.');
    } else if (category !== 'gym') void search();
  }, [location, category, plan, amilPlan, amilCare, amilState, category === 'hospital' ? regionRevision : 0]);

  // Current location is requested by the explicit location button, not mounting.

  useEffect(() => {
    if (!autoCheckIn || category !== 'gym' || !navigator.geolocation) return;
    const watch = navigator.geolocation.watchPosition((position) => {
      if (!account.isCurrent()) return;
      const next = { lat: position.coords.latitude, lon: position.coords.longitude };
      setCoordinates(next);
      storage.set('crewcheck_last_geo', next.lat + ',' + next.lon);
    }, () => undefined, { enableHighAccuracy: true, maximumAge: 30_000, timeout: 15_000 });
    return () => navigator.geolocation.clearWatch(watch);
  }, [autoCheckIn, category]);

  useEffect(() => {
    if (!autoCheckIn || category !== 'gym' || !coordinates || !places.length || !account.isCurrent()) return;
    const nearby = places
      .filter((place) => Number.isFinite(Number(place.latitude)) && Number.isFinite(Number(place.longitude)))
      .map((place) => ({ place, distance: coordinateDistanceMeters(coordinates, { lat: Number(place.latitude), lon: Number(place.longitude) }) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (!nearby || nearby.distance > 140) return;
    const cooldownKey = 'crewcheck:gym-auto-checkin:' + nearby.place.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const last = Number(storage.get(cooldownKey, '0')) || 0;
    if (Date.now() - last < 6 * 36e5) return;
    const chain = partnerChains.find((item) => nearby.place.name.toLocaleLowerCase().includes(item.toLocaleLowerCase())) || '';
    storage.set(cooldownKey, String(Date.now()));
    gymCheckIn({ gymName: nearby.place.name, chainName: chain, location: coordinateLabel, sharePresence: true, durationMinutes: 90 })
      .then((payload) => {
        if (!account.isCurrent()) return;
        setCrowding(payload.gyms || []);
        toast.success(payload.localOnly ? 'Presença salva localmente. Ela só será compartilhada após sincronizar.' : 'Autocheck-in realizado por até 90 minutos.');
      })
      .catch(() => storage.set(cooldownKey, '0'));
  }, [autoCheckIn, category, coordinates, places]);

  const allPlaces = [...manualPlaces.filter((place) => place.category === category), ...places]
    .filter((place, index, values) => values.findIndex((candidate) => normalizedSearch(candidate.name) === normalizedSearch(place.name) && normalizedSearch(candidate.address) === normalizedSearch(place.address)) === index);
  const visiblePlaces = allPlaces
    .filter((place) => !onlyOpen || place.openNow !== false)
    .sort((a, b) => Number(a.distanceMeters || Infinity) - Number(b.distanceMeters || Infinity)
      || Number(b.openNow === true) - Number(a.openNow === true)
      || Number(b.rating || 0) - Number(a.rating || 0));

  async function checkIn(place: NearbyPlace) {
    const chain = partnerChains.find((item) => place.name.toLocaleLowerCase().includes(item.toLocaleLowerCase())) || '';
    const sharePresence = confirm('Compartilhar temporariamente com colegas que você está nesta academia?');
    if (!account.isCurrent()) return;
    const payload = await gymCheckIn({ gymName: place.name, chainName: chain, location, sharePresence, durationMinutes: 90 });
    if (!account.isCurrent()) return;
    setCrowding(payload.gyms || []);
    if (payload.localOnly) {
      toast.success(personalRecords.onDevice() ? 'Check-in salvo neste dispositivo; a presença ainda não foi compartilhada.' : 'Check-in feito. Guardado só enquanto o app estiver aberto, até confirmarmos sua conta.');
    } else {
      toast.success(sharePresence ? 'Check-in compartilhado por até 90 minutos.' : 'Check-in privado registrado por até 90 minutos.');
    }
  }
  function crowdFor(place: NearbyPlace) {
    return crowding.find((item) => String(item.gymName || '').toLocaleLowerCase() === place.name.toLocaleLowerCase());
  }
  function categoryIcon(value: PlaceCategory) {
    if (value === 'hotel') return Hotel;
    if (value === 'hospital') return Hospital;
    if (value === 'pharmacy') return Pill;
    if (value === 'laundry') return WashingMachine;
    return Dumbbell;
  }
  const SelectedIcon = categoryIcon(category);
  const selectedDestination = selected
    ? Number.isFinite(Number(selected.latitude)) && Number.isFinite(Number(selected.longitude))
      ? coordsLabel(Number(selected.latitude), Number(selected.longitude))
      : [selected.name, selected.address].filter(Boolean).join(' ')
    : '';
  const internalMapUrl = selected ? buildGoogleMapsEmbedDirectionsUrl(location, selectedDestination, 'walking') : '';
  const amilResultsSection = category === 'hospital' ? <section className="cc-amil-results cc-amil-network-v1394">
    <header><div><Hospital/><span><small>Amil dentro do CrewCheck · S450 / S750</small><h2>Atendimento coberto pelo plano</h2></span></div><strong>{amilTotal ? `${amilProviders.length} de ${amilTotal}` : 'Escolha a região'}</strong></header>
    <div className="cc-amil-filter-grid">
      <label><span>Plano</span><select value={amilPlan} onChange={(event) => { const value = event.target.value as 'S450' | 'S750'; planPending.current = false; setAmilPlan(value); saveAmil('crewcheck:amil-plan', value); }}><option value="S450">Amil S450</option><option value="S750">Amil S750</option></select></label>
      <label><span>Tipo de atendimento</span><select value={amilCare} onChange={(event) => { setAmilCare(event.target.value); saveAmil('crewcheck:amil-care', event.target.value); }}><option value="adult_emergency">Pronto atendimento adulto</option><option value="adult_hospital">Hospital adulto</option><option value="clinic">Clínicas e diagnóstico</option><option value="obstetric">Obstetrícia</option><option value="pediatric">Pediatria</option><option value="all">Toda a rede coberta</option></select></label>
      <label><span>UF</span><select value={amilState} onChange={(event) => { setAmilState(event.target.value); saveRegion(event.target.value, amilCity); }}><option value="">Selecione</option>{BRAZIL_STATE_CODES.map((state) => <option value={state} key={state}>{state}</option>)}</select></label>
      <label><span>Cidade</span><input value={amilCity} onChange={(event) => { amilRegion.current.edited = true; setAmilCity(event.target.value); }} onBlur={() => { if (amilRegion.current.edited) saveRegion(amilState, amilCity); }} placeholder="Ex.: Brasília"/></label>
      <label className="cc-amil-query"><span>Nome do hospital ou clínica</span><input value={amilQuery} onChange={(event) => setAmilQuery(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && search()} placeholder="Opcional"/></label>
      <button className="primary" onClick={search} disabled={loading}><Search/> {loading ? 'Consultando…' : 'Pesquisar cobertura'}</button>
    </div>
    {amilProviders.length ? <div className="cc-amil-provider-list">{amilProviders.map((provider, index) => <article key={provider.id || `${provider.name}-${index}`}>
      <div><strong>{provider.name}</strong><small>{[provider.serviceType, provider.city, provider.state, provider.region].filter(Boolean).join(' · ')}</small><em>{provider.sourcePrintedAt ? `PDF impresso em ${new Intl.DateTimeFormat('pt-BR').format(new Date(`${provider.sourcePrintedAt}T12:00:00`))} · página ${provider.sourcePage || '—'}` : 'Fonte publicada · data no documento'}</em></div>
      <span><ShieldCheck/> Coberto no {provider.planCode || amilPlan}</span>
      <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(provider.mapsQuery || [provider.name, provider.city, provider.state].filter(Boolean).join(' '))}`} target="_blank" rel="noreferrer"><MapIcon/> Localizar</a>
    </article>)}</div> : <p>{amilMessage || 'Escolha a UF e o tipo de atendimento para ver somente prestadores publicados para o plano selecionado.'}</p>}
    <footer><AlertTriangle/> Snapshot informativo extraído dos PDFs publicados. Confirme rede, elegibilidade, especialidade, horário e autorização nos canais oficiais da Amil antes do atendimento.{amilSourcePage && <> <a href={amilSourcePage} target="_blank" rel="noreferrer">Ver fonte dos PDFs</a>.</>}</footer>
  </section> : null;

  return <><Brand back/>{amilResultsSection}
    <section className="cz-panel-head cz-panel-head-compact"><h1>Locais próximos</h1><p>Pesquise, compare e trace a rota dentro do CrewCheck. O Google Maps é opcional.</p></section>
    <section className="cz-toolbox cz-places-search">
      <div className="cz-place-category-tabs">{(Object.keys(PLACE_CATEGORY_META) as PlaceCategory[]).map((value) => {
        const Icon = categoryIcon(value);
        return <button key={value} className={category === value ? 'active' : ''} onClick={() => chooseCategory(value)}><Icon/><span>{PLACE_CATEGORY_META[value].plural}</span></button>;
      })}</div>
      <header><div><SelectedIcon/><span><small>ORIGEM DA BUSCA</small><h2>{locationMode === 'layover' ? 'Pernoite / hotel' : 'Localização atual'}</h2></span></div><strong>{locationMode === 'layover' ? resolvedLayoverLocation || 'Sem pernoite identificado' : coordinates ? 'GPS atualizado' : 'GPS pendente'}</strong></header>
      <div className="cz-location-selector">
        <button className={locationMode === 'layover' ? 'active' : ''} disabled={!resolvedLayoverLocation} onClick={() => setLocationMode('layover')}><Hotel/> Usar pernoite</button>
        <button className={locationMode === 'current' ? 'active' : ''} onClick={requestCurrentLocation}><LocateFixed/> Usar localização atual</button>
      </div>
      <div className="cz-place-query-row"><label><Search/><input value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && search()} placeholder={`Nome de ${categoryMeta.label.toLocaleLowerCase()} ou referência`}/></label><button className="primary" onClick={search} disabled={loading}><Search/> {loading ? 'Pesquisando…' : 'Pesquisar'}</button><button onClick={() => setManualOpen((current) => !current)}><Plus/> Não encontrei</button></div>
      {category === 'gym' && <><p className="cz-gym-provider-note">Wellhub é um benefício corporativo que conecta empresas a academias parceiras; não é uma academia. A busca mostra os estabelecimentos dentro do CrewCheck. Confirme a elegibilidade no canal da empresa antes de sair.</p><div className="cz-tool-actions cz-provider-actions"><button className={plan === 'ambos' ? 'active' : ''} onClick={() => choosePlan('ambos')}>Todas</button><button className={plan === 'wellhub' ? 'active' : ''} onClick={() => choosePlan('wellhub')}>Wellhub</button><button className={plan === 'smartfit' ? 'active' : ''} onClick={() => choosePlan('smartfit')}>Smart Fit</button></div></>}
      <div className="cz-tool-actions"><button className={onlyOpen ? 'active' : ''} onClick={() => { const next = !onlyOpen; setOnlyOpen(next); storage.set('crewcheck:gym-only-open', next ? '1' : '0'); }}><Clock/> {onlyOpen ? 'Somente abertos' : 'Incluir fechados'}</button><button onClick={() => openPlacesInGoogleMaps(category, location)}><MapIcon/> Ver busca no Google Maps</button></div>
      {manualOpen && <div className="cz-manual-place-form"><header><Plus/><span><strong>Adicionar {categoryMeta.label.toLocaleLowerCase()}</strong><small>Use quando a pesquisa não encontrar o local correto.</small></span></header><div className="cz-form-grid"><label><span>Nome</span><input value={manualDraft.name} onChange={(event) => setManualDraft({ ...manualDraft, name: event.target.value })} placeholder={categoryMeta.label}/></label><label><span>Endereço</span><input value={manualDraft.address} onChange={(event) => setManualDraft({ ...manualDraft, address: event.target.value })} placeholder="Rua, número, cidade"/></label><label><span>Horário</span><input value={manualDraft.openingHours} onChange={(event) => setManualDraft({ ...manualDraft, openingHours: event.target.value })} placeholder="Ex.: aberto 24h"/></label></div><div className="cz-tool-actions"><button className="primary" onClick={saveManualPlace}><Save/> Salvar na minha lista</button><button onClick={() => setManualOpen(false)}><X/> Cancelar</button></div></div>}
      {autoCheckIn && category === 'gym' && <div className="cz-auto-checkin-note"><ShieldCheck/><span><strong>Autocheck-in ativo</strong><small>O GPS contínuo só é usado enquanto esta opção estiver habilitada. Você pode desligá-la em Configurações.</small></span></div>}
    </section>

    {selected && <section className="cz-place-detail-card"><header><span className="cz-card-icon"><SelectedIcon/></span><div><small>{categoryMeta.label.toLocaleUpperCase()}{selected.manual ? ' · ADICIONADO POR VOCÊ' : ''}</small><h2>{selected.name}</h2><p>{safe(selected.address, 'Endereço a confirmar')}</p></div><button aria-label="Fechar mapa" onClick={() => setSelected(null)}><X/></button></header><div className="cz-google-map-preview cz-place-map">{internalMapUrl ? <iframe title={`Rota a pé até ${selected.name}`} loading="lazy" src={internalMapUrl} referrerPolicy="no-referrer-when-downgrade"/> : <div className="cz-map-fallback"><MapIcon/><strong>Mapa interno indisponível</strong><span>Atualize a localização para recalcular a rota.</span></div>}</div><div className="cz-place-facts"><span><b>Status</b>{selected.openNow === true ? 'Aberto agora' : selected.openNow === false ? 'Fechado agora' : 'Horário a confirmar'}</span><span><b>Distância</b>{selected.distanceMeters ? (selected.distanceMeters / 1000).toFixed(1).replace('.', ',') + ' km' : 'A calcular'}</span><span><b>Avaliação</b>{selected.rating ? selected.rating.toFixed(1) : 'Sem nota'}</span>{selected.phone && <a href={`tel:${selected.phone}`}><Phone/> {selected.phone}</a>}</div>{selected.openingHours?.length ? <div className="cz-opening-hours">{selected.openingHours.slice(0, 3).map((line) => <span key={line}>{line}</span>)}</div> : null}<div className="cz-tool-actions"><button className="primary" onClick={requestCurrentLocation}><Navigation/> Traçar rota a pé</button><button onClick={() => window.open(selected.mapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selectedDestination)}`, '_blank', 'noopener,noreferrer')}><MapIcon/> Abrir no Google Maps</button>{category === 'gym' && <button onClick={() => checkIn(selected)}><UserRound/> Fazer check-in</button>}{selected.manual && <button className="danger" onClick={() => removeManualPlace(selected)}><Trash2/> Remover da lista</button>}</div></section>}

    <section className="cz-stack-list cz-places-results">{visiblePlaces.length ? visiblePlaces.map((place, index) => {
      const Icon = categoryIcon(category);
      const crowd = category === 'gym' ? crowdFor(place) : null;
      return <article className={`cz-roster-card cz-place-result-card ${selected?.name === place.name ? 'selected' : ''}`} key={place.name + '-' + index}>
        <button className="cz-place-select" onClick={() => setSelected(place)}><span className="cz-roster-icon"><Icon/></span><span className="cz-roster-copy"><h3>{place.name}</h3><p>{safe(place.address, 'Endereço a confirmar')}</p><small>{place.openNow === true ? 'Aberto agora' : place.openNow === false ? 'Fechado agora' : 'Horário a confirmar'}{place.distanceMeters ? ' · ' + (place.distanceMeters / 1000).toFixed(1).replace('.', ',') + ' km' : ''}{place.rating ? ' · avaliação ' + place.rating : ''}{crowd ? ' · ' + crowd.crowdLabel : ''}</small></span><ChevronRight/></button>
        <div className="cz-tool-actions"><button className="primary" onClick={() => setSelected(place)}><MapIcon/> Ver no app · rota e detalhes</button><button onClick={() => window.open(place.mapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([place.name, place.address].filter(Boolean).join(' '))}`, '_blank', 'noopener,noreferrer')}><Navigation/> Abrir mapa</button>{category === 'gym' && <button onClick={() => checkIn(place)}><UserRound/> Check-in</button>}{place.manual && <button className="danger" onClick={() => removeManualPlace(place)}><Trash2/> Remover</button>}</div>
      </article>;
    }) : <article className="cz-empty-real"><SelectedIcon/><h2>{onlyOpen && allPlaces.length ? `Nenhum ${categoryMeta.label.toLocaleLowerCase()} aberto` : `Nenhum resultado em ${categoryMeta.plural.toLocaleLowerCase()}`}</h2><p>Atualize a localização, use o pernoite ou informe o local manualmente.</p><div className="cz-tool-actions"><button className="primary" onClick={search}><Search/> Tentar novamente</button><button onClick={() => setManualOpen(true)}><Plus/> Informar manualmente</button></div></article>}</section>
  </>;
}
function TelegramConciergeView({ bundle, setBundle, setView }: { bundle: BundleState; setBundle: (b: BundleState) => void; setView: (v: ZeroView) => void }) {
  const admin = isAdmin();
  const [status, setStatus] = useReducer(reduceConciergeStatus, null);
  const rosterPreview = conciergeRosterPreview(status);
  const [telegramDiagnostic, setTelegramDiagnostic] = useState<any>(null);
  const [question, setQuestion] = useState('/proximo');
  const [answer, setAnswer] = useState('');
  const syncBundleRef = useRef(bundle), syncMounted = useRef(false), syncRequest = useRef(0);
  syncBundleRef.current = bundle;
  useEffect(() => { syncMounted.current = true; return () => { syncMounted.current = false; }; }, []);
  const [busy, setBusy] = useState('');
  const hasLocalRoster = Array.isArray(bundle.roster?.days) && bundle.roster.days.length > 0;
  const askRequest = useRef(0), refreshRequest = useRef(0);


  async function refresh(canPresent: () => boolean = () => true) {
    const session = captureAuthSession(), request = ++refreshRequest.current;
    const current = () => syncMounted.current && request === refreshRequest.current && session.isCurrent() && canPresent();
    try {
      const identity = telegramConciergeIdentity();
      const params = new URLSearchParams(identity);
      const [linkResponse, rosterPayload, diagnosticPayload] = await Promise.all([
        fetch(`/api/telegram/link/status?${params.toString()}`, { credentials: 'include', cache: 'no-store' }).then((response) => response.json()),
        fetchTelegramConciergeRoster(),
        admin ? fetch('/api/telegram/diagnostic', { cache: 'no-store' }).then((response) => response.json()).catch(() => null) : Promise.resolve(null),
      ]);
      if (!current()) return;
      setStatus({ ...(linkResponse || {}), roster: rosterPayload?.snapshot || null, hasRoster: Boolean(rosterPayload?.snapshot?.roster || linkResponse?.hasRoster), rosterMessage: rosterPayload?.message || '' });
      setTelegramDiagnostic(diagnosticPayload);
    } catch {
      if (!current()) return;
      setStatus({ ok: false, linked: false, message: 'Concierge aguardando conexão.' });
    }
  }
  useEffect(() => {
    const clear = () => {
      askRequest.current += 1; refreshRequest.current += 1; syncRequest.current += 1;
      setStatus(null); setTelegramDiagnostic(null); setQuestion('/proximo'); setAnswer(''); setBusy('');
    };
    const changed = () => { clear(); void refresh(); };
    const storageChanged = (event: StorageEvent) => {
      if (event.key === null || ['crewcheck_auth_user', 'crewcheck_auth_token'].includes(event.key)) changed();
    };
    window.addEventListener('crewcheck:auth-will-change', clear);
    window.addEventListener('crewcheck:auth-expired', clear);
    window.addEventListener('crewcheck:auth-changed', changed);
    window.addEventListener('storage', storageChanged);
    void refresh();
    return () => {
      window.removeEventListener('crewcheck:auth-will-change', clear);
      window.removeEventListener('crewcheck:auth-expired', clear);
      window.removeEventListener('crewcheck:auth-changed', changed);
      window.removeEventListener('storage', storageChanged);
    };
  }, []);

  async function syncCurrent() {
    const requestedBundle = bundle, session = captureAuthSession(), request = ++syncRequest.current;
    const current = () => syncMounted.current && request === syncRequest.current && session.isCurrent() && syncBundleRef.current === requestedBundle;
    setBusy('sync');
    try {
      const payload = await syncRosterWithTelegramConcierge(bundle.roster, bundle.source, current);
      if (!payload || !current()) return;
      toast.success(payload.message || 'Escala salva no Concierge.');
      await refresh(current);
    } catch (error) {
      if (current()) toast.message(error instanceof Error ? error.message : 'Sincronização do Concierge não confirmada. A escala continua no app.');
    } finally {
      if (syncMounted.current && request === syncRequest.current) setBusy('');
    }
  }
  async function importFromTelegram() {
    setBusy('import');
    try {
      const payload = await fetchTelegramConciergeRoster();
      const roster = payload?.snapshot?.roster as CrewRoster | undefined;
      if (!roster?.days?.length) throw new Error('Nenhuma escala recebida pelo Telegram. Envie o PDF ao bot primeiro.');
      const source = String(payload?.snapshot?.fileName || 'Escala recebida no Telegram');
      const decision = confirmRosterImport(roster, source);
      if (!decision.ok) return;
      const compliance = saveRoster(roster, source);
      setBundle({ roster, compliance, source });
      setView('roster');
      toast.success('Escala do Telegram importada e ativada no app.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui importar a escala do Telegram.');
    } finally {
      setBusy('');
    }
  }
  async function ask(value = question) {
    const text = value.trim();
    if (!text) return;
    const session = captureAuthSession(), request = ++askRequest.current;
    const current = () => syncMounted.current && request === askRequest.current && session.isCurrent();
    setQuestion(text);
    setAnswer('');
    setBusy('ask');
    try {
      const payload = await askTelegramConcierge(text);
      if (!current()) return;
      setAnswer(String(payload.reply || 'Sem resposta.'));
      setStatus((current: any) => ({ ...(current || {}), linked: payload.linked, hasRoster: payload.hasRoster }));
    } catch (error) {
      if (current()) setAnswer(error instanceof Error ? error.message : 'O Concierge não respondeu agora.');
    } finally {
      if (syncMounted.current && request === askRequest.current) setBusy('');
    }
  }
  async function linkTelegram() {
    setBusy('link');
    try {
      await openTelegramBinding();
      window.setTimeout(() => refresh(), 2500);
    } finally {
      setBusy('');
    }
  }

  async function repairWebhook() {
    setBusy('webhook');
    try {
      const response = await fetch('/api/telegram/setup-webhook', { method: 'POST', cache: 'no-store' });
      const payload = await response.json().catch(() => null);
      setTelegramDiagnostic(payload?.diagnostic || payload);
      if (payload?.ok) toast.success('Webhook e menu do Telegram revinculados.');
      else toast.error(payload?.message || 'O Telegram não aceitou a revinculação. Confira o novo token no Render.');
    } catch {
      toast.error('Não consegui revincular o Telegram agora.');
    } finally {
      setBusy('');
    }
  }

  return <><Brand back/><section className="cz-panel-head"><div className="cc-concierge-heading"><h1>Concierge</h1><EscalaContactButton/></div><p>Encontre os vínculos de canais, o briefing e as consultas disponíveis. Confira o status e a fonte de cada recurso.</p></section>
    <div data-concierge-preview="true"><ConciergeFlightDashboard roster={status?.hasRoster && status.roster?.roster?.days?.length ? status.roster.roster as unknown as CrewRoster : null}
      linked={status?.linked} rosterStatus={rosterPreview.value} rosterDetail={rosterPreview.detail} busy={Boolean(busy)}
      onAsk={value=>void ask(value)} onRefresh={()=>void refresh()} asking={busy==='ask'}
      answerSlot={<div className="cc-ops-answer-slot">{answer && <article className="cz-roster-card"><div className="cz-roster-main"><span className="cz-roster-icon"><Wifi/></span><div className="cz-roster-copy"><h3>Resposta do Concierge</h3><p style={{ whiteSpace: 'pre-wrap' }}>{answer}</p></div></div></article>}</div>} />
    <section className="cz-toolbox">
      <h2>Teste a conversa</h2>
      <label><span>Pergunte ao Concierge</span><textarea className="cz-update-textarea" style={{ minHeight: 90 }} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ex.: qual o portão do LA3730?"/></label>
      <div className="cz-tool-actions"><button onClick={() => ask()} disabled={Boolean(busy) || !question.trim()}><Send/> {busy === 'ask' ? 'Consultando...' : 'Consultar'}</button></div>
    </section></div>
    <ConciergeChannels/>
    <ConciergeFinancialPreview openFinance={(mode) => setView(mode === 'salary' ? 'salary' : 'perdiem')}/>
    <section className="cz-finance-grid">
      <KpiCard icon={Send} title="Telegram" value={status?.linked ? 'Vinculado' : 'Vincular'} detail={status?.message || 'Verificando bot'}/>
      <KpiCard icon={FileText} title="Escala no bot" {...rosterPreview}/>
      <KpiCard icon={Wifi} title="Comandos" value="Prévia" detail="Disponibilidade conforme o canal"/>
    </section>
    <div className="cc-notification-center"><OperationalBriefing/></div>
    <section className="cz-toolbox">
      <h2>Enviar a escala pelo Telegram</h2>
      <p>1. Vincule o bot. 2. Abra a conversa e envie o PDF oficial como documento. 3. O Concierge valida a escala e responde com o resumo e a próxima programação. Depois você pode importar essa mesma escala no app.</p>
      <div className="cz-tool-actions">
        <button onClick={linkTelegram} disabled={Boolean(busy)}><Send/> {status?.linked ? 'Abrir ou refazer vínculo' : 'Vincular e abrir Telegram'}</button>
        <button onClick={syncCurrent} disabled={Boolean(busy) || !hasLocalRoster}><RotateCcw/> {busy === 'sync' ? 'Sincronizando...' : 'Sincronizar escala atual'}</button>
        <button onClick={importFromTelegram} disabled={Boolean(busy)}><Upload/> {busy === 'import' ? 'Importando...' : 'Importar escala recebida'}</button>
        <button onClick={() => refresh()} disabled={Boolean(busy)}><Radar/> Atualizar status</button>
      </div>
      {!hasLocalRoster && <p className="cz-mini-status">Você ainda pode enviar o PDF diretamente ao bot. Para sincronizar do app, importe uma escala primeiro.</p>}
    </section>
    {admin && <section className={`cz-toolbox cc-telegram-diagnostic ${telegramDiagnostic?.ok ? 'ok' : 'warning'}`}>
      <header><ShieldCheck/><span><small>DIAGNÓSTICO DO WEBHOOK</small><h2>{telegramDiagnostic?.ok ? 'Integração ligada' : 'Revinculação necessária'}</h2></span></header>
      <p>{telegramDiagnostic?.message || 'Verificando a ligação com a API do Telegram.'}</p>
      <div className="cc-telegram-webhook-grid">
        <span><b>Esperado</b>{telegramDiagnostic?.expectedWebhookUrl || 'Endereço público pendente'}</span>
        <span><b>Atual</b>{telegramDiagnostic?.webhook?.actualUrl || 'Nenhum webhook confirmado'}</span>
        <span><b>Fila</b>{Number(telegramDiagnostic?.webhook?.pendingUpdates || 0)} atualização(ões)</span>
        <span><b>Último erro</b>{telegramDiagnostic?.webhook?.lastErrorMessage || 'Nenhum informado'}</span>
      </div>
      <div className="cz-tool-actions"><button className="primary" onClick={repairWebhook} disabled={Boolean(busy)}><RotateCcw/> {busy === 'webhook' ? 'Revinculando…' : 'Revincular webhook e menu'}</button><button onClick={() => refresh()} disabled={Boolean(busy)}><Radar/> Consultar novamente</button></div>
      {!telegramDiagnostic?.tokenConfigured && <p className="cz-mini-status">Gere um token novo no @BotFather e salve apenas em TELEGRAM_BOT_TOKEN no Render. Nunca cole o token no site, no GitHub ou em mensagens.</p>}
    </section>}
    <section className="cz-stack-list"><article className="cz-roster-card"><div className="cz-roster-main"><span className="cz-roster-icon"><ShieldCheck/></span><div className="cz-roster-copy"><h3>Privacidade operacional</h3><p>O texto bruto do PDF não fica no snapshot do Concierge. Senhas, MFA, cookies e credenciais do iFlight não são solicitados nem armazenados.</p></div></div><div className="cz-routine-strip"><span>PDF AIMS</span><span>Crew Roster</span><span>Texto → texto</span><span>Áudio → áudio</span><span>Localização sob demanda</span></div></article></section>
  </>;
}

function DatabaseView({ setBundle, setView }: { setBundle: (b: BundleState) => void; setView: (v: ZeroView) => void }) {
  const [items, setItems] = useState<any[]>([]);
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    Promise.all([
      listSavedRosters(24).catch(() => []),
      getDatabaseStatus().catch(() => ({ ok: false, connected: false, message: 'Histórico local ativo' })),
    ]).then(([saved, database]) => {
      setItems(saved);
      setStatus(database);
    }).finally(() => setLoading(false));
  }, []);
  async function open(item: any) {
    try {
      const data = item?.id ? await openSavedRoster(item.id) : await openActiveRoster();
      if (data?.roster) {
        const compliance = data.compliance || analyzeSafe(data.roster);
        setBundle({ roster: data.roster, compliance, source: item?.sourceFileName || 'Histórico' });
        saveRoster(data.roster, item?.sourceFileName || 'Histórico');
        setView('cockpit');
        toast.success('Escala aberta.');
      }
    } catch {
      toast.error('Não consegui abrir este histórico.');
    }
  }
  return <><Brand back/>
    <section className="cz-panel-head cz-panel-head-compact"><h1>Histórico e sincronização</h1><p>{status?.connected ? 'Banco conectado' : 'Modo local protegido'}</p></section>
    <section className="cz-stack-list">
      {loading ? <article className="cz-empty-real cz-history-empty"><RotateCcw/><h2>Carregando histórico</h2><p>Verificando dados locais e sincronizados.</p></article>
        : items.length ? items.map((item: any) => <article className="cz-roster-card" key={item.id}><div className="cz-roster-copy"><h3>{item.sourceFileName || 'Escala ' + item.month + '/' + item.year}</h3><p>{item.createdAt || 'Histórico CrewCheck'}{item.isActive ? ' · ativa' : ''}</p></div><button onClick={() => open(item)}>Abrir</button></article>)
        : <article className="cz-empty-real cz-history-empty"><Database/><h2>Nenhum histórico salvo</h2><p>Importe uma escala ou salve a escala ativa. A cópia local continuará disponível mesmo quando o banco estiver fora do ar.</p></article>}
    </section>
  </>;
}

function CrewToolsView({ bundle }: { bundle: BundleState }) {
  const firstCrew = (bundle.roster.days || []).flatMap((d:any) => d.legs || []).flatMap((l:any) => l.crew || []).slice(0, 8);
  return <><Brand back/><section className="cz-panel-head"><h1>Crew e chefe de cabine</h1><p>Tripulação, adicional de chefe, instrutor e apoio operacional.</p></section><section className="cz-stack-list">{firstCrew.length ? firstCrew.map((c:any, i:number) => <article className="cz-roster-card" key={i}><div className="cz-roster-copy"><h3>{c.name || c.employeeName || 'Tripulante'}</h3><p>{c.role || c.function || 'Crew'}</p></div><strong className="cz-roster-time">{i===0 ? 'Chefe efetivo' : 'Tripulante'}</strong></article>) : <article className="cz-roster-card"><div className="cz-roster-copy"><h3>Regra preservada</h3><p>Quando houver lista de CCM, o primeiro CCM listado é considerado chefe efetivo do voo para fins de adicional.</p></div></article>}</section></>;
}
function MaintenancePreview() { return <><Brand/><section className="cz-maintenance"><article><div className="cz-maint-illu"><Settings size={72}/><Plane size={64}/></div><h1>Site em manutenção</h1><p>Estamos realizando melhorias e atualizações no CrewCheck. Em breve o sistema estará disponível novamente.</p><span><ShieldCheck/> Modo ativado pelo administrador</span><div><Lock/> Apenas administradores podem acessar o painel durante a manutenção.</div><button>Acessar painel admin <ChevronRight/></button><button>Ver status</button><a>Voltar mais tarde</a></article><section><h2>Status da operação <b>Em andamento</b></h2><div><p><CalendarDays/>Escala em atualização</p><p><Bell/>Alertas em revisão</p><p><CloudSun/>Meteorologia sincronizando</p></div></section></section></> }
function ImportPanel({ onUpload, onConcierge }: { onUpload: () => void; onConcierge: () => void }) { return <><Brand/><section className="cz-import"><div className="cz-import-icon"><Upload/></div><div className="cz-import-copy"><small>IMPORTAÇÃO SEGURA</small><h1>Importar escala oficial</h1><p>Envie o PDF da escala. O CrewCheck valida período, tripulante, base, dias, voos e próxima programação antes de ativar o mês.</p></div><div className="cz-import-actions"><button className="primary" onClick={onUpload}><FileText/> Escolher PDF no dispositivo</button><button onClick={onConcierge}><Send/> Importar pelo Telegram</button></div><span className="cz-import-privacy"><ShieldCheck/> O processamento protege credenciais e mantém a escala disponível no modo local.</span></section></>; }

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      result ? resolve(result) : reject(new Error('PDF vazio ou indisponível no dispositivo.'));
    };
    reader.onerror = () => reject(reader.error || new Error('Falha ao preparar o PDF.'));
    reader.readAsDataURL(file);
  });
}

function sanitizePdfImportError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  const message = raw.replace(/\s+/g, ' ').trim();
  if (!message) return 'Não consegui interpretar o PDF.';
  if (/connector|constructor|worker|pdfjs|setting up fake worker|globalworkeroptions|hl/i.test(message)) {
    return 'O leitor local do navegador falhou. Tentei a leitura alternativa segura, mas o PDF ainda não pôde ser interpretado.';
  }
  return message;
}

async function parsePDFOnServer(file: File): Promise<CrewRoster> {
  const dataBase64 = await fileToDataUrl(file);
  const response = await fetch('/api/parse-pdf', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ filename: file.name || 'escala.pdf', dataBase64 }),
  });
  let payload: any = null;
  try { payload = await response.json(); } catch {}
  if (!response.ok || payload?.ok === false) {
    throw new Error(payload?.detail || payload?.message || 'Leitura alternativa do PDF indisponível.');
  }
  const roster = payload?.roster;
  if (!roster || !Array.isArray(roster.days)) {
    throw new Error('A leitura alternativa não retornou uma escala válida.');
  }
  return roster as CrewRoster;
}

async function parsePDFResilient(file: File): Promise<{ roster: CrewRoster; source: 'local' | 'server-fallback' }> {
  try {
    return { roster: await parsePDF(file), source: 'local' };
  } catch (localError) {
    storage.set('crewcheck_last_pdf_local_error', sanitizePdfImportError(localError));
    const roster = await parsePDFOnServer(file);
    return { roster, source: 'server-fallback' };
  }
}

function OpeningVideo({ onDone }: { onDone: () => void }) {
  const finish = () => { storage.set('crewcheck_intro_seen_v1278', '1'); onDone(); };
  return <section className="cz-opening-video"><video src="/assets/opening/crewcheck-opening.mp4" autoPlay muted playsInline onEnded={finish}/><div><span><Plane/> CrewCheck</span><h1>Roster Intelligence</h1><p>Escala real, rotina, hotéis, academias, trânsito, radar, meteorologia e saída inteligente em um cockpit premium.</p><button onClick={finish}>Entrar no app <ChevronRight/></button></div></section>;
}

function normalizeInitialView(value: string | null): ZeroView {
  if (value === 'roster' || value === 'results' || value === 'result') return 'roster';
  if (value === 'compare' || value === 'comparar' || value === 'planned-vs-current') return 'compare';
  if (value === 'bids' || value === 'bid') return 'bids';
  if (value === 'alerts' || value === 'irregularities') return 'alerts';
  if (value === 'regulation' || value === 'regulamentacao' || value === 'regulamentação') return 'regulation';
  if (value === 'manual' || value === 'departure' || value === 'smartDeparture') return 'departure';
  if(value==='notifications')return 'notifications';
  if (value === 'settings') return 'settings';
  if (value === 'import') return 'import';
  if (value === 'features') return 'features';
  if (value === 'radar') return 'radar';
  if (value === 'weather' || value === 'meteo') return 'weather';
  if (value === 'perdiem' || value === 'diarias') return 'perdiem';
  if (value === 'salary' || value === 'salario') return 'salary';
  if (value === 'concierge') return 'concierge';
  if(value==='currency'||value==='currency-calculator')return 'currency';
  if (value === 'reports' || value === 'relatorios') return 'reports';
  if (value === 'load' || value === 'carga') return 'load';
  if (value === 'calendar') return 'calendar';
  if (value === 'exports') return 'exports';
  if (value === 'routine') return 'routine';
  if (value === 'wakeup' || value === 'despertador') return 'wakeup';
  if (value === 'hotels' || value === 'hoteis') return 'hotels';
  if (value === 'gyms' || value === 'academias' || value === 'academia' || value === 'wellhub') return 'gyms';
  if (value === 'presentation' || value === 'apresentacao') return 'presentation';
  if (value === 'map' || value === 'mapa') return 'map';
  if (value === 'recap' || value === 'retrospectiva') return 'recap';
  if (value === 'mycar' || value === 'meucarro' || value === 'carro' || value === 'car') return 'mycar';
  if (value === 'iflight' || value === 'push-iflight') return 'iflight';
  if (value === 'database') return 'database';
  if (value === 'updates' || value === 'atualizacoes' || value === 'atualizações') return 'updates';
  if (value === 'plans' || value === 'assinaturas' || value === 'subscription') return 'plans';
  if (value === 'community' || value === 'pessoas' || value === 'visitantes' || value === 'chat') return 'community';
  if (value === 'admin' || value === 'administracao') return 'admin';
  if (value === 'crew') return 'crew';
  return 'cockpit';
}


const CREWCHECK_RUNTIME_PATCH_STYLE_ID = 'crewcheck-runtime-patch-style';

function injectCrewCheckRuntimePatch(css: string) {
  try {
    let style = document.getElementById(CREWCHECK_RUNTIME_PATCH_STYLE_ID) as HTMLStyleElement | null;
    if (!css.trim()) {
      style?.remove();
      return;
    }
    if (!style) {
      style = document.createElement('style');
      style.id = CREWCHECK_RUNTIME_PATCH_STYLE_ID;
      style.setAttribute('data-crewcheck-runtime-patch', 'true');
      document.head.appendChild(style);
    }
    style.textContent = css;
  } catch {}
}

async function loadCrewCheckRuntimePatch() {
  try {
    const response = await fetch('/api/admin/runtime-patch/current', { cache: 'no-store', credentials: 'include' });
    const payload = await response.json().catch(() => null);
    if (payload?.ok) { const runtimeCss = String(payload.css || ''); const runtimeVersion = String(payload?.patch?.version || payload?.version || ''); const legacyRuntime = /CrewCheck runtime hotfix|MOBILE_FIT|Menu scroll|v13\\.7\\.(?:[0-9]|1[0-3])\\b/i.test(runtimeCss + ' ' + runtimeVersion); if (legacyRuntime) { injectCrewCheckRuntimePatch(''); return; } injectCrewCheckRuntimePatch(runtimeCss); }
  } catch {}
}

async function crewcheckUpdateFetch(path: string, token: string, payload: Record<string, unknown> = {}) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      'x-crewcheck-update-token': token,
    },
    body: JSON.stringify({ ...payload, token }),
  });
  const data = await response.json().catch(() => ({ ok: false, message: 'Resposta inválida do servidor.' }));
  if (!response.ok || !data?.ok) throw new Error(String(data?.message || `Erro HTTP ${response.status}`));
  return data;
}

const DEFAULT_RUNTIME_MENU_SCROLL_CSS = `/* CrewCheck runtime hotfix — Menu scroll */
html.crewcheck-menu-open,
body.crewcheck-menu-open {
  height: 100dvh !important;
  max-height: 100dvh !important;
  overflow: hidden !important;
  overscroll-behavior: none !important;
}
.cz-menu-overlay {
  position: fixed !important;
  inset: 0 !important;
  z-index: 9999 !important;
  width: 100vw !important;
  height: 100dvh !important;
  max-height: 100dvh !important;
  overflow: hidden !important;
  display: flex !important;
  align-items: stretch !important;
  justify-content: flex-end !important;
  overscroll-behavior: none !important;
  touch-action: none !important;
}
.cz-menu-backdrop {
  position: fixed !important;
  inset: 0 !important;
  z-index: 0 !important;
  touch-action: none !important;
}
.cz-menu-panel {
  position: relative !important;
  z-index: 1 !important;
  width: min(96vw, 420px) !important;
  height: 100dvh !important;
  max-height: 100dvh !important;
  min-height: 0 !important;
  margin: 0 !important;
  overflow-y: auto !important;
  overflow-x: hidden !important;
  -webkit-overflow-scrolling: touch !important;
  overscroll-behavior-y: contain !important;
  overscroll-behavior-x: none !important;
  touch-action: pan-y !important;
  display: flex !important;
  flex-direction: column !important;
  padding-bottom: calc(5rem + env(safe-area-inset-bottom, 0px)) !important;
}
.cz-menu-panel header {
  position: sticky !important;
  top: 0 !important;
  z-index: 4 !important;
  flex: 0 0 auto !important;
}
.cz-menu-section {
  flex: 0 0 auto !important;
  min-height: auto !important;
  overflow: visible !important;
  display: flex !important;
  flex-direction: column !important;
}
.cz-menu-section h3,
.cz-menu-section button {
  flex: 0 0 auto !important;
}
.cz-menu-section:last-child {
  padding-bottom: calc(5rem + env(safe-area-inset-bottom, 0px)) !important;
}
`;

export default function Home() {
  // Opened without the server's answer about the account: keeps asking, then the screens read what belongs to it.
  useEffect(() => whenAccountConfirmed(confirmedAccountId() !== null, () => true, () => window.dispatchEvent(new Event('crewcheck:account-confirmed'))), []);
  const [alertExperienceRevision, setAlertExperienceRevision] = useState(0);
  useEffect(() => {
    const sync = () => setAlertExperienceRevision(value => value + 1);
    const names = [ALERT_REVIEW_EVENT, GROUND_DISPOSITION_EVENT, 'crewcheck:auth-changed', 'crewcheck:auth-expired', 'crewcheck:language-change', 'crewcheck:locale-change'];
    for (const name of names) window.addEventListener(name, sync);
    window.addEventListener('storage', sync);
    return () => { for (const name of names) window.removeEventListener(name, sync); window.removeEventListener('storage', sync); };
  }, []);
  const [, setLocation] = useLocation();
  const fileRef = useRef<HTMLInputElement>(null);
  const [view, setViewState] = useState<ZeroView>(() => new URLSearchParams(window.location.search).has('connect') ? 'community' : new URLSearchParams(window.location.search).get('view') ? normalizeInitialView(new URLSearchParams(window.location.search).get('view')) : normalizeInitialView(sessionStorage.getItem('crewcheck_force_view_once') || sessionStorage.getItem('crewcheck_initial_view')));
  const activeViewRef = useRef(view); activeViewRef.current = view;
  const gateNoticeNavigation = useRef(0);
  useEffect(() => {
    const restoreFinancialView = () => { const linkedView = new URLSearchParams(window.location.search).get('view'); if (linkedView) setViewState(normalizeInitialView(linkedView)); };
    let navigationOwner = getStoredUser()?.id || null;
    const resetAccountNavigation = (event: Event) => {
      const currentOwner = getStoredUser()?.id || null;
      const sameOwnerRefresh = event.type === 'crewcheck:auth-changed' && navigationOwner !== null && currentOwner === navigationOwner;
      navigationOwner = currentOwner;
      if (sameOwnerRefresh) return;
      const url = new URL(location.href); url.searchParams.set('view','cockpit');
      for (const key of ['fmode','fscreen','fkind','fmonth','fday','ffrom','fto','fcurrency','fcomparison']) url.searchParams.delete(key);
      history.replaceState({...history.state,ccFinancial:undefined,ccFinancialPosition:undefined,ccFinancialLists:undefined,ccFinancialScope:undefined,ccConciergePosition:undefined,ccEnteredFromConcierge:undefined},'',url);
      window.scrollTo({left:0,top:0,behavior:'instant'});
      setViewState('cockpit');
    };
    window.addEventListener('popstate',restoreFinancialView);
    const accountEvents = ['crewcheck:auth-will-change','crewcheck:auth-changed','crewcheck:auth-expired'];
    for (const name of accountEvents) window.addEventListener(name,resetAccountNavigation,true);
    return () => { window.removeEventListener('popstate',restoreFinancialView); for (const name of accountEvents) window.removeEventListener(name,resetAccountNavigation,true); };
  },[]);
  function setView(nextView: ZeroView) {
    gateNoticeNavigation.current += 1;
    const {peekPendingNavigationContext,clearPendingNavigationContext}=rawNavigationContext;
    const url = new URL(window.location.href), previousView = activeViewRef.current;
    const sourceUrl = new URL(url); sourceUrl.searchParams.set('view',previousView);
    history.replaceState(history.state,'',sourceUrl);
    const fromConcierge = activeViewRef.current === 'concierge' && ['salary','perdiem'].includes(nextView);
    if (fromConcierge) {
      const origin = document.activeElement?.closest<HTMLElement>('[data-financial-origin]');
      const sourceUrl = new URL(url); sourceUrl.searchParams.set('view','concierge');
      history.replaceState({...history.state,ccConciergePosition:{x:scrollX,y:scrollY,key:origin?.dataset.financialOrigin||null}},'',sourceUrl);
    }
    if (history.state?.crewcheckOverlay || ['salary','perdiem'].includes(nextView) || ['salary','perdiem'].includes(previousView||'')) {
      if (previousView !== nextView || fromConcierge) {
        window.dispatchEvent(new Event('crewcheck:financial-navigation-leave'));
        url.searchParams.set('view',nextView);
        history[history.state?.crewcheckOverlay?'replaceState':'pushState']({...history.state,crewcheckOverlay:undefined,ccFinancial:undefined,ccFinancialPosition:undefined,ccConciergePosition:undefined,ccEnteredFromConcierge:fromConcierge||(['salary','perdiem'].includes(nextView)&&history.state?.ccEnteredFromConcierge)},'',url);
      }
    }
    if (!history.state?.crewcheckOverlay && !['salary','perdiem'].includes(nextView) && !['salary','perdiem'].includes(previousView)) {
      url.searchParams.set('view',nextView); history.replaceState(history.state,'',url);
    }
    const pendingNavigation = peekPendingNavigationContext();
    if (!pendingNavigation || pendingNavigation.targetView !== nextView) clearPendingNavigationContext();
    setViewState(nextView);
  }
  const currencyReturnView=useRef<ZeroView>('cockpit'),currencyPreviousView=useRef<ZeroView>(view);
  if(view==='currency'&&currencyPreviousView.current!=='currency')currencyReturnView.current=['perdiem','salary'].includes(currencyPreviousView.current)?currencyPreviousView.current:'cockpit';
  currencyPreviousView.current=view;
  const [bundle, setBundle] = useState<BundleState>(loadRoster());
  const freeDayEvaluation=useFreeDayPostponementReview(bundle.roster,bundle.source);
  useEffect(() => {
    // "Minha função" chooses the ACT, so the limits of the loaded roster follow the answer at once.
    let profile = readStoredProfileFunction();
    const sync = () => {
      const next = readStoredProfileFunction();
      if (next === profile) return;
      profile = next;
      setBundle(current => current.roster.days?.length ? { ...current, compliance: analyzeSafe(current.roster) } : current);
    };
    window.addEventListener('crewcheck:financial-config-changed', sync);
    return () => window.removeEventListener('crewcheck:financial-config-changed', sync);
  }, []);
  useEffect(() => { if (bundle.roster.days?.length) rememberRosterCrewProfile(bundle.roster); }, [bundle.roster]);
  const [busy, setBusy] = useState<boolean | 'review'>(false);
  const [drawer, setDrawerState] = useState(false);
  const menuScrollRef = useRef(0);
  const menuOpenerRef = useRef<HTMLElement | null>(null);
  const setDrawer = (open: boolean) => {
    if (open) {
      menuScrollRef.current = window.scrollY;
      menuOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setDrawerState(open);
  };
  const [showIntro, setShowIntro] = useState(false);
  const [presentationRevision, setPresentationRevision] = useState(0);
  const events = useMemo(() => buildLegs(bundle.roster), [bundle.roster, presentationRevision]);
  const [gateNoticeTarget, setGateNoticeTarget] = useState<{target:GateNoticeTarget;isCurrent:()=>boolean}|null>(null);
  const [gateNoticePending, setGateNoticePending] = useState<{target:GateNoticeTarget;isCurrent:()=>boolean;entryView:ZeroView;navigation:number}|null>(null);
  const [, refreshGateNoticeExpiry] = useState(0);
  const gateNoticeEvent = gateNoticeTarget?.isCurrent() && alertRosterOwned(bundle.roster)
    ? gateNoticeRosterEvent(bundle.roster,events,gateNoticeTarget.target) : null;
  useEffect(()=>{
    let mounted=true, requestRevision=0;
    const clear=()=>{
      requestRevision++;setGateNoticePending(null);
      // Same-owner refresh/storage changes can leave Radar open. Keep an invalid
      // notice context so it renders unavailable instead of another next flight.
      setGateNoticeTarget(notice=>notice?{...notice,isCurrent:()=>false}:null);
    };
    const readMarker=()=>{
      if(!window.location.hash.startsWith('#cc-gate='))return;
      clear();
      const request=requestRevision, session=captureAuthSession(), entryView=activeViewRef.current, navigation=gateNoticeNavigation.current;
      // The reader consumes the marker synchronously with replaceState. Duplicate
      // hash events cannot refetch it; a later marker starts its own fenced request.
      void readGateNoticeFromLocation().then(target=>{
        if (!mounted || request!==requestRevision || !target || !session.isCurrent() || activeViewRef.current!==entryView
         || gateNoticeNavigation.current!==navigation || !(Date.parse(target.expiresAt)>Date.now())) return;
        // The authenticated target can arrive before active-roster bootstrap.
        // Retain it only in this session; a matching owned roster must admit navigation.
        setGateNoticePending({target,isCurrent:session.isCurrent,entryView,navigation});
      }).catch(()=>{});
    };
    const authEvents=['crewcheck:auth-will-change','crewcheck:auth-changed','crewcheck:auth-expired'];
    for(const name of authEvents) window.addEventListener(name,clear);
    const onStorage=(event:StorageEvent)=>{if(event.key===null || event.key==='crewcheck_auth_token' || event.key==='crewcheck_auth_user') clear();};
    const onPopstate=()=>{clear();readMarker();};
    window.addEventListener('storage',onStorage);
    window.addEventListener('popstate',onPopstate);
    window.addEventListener('hashchange',readMarker);
    readMarker();
    return()=>{mounted=false;requestRevision++;window.removeEventListener('storage',onStorage);window.removeEventListener('popstate',onPopstate);window.removeEventListener('hashchange',readMarker);for(const name of authEvents) window.removeEventListener(name,clear);};
  },[]);
  useEffect(()=>{
    const pending=gateNoticePending;
    if(!pending)return;
    if(!pending.isCurrent() || view!==pending.entryView || gateNoticeNavigation.current!==pending.navigation
      || !(Date.parse(pending.target.expiresAt)>Date.now())) {setGateNoticePending(null);return;}
    if(!alertRosterOwned(bundle.roster) || !gateNoticeRosterEvent(bundle.roster,events,pending.target))return;
    // Protected may remount Home on a same-owner token refresh. Persist only
    // a safe return view after the exact match, never the notice destination.
    const returnUrl=new URL(window.location.href);
    returnUrl.searchParams.set('view',pending.entryView==='radar'?'cockpit':pending.entryView);
    history.replaceState(history.state,'',returnUrl);
    setGateNoticePending(null);
    setGateNoticeTarget({target:pending.target,isCurrent:pending.isCurrent});
    setViewState('radar');
  },[gateNoticePending,bundle.roster,events,view]);
  useEffect(()=>{ if(view!=='radar') setGateNoticeTarget(null); },[view]);
  useEffect(()=>{
    const notice=gateNoticePending||gateNoticeTarget;
    if(!notice)return;
    // A local expiry render only; no polling or additional target/provider fetch.
    const timer=window.setTimeout(()=>{
      setGateNoticePending(current=>current===notice?null:current);
      refreshGateNoticeExpiry(value=>value+1);
    },Math.min(2147483647,Math.max(0,Date.parse(notice.target.expiresAt)-Date.now()+1)));
    return()=>window.clearTimeout(timer);
  },[gateNoticePending,gateNoticeTarget]);
  const event = nextFlight(events);
  const flightEvent = nextRealFlight(events);
  const compliance = currentCompliance(bundle);
  const regulationContext = view === 'regulation' ? peekAlertRosterContext('regulation') : null;
  const regulationEvent = resolveRegulationProgram(events, event, regulationContext);
  const regulationDay = regulationProgramDay(events, regulationEvent);
  const rosterReadRevision=useMemo(()=>JSON.stringify(bundle.roster),[bundle.roster]);
  // Changes invalidate original response admission before a new render can use it.
  setOperationalRadarContext(captureAuthSession().owner,alertRosterOwned(bundle.roster)?rosterReadRevision:'');
  setBrowserRadarContext(alertRosterOwned(bundle.roster)?rosterReadRevision:'');
  const [,refreshOperationalArrival]=useState(0);
  useEffect(()=>{
    const changed=()=>refreshOperationalArrival(n=>n+1);
    window.addEventListener('crewcheck:radar-updated',changed);
    return()=>window.removeEventListener('crewcheck:radar-updated',changed);
  },[]);
  const finalRegulationCanonical=(regulationDay as any)?.regulationJourney?.at(-1);
  const finalRegulationEvent=finalRegulationCanonical?.leg?.workType==='OP'
    ? events.find(item=>item.canonical?.id===finalRegulationCanonical.id) : undefined;
  const finalRegulationSnapshot=finalRegulationEvent?readRadarSnapshot(finalRegulationEvent):null;
  const finalRegulationSignature=finalRegulationEvent?JSON.stringify(finalRegulationEvent.canonical):'';
  const operationalArrival=useMemo(()=>finalRegulationEvent&&finalRegulationSnapshot
    ? readOperationalRadarAdmission(finalRegulationSnapshot,radarSnapshotKey(finalRegulationEvent),finalRegulationSignature) : null,
    [finalRegulationSnapshot,finalRegulationSignature,rosterReadRevision]);
  const gym = currentGym(bundle);
  useWeatherLandingMonitor(flightEvent);
  useOperationalRadarPulse(events);
  useDutyMarginPulse(events, compliance?.legalProfile, readRadarSnapshot);
  useOperationalWeatherPulse(flightEvent, events);


  useEffect(() => {
    const alerts = alertRosterOwned(bundle.roster) ? actionableComplianceAlerts(reviewableCompliance(compliance, bundle.roster)) : [];
    const active = alerts.map(alert => complianceAlertIdentity(alert, bundle.roster));
    reconcileCrewCheckPulse('compliance', active);
    if (!alertAccount()) return;
    for (const alert of alerts) {
      const identity = complianceAlertIdentity(alert, bundle.roster);
      const cause = alertLocale() === 'pt-BR' ? alert.explain : null;
      const phone = phoneNoticeDue(alert, identity, bundle.roster);
      const delivered = publishCrewCheckNotice({
        id: `compliance:${identity.occurrence}:${identity.version}`,
        dedupeKey: `compliance:${identity.occurrence}:${identity.version}`,
        review: identity, scope: 'compliance', category: 'compliance', tone: 'atencao', priority: 'alta',
        pulseCooldownMs: 6 * 60 * 60_000, compactTitle: alertText().review, title: cause ? cause.headline : `${alertText().review}${alert.date ? ' · ' + alert.date : ''}`, detail: cause ? cause.fact : alertText().reviewHint,
        systemNotification: phone ? 'always' : 'never', action: { label: alertText().review, view: 'alerts', alert: identity },
      });
      if (delivered.notification) recordPhoneNotice(identity);
    }
  }, [compliance, bundle.roster, alertExperienceRevision]);

  useEffect(() => {
    const watchSession = captureAuthSession();
    const watchStayEditorKey=stayEditorKey(getStoredUser()?.id ?? null);
    let watchInvalidated = false;
    const invalidateWatchSnapshot = () => {
      watchInvalidated = true;
      try {
        const now = Date.now();
        const empty = buildCrewCheckWatchSnapshot([], { id: 'session-invalidated', kind: 'empty', placeholder: true }, null, now);
        window.dispatchEvent(new CustomEvent('crewcheck:watch-snapshot', { detail: {
          ...empty, contextId: 'session-invalidated', validUntilEpochMs: now,
          headline: 'ABRA O CREWCHECK', detail: 'Sessão alterada. Atualize pelo celular.',
        } }));
      } catch {}
    };
    const publishWatchSnapshot = () => {
      if (watchInvalidated || !watchSession.token || !watchSession.owner || !watchSession.isCurrent()) {
        invalidateWatchSnapshot();
        return;
      }
      try {
        const now=Date.now();
        const selected = buildCrewCheckWatchSnapshot(events, event, null, now);
        const stay=events.find(item=>item.kind==='stay'&&(item.canonical?.id||item.id)===selected.contextId);
        const hotelReport=stay&&alertRosterOwned(bundle.roster)?savedStayEditorEvent(stay.id,stay):null;
        if(!watchSession.isCurrent()) { invalidateWatchSnapshot();return; }
        const localStay=stay&&alertRosterOwned(bundle.roster)?readStayOperationalProjection(stay,now,events):null;
        const projectedEvents=localStay?.isCurrent()&&localStay.hotelName?events.map(item=>item===stay?{...item,hotel:localStay.hotelName}:item):events;
        const projectedEvent=projectedEvents.find(item=>item.id===event.id)||event;
        const base = buildCrewCheckWatchSnapshot(projectedEvents, projectedEvent, null, now, hotelReport);
        // Mesmo próximo voo e mesma decisão de portão do card da tela inicial.
        const nextFlightEvent = selectNextFlight(events);
        const gateInfo = nextFlightEvent ? resolveNextFlightGate({
          event: nextFlightEvent,
          radar: readCachedRadarForFlight(localStorage, nextFlightEvent),
          manual: readManualGate(localStorage, manualGateAccountKey(getStoredUser()), nextFlightEvent),
        }) : null;
        const snapshot = applyNextFlightToWatchSnapshot(base, gateInfo, {
          primaryEventId: event.id,
          nextFlightScheduleId: nextFlightEvent ? (nextFlightEvent.canonical?.id || nextFlightEvent.id) : '',
        });
        if (!watchSession.isCurrent()) { invalidateWatchSnapshot(); return; }
        window.dispatchEvent(new CustomEvent('crewcheck:watch-snapshot', { detail: snapshot }));
      } catch {
        // Watch sync is auxiliary. Never interfere with roster rendering.
      }
    };

    publishWatchSnapshot();
    const onRequest = () => publishWatchSnapshot();
    window.addEventListener('crewcheck:watch-snapshot-request', onRequest);
    window.addEventListener('crewcheck:native-ready', onRequest);
    window.addEventListener('crewcheck:radar-updated', onRequest);
    window.addEventListener(MANUAL_GATE_EVENT, onRequest);
    window.addEventListener('crewcheck:stay-editor-saved', onRequest);
    const authEvents = ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired'];
    for (const name of authEvents) window.addEventListener(name, invalidateWatchSnapshot);
    const onAuthStorage = (change: StorageEvent) => {
      if (change.key === null || change.key === 'crewcheck_auth_token' || change.key === 'crewcheck_auth_user') invalidateWatchSnapshot();
      else if(watchStayEditorKey && change.key===watchStayEditorKey) publishWatchSnapshot();
    };
    window.addEventListener('storage', onAuthStorage);
    const timer = window.setInterval(publishWatchSnapshot, 60_000);
    return () => {
      window.removeEventListener('crewcheck:radar-updated', onRequest);
      window.removeEventListener(MANUAL_GATE_EVENT, onRequest);
      window.removeEventListener('crewcheck:stay-editor-saved', onRequest);
      window.removeEventListener('crewcheck:watch-snapshot-request', onRequest);
      window.removeEventListener('crewcheck:native-ready', onRequest);
      for (const name of authEvents) window.removeEventListener(name, invalidateWatchSnapshot);
      window.removeEventListener('storage', onAuthStorage);
      window.clearInterval(timer);
    };
  }, [events, event.id, event.presentation, event.gate, event.status]);

  useEffect(() => {
    // A escala ativa pertence à conta, não ao cache deste dispositivo.
    if (Array.isArray(bundle.roster.days) && bundle.roster.days.length) return;
    let alive = true;
    openActiveRoster().then((active) => {
      if (!alive || !active?.roster?.days?.length) return;
      const compliance = active.compliance || analyzeSafe(active.roster);
      saveRoster(active.roster, 'Escala ativa sincronizada');
      setBundle({ roster: active.roster, compliance, source: 'Escala ativa sincronizada' });
    }).catch((error: any) => {
      if (!alive) return;
      if (Number(error?.status) === 409) toast.error('Há um conflito de escala ativa. Atualize a sessão antes de importar novamente.');
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const mode = storage.get('crewcheck_theme_mode', storage.get('crewcheck_light_premium', '0') === '1' ? 'light' : 'dark');
    const effective = mode === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.crewTheme = effective;
    document.documentElement.classList.toggle('dark', effective === 'dark');
    document.documentElement.style.colorScheme = effective;
    storage.set('crewcheck_last_loaded_version', DEFAULT_VERSION);
    const open = () => setDrawer(true);
    const setViewFromEvent = (event: Event) => { const next = (event as CustomEvent).detail; if (next) setView(normalizeInitialView(String(next))); };
    const refreshPresentation = () => setPresentationRevision((value) => value + 1);
    const syncTheme = () => {
      const next = storage.get('crewcheck_theme_mode', 'dark') === 'light' || storage.get('crewcheck_light_premium', '0') === '1' ? 'light' : 'dark';
      document.documentElement.dataset.crewTheme = next;
      document.documentElement.classList.toggle('dark', next === 'dark');
      document.documentElement.style.colorScheme = next;
    };
    const forced = sessionStorage.getItem('crewcheck_force_view_once');
    if (forced) {
      const destination = new URLSearchParams(window.location.search);
      if (!destination.has('view') && !destination.has('connect')) setView(normalizeInitialView(forced));
      sessionStorage.removeItem('crewcheck_force_view_once');
    }
    window.addEventListener('crewcheck:open-menu', open);
    window.addEventListener('crewcheck:set-view', setViewFromEvent as EventListener);
    window.addEventListener('crewcheck:theme-change', syncTheme);
    window.addEventListener('crewcheck:presentation-updated', refreshPresentation);
    return () => { window.removeEventListener('crewcheck:open-menu', open); window.removeEventListener('crewcheck:set-view', setViewFromEvent as EventListener); window.removeEventListener('crewcheck:theme-change', syncTheme); window.removeEventListener('crewcheck:presentation-updated', refreshPresentation); };
  }, []);


  useEffect(() => {
    if (!drawer) return;
    const originalView = document.querySelector('.cz-app')?.getAttribute('data-view');
    const release = acquireOverlayLifecycle(() => setDrawer(false), () => document.querySelector('.cz-app')?.getAttribute('data-view') === originalView, () => menuScrollRef.current, menuOpenerRef.current);
    // A newly saved start replaces the content behind the Menu; show it from the top.
    const showSavedStart = () => { menuScrollRef.current = 0; };
    window.addEventListener('crewcheck:home-layout-saved', showSavedStart);
    try {
      document.documentElement.classList.toggle('crewcheck-menu-open', drawer);
      document.body.classList.toggle('crewcheck-menu-open', drawer);
    } catch {}
    return () => {
      try {
        document.documentElement.classList.remove('crewcheck-menu-open');
        document.body.classList.remove('crewcheck-menu-open');
      } catch {}
      window.removeEventListener('crewcheck:home-layout-saved', showSavedStart);
      release();
    };
  }, [drawer]);

  useEffect(() => { loadCrewCheckRuntimePatch(); }, []);

  async function handleFile(inputEvent: ChangeEvent<HTMLInputElement>) {
    const plannedImport = beginOwnedPlannedImport();
    if (!plannedImport.canCommit()) return;
    const file = inputEvent.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const parsed = await parsePDFResilient(file);
      if (!plannedImport.canCommit()) return;
      const roster = withImportedDocument(parsed.roster);
      // Retire the window at confirmation. Keep the input shield through the existing finally.
      setBusy('review');
      const decision = confirmRosterImport(roster, file.name);
      if (!decision.ok) {
        toast.message(decision.toastText || 'Importação cancelada.');
        return;
      }
      if (!plannedImport.canCommit()) return;
      const plannedSnapshot = preservePlannedRosterBeforeImport(bundle, roster, plannedImport.session);
      const importComparison = plannedSnapshot && sameRosterPeriod(plannedSnapshot.roster, roster)
        ? compareRosters(plannedSnapshot.roster, roster)
        : null;
      const opensComparison = Boolean(importComparison && !importComparison.summary.unchanged);
      const newCompliance = saveRoster(roster, file.name);
      storage.set('crewcheck_last_import_guardian_summary', decision.summaryText);
      storage.set('crewcheck_last_import_guardian_period', decision.periodLabel);
      storage.set('crewcheck_last_pdf_import_source', parsed.source);
      setBundle({ roster, compliance: newCompliance, source: file.name });
      // Só um arquivo importado por você define a publicada; a sincronização da conta não.
      if (!plannedSnapshot || !sameRosterPeriod(plannedSnapshot.roster, roster)) savePlannedRoster(roster, file.name, plannedImport.session);
      if (opensComparison) {
        publishCrewCheckNotice({
          id: `roster-import-change:${roster.year}:${roster.month}:${importComparison?.summary.changedDays || 0}`,
          dedupeKey: `roster-import-change:${roster.year}:${roster.month}:${importComparison?.summary.changedDays || 0}`,
          category: 'roster',
          tone: 'atencao',
          priority: 'alta',
          title: 'Escala atualizada',
          detail: `${importComparison?.summary.changedDays || 0} dia(s) com mudanças em relação à escala publicada.`,
          systemNotification: 'never',
          action: { label: 'Ver mudanças', view: 'compare' },
        });
      }
      if (!decision.hasFuture) {
        publishCrewCheckNotice({
          id: `roster-no-future:${roster.year}:${roster.month}`,
          dedupeKey: `roster-no-future:${roster.year}:${roster.month}`,
          category: 'roster',
          tone: 'erro',
          priority: 'alta',
          title: 'Escala sem programação futura',
          detail: 'A competência foi importada, mas não há programação futura após agora.',
          systemNotification: 'never',
          action: { label: 'Revisar escala', view: 'roster' },
        });
      }
      const conciergeImportSession = captureAuthSession(), conciergeImportRevision = JSON.stringify(roster);
      const conciergeImportCurrent = () => conciergeImportSession.isCurrent() && plannedImport.canCommit()
        && sessionStorage.getItem('crewcheck_roster') === conciergeImportRevision;
      syncRosterWithTelegramConcierge(roster, file.name).catch(() => {
        if (conciergeImportCurrent()) toast.message('Sincronização do Concierge não confirmada. A escala continua no app.');
      });
      syncPlatformRoster(roster, newCompliance, file.name).catch(() => toast.message('Escala salva neste dispositivo; a sincronização com o banco será tentada novamente.'));
      sessionStorage.setItem('crewcheck_force_view_once', opensComparison ? 'compare' : 'roster');
      setView(opensComparison ? 'compare' : 'roster');
      toast.success(`${decision.toastText || 'Escala real importada e detalhes liberados.'}${parsed.source === 'server-fallback' ? ' Leitura alternativa concluída.' : ''}`);
      if (opensComparison) toast.info(`${importComparison?.summary.changedDays || 0} dia(s) com mudanças em relação à escala publicada.`);
      if (!decision.hasFuture) toast.error('A escala importada não possui programação futura após agora.');
      setLocation('/result');
    } catch (error) {
      if (plannedImport.canCommit()) toast.error(sanitizePdfImportError(error));
    } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  }

  async function copyCurrentSummarySilently() {
    try { await copyToClipboard(bundle.roster, compliance); return true; } catch { return false; }
  }

  const actions: QuickActions = {
    upload: () => fileRef.current?.click(),
    pdf: async () => { try { const pdf = await exportReport(bundle.roster, compliance, gym); await pdf.download(); } catch (error) { if (!(error instanceof PdfExportSessionChanged)) toast.error('Não consegui gerar o PDF agora.'); } },
    pdfFridge: async () => { try { const pdf = await exportReport(bundle.roster, compliance, gym, { mode: 'fridge' }); await pdf.download(); } catch (error) { if (!(error instanceof PdfExportSessionChanged)) toast.error(error instanceof RosterFridgeValidationError ? error.message : 'Não consegui gerar o PDF geladeira agora.'); } },
    ics: () => { try { const ics = generateICalendar(bundle.roster, gym); downloadCalendarFile(ics, `crewcheck-${bundle.roster.year}-${String(bundle.roster.month).padStart(2,'0')}.ics`); } catch { toast.error('Não consegui gerar o ICS.'); } },
    whatsapp: () => { try { copyCurrentSummarySilently(); shareToWhatsApp(bundle.roster, compliance); toast.success('Resumo enviado para o WhatsApp.'); } catch { toast.error('Não consegui abrir WhatsApp.'); } },
    telegram: () => { openTelegramBinding(); },
    copy: () => { copyToClipboard(bundle.roster, compliance).then(ok => ok ? toast.success('Resumo copiado.') : toast.error('Não consegui copiar.')); },
    email: async () => { const to = window.prompt('Enviar relatório com PDF para qual e-mail?') || ''; if (!to.trim()) return; try { const pdf = await exportReport(bundle.roster, compliance, gym); const result = await sendRosterByEmail({ to: to.trim(), roster: bundle.roster, compliance, gym, attachment: { fileName: pdf.fileName, blob: pdf.blob, assertCurrent: pdf.assertCurrent } }); if (pdf.isCurrent()) toast.success(result.message || `Relatório e PDF enviados para ${to.trim()}.`); } catch (error) { if (!(error instanceof PdfExportSessionChanged)) toast.error(error instanceof Error ? error.message : 'Não consegui enviar o relatório pelo CrewCheck.'); } },
    sharePdf: async () => { try { const pdf = await exportReport(bundle.roster, compliance, gym); let result: 'shared' | 'downloaded' | 'cancelled'; try { result = await shareExportedPdfNative(pdf, `CrewCheck · ${bundle.roster.crewName} · ${String(bundle.roster.month).padStart(2, '0')}/${bundle.roster.year}`); } catch (error) { if ((error as any)?.name !== 'NotAllowedError') throw error; result = await pdf.download() ? 'downloaded' : 'cancelled'; } if (result === 'shared' && pdf.isCurrent()) toast.success('PDF compartilhado.'); } catch (error) { if (!(error instanceof PdfExportSessionChanged) && (error as any)?.name !== 'AbortError') toast.error('Não consegui compartilhar o PDF agora.'); } },
    google: async () => { try { await connectGoogleCalendar(); const result = await syncRosterToGoogleCalendar(bundle.roster, loadGoogleCalendarSettings(), { gymRecommendations: gym }); toast.success(`Google Calendar: ${(result as any).total || (result as any).created + (result as any).updated || 0} eventos sincronizados.`); } catch { try { googleCalendarIntegrationDiagnostics?.(); } catch {} toast.error('Google Calendar indisponível. Confira login/permissões e ENV do Render.'); } },
    save: () => { saveRoster(bundle.roster, bundle.source); Promise.allSettled([saveRosterAnalysis({ roster: bundle.roster, compliance, gym, sourceFileName: bundle.source } as any), syncPlatformRoster(bundle.roster, compliance, bundle.source)]).then(([saved]) => { if (announcePendingAccountRosters()) return; toast.success(saved.status === 'fulfilled' && saved.value.importStatus !== 'local_history' ? 'Escala salva na sua conta.' : 'Escala salva neste aparelho.'); }); },
    openActive: () => { openActiveRoster().then(active => { if (active?.roster) { const c = active.compliance || analyzeSafe(active.roster); setBundle({ roster: active.roster, compliance: c, source: 'Escala ativa do banco' }); saveRoster(active.roster, 'Escala ativa do banco'); setView('cockpit'); toast.success('Escala ativa carregada.'); } else { toast.message('Nenhuma escala ativa encontrada. Use Importar escala.'); setView('import'); } }).catch(()=>{ toast.error('Não encontrei escala ativa sincronizada.'); setView('import'); }); },
    logout: () => { logout().finally(() => { window.location.href = '/login'; }); },
    replayIntro: () => { storage.set('crewcheck_intro_seen_v1278', '0'); setShowIntro(true); },
  };

  return <main className="cz-app" data-version={DEFAULT_VERSION} data-view={view}>
    <HomeFinancialEstimateProvider accessKey={view} roster={bundle.roster} calculate={homeAllowancePayment}>
    <div className="cz-wallpaper"/>
    <input ref={fileRef} type="file" accept="application/pdf,.pdf" hidden onChange={handleFile}/>
    <div className="cz-global-header" data-global-internal-header="true">
      <Brand pulse back={view !== 'cockpit'} onMenu={view === 'cockpit' ? () => setDrawer(true) : undefined}/>
    </div>
    <div className="cz-global-header-spacer" aria-hidden="true"/>
    {(view === 'cockpit' || view === 'roster') && <RosterAccountPendingNotice roster={bundle.roster}/>}
    {busy && <div className="cz-busy">
      {busy === true && <RosterImportScene logo="/icons/crewcheck-icon-v2.png"/>}
      <strong role="status">{busy === true ? 'Lendo sua escala' : 'Conferindo sua escala'}</strong>
    </div>}
    {showIntro && <OpeningVideo onDone={() => setShowIntro(false)}/>}
    <MenuDrawer open={drawer} close={() => setDrawer(false)} view={view} setView={setView} actions={actions}/>
    {view === 'cockpit' && <Cockpit events={events} compliance={reviewableCompliance(compliance, bundle.roster)} setView={setView} onUpload={actions.upload} openMenu={() => setDrawer(true)}/>}
    <FreeDayPostponementAlerts evaluation={freeDayEvaluation} roster={bundle.roster} source={bundle.source} view={view} onOpen={() => setView('alerts')}/>
    {view === 'roster' && <Roster roster={bundle.roster} events={events} setView={setView}/>} 
    {view === 'compare' && <CompareRosterView bundle={bundle} onUpload={actions.upload}/>} 
    {view === 'bids' && <BidsView events={events}/>} 
    {view === 'alerts' && <ReviewedAlerts key={alertAccount() || 'unbound'} compliance={compliance} roster={bundle.roster} onImport={actions.upload} onChoose={() => setView('database')}/>}
    {view === 'regulation' && <ManualRegulationView compliance={compliance} scheduleDay={regulationDay} program={regulationEvent?.canonical} operationalArrival={operationalArrival}/>}
    {view === 'departure' && <Departure event={event}/>}
    {view === 'mycar' && <CarView event={event}/>}
    {view === 'iflight' && <IFlightPushView actions={actions}/>}
    {view === 'notifications' && <NotificationCenter onOpenConcierge={() => setView('concierge')} deviceSettings={<><NotificationReadiness/><NotificationPermissionSetting/><NotificationSoundSetting/></>}/>}
    {view === 'settings' && <SettingsView setView={setView} actions={actions}/>}
    {view === 'admin' && <AdminControlView/>}
    {view === 'updates' && <UpdateCenterView/>}
    {view === 'maintenance' && <MaintenancePreview/>}
    {view === 'import' && <ImportPanel onUpload={actions.upload} onConcierge={() => setView('concierge')}/>}
    {view === 'features' && <FeatureHub bundle={bundle} events={events} setBundle={setBundle} setView={setView} actions={actions}/>}
    {view === 'plans' && <PlatformCenter mode="plans" onBack={() => setView('cockpit')}/>} 
    {view === 'community' && <PlatformCenter mode="community" rosterKey={`${Number(bundle.roster.year || 0)}-${String(Number(bundle.roster.month || 0)).padStart(2, '0')}`} onBack={() => setView('cockpit')} onEmailPdf={actions.email}/>} 
    {view === 'concierge' && <TelegramConciergeView bundle={bundle} setBundle={setBundle} setView={setView}/>}
    {view === 'radar' && (gateNoticeTarget && !gateNoticeEvent ? <><Brand back/><p>O voo deste aviso não está mais disponível na escala.</p></> : <RadarView key={gateNoticeEvent ? 'notice:'+gateNoticeEvent.id : 'radar'} event={gateNoticeEvent || flightEvent} noticeEntry={Boolean(gateNoticeEvent)}/>)}
    {view === 'weather' && <WeatherView event={flightEvent}/>}
    {view === 'currency' && <CurrencyCalculator/>}
    {view === 'perdiem' && <PerDiemView bundle={bundle} freeDayEvaluation={freeDayEvaluation}/>}
    {view === 'salary' && <SalaryReliableView bundle={bundle} freeDayEvaluation={freeDayEvaluation}/>}
    {view === 'reports' && <ReportsView bundle={bundle}/>}
    {view === 'load' && <LoadView bundle={bundle}/>}
    {view === 'calendar' && <CalendarToolsView actions={actions} bundle={bundle} gym={gym}/>}
    {view === 'exports' && <ExportToolsView actions={actions}/>}
    {view === 'routine' && <RoutineView bundle={bundle}/>}
    {view === 'wakeup' && <StayAwareWakeupView event={event} events={events} roster={bundle.roster}/>}
    {view === 'hotels' && <HotelsView events={events}/>}
    {view === 'gyms' && <AccountBoundary><GymsView events={events}/></AccountBoundary>}
    {view === 'presentation' && <PresentationManagerView events={events}/>}
    {view === 'map' && <MonthlyMapView events={events} actions={actions}/>}
    {view === 'recap' && <YearRecapView roster={bundle.roster} setView={setView}/>}
    {view === 'database' && <DatabaseView setBundle={setBundle} setView={setView}/>}
    {view === 'crew' && <CrewToolsView bundle={bundle}/>}
    <BottomNav view={view} setView={setView} openMenu={() => setDrawer(true)} alertCount={actionableComplianceAlerts(reviewableCompliance(compliance, bundle.roster)).length} alertSignature={complianceAlertSignature(reviewableCompliance(compliance, bundle.roster))}/>
  </HomeFinancialEstimateProvider></main>;
}
