import fs from 'node:fs';
// Address, position, hotel, typed route and positioning flights go through personalRecords (confirmedAccount): the device is
// read and written only with the server's proof of the account. Last of the chain, because earlier steps write some of these lines.
const path = 'client/src/pages/Home.tsx';
let source = fs.readFileSync(path, 'utf8');
const keys = ["'crewcheck_last_geo'", "'crewcheck_manual_route_origin'", "'crewcheck_manual_route_account'", "'crewcheck_last_geo_meta'", "'crewcheck:places-mode'", "'crewcheck:places-location'", "'crewcheck:places-origin-meta'",
  'CURRENT_GEO_META_KEY', 'LAST_ADDRESS_STORAGE_KEY', 'CAR_PARKING_STORAGE_KEY', 'DEPARTURE_AREA_KEY', 'positioningEventKey(', 'positioningSearchKey(', 'departureTravelCacheKey('];
for (const key of keys) for (const method of ['get', 'set']) source = source.replaceAll(new RegExp(`\\bstorage\\.${method}\\((?=${key.replace(/[()]/g, '\\$&')})`, 'g'), `personalRecords.${method}(`);
const edit = (before, after) => {
  if (source.includes(after)) return;
  if (!source.includes(before)) throw Error(`Personal record marker missing: ${before}`);
  source = source.replaceAll(before, after);
};
edit("const parsed = JSON.parse(storage.get(key, 'null'));\n      if (positioningRecordMatchesEvent", "const parsed = JSON.parse(personalRecords.get(key, 'null'));\n      if (positioningRecordMatchesEvent");
edit("storage.get(searchKey, 'null')", "personalRecords.get(searchKey, 'null')");
edit("storage.set(searchKey, '')", "personalRecords.set(searchKey, '')");
for (const name of ['saveNearbyPlacesOrigin', 'loadNearbyPlacesOrigin', 'loadFreshNearbyCurrentGeo']) edit(`${name}(storage`, `${name}(personalRecords`);
if (!/import \{[^}]*\bpersonalRecords\b[^}]*\} from '@\/lib\/confirmedAccount'/.test(source)) throw Error('Personal records import missing');
fs.writeFileSync(path, source);
