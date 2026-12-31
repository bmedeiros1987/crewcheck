import fs from 'node:fs';

function update(path, transform) {
  if (!fs.existsSync(path)) throw new Error(`[v14368] Arquivo ausente: ${path}`);
  const before = fs.readFileSync(path, 'utf8');
  const after = transform(before);
  if (after !== before) fs.writeFileSync(path, after, 'utf8');
}

function replaceRequired(source, before, after, label) {
  if (source.includes(after)) return source;
  if (!source.includes(before)) throw new Error(`[v14368] Ponto não localizado: ${label}`);
  return source.replace(before, after);
}

update('android-wrapper/app/src/main/java/com/crewcheck/app/MainActivity.java', (source) => {
  let next = source;

  next = replaceRequired(
    next,
    `            if (Intent.ACTION_SEND.equals(action)) {\n                Object stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);\n                if (stream instanceof Uri) uri = (Uri) stream;\n            } else if (Intent.ACTION_VIEW.equals(action)) {`,
    `            if (Intent.ACTION_SEND.equals(action)) {\n                Object stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);\n                if (stream instanceof Uri) uri = (Uri) stream;\n                if (uri == null && intent.getClipData() != null && intent.getClipData().getItemCount() > 0) {\n                    uri = intent.getClipData().getItemAt(0).getUri();\n                }\n            } else if (Intent.ACTION_VIEW.equals(action)) {`,
    'fallback ClipData no compartilhamento Android',
  );

  return next;
});

update('android-wrapper/app/src/main/AndroidManifest.xml', (source) => {
  if (source.includes('android:mimeType="application/octet-stream"')) return source;
  const pdfFilter = `            <intent-filter>\n                <action android:name="android.intent.action.SEND" />\n                <category android:name="android.intent.category.DEFAULT" />\n                <data android:mimeType="application/pdf" />\n            </intent-filter>`;
  if (!source.includes(pdfFilter)) throw new Error('[v14368] Intent filter PDF não localizado.');
  const octetFilter = `${pdfFilter}\n            <intent-filter>\n                <action android:name="android.intent.action.SEND" />\n                <category android:name="android.intent.category.DEFAULT" />\n                <data android:mimeType="application/octet-stream" />\n            </intent-filter>`;
  return source.replace(pdfFilter, octetFilter);
});

update('client/src/pages/Home.tsx', (source) => {
  if (source.includes('crewcheck:native-pdf') && source.includes('acknowledgeSharedPdf')) return source;
  const anchor = `  const [presentationRevision, setPresentationRevision] = useState(0);`;
  if (!source.includes(anchor)) throw new Error('[v14368] Estado de apresentação do Home não localizado.');
  const bridge = `${anchor}\n  useEffect(() => {\n    let alive = true;\n    // On window, for an import that outlives this Home: another one does not take the same file twice, and both know the page is leaving.\n    const shared: { claims: Set<string>; leaving: boolean } = ((window as any).__crewcheckNativePdfImports ||= (() => {\n      const state = { claims: new Set<string>(), leaving: false };\n      // Captured: before the review cancels itself on the same event.\n      window.addEventListener('pagehide', () => { state.leaving = true; }, true);\n      window.addEventListener('pageshow', () => { state.leaving = false; }, true);\n      return state;\n    })());\n    const claims = shared.claims;\n    // Only a finished import confirms the file. An app without declineSharedPdf keeps its earlier answer, or it would send the file forever.\n    const nativePdfId = (payload: any) => String(payload?.shareId || \`legacy:${'${nativePdfName(payload)}'}:${'${String(payload?.dataBase64 || \'\').trim().length}'}\`);\n    const forgetNativePdf = (shareId: string) => {\n      // Another file may be waiting by now.\n      if (nativePdfId((window as any).__crewcheckPendingNativePdf) === shareId) delete (window as any).__crewcheckPendingNativePdf;\n    };\n    const answerNativePdf = (payload: any, imported: boolean, session?: ReturnType<typeof captureAuthSession>) => {\n      const shareId = nativePdfId(payload);\n      const native = (window as any).AndroidCrewCheckNative;\n      // A page being closed cancels its own review. That is not an answer: the next page gets the file.\n      if (!imported && shared.leaving) { claims.delete(shareId); return; }\n      // Nor is a session that ended: the app sends the file again, for the same person to sign in, or has dropped it on another account.\n      if (!imported && session && native?.returnSharedPdf && !session.isCurrent()) {\n        claims.delete(shareId);\n        forgetNativePdf(shareId);\n        native.returnSharedPdf(shareId, payload.document);\n        return;\n      }\n      try {\n        if (!imported && native?.declineSharedPdf) native.declineSharedPdf(shareId, payload.document);\n        else native?.acknowledgeSharedPdf?.(shareId);\n      } catch {}\n      forgetNativePdf(shareId);\n    };\n    const nativePdfName = (payload: any) => String(payload?.filename || payload?.sourceFileName || 'CrewCheck-escala.pdf').trim() || 'CrewCheck-escala.pdf';\n    const consumeNativePdf = async (payload: any) => {\n      const dataBase64 = String(payload?.dataBase64 || '').trim();\n      if (!alive || !dataBase64) return;\n      const filename = nativePdfName(payload);\n      const shareId = nativePdfId(payload);\n      const holder = (window as any).AndroidCrewCheckNative;\n      const session = captureAuthSession();\n      // Signed out: it waits for the sign-in, and the app says so.\n      if (holder?.takeSharedPdf && !session.token) return;\n      if (claims.has(shareId)) return;\n      claims.add(shareId);\n      if (payload.expiresAt && Date.now() >= payload.expiresAt) return answerNativePdf(payload, false);\n      // The app may have dropped it since: another account, another screen, too much time.\n      if (holder?.takeSharedPdf && !holder.takeSharedPdf(shareId, payload.document)) { claims.delete(shareId); return forgetNativePdf(shareId); }\n      try {\n        toast.message('PDF compartilhado recebido. Importando escala...');\n        const binary = window.atob(dataBase64);\n        const bytes = new Uint8Array(binary.length);\n        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);\n        const file = new File([bytes], filename.toLowerCase().endsWith('.pdf') ? filename : \`${'${filename}'}.pdf\`, { type: 'application/pdf' });\n        await handleFile({ target: { files: [file] } } as unknown as ChangeEvent<HTMLInputElement>);\n        const saved = savedImports.get(file);\n        answerNativePdf(payload, Boolean(saved && rosterIsStored(saved)), session);\n      } catch (error) {\n        claims.delete(shareId);\n        answerNativePdf(payload, false, session);\n        toast.error(error instanceof Error ? error.message : 'Não consegui importar o PDF compartilhado.');\n        setView('import');\n      }\n    };\n    const onNativePdf = (event: Event) => { void consumeNativePdf((event as CustomEvent).detail); };\n    window.addEventListener('crewcheck:native-pdf', onNativePdf as EventListener);\n    const pending = (window as any).__crewcheckPendingNativePdf;\n    if (pending) window.setTimeout(() => { void consumeNativePdf(pending); }, 0);\n    return () => { alive = false; window.removeEventListener('crewcheck:native-pdf', onNativePdf as EventListener); };\n  }, [bundle]);`;
  return source.replace(anchor, bridge);
});

console.log('[v14368] Compartilhar PDF no Android usa o fluxo canônico de importação e só limpa o buffer após ACK do cliente.');
