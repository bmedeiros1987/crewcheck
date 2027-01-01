import { randomBytes } from 'node:crypto';
const fail=(status,code)=>Object.assign(new Error(code),{status,code});
const cleanChat=value=>typeof value==='string' && /^[1-9][0-9]{0,19}$/.test(value) ? value : '';
const linkCode=()=> 'cc_'+randomBytes(18).toString('base64url');
const MAX_PENDING_AGE=10*60*1000;

/** Prepared adapter, not yet wired. Only called after Telegram webhook
 * authentication and private-chat validation. Never merges transient or
 * legacy snapshots into an account. No outbound Telegram messages here.
 */
export function createTelegramOwnerBinding(fence, { now=Date.now, newCode=linkCode }={}) {
  async function createPending(req) {
    const owner=fence.fromRequest(req);
    return owner.withOwnerLock(async tx=>{
      const existing=await tx.read('link-email:'+tx.email);
      if(existing.status!=='absent') throw fail(409,'TELEGRAM_LINK_REQUIRES_REVIEW');
      const code=newCode();
      if(typeof code!=='string' || !/^cc_[A-Za-z0-9_-]{16,}$/.test(code)) throw fail(500,'TELEGRAM_LINK_CODE_INVALID');
      const activeKey='pending-owner:'+tx.email, active=await tx.read(activeKey);
      if(active.status==='current') {
        const previous=await tx.read('pending:'+active.value.code);
        if(previous.status!=='current' || previous.value.code!==active.value.code) throw fail(409,'TELEGRAM_PENDING_INCONSISTENT');
        await tx.remove('pending:'+active.value.code);
        await tx.remove(activeKey);
      } else if(active.status!=='absent') throw fail(409,'TELEGRAM_PENDING_INCONSISTENT');
      const pending={email:tx.email,code,createdAtMs:now()};
      await tx.create(activeKey,pending);
      await tx.create('pending:'+code,pending);
      return {code};
    });
  }
  async function bindPending(code, chatId, username='') {
    if(typeof code!=='string' || !/^cc_[A-Za-z0-9_-]{16,}$/.test(code) || !cleanChat(chatId)) throw fail(400,'TELEGRAM_LINK_INVALID');
    return fence.withBoundOwnerState('pending:'+code,async(tx,pending)=>{
      const activeKey='pending-owner:'+tx.email, active=await tx.read(activeKey);
      if(active.status!=='current' || active.value.code!==code || active.value.createdAtMs!==pending.createdAtMs) throw fail(401,'TELEGRAM_PENDING_REVOKED');
      const current=now(), age=current-pending.createdAtMs;
      if(!Number.isFinite(pending.createdAtMs) || age<0 || age>MAX_PENDING_AGE) throw fail(401,'TELEGRAM_PENDING_EXPIRED');
      const keys=['link-email:'+tx.email,'link-chat:'+chatId,'link-code:'+code];
      // All three must be absent: never overwrite another or unknown owner,
      // including an old generation's reverse index. Re-link requires revoke.
      for(const key of keys) if((await tx.read(key)).status!=='absent') throw fail(409,'TELEGRAM_LINK_REQUIRES_REVIEW');
      const record={email:tx.email,code,chatId,username:String(username).slice(0,64),linkedAt:new Date(current).toISOString()};
      for(const key of keys) await tx.create(key,record);
      await tx.remove('pending:'+code);
      await tx.remove(activeKey);
      return {email:tx.email,generation:tx.generation,code,chatId};
    });
  }
  async function revoke(req, expectedCode) {
    const owner=fence.fromRequest(req);
    return owner.withOwnerLock(async tx=>{
      const canonical='link-email:'+tx.email, proof=await tx.read(canonical);
      if(proof.status!=='current' || proof.value.code!==expectedCode || !cleanChat(proof.value.chatId)) throw fail(409,'TELEGRAM_LINK_STALE');
      const keys=['link-chat:'+proof.value.chatId,'link-code:'+expectedCode];
      for(const key of keys){
        const alias=await tx.read(key);
        if(alias.status!=='current' || alias.value.code!==expectedCode || alias.value.chatId!==proof.value.chatId) throw fail(409,'TELEGRAM_LINK_INCONSISTENT');
      }
      for(const key of [canonical,...keys]) await tx.remove(key);
      return {revoked:true};
    });
  }
  return Object.freeze({createPending,bindPending,revoke});
}
