type ComponentStatus = { key?: string; label: string; status?: string; message?: string };

export type MaintenanceStatus = {
  enabled: boolean;
  title?: string;
  message?: string;
  updatedAt?: string;
  estimatedReturnAt?: string;
  etaMinutes?: number;
  components?: ComponentStatus[];
};

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function timestamp(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : undefined;
}

export async function fetchMaintenanceStatus(signal: AbortSignal): Promise<MaintenanceStatus> {
  const response = await fetch('/api/maintenance/status', { cache: 'no-store', signal });
  if (!response.ok && response.status !== 503) throw new Error('Status unavailable');
  const payload = await response.json();
  // The separate outage server (ops/maintenance) deliberately answers every API with 503.
  if (response.status === 503 && payload?.maintenance === true) {
    return { enabled: true, message: text(payload.message) };
  }
  if (!response.ok || payload?.ok === false || typeof payload?.enabled !== 'boolean') throw new Error('Invalid status');
  return {
    enabled: payload.enabled,
    title: text(payload.title),
    message: text(payload.message),
    updatedAt: timestamp(payload.updatedAt),
    estimatedReturnAt: timestamp(payload.estimatedReturnAt),
    etaMinutes: Number.isFinite(payload.etaMinutes) ? payload.etaMinutes : undefined,
    components: Array.isArray(payload.components) ? payload.components.flatMap((item: ComponentStatus) => {
      const label = text(item?.label);
      return label ? [{ key: text(item.key), label, status: text(item.status), message: text(item.message) }] : [];
    }) : [],
  };
}
