import {createRequire} from 'node:module';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {uiAssets} from './ui-assets.mjs';
import {createTeamApp} from '../../apps/team-server/src/server.ts';
import {specs} from './pw-adapter.mjs';
import '../../tests/team-e2e/team-flow.spec.ts';
const {chromium}=createRequire(import.meta.url)('playwright');
const work=await mkdtemp(join(tmpdir(),'rd-team-browser-')),old=process.cwd(),server=createServer();
const prefix=process.env.RDESIGN_TEAM_E2E_BASE_PATH||'';
if(!['','/r-design'].includes(prefix))throw Error('unexpected prefix');
let service,browser;
try{
 const web=join(work,'web'),dist=join(web,'assets');
 await mkdir(dist,{recursive:true});
 const folder='apps/workbench-web/src/team/';
 const files=await uiAssets({
   'main.js':'apps/review-web/src/main.tsx','base.css':'apps/review-web/src/base.css',
   'team.css':folder+'team.css','TeamWorkspace.js':folder+'TeamWorkspace.tsx','ReviewCanvas.js':folder+'ReviewCanvas.tsx',
   'api.js':folder+'api.ts','import.js':folder+'import.ts','review-board.js':'packages/team-protocol/src/review-board.ts'
 });
 files.set('api.js','import.meta.env = {BASE_URL: '+JSON.stringify(prefix+'/')+'};\n'+files.get('api.js'));
 for(const [name,source] of files)await writeFile(join(dist,name),source);
 await writeFile(join(web,'index.html'),'<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="'+prefix+'/assets/team.css"><link rel="stylesheet" href="'+prefix+'/assets/base.css"></head><body><div id="root"></div><script type="module" src="'+prefix+'/assets/main.js"></script></body></html>');
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const origin='http://127.0.0.1:'+server.address().port;
 const spec=await readFile(new URL('../../tests/team-e2e/team-flow.spec.ts',import.meta.url),'utf8');
 const ownerEmail=spec.match(/^const ownerEmail = '([^']+)';/m)?.[1];
 const ownerPassword=spec.match(/^const ownerPassword = '([^']+)';/m)?.[1];
 if(!ownerEmail?.endsWith('@rdesign.test')||!ownerPassword)throw Error('Missing synthetic owner fixture');
 service=createTeamApp({publicOrigin:origin,basePath:prefix,dataDirectory:join(work,'db'),staticDirectory:web,adminEmail:ownerEmail,adminName:'设计负责人',adminPassword:ownerPassword});
 server.on('request',service.app);
 browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true});
 process.chdir(work);
 if(specs.length!==2)throw Error('Expected both original browser tests');
 const evidence={transport:'Connect test adapter',UI:'Original TeamWorkspace and review-web entry, Playwright Babel + bundled React, installed Lucide SVG data',prefix,chromium:browser.version(),tests:[]};
 for(const {name,fn} of specs){
   const page=await browser.newPage({baseURL:origin,serviceWorkers:'block'});
   page.setDefaultTimeout(10000);
   page.on('pageerror',e=>console.error('page error',e.message));
   page.on('console',m=>{if(m.type()==='error') console.error('page console',m.text().slice(0,180))});
   page.on('response',r=>{if(r.status()>=400)console.error(r.status(),new URL(r.url()).pathname)});
   await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
   try{
    await fn({page,browser},{attach:async(label,{body})=>{evidence[label]=JSON.parse(body.toString())}});
    evidence.tests.push({name,passed:true});evidence.react=await page.evaluate(()=>globalThis.fixtureReactVersion);
   }catch(e){console.error('Browser state:',(await page.locator('body').innerText()).slice(0,300));throw e}
   finally{await page.close()}
 }
 console.log(JSON.stringify(evidence,null,2));
}finally{
 process.chdir(old);await browser?.close();
 if(server.listening)await new Promise(r=>{server.closeAllConnections();server.close(r)});
 service?.close();await rm(work,{recursive:true,force:true});
}
