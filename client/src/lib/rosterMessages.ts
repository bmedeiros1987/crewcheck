import { CREW_LANGUAGES, crewLanguage, getSavedLanguage, type CrewLanguage } from './i18n.ts';

// Explicit messages have no implicit English entries. Their variables are data,
// rendered as plain text and never reinterpreted as a key or as a template.
const parameters = {
  'roster.language': [],
  'roster.pdfLabel': [],
  'roster.search': [],
  'roster.searchLabel': [],
  'roster.searchPlaceholder': [],
  'roster.invalidPdf': ['file'],
  'roster.changeTitle': [],
  'roster.changeDetail': ['flight', 'origin', 'destination'],
  'roster.viewChanges': [],
} as const;
export type RosterMessageKey = keyof typeof parameters;
type Catalog = Record<RosterMessageKey, string>;
type Variables<K extends RosterMessageKey> = Record<(typeof parameters)[K][number], string>;
type Arguments<K extends RosterMessageKey> = (typeof parameters)[K] extends readonly [] ? [] : [Variables<K>];

export const rosterCatalogs = {
  pt: {
    'roster.language': 'Idioma',
    'roster.pdfLabel': 'Selecionar PDF da escala',
    'roster.search': 'Buscar voo',
    'roster.searchLabel': 'Buscar voo na escala',
    'roster.searchPlaceholder': 'Número do voo ou aeroporto',
    'roster.invalidPdf': 'O arquivo “{file}” não é um PDF válido. Escolha outro arquivo.',
    'roster.changeTitle': 'Escala atualizada',
    'roster.changeDetail': 'O voo {flight} de {origin} para {destination} mudou.',
    'roster.viewChanges': 'Ver mudanças',
  },
  en: {
    'roster.language': 'Language',
    'roster.pdfLabel': 'Choose roster PDF',
    'roster.search': 'Find flight',
    'roster.searchLabel': 'Find flight in roster',
    'roster.searchPlaceholder': 'Flight number or airport',
    'roster.invalidPdf': '“{file}” is not a valid PDF. Choose another file.',
    'roster.changeTitle': 'Roster updated',
    'roster.changeDetail': 'Flight {flight} from {origin} to {destination} has changed.',
    'roster.viewChanges': 'View changes',
  },
  es: {
    'roster.language': 'Idioma',
    'roster.pdfLabel': 'Elegir PDF de la programación',
    'roster.search': 'Buscar vuelo',
    'roster.searchLabel': 'Buscar vuelo en la programación',
    'roster.searchPlaceholder': 'Número de vuelo o aeropuerto',
    'roster.invalidPdf': 'El archivo «{file}» no es un PDF válido. Elige otro archivo.',
    'roster.changeTitle': 'Programación actualizada',
    'roster.changeDetail': 'El vuelo {flight} de {origin} a {destination} ha cambiado.',
    'roster.viewChanges': 'Ver cambios',
  },
  fr: {
    'roster.language': 'Langue',
    'roster.pdfLabel': 'Choisir le PDF du planning',
    'roster.search': 'Rechercher un vol',
    'roster.searchLabel': 'Rechercher un vol dans le planning',
    'roster.searchPlaceholder': 'Numéro de vol ou aéroport',
    'roster.invalidPdf': 'Le fichier « {file} » n’est pas un PDF valide. Choisissez un autre fichier.',
    'roster.changeTitle': 'Planning mis à jour',
    'roster.changeDetail': 'Le vol {flight} de {origin} à {destination} a été modifié.',
    'roster.viewChanges': 'Voir les modifications',
  },
  it: {
    'roster.language': 'Lingua',
    'roster.pdfLabel': 'Scegli il PDF della turnazione',
    'roster.search': 'Cerca volo',
    'roster.searchLabel': 'Cerca volo nella turnazione',
    'roster.searchPlaceholder': 'Numero del volo o aeroporto',
    'roster.invalidPdf': 'Il file «{file}» non è un PDF valido. Scegli un altro file.',
    'roster.changeTitle': 'Turnazione aggiornata',
    'roster.changeDetail': 'Il volo {flight} da {origin} a {destination} è cambiato.',
    'roster.viewChanges': 'Vedi modifiche',
  },
  de: {
    'roster.language': 'Sprache',
    'roster.pdfLabel': 'Dienstplan als PDF auswählen',
    'roster.search': 'Flug suchen',
    'roster.searchLabel': 'Flug suchen im Dienstplan',
    'roster.searchPlaceholder': 'Flugnummer oder Flughafen',
    'roster.invalidPdf': '„{file}“ ist keine gültige PDF-Datei. Bitte wählen Sie eine andere Datei.',
    'roster.changeTitle': 'Dienstplan aktualisiert',
    'roster.changeDetail': 'Der Flug {flight} von {origin} nach {destination} wurde geändert.',
    'roster.viewChanges': 'Änderungen anzeigen',
  },
} satisfies Record<CrewLanguage, Catalog>;

const keys = Object.keys(parameters) as RosterMessageKey[];
const token = /\{([a-zA-Z]+)\}/g;
const owns = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

export function validateRosterCatalogs(catalogs: Record<string, Record<string, string>> = rosterCatalogs) {
  const errors: string[] = [];
  for (const lang of CREW_LANGUAGES) {
    const catalog = catalogs[lang];
    if (!owns(catalogs, lang) || !catalog) { errors.push(lang); continue; }
    for (const key of keys) {
      const value = catalog[key];
      if (!owns(catalog, key) || typeof value !== 'string' || !value.trim()) {
        errors.push(lang + '.' + key);
        continue;
      }
      const names = Array.from(value.matchAll(token), match => match[1]).sort();
      if (/[{}]/.test(value.replace(token, '')) || names.join('/') !== [...parameters[key]].sort().join('/')) {
        errors.push(lang + '.' + key);
      }
    }
    for (const key of Object.keys(catalog)) if (!owns(parameters, key)) errors.push(lang + '.' + key);
  }
  for (const lang of Object.keys(catalogs)) if (!owns(rosterCatalogs, lang)) errors.push(lang);
  return errors;
}

export function rosterMessages(language: CrewLanguage = getSavedLanguage()) {
  const catalog = rosterCatalogs[crewLanguage(language) ?? 'pt'];
  return function message<K extends RosterMessageKey>(key: K, ...args: Arguments<K>): string {
    const values: Record<string, string> | undefined = args[0];
    return catalog[key].replace(token, (_, name: string) => {
      if (!values || !owns(values, name) || typeof values[name] !== 'string') {
        throw new Error('Missing message parameter ' + key + '.' + name);
      }
      return values[name];
    });
  };
}

// Presentation only. The canonical notice stays untouched, including the ID,
// deduplication key, original copy, action and notification policy.
export function rosterChangeCopy(flight: Variables<'roster.changeDetail'>, language = getSavedLanguage()) {
  const message = rosterMessages(language);
  return {
    title: message('roster.changeTitle'),
    detail: message('roster.changeDetail', flight),
    actionLabel: message('roster.viewChanges'),
  };
}
