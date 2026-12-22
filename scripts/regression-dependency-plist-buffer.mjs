import assert from 'node:assert/strict';
import fs from 'node:fs';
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
console.log('PASS patched plist copies and XML/binary pair records through the real native-run reader');
