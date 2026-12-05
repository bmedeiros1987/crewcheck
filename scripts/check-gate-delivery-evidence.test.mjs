import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from './check-gate-delivery-evidence.mjs';

const flight = {number:'QA8080',date:'2030-12-08',from:'BBB',to:'AAA'};
const observed = {
  channel:'apk',appState:'closed-normally',deviceKind:'emulator',build:'qa.42',
  expectedFlight:flight,openedFlight:{...flight},visibleNoticeCount:1,
  syntheticRoster:true,isolatedTransport:true,remoteGateChange:true,observedOnTarget:true,
  observationComplete:true,notificationTap:true,openedView:'flight-detail',
};

test('channels and states are reported separately', () => {
  for (const patch of [{}, {channel:'pwa',deviceKind:'browser'},
    {channel:'watch',deviceKind:'physical-device',appState:'phone-off'}]) {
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
