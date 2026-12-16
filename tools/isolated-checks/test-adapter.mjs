// Preserve all original assertions. Use node:test plus preinstalled Playwright expect.
import {test,describe,beforeEach,afterEach} from 'node:test';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {expect} = createRequire(import.meta.url)('playwright/test');
export {describe,beforeEach,afterEach,expect};
export const it=Object.assign((title,fn)=>test(title,()=>fn()),{
  each:cases=>(title,fn)=>cases.forEach((c,i)=>test(title.replace('%s',String(c))+' #'+(i+1),()=>fn(...(Array.isArray(c)?c:[c]))))
});
const stubs = new Map();
export const vi={
  stubGlobal(k,v){if(!stubs.has(k))stubs.set(k,Object.getOwnPropertyDescriptor(globalThis,k));globalThis[k]=v},
  unstubAllGlobals(){for(const [k,d] of stubs) if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];stubs.clear()},
  fn(impl=()=>undefined){
    const queue=[];
    const f=(...args)=>{f.mock.calls.push(args);return (queue.shift()??impl)(...args)};
    f.mock={calls:[]};
    f.mockResolvedValue=v=>{impl=()=>Promise.resolve(v);return f};
    f.mockResolvedValueOnce=v=>{queue.push(()=>Promise.resolve(v));return f};
    f.mockReturnValueOnce=v=>{queue.push(()=>v);return f};
    return f;
  }
};
expect.extend({toHaveBeenCalledOnce(received){const n=received.mock.calls.length;return {pass:n===1,message:()=>`Expected a single call, received ${n}`}}});
expect.extend({toHaveBeenCalledWith(received,...args){
  const pass=received.mock.calls.some(call=>{try{expect(call).toEqual(args);return true}catch{return false}});
  return {pass,message:()=>'no exact matching call in stub'};
}});
expect.extend({
 toHaveBeenCalled(received){return {pass:received.mock.calls.length>0,message:()=>'expected different call presence'}},
 toHaveBeenCalledTimes(received,count){const n=received.mock.calls.length;return {pass:n===count,message:()=>'call count was '+n+', expected '+count}}
});
