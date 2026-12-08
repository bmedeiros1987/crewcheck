import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from './check-gate-delivery-evidence.mjs';

const flight = {number:'QA8080',date:'2030-12-08',from:'BBB',to:'AAA'};
const observed = {
  channel:'apk',appState:'closed-normally',deviceKind:'emulator',build:'qa.42',
  expectedFlight:flight,openedFlight:{...flight},visibleNoticeCount:1,
  syntheticRoster:true,isolatedTransport:true,remoteGateChange:true,observedOnTarget:true,
  observationComplete:true,notificationTap:true,openedView:'flight-detail',
  reopenedBeforeNotice:false,
  expectedNoticeId:'qa-event-42', observedNoticeId:'qa-event-42', tappedNoticeId:'qa-event-42',
  timeline:{ envelopeExpiresMs:301, stateRecordedMs:100, changeMs:200, noticeVisibleMs:300, tapMs:400, detailVisibleMs:500, endMs:600 },
};

test('channels and states are reported separately', () => {
  for (const patch of [{}, {channel:'pwa',deviceKind:'browser'},
    {channel:'watch',deviceKind:'physical-device',appState:'phone-off',phoneRemainedOff:true}]) {
    assert.deepEqual(classify({...observed,...patch}),{
      status:'observed',reason:'channel-scenario-only-not-release',
    });
  }
  assert.equal(classify({...observed,channel:'pwa',deviceKind:'browser',appState:'force-stopped'}).status,'invalid');
  assert.equal(classify({...observed,expectedFlight:{...flight,date:'2030-02-31'}}).status,'invalid');
});

test('a simulated or unobserved transport cannot count', () => {
  for(const key of ['syntheticRoster','isolatedTransport','remoteGateChange','observedOnTarget','observationComplete'])
    assert.equal(classify({...observed,[key]:false}).status,'inconclusive',key);
});

test('no notice, duplicates and the wrong screen or flight fail', () => {
  const cases = [{visibleNoticeCount:0},{visibleNoticeCount:2},{notificationTap:false},{openedView:'home'},
    {openedFlight:{...flight,number:'QA8081'}},{openedFlight:{...flight,date:'2030-12-09'}},{openedFlight:{...flight,to:'CCC'}}];
  for(const patch of cases) assert.equal(classify({...observed,...patch}).status,'failed');
});

test('Android force-stop does not count as normal closure', () => {
  const forced = {...observed,appState:'force-stopped',visibleNoticeCount:0};
  assert.deepEqual(classify(forced),{status:'observed',reason:'force-stop-separate-not-closed-app-pass'});
  assert.equal(classify({...forced,visibleNoticeCount:1}).status,'failed');
});

test('only the same remote notice observed before the tap and the flight detail can count', () => {
  const timeline = observed.timeline;
  for (const patch of [
    {reopenedBeforeNotice:true}, {observedNoticeId:'qa-stale-event'}, {tappedNoticeId:'qa-different-event'},
    {timeline:{...timeline,noticeVisibleMs:199}},
    {timeline:{...timeline,noticeVisibleMs:410}},
    {timeline:{...timeline,detailVisibleMs:399}},
    {timeline:{...timeline,stateRecordedMs:210}},
    {timeline:{...timeline,endMs:490}},
  ]) assert.equal(classify({...observed,...patch}).status,'failed',JSON.stringify(patch));
  assert.equal(classify({...observed,timeline:undefined}).status,'inconclusive');
  assert.equal(classify({...observed,reopenedBeforeNotice:undefined}).status,'inconclusive');
  assert.equal(classify({...observed,channel:'watch',deviceKind:'physical-device',appState:'phone-off',phoneRemainedOff:false}).status,'failed');
  assert.equal(classify({...observed,timeline:{...timeline,tapMs:'400'}}).status,'invalid');
  assert.equal(classify({...observed,observedNoticeId:undefined}).status,'inconclusive');
});

test('delivery must be visible strictly before the envelope expiry', () => {
  for (const channel of [observed, {...observed,channel:'pwa',deviceKind:'browser'},
    {...observed,channel:'watch',deviceKind:'physical-device',appState:'phone-off',phoneRemainedOff:true}]) {
    const r = expiry => classify({...channel,timeline:{...channel.timeline,envelopeExpiresMs:expiry}});
    assert.equal(r(301).status,'observed');
    assert.deepEqual(r(300),{status:'failed',reason:'notice-visible-at-or-after-expiry'});
    assert.equal(r(299).status,'failed');
    assert.equal(r(undefined).status,'inconclusive');
    assert.equal(r('301').status,'invalid');
    assert.equal(r(200).status,'invalid');
  }
  const late = {...observed,timeline:{...observed.timeline,noticeVisibleMs:3600200,tapMs:3600300,
    detailVisibleMs:3600400,endMs:3600500,envelopeExpiresMs:1800200}};
  assert.equal(classify(late).status,'failed');
});
