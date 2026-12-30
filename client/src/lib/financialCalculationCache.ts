import {financialCalculationDigest} from './financialCalculationDigest';
/** Device-local disposable calculation cache. Never a ledger, reviewed statement or payment proof. */
export const FINANCIAL_CACHE_PREFIX='crewcheck_financial_calculation_cache_v1:';
export type CalculationContext={owner:string;session:string;period:string;scope:string;version:string;signature:string};
type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>&Partial<Pick<Storage,'length'|'key'>>;
type Envelope={schema:2;owner:string;period:string;scope:string;version:string;signature:string;checksum:string;value:unknown};
const MAX_BYTES=128_000,MAX_MEMORY=12,MAX_TOTAL_BYTES=1_000_000;
// Tagged tuples preserve unknown numbers, dates and undefined without conflating them with null/zero.
function pack(value:any,seen=new Set<object>(),canonical=false):any {
 if(value===undefined)return ['u'];
 if(typeof value==='number')return ['n',Number.isNaN(value)?'NaN':value===Infinity?'Infinity':value===-Infinity?'-Infinity':value];
 if(value===null||typeof value==='string'||typeof value==='boolean')return ['p',value];
 if(value instanceof Date)return ['d',value.toISOString()];
 if(typeof value!=='object'||seen.has(value))throw Error('unsupported cache value');
 if(!Array.isArray(value)&&Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null)throw Error('unsupported cache object');
 seen.add(value);const result=Array.isArray(value)?['a',value.map(x=>pack(x,seen,canonical))]:['o',(canonical?Object.keys(value).sort():Object.keys(value)).map(k=>[k,pack(value[k],seen,canonical)])];seen.delete(value);return result;
}
function unpack(value:any,depth=0):any {
 if(depth>80||!Array.isArray(value))throw Error('invalid cache');
 const [kind,data]=value;
 if(kind==='u'&&value.length===1)return undefined;
 if(value.length!==2)throw Error('invalid cache');
 if(kind==='p'&&(data===null||typeof data==='string'||typeof data==='boolean'))return data;
 if(kind==='n'){if(typeof data==='number'&&Number.isFinite(data))return data;if(data==='NaN')return NaN;if(data==='Infinity')return Infinity;if(data==='-Infinity')return -Infinity;}
 if(kind==='d'&&typeof data==='string'){const date=new Date(data);if(Number.isFinite(+date)&&date.toISOString()===data)return date;}
 if(kind==='a'&&Array.isArray(data))return data.map(x=>unpack(x,depth+1));
 if(kind==='o'&&Array.isArray(data)){const entries=data.map((pair:any)=>{if(!Array.isArray(pair)||pair.length!==2||typeof pair[0]!=='string')throw Error('invalid cache');return [pair[0],unpack(pair[1],depth+1)];});if(new Set(entries.map((x:any)=>x[0])).size!==entries.length)throw Error('invalid cache');return Object.fromEntries(entries);}
 throw Error('invalid cache');
}
// Saved form of a packed value: every text and every set of object keys is written once and then
// referenced by position. Rows repeat the same flight fields many times, and the plain form of a
// full month did not fit in MAX_BYTES, so it was never saved and every opening recalculated it.
type Compact={texts:string[];shapes:number[][];root:any};
function compact(packed:any):Compact {
 const texts=new Map<string,number>(),shapes=new Map<string,number>(),shapeKeys:number[][]=[];
 const text=(value:string)=>{let index=texts.get(value);if(index===undefined)texts.set(value,index=texts.size);return index;};
 const shape=(keys:number[])=>{const id=keys.join();let index=shapes.get(id);if(index===undefined){shapes.set(id,index=shapes.size);shapeKeys.push(keys);}return index;};
 const node=([kind,data]:any):any=>{
  if(kind==='u')return [];
  if(kind==='p')return typeof data==='string'?text(data):data;
  if(kind==='n')return [data];
  if(kind==='d')return {d:data};
  if(kind==='a')return {a:data.map(node)};
  return {o:[shape(data.map((pair:any)=>text(pair[0]))),...data.map((pair:any)=>node(pair[1]))]};
 };
 const root=node(packed);return {texts:[...texts.keys()],shapes:shapeKeys,root};
}
function expand(saved:Compact):any {
 if(!Array.isArray(saved?.texts)||!Array.isArray(saved.shapes))throw Error('invalid cache');
 const text=(index:any)=>{const value=Number.isInteger(index)?saved.texts[index]:undefined;if(typeof value!=='string')throw Error('invalid cache');return value;};
 const node=(value:any,depth:number):any=>{
  if(depth>80)throw Error('invalid cache');
  if(typeof value==='number')return ['p',text(value)];
  if(value===null||typeof value==='boolean')return ['p',value];
  if(Array.isArray(value)){if(value.length>1)throw Error('invalid cache');return value.length?['n',value[0]]:['u'];}
  if(Array.isArray(value?.a))return ['a',value.a.map((x:any)=>node(x,depth+1))];
  if(typeof value?.d==='string')return ['d',value.d];
  const keys=Array.isArray(value?.o)?saved.shapes[value.o[0]]:null;
  if(!Array.isArray(keys)||keys.length!==value.o.length-1)throw Error('invalid cache');
  return ['o',keys.map((key,i)=>[text(key),node(value.o[i+1],depth+1)])];
 };
 return node(saved.root,0);
}
export function financialInputSignature(value:unknown){return financialCalculationDigest(JSON.stringify(pack(value,new Set(),true)));}
const valid=(c:CalculationContext|null):c is CalculationContext=>Boolean(c?.owner&&c.session&&/^\d{4}-(0[1-9]|1[0-2])$/.test(c.period)&&Number(c.period.slice(0,4))>=2000&&Number(c.period.slice(0,4))<=2200&&c.scope&&c.version&&c.signature);
const same=(a:CalculationContext,b:CalculationContext)=>a.owner===b.owner&&a.session===b.session&&a.period===b.period&&a.scope===b.scope&&a.version===b.version&&a.signature===b.signature;
const key=(c:CalculationContext)=>FINANCIAL_CACHE_PREFIX+encodeURIComponent(c.owner)+':'+c.period+':'+encodeURIComponent(c.scope);
function entryKeys(storage:Store,prefix:string):string[] {
 const keys:string[]=[];if(typeof storage.length!=='number'||!storage.key)return keys;
 for(let i=0;i<storage.length;i++){const candidate=storage.key(i);if(candidate?.startsWith(prefix))keys.push(candidate);}
 return keys;
}
const otherEntriesBytes=(storage:Store,slot:string)=>entryKeys(storage,FINANCIAL_CACHE_PREFIX).reduce((bytes,candidate)=>candidate===slot?bytes:bytes+(storage.getItem(candidate)?.length||0)*2,0);
function dropEarlierBuilds(storage:Store,context:CalculationContext){
 for(const candidate of entryKeys(storage,FINANCIAL_CACHE_PREFIX+encodeURIComponent(context.owner)+':')){
  let version:unknown;try{version=JSON.parse(storage.getItem(candidate)||'null')?.version;}catch{}
  if(version!==context.version)storage.removeItem(candidate);
 }
}
export function createFinancialCalculationCache(){
 const memory=new Map<string,{context:CalculationContext;value:any}>();let session='';
 return {
 clear(){memory.clear();session='';},
 read<T>(current:()=>CalculationContext|null,calculate:()=>T,storage?:Store,accept:(value:any)=>boolean=()=>true):{value:T;state:'memory'|'saved'|'calculated'|'not_saved'|'changed'} {
  let context:CalculationContext|null=null;try{context=current();}catch{}
  if(!valid(context))return {value:calculate(),state:'not_saved'};
  if(session!==context.session){memory.clear();session=context.session;}
  const slot=key(context),cached=memory.get(slot);
  const live=()=>{try{const next=current();return valid(next)&&same(context!,next);}catch{return false;}};
  if(cached&&same(context,cached.context)&&live())return {value:unpack(pack(cached.value)),state:'memory'};
  try{
   const raw=storage?.getItem(slot);
   if(raw&&raw.length<=MAX_BYTES){const entry:Envelope=JSON.parse(raw);
    if(entry.schema===2&&entry.owner===context.owner&&entry.period===context.period&&entry.scope===context.scope&&entry.version===context.version&&entry.signature===context.signature&&live()){
     if(entry.checksum!==financialCalculationDigest(JSON.stringify(entry.value)))throw Error('corrupt cache');const value=unpack(expand(entry.value as Compact));if(!accept(value))throw Error('invalid result');memory.set(slot,{context,value});if(memory.size>MAX_MEMORY)memory.delete(memory.keys().next().value!);return {value:unpack(pack(value)),state:'saved'};
    }
   }
  }catch{/* Corruption, blocked storage or unsupported cache falls back to the real calculator. */}
  const value=calculate();
  if(!live())throw Error('FINANCIAL_CALCULATION_CONTEXT_CHANGED');
  try{
   const packed=pack(value),saved=compact(packed),entry:Envelope={schema:2,owner:context.owner,period:context.period,scope:context.scope,version:context.version,signature:context.signature,checksum:financialCalculationDigest(JSON.stringify(saved)),value:saved};
   memory.set(slot,{context,value:unpack(packed)});if(memory.size>MAX_MEMORY)memory.delete(memory.keys().next().value!);
   const raw=JSON.stringify(entry);if(!storage||raw.length>MAX_BYTES)return {value,state:'not_saved'};
   // One atomic localStorage replacement. Other tabs may overwrite the disposable slot;
   // exact dependency matching prevents an older computation from becoming current.
   if(raw.length*2+otherEntriesBytes(storage,slot)>MAX_TOTAL_BYTES){
    // Entries of an earlier build can never be read again; free this owner's before giving up.
    dropEarlierBuilds(storage,context);
    if(raw.length*2+otherEntriesBytes(storage,slot)>MAX_TOTAL_BYTES)return {value,state:'not_saved'};
   }
   storage.setItem(slot,raw);if(!live())throw Error('FINANCIAL_CALCULATION_CONTEXT_CHANGED');
   return {value,state:storage.getItem(slot)===raw?'calculated':'not_saved'};
  }catch{if(!live())throw Error('FINANCIAL_CALCULATION_CONTEXT_CHANGED');return {value,state:'not_saved'};}
 }
 };
}

/** Successful account deletion only: erase this owner's disposable entries, never another account/history. */
export function eraseFinancialCalculationCache(owner:string,storage:Store):boolean {
 if(!owner||typeof storage.length!=='number'||!storage.key)return false;
 try{const prefix=FINANCIAL_CACHE_PREFIX+encodeURIComponent(owner)+':',keys:string[]=[];for(let i=0;i<storage.length;i++){const candidate=storage.key(i);if(candidate?.startsWith(prefix))keys.push(candidate);}for(const candidate of keys)storage.removeItem(candidate);return keys.every(candidate=>storage.getItem(candidate)===null);}catch{return false;}
}
