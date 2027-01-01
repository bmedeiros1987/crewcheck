export type CrewLanguage = 'pt' | 'en' | 'es' | 'fr' | 'it' | 'de';

export const CREW_LANGUAGES = ['pt', 'en', 'es', 'fr', 'it', 'de'] as const satisfies readonly CrewLanguage[];

export function crewLanguage(value: unknown): CrewLanguage | undefined {
  if (typeof value !== 'string') return undefined;
  const code = value.trim().toLowerCase().split(/[-_]/)[0] as CrewLanguage;
  return CREW_LANGUAGES.includes(code) ? code : undefined;
}

const dictionaries = {
  pt: {
    crewMember: 'Tripulante',
    newRoster: 'Nova Escala',
    newRosterCaption: 'PDF ou iFlight',
    myRoster: 'Minha Escala',
    myRosterCaption: 'voos e folgas',
    myRoutine: 'Minha Rotina',
    myRoutineCaption: 'dentro da escala',
    irregularities: 'Irregularidades',
    irregularitiesCaption: 'ACT e descanso',
    history: 'Histórico',
    historyCaption: 'sem duplicar',
    reports: 'Relatórios',
    reportsCaption: 'métricas e PDF',
    downloadPdf: 'baixar PDF',
    notes: 'Notas',
    notesCaption: 'local e privado',
    settings: 'Configurações',
    settingsCaption: 'foto e conta',
    rosterIntelligence: 'Roster Intelligence',
    premiumOffline: 'Premium · Offline',
    fullyOffline: '100% Offline',
    worksOffline: 'Funciona sem internet',
    smartSync: 'Sincronização inteligente',
    updatesOnline: 'Atualiza quando online',
    protectedData: 'Dados protegidos',
    devicePrivacy: 'Privacidade no dispositivo',
    protectedAccount: 'Conta protegida',
    secureSession: 'Login e sessão segura',
    iFlightButton: 'Botão iFlight',
    iFlightDirectPdf: 'Baixar PDF direto pelo menu iFlight',
    openFullMenu: 'Abrir menu completo',
    offline: 'Offline',
    openAlerts: 'Abrir alertas',
    changeProfilePhoto: 'Alterar foto de perfil',
    edit: 'Editar',
    welcomeAboard: 'Bem-vindo a bordo',
    private: 'privado',
    sync: 'Sync',
    online: 'online',
    nextEvent: 'Próximo evento',
    smartRoster: 'Escala inteligente',
    viewAll: 'Ver todos',
    importRoster: 'Importe sua escala',
    new: 'novo',
    syncs: 'Sincroniza',
    whenBackOnline: 'quando voltar online',
    onlyOnDevice: 'apenas no seu dispositivo',
    premiumProfile: 'Perfil premium',
    profilePreferences: 'Altere sua foto e preferências.',
    home: 'Início',
    roster: 'Escala',
    routine: 'Rotina',
    alerts: 'Alertas',
    more: 'Mais',
    primaryCalendar: 'Calendário principal',
    googleNotConfigured: 'Configure o Client ID do Google para ativar a sincronização com Google Calendar.',
    googleTimeout: 'O login do Google Calendar demorou demais ou foi bloqueado. Permita pop-ups e tente novamente.',
    googleNoToken: 'Google não retornou token de acesso.',
    googleAuthOpenFailed: 'Não foi possível abrir a autorização do Google.',
    googleScriptFailed: 'Não foi possível carregar o Google Identity Services.',
    googleNotConnected: 'Google Calendar não conectado.',
    googleExpired: 'A autorização do Google expirou. Conecte novamente.',
    syncedByCrewCheck: 'Sincronizado pelo CrewCheck.',
    crew: 'Tripulante',
    base: 'Base',
    date: 'Data',
    schedule: 'Horário',
    flights: 'Voos',
    route: 'Rota',
    source: 'Fonte',
    gymRecommended: 'Academia · Treino recomendado',
    gymModerate: 'Academia · Treino moderado',
    gymRecovery: 'Academia · Recuperação ativa',
    gymGenerated: 'Sugestão de academia gerada pelo CrewCheck.',
    priority: 'Prioridade',
    suggestedWindow: 'Janela sugerida',
    reason: 'Motivo',
    routinePrefix: 'Rotina',
    routineGenerated: 'Sugestão de rotina gerada pelo CrewCheck.',
    type: 'Tipo',
    intensity: 'Intensidade',
    suitability: 'Adequação',
    caution: 'Cuidado',
    gymLocation: 'Academia',
    standby: 'Sobreaviso',
    reserve: 'Reserva',
    activity: 'Atividade',
    inactiveLayover: 'Inativo / pernoite',
    regulatoryRest: 'Descanso regulamentar',
    formalDayOff: 'Folga formal',
    genericRoster: 'Escala',
    unexpectedError: 'Ocorreu um erro inesperado.',
    reloadPage: 'Recarregar página',
  },
  en: {
    crewMember: 'Crew member',
    newRoster: 'New Roster',
    newRosterCaption: 'PDF or iFlight',
    myRoster: 'My Roster',
    myRosterCaption: 'flights and days off',
    myRoutine: 'My Routine',
    myRoutineCaption: 'inside the roster',
    irregularities: 'Irregularities',
    irregularitiesCaption: 'duty and rest',
    history: 'History',
    historyCaption: 'no duplicates',
    reports: 'Reports',
    reportsCaption: 'metrics and PDF',
    downloadPdf: 'download PDF',
    notes: 'Notes',
    notesCaption: 'local and private',
    settings: 'Settings',
    settingsCaption: 'photo and account',
    rosterIntelligence: 'Roster Intelligence',
    premiumOffline: 'Premium · Offline',
    fullyOffline: '100% Offline',
    worksOffline: 'Works without internet',
    smartSync: 'Smart sync',
    updatesOnline: 'Updates when online',
    protectedData: 'Protected data',
    devicePrivacy: 'Privacy on device',
    protectedAccount: 'Protected account',
    secureSession: 'Secure login and session',
    iFlightButton: 'iFlight Button',
    iFlightDirectPdf: 'Download PDF directly from the iFlight menu',
    openFullMenu: 'Open full menu',
    offline: 'Offline',
    openAlerts: 'Open alerts',
    changeProfilePhoto: 'Change profile photo',
    edit: 'Edit',
    welcomeAboard: 'Welcome aboard',
    private: 'private',
    sync: 'Sync',
    online: 'online',
    nextEvent: 'Next event',
    smartRoster: 'Smart roster',
    viewAll: 'View all',
    importRoster: 'Import your roster',
    new: 'new',
    syncs: 'Syncs',
    whenBackOnline: 'when back online',
    onlyOnDevice: 'only on your device',
    premiumProfile: 'Premium profile',
    profilePreferences: 'Change your photo and preferences.',
    home: 'Home',
    roster: 'Roster',
    routine: 'Routine',
    alerts: 'Alerts',
    more: 'More',
    primaryCalendar: 'Primary calendar',
    googleNotConfigured: 'Configure the Google Client ID to enable Google Calendar sync.',
    googleTimeout: 'Google Calendar sign-in took too long or was blocked. Allow pop-ups and try again.',
    googleNoToken: 'Google did not return an access token.',
    googleAuthOpenFailed: 'Could not open Google authorization.',
    googleScriptFailed: 'Could not load Google Identity Services.',
    googleNotConnected: 'Google Calendar is not connected.',
    googleExpired: 'Google authorization expired. Connect again.',
    syncedByCrewCheck: 'Synced by CrewCheck.',
    crew: 'Crew member',
    base: 'Base',
    date: 'Date',
    schedule: 'Schedule',
    flights: 'Flights',
    route: 'Route',
    source: 'Source',
    gymRecommended: 'Gym · Recommended workout',
    gymModerate: 'Gym · Moderate workout',
    gymRecovery: 'Gym · Active recovery',
    gymGenerated: 'Gym suggestion generated by CrewCheck.',
    priority: 'Priority',
    suggestedWindow: 'Suggested window',
    reason: 'Reason',
    routinePrefix: 'Routine',
    routineGenerated: 'Routine suggestion generated by CrewCheck.',
    type: 'Type',
    intensity: 'Intensity',
    suitability: 'Suitability',
    caution: 'Caution',
    gymLocation: 'Gym',
    standby: 'Standby',
    reserve: 'Reserve',
    activity: 'Activity',
    inactiveLayover: 'Inactive / layover',
    regulatoryRest: 'Regulatory rest',
    formalDayOff: 'Day off',
    genericRoster: 'Roster',
    unexpectedError: 'An unexpected error occurred.',
    reloadPage: 'Reload page',
  },
  es: {
    crewMember: 'Tripulante',
    newRoster: 'Nueva Escala',
    newRosterCaption: 'PDF o iFlight',
    myRoster: 'Mi Escala',
    myRosterCaption: 'vuelos y descansos',
    myRoutine: 'Mi Rutina',
    myRoutineCaption: 'dentro de la escala',
    irregularities: 'Irregularidades',
    irregularitiesCaption: 'jornada y descanso',
    history: 'Historial',
    historyCaption: 'sin duplicar',
    reports: 'Reportes',
    reportsCaption: 'métricas y PDF',
    downloadPdf: 'descargar PDF',
    notes: 'Notas',
    notesCaption: 'local y privado',
    settings: 'Ajustes',
    settingsCaption: 'foto y cuenta',
    rosterIntelligence: 'Roster Intelligence',
    premiumOffline: 'Premium · Offline',
    fullyOffline: '100% Offline',
    worksOffline: 'Funciona sin internet',
    smartSync: 'Sincronización inteligente',
    updatesOnline: 'Actualiza al estar online',
    protectedData: 'Datos protegidos',
    devicePrivacy: 'Privacidad en el dispositivo',
    protectedAccount: 'Cuenta protegida',
    secureSession: 'Inicio de sesión seguro',
    iFlightButton: 'Botón iFlight',
    iFlightDirectPdf: 'Descargar PDF directo desde el menú iFlight',
    openFullMenu: 'Abrir menú completo',
    offline: 'Offline',
    openAlerts: 'Abrir alertas',
    changeProfilePhoto: 'Cambiar foto de perfil',
    edit: 'Editar',
    welcomeAboard: 'Bienvenido a bordo',
    private: 'privado',
    sync: 'Sync',
    online: 'online',
    nextEvent: 'Próximo evento',
    smartRoster: 'Escala inteligente',
    viewAll: 'Ver todo',
    importRoster: 'Importa tu escala',
    new: 'nuevo',
    syncs: 'Sincroniza',
    whenBackOnline: 'cuando vuelva online',
    onlyOnDevice: 'solo en tu dispositivo',
    premiumProfile: 'Perfil premium',
    profilePreferences: 'Cambia tu foto y preferencias.',
    home: 'Inicio',
    roster: 'Escala',
    routine: 'Rutina',
    alerts: 'Alertas',
    more: 'Más',
    primaryCalendar: 'Calendario principal',
    googleNotConfigured: 'Configura el Client ID de Google para activar la sincronización con Google Calendar.',
    googleTimeout: 'El inicio de sesión de Google Calendar tardó demasiado o fue bloqueado. Permite ventanas emergentes e inténtalo de nuevo.',
    googleNoToken: 'Google no devolvió un token de acceso.',
    googleAuthOpenFailed: 'No fue posible abrir la autorización de Google.',
    googleScriptFailed: 'No fue posible cargar Google Identity Services.',
    googleNotConnected: 'Google Calendar no está conectado.',
    googleExpired: 'La autorización de Google expiró. Conecta nuevamente.',
    syncedByCrewCheck: 'Sincronizado por CrewCheck.',
    crew: 'Tripulante',
    base: 'Base',
    date: 'Fecha',
    schedule: 'Horario',
    flights: 'Vuelos',
    route: 'Ruta',
    source: 'Fuente',
    gymRecommended: 'Gimnasio · Entrenamiento recomendado',
    gymModerate: 'Gimnasio · Entrenamiento moderado',
    gymRecovery: 'Gimnasio · Recuperación activa',
    gymGenerated: 'Sugerencia de gimnasio generada por CrewCheck.',
    priority: 'Prioridad',
    suggestedWindow: 'Ventana sugerida',
    reason: 'Motivo',
    routinePrefix: 'Rutina',
    routineGenerated: 'Sugerencia de rutina generada por CrewCheck.',
    type: 'Tipo',
    intensity: 'Intensidad',
    suitability: 'Adecuación',
    caution: 'Cuidado',
    gymLocation: 'Gimnasio',
    standby: 'Guardia',
    reserve: 'Reserva',
    activity: 'Actividad',
    inactiveLayover: 'Inactivo / pernocte',
    regulatoryRest: 'Descanso reglamentario',
    formalDayOff: 'Día libre',
    genericRoster: 'Escala',
    unexpectedError: 'Ocurrió un error inesperado.',
    reloadPage: 'Recargar página',
  },
} as const;

const extendedDictionaries = {
  ...dictionaries,
  fr: {
    ...dictionaries.en,
    crewMember: 'Membre d’équipage', newRoster: 'Nouvelle rotation', myRoster: 'Mon planning', myRoutine: 'Ma routine', irregularities: 'Irrégularités', history: 'Historique', reports: 'Rapports', notes: 'Notes', settings: 'Paramètres', nextEvent: 'Prochain programme', viewAll: 'Voir tout', importRoster: 'Importez votre planning', home: 'Accueil', roster: 'Planning', routine: 'Routine', alerts: 'Alertes', more: 'Plus', date: 'Date', schedule: 'Horaire', flights: 'Vols', route: 'Route', source: 'Source', priority: 'Priorité', reason: 'Raison', type: 'Type', caution: 'Attention', unexpectedError: 'Une erreur inattendue s’est produite.', reloadPage: 'Recharger la page'
  },
  it: {
    ...dictionaries.en,
    crewMember: 'Membro equipaggio', newRoster: 'Nuova turnazione', myRoster: 'La mia turnazione', myRoutine: 'La mia routine', irregularities: 'Irregolarità', history: 'Cronologia', reports: 'Report', notes: 'Note', settings: 'Impostazioni', nextEvent: 'Prossima programmazione', viewAll: 'Vedi tutto', importRoster: 'Importa la tua turnazione', home: 'Home', roster: 'Turnazione', routine: 'Routine', alerts: 'Avvisi', more: 'Altro', date: 'Data', schedule: 'Orario', flights: 'Voli', route: 'Rotta', source: 'Fonte', priority: 'Priorità', reason: 'Motivo', type: 'Tipo', caution: 'Attenzione', unexpectedError: 'Si è verificato un errore imprevisto.', reloadPage: 'Ricarica pagina'
  },
  de: {
    ...dictionaries.en,
    crewMember: 'Crewmitglied', newRoster: 'Neuer Dienstplan', myRoster: 'Mein Dienstplan', myRoutine: 'Meine Routine', irregularities: 'Unregelmäßigkeiten', history: 'Verlauf', reports: 'Berichte', notes: 'Notizen', settings: 'Einstellungen', nextEvent: 'Nächster Einsatz', viewAll: 'Alle anzeigen', importRoster: 'Dienstplan importieren', home: 'Start', roster: 'Dienstplan', routine: 'Routine', alerts: 'Warnungen', more: 'Mehr', date: 'Datum', schedule: 'Zeitplan', flights: 'Flüge', route: 'Route', source: 'Quelle', priority: 'Priorität', reason: 'Grund', type: 'Typ', caution: 'Achtung', unexpectedError: 'Ein unerwarteter Fehler ist aufgetreten.', reloadPage: 'Seite neu laden'
  },
} as const;

type TranslationKey = keyof typeof dictionaries.pt;

// Keep an explicit choice for this document if the device refuses the write.
let unsavedLanguage: CrewLanguage | undefined;

export function getSavedLanguage(): CrewLanguage {
  if (unsavedLanguage) return unsavedLanguage;
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('crewcheck_language') : null;
    const language = crewLanguage(saved);
    if (language) return language;
  } catch {
    // mantém idioma do dispositivo
  }
  return getDeviceLanguage();
}

export function saveCrewLanguage(language: CrewLanguage): CrewLanguage {
  const next = crewLanguage(language) ?? 'pt';
  try {
    localStorage.setItem('crewcheck_language', next);
    unsavedLanguage = undefined;
  } catch { unsavedLanguage = next; }
  if (typeof document !== 'undefined') document.documentElement.lang = next === 'pt' ? 'pt-BR' : next;
  try { window.dispatchEvent(new CustomEvent('crewcheck:language-change', { detail: { language: next } })); } catch {}
  return next;
}

export function getDeviceLanguage(): CrewLanguage {
  const candidates = typeof navigator !== 'undefined' ? [navigator.language, ...(navigator.languages || [])] : [];
  for (const raw of candidates) {
    const lang = crewLanguage(raw);
    if (lang) return lang;
  }
  return 'pt';
}

type TranslationDictionary = Record<TranslationKey, string>;
const dictionaryLookup: Record<CrewLanguage, TranslationDictionary> = extendedDictionaries;

export function getTranslations(language: CrewLanguage = getSavedLanguage()) {
  return dictionaryLookup[crewLanguage(language) ?? 'pt'];
}

export function t(key: TranslationKey, language: CrewLanguage = getSavedLanguage()): string {
  if (!Object.prototype.hasOwnProperty.call(dictionaries.pt, key)) return key;
  return getTranslations(language)[key] || dictionaries.pt[key] || key;
}

export function applyDocumentLanguage(): CrewLanguage {
  const language = getSavedLanguage();
  if (typeof document !== 'undefined') {
    const next = language === 'pt' ? 'pt-BR' : language;
    if (document.documentElement.lang !== next) document.documentElement.lang = next;
  }
  return language;
}


const staticUiTranslations: Partial<Record<CrewLanguage, Record<string, string>>> = {
  en: {
    // Database status card (Settings, admin): same honesty as the Portuguese source, no promised resend.
    'Banco conectado': 'Database connected', 'Banco conectado · modo resiliente': 'Database connected · resilient mode', 'Modo local protegido': 'Protected local mode',
    'Aiven MySQL ativo': 'Aiven MySQL active', 'Histórico local ativo': 'Local history active', 'Fallback local ativo': 'Local fallback active',
    'Sincronização liberada': 'Sync available', 'Sincronização pendente': 'Sync pending', 'Verificar conexão': 'Check connection', 'Verificando…': 'Checking…',
    'Banco indisponível. Dados deste dispositivo continuam aqui; sincronização pendente.': 'Database unavailable. Data on this device stays here; sync is pending.',
    'Banco indisponível e sem login. Dados deste dispositivo ficam só aqui.': 'Database unavailable and not signed in. Data on this device stays only here.',
    'Banco principal disponível. Faça login para sincronizar esta conta.': 'Main database available. Sign in to sync this account.',
    'Login expirado. Histórico local ativo; entre novamente para sincronizar.': 'Session expired. Local history active; sign in again to sync.',
    'Sincronização em nuvem indisponível. O histórico local continua ativo neste dispositivo.': 'Cloud sync unavailable. Local history stays active on this device.',
    'Sincronização segura disponível para os módulos internos.': 'Secure sync available for internal modules.',
    'Banco aguardando configuração.': 'Database awaiting configuration.',
    'Banco principal': 'Main database', 'Verifique conexão e migração': 'Check connection and migration',
    // The count is its own text node, so the translator matches the fixed part.
    'módulo(s) aguardando migração': 'module(s) awaiting migration',
    'Saída': 'Depart', 'Resumo': 'Summary', 'Minha escala': 'My roster', 'Escala': 'Roster', 'Alertas': 'Alerts', 'Irregularidades': 'Irregularities', 'Conformidade': 'Compliance', 'Rotina': 'Routine', 'Carga da escala': 'Roster load', 'Histórico': 'History', 'Configurações': 'Settings', 'Manual': 'Manual', 'Nova escala': 'New roster', 'Carregar nova escala': 'Load new roster', 'Próximas programações': 'Upcoming schedule', 'A partir do dia vigente, sem voltar para o início do mês.': 'Starting from the current day, without going back to the beginning of the month.', 'Abrir escala': 'Open roster', 'Status': 'Status', 'Portão': 'Gate', 'Terminal': 'Terminal', 'Atualizado': 'Updated', 'Sem dados online': 'No live data', 'Dados do voo': 'Flight data', 'Treino': 'Workout', 'Estudo': 'Study', 'Folgas': 'Days off', 'Pernoites': 'Layovers', 'Eventos': 'Events', 'Perfil': 'Profile', 'Tema': 'Theme', 'Idioma': 'Language', 'Salvar perfil': 'Save profile', 'Trocar foto': 'Change photo', 'Remover foto': 'Remove photo', 'Importar PDF': 'Import PDF', 'Puxar escala agora': 'Fetch roster now', 'Abrir iFlight': 'Open iFlight', 'Mais funções': 'More features', 'Sair': 'Sign out', 'Privacidade e proteção de dados': 'Privacy and data protection', 'Banco de dados': 'Database', 'Salvar análise': 'Save analysis', 'Exportar ICS': 'Export ICS', 'Só voos': 'Flights only', 'Academia': 'Gym', 'E-mail': 'Email', 'Suporte': 'Support', 'Ajuda e atendimento': 'Help and support', 'Índice de intensidade da escala.': 'Roster intensity index.', 'Índice parcial: datas com disponibilidade pendente fora do cálculo.': 'Partial index: dates with pending availability left out.', 'Índice indeterminado: disponibilidade pendente nos dias mensuráveis.': 'Undetermined index: availability pending on measurable days.', 'Extrato': 'Statement'
  },
  es: {
    'Saída': 'Salida', 'Resumo': 'Resumen', 'Minha escala': 'Mi escala', 'Escala': 'Escala', 'Alertas': 'Alertas', 'Irregularidades': 'Irregularidades', 'Conformidade': 'Conformidad', 'Rotina': 'Rutina', 'Carga da escala': 'Carga de la escala', 'Histórico': 'Historial', 'Configurações': 'Ajustes', 'Manual': 'Manual', 'Nova escala': 'Nueva escala', 'Carregar nova escala': 'Cargar nueva escala', 'Próximas programações': 'Próximas programaciones', 'Abrir escala': 'Abrir escala', 'Status': 'Estado', 'Portão': 'Puerta', 'Terminal': 'Terminal', 'Atualizado': 'Actualizado', 'Sem dados online': 'Sin datos en línea', 'Dados do voo': 'Datos del vuelo', 'Folgas': 'Días libres', 'Pernoites': 'Pernoctas', 'Eventos': 'Eventos', 'Perfil': 'Perfil', 'Tema': 'Tema', 'Idioma': 'Idioma', 'Salvar perfil': 'Guardar perfil', 'Trocar foto': 'Cambiar foto', 'Remover foto': 'Quitar foto', 'Importar PDF': 'Importar PDF', 'Puxar escala agora': 'Traer escala ahora', 'Abrir iFlight': 'Abrir iFlight', 'Mais funções': 'Más funciones', 'Sair': 'Salir', 'Privacidade e proteção de dados': 'Privacidad y protección de datos', 'Banco de dados': 'Base de datos', 'Salvar análise': 'Guardar análisis', 'Exportar ICS': 'Exportar ICS', 'Só voos': 'Solo vuelos', 'Academia': 'Gimnasio', 'E-mail': 'Email', 'Suporte': 'Soporte', 'Ajuda e atendimento': 'Ayuda y soporte'
  },
  fr: {
    'Saída': 'Départ', 'Resumo': 'Résumé', 'Minha escala': 'Mon planning', 'Escala': 'Planning', 'Alertas': 'Alertes', 'Irregularidades': 'Irrégularités', 'Conformidade': 'Conformité', 'Rotina': 'Routine', 'Carga da escala': 'Charge du planning', 'Histórico': 'Historique', 'Configurações': 'Paramètres', 'Nova escala': 'Nouveau planning', 'Próximas programações': 'Prochaines programmations', 'Abrir escala': 'Ouvrir le planning', 'Status': 'Statut', 'Portão': 'Porte', 'Terminal': 'Terminal', 'Dados do voo': 'Données du vol', 'Perfil': 'Profil', 'Tema': 'Thème', 'Idioma': 'Langue', 'Importar PDF': 'Importer PDF', 'Puxar escala agora': 'Récupérer le planning', 'Mais funções': 'Plus de fonctions', 'Sair': 'Déconnexion'
  },
  it: {
    'Saída': 'Uscita', 'Resumo': 'Riepilogo', 'Minha escala': 'La mia turnazione', 'Escala': 'Turnazione', 'Alertas': 'Avvisi', 'Irregularidades': 'Irregolarità', 'Conformidade': 'Conformità', 'Rotina': 'Routine', 'Carga da escala': 'Carico turnazione', 'Histórico': 'Cronologia', 'Configurações': 'Impostazioni', 'Nova escala': 'Nuova turnazione', 'Próximas programações': 'Prossime programmazioni', 'Abrir escala': 'Apri turnazione', 'Status': 'Stato', 'Portão': 'Gate', 'Terminal': 'Terminal', 'Dados do voo': 'Dati del volo', 'Perfil': 'Profilo', 'Tema': 'Tema', 'Idioma': 'Lingua', 'Importar PDF': 'Importa PDF', 'Puxar escala agora': 'Recupera turnazione', 'Mais funções': 'Altre funzioni', 'Sair': 'Esci'
  },
  de: {
    'Saída': 'Abfahrt', 'Resumo': 'Übersicht', 'Minha escala': 'Mein Dienstplan', 'Escala': 'Dienstplan', 'Alertas': 'Warnungen', 'Irregularidades': 'Unregelmäßigkeiten', 'Conformidade': 'Konformität', 'Rotina': 'Routine', 'Carga da escala': 'Dienstplanbelastung', 'Histórico': 'Verlauf', 'Configurações': 'Einstellungen', 'Nova escala': 'Neuer Dienstplan', 'Próximas programações': 'Nächste Einsätze', 'Abrir escala': 'Dienstplan öffnen', 'Status': 'Status', 'Portão': 'Gate', 'Terminal': 'Terminal', 'Dados do voo': 'Flugdaten', 'Perfil': 'Profil', 'Tema': 'Design', 'Idioma': 'Sprache', 'Importar PDF': 'PDF importieren', 'Puxar escala agora': 'Dienstplan abrufen', 'Mais funções': 'Weitere Funktionen', 'Sair': 'Abmelden'
  },
};

// New UI should render explicit keys. Keep the legacy text map confined to fixed
// controls while Home and the generated navigation are migrated separately.
const staticLabels = [
  'nav.cz-bottom-nav > button > span',
  'nav.cc-bottom-nav > button > .cc-bottom-nav-label',
  'button.cc-menu-destination[data-menu-label] > span > strong',
  'button.cc-menu-favorite-chip[data-menu-label] > span',
  '.cz-menu-group > h3',
  '.cz-database-status > header h2',
  '.cz-database-status > header p',
  '.cz-database-status > .cz-routine-strip > span',
  '.cz-database-status > .cz-tool-actions > button',
  '.cz-report-grid > article > h2',
  '.cz-report-grid > article:nth-child(2) > p',
  '.cz-feature-grid > button > strong',
  '.cz-feature-grid > button',
  '.cz-settings > h3',
  '.cz-settings-actions > button',
  'button[data-crewcheck-fast-logout="true"] > span',
  '.cz-toolbox > .cz-form-grid > label > span:first-child',
  '.cz-compare-tabs > button',
  '.cz-empty-real > button',
  '.cz-info-duo > div > span:first-of-type',
  '.cc-next-gate-facts > small',
  '.cc-next-gate-details dt',
  'nav.cc-financial-screen-links > button',
  '.cc-payment-overview > header.cc-financial-screen-head > h2[data-financial-screen-heading]',
  '.cc-roster-heading > .cc139-head > h1',
  '.cc-recap-track > article[data-card="total"] dt',
  '.cv-public > .cv-section > header > div > h2',
  '.cc-history-card-v14339 > button.primary',
].join(', ');

// The same words are also profile names, files, places and flight data. A
// selector for one piece of copy must not opt its siblings into the whole map.
const favoriteLabels = [
  '.cc-home-shortcuts > div > button > span',
  '#cc-menu-personalization .cc-fixed-order .cc-fixed-label > strong',
  '#cc-menu-personalization .cc-fixed-catalog > label',
].join(', ');
const chief = '.crewcheck-chief-page > div';
const briefingLeg = '.cc-operational-briefing > div > ul > li';
const extraLabels = new Map<string, string>([
  ['E-mail', [
    '.cz-app[data-view="features"] .cz-feature-grid + section.cz-toolbox > .cz-tool-actions > button',
    '.cc-month-actions > button > span',
    '.cc-recap > .cc-recap-send > button',
    '.cc-sharing-center .cp-form > label > span:first-child',
    '.cc-partner-list .cc-partner-table-wrap > table > thead > tr > th',
    chief + ' > section > .flex-col > .flex-wrap > button',
  ].join(', ')],
  ['Abrir escala', chief + ' > section:first-of-type > div > .grid > button > b'],
  ['Configurações', favoriteLabels + ', ' + chief + ' > .grid.grid-cols-2 > button'],
  ['Histórico', favoriteLabels],
  ['Irregularidades', favoriteLabels],
  ['Suporte', favoriteLabels],
  ['Rotina', [
    favoriteLabels,
    '.cc-ops-dashboard .cc-ops-grid > button > span',
    '.cz-flight-card > .cz-roster-actions > button',
  ].join(', ')],
  ['Minha escala', '.cc-ops-dashboard .cc-ops-grid > button > span, main.crewcheck-watch-page > header h1'],
  ['Escala', '.cc-sharing-center .cp-permissions > label > span > strong'],
  ['Alertas', '.cz-kpi-row > .cz-kpi > div > small'],
  ['Portão', '.cc-next-gate-gate > small'],
  ['Status', [
    '.cz-flight-card > .cz-flight-pills > span > b',
    '.cz-smart-card > .cz-smart-content > div > small',
    '.cz-place-detail-card > .cz-place-facts > span > b',
  ].join(', ')],
  ['Academia', '.cc-routine-activities > button > span:first-of-type'],
  ['Estudo', [
    '.cc-routine-activities > button > span:first-of-type',
    '.cc-life-metrics > article > small',
    '.cc-life-ai-dashboard > article > small',
    '.cc-life-pattern-grid > article > span > small',
  ].join(', ')],
  ['Verificando…', '.cc-admin-health-v1399 > .cz-tool-actions > button'],
  ['Importar PDF', 'section.cz-roster-actions > button'],
  ['Saída', '.cz-inline-detail > .cz-tool-actions > button, ' + briefingLeg],
]);
const labelSelector = [staticLabels, ...new Set(extraLabels.values())].join(', ');

function isExtraLabel(label: Element, node: Text, source: string): boolean {
  const selector = extraLabels.get(source);
  if (!selector || !label.matches(selector)) return false;
  // On a briefing line only the literal after the break is fixed. Before it
  // the flight, origin and destination are separate, untrusted text nodes.
  if (label.matches(briefingLeg)) return node.previousSibling?.nodeName === 'BR';
  return true;
}

const protectedCopy = [
  '[translate="no" i]', '[data-i18n-skip]', '[contenteditable]', '[data-user-content]',
  '[data-i18n-key]', 'input', 'textarea', 'select', 'script', 'style', 'code', 'pre',
  '[lang]:not(html)', '[role="textbox"]',
].join(', ');

// Some API messages may coincide with ordinary labels or user-entered data.
// Only recognized status sentences are copy in the database message slot.
const databaseMessages = new Set([
  'Banco indisponível. Dados deste dispositivo continuam aqui; sincronização pendente.',
  'Banco indisponível e sem login. Dados deste dispositivo ficam só aqui.',
  'Banco principal disponível. Faça login para sincronizar esta conta.',
  'Login expirado. Histórico local ativo; entre novamente para sincronizar.',
  'Sincronização em nuvem indisponível. O histórico local continua ativo neste dispositivo.',
  'Sincronização segura disponível para os módulos internos.',
  'Banco aguardando configuração.',
]);

// Eligibility is identical for newly discovered copy and previously translated
// Text nodes, including the source-specific guards for database and briefing
// slots. A change of ancestor, class or attribute can revoke it.
function isEligibleStaticCopy(label: Element | null, text: Text, source: string): boolean {
  if (!label || label.closest(protectedCopy)) return false;
  const value = source.trim();
  if (!label.matches(staticLabels) && !isExtraLabel(label, text, value)) return false;
  if (label.matches('.cz-database-status > header p') && !databaseMessages.has(value)) return false;
  // The last admin chip may contain the actual database name.
  if (label.matches('.cz-database-status .cz-routine-strip > span:nth-child(3)') &&
      !['Banco principal', 'Verifique conexão e migração', 'módulo(s) aguardando migração'].includes(value)) return false;
  return true;
}

function translateNodeText(value: string, language: CrewLanguage): string {
  const table = staticUiTranslations[language];
  const trimmed = value.trim();
  if (!table || !trimmed || trimmed.length > 90 || !Object.prototype.hasOwnProperty.call(table, trimmed)) return value;
  return value.replace(trimmed, () => table[trimmed]);
}

export function subscribeCrewLanguage(refresh: () => void) {
  if (typeof window === 'undefined') return () => {};
  const change = (event: Event) => {
    if (event.type === 'storage') {
      const { key } = event as StorageEvent;
      if (key != null && key !== 'crewcheck_language') return;
    }
    if (event.type !== 'crewcheck:language-change') unsavedLanguage = undefined;
    refresh();
  };
  const events = ['crewcheck:language-change', 'crewcheck:locale-change', 'storage'];
  for (const name of events) window.addEventListener(name, change);
  return () => { for (const name of events) window.removeEventListener(name, change); };
}

export function installGlobalStaticTranslations() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const win = window as Window & { __crewcheckStaticTranslatorInstalled?: boolean };
  if (win.__crewcheckStaticTranslatorInstalled) return;
  win.__crewcheckStaticTranslatorInstalled = true;
  // This finite map contains only nodes whose text we changed. Sweep every coalesced
  // pass, dropping detached/ineligible nodes so it does not retain old views.
  const sources = new Map<Text, { source: string; applied: string }>();
  function acceptExternalChanges(records: MutationRecord[]) {
    const removed: Node[] = [];
    for (const record of records) {
      // CharacterData emits even for a deliberate same-value write. A
      // subsequent app edit relinquishes our ownership of the text.
      if (record.type === 'characterData') sources.delete(record.target as Text);
      if (record.type === 'childList') for (const node of record.removedNodes) removed.push(node);
    }
    if (!removed.length) return;
    // Process ALL external writes first, then release detached ownership
    // at removal delivery. Detached descendants are no longer observed
    // after delivery: never carry this record into a later frame or reuse.
    for (const [text, record] of sources) {
      if (document.documentElement.contains(text)) continue;
      sources.delete(text);
      if (text.data === record.applied &&
          removed.some(node => node === text || node.contains(text))) {
        text.data = record.source;
      }
    }
  }
  let scheduled = false;
  function apply() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(() => {
      scheduled = false;
      // Also consume changes queued since the last observer callback.
      // Neither an explicit same-value assignment nor a batched edit can
      // be mistaken for our earlier translation.
      acceptExternalChanges(observer.takeRecords());
      const language = applyDocumentLanguage();
      for (const [text, record] of sources) {
        if (text.data !== record.applied) {
          // A subsequent app edit is authoritative, even if protection changed.
          sources.delete(text);
          continue;
        }
        if (!document.documentElement.contains(text)) {
          // No matching observed removal: ownership is uncertain. Do not
          // rewrite a disconnected object (the app can have reused it).
          sources.delete(text);
        } else if (!isEligibleStaticCopy(text.parentElement, text, record.source)) {
          // Still observed and still our value: undo, then release.
          text.data = record.source;
          sources.delete(text);
        }
      }
      for (const label of document.querySelectorAll(labelSelector)) {
        if (label.closest(protectedCopy)) continue;
        for (const node of label.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE) continue;
          const text = node as Text;
          const record = sources.get(text);
          const source = record && text.data === record.applied ? record.source : text.data;
          if (!isEligibleStaticCopy(label, text, source)) continue;
          const next = translateNodeText(source, language);
          if (next !== text.data) text.data = next;
          if (next === source) sources.delete(text);
          else sources.set(text, { source, applied: next });
        }
      }
      // This pass is synchronous: the only changes after the initial drain
      // are our own text/lang writes. Consume their records before yielding
      // so the observer cannot mistake them for an app edit or reschedule an
      // otherwise idle frame. A later observer/app callback remains external.
      observer.takeRecords();
    });
  }
  const observer = new MutationObserver(records => {
    acceptExternalChanges(records);
    // Only the synchronous restorations above can have queued records
    // since callback delivery; subsequent app callbacks remain external.
    observer.takeRecords();
    apply();
  });
  observer.observe(document.documentElement, {
    childList: true, subtree: true, characterData: true,
    attributeFilter: [
      'translate', 'data-i18n-skip', 'contenteditable', 'data-user-content', 'data-i18n-key', 'lang', 'role',
      // Every attribute used by the static/extra selector set can affect eligibility.
      'class', 'id', 'data-view', 'data-menu-label', 'data-crewcheck-fast-logout',
      'data-financial-screen-heading', 'data-card',
    ],
  });
  subscribeCrewLanguage(apply);
  apply();
}
