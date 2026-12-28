import { foldMenuSearch } from './menuPreference';
export const MENU_SEARCH_TARGETS = [
  {id:'share-roster',view:'community',label:'Compartilhar escala',path:'Pessoas e convidados › Compartilhar',terms:'compartilhar compartilhamento escala link qr pessoas visitantes amigo amiga colega'},
  {id:'share-colleague',view:'community',label:'Adicionar colega ou amigo',path:'Pessoas e convidados › Colegas e chat',terms:'adicionar convidar colega amigo amiga pessoas conectar comparação escala'},
  {id:'share-compare',view:'community',label:'Comparar escalas de colegas',path:'Pessoas e convidados › Colegas e chat',terms:'escalas compartilhadas recebidas comparação disponibilidade conexões aceitas'},
  {id:'share-visitor',view:'community',label:'Convidar familiar ou colega',path:'Pessoas e convidados › Convidados',terms:'adicionar convidar visitantes visitante familiar esposa marido pessoas compartilhar escala'},
  {id:'home-personalization',view:'cockpit',label:'Início e atalhos',path:'Menu › Personalização',terms:'home tela inicial escala pura atalhos combinar favoritos fixar reordenar'},
  {id:'compliance-score',view:'load',label:'Conformidade da escala',path:'Carga de trabalho › Score de conformidade',terms:'relatórios indicadores conformidade score intensidade'},
  {id:'year-recap',view:'recap',label:'Retrospectiva',path:'Escala e planejamento',terms:'resumo ano mes mensal ranking hoteis quartos academias faltas licenca alteracoes pernoites cidades voos frequentes mapa colegas recordes'},
  {id:'chief-duty',view:'cockpit',label:'Marcar jornada como Chefe',path:'FlightDeck › Sua escala',terms:'chefe cabine voei de função adicional gratificação voo'},
  {id:'cabin-function',view:'settings',label:'Minha função e avião',path:'Configurações › Minha função',terms:'função perfil chefe cabine auxiliar comissário ccm cms piloto comandante copiloto avião equipamento frota airbus a320 embraer wide body act'},
  {id:'theme',view:'settings',label:'Tema claro ou escuro',path:'Configurações › Aparência',terms:'tema claro escuro cores aparência modo premium'},
  {id:'location',view:'settings',label:'Acesso à localização',path:'Configurações › Localização',terms:'gps localização permissões mapa acesso'},
  {id:'pulse',view:'notifications',label:'CrewCheck Pulse',path:'Menu › Notificações',terms:'pulse banner aviso alertas notificações'},
  {id:'wakeup-phone',view:'notifications',label:'Telefone do despertador',path:'Menu › Notificações',terms:'telefone despertador ligação alarme contato'},
  {id:'virtual-base',view:'settings',label:'Base virtual',path:'Configurações › Perfil',terms:'base virtual aeroporto perfil'},
  {id:'telegram',view:'notifications',label:'Notificações via Telegram',path:'Menu › Notificações',terms:'telegram mensagem notificações aviso'},
] as const;
export function searchMenuTargets(query:string,allowed:readonly string[]) {
  const words=foldMenuSearch(query).split(/\s+/).filter(Boolean);
  return words.length ? MENU_SEARCH_TARGETS.filter(item=>allowed.includes(item.view) && words.every(word=>foldMenuSearch(`${item.label} ${item.path} ${item.terms}`).includes(word))) : [];
}

