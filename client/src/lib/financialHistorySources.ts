/** Months for the financial history: the account's saved rosters, completed by the old-roster archive. */
import { archivedRosterByMonth } from './archivedMonths';
import { financialRosterCrewIdentity, listSavedRosters, openSavedRoster, type SavedRosterSummary } from './databaseClient';
import type { CrewRoster } from './pdfParser';
import { listArchivedRosters } from './rosterArchive';

const ARCHIVE_ID = 'archive:';
const monthKey = (item: { year?: number | null; month?: number | null }) => `${item.year}-${item.month}`;

/**
 * A saved roster of the same crew member always wins its month; the archive only fills months
 * without one. An unreadable archive never hides the saved history.
 */
export async function listFinancialHistory(crew: string, onUnavailable: () => void): Promise<{ items: SavedRosterSummary[]; limited: boolean }> {
  const [saved, archived] = await Promise.all([
    listSavedRosters(72, false, { preserveRevisions: true, onUnavailable }),
    listArchivedRosters().catch(() => []),
  ]);
  const taken = new Set(saved.filter((item) => financialRosterCrewIdentity(item) === crew).map(monthKey));
  const own = archived.filter((item) => item.roster && financialRosterCrewIdentity(item.roster) === crew);
  const extra = archivedRosterByMonth(own).filter((month) => !taken.has(monthKey(month))).map(({ year, month, chosen }): SavedRosterSummary => ({
    id: ARCHIVE_ID + chosen.sha256, createdAt: chosen.archivedAt, year, month,
    crewName: chosen.roster?.crewName || null, crewId: chosen.roster?.crewId || null,
    base: chosen.roster?.base || null, rank: chosen.roster?.rank || null, airline: chosen.roster?.airline || null,
    sourceFileName: `Escala antiga · ${chosen.fileName}`, score: null, intensityScore: null, alertsCount: 0, criticalAlertsCount: 0, checksum: chosen.sha256,
  }));
  return { items: [...saved, ...extra], limited: saved.length >= 72 };
}

/** Read-only: never activates, saves or changes the selected roster. */
export async function openFinancialHistory(item: SavedRosterSummary): Promise<CrewRoster> {
  if (!item.id.startsWith(ARCHIVE_ID)) return (await openSavedRoster(item.id, item)).roster;
  const found = (await listArchivedRosters({ sync: false })).find((entry) => ARCHIVE_ID + entry.sha256 === item.id);
  if (!found?.roster) throw new Error('Escala antiga não encontrada neste dispositivo.');
  return found.roster;
}
