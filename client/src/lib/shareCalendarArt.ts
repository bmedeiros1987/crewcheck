import type { Entry, Kind } from './shareCalendar';
import { labels } from './shareCalendar';

const ink = '#112d45';
const hues: Record<Kind,string> = {
  flight:'#155bab', extra:'#6853a6', free:'#08705d', stay:'#226776',
  reserve:'#98500d', standby:'#a43750', training:'#51587f', vacation:'#086555',
};
const months = 'Janeiro Fevereiro Março Abril Maio Junho Julho Agosto Setembro Outubro Novembro Dezembro'.split(' ');
const escapeText = (s: string) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export function calendarArt(month: string, entries: Entry[], from: string, until: string) {
  const [year, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year,m-1,1)).getUTCDay();
  const count = new Date(Date.UTC(year,m,0)).getUTCDate();
  const parts: string[] = [];
  function box(x:number,y:number,w:number,h:number,color:string,r=0) {
    parts.push('<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+color+'"/>');
  }
  function text(x:number,y:number,s:string,size:number,fill=ink,bold=false) {
    parts.push('<text x="'+x+'" y="'+y+'" font-size="'+size+'" fill="'+fill+'" font-weight="'+(bold?700:400)+'">'+escapeText(s)+'</text>');
  }
  const width = 1680, col = 232, left = 28;
  const date = (n:number) => month + '-' + String(n).padStart(2,'0');
  const byDay = new Map<string, Entry[]>();
  for (const item of entries) byDay.set(item.day, [...(byDay.get(item.day) || []), item]);
  box(0,0,width,138,ink);
  text(41,44,'CREWCHECK    /    ESCALA',21,'#7fe2d2',true);
  text(39,104,months[m-1]+' '+year,49,'#ffffff',true);
  text(1170,60,'Horário de Brasília   ·   UTC−3',26,'#ffffff',true);
  text(1170,99,'+1 indica chegada no dia seguinte',22,'#d3e8f4');
  const kinds = [...new Set(entries.map(item=>item.kind))];
  kinds.forEach((kind,i)=>{
    const x=left+i*203+10;
    box(x,166,13,20,hues[kind],4);
    text(x+23,183,labels[kind],21,hues[kind],true);
  });
  'DOM SEG TER QUA QUI SEX SÁB'.split(' ').forEach((label,i)=>text(left+i*col+12,237,label,20,'#546b7e',true));
  let y = 253;
  for (let week=0;week<Math.ceil((first+count)/7);week++) {
    const days = Array.from({length:7},(_,i)=>week*7+i+1-first);
    const height = Math.max(142,59+Math.max(...days.map(n=>byDay.get(date(n))?.length || 0))*63);
    days.forEach((n,i)=>{
      const x=left+i*col;
      const real=n>=1 && n<=count, active=real && date(n)>=from && date(n)<=until;
      box(x,y,col-6,height-6,active?'#eef4f8':'#f8f9fa',10);
      if (!real) return;
      text(x+12,y+33,String(n),25,active?ink:'#929fa9',true);
      (byDay.get(date(n)) || []).forEach((entry,j)=>{
        const top=y+45+j*63;
        const color=hues[entry.kind];
        box(x+8,top,5,50,color,2);
        const title=entry.kind==='extra' ? entry.title.replace(/^Extra · /,'') : entry.title;
        text(x+20,top+19,title,Math.min(21,Math.floor(307/title.length)),color,true);
        text(x+20,top+44,(entry.kind==='extra'?'Extra · ':'')+entry.time,entry.kind==='extra'?16:19,ink);
      });
    });
    y+=height;
  }
  const range=from.slice(8)+'/'+from.slice(5,7)+' a '+until.slice(8)+'/'+until.slice(5,7);
  text(38,y+35,'Seleção de '+range+'     •     '+entries.length+' '+(entries.length===1?'item':'itens'),20,'#475e72');
  text(1148,y+35,'Cópia estática. Confira alterações no app.',21,'#475e72');
  const height=y+65;
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'" font-family="Arial, sans-serif"><rect width="100%" height="100%" fill="white"/>'+parts.join('')+'</svg>';
  return {width,height,src:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)};
}
