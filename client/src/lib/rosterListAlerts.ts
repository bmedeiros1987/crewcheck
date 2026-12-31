type ListedAlert = { severity?: string; title?: string; date?: string; dateEvidence?: Array<{ date?: string }> };
const isoOf = (date?: string) => { const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(date || '')); return match ? `${match[3]}-${match[2]}-${match[1]}` : ''; };

/** Critical alerts by published day, for the roster's list. Takes alerts already filtered as actionable; computes no rule. */
export function criticalAlertDays(alerts: readonly ListedAlert[]): Record<string, string> {
  const days = new Map<string, Set<string>>();
  for (const alert of alerts) {
    const title = String(alert.title || '').trim();
    if (alert.severity !== 'error' || !title) continue;
    for (const iso of new Set([alert.date, ...(alert.dateEvidence || []).map(row => row.date)].map(isoOf).filter(Boolean))) {
      days.set(iso, (days.get(iso) || new Set()).add(title));
    }
  }
  return Object.fromEntries([...days].map(([iso, titles]) => { const [first, ...rest] = titles; return [iso, rest.length ? `${first} (e mais ${rest.length})` : first]; }));
}
