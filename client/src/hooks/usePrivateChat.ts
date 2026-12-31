import { useEffect, useRef, useState } from 'react';

type Conversation = { load: (id: string) => Promise<any>; send: (id: string, text: string) => Promise<any>; onError: (reason: unknown, fallback: string) => void };

/**
 * One open conversation at a time. What is on screen, the draft and the person
 * who receives the message always belong to the same id: a late answer from
 * another conversation is discarded and a draft stays with its own person.
 */
export function usePrivateChat({ load, send: deliver, onError }: Conversation) {
  const [view, setView] = useState<{ id: string; chat: any }>({ id: '', chat: null });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState<string[]>([]);
  const openId = useRef('');
  const revision = useRef(0);
  const inFlight = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  async function open(id: string) {
    openId.current = id;
    const started = ++revision.current;
    setView((previous) => previous.id === id ? previous : { id, chat: null });
    try {
      const chat = await load(id);
      if (mounted.current && revision.current === started) setView({ id, chat });
    } catch (reason) {
      if (mounted.current && revision.current === started) onError(reason, 'Não consegui abrir o chat.');
    }
  }

  function close() {
    openId.current = '';
    revision.current += 1;
    setView({ id: '', chat: null });
  }

  const message = drafts[view.id] || '';
  function setMessage(text: string) {
    const id = view.id;
    if (id) setDrafts((previous) => ({ ...previous, [id]: text }));
  }

  async function send() {
    const id = view.id;
    const text = message;
    if (!id || !view.chat || openId.current !== id || !text.trim() || inFlight.current.has(id)) return;
    inFlight.current.add(id);
    setSending([...inFlight.current]);
    try {
      const chat = await deliver(id, text);
      if (!mounted.current) return;
      // Text typed while this message was leaving is a new draft: keep it.
      setDrafts((previous) => previous[id] === text ? { ...previous, [id]: '' } : previous);
      if (openId.current === id) {
        // An older read of this conversation may not have the message yet.
        revision.current += 1;
        setView({ id, chat });
      }
    } catch (reason) {
      if (mounted.current) onError(reason, 'Não consegui enviar.');
    } finally {
      inFlight.current.delete(id);
      if (mounted.current) setSending([...inFlight.current]);
    }
  }

  return { chat: view.chat, message, setMessage, open, close, send, pending: sending.includes(view.id) };
}
