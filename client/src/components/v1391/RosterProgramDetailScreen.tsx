import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft } from 'lucide-react';
import { acquireOverlayLifecycle } from '@/lib/overlayLifecycle';

export function RosterProgramDetailScreen({ host, title, opener, scrollY, isScopeCurrent, onDismiss, children }: {
  host: HTMLElement; title: string; opener: HTMLElement; scrollY: number;
  isScopeCurrent: () => boolean; onDismiss: () => void; children: ReactNode;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  const requestClose = useRef(() => dismiss.current());
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    let cancelled = false;
    let release: ReturnType<typeof acquireOverlayLifecycle> | undefined;
    // StrictMode simulates mount/cleanup/mount synchronously. Only the
    // surviving instance should add a history entry.
    queueMicrotask(() => {
      if (cancelled) return;
      release = acquireOverlayLifecycle(
        () => dismiss.current(),
        () => isScopeCurrent() && opener.isConnected && host.isConnected,
        scrollY,
        opener,
        { dismissBeforeRelease: true, canPopHistory: isScopeCurrent },
      );
      requestClose.current = release.requestDismiss;
    });
    element.showModal();
    back.current?.focus({ preventScroll: true });
    return () => {
      cancelled = true;
      requestClose.current = () => dismiss.current();
      if (element.open) element.close();
      release?.();
    };
  }, [host, opener, scrollY]);
  return createPortal(
    <dialog className="cc-roster-detail-screen" ref={dialog} aria-labelledby={id}
      onCancel={event => { event.preventDefault(); requestClose.current(); }}>
      <header className="cc-roster-detail-header">
        <button ref={back} type="button" aria-label="Voltar à escala" onClick={() => requestClose.current()}><ArrowLeft aria-hidden="true"/></button>
        <h2 id={id}>{title}</h2>
      </header>
      <div className="cc-roster-detail-body">{children}</div>
    </dialog>,
    host,
  );
}
