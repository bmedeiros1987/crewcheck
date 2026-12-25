import { createRoot } from 'react-dom/client';
import { AlertCenter } from '../../client/src/components/alerts/AlertCenter';
import { analyzeCompliance } from '../../client/src/lib/complianceEngine';
import { informationalComplianceDiagnostics, isActionableComplianceAlert } from '../../client/src/lib/complianceAlertSemantics';

// Synthetic roster only, seen on 05/10/2032 at 10:00 BRT. ?case=limit | over | none | extra
Date.now = () => Date.parse('2032-10-05T13:00:00Z');
localStorage.setItem('crewcheck_auth_token', 'synthetic-local-only');
localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'night-monitor' }));
const flight = (day: number, report: string, departure: string, arrival: string, release: string) => {
  const dd = String(day).padStart(2, '0');
  return { date: `${dd}/10/2032`, dayNumber: day, month: 10, year: 2032, type: 'VOO', pairingCode: 'SYN', base: 'GRU', dutyReport: report, dutyDebrief: release,
    dutyReportSource: 'published', dutyDebriefSource: 'published', isNextDay: false, hotel: null,
    legs: [{ flightNumber: `LA99${dd}`, origin: 'GRU', destination: 'REC', departureTime: departure, arrivalTime: arrival, presentationTime: report, workType: 'OP' }] };
};
const night = (day: number) => flight(day, '01:00', '02:00', '04:30', '05:00'), day = (value: number) => flight(value, '12:00', '13:00', '16:00', '16:30');
const extraReturn = night(3); Object.assign(extraReturn.legs[0], { origin: 'REC', destination: 'GRU', workType: 'PS' });
const four = [night(1), night(2), day(3), night(4), night(5), day(6)];
const cases: Record<string, any[]> = { limit: four, over: [...four, night(7)], none: [day(3)], extra: [night(1), night(2), extraReturn] };
const roster: any = { crewName: 'SYNTHETIC', crewId: 'qa', base: 'GRU', rank: 'CC', month: 10, year: 2032, rawText: '', days: cases[new URLSearchParams(location.search).get('case') || 'limit'] };
localStorage.setItem('crewcheck_roster_choice_v1_night-monitor', JSON.stringify({ owner: 'night-monitor', roster }));
const { alerts } = analyzeCompliance(roster);
createRoot(document.getElementById('root')!).render(<main className="cz-app" data-version="synthetic" data-view="alerts">
  <AlertCenter alerts={alerts.filter(isActionableComplianceAlert)} pendingAnalysis={informationalComplianceDiagnostics(alerts)} roster={roster} onImport={() => undefined} onChoose={() => undefined}/>
</main>);
