import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { freezeFixtureClock } from './p0-580-transposed-vc-boundary/fixed-clock.mjs';

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-580-active-body-fingerprint-'));
class MemoryStorage {
  #values = new Map();
  getItem(key) { return this.#values.has(key) ? this.#values.get(key) : null; }
  setItem(key, value) { this.#values.set(key, String(value)); }
  removeItem(key) { this.#values.delete(key); }
}
const flightDay = (flightNumber) => ({
  date: '31/08/2026', type: 'FLIGHT', pairingCode: flightNumber, dutyReport: '07:00',
  legs: [{ flightNumber, origin: 'BSB', destination: 'CCC', departureTime: '08:00' }],
});
const roster = (flightNumber) => ({
  crewId: 'CREW-A', crewName: 'Tripulante Alpha', base: 'BSB', rank: 'CCM', airline: 'LATAM',
  year: 2026, month: 8, rawText: '', days: [flightDay(flightNumber)],
});

try {
  await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@shared': path.resolve('shared') } },
    build: {
      lib: { entry: path.resolve('client/src/lib/databaseClient.ts'), formats: ['es'], fileName: () => 'database-client.mjs' },
      outDir, emptyOutDir: true, minify: false,
    },
  });

  const restoreClock = freezeFixtureClock();
  try {
    globalThis.localStorage = new MemoryStorage();
    globalThis.sessionStorage = new MemoryStorage();
    globalThis.window = Object.assign(new EventTarget(), { location: { origin: 'https://crewcheck.test' } });
    localStorage.setItem('crewcheck_auth_token', 'test-token');
    localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'crew-580', email: 'crew@example.test' }));

    const trusted = roster('LA1000');
    localStorage.setItem('crewcheck_local_history_v11_crew-580', JSON.stringify([{
      id: 'local-august-trusted', checksum: 'trusted', createdAt: '2026-08-31T12:00:00.000Z',
      sourceFileName: 'august-trusted.pdf', roster: trusted, compliance: { score: 100, alerts: [] }, gym: [],
    }]));

    const { openActiveRoster, openSavedRoster, listSavedRosters, saveRosterAnalysis } = await import(`${pathToFileURL(path.join(outDir, 'database-client.mjs')).href}?v=${Date.now()}`);

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === '/api/rosters/active') {
        return new Response(JSON.stringify({
          ok: true,
          roster: { id: 'remote-august', checksum: 'trusted', year: 2026, month: 8, crewId: 'CREW-A', crewName: 'Tripulante Alpha', isActive: true },
          data: { roster: roster('LA9999'), compliance: { score: 100, alerts: [] }, gym: [] },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404, headers: { 'content-type': 'application/json' } });
    };

    await assert.rejects(() => openActiveRoster(), (error) => {
      assert.equal(error?.code, 'ACTIVE_ROSTER_BODY_MISMATCH');
      return true;
    });

    localStorage.setItem('crewcheck_local_history_v11_crew-580', JSON.stringify([]));
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === '/api/rosters/active') {
        return new Response(JSON.stringify({
          ok: true,
          roster: { id: 'remote-legacy', checksum: 'legacy-checksum', year: 2026, month: 8, crewId: 'CREW-A', crewName: 'Tripulante Alpha', isActive: true },
          data: { roster: roster('LA9999'), compliance: { score: 100, alerts: [] }, gym: [] },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404, headers: { 'content-type': 'application/json' } });
    };
    await assert.rejects(() => openActiveRoster(), (error) => {
      assert.equal(error?.code, 'ACTIVE_ROSTER_BODY_MISMATCH');
      return true;
    }, 'checksum legado sem snapshot confiável deve falhar fechado');

    localStorage.setItem('crewcheck_local_history_v11_crew-580', JSON.stringify([{
      id: 'local-august-trusted', checksum: 'trusted', createdAt: '2026-08-31T12:00:00.000Z',
      sourceFileName: 'august-trusted.pdf', roster: trusted, compliance: { score: 100, alerts: [] }, gym: [],
    }]));

    const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    try {
      Object.defineProperty(globalThis, 'crypto', { configurable: true, writable: true, value: undefined });
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url === '/api/rosters/active') {
          return new Response(JSON.stringify({
            ok: true,
            roster: { id: 'remote-august-sha', checksum: '0'.repeat(64), year: 2026, month: 8, crewId: 'CREW-A', crewName: 'Tripulante Alpha', isActive: true },
            data: { roster: roster('LA9999'), compliance: { score: 100, alerts: [] }, gym: [] },
          }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ ok: false }), { status: 404, headers: { 'content-type': 'application/json' } });
      };

      await assert.rejects(() => openActiveRoster(), (error) => {
        assert.equal(error?.code, 'ACTIVE_ROSTER_BODY_MISMATCH');
        return true;
      });
    } finally {
      if (cryptoDescriptor) Object.defineProperty(globalThis, 'crypto', cryptoDescriptor);
      else delete globalThis.crypto;
    }

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === '/api/rosters/active') {
        return new Response(JSON.stringify({
          ok: true,
          roster: { id: 'remote-august', checksum: 'trusted', year: 2026, month: 8, crewId: 'CREW-A', crewName: 'Tripulante Alpha', isActive: true },
          data: { roster: trusted, compliance: { score: 100, alerts: [] }, gym: [] },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404, headers: { 'content-type': 'application/json' } });
    };
    const accepted = await openActiveRoster();
    assert.ok(accepted.roster.days.some((day) => day.pairingCode === 'LA1000'));
    assert.ok(!accepted.roster.days.some((day) => day.pairingCode === 'LA9999'));

    // Device snapshots are indexed separately from historical imports. A listed
    // snapshot must open under the same account even when the API is unreachable.
    localStorage.removeItem('crewcheck_local_history_v11_crew-580');
    localStorage.setItem('crewcheck_active_roster_snapshot_crew-580', JSON.stringify({
      roster: trusted, checksum: 'trusted', createdAt: '2026-08-30T12:00:00.000Z',
    }));
    const offlineRequests = [];
    globalThis.fetch = async (url) => {
      offlineRequests.push(String(url));
      throw new Error('offline');
    };
    const [snapshot] = await listSavedRosters();
    assert.ok(snapshot.isActive);
    offlineRequests.length = 0;
    const opened = await openSavedRoster(snapshot.id, snapshot);
    assert.deepEqual(opened.roster, trusted);
    assert.deepEqual(offlineRequests, [], 'local snapshot ids must stay on this device');
    const fallback = await openActiveRoster();
    assert.deepEqual(fallback.roster, trusted);
    assert.deepEqual(offlineRequests, ['/api/rosters/active']);
    await assert.rejects(() => openActiveRoster({ requireRemote: true }));
    await assert.rejects(() => openSavedRoster(snapshot.id, { ...snapshot, crewId: 'CREW-B' }), { code: 'ROSTER_IDENTITY_MISMATCH' });
    await assert.rejects(() => openSavedRoster(snapshot.id, { ...snapshot, month: 7 }), { code: 'ROSTER_PERIOD_MISMATCH' });
    localStorage.setItem('crewcheck_local_history_v11_crew-580', JSON.stringify([{
      id: 'local-legacy', roster: roster('LA9000'), checksum: 'undated',
    }]));
    assert.deepEqual((await openActiveRoster()).roster, trusted, 'reading undated history must not override a dated snapshot');

    const correction = roster('LA2020');
    await saveRosterAnalysis({ roster: correction, compliance: { score: 100, alerts: [] }, gym: [] });
    const [latest] = await listSavedRosters();
    assert.deepEqual((await openSavedRoster(latest.id, latest)).roster, correction, 'a newer import must supersede the legacy snapshot in history');
    assert.deepEqual((await openActiveRoster()).roster, correction, 'offline fallback must use the corrected publication');

    localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'other-580' }));
    offlineRequests.length = 0;
    await assert.rejects(() => openSavedRoster(snapshot.id, snapshot), { code: 'ROSTER_LOCAL_NOT_FOUND' });
    assert.deepEqual(offlineRequests, [], 'do not forward a previous account’s snapshot id');

    const source = fs.readFileSync('client/src/lib/databaseClient.ts', 'utf8');
    assert.match(source, /P0_580_ACTIVE_BODY_FINGERPRINT_GUARD/);
    assert.match(source, /P0_580_LEGACY_CHECKSUM_SNAPSHOT_GUARD/);
    assert.match(source, /if \(!canonicalSha256 && !matchingLocalSummary\?\.id\)/);
    assert.match(source, /ACTIVE_ROSTER_BODY_MISMATCH/);
    assert.match(source, /if \(!globalThis\.crypto\?\.subtle\)/);
    assert.match(source, /if \(bodyFingerprint !== announced\)/);

    console.log('[p0-580-active-body-fingerprint] PASS');
  } finally {
    restoreClock();
  }
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
