import { useEffect } from 'react';
import { getStoredUser } from './authClient';
import { alertDigest } from './alertReviewStore';
import { publishCrewCheckNotice, reconcileCrewCheckPulse } from '@/components/pulse/pulseRuntime';
import { readDutyChoices } from './dutyChoices';
import { DUTY_DELAY_EVENT, journeyDelay, readDutyDelays, saveDutyDelay, type FlightStatusSnapshot } from './dutyDelay';
import { LOW_MARGIN_MINUTES, delayReason, rosterDutySummary, type RosterDutySummary } from './rosterDutySummary';
import type { LegalProfileSummary } from './actRules';

const BEFORE_MS = 12 * 36e5;

/** A dismissed notice returns only when the margin falls into a worse band. */
export function marginBand(minutes: number | null): string {
  return minutes === null || minutes >= LOW_MARGIN_MINUTES ? '' : minutes < 0 ? 'over' : minutes < 15 ? '15' : minutes < 30 ? '30' : '60';
}
export function marginNotice(duty: RosterDutySummary) {
  const band = marginBand(duty.marginMinutes);
  if (!band) return null;
  const margin = duty.marginMinutes!, over = margin < 0, sure = Boolean(duty.nightLimit) || duty.confirmed && !duty.presentationUnverified, limit = duty.nightLimit ? 'limite de madrugadas' : 'limite', provisional = sure ? '' : ' (provisória)';
  return {
    band,
    title: over ? `Jornada prevista passa ${-margin} min do ${limit}${sure ? '' : ' (provisório)'}` : `Margem de ${margin} min até o ${limit}${provisional}`,
    detail: [duty.engineStopLimit && `Corte dos motores até ${duty.engineStopLimit.slice(11)}, horário de Brasília.`, delayReason(duty), duty.presentationUnverified && !duty.nightLimit && `Confira a apresentação ${duty.presentation.slice(11)}, lida na importação.`, 'Referência calculada, não autorização.'].filter(Boolean).join(' '),
  };
}

/** Keeps the deduced delay current and warns about a low margin while the app runs. */
export function useDutyMarginPulse(events: readonly any[], profile: LegalProfileSummary | null | undefined, readStatus: (event: any) => FlightStatusSnapshot | null) {
  useEffect(() => {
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
        const notice = marginNotice(duty);
        if (!notice) continue;
        const review = { occurrence: alertDigest(['duty-margin', duty.choiceKey]), version: alertDigest([notice.band]) }, id = `duty-margin:${review.occurrence}:${review.version}`;
        active.push(review);
        publishCrewCheckNotice({
          id, dedupeKey: id, review, scope: 'duty-margin', category: 'compliance', tone: notice.band === 'over' ? 'erro' : 'atencao', priority: notice.band === 'over' ? 'critica' : 'alta',
          compactTitle: 'Margem de jornada', title: notice.title, detail: notice.detail, pulseCooldownMs: 60 * 60_000,
          systemNotification: 'background', notificationTag: `crewcheck:${id}`, notificationCooldownMs: 60 * 60_000,
          action: { label: 'Ver jornada', view: 'cockpit' },
        });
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
