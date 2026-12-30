/** Small one-purpose PDFs for screens that only exported an image or a calendar file. */
import { CREWCHECK_BRAND, addCrewCheckPdfLogo, crewCheckLogoDataUrl } from './brand';

async function brandedDocument(title: string, detail: string) {
  const [{ jsPDF }, logo] = await Promise.all([import('jspdf'), crewCheckLogoDataUrl()]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const width = doc.internal.pageSize.getWidth();
  doc.setFillColor(2, 8, 23); doc.rect(0, 0, width, 34, 'F');
  addCrewCheckPdfLogo(doc, logo, 14, 8, 18);
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
  doc.text(`${CREWCHECK_BRAND.name} · ${title}`, 38, 17);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
  doc.text(detail, 38, 24);
  return { doc, width };
}

export async function imagePdf(title: string, detail: string, image: string, size: { width: number; height: number }): Promise<Blob> {
  const { doc, width } = await brandedDocument(title, detail);
  const scale = Math.min((width - 28) / size.width, (doc.internal.pageSize.getHeight() - 58) / size.height);
  doc.addImage(image, 'PNG', (width - size.width * scale) / 2, 44, size.width * scale, size.height * scale);
  return doc.output('blob');
}

export async function tablePdf(title: string, detail: string, head: string[], rows: string[][]): Promise<Blob> {
  const [{ doc }, { default: autoTable }] = await Promise.all([brandedDocument(title, detail), import('jspdf-autotable')]);
  autoTable(doc, {
    startY: 42, head: [head], body: rows, theme: 'grid', margin: { left: 14, right: 14 },
    headStyles: { fillColor: [9, 40, 70], textColor: [255, 255, 255] }, bodyStyles: { textColor: [7, 29, 51] },
  });
  return doc.output('blob');
}
