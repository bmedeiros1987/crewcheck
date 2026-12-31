import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import semver from 'semver';

// GHSA-rwwr-mcmf-whxp: every real plist copy in the lock is patched and stays out of the app runtime.
const lock=JSON.parse(fs.readFileSync('package-lock.json','utf8'));
const copies=Object.entries(lock.packages).filter(([name,pkg])=>/^node_modules\/(.*\/)?plist(-upstream)?$/.test(name)&&!pkg.link);
assert(copies.length>0,'the native toolchain chain is present');
for(const [name,pkg]of copies){assert(semver.gte(pkg.version,'5.0.1'),name+' remains affected');assert.equal(pkg.dev,true,name+' must stay a dev dependency');}

// Real native-run client and protocol reader; synthetic pair records, no device or socket.
const root=createRequire(import.meta.url),cli=createRequire(root.resolve('@capacitor/cli/package.json')),native=createRequire(cli.resolve('native-run/package.json'));
const {UsbmuxdClient}=native('./dist/ios/lib/client/usbmuxd.js'),{UsbmuxProtocolReader}=native('./dist/ios/lib/protocol/usbmux.js');
const plist=native('plist');
assert.equal(cli.resolve('plist'),native.resolve('plist'),'Capacitor and native-run share the adapter');
const records={
 xml:Buffer.from(plist.build({HostID:'synthetic'})),
 binary:Buffer.from('YnBsaXN0MDDRAQJWSG9zdElEWXN5bnRoZXRpYwgLEgAAAAAAAAEBAAAAAAAAAAMAAAAAAAAAAAAAAAAAAAAc','base64'),
};
for(const [kind,bytes]of Object.entries(records)){
 const client=new UsbmuxdClient({}),body=Buffer.from(plist.build({PairRecordData:bytes}));
 client.protocolClient.sendMessage=async()=>new UsbmuxProtocolReader(()=>{}).parseBody(body);
 assert.equal((await client.readPairRecord('synthetic')).HostID,'synthetic',kind+' pair record');
}
const when=new Date('2026-01-02T03:04:05Z');
const parsed=plist.parse(plist.build({when,on:true,n:7,list:['a',{data:Buffer.from('qa')}]}));
assert(parsed.when instanceof Date&&parsed.when.getTime()===when.getTime());
assert(Buffer.isBuffer(parsed.list[1].data)&&parsed.list[1].data.toString()==='qa','nested data is a Buffer');
assert.deepEqual([parsed.on,parsed.n,parsed.list[0]],[true,7,'a']);
// 40 layers that each reference the next one twice: linear work, not 2^40 visits.
const layers=40,objects=[...Array(layers)].map((_,i)=>Buffer.from([0xa2,i+1,i+1]));objects.push(Buffer.from([0x42,0x71,0x61]));
const header=Buffer.from('bplist00'),table=Buffer.from(objects.map((_,i)=>8+i*3)),trailer=Buffer.alloc(32);
trailer[6]=1;trailer[7]=1;trailer[15]=objects.length;trailer[31]=8+objects.length*3;
const probe=spawnSync(process.execPath,['-e',`let v=require(process.argv[1]).parse(Buffer.from(process.argv[2],'base64'));for(let i=0;i<${layers};i++)v=v[1];if(!Buffer.isBuffer(v)||v.toString()!=='qa')process.exit(3)`,native.resolve('plist'),Buffer.concat([header,...objects,table,trailer]).toString('base64')],{timeout:20000,encoding:'utf8'});
assert.equal(probe.status,0,'shared binary objects stay linear: '+(probe.error?.code||probe.stderr));
console.log('PASS patched plist copies and XML/binary pair records through the real native-run reader');
