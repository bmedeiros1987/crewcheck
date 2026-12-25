import fs from 'node:fs';
const file = 'server.mjs';
let source = fs.readFileSync(file, 'utf8');
// The Wellhub rich-link producer materializes later than the POI adapter.
// Keep that route and its parser intact; consume only branded POI replies.
const old = "    const raw = String(text || '');\n    const rich = !extra.parse_mode && !extra.entities && /^Academias · /.test(raw) ? wellhubTelegramMessage(raw, loadVerifiedWellhubPartners()) : { text: raw, entities: [] };";
const updated = "    const placeRich = telegramPlaceMessage(text);\n    if (placeRich) { const { parse_mode, entities, text: ignoredText, ...rest } = extra; extra = rest; }\n    const raw = placeRich ? placeRich.text : String(text || '');\n    const rich = placeRich || (!extra.parse_mode && !extra.entities && /^Academias · /.test(raw) ? wellhubTelegramMessage(raw, loadVerifiedWellhubPartners()) : { text: raw, entities: [] });";
if (!source.includes(updated)) {
  if (!source.includes(old)) throw new Error('[concierge-poi-telegram] current Wellhub transport boundary missing');
  source = source.replace(old, updated);
  fs.writeFileSync(file, source);
}
console.log('[concierge-poi-telegram] destination-only links; existing menu and Wellhub preserved');
