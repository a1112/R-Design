// Workspace-only import mappings, no package changes.
import {registerHooks} from 'node:module';
import {existsSync} from 'node:fs';
const shim = file=>({shortCircuit:true,url:new URL(file,import.meta.url).href});
registerHooks({resolve(specifier,ctx,next){
  if(specifier==='vitest') return shim('test-adapter.mjs');
  if(specifier==='@playwright/test'&&ctx.parentURL?.endsWith('/tests/team-e2e/team-flow.spec.ts'))return shim('pw-adapter.mjs');
  if(specifier==='express' && process.env.RD_HTTP_ADAPTER==='1')return shim('http-adapter.mjs');
  if(specifier.startsWith('.') && ctx.parentURL?.startsWith('file:')){
    const ts=new URL(specifier.replace(/\.js$/,'')+'.ts',ctx.parentURL);
    if(existsSync(ts)) return {shortCircuit:true,url:ts.href};
  }
  return next(specifier,ctx);
}});
