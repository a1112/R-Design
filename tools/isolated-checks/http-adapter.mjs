// Tests only, loopback only. Minimal Express surface over preinstalled connect and send.
// No domain logic. Never import this module in an application or run as a public server.
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const connect=require('connect'), send=require('send'), parseUrl=require('parseurl');
function httpAdapter(){
  const app=connect(), baseUse=app.use.bind(app);
  let trust=()=>false;
  app.set=(k,v)=>{if(k==='trust proxy')trust=v;return app};
  app.disable=()=>app;
  baseUse((req,res,next)=>{
    if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))return res.writeHead(403).end();
    if(!req.is){
      Object.defineProperty(req,'path',{get:()=>parseUrl(req).pathname});
      req.is=kind=>req.headers['content-type']?.split(';')[0]===kind;
      req.ip=trust(req.socket.remoteAddress) && req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress;
      res.status=code=>{res.statusCode=code;return res};
      res.set=(key,val)=>{for(const [k,v] of Object.entries(typeof key==='string'?{[key]:val}:key))res.setHeader(k,v);return res};
      res.json=data=>res.set('Content-Type','application/json; charset=utf-8').end(JSON.stringify(data));
      res.cookie=(k,v,opt)=>res.set('Set-Cookie',[k+'='+encodeURIComponent(v),'Path='+opt.path,'Max-Age='+Math.floor(opt.maxAge/1000),opt.httpOnly&&'HttpOnly',opt.sameSite==='strict'&&'SameSite=Strict',opt.secure&&'Secure'].filter(Boolean).join('; '));
      res.clearCookie=(k,opt)=>res.cookie(k,'',{...opt,maxAge:0});
      res.redirect=(code,path)=>res.status(code).set('Location',path).end();
      res.sendFile=(file,opts)=>send(req,file,opts).on('error',e=>res.status(e.statusCode||500).end()).pipe(res);
    }
    next();
  });
  app.use=(path,fn)=>{
    if(typeof path!=='string'){fn=path;path='/'}
    if(fn.length===4||fn.handle)return baseUse(path,fn);
    return baseUse(path,(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next));
  };
  for(const method of ['GET','POST'])app[method.toLowerCase()]=(paths,handler)=>{
    const matches=[paths].flat().map(p=>new RegExp('^'+p.replace('{/*rest}','(?:/.*)?').replace(/:(\w+)/g,'(?<$1>[^/]+)')+'/?$','i'));
    return app.use((req,res,next)=>{
      if(req.method!==method)return next();
      for(const re of matches){const m=re.exec(req.path); if(!m)continue;
        req.params=Object.fromEntries(Object.entries(m.groups||{}).map(([k,v])=>[k,decodeURIComponent(v)]));
        return handler(req,res,next)
      }return next();
    })
  };
  return app;
}
httpAdapter.Router=httpAdapter;
httpAdapter.json=()=>async(req,res,next)=>{
  if(!req.is('application/json'))return next();
  if(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity') return next({type:'encoding.unsupported'});
  const chunks=[];let size=0;
  for await(const bytes of req){size+=bytes.length;if(size>16777216)return next({type:'entity.too.large'});chunks.push(bytes)}
  try{req.body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return next({type:'entity.parse.failed'})}
  return next();
};
httpAdapter.static=(root,opts)=>(req,res,next)=>{
  const stream=send(req,req.path,{root,dotfiles:opts.dotfiles,index:false});
  stream.on('headers',opts.setHeaders);
  stream.on('error',next); stream.pipe(res);
};
export default httpAdapter;
