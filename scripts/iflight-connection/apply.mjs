// Conexão do iFlight por conta. Roda por último: usa a importação já preparada, sem mudar o parser.
import fs from 'node:fs';

export function patchIFlightConnection(source) {
  if (source.includes("from '@/lib/iflightConnection'")) return source;
  const replace = (before, after) => {
    if (source.split(before).length !== 2) throw new Error('[iflight-connection] âncora ausente ou duplicada: ' + before.slice(0, 90));
    source = source.replace(before, () => after);
  };
  replace("import { toast } from 'sonner';", `import { toast } from 'sonner';
import { iflightCaution, iflightReportIssuedAt, isIFlightRunActive, recordIFlightRoster, reviewIFlightRoster } from '@/lib/iflightConnection';
import { IFlightConnectionView, IFlightStatusBanner } from '@/components/premium/IFlightConnection';`);

  const start = source.indexOf('function IFlightPushView('), end = source.indexOf('function dutyHoursForRosterDay(', start);
  if (start < 0 || end < 0) throw new Error('[iflight-connection] tela do iFlight não localizada');
  source = `${source.slice(0, start)}function IFlightPushView({ actions }: { actions: QuickActions }) {
  return <><Brand back/><IFlightConnectionView onUpload={actions.upload}/></>;
}

${source.slice(end)}`;

  // A comparação vem antes da confirmação de sempre: ativar uma escala continua sendo decisão do usuário.
  replace('    const canCommit = beginRosterChoice();\n    setBusy(true);\n    try {\n      const parsed = await parsePDFResilient(file);',
    '    const canCommit = beginRosterChoice();\n    const iflightRun = isIFlightRunActive();\n    setBusy(true);\n    try {\n      const parsed = await parsePDFResilient(file);');
  replace('      const decision = await confirmRosterImport(roster, file.name);\n      let auditImport = false;',
    `      const iflightIssuedAt = await iflightReportIssuedAt(file);
      if (!canCommit() || !plannedImport.canCommit()) return;
      // Fora da conexão, a mesma comparação vira aviso na confirmação, e o usuário decide.
      const iflightCheck = auditMode ? null : reviewIFlightRoster(roster, bundle.roster, iflightIssuedAt);
      const iflightOutcome = iflightRun ? iflightCheck : null;
      if (iflightOutcome === 'crew-mismatch') { toast.error('Este PDF é de outro tripulante. Sua escala foi mantida. Se a escala ativa é que está errada, desligue a conexão em Menu > iFlight e importe de novo.'); return; }
      if (iflightOutcome === 'clock-shift') { toast.error('Os horários deste PDF estão em outro fuso. Gere o relatório em hora local (LT). Sua escala foi mantida.'); return; }
      if (iflightOutcome === 'older') { toast.error('Este PDF é mais antigo que o último relatório do iFlight enviado para este mês. Sua escala foi mantida.'); return; }
      if (iflightOutcome === 'unchanged') {
        if (importOwner && importOwner === publicationOwner()) recordIFlightRoster(String(importOwner).trim().toLowerCase(), roster, iflightIssuedAt);
        toast.success('iFlight conferido. Nenhuma mudança na sua escala.');
        return;
      }
      const decision = await confirmRosterImport(roster, file.name);
      let auditImport = false;`);
  replace('  const confirmed = await requestCrewCheckImportConfirmation(decision);\n',
    "  const iflightNote = iflightCaution(roster);\n  if (iflightNote) decision.summaryText = decision.summaryText.replace('\\n\\nDeseja ativar', () => `\\n\\nAtenção: ${iflightNote}\\n\\nDeseja ativar`);\n  const confirmed = await requestCrewCheckImportConfirmation(decision);\n");
  replace("      setBundle({ roster, compliance: newCompliance, source: file.name });\n",
    "      setBundle({ roster, compliance: newCompliance, source: file.name });\n      if (importOwner && !auditMode) recordIFlightRoster(String(importOwner).trim().toLowerCase(), roster, iflightIssuedAt);\n");
  replace("    {busy && <div className=\"cz-busy\">", "    {(view === 'cockpit' || view === 'roster') && <IFlightStatusBanner/>}\n    {busy && <div className=\"cz-busy\">");
  return source;
}

if (process.env.CREWCHECK_IFLIGHT_CONNECTION_SKIP_APPLY !== '1') {
  const file = 'client/src/pages/Home.tsx';
  const before = fs.readFileSync(file, 'utf8');
  const after = patchIFlightConnection(before);
  if (after !== before) fs.writeFileSync(file, after);
  console.log('[iflight-connection] conexão por conta com última atualização e reconexão.');
}
