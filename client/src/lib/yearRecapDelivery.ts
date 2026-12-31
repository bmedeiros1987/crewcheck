/** Sends the recap of a year or a month to the crew member: their own Telegram, their own e-mail, or a PDF. */
import { authFetch, getStoredUser } from './authClient';
import { requestBlobDownload } from './blobDownload';
import { CREWCHECK_BRAND, addCrewCheckPdfLogo, crewCheckLogoDataUrl } from './brand';
import { countLabel, hoursLabel, recapTitle, sharedRankings, yearRecapText, type YearRecap } from './yearRecap';
import { buildRecapShareModel, type RecapGround } from './recapExportMetrics';

const fileName = (recap: YearRecap) => `CrewCheck_Retrospectiva_${recap.period}.pdf`;
/** The standard PDF fonts have no arrows. */
const plain = (value: string) => value.replace(/\s*[⇄→]\s*/g, ' - ');

export async function yearRecapPdf(recap: YearRecap, ground?: RecapGround): Promise<Blob> {
  const model = buildRecapShareModel(recap, ground);
  const [{ jsPDF }, { default: autoTable }, logo] = await Promise.all([import('jspdf'), import('jspdf-autotable'), crewCheckLogoDataUrl()]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const width = doc.internal.pageSize.getWidth();
  doc.setFillColor(2, 8, 23); doc.rect(0, 0, width, 40, 'F');
  ([[154, 77, 255], [236, 44, 134], [39, 195, 232]] as const).forEach(([r, g, b], index) => { doc.setFillColor(r, g, b); doc.rect(index * width / 3, 0, width / 3, 2.4, 'F'); });
  addCrewCheckPdfLogo(doc, logo, 14, 10, 20);
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(19);
  doc.text(`${recapTitle(recap)} no ${CREWCHECK_BRAND.name}`, 40, 20);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  const { totals } = recap;
  doc.text(`${countLabel(totals.flights, ['voo', 'voos'])} · ${hoursLabel(totals.hours)} de voo · ${countLabel(totals.stays, ['pernoite', 'pernoites'])} · ${countLabel(totals.cities, ['cidade', 'cidades'])}`, 40, 28);
  let y = 48;
  const table = (title: string, rows: string[][]) => {
    autoTable(doc, {
      startY: y, head: [[{ content: title, colSpan: 3 }]], body: rows, theme: 'plain', pageBreak: 'avoid', margin: { left: 14, right: 14 },
      headStyles: { textColor: [7, 29, 51], fontSize: 12, fontStyle: 'bold' }, bodyStyles: { textColor: [7, 29, 51], fontSize: 10, cellPadding: 1.6 },
      columnStyles: { 0: { cellWidth: 10 }, 2: { halign: 'right', cellWidth: 60 } },
    });
    y = (doc as any).lastAutoTable.finalY + 6;
  };
  table('Resumo e cobertura', [
    ...model.stats.map(fact => ['', plain(fact.label + ' - ' + fact.note), plain(fact.value)]),
    ['', 'Cobertura de escalas', plain(model.coverage)],
    ['', 'Fonte', 'Escalas disponíveis; não é comprovação de voos realizados.'],
  ]);
  table('Até onde cheguei - equivalências ilustrativas', [
    ...model.facts.map(fact => ['', plain(fact.label + ' - ' + fact.note), plain(fact.value)]),
    ['', 'Passageiros estimados', 'Indisponível sem configuração e ocupação verificáveis.'],
  ]);
  for (const ranking of sharedRankings(recap)) {
    table(ranking.title, ranking.items.slice(0, 10).map((item, index) => [`${index + 1}.`, plain(item.detail ? `${item.label} (${item.detail})` : item.label), countLabel(item.count, ranking.unit)]));
  }
  if (recap.records.length) table('Recordes', recap.records.map((record) => ['', `${record.title}: ${record.value}`, plain(record.detail)]));
  return doc.output('blob');
}

export async function downloadYearRecap(recap: YearRecap, ground: RecapGround, isCurrent: () => boolean): Promise<void> {
  if (!isCurrent()) return;
  const blob = await yearRecapPdf(recap, ground);
  if (isCurrent()) await requestBlobDownload(blob, fileName(recap), { localOnly: true, isCurrent });
}

/** False when the account has no Telegram connected yet: nothing was sent. */
export async function sendYearRecapToTelegram(recap: YearRecap): Promise<boolean> {
  // An account without Telegram answers 200 with ok:false, which authFetch reports as an error.
  const status = await authFetch<{ linked?: boolean }>('/api/telegram/link/status').catch((error) => {
    if (error?.status === 200 && error?.payload?.linked === false) return error.payload as { linked?: boolean };
    throw error;
  });
  if (!status?.linked) return false;
  await authFetch('/api/telegram/send', { method: 'POST', body: JSON.stringify({ text: yearRecapText(recap) }) });
  return true;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Always to the address of the signed-in account; returns it so the screen can say where it went. */
export async function sendYearRecapByEmail(recap: YearRecap): Promise<string> {
  const to = String(getStoredUser()?.email || '').trim();
  if (!to) throw new Error('Sua conta não tem e-mail cadastrado.');
  const message = yearRecapText(recap);
  const bytes = new Uint8Array(await (await yearRecapPdf(recap)).arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  await authFetch('/api/email/share', {
    method: 'POST',
    body: JSON.stringify({
      to, subject: `${recapTitle(recap)} no CrewCheck`, message,
      html: `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:24px 12px;background:#F4F3FB;color:#071D33;font-family:Inter,Arial,sans-serif"><div style="max-width:560px;margin:0 auto;padding:24px;background:#FFFFFF;border-top:5px solid #EC2C86;border-radius:16px;font-size:15px;line-height:1.6;white-space:pre-line">${escapeHtml(message)}</div></body></html>`,
      attachment: { fileName: fileName(recap), mimeType: 'application/pdf', contentBase64: btoa(binary) },
    }),
  });
  return to;
}
