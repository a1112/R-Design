// No downloads, no repository build. Render TSX through the preinstalled Playwright transform,
// React 19 and ReactDOM from its trace viewer, plus the installed Lucide SVG data.
import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import {dirname,join} from 'node:path';
const require=createRequire(import.meta.url),{babelTransform}=require('playwright/lib/transform/babelBundle');
const vendor=join(dirname(require.resolve('playwright-core/package.json')),'lib/vite/traceViewer/assets');
const lucide=require('lucide');
export async function uiAssets(files){
  const out=new Map(), icons=new Set();
  const existing=await readdir(vendor);
  const react=existing.find(f=>f.startsWith('defaultSettingsView-')&&f.endsWith('.js'));
  const urlMatch=existing.find(f=>f.startsWith('urlMatch-')&&f.endsWith('.js'));
  for(const f of [react,urlMatch])out.set(f,await readFile(join(vendor,f),'utf8'));
  out.set('runtime.js','import {D as R,v as Dom,g as jsxFactory} from "./'+react+'";\n'+
  'export const {useState,useEffect,useRef,useCallback,StrictMode,createElement,Fragment,version}=R();\n'+
  'export const {createRoot}=Dom(), {jsx,jsxs}=jsxFactory();globalThis.fixtureReactVersion=version;');
  for(const [name,src] of Object.entries(files)){
    const input=await readFile(new URL('../../'+src,import.meta.url),'utf8');
    if(src.endsWith('.css')){out.set(name,input);continue}
    let code=babelTransform(input,src,true,[],[],'react').code.split('//# sourceMappingURL')[0];
    code=code.replace(/import ['"][^'"]+\.css['"];/g,'')
      .replace(/(from\s+['"])(react(?:-dom\/client|\/jsx-runtime)?)(['"])/g,'$1./runtime.js$3')
      .replace(/import \{([^}]+)\} from ['"]lucide-react['"];/g,(line,names)=>{
          for(const n of names.split(','))icons.add(n.trim());
          return line.replace('lucide-react','./icons.js')})
      .replace(/(from\s+['"])\.[^'"]*\/([a-zA-Z-]+)(\.js)?(['"])/g, '$1./$2.js$4');
    out.set(name,code);
  }
  let svg='import {createElement as h} from "./runtime.js";\nfunction icon(paths){return ({size=24,...props})=>h("svg",{viewBox:"0 0 24 24",width:size,height:size,fill:"none",stroke:"currentColor",strokeWidth:2,...props},...paths.map(([tag,p],i)=>h(tag,{...p,key:i})));}\n';
  for(const name of icons){if(!lucide[name])throw Error('Missing icon '+name);svg+='export const '+name+'=icon('+JSON.stringify(lucide[name])+');\n'}
  out.set('icons.js',svg);
  return out;
}
