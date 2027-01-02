import { useEffect } from 'react';
import { getStoredUser } from './authClient';
import { alertDigest } from './alertReviewStore';
import { publishCrewCheckNotice, reconcileCrewCheckPulse } from '@/components/pulse/pulseRuntime';
import { readDutyChoices } from './dutyChoices';
import { DUTY_DELAY_EVENT, delayExpired, journeyDelay, readDutyDelays, saveDutyDelay, type FlightStatusSnapshot } from './dutyDelay';
import { LOW_MARGIN_MINUTES, delayReason, rosterDutySummary, unverifiedDelayReason, type RosterDutySummary } from './rosterDutySummary';
import type { LegalProfileSummary } from './actRules';

const BEFORE_MS = 12 * 36e5;

/** A dismissed notice returns only when the margin falls into a worse band. */
export function marginBand(minutes: number | null): string {
  return minutes === null || minutes >= LOW_MARGIN_MINUTES ? '' : minutes < 0 ? 'over' : minutes < 15 ? '15' : minutes < 30 ? '30' : '60';
}
export function marginNotice(duty: RosterDutySummary, now = Date.now()) {
  const band = marginBand(duty.marginMinutes);
  if (!band) return null;
  const margin = duty.marginMinutes!, over = margin < 0, sure = !delayExpired(duty.delayEvidence, now) && !duty.unverifiedDelay && (Boolean(duty.nightLimit) || duty.confirmed && !duty.presentationUnverified), limit = duty.nightLimit ? 'limite de madrugadas' : 'limite', provisional = sure ? '' : ' (provisória)';
  return {
    band,
    title: over ? `Jornada prevista passa ${-margin} min do ${limit}${sure ? '' : ' (provisório)'}` : `Margem de ${margin} min até o ${limit}${provisional}`,
    detail: [duty.engineStopLimit && `Corte dos motores até ${duty.engineStopLimit.slice(11)}, horário de Brasília.`, delayReason(duty, now), unverifiedDelayReason(duty), duty.presentationUnverified && !duty.nightLimit && `Confira a apresentação ${duty.presentation.slice(11)}, lida na importação.`, 'Referência calculada, não autorização.'].filter(Boolean).join(' '),
  };
}

/** Notices already raised, per account: 1 shown in the app, 2 also sent to the device. */
type NoticeLedger = Record<string, 1 | 2>;
const ledgerKey = (accountId: string) => `crewcheck_duty_margin_notices_v1:${accountId}`;
export function readMarginLedger(storage: Pick<Storage, 'getItem'>, accountId: string): NoticeLedger {
  try { return Object.fromEntries(Object.entries(JSON.parse(storage.getItem(ledgerKey(accountId)) || '{}') || {}).filter(([, state]) => state === 1 || state === 2)) as NoticeLedger; } catch { return {}; }
}
export function saveMarginLedger(storage: Pick<Storage, 'getItem' | 'setItem'>, accountId: string, id: string, state: 1 | 2): void {
  const { [id]: known, ...others } = readMarginLedger(storage, accountId);
  if (known && known >= state) return;
  try { storage.setItem(ledgerKey(accountId), JSON.stringify(Object.fromEntries([...Object.entries(others), [id, state]].slice(-80)))); } catch { /* without storage the notice cooldown still applies */ }
}
export function marginNoticeIdentity(choiceKey: string, band: string) {
  const review = { occurrence: alertDigest(['duty-margin', choiceKey]), version: alertDigest([band]) };
  return { review, id: `duty-margin:${review.occurrence}:${review.version}` };
}
/** The notice to keep on screen. An expired reading only keeps one raised while it was
 * current; a new one rests on the published times and on what the crew member stated. */
export function currentMarginNotice(duty: RosterDutySummary, planned: () => RosterDutySummary | null, ledger: NoticeLedger, now = Date.now()) {
  const known = marginNotice(duty, now);
  if (!known) return null;
  const identity = marginNoticeIdentity(duty.choiceKey, known.band);
  if (!delayExpired(duty.delayEvidence, now) || ledger[identity.id]) return { ...known, ...identity };
  const base = planned(), notice = base && marginNotice(base, now);
  return notice ? { ...notice, ...marginNoticeIdentity(duty.choiceKey, notice.band), detail: `${notice.detail} ${delayReason(duty, now)}` } : null;
}

/** Keeps the deduced delay current and warns about a low margin while the app runs. */
export function useDutyMarginPulse(events: readonly any[], profile: LegalProfileSummary | null | undefined, readStatus: (event: any) => FlightStatusSnapshot | null) {
  useEffect(() => {
    const expiredShown = new Set<string>();
    const check = () => {
      const account = getStoredUser()?.id, now = Date.now();
      if (!account) return;
      const active: Array<{ occurrence: string; version: string }> = [], seen = new Set<string>();
      let changed = false;
      for (const event of events) {
        if (event?.placeholder || event?.kind !== 'flight' || seen.has(event.canonical?.journeyId)) continue;
        const start = Date.parse(event.canonical?.startDateTime);
        if (!Number.isFinite(start) || Math.abs(start - now) > 36 * 36e5) continue;
        const delays = readDutyDelays(window.localStorage, account), choices = readDutyChoices(window.localStorage, account);
        let duty = rosterDutySummary(events, event, profile, choices, delays);
        if (!duty) continue;
        seen.add(duty.journeyId);
        const begins = Date.parse(`${duty.presentation || duty.legs[0].departure}:00-03:00`), ends = Date.parse(`${duty.dutyEnd}:00-03:00`);
        if (now < begins - BEFORE_MS || !Number.isFinite(ends) || now > ends + 36e5) continue;
        const legs = duty.legs.map(leg => ({ startDateTime: leg.startDateTime, origin: leg.origin })), previous = delays[duty.choiceKey];
        const delay = journeyDelay(legs, index => { const leg = events.find(item => item.canonical?.id === duty!.legs[index].id); return leg ? readStatus(leg) : null; }, now, previous);
        if (delay && JSON.stringify(delay) !== JSON.stringify(previous)) {
          saveDutyDelay(window.localStorage, account, duty.choiceKey, delay); changed = true;
          duty = rosterDutySummary(events, event, profile, choices, { ...delays, [duty.choiceKey]: delay })!;
        }
        // Expiry is only the passing of time: tell the open screens once, so they stop showing it as current.
        const evidence = duty.delayEvidence, reading = evidence && `${duty.choiceKey}:${evidence.at}`;
        if (reading && delayExpired(evidence, now) && !expiredShown.has(reading)) { expiredShown.add(reading); changed = true; }
        const ledger = readMarginLedger(window.localStorage, account), notice = currentMarginNotice(duty, () => rosterDutySummary(events, event, profile, choices), ledger, now);
        if (!notice) continue;
        const { id, review } = notice;
        active.push(review);
        const sent = publishCrewCheckNotice({
          id, dedupeKey: id, review, scope: 'duty-margin', category: 'compliance', tone: notice.band === 'over' ? 'erro' : 'atencao', priority: notice.band === 'over' ? 'critica' : 'alta',
          compactTitle: 'Margem de jornada', title: notice.title, detail: notice.detail, pulseCooldownMs: 24 * 60 * 60_000,
          // One device notice per journey and band, also after reopening. Shown in the app and then expired: not sent.
          systemNotification: ledger[id] === 2 || delayExpired(duty.delayEvidence, now) && ledger[id] === 1 ? 'never' : 'background', notificationTag: `crewcheck:${id}`, notificationCooldownMs: 24 * 60 * 60_000,
          action: { label: 'Ver jornada', view: 'cockpit' },
        }, () => saveMarginLedger(window.localStorage, account, id, 1));
        if (sent.pulse || sent.notification) saveMarginLedger(window.localStorage, account, id, sent.notification ? 2 : 1);
      }
      reconcileCrewCheckPulse('duty-margin', active);
      if (changed) window.dispatchEvent(new Event(DUTY_DELAY_EVENT));
    };
    check();
    const timer = window.setInterval(check, 60_000);
    const names = ['crewcheck:radar-updated', 'crewcheck:duty-choice', 'crewcheck:auth-changed'];
    for (const name of names) window.addEventListener(name, check);
    return () => { window.clearInterval(timer); for (const name of names) window.removeEventListener(name, check); };
  }, [events, profile]);
}
