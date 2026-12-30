import type { CrewRoster } from './pdfParser';
import type { ComplianceResult } from './complianceEngine';
import { isActionableComplianceAlert } from './complianceAlertSemantics';
import { CREWCHECK_BRAND } from './brand';

/**
 * Generate a branded summary message for sharing.
 */
export function generateShareMessage(
  roster: CrewRoster,
  compliance: ComplianceResult,
): string {
  const monthNames = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
  ];

  const actionable = compliance.alerts.filter(isActionableComplianceAlert);
  const errors = actionable.filter((alert) => alert.severity === 'error').length;
  const warnings = actionable.filter((alert) => alert.severity === 'warning').length;
  const incomplete = compliance.alerts.some((alert) => alert.actionable === false || alert.classification === 'dados_insuficientes');
  const statusText = compliance.overallStatus === 'violation'
    ? '🚨 IRREGULARIDADES ENCONTRADAS'
    : warnings > 0
      ? '⚠️ PONTOS DE ATENÇÃO'
      : incomplete
        ? '⚠️ ANÁLISE INCOMPLETA · HISTÓRICO NECESSÁRIO'
        : '✅ ESCALA CONFORME';
  const totalFlightHours = roster.days.reduce((sum, day) => sum + (day.flyingHours || 0), 0);
  const flightCount = roster.days.filter((day) => day.type === 'VOO').length;

  return `
✈️ *${CREWCHECK_BRAND.name} · Relatório Premium*

📅 ${monthNames[roster.month - 1]} ${roster.year}
👤 ${roster.crewName} (${roster.rank})
📍 Base ${roster.base}

${statusText}

📊 *Resumo da escala*
• Conformidade: ${compliance.score}/100
• Horas de voo: ${totalFlightHours.toFixed(1)}h
• Voos: ${flightCount}
• Irregularidades: ${errors}
• Pontos de atenção: ${warnings}

Analisado pelo CrewCheck
RBAC 117 · Lei 13.475/2017 · ACT aplicável
`.trim();
}

export function shareToWhatsApp(roster: CrewRoster, compliance: ComplianceResult) {
  const encoded = encodeURIComponent(generateShareMessage(roster, compliance));
  window.open(`https://wa.me/?text=${encoded}`, '_blank', 'noopener,noreferrer');
}

export function shareToTelegram(roster: CrewRoster, compliance: ComplianceResult) {
  const encoded = encodeURIComponent(generateShareMessage(roster, compliance));
  const appUrl = `tg://msg?text=${encoded}`;
  const webUrl = `https://t.me/share/url?url=&text=${encoded}`;
  try {
    const win = window.open(appUrl, '_blank', 'noopener,noreferrer');
    window.setTimeout(() => {
      try { if (!win || win.closed) window.open(webUrl, '_blank', 'noopener,noreferrer'); }
      catch { window.open(webUrl, '_blank', 'noopener,noreferrer'); }
    }, 650);
  } catch {
    window.open(webUrl, '_blank', 'noopener,noreferrer');
  }
}

export async function copyToClipboard(roster: CrewRoster, compliance: ComplianceResult) {
  try {
    await navigator.clipboard.writeText(generateShareMessage(roster, compliance));
    return true;
  } catch (error) {
    console.error('Error copying to clipboard:', error);
    return false;
  }
}

export type ShareableExportFile = {
  fileName: string;
  blob: Blob;
  sizeKb?: number;
  open?: () => void;
  /** False when nothing was saved; the person was already told why. A download that reports nothing counts as
   * requested; without a download there is no file on the device, and no text may say there is. */
  download?: () => Promise<boolean> | void;
  /** Throws once the account that made the file is no longer the open one. */
  assertCurrent?: () => void;
};

function exportedFileMessage(file: ShareableExportFile) {
  return `Relatório Premium CrewCheck gerado: ${file.fileName}. O PDF utiliza a identidade visual oficial do sistema. Se o anexo não abrir automaticamente, procure o arquivo em Downloads/Arquivos do dispositivo.`;
}

/** Offers the file to the system share sheet; false when this device cannot share files. */
async function offerShareSheet(file: ShareableExportFile, text: string): Promise<boolean> {
  file.assertCurrent?.();
  const pdfFile = new File([file.blob], file.fileName, { type: 'application/pdf' });
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (!navigator.share || (nav.canShare && !nav.canShare({ files: [pdfFile] }))) return false;
  await navigator.share({ title: `${CREWCHECK_BRAND.name} · Relatório Premium`, text, files: [pdfFile] });
  return true;
}

/** Saves the file and only then copies its message. False: nothing was saved and nothing was copied. */
async function saveAndCopyMessage(file: ShareableExportFile, text: string): Promise<boolean> {
  file.assertCurrent?.();
  if (!file.download) return false;
  const saved = await file.download();
  // The account can change while the phone saves the file: its name must not reach the next clipboard.
  file.assertCurrent?.();
  if (saved === false) return false;
  await copyTextSafe(text);
  file.assertCurrent?.();
  return true;
}

export async function shareExportedPdfNative(file: ShareableExportFile, text?: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const message = text || exportedFileMessage(file);
  if (await offerShareSheet(file, message)) return 'shared';
  return await saveAndCopyMessage(file, message) ? 'downloaded' : 'cancelled';
}

/** For the messages that say "the file was saved": they open only after it really was. */
async function shareOrSave(file: ShareableExportFile, text: string): Promise<'shared' | 'saved' | 'cancelled'> {
  try {
    if (await offerShareSheet(file, text)) return 'shared';
  } catch (error) {
    file.assertCurrent?.();
    if ((error as Error)?.name === 'AbortError') return 'cancelled';
  }
  return await saveAndCopyMessage(file, text) ? 'saved' : 'cancelled';
}

export async function shareExportedPdfToWhatsApp(file: ShareableExportFile): Promise<'shared' | 'opened' | 'cancelled'> {
  const result = await shareOrSave(file, `${CREWCHECK_BRAND.name} · segue meu relatório Premium em PDF: ${file.fileName}`);
  if (result !== 'saved') return result;
  // Next to the effect: the account can still change while the result above comes back.
  file.assertCurrent?.();
  const message = encodeURIComponent(`✈️ CrewCheck · Relatório Premium\nPDF: ${file.fileName}\n\nO arquivo foi salvo em Downloads/Arquivos do dispositivo. Anexe o PDF nesta conversa.`);
  window.open(`https://wa.me/?text=${message}`, '_blank', 'noopener,noreferrer');
  return 'opened';
}

export async function shareExportedPdfByEmail(file: ShareableExportFile, to?: string): Promise<'shared' | 'opened' | 'cancelled'> {
  const result = await shareOrSave(file, `${CREWCHECK_BRAND.name} · relatório Premium em PDF: ${file.fileName}`);
  if (result !== 'saved') return result;
  // Next to the effect: the account can still change while the result above comes back.
  file.assertCurrent?.();
  const subject = encodeURIComponent(`${CREWCHECK_BRAND.name} · Relatório Premium · ${file.fileName}`);
  const body = encodeURIComponent(`Olá,\n\nSegue o relatório Premium ${file.fileName}, gerado no CrewCheck com a identidade visual oficial do sistema.\n\nO arquivo foi salvo em Downloads/Arquivos do dispositivo. Anexe o PDF a este e-mail antes de enviar.\n\nCrewCheck · Roster Intelligence`);
  window.location.href = `mailto:${to || ''}?subject=${subject}&body=${body}`;
  return 'opened';
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
