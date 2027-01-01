// FR, IT and DE must have a translation of their own for every key of the main
// dictionary. Reads the real i18n.ts, so it fails if a key is added there and
// left in English. Valid both before and after i18n.ts uses the new file.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build } from 'esbuild';
import ts from 'typescript';

const load = async file => {
  const { outputFiles } = await build({ entryPoints: [file], platform: 'node', bundle: true, write: false, format: 'esm' });
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
};
const { inheritedMessages } = await load('client/src/lib/inheritedMessages.ts');
const { getTranslations } = await load('client/src/lib/i18n.ts');
const pt = getTranslations('pt'), en = getTranslations('en');
const languages = ['fr', 'it', 'de'];

// Keys written out by hand in i18n.ts, without what comes from a spread.
const source = ts.createSourceFile('i18n.ts', fs.readFileSync('client/src/lib/i18n.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const written = {};
(function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText() === 'extendedDictionaries') {
    let value = node.initializer;
    while (ts.isAsExpression(value) || ts.isSatisfiesExpression(value)) value = value.expression;
    for (const entry of value.properties) if (ts.isPropertyAssignment(entry)) {
      written[entry.name.text] = entry.initializer.properties.filter(ts.isPropertyAssignment).map(p => p.name.text);
    }
  }
  ts.forEachChild(node, visit);
})(source);

// Same spelling as English on purpose: names, loanwords and shared words.
const sameAsEnglish = {
  fr: ['rosterIntelligence', 'base', 'routinePrefix'],
  it: ['rosterIntelligence', 'premiumOffline', 'offline', 'sync', 'online', 'base', 'routinePrefix'],
  de: ['rosterIntelligence', 'premiumOffline', 'offline', 'sync', 'online', 'routinePrefix', 'reserve'],
};
const names = ['CrewCheck', 'iFlight', 'PDF', 'Google Calendar', 'Google Identity Services', 'Google', 'Client ID', 'Roster Intelligence', 'Premium', '100', '·', '/'];

function problems(language, catalog) {
  const errors = [];
  const own = written[language];
  for (const key of Object.keys(pt)) {
    if (own.includes(key) === Object.hasOwn(catalog, key)) errors.push(key + ': must exist in exactly one place');
  }
  for (const [key, value] of Object.entries(catalog)) {
    if (!Object.hasOwn(pt, key)) { errors.push(key + ': unknown key'); continue; }
    if (typeof value !== 'string' || !value || value !== value.trim()) { errors.push(key + ': empty or padded'); continue; }
    if ((value === en[key]) !== sameAsEnglish[language].includes(key)) errors.push(key + ': English text');
    for (const name of names) if (en[key].includes(name) && !value.includes(name)) errors.push(key + ': lost ' + name);
    if (/[.!?]$/.test(en[key]) !== /[.!?]$/.test(value)) errors.push(key + ': final punctuation');
    if (/['{}<>]/.test(value)) errors.push(key + ': straight apostrophe or markup');
  }
  return errors;
}

for (const language of languages) {
  const catalog = inheritedMessages[language];
  assert.deepEqual(problems(language, catalog), [], language);
  assert.equal(new Set(['standby', 'reserve', 'regulatoryRest', 'formalDayOff', 'inactiveLayover'].map(key => catalog[key])).size, 5, language + ' duty terms must stay distinct');
  for (const [name, change] of Object.entries({
    missing: c => { delete c.standby; },
    empty: c => { c.standby = ' '; },
    extra: c => { c.unknown = 'x'; },
    english: c => { c.regulatoryRest = en.regulatoryRest; },
    name: c => { c.googleNotConnected = c.googleNotConnected.replace('Google Calendar', 'Calendar'); },
    duplicate: c => { c.settings = 'x'; },
  })) {
    const bad = { ...catalog };
    change(bad);
    assert(problems(language, bad).length, language + ' must reject: ' + name);
  }
}
assert(!/\b(du|dein\w*|dir|dich)\b/i.test(Object.values(inheritedMessages.de).join(' ')), 'DE uses Sie');
const count = languages.reduce((sum, language) => sum + Object.keys(inheritedMessages[language]).length, 0);
const wired = languages.filter(language => Object.entries(inheritedMessages[language]).every(([key, value]) => getTranslations(language)[key] === value));
console.log(`PASS ${count} own translations, ${Object.keys(pt).length} of ${Object.keys(pt).length} keys covered in FR/IT/DE, 18 rejected mutations; in use by i18n.ts: ${wired.join(', ') || 'not yet'}`);
