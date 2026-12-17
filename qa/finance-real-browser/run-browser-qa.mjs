import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {randomBytes, randomUUID, scryptSync, createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {mkdirSync, readFileSync, realpathSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import vm from 'node:vm';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {mock} from 'node:test';

const scratch = path.dirname(fileURLToPath(import.meta.url));
const repo = realpathSync(path.join(scratch, 'prepared'));
const schema = 'crewcheck_financial_test_fixture';
const require = createRequire(path.join(repo,'package.json'));
const ts = require('typescript');
const distDir = path.join(scratch, 'dist');
assert(statSync(path.join(distDir,'index.html')).isFile(), 'Build the preserved app first');
const source = JSON.parse(readFileSync(path.join(scratch, 'source.json'), 'utf8'));
const publicIds = {A:'CC-AAAA-AAAA', B:'CC-BBBB-BBBB', C:'CC-CCCC-CCCC', D:'CC-DDDD-DDDD'};
const owners = Object.fromEntries(Object.keys(publicIds).map(label=>[label,'fixture-'+label.toLowerCase()+'@example.invalid']));
const fixtureHost = 'mysql-session-fixture.invalid';
const image = 'sha256:0f1a0ccadda3a1734d1db557e203ec58621d56fa248525016e85fe4f631311ec';
const container = 'cc-finance-qa-' + process.pid;
const socketDir = path.join(scratch, 'socket-' + process.pid);
const socketPath = path.join(socketDir, 'mysqld.sock');
const url = file => pathToFileURL(path.join(repo, file)).href;
const nativeDbPath = url('node_modules/mysql2/promise.js');
const {default: nativeMysql} = await import(nativeDbPath);
const docker = args => execFileSync('docker', ['--host','unix:///var/run/docker.sock',...args], {
  env: localEnv, encoding: 'utf8', maxBuffer: 1024 * 1024, stdio:['ignore','pipe','pipe'],
});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const hashes = () => Object.fromEntries(readFileSync(path.join(scratch,'prepared-sha256.txt'),'utf8').trim().split('\n')
  .map(line=>line.split('  ')[1]).map(file => [file,createHash('sha256').update(readFileSync(path.join(repo,file))).digest('hex')]));
const preparedHashesBefore = hashes();
let db, server, started = false, transportCalls = 0, tlsCalls = 0, externalFetches = 0, loopbackOrigin;
const observations=[], inFlight=new Set();
let httpRequests=0;
const localEnv=Object.fromEntries(['PATH','HOME','TZ','XDG_CONFIG_HOME','XDG_CACHE_HOME']
  .filter(name=>process.env[name]).map(name=>[name,process.env[name]]));
const bodyReads = {active:0, detail:0, mismatches:0};
// Match the exact preimage used by openActiveRoster. Do not sort or rewrite
// JSON on the way back from MySQL, even if key ordering changed.
function checkBody(roster, checksum) {
  const {year,month,crewId,days} = roster;
  return createHash('sha256').update(JSON.stringify({year,month,crewId,days})).digest('hex')===checksum;
}
const report = {bodyReads, sourceSha: source.sourceSha, rawTree: source.rawTree, fixture:'disposable UI, auth and roster storage only'};
const api = {
  '/api/auth/config':'GET', '/api/auth/login':'POST', '/api/auth/me':'GET',
  '/api/platform/profile':'GET', '/api/platform/terms/current':'GET', '/api/platform/database/health':'GET', '/api/db/status':'GET',
  '/api/platform/rosters/sync':'POST', '/api/platform/rosters/active':'GET', '/api/rosters/active':'GET'
};
function allowed(route, method) {
  if(route === '/api/rosters') return method==='GET'||method==='POST';
  return api[route]===method || (method==='GET' && /^\/api\/rosters\/[a-f0-9-]{36}$/i.test(route));
}
function sendJson(res,status,body) {
  res.writeHead(status, {'content-type':'application/json','cache-control':'no-store'});
  res.end(JSON.stringify(body));
}

const staticPath = path.join(repo, 'server.mjs');
const staticAst = ts.createSourceFile(staticPath, readFileSync(staticPath,'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const handlers = staticAst.statements.filter(node=>ts.isFunctionDeclaration(node) && node.name?.text==='serveStatic');
assert.equal(handlers.length,1);
const {guardStaticHtml} = await import(url('server/static-html-guard.mjs'));
const staticContext = vm.createContext({guardStaticHtml, fs, path, Buffer, distDir, sendJson});
vm.runInContext(handlers[0].getText(staticAst)+'\nglobalThis.respond=serveStatic;', staticContext);
function extract(ast,name) {
  const nodes = ast.statements.filter(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  assert.equal(nodes.length,1,name);
  return nodes[0].getText(ast);
}
// Independent control: the exact normalization and SHA inputs of the prior
// writer, never an alternative acceptance path. No client headers or PDF data.
function priorWriter() {
  const prior = ts.createSourceFile('prior-platform.mjs', readFileSync(path.join(scratch,'prior-platform.mjs'),'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const current = ts.createSourceFile('current-platform.mjs',readFileSync(path.join(repo,'server/platform.mjs'),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  const functions = ['sanitizeRoster','rosterFingerprint','sha256'].map(name => {
    const text = extract(prior,name);
    assert.equal(text, extract(current,name));
    return text;
  });
  return vm.runInNewContext(functions.join('\n') + '\n({sanitizeRoster,rosterFingerprint})', {crypto:{createHash}});
}
const prior = priorWriter();
const rosterSql = "SELECT owner_email,roster_key,id,active,fingerprint,roster,CAST(roster AS CHAR CHARACTER SET utf8mb4) AS stored_text,JSON_LENGTH(roster,'$.days') n FROM crewcheck_platform_rosters ORDER BY owner_email,roster_key";

// SQL-only control after browser acceptance. No admin account, HTTP route,
// real token or legacy dataset. The synthetic plan is private to this call.
function legacyWriter() {
  const file=path.join(repo,'server/v139/auth.mjs');
  const ast=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  const functions=['legacySha256','legacySanitizeRoster','legacyDeriveRosterKey','legacyRosterFingerprint',
    'classifyLegacyRoster','sanitizedPlanRosters','legacyRosterRecoveryPlanSignature','legacyAuditErrorCode',
    'legacyRosterRecoveryExecute'].map(name=>extract(ast,name));
  const request={method:'POST'};
  const entries=[];
  const logSql='SELECT owner_email,roster_key,legacy_roster_id,current_roster_id,status FROM crewcheck_platform_roster_recovery_log';
  // Only the second readback is changed in memory. All SQL, transaction
  // boundaries and releases go to the real disposable connection.
  const fault={inserted:0,logged:0,injected:0,rollbacks:0,commits:0};
  const faultPool={getConnection:async()=>{
    const connection=await db.getConnection();
    return {
      beginTransaction:()=>connection.beginTransaction(),
      commit:async()=>{await connection.commit();fault.commits++;},
      rollback:async()=>{await connection.rollback();fault.rollbacks++;},
      release:()=>connection.release(),
      query:async(sql,params)=>{
        const result=await connection.query(sql,params);
        if(sql.startsWith('INSERT INTO crewcheck_platform_rosters('))fault.inserted++;
        if(sql.startsWith('INSERT INTO crewcheck_platform_roster_recovery_log('))fault.logged++;
        if(sql.startsWith('SELECT roster, fingerprint, active FROM crewcheck_platform_rosters') &&
           params[1]===owners.A && params[2]===entries[1].rosterKeyValue){
          const [rows,fields]=result;
          assert.equal(rows.length,1);
          const stored=typeof rows[0].roster==='string'?JSON.parse(rows[0].roster):rows[0].roster;
          assert.ok(stored.days.length && checkBody(stored,rows[0].fingerprint));
          fault.injected++;
          return [[{...rows[0],roster:{...stored,days:[]}}],fields];
        }
        return result;
      },
    };
  }};
  const scope={
    crypto:{createHash,randomUUID},isDeepStrictEqual,
    requestToken:req=>req,verifyJwt:req=>req===request?{admin:true,email:'fixture-only@example.invalid'}:null,
    safeEmail:value=>value,readBody:()=>({email:owners.A,confirmationToken:'fixture-plan'}),
    sendJson:(_,status,body)=>({status,body}),
    legacyRosterRecoveryPlan:(pool,email)=>{
      assert.ok(pool===db || pool===faultPool);
      assert.equal(email,owners.A);
      return {blocked:false,rosters:entries};
    },
    legacyRosterRecoveryTokenValid:(marker,email,signature)=>marker==='fixture-plan' && email===owners.A
      && signature===writer.legacyRosterRecoveryPlanSignature(entries),
  };
  // Use the same JS realm as mysql2 for strict object prototype comparisons.
  const compile=vm.compileFunction(functions.join('\n')+
    '\nreturn {classifyLegacyRoster,legacyRosterRecoveryPlanSignature,legacyRosterRecoveryExecute}',Object.keys(scope));
  const writer=compile(...Object.values(scope));
  assert.equal(typeof writer.legacyRosterRecoveryExecute,'function');
  return async originalRows=>{
    for(const month of [4,5]){
      const date='2031-0'+month+'-07';
      // One day is already sanitized but ordered differently from MySQL.
      // The other additionally requires legacy defaults and raw text removal.
      const day=month===4?{type:'REST',date,rawText:'',legs:[]}:{type:'REST',date,rawText:'fixture'};
      const row={id:'fixture-2031-0'+month,period_year:2031,period_month:month,roster_json:JSON.stringify({days:[day]})};
      const entry=await writer.classifyLegacyRoster(db,{row,ordinal:month-3,ownerEmail:owners.A});
      assert.equal(entry.status,'recoverable');
      entries.push(entry);
    }
    const rejected=await writer.legacyRosterRecoveryExecute(request,{},faultPool);
    assert.equal(rejected.status,200);
    assert.equal(rejected.body.ok,false);
    assert.equal(rejected.body.executed,false);
    assert.equal(rejected.body.recoveredCount,0);
    assert.deepEqual(fault,{inserted:2,logged:1,injected:1,rollbacks:1,commits:0});
    assert.deepEqual((await db.query(rosterSql))[0],originalRows);
    assert.deepEqual((await db.query(logSql))[0],[]);
    const {status,body}=await writer.legacyRosterRecoveryExecute(request,{},db);
    assert.equal(status,200);
    assert.ok(body.ok && body.executed);
    assert.equal(body.recoveredCount,2);
    const [all]=await db.query(rosterSql);
    const [logs]=await db.query(logSql);
    assert.equal(all.length,7);
    assert.equal(logs.length,2);
    assert.deepEqual(all.filter(row=>originalRows.some(old=>old.id===row.id)),originalRows);
    for(const entry of entries){
      const log=logs.find(r=>r.legacy_roster_id===entry.row.id);
      assert.equal(log.status,'recovered');
      assert.equal(log.owner_email,owners.A);
      assert.equal(log.roster_key,entry.rosterKeyValue);
      const row=all.find(r=>r.id===log.current_roster_id);
      assert.equal(row.owner_email,owners.A);
      assert.equal(row.roster_key,entry.rosterKeyValue);
      assert.equal(row.active,0);
      const stored=JSON.parse(row.stored_text);
      const sanitized=JSON.parse(JSON.stringify(prior.sanitizeRoster(entry.rosterForConversion)));
      assert.deepEqual(stored,sanitized);
      assert.equal(JSON.stringify(typeof row.roster==='string'?JSON.parse(row.roster):row.roster),JSON.stringify(stored));
      assert.ok(checkBody(stored,row.fingerprint));
      assert.notEqual(row.fingerprint,prior.rosterFingerprint(entry.rosterForConversion));
      assert.notEqual(row.fingerprint,prior.rosterFingerprint(sanitized));
    }
    return {rollbackControl:fault,inactive:2,verifiedFingerprints:2,logs:logs.length,originalRowsUnchanged:originalRows.length,total:all.length};
  };
}
const verifyLegacy=legacyWriter();
const ddl=[];
for (const file of ['migrations/20260715_003_aiven_mysql_full_platform.sql', 'migrations/20260715_005_v139_recovery_bids_crewlock.sql',
  'migrations/20260816_018_p0_legacy_roster_recovery_log.sql']) {
  const migration = readFileSync(path.join(repo, file), 'utf8');
  const statements = migration.match(/CREATE TABLE IF NOT EXISTS \w+\s*\([\s\S]*?ENGINE=InnoDB[^;]*;/g);
  assert(statements?.length, 'canonical disposable DDL');
  ddl.push(...statements);
}
for (const table of ['profiles','accounts','rosters','stays','hotel_rules','roster_recovery_log']) {
  assert.ok(ddl.some(sql=>sql.startsWith('CREATE TABLE IF NOT EXISTS crewcheck_platform_'+table+' ')),table);
}
assert.equal(typeof staticContext.respond,'function');
assert.equal(typeof mock.module,'function');
if(process.argv[2]==='--check-code'){
  // This does not launch MySQL, start a server, or stand in for browser results.
  assert.equal(process.argv.length,3);
  console.log('Validated static and legacy writer extraction and DDL selection:',ddl.length);
  process.exit(0);
}
assert.deepEqual(process.argv.slice(2),['--run']);
const originalFetch = globalThis.fetch;
const originalConnect = net.Socket.prototype.connect;
globalThis.fetch = () => {externalFetches++; throw Error('No outbound network in finance fixture');};
try {
  mkdirSync(socketDir, {mode: 0o700});
  docker(['run', '--detach', '--rm', '--pull=never', '--name', container, '--network', 'none', '--user',
    String(process.getuid()) + ':' + String(process.getgid()), '--tmpfs',
    '/var/lib/mysql:rw,nosuid,uid=' + process.getuid() + ',gid=' + process.getgid() + ',size=512m',
    '--mount', 'type=bind,src=' + socketDir + ',dst=/qa', '-e', 'MYSQL_ALLOW_EMPTY_PASSWORD=yes',
    image, '--skip-networking', '--mysqlx=OFF', '--socket=/qa/mysqld.sock',
    '--innodb-buffer-pool-size=64M', '--performance-schema=OFF']);
  started = true;
  const inspected = JSON.parse(docker(['inspect', container]))[0];
  assert.equal(inspected.HostConfig.NetworkMode, 'none');
  assert.equal(Object.keys(inspected.HostConfig.PortBindings || {}).length, 0);
  assert.equal(inspected.Mounts.some(m => m.Type === 'volume'), false);
  let setup;
  for (let attempt = 0; attempt < 240 && !setup; attempt++) {
    try {
      const logs = docker(['logs', container]);
      assert(logs.includes('MySQL init process done. Ready for start up.'));
      assert(statSync(socketPath).isSocket());
      setup = await nativeMysql.createConnection({socketPath, user: 'root', connectTimeout: 500});
    }
    catch { await pause(250); }
  }
  assert(setup, 'private MySQL socket ready');
  try { await setup.query('CREATE DATABASE ' + schema); } finally { await setup.end(); }
  db = nativeMysql.createPool({socketPath, user: 'root', database: schema, connectionLimit: 5, dateStrings: true, decimalNumbers: true});
  const [[identity]] = await db.query('SELECT DATABASE() db,@@skip_networking isolated,VERSION() version');
  assert.equal(identity.db, schema); assert.equal(identity.isolated, 1); assert.match(identity.version, /^8\.4\./);
  report.mysql = {version: identity.version, networkNone: true, skipNetworking: true, publishedPorts: 0};
  for (const statement of ddl) await db.query(statement);
  const passwords = {};
  for (const [label, email] of Object.entries(owners)) {
    const password = passwords[label] = randomBytes(24).toString('base64url');
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 64).toString('hex');
    await db.query('INSERT INTO crewcheck_platform_profiles(email,public_id,display_name) VALUES(?,?,?)',
      [email, publicIds[label], 'SYNTHETIC SESSION ' + label]);
    await db.query('INSERT INTO crewcheck_platform_accounts(email,password_hash,password_salt,must_change_password) VALUES(?,?,?,0)', [email, hash, salt]);
  }
  assert.equal((await db.query('SELECT COUNT(*) n FROM crewcheck_platform_rosters'))[0][0].n,0);
  // Only the socket adapter and the host assertion change in memory. The
  // application's actual auth, storage and GET/POST handlers run unmodified.
  process.env.DATABASE_URL = 'mysql://synthetic:unused@' + fixtureHost + ':3306/' + schema;
  delete process.env.CREWCHECK_DATABASE_URL; delete process.env.MYSQL_URL; delete process.env.CREWCHECK_TEST_ACCOUNT_PASSWORD;
  process.env.CREWCHECK_AUTH_SECRET = randomBytes(32).toString('base64url');
  process.env.CREWCHECK_AUTH_REQUIRED = 'true';
  process.env.CREWCHECK_ADMIN_EMAILS = 'no-admin@example.invalid';
  process.env.CREWCHECK_ADMIN_EMAIL = 'no-admin@example.invalid';
  const fixtureTls = (host, port) => {
    assert.equal(host, fixtureHost); assert.equal(port, 3306); tlsCalls++; return {localFixtureMarker: true};
  };
  const localPool = options => {
    assert.equal(options.host, fixtureHost); assert.equal(options.database, schema);
    assert.equal(options.ssl.localFixtureMarker, true); transportCalls++; return db;
  };
  mock.module(url('server/mysql-verified-tls.mjs'), {namedExports: {verifiedMysqlTls: fixtureTls}});
  mock.module(nativeDbPath, {defaultExport: {createPool: localPool}, namedExports: {createPool: localPool}});
  net.Socket.prototype.connect = function (...args) {
    const value = args[0];
    const options = Array.isArray(value) ? value[0] : value;
    assert(options && typeof options === 'object' && options.path === socketPath,
      'Node outbound connection must be the disposable MySQL Unix socket');
    return originalConnect.apply(this, args);
  };
  const {handleAuthRoute} = await import(url('server/v139/auth.mjs'));
  const {handlePlatformRoute} = await import(url('server/platform.mjs'));
  server = createServer((req, res) => {
    const target = new URL(req.url, loopbackOrigin);
    if (target.origin !== loopbackOrigin || !['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
      return sendJson(res,403,{ok:false});
    }
    if (req.headers.host !== target.host || (req.headers.origin && req.headers.origin !== loopbackOrigin))
      return sendJson(res,403,{ok:false});
    if (!target.pathname.startsWith('/api/')) {
      if (req.method !== 'GET') return sendJson(res,405,{ok:false});
      return staticContext.respond(req,res,target);
    }
    if (!allowed(target.pathname, req.method)) return sendJson(res,404,{ok:false});
    // Preserve the browser's two concurrent writes. Only the product owns
    // serialization inside the per-owner transaction.
    const work = (async () => {
      httpRequests++;
      if (req.method==='GET' && target.pathname.startsWith('/api/rosters/')) {
        const finish=res.end.bind(res);
        res.end=(chunk,...args)=>{
          if (res.statusCode===200) {
            const result=JSON.parse(String(chunk));
            if (result.data?.roster) {
              bodyReads[target.pathname.endsWith('/active')?'active':'detail']++;
              if (!checkBody(result.data.roster,result.roster?.checksum)) bodyReads.mismatches++;
            }
          }
          return finish(chunk,...args);
        };
      }
      const handled = target.pathname.startsWith('/api/auth/')
        ? await handleAuthRoute(req, res, target) : await handlePlatformRoute(req, res, target);
      assert.equal(handled, true);
      const route = target.pathname.replace(/\/[a-f0-9-]{36}$/i,'/:id');
      observations.push({route,method:req.method,status:res.statusCode});
    })().catch(error => {
      report.handlerError = {name: error.name, code: error.code || 'LOCAL_HANDLER_ERROR'};
      if (!res.headersSent) res.writeHead(500, {'content-type': 'application/json'});
      if (!res.writableEnded) res.end(JSON.stringify({ok: false, code: 'LOCAL_HANDLER_ERROR'}));
    });
    inFlight.add(work);
    work.finally(()=>inFlight.delete(work));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  loopbackOrigin = 'http://127.0.0.1:' + server.address().port;
  const clientResult = await new Promise((resolve, reject) => {
    const child = spawn('python3', [path.join(scratch, 'browser-client.py')], {env:localEnv,stdio: ['pipe', 'pipe', 'pipe']});
    let stdout = '', stderr = '';
    child.stdout.on('data', value => stdout += value);
    child.stderr.on('data', value => stderr += value);
    child.on('error', reject);
    child.on('close', code => {
      report.browserSteps=Array.from(stderr.matchAll(/^BROWSER_PASS ([A-D]_[a-z_]+)$/gm),m=>m[1]);
      if (code !== 0) {
        // Never forward raw tracebacks, cookies, usernames, SQL or passwords to CI.
        const marker = stderr.match(/^CHECK_FAILED [a-zA-Z0-9_-]+ [a-zA-Z0-9_-]+ [0-9]+$/m);
        return reject(Object.assign(Error('browser'),{code:marker?.[0]||'BROWSER_FAILED'}));
      }
      try {resolve(JSON.parse(stdout));}
      catch {reject(Object.assign(Error('browser receipt'),{code:'INVALID_BROWSER_RECEIPT'}));}
    });
    child.stdin.end(JSON.stringify({origin:loopbackOrigin, owners, passwords, publicIds, commit:source.sourceSha}));
  });
  await Promise.all([...inFlight]);
  report.browser=clientResult.browser;
  report.sandbox=clientResult.sandbox;
  report.cases=clientResult.cases;
  const [rows]=await db.query(rosterSql);
  const expected={A:['2026-08','2026-09'],B:['2026-09'],C:['2026-02'],D:['2027-06']};
  report.storageBodyMismatches=rows.filter(r=>!checkBody(typeof r.roster==='string'?JSON.parse(r.roster):r.roster,r.fingerprint)).length;
  assert.equal(rows.length,5);
  const roundtrip = report.roundtrip = {structurallyEqual:0, nativeMatchesText:0, priorDigestMismatch:0, newDigestMatch:0};
  assert.equal(new Set(rows.map(r=>r.id)).size,5);
  for(const [label,keys] of Object.entries(expected)){
    const own=rows.filter(r=>r.owner_email===owners[label]);
    assert.deepEqual(own.map(r=>r.roster_key),keys);
    assert.deepEqual(own.filter(r=>Number(r.active)===1).map(r=>r.roster_key),keys.slice(-1));
    for (const row of own){
      const witness=clientResult.writes[label][row.roster_key];
      assert.equal(row.id,witness.id);
      assert.match(row.fingerprint,/^[0-9a-f]{64}$/);
      assert.equal(row.fingerprint,witness.checksum);
      const body = typeof row.roster==='string' ? JSON.parse(row.roster) : row.roster;
      const fields = ({year,month,crewId,days}) => ({year,month,crewId,days});
      const submitted = clientResult.submitted[label][row.roster_key];
      const original = fields(JSON.parse(JSON.stringify(prior.sanitizeRoster(submitted))));
      // Compare content, including types and array order, before comparing
      // object member order. This is a raw SQL read, independent of HTTP.
      assert.deepEqual(fields(body), original);
      roundtrip.structurallyEqual++;
      assert.equal(JSON.stringify(body), JSON.stringify(JSON.parse(row.stored_text)));
      roundtrip.nativeMatchesText++;
      const oldDigest = prior.rosterFingerprint(original);
      const actualDigest = prior.rosterFingerprint(body);
      if (oldDigest !== actualDigest) {
        assert.notEqual(JSON.stringify(original.days), JSON.stringify(body.days));
        roundtrip.priorDigestMismatch++;
      }
      if (actualDigest === row.fingerprint) roundtrip.newDigestMatch++;
      const records = body.days;
      const [days,entries] = {'2026-08':[31,32],'2026-09':[30,32],'2026-02':[28,28],'2027-06':[30,30]}[row.roster_key];
      // A date can have several roster records, including a rest marker.
      assert.equal(Number(row.n),entries);
      assert.equal(new Set(records.map(day=>day.date)).size,days);
    }
  }
  const count = (route,method) => observations.filter(r=>r.route===route && r.method===method && r.status===200).length;
  assert.equal(count('/api/rosters','POST'),5);
  assert.equal(count('/api/platform/rosters/sync','POST'),5);
  assert.equal(count('/api/auth/login','POST'),7);
  assert.ok(count('/api/rosters','GET')>=3 && count('/api/rosters/:id','GET')>=3);
  assert.equal(observations.some(r=>r.status>=400 && (r.route.includes('rosters')||r.route==='/api/auth/login')),false);
  assert.equal(externalFetches,0);
  assert.ok(transportCalls>0 && tlsCalls>0);
  assert.equal(report.handlerError,undefined);
  assert.deepEqual(hashes(),preparedHashesBefore);
  assert.equal(clientResult.sandbox,true);
  assert.equal(clientResult.completed,true);
  assert.deepEqual(Object.keys(clientResult.cases).sort(),['A','B','C','D']);
  assert.ok(bodyReads.detail>=4);
  assert.equal(bodyReads.mismatches,0);
  assert.equal(report.storageBodyMismatches,0);
  assert.equal(roundtrip.priorDigestMismatch,5);
  assert.equal(roundtrip.newDigestMatch,5);
  report.legacyStorage=await verifyLegacy(rows);
  assert.equal(externalFetches,0);
  assert.deepEqual(hashes(),preparedHashesBefore);
  report.result='PASS';
  report.db={owners:4,rosters:rows.length,verifiedFingerprints:5,activePerAccount:1};
  report.requests={total:httpRequests,login:count('/api/auth/login','POST'),rosterReads:count('/api/rosters/:id','GET')};
} catch (error) {
  report.result='ERROR';
  report.error={name:error.name,code:String(error.code||'QA_FAILED').slice(0,95),line:error.stack?.match(/run-browser-qa\.mjs:(\d+)/)?.[1]};
} finally {
  if(server){await new Promise(resolve=>server.close(resolve)); await Promise.all([...inFlight]);}
  net.Socket.prototype.connect=originalConnect;
  try {if(db)await db.end();}
  finally {
    mock.reset();globalThis.fetch=originalFetch;
    if(started)docker(['rm','--force',container]);
  }
  console.log(JSON.stringify(report));
  if(report.result!=='PASS')process.exitCode=1;
}
