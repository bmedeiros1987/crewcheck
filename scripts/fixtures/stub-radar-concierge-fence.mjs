// Older handler-focused fixtures already substitute the snapshot store and
// transport. Keep those boundaries synthetic; the dedicated generation
// regression exercises the real SQL fence and races independently.
export function installSyntheticRadarConciergeFence(context) {
  context.createRadarConciergeFence = (_req,email) => ({
    generation: 'fixture-session',
    current: async () => true,
    loadLink: async () => context.telegramLinkedRecordForEmail(email),
    savePreferences: async project => {
      const previous = await context.conciergeLoadSnapshot({email,authenticated:true});
      const next = project(previous || {});
      if (!next) return null;
      if (typeof context.telegramRostersRead === 'function' && typeof context.telegramRostersWrite === 'function') {
        const data = context.telegramRostersRead(); data.snapshots[email] = next; context.telegramRostersWrite(data);
        await context.conciergeDbPut('snapshot:'+email,next);
      }
      return next;
    },
    loadSnapshot: async () => {
      const snapshot = await context.conciergeLoadSnapshot({email,authenticated:true});
      return snapshot ? {snapshot,revision:JSON.stringify(snapshot)} : null;
    },
    saveSnapshot: async (revision,project) => {
      // The test's snapshot fixture owns its own mutation schedule. A further
      // synthetic read should not advance it: recreate just the admitted bytes.
      const next = project(JSON.parse(revision));
      if (!next) return false;
      await context.conciergeSaveSnapshotAsync({email,authenticated:true},next.roster,{source:next.source,lastRadar:next.lastRadar});
      return true;
    },
  });
}
