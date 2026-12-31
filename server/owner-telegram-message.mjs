import { createOwnerGenerationFence } from './owner-generation-fence.mjs';

const fail=(status,code)=>Object.assign(new Error(code),{status,code});
const privateChat=value=>typeof value==='string'&&/^[1-9][0-9]{0,19}$/.test(value);

/** The only destination is the current owner-bound canonical link and both
 * aliases, checked under the profile lock also used for deletion and
 * revocation. The bounded transport runs under that lock to close the
 * check/dispatch race. An ambiguous timeout or commit remains unknown,
 * never "not sent", and this adapter performs no retries.
 * A Telegram provider ACK is not physical receipt.
 */
export function createOwnerTelegramMessageSender({fence=createOwnerGenerationFence(),dispatch,timeoutMs=2200}={}) {
  if(typeof dispatch!=='function'||!Number.isFinite(timeoutMs)||timeoutMs<100||timeoutMs>3000)throw Error('OWNER_TELEGRAM_DISPATCH_CONFIG');
  return async function send(req,text,{expectedChatId}={}) {
    if(typeof text!=='string'||!text.trim()||text.length>3900)throw fail(400,'TELEGRAM_MESSAGE_INVALID');
    const owner=fence.fromRequest(req);
    let dispatched=false;
    try {
      return await owner.withOwnerLock(async tx=>{
        const proof=await tx.read('link-email:'+tx.email),link=proof.value;
        if(proof.status!=='current'||!privateChat(link?.chatId)||typeof link.code!=='string'||!/^cc_[A-Za-z0-9_-]+$/.test(link.code))throw fail(409,'TELEGRAM_LINK_UNCONFIRMED');
        if(expectedChatId!==undefined&&String(expectedChatId)!==link.chatId)throw fail(409,'TELEGRAM_LINK_UNCONFIRMED');
        for(const key of ['link-chat:'+link.chatId,'link-code:'+link.code]){
          const alias=await tx.read(key);
          if(alias.status!=='current'||alias.value.chatId!==link.chatId||alias.value.code!==link.code)throw fail(409,'TELEGRAM_LINK_UNCONFIRMED');
        }
        const signal=AbortSignal.timeout(timeoutMs);
        dispatched=true;
        let ack;
        try { ack=await dispatch({chatId:link.chatId,text,signal}); }
        catch {return {ok:false,accepted:null,received:null,deliveryUnknown:true};}
        return {ok:ack?.accepted===true,accepted:typeof ack?.accepted==='boolean'?ack.accepted:null,received:null,deliveryUnknown:typeof ack?.accepted!=='boolean'};
      });
    } catch(error) {
      if(dispatched)return {ok:false,accepted:null,received:null,deliveryUnknown:true};
      throw error;
    }
  };
}
