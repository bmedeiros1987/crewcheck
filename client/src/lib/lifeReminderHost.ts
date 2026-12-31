/** Origin-scoped Android port for Life reminders. Absent in browsers and older apps. */
type Port = { postMessage(data: string): void; addEventListener(type: 'message', listener: (event: { data: string }) => void): void };
type Pending = { resolve(value: any): void; reject(error: Error): void; timer: number };

const ANSWER_TIMEOUT_MS = 5000;
const pending = new Map<string, Pending>();
const listening = new WeakSet<object>();
let sequence = 0;

export function lifeReminderHost(): ((action: 'state' | 'update', payload?: string) => Promise<any>) | null {
  const port = (window as any).CrewCheckLifeHost as Port | undefined;
  if (typeof port?.postMessage !== 'function' || typeof port.addEventListener !== 'function') return null;
  if (!listening.has(port)) {
    listening.add(port);
    port.addEventListener('message', event => {
      try {
        const answer = JSON.parse(event.data), request = pending.get(answer.id);
        if (!request) return;
        pending.delete(answer.id);
        window.clearTimeout(request.timer);
        request.resolve(JSON.parse(answer.payload));
      } catch { /* An unreadable answer ends as a timeout, never as success. */ }
    });
  }
  return (action, payload) => new Promise((resolve, reject) => {
    const id = `life-${++sequence}`;
    const timer = window.setTimeout(() => { pending.delete(id); reject(new Error('Life host timeout')); }, ANSWER_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    try { port.postMessage(JSON.stringify({ id, action, ...(payload === undefined ? {} : { payload }) })); }
    catch (error) { pending.delete(id); window.clearTimeout(timer); reject(error as Error); }
  });
}
