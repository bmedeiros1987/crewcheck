import { useState } from 'react';
import { authFetch } from '@/lib/authClient';

/** Consulta a situação do Asaas. Não cria cliente, assinatura nem cobrança. */
export function AdminAsaasCheck() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  async function check() {
    setBusy(true);
    setResult(null);
    try { setResult(await authFetch<{ ok: boolean; message: string }>('/api/platform/admin/diagnostics/asaas', { cache: 'no-store' })); }
    catch { setResult({ ok: false, message: 'Não consegui consultar agora. Tente de novo.' }); }
    finally { setBusy(false); }
  }
  return <section className="cz-toolbox"><h2>Asaas</h2>
    <p role="status">{busy ? 'Consultando…' : result ? `${result.ok ? '✓' : '⚠'} ${result.message}` : 'Só consulta, não cobra nada.'}</p>
    <button type="button" className="cz-primary" disabled={busy} onClick={() => void check()}>Testar Asaas</button>
  </section>;
}
