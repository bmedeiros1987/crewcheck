/** Local export only: the remote recipients remain fail-closed. */
import { assertRecapDelivery, recapDeliveryStep, requireRecapRecipient, type RecapDelivery } from './recapDeliveryGuard';
import { requestBlobDownload } from './blobDownload';
import { CREWCHECK_BRAND, addCrewCheckPdfLogo, crewCheckLogoDataUrl } from './brand';
import { countLabel, hoursLabel, recapTitle, sharedRankings, type YearRecap } from './yearRecap';
import { buildRecapShareModel, type RecapGround } from './recapExportMetrics';
import { buildOperationalPresentation } from './recapOperationalPresentation';

const fileName = (recap: YearRecap) => `CrewCheck_Retrospectiva_${recap.period}.pdf`;
/** The standard PDF fonts have no arrows. */
const plain = (value: string) => value.replace(/\s*[⇄→]\s*/g, ' - ');

async function yearRecapPdf(recap: YearRecap, ground: RecapGround, ticket: RecapDelivery, privateOperations = false): Promise<Blob> {
  assertRecapDelivery(ticket, recap);
  if(privateOperations&&(!recap.operations?.coveredDates||recap.operations.period!==recap.period))throw new Error('Dados operacionais privados indisponíveis.');
  const model = !privateOperations||recap.totals.flights>0 ? buildRecapShareModel(recap, ground):null;
  const [{ jsPDF }, { default: autoTable }, logo] = await recapDeliveryStep(ticket, recap, () => Promise.all([import('jspdf'), import('jspdf-autotable'), crewCheckLogoDataUrl()]));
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
  if(privateOperations)doc.text('OPERACIONAL PRIVADO - para uso próprio',40,35);
  let y = 48;
  const table = (title: string, rows: string[][]) => {
    autoTable(doc, {
      startY: y, head: [[{ content: title, colSpan: 3 }]], body: rows, theme: 'plain', pageBreak: 'avoid', margin: { left: 14, right: 14 },
      headStyles: { textColor: [7, 29, 51], fontSize: 12, fontStyle: 'bold' }, bodyStyles: { textColor: [7, 29, 51], fontSize: 10, cellPadding: 1.6 },
      columnStyles: { 0: { cellWidth: 10 }, 2: { halign: 'right', cellWidth: 60 } },
    });
    y = (doc as any).lastAutoTable.finalY + 6;
  };
  if(model){
    table('Resumo e cobertura', [
      ...model.stats.map(fact => ['', plain(fact.label + ' - ' + fact.note), plain(fact.value)]),
      ['', privateOperations?'Cobertura do resumo comum':'Cobertura de escalas', plain(model.coverage)],
      ['', 'Fonte', 'Escalas disponíveis; não é comprovação de voos realizados.'],
    ]);
    table('Até onde cheguei - equivalências ilustrativas', [
      ...model.facts.map(fact => ['', plain(fact.label + ' - ' + fact.note), plain(fact.value)]),
      ['', 'Passageiros estimados', 'Indisponível sem configuração e ocupação verificáveis.'],
    ]);
  }else table('Resumo',[['','Nenhum voo concluído na escala disponível','Dados operacionais abaixo.']]);
  if(privateOperations&&recap.operations){
    for(const section of buildOperationalPresentation(recap.operations)){
      table(section.title,[...section.facts.map(fact=>['',plain(fact.note?`${fact.label} - ${fact.note}`:fact.label),plain(fact.value)]),['',plain(section.note),'']]);
    }
  }
  for (const ranking of sharedRankings(recap)) {
    table(ranking.title, ranking.items.slice(0, 10).map((item, index) => [`${index + 1}.`, plain(item.detail ? `${item.label} (${item.detail})` : item.label), countLabel(item.count, ranking.unit)]));
  }
  if (recap.records.length) table('Recordes', recap.records.map((record) => ['', `${record.title}: ${record.value}`, plain(record.detail)]));
  assertRecapDelivery(ticket, recap);
  return doc.output('blob');
}

export async function downloadYearRecap(recap: YearRecap, ground: RecapGround, ticket: RecapDelivery): Promise<void> {
  const blob = await recapDeliveryStep(ticket, recap, () => yearRecapPdf(recap, ground, ticket));
  assertRecapDelivery(ticket, recap);
  await recapDeliveryStep(ticket, recap, () => requestBlobDownload(blob, fileName(recap), { localOnly: true, isCurrent: ticket.isCurrent }));
}

/** Separate, explicit private action. The ordinary PDF and Stories stay unchanged. */
export async function downloadPrivateYearRecap(recap: YearRecap, ground: RecapGround, ticket: RecapDelivery): Promise<void> {
  const blob=await recapDeliveryStep(ticket,recap,()=>yearRecapPdf(recap,ground,ticket,true));
  assertRecapDelivery(ticket,recap);
  await recapDeliveryStep(ticket,recap,()=>requestBlobDownload(blob,`CrewCheck_Retrospectiva_${recap.period}_Operacional_privado.pdf`,{localOnly:true,isCurrent:ticket.isCurrent}));
}

export async function downloadYearRecapStory(recap: YearRecap, ground: RecapGround, ticket: RecapDelivery): Promise<void> {
  assertRecapDelivery(ticket, recap);
  const model = buildRecapShareModel(recap, ground);
  const { recapStoryPng } = await recapDeliveryStep(ticket, recap, () => import('./recapStoryImage'));
  const png = await recapDeliveryStep(ticket, recap, () => recapStoryPng(model, () => assertRecapDelivery(ticket, recap)));
  assertRecapDelivery(ticket, recap);
  await recapDeliveryStep(ticket, recap, () => requestBlobDownload(png, `CrewCheck_Retrospectiva_${recap.period}_Stories.png`, { localOnly: true, isCurrent: ticket.isCurrent }));
}

/** Must stay unavailable until a dedicated server endpoint atomically validates
 * the same authenticated generation, owner and expected recipient. #1546.
 * No legacy GET, PDF/arrayBuffer preparation, or POST is permitted here. */
export async function sendYearRecapToTelegram(recap: YearRecap, ticket: RecapDelivery): Promise<never> {
  return requireRecapRecipient(ticket, recap);
}
export async function sendYearRecapByEmail(recap: YearRecap, ticket: RecapDelivery): Promise<never> {
  return requireRecapRecipient(ticket, recap);
}
