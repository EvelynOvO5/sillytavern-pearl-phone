// One rolling phone record per SillyTavern chat. Never post a cached story transcript.
const slots=['pearlPhone1','sealIndependent9','sealLine9'];
const same=(a,b)=>a===b||JSON.stringify(a)===JSON.stringify(b);
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
function digest(text){
 return [17,73,131,257].map((seed,i)=>{
  let n=seed;for(let j=0;j<text.length;j++)n=Math.imul(n^text.charCodeAt(j),[16777619,65599,31,131][i]);
  return (n>>>0).toString(16).padStart(8,'0')
 }).join('')
}
function indexed(array,field){
 const map=new Map(),count=new Map();
 for(const x of array){
  const id=field==='people'||field==='removed'?[x.name,x.world||'']:field==='album32'?x.src:
   x?.id??(x?.time!=null?[x.time,!!x.mine,x.author||'',x.text||'']:x);
  const key=JSON.stringify(id),n=count.get(key)||0;count.set(key,n+1);map.set(key+'#'+n,x)
 }
 return map
}
// Apply only edits relative to this tab's own baseline. Deletion on either side wins.
export function merge35(base,local,remote,field=''){
 if(same(local,base))return remote;
 if(same(remote,base)||same(local,remote))return local;
 if(local===undefined||remote===undefined)return undefined;
 if(object(local)&&object(remote)&&(base===undefined||object(base))){
  const out={};
  for(const k of new Set([...Object.keys(local),...Object.keys(remote)])){
   if(['__proto__','constructor','prototype'].includes(k))continue;
   const value=merge35(base?.[k],local[k],remote[k],k);if(value!==undefined)out[k]=value
  }
  return out
 }
 if(Array.isArray(local)&&Array.isArray(remote)&&['people','removed','posts','log','album32','comments','stickers','history','messages','likes'].includes(field)){
  const a=indexed(base||[],field),l=indexed(local,field),r=indexed(remote,field),out=[];
  for(const key of new Set([...r.keys(),...l.keys()])){
   if(a.has(key)&&(!r.has(key)||!l.has(key)))continue;
   const x=merge35(a.get(key),l.get(key),r.get(key));if(x!==undefined)out.push(x)
  }
  if(field==='log'&&out.every(x=>Number.isFinite(x.time)))out.sort((a,b)=>a.time-b.time);
  if(field==='album32')out.sort((a,b)=>String(b.src).localeCompare(String(a.src)));
  return out
 }
 return local
}
function base64(text){
 const bytes=new TextEncoder().encode(text);let data='';
 for(let i=0;i<bytes.length;i+=16384)data+=String.fromCharCode(...bytes.subarray(i,i+16384));
 return btoa(data)
}
export function vault35({headers,unpack,pack,receive,notify}){
 let current,tail=Promise.resolve();
 const bus=typeof BroadcastChannel==='function'?new BroadcastChannel('sealphone-storage35'):null;
 const enqueue=fn=>{const run=tail.then(fn);tail=run.catch(()=>{});return run};
 const post=(path,body)=>fetch('/api/files/'+path,{method:'POST',headers:headers(),body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
 const pick=(meta,id)=>Object.fromEntries(slots.filter(k=>meta[k]?.id===id).map(k=>[k,meta[k]]));
 const convert=(data,fn)=>Object.fromEntries(Object.entries(data).map(([k,v])=>[k,k==='sealLine9'?v:fn(v)]));
 const merge=(base,local,remote)=>convert(merge35(...[base,local,remote].map(x=>convert(x,unpack))),pack);
 async function read(a){
  const response=await fetch(a.path,{cache:'no-cache',signal:AbortSignal.timeout(15000)});
  if(response.status===404&&!a.known){
   const r=await post('verify',{urls:[a.path]});if(r.ok&&(await r.json())[a.path]===false)return null
  }
  if(!response.ok)throw Error('读取失败 '+response.status);
  const doc=await response.json();
  if(doc.version!==1||doc.id!==a.id||doc.key!==a.key||!object(doc.data)||!doc.rev)throw Error('存档标识不符');
  a.known=true;return doc
 }
 function accept(a,data){
  if(current!==a||same(a.local,data))return true;
  if(!receive(a.id,data))return false;
  a.local=data;return true
 }
 async function commit(a){
  const lock='sealphone:'+a.key;
  const run=async()=>{
   for(let round=0;round<3;round++){
    const head=await read(a),local=a.local;
    const data=!head||head.rev===a.rev?local:merge(a.base,local,head.data);
    const rev=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    const body=JSON.stringify({version:1,key:a.key,id:a.id,rev,data});
    const result=await post('upload',{name:a.name,data:base64(body)});
    if(!result.ok)throw Error('写入失败 '+result.status);
    a.known=true;
    {
     await new Promise(resolve=>setTimeout(resolve,100+Math.random()*120));
     const check=await read(a);if(check.rev!==rev)continue
    }
    if(a.local===local){
     a.dirty=false;
     if(same(local,data)||accept(a,data)){a.base=data;a.rev=rev}
    }else{a.base=local;a.rev=same(local,data)?rev:null}
    bus?.postMessage(a.key);return
   }
   throw Error('其他设备正在写入')
  };
  return navigator.locks?navigator.locks.request(lock,run):run()
 }
 function write(a){
  if(a.queued)return a.queued;
  a.queued=enqueue(async()=>{
   try{
    while(a.dirty)await commit(a);
    a.error=false
   }catch(e){
    a.error=true;notify('手机存档未同步，请勿刷新，稍后重试');console.warn('[sealphone] save',e.name)
   }finally{a.queued=null}
  });return a.queued
 }
 function pull(){
  const a=current;if(!a)return Promise.resolve();
  if(a.dirty)return write(a);
  if(a.reading)return a.reading;
  a.reading=enqueue(async()=>{
   try{
    if(current!==a||a.dirty)return;
    const head=await read(a);a.error=false;
    if(head&&current===a&&!a.dirty&&head.rev!==a.rev&&accept(a,head.data)){
     a.base=head.data;a.rev=head.rev
    }
   }catch(e){if(!a.error)notify('暂时无法读取手机存档，已保留本页记录');a.error=true}
   finally{a.reading=null;a.loading=false}
  });return a.reading
 }
 function enter(id,meta){
  if(!id){current=null;return}
  const key=digest(JSON.stringify([id,meta.integrity||'']));
  if(current?.key===key){pull();return}
  const name='sealphone-'+key+'.txt',base=pick(meta,id);
  current={key,id,name,path:'/user/files/'+name,base,local:base,loading:true};pull()
 }
 function save(id,meta){
  if(!current||current.id!==id)throw Error('手机对话已切换');
  current.local=pick(meta,id);current.dirty=true;return write(current)
 }
 if(bus)bus.onmessage=e=>{if(e.data===current?.key)pull()};
 window.addEventListener('online',pull);window.addEventListener('focus',pull);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)pull()});
 window.addEventListener('beforeunload',e=>{if(current?.dirty){e.preventDefault();e.returnValue=''}});
 // Destructive actions must not rely on stale metadata or a deferred merge.
 async function verified(id){
  const a=current;
  if(!a||a.id!==id||a.loading||a.error||a.dirty)return null;
  const head=await read(a);
  if(current!==a||a.dirty||a.error||!head||head.rev!==a.rev||!same(head.data,a.local))return null;
  return head.data
 }
 return {enter,save,pull,verified,get loading(){return !!current?.loading},get status(){return current?.error?'同步失败 · 请勿刷新':current?.dirty?'正在保存':current?.loading?'读取中':'已就绪'}}
}
