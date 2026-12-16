import {createRequire} from 'node:module';
const {expect}=createRequire(import.meta.url)('playwright/test');
const specs=[];
function test(name,fn){specs.push({name,fn})}
export {test,expect,specs};
