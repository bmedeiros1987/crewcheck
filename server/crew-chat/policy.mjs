// Private-chat policy foundation; accepts only objects resolved by authenticated server code.
// No router, messaging provider, persistent store, crypto or production activation.
const channels = new Set(['crewcheck', 'crewcierge']);
const modes = new Set(['nobody', 'selected', 'all-chat-members']);
const activities = new Set(['working', 'resting', 'training-scheduled']);
const id = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const time = v => Number.isSafeInteger(v) && v >= 0;
const has = (a, v) => Array.isArray(a) && a.includes(v);
const ok = () => ({ ok: true });
const no = reason => ({ ok: false, reason });

export function canUseChat(s) {
  return s?.authenticated === true && id(s.accountId) && s.chatEligible === true
    && channels.has(s.surface) && (s.surface !== 'crewcierge' || s.activeVerifiedLink === true);
}
function restricted(a, scope, now) {
  return !time(now) || !Array.isArray(a?.sanctions) || a.sanctions.some(v => v?.active === true
    && (v.scope === 'chat' || v.scope === scope)
    && (v.endsAt === null || !time(v.endsAt) || now < v.endsAt));
}
function pairPermits(p, a, b) {
  return p?.current === true && p.blocked === false && a !== b
    && p.members?.length === 2 && has(p.members, a) && has(p.members, b);
}
// Both entitlements must come from the server's effective plan, never from a chat payload.
export function hasOwnerChatEntitlement(account) {
  return account?.premium === true || account?.unlimited === true;
}
export function canMessage({ session, sender, recipient, pair, kind, now } = {}) {
  if (!canUseChat(session) || sender?.id !== session.accountId || !id(recipient?.id)
    || recipient.chatEligible !== true || !time(now)) return no('authentication-or-entitlement');
  if (!pairPermits(pair, sender.id, recipient.id)) return no('unavailable');
  if (restricted(sender, 'chat', now) || restricted(recipient, 'chat', now)) return no('chat-restricted');
  if (pair.type === 'owner') {
    if (![sender.id, recipient.id].includes(pair.ownerId)) return no('unavailable');
    const customer = pair.ownerId === sender.id ? recipient : sender;
    return kind === 'message' && hasOwnerChatEntitlement(customer) ? ok() : no('paid-plan-required');
  }
  if (pair.type !== 'peer') return no('unavailable');
  if (kind === 'request') return pair.accepted === false && recipient.available === true
    && recipient.acceptNewRequests === true ? ok() : no('request-unavailable');
  return kind === 'message' && pair.accepted === true ? ok() : no('acceptance-required');
}
export function chatNotice({ delivery, urgent = false, ...message } = {}) {
  const decision = canMessage({ ...message, kind: 'message' });
  if (!decision.ok) return { send: false, reason: decision.reason };
  const { recipient, sender, now } = message;
  if (recipient.available !== true || delivery?.systemPermits !== true || delivery.preferenceLoaded !== true
    || delivery.chatEnabled === false || !channels.has(delivery.surface)
    || (delivery.surface === 'crewcierge' && (delivery.telegramOptIn !== true || delivery.activeVerifiedLink !== true)))
    return { send: false, reason: 'delivery-disabled' };
  if (urgent === true) {
    if (recipient.urgentOptIn !== true || !has(recipient.trustedUrgentSenders, sender.id)
      || restricted(sender, 'urgent', now) || delivery.uniqueUrgentReservation !== true)
      return { send: false, reason: 'urgent-not-authorized' };
    return { send: true, title: 'Pedido de ajuda urgente' };
  }
  return delivery.conversationMuted === false ? { send: true, title: 'Nova mensagem no CrewCheck' }
    : { send: false, reason: 'conversation-muted' };
}
export function visiblePresence({ session, owner, relation } = {}) {
  if (!canUseChat(session) || !id(owner?.id) || owner.chatEligible !== true
    || !pairPermits(relation, owner.id, session.accountId)) return {};
  const visible = field => {
    const rule = owner.sharing?.[field];
    return modes.has(rule?.audience) && (rule.audience === 'all-chat-members'
      || (rule.audience === 'selected' && relation.accepted === true && has(rule.viewerIds, session.accountId)));
  };
  // Canonical label from the city directory, never a self-reported address or raw GPS.
  const result = {};
  if (visible('city') && owner.city?.source === 'verified-city-directory'
    && typeof owner.city.label === 'string' && owner.city.label.trim() && owner.city.label.length <= 70)
    result.city = owner.city.label;
  if (visible('activity') && activities.has(owner.activity)) result.activity = owner.activity;
  return result;
}
export function availabilityAt({ now, manual, settings, windows } = {}) {
  if (!time(now)) return { available: false, source: 'unknown' };
  if (manual?.active === true && typeof manual.available === 'boolean'
    && (manual.until === null || (time(manual.until) && now < manual.until)))
    return { available: manual.available, source: 'manual' };
  if (settings?.enabled === true && Array.isArray(windows)) {
    for (const [source, evidence] of [['roster','confirmed-roster'],['sleep','configured-window'],['training','scheduled-training']]) {
      if (settings[source] === true && windows.some(w => w?.source === source && w.evidence === evidence
        && time(w.start) && time(w.end) && w.start <= now && now < w.end)) return { available: false, source };
    }
  }
  return { available: settings?.availableOutsideWindows === true, source: 'preference' };
}
export function canOpenCase({ session, kind, record } = {}) {
  if (session?.authenticated !== true || !id(session.accountId) || session.surface !== 'crewcheck') return no('sign-in-required');
  if (record?.current !== true || !id(record.id)) return no('case-unavailable');
  if (kind === 'appeal') return record.type === 'platform-sanction' && record.subjectId === session.accountId
    && record.appealable === true ? ok() : no('appeal-unavailable');
  if (kind === 'report') return record.type === 'thread' && has(record.members, session.accountId)
    ? ok() : no('report-unavailable');
  return no('invalid-kind');
}
// Selection and projection only. Server caller must verify preview binding and evidence provenance.
export function selectCaseEvidence({ session, kind, record, thread, selected, messages, proof } = {}) {
  if (!canOpenCase({ session, kind, record }).ok) return no('case-unavailable');
  if (!Array.isArray(selected) || selected.length > 20 || !selected.every(id) || new Set(selected).size !== selected.length)
    return no('invalid-selection');
  if (!selected.length) return { ok: true, messages: [] };
  if (thread?.current !== true || !id(thread.id) || !has(thread.members, session.accountId)
    || (kind === 'report' ? record.id !== thread.id : !has(record.evidenceThreadIds, thread.id))
    || proof?.serverVerified !== true || proof.accountId !== session.accountId || proof.caseId !== record.id
    || proof.threadId !== thread.id || !Array.isArray(proof.ids) || proof.ids.length !== selected.length
    || proof.ids.some((v, i) => v !== selected[i]) || !Array.isArray(messages) || messages.length !== selected.length)
    return no('confirmation-required');
  const result = [];
  for (const key of selected) {
    const matches = messages.filter(m => m?.id === key);
    const m = matches[0];
    if (matches.length !== 1 || m.threadId !== thread.id || !has(thread.members, m.authorId)
      || !time(m.sentAt) || typeof m.text !== 'string' || !m.text.trim() || m.text.length > 4000)
      return no('evidence-unavailable');
    result.push({ id: key, sentAt: m.sentAt, authorId: m.authorId, text: m.text });
  }
  return { ok: true, messages: result };
}
export function canDecideCase({ moderator, record } = {}) {
  return moderator?.authenticated === true && moderator.canModerateChat === true && id(moderator.accountId)
    && record?.state === 'open' && ['report','appeal'].includes(record.type)
    && record.assigneeId === moderator.accountId && record.subjectId !== moderator.accountId
    && record.reporterId !== moderator.accountId
    && (record.type !== 'appeal' || (id(record.originalReviewerId) && record.originalReviewerId !== moderator.accountId));
}
export function chatRolloutGate(evidence = {}) {
  const requirements = ['identityAndIsolation','auditedEndToEndEncryption','keyRevocationAndRecovery',
    'retentionAndRightsReviewed','moderationAndAppealsReady','approvedPrivacyNotice',
    'androidAndPwaValidated','crewciergeValidated','operationalApproval'];
  const missing = requirements.filter(key => evidence?.[key] !== true);
  return { ready: missing.length === 0, missing };
}
