import assert from 'node:assert/strict';
import test from 'node:test';
import { createNativeDeliveryQueue, NATIVE_DELIVERY_QUEUE_ENABLED } from '../server/native-push/outbox.mjs';
import { createNativePushSender, NATIVE_SENDER_ENABLED } from '../server/native-push/sender.mjs';
import { nativeRegistryHost, NATIVE_REGISTRY_ENABLED } from '../server/native-push/registry.mjs';
import { createNativeRegistryExistingIdentityHandler } from '../server/native-push/protocol-adapter.mjs';

// An integration contract, not authorization to enable the individual test fixtures.
test('composed OFF: registry, producer admission, queue authority and sender do no I/O', async () => {
  let forbiddenCalls = 0;
  const fail = () => { forbiddenCalls++; throw new Error('Unexpected I/O in OFF composition'); };
  const poison = new Proxy({}, { get: fail });
  assert.equal(NATIVE_REGISTRY_ENABLED, false);
  assert.equal(NATIVE_DELIVERY_QUEUE_ENABLED, false);
  assert.equal(NATIVE_SENDER_ENABLED, false);

  const handler = createNativeRegistryExistingIdentityHandler({ identify: fail,
    admitIngress: fail, admitRequest: fail, protectionProvider: fail, allowedOrigin: fail, clock: fail });
  let response;
  const res = { writeHead(status, headers) { response = {status, headers}; },
    end(body) { response.body = JSON.parse(body); } };
  for (const method of ['GET', 'POST']) {
    const req = { method, get headers() { return fail(); }, [Symbol.asyncIterator]: fail };
    const url = new URL('http://localhost/api/platform/notifications/android-installation');
    assert.equal(await handler(req, res, url), true);
    assert.equal(response.status, 503);
    assert.deepEqual(response.body, {ok:false,code:'NATIVE_REGISTRY_OFF',state:'disabled',registryConfirmed:false,received:null});
  }
  assert.deepEqual(await nativeRegistryHost(poison), {enabled:false,configured:false,registryConfirmed:false,received:null});
  const queue = createNativeDeliveryQueue({db:poison,protection:poison,clock:fail,lockGateSource:fail});
  assert.deepEqual(await queue.enqueue(poison,poison), {state:'disabled',received:null});
  const authority = queue.authorityFor(poison);
  assert.equal(await authority(poison,fail), undefined);
  const sender = createNativePushSender({withAuthorizedDelivery:authority,getAccessToken:fail,request:fail,clock:fail});
  assert.deepEqual(await sender(poison), {enabled:false,state:'disabled',providerAccepted:false,received:null});
  assert.equal(forbiddenCalls, 0);
});
