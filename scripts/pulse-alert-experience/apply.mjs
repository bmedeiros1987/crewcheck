import fs from 'node:fs';
const path = 'client/src/pages/Home.tsx';
let home = fs.readFileSync(path, 'utf8');
const start = home.indexOf('function Brand('), end = home.indexOf('\nfunction complianceAlertSignature(', start);
if (start < 0 || end < 0) throw new Error('Pulse experience: header anchor missing');
let brand = home.slice(start, end);
if (!brand.includes('global = false')) {
 brand = brand.replace('pulse = false, backLabel }', 'pulse = false, backLabel, global = false }').replace('backLabel?: string }', 'backLabel?: string; global?: boolean }');
 brand = brand.replace(/\) \{\n/, ') {\n  if (!global && !pulse) return null;\n');
}
brand = brand.replace('{pulse ? <CrewCheckPulse compact fallback={lockup}/> : lockup}', '<div className="cc-brand-and-notice">{lockup}<CrewCheckPulse compact/></div>');
if (!brand.includes('cc-brand-and-notice')) throw new Error('Pulse experience: preserved brand lockup anchor missing');
if (!brand.includes('if (!global && !pulse) return null;')) throw new Error('Pulse experience: global header guard missing');
brand = brand.replace("aria-label={back ? backLabel || 'Voltar ao FlightDeck' : 'Menu'}", "aria-label={back ? backLabel || alertText().back : alertText().menu}");
// Keep Back everywhere and Menu as a fallback. The frame only hides the mobile
// Menu when the already-existing footer Menu is actually reachable.
if (!brand.includes('data-header-navigation=')) {
 const anchor = '<button className="cz-menu-btn"';
 if (!brand.includes(anchor)) throw new Error('Pulse experience: header navigation control missing');
 brand = brand.replace(anchor, '<button data-header-navigation={back ? "back" : "menu"} className="cz-menu-btn"');
}
// Canonical preparation rebuilds Brand upstream: reapply the owned header behavior here.
if (!brand.includes('brandMark fallback={<CrewCheckMark/>}')) brand = brand.replace('<CrewCheckMark/>', '<CrewCheckPulse compact brandMark fallback={<CrewCheckMark/>}/>');
if (!brand.includes('brandMark fallback={<CrewCheckMark/>}')) throw new Error('Pulse experience: notification mark anchor missing');
const legacyBack = "(() => window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'cockpit' })))";
const financialBack = "(() => { if (['perdiem','salary'].includes(new URLSearchParams(location.search).get('view') || '') && history.state?.ccEnteredFromConcierge) history.back(); else window.dispatchEvent(new CustomEvent('crewcheck:set-view', { detail: 'cockpit' })); })";
if (brand.includes(legacyBack)) brand = brand.replace(legacyBack, financialBack);
else if (!brand.includes(financialBack)) throw new Error('Pulse experience: financial return anchor missing');
home = home.slice(0,start) + brand + home.slice(end);
const legacyStart=home.indexOf('function Alerts('), legacyEnd=home.indexOf('function ReviewedAlerts(',legacyStart);
if(legacyStart>=0&&legacyEnd>legacyStart)home=home.slice(0,legacyStart)+home.slice(legacyEnd);
const dispositionStart=home.indexOf('type ComplianceAlertDisposition ='), dispositionEnd=home.indexOf('function analyzeSafe(',dispositionStart);
if(dispositionStart>=0&&dispositionEnd>dispositionStart)home=home.slice(0,dispositionStart)+home.slice(dispositionEnd);
// Earlier legacy preparation rebuilds the navigation. Preserve its portal, items
// and menu coverage, but never treat opening the view as explicit review.
const navStart=home.indexOf('function BottomNav('), navEnd=home.indexOf('function KpiCard(',navStart);
if(navStart<0||navEnd<0)throw new Error('Pulse experience: review-aware navigation anchor missing');
let bottomNav=home.slice(navStart,navEnd);
if (!bottomNav.includes('data-crewcheck-menu-trigger=')) {
 const anchor = '<button key={v}';
 if (!bottomNav.includes(anchor) || !bottomNav.includes('const isMenu =')) throw new Error('Pulse experience: existing bottom Menu control missing');
 bottomNav = bottomNav.replace(anchor, '<button data-crewcheck-menu-trigger={isMenu ? "true" : undefined} key={v}');
}
// Keep the current destination exposed to assistive technology after legacy replay.
if (!bottomNav.includes('aria-current={active ?')) {
 const anchor = "className={active ? 'active' : ''} onClick=";
 if (!bottomNav.includes(anchor)) throw new Error('Pulse experience: active navigation anchor missing');
 bottomNav = bottomNav.replace(anchor, "className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} onClick=");
}
if(bottomNav.includes('const currentSignature =')) {
 const seenStart=bottomNav.indexOf('  const currentSignature ='), itemsStart=bottomNav.indexOf('  const items:',seenStart);
 if(itemsStart<0)throw new Error('Pulse experience: navigation items anchor missing');
 bottomNav=bottomNav.slice(0,seenStart)+'  const visibleAlertCount = alertCount;\n'+bottomNav.slice(itemsStart);
 bottomNav=bottomNav.replace("if (v === 'alerts') markAlertsRead(); ",'');
}
if(!bottomNav.includes('const visibleAlertCount = alertCount;')||/markAlertsRead|seenSignature/.test(bottomNav))throw new Error('Pulse experience: navigation must require explicit review');
home=home.slice(0,navStart)+bottomNav+home.slice(navEnd);
// The shipping roster surface replaces the legacy Home Roster during preparation.
if (!home.includes('<RosterLaunchView events={rosterEvents} roster={bundle.roster}')) {
 if (!home.includes('<RosterLaunchView events={rosterEvents}')) throw new Error('Pulse experience: shipping roster context anchor missing');
 home=home.replace('<RosterLaunchView events={rosterEvents}', '<RosterLaunchView events={rosterEvents} roster={bundle.roster}');
}
// The list layout marks the days of critical alerts the crew member has not reviewed yet:
// same source, review identity and account ownership as the Alerts notice and badge.
if (!home.includes('alertDays={')) {
 home=home.replace('<RosterLaunchView events={rosterEvents} roster={bundle.roster}', '<RosterLaunchView events={rosterEvents} roster={bundle.roster} alertDays={alertRosterOwned(bundle.roster) ? criticalAlertDays(actionableComplianceAlerts(reviewableCompliance(compliance, bundle.roster))) : undefined}');
}
fs.writeFileSync(path, home);
const cssPath='client/src/styles/ipad-header-recovery.css';
const marker='/* Single integrated Pulse header */';
const css=fs.readFileSync(cssPath,'utf8').split(marker)[0].trimEnd();
fs.writeFileSync(cssPath,css+'\n'+marker+'\n'+fs.readFileSync('client/src/components/pulse/integrated-header.css','utf8'));
console.log('Pulse experience: one header/notice, account-owned review state.');
