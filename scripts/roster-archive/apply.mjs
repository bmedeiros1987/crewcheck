// Arquivo de escalas antigas, só para consulta. Runs after every script that edits DatabaseView
// or the account-deletion handlers: it only adds to their final text.
import fs from 'node:fs';
function edit(file, marker, replacements) {
  let source = fs.readFileSync(file, 'utf8');
  if (source.includes(marker)) return;
  for (const [before, after] of replacements) {
    if (source.split(before).length !== 2) throw new Error(`[roster-archive] missing or duplicated anchor in ${file}: ${before.slice(0, 90)}`);
    source = source.replace(before, () => after);
  }
  fs.writeFileSync(file, source, 'utf8');
}
const IMPORT = "import { parsePDF, type CrewRoster, type FlightLeg, type RosterDay } from '@/lib/pdfParser';";
const EMPTY = '<h2>Nenhuma escala salva</h2><p>Importe uma escala oficial. Cada mês ficará identificado pelo período e pela data de importação.</p></article>}\n    </section>\n';
// Both handlers close the deleted session first, then erase what this device kept for that owner.
const HOME_DRAFTS = '      const cleared=await eraseDeletedOwnerForecastDrafts(deletingOwner);\n';
edit('client/src/pages/Home.tsx', '<RosterArchivePanel/>', [
  [IMPORT, `${IMPORT}\nimport { RosterArchivePanel } from '@/components/roster/RosterArchivePanel';\nimport { eraseRosterArchive } from '@/lib/rosterArchive';`],
  [EMPTY, `${EMPTY}    <RosterArchivePanel/>\n`],
  [HOME_DRAFTS, `      const archiveErasure=eraseRosterArchive(deletingOwner);\n${HOME_DRAFTS}      await archiveErasure;\n`],
]);
const INFO_DRAFTS = '                    const localDraftsCleared=await eraseDeletedOwnerForecastDrafts(confirmedLocalOwner);\n';
edit('client/src/pages/InfoPage.tsx', 'eraseRosterArchive', [
  ["import {captureAuthSession", "import { eraseRosterArchive } from '@/lib/rosterArchive';\nimport {captureAuthSession"],
  [INFO_DRAFTS, `                    const archiveErasure=eraseRosterArchive(confirmedLocalOwner);\n${INFO_DRAFTS}                    await archiveErasure;\n`],
]);
