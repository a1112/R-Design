// Isolated protocol check. No production bootstrap, shared login, or project execution.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {randomUUID as id, createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp,rm,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createTeamApp} from '../../apps/team-server/src/server.ts';
import {DocumentStore} from '../../packages/document-core/src/index.ts';
import {readReviewBoard} from '../../apps/bridge/src/review-board.ts';
import {Authenticator, requireBridgeRequest} from '../../apps/bridge/src/security.ts';
import {parseEngineeringEvidence} from '../../apps/workbench-web/src/team/import.ts';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=await mkdtemp(join(tmpdir(),'isolated-team-clients-'));
const run=promisify(execFile), team=createServer(), bridge=createServer();
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const bind=async s=>{s.listen(0,'127.0.0.1');await once(s,'listening');return 'http://127.0.0.1:'+s.address().port};
const password='Synthetic-'+id(), mail=u=>u+'@example.test', teamData=join(root,'team');
const report={scope:'Synthetic, loopback. Chromium contexts + independent CLI. Real Team handlers/SQLite and Bridge security + board projection. Connect adapter and isolated Bridge catalog fixture.',errors:{},checks:[]};
const check=(key,test)=>{assert.ok(test,key);report.checks.push(key)};
const forbidden='SYNTHETIC_SOURCE_ONLY_'+id();
const originalFetch=globalThis.fetch;
let service,browser,teamFetches=0;
try{
 const base=await bind(team), bridgeURL=await bind(bridge);
 function mount(){
   if(service){team.off('request',service.app);service.close()}
   service=createTeamApp({publicOrigin:base,basePath:'/design',dataDirectory:teamData,adminEmail:mail('owner'),adminPassword:password});
   team.on('request',service.app);
 }
 mount();
 globalThis.fetch=()=>{teamFetches++;throw Error('Server must not fetch evidence')};
 browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true});
 report.chromium=browser.version();
 const clients={};
 for(const u of ['owner','reviewA','reviewB','viewer']){
   const c=await browser.newContext({serviceWorkers:'block',viewport:u==='viewer'?{width:390,height:844}:{width:720,height:460}});
   await c.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
   const p=await c.newPage();clients[u]=p;
   await p.goto(base+'/design/api/team/health');
 }
 const req=(u,path,body)=>clients[u].evaluate(async({path,body})=>{
   const r=await fetch('/design/api/team'+path,{method:body?'POST':'GET',redirect:'error',credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
   return {status:r.status,data:await r.json()};
 },{path,body});
 async function ok(u,path,body,status=200){const r=await req(u,path,body);assert.equal(r.status,status,path+' '+r.data?.error?.code);return r.data}
 async function denied(key,u,path,body,status,code){const r=await req(u,path,body);assert.equal(r.status,status);assert.equal(r.data.error.code,code);report.errors[key]=[status,code]}
 const login=u=>ok(u,'/auth/login',{email:mail(u),password});
 await login('owner');
 const project=(await ok('owner','/v1/projects',{name:'Synthetic design',operationId:id()},201)).project;
 const projectPath='/projects/'+project.id, path='/v1'+projectPath;
 await denied('anonymous','viewer',path,undefined,401,'UNAUTHENTICATED');
 const setRole=(u,role)=>ok('owner',projectPath+'/members',{email:mail(u),role,operationId:id()});
 for(const u of ['reviewA','reviewB','viewer']){
   await ok('owner','/users',{name:u,email:mail(u),password,operationId:id()},201);await login(u);
   await denied('unassigned-'+u,u,path,undefined,403,'FORBIDDEN');
   await setRole(u,u==='viewer'?'viewer':'reviewer');
 }
 const me=await Promise.all(Object.keys(clients).map(u=>ok(u,'/auth/me')));
 check('four isolated authenticated browser contexts',new Set(me.map(x=>x.user.id)).size===4);
 const page=await browser.newPage({viewport:{width:640,height:360}});
 await page.setContent('<body style="background:#f4f7fb;padding:48px;font:18px sans-serif;color:#213a50"><h1>Design A</h1><p>Sample 01</p><button style="color:#fff;background:#155294;padding:10px 28px">Review</button></body>');
 const image=await page.screenshot(), bounds=await page.locator('button').boundingBox();await page.close();
 const data='data:image/png;base64,'+image.toString('base64');
 const store=await new DocumentStore(join(root,'bridge')).load(sha('synthetic design'));
 const pId=store.project.id,bId=id();
 store.project.snapshots.push({id:bId,kind:'snapshot',status:'frozen',width:640,height:360,image:data,codeRevision:store.project.codeRevision,timestamp:'2026-12-12T00:00:00.000Z',nodes:[{runtimeNodeId:'cta',text:'Review',binding:{text:forbidden},bounds:{x:bounds.x,y:bounds.y,w:bounds.width,h:bounds.height}}]});
 await store.save();
 const catalog={async validate(projectId){assert.equal(projectId,pId);return {dataDirectory:store.directory,summary:{name:'Synthetic'}}}};
 const auth=new Authenticator(),pair=auth.code(pId),device=auth.redeem(pair.code,'fixture');
 assert.throws(()=>auth.redeem(pair.code,'again'),{code:'PAIRING_INVALID'});
 bridge.on('request',async(req,res)=>{
  res.setHeader('content-type','application/json');
  try{
    requireBridgeRequest(req,{port:bridge.address().port});
    const actor=auth.authenticate(req);
    const match=/^\/api\/interop\/v2\/projects\/([^/]+)\/review-boards\/([^/]+)$/.exec(req.url);
    if(req.method!=='GET'||!match)return res.writeHead(404).end('{}');
    auth.assertProject(actor,match[1]);
    res.end(JSON.stringify(await readReviewBoard(catalog,match[1],match[2])));
  }catch(e){res.writeHead(e.status||500).end(JSON.stringify({error:{code:e.code}}))}
 });
 const url=(pid,bid)=>bridgeURL+'/api/interop/v2/projects/'+pid+'/review-boards/'+bid;
 const boardReq=(pid,bid,token)=>originalFetch(url(pid,bid),{redirect:'error',headers:token?{Authorization:'Bearer '+token}:{}});
 async function badBridge(key,pid,bid,token,status,code){const r=await boardReq(pid,bid,token);assert.equal(r.status,status);assert.equal((await r.json()).error.code,code);report.errors[key]=[status,code]}
 await badBridge('unpaired',pId,bId,null,401,'AUTH_REQUIRED');
 await badBridge('wrongBridgeProject',id(),bId,device.token,403,'PROJECT_SCOPE');
 await badBridge('missingBoard',pId,id(),device.token,404,'REVIEW_BOARD_NOT_FOUND');
 const exported=await (await boardReq(pId,bId,device.token)).json();
 const [imported]=parseEngineeringEvidence(exported);
 check('frozen projection strips bindings, preserves one layer',imported.layers.length===1&&!JSON.stringify(exported).includes(forbidden)&&!('binding' in exported.board.layers[0]));
 const cliPath=fileURLToPath(new URL('../../examples/review-consumer.mjs',import.meta.url));
 async function cli(u,...args){
   const {stdout}=await run(process.execPath,[cliPath,...args],{env:{RDESIGN_BRIDGE_TOKEN:device.token,RDESIGN_BRIDGE_URL:bridgeURL,RDESIGN_TEAM_URL:base+'/design',RDESIGN_TEAM_EMAIL:mail(u),RDESIGN_TEAM_PASSWORD:password},timeout:10000});
   return JSON.parse(stdout);
 }
 const board=await cli('viewer','board',pId,bId),operation=id();
 const publish=()=>cli('owner','publish',pId,bId,project.id,operation);
 const published=await publish();
 assert.deepEqual(await publish(),published);
 const {versionId,contentHash}=published;
 const vpath=path+'/versions/'+versionId;
 const v=(await ok('reviewA',vpath)).version;
 const {projectId,title,summary,imageDataUrl,width,height,layers,diff,evidence}=v;
 function normalize(x){return Array.isArray(x)?x.map(normalize):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,normalize(v)])):x}
 const digest=sha(JSON.stringify(normalize({projectId,title,summary,imageDataUrl,width,height,layers,diff,evidence})));
 check('independent version SHA-256 recomputation',digest===contentHash&&digest===v.contentHash);
 check('same PNG digest in Bridge CLI, Team CLI and browser',board.imageSha256===sha(image)&&published.imageSha256===sha(image)&&imageDataUrl===data);
 check('idempotent CLI retry created one version',(await ok('viewer',path)).versions.length===1);
 report.imageSha256=sha(image);report.contentHash=contentHash;report.versionId=versionId;report.projectId=project.id;
 await ok('owner',vpath+'/submit',{operationId:id(),expectedHash:contentHash});
 const decision=()=>({operationId:id(),expectedHash:contentHash,decision:'approved'});
 await denied('ownerSelfReview','owner',vpath+'/decision',decision(),403,'SELF_REVIEW_FORBIDDEN');
 await denied('viewerDecision','viewer',vpath+'/decision',decision(),403,'FORBIDDEN');
 await denied('incorrectHash','reviewA',vpath+'/decision',{...decision(),expectedHash:'0'.repeat(64)},409,'HASH_CONFLICT');
 const attempts=['reviewA','reviewB'].map(u=>({u,body:decision()}));
 const results=await Promise.all(attempts.map(a=>req(a.u,vpath+'/decision',a.body)));
 assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
 const i=results.findIndex(x=>x.status===200), winner=attempts[i];
 assert.equal(results[1-i].data.error.code,'STATE_CONFLICT');
 assert.equal(results[i].data.version.decidedBy.name,winner.u);
 report.race={responses:results.map(x=>x.status),winner:winner.u,loserCode:results[1-i].data.error.code};
 const replay=await ok(winner.u,vpath.replace('/v1','')+'/decision',winner.body);
 assert.deepEqual(replay,results[i].data);
 report.race.audit=(await ok('viewer',path)).activity.filter(x=>x.action==='version.approved').length;
 check('concurrent approvals plus legacy retry leave a single audit event',report.race.audit===1);
 await setRole(winner.u,'viewer');
 await denied('demotedReplay',winner.u,vpath+'/decision',winner.body,403,'FORBIDDEN');
 mount();
 const after=await cli('viewer','read',project.id,versionId);
 check('CLI reads approved evidence after SQLite reopen',after.role==='viewer'&&after.contentHash===contentHash&&after.status==='approved'&&after.imageSha256===sha(image));
 const other=attempts[1-i].u;
 const canary='globalThis['+JSON.stringify(forbidden)+']=true';
 assert(!Object.hasOwn(globalThis,forbidden));
 const v2=(await ok('owner',path+'/versions',{...imported,title:'Version 2',operationId:id(),sourceUrl:'https://synthetic.invalid/no-fetch',sourceFiles:[{content:canary,path:'fixture.ts'}]},201)).version;
 const v2path=path+'/versions/'+v2.id;
 await ok('owner',v2path+'/submit',{operationId:id(),expectedHash:v2.contentHash});
 await ok('owner',path+'/versions',{...imported,title:'Version 3',operationId:id()},201);
 await denied('superseded',other,v2path+'/decision',{...decision(),expectedHash:v2.contentHash},409,'STALE_VERSION');
 check('no source field persisted or returned, no Team fetch',!(JSON.stringify(await ok('viewer',path))).includes(forbidden)&&!('sourceFiles' in v2)&&teamFetches===0);
 auth.revoke(device.deviceId);
 await badBridge('revokedPairing',pId,bId,device.token,401,'AUTH_REQUIRED');
 service.close();
 for(const f of await readdir(teamData))assert.ok(!(await readFile(join(teamData,f))).includes(Buffer.from(forbidden)));
 assert(!Object.hasOwn(globalThis,forbidden));
 const scanned=[];
 for(const folder of ['apps/team-server/src','packages/team-protocol/src']){
   const dir=new URL('../../'+folder+'/',import.meta.url);
   for(const file of (await readdir(dir)).sort().filter(n=>n.endsWith('.ts'))){
     const source=await readFile(new URL(file,dir),'utf8');
     assert(!/\b(?:eval|Function|import)\s*\(|['"](?:node:)?(?:child_process|vm|worker_threads)['"]/.test(source),file);
     scanned.push(folder+'/'+file);
   }
 }
 report.noSource={unknownSourceFields:'ignored; HTTP 201 for otherwise valid evidence',markerAbsentFromSQLite:true,teamFetchCalls:teamFetches,
   teamGlobalCanaryObserved:false,staticCheck:'No direct eval, Function, dynamic import or child_process/vm/worker_threads module strings in these files. No dependency or deployed-system claim.',scanned};
 console.log(JSON.stringify(report,null,2));
}finally{
 globalThis.fetch=originalFetch;
 await browser?.close();
 for(const s of [bridge,team])if(s.listening)await new Promise(resolve=>{s.closeAllConnections();s.close(resolve)});
 service?.close();
 await rm(root,{recursive:true,force:true});
}
