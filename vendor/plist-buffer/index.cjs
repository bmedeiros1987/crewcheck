'use strict';
// plist 5 (GHSA-rwwr-mcmf-whxp fixed) returns <data> as Uint8Array; plist 3 returned Buffer.
// native-run reads PairRecordData with Buffer methods, so restore Buffer without copying bytes.
const upstream = require('plist-upstream');

// Visit each shared object once: binary plists can reference one object exponentially many times.
function restoreBuffers(value, seen) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (value === null || typeof value !== 'object' || value instanceof Date || seen.has(value)) return value;
  seen.add(value);
  for (const key of Object.keys(value)) {
    const restored = restoreBuffers(value[key], seen);
    if (restored !== value[key]) value[key] = restored;
  }
  return value;
}

module.exports = { ...upstream, parse: (...args) => restoreBuffers(upstream.parse(...args), new WeakSet()) };
