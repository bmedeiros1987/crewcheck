import assert from 'node:assert/strict';
import {regulationDelayRest as calc} from '../shared/regulationDelayRest.mjs';
const t=(d,h)=>`2026-12-${d}T${h}:00-03:00`;
const base={scopeReviewed:true,reportAt:t('06','13:40'),plannedDutyEndAt:t('07','00:25'),projectedDutyEndAt:t('07','01:25'),nextReportAt:t('07','15:35'),transportMode:'at_release'};
const c=(change={})=>calc({...base,...change});
assert.equal(c().state,'projected_interval');
assert.equal(c().madrugada,true);
assert.equal(c().lowerBoundMinutes,780);
assert.equal(c().earliestNextReport,'2026-12-07T17:25:00.000Z');
assert.equal(c({projectedDutyEndAt:t('07','00:00')}).madrugada,false);
assert.equal(c({projectedDutyEndAt:t('07','00:01')}).madrugada,true);
assert.equal(c({projectedDutyEndAt:t('07','01:40')}).lowerBoundMinutes,780);
assert.equal(c({projectedDutyEndAt:t('07','01:41')}).state,'projected_shortfall');
assert.equal(c({projectedDutyEndAt:t('07','01:41')}).lowerBoundMinutes,960);
assert.equal(c({projectedDutyEndAt:t('07','01:41'),nextReportAt:t('07','19:00')}).state,'pending');
assert.equal(c({transportMode:'at_time',transportReadyAt:t('07','02:35')}).state,'projected_interval');
assert.equal(c({transportMode:'at_time',transportReadyAt:t('07','02:36')}).shortfallMinutes,1);
assert.equal(c({transportMode:'at_time',transportReadyAt:t('07','01:00')}).state,'pending');
assert.equal(c({transportMode:'unknown'}).state,'pending');
assert.equal(c({transportMode:'unknown',nextReportAt:t('07','14:00')}).shortfallMinutes,25);
assert.equal(c({plannedDutyEndAt:t('06','23:40')}).lowerBoundMinutes,720);
assert.equal(c({plannedDutyEndAt:t('06','23:41')}).lowerBoundMinutes,780);
assert.equal(c({scopeReviewed:false}).state,'needs_review');
assert.equal(c({reportAt:'2026-12-06T13:40'}).state,'needs_review');
assert.equal(c({projectedDutyEndAt:'2026-12-07T04:25:00Z'}).earliestNextReport,c().earliestNextReport);
// Synthetic case crossing midnight; explicit UTC and local offsets must agree.
const overnight={projectedDutyEndAt:'2026-12-07T04:13:00Z',transportMode:'at_time',transportReadyAt:t('07','01:20')};
assert.equal(c(overnight).availableRestMinutes,855);
assert.equal(c(overnight).marginMinutes,75);
assert.equal(c(overnight).earliestNextReport,'2026-12-07T17:20:00.000Z');
assert.equal(c({...overnight,transportMode:'unknown'}).availableRestMinutes,null);
assert.equal(c({...overnight,nextReportAt:null}).marginMinutes,null);
assert.equal(c({projectedDutyEndAt:t('07','01:41'),nextReportAt:t('07','19:00')}).marginMinutes,null);
assert.equal(c(overnight).notice,null);
assert.equal(c({...overnight,transportMode:'unknown'}).notice,'confirm_rest_transport');
assert.equal(c({...overnight,transportReadyAt:t('07','02:36')}).notice,'rest_below_reference');
assert.equal(c({...overnight,transportMode:'unknown',nextReportAt:t('07','14:00')}).notice,'rest_below_reference');
assert.equal(c({...overnight,scopeReviewed:false}).notice,undefined);
// Longer projected duty: 16h is only an initial floor, not an ACT decision.
const longDuty={projectedDutyEndAt:t('07','01:41'),nextReportAt:t('07','18:30')};
assert.equal(c(longDuty).availableRestMinutes,1009);
assert.equal(c(longDuty).lowerBoundMinutes,960);
assert.equal(c(longDuty).notice,'review_rest_rule');
assert.equal(c(longDuty).state,'pending');
assert.equal(c(longDuty).marginMinutes,null);
assert.equal(c({...longDuty,nextReportAt:t('07','17:41')}).notice,'review_rest_rule');
assert.equal(c({...longDuty,nextReportAt:t('07','17:40')}).notice,'rest_below_reference');
assert.equal(c({...longDuty,nextReportAt:t('07','18:41')}).notice,'review_rest_rule');
assert.equal(c({...longDuty,transportMode:'unknown'}).notice,'confirm_rest_transport');
assert.equal(c({...longDuty,nextReportAt:null}).notice,null);
console.log('41 checks: midnight, rest, ACT planning threshold, transport and notice');

// Source boundary: a delay does not activate the LATAM planned-time clause,
// and a hotel pick-up timestamp must not stand in for either official report
// or transport availability after release.
const delayedAcrossThreshold={plannedDutyEndAt:t('06','23:39'),projectedDutyEndAt:t('07','00:13'),nextReportAt:t('07','12:13')};
assert.equal(c(delayedAcrossThreshold).lowerBoundMinutes,720);
assert.equal(c(delayedAcrossThreshold).state,'projected_interval');
assert.equal(c({...delayedAcrossThreshold,nextReportAt:t('07','12:12')}).shortfallMinutes,1);
const latePickup=t('07','14:05');
assert.equal(c({...overnight,pickupAt:latePickup}).availableRestMinutes,c(overnight).availableRestMinutes);
assert.equal(c({...overnight,nextReportAt:null,pickupAt:latePickup}).state,'pending');
assert.equal(c({...overnight,nextReportAt:null,pickupAt:latePickup}).availableRestMinutes,null);
assert.equal(c({...overnight,transportMode:'unknown',pickupAt:latePickup}).notice,'confirm_rest_transport');
assert.equal(c({...overnight,transportMode:'unknown',pickupAt:latePickup}).availableRestMinutes,null);
assert.equal(c({...overnight,scopeReviewed:undefined,aircraftType:'B789'}).state,'needs_review');
console.log('9 extra checks: delay vs planned threshold, hotel pickup and crew scope');
