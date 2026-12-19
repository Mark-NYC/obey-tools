// Public map data only. Never store signup names, email addresses or ZIP codes.
(() => {
 const KEY='obey.fast21.public-map.v1', RETRY_KEY='obey.fast21.public-map.retry.v1', FRESH_MS=5*60*1000, FAIL_MS=60*1000;
 // Verified Dec 18 roster count, test signups excluded. The two published city
 // dots are supplied separately by the page; no other historical dots are guessed.
 const SEED={signupCount:40,lights:[],asOf:'2026-12-18T20:28:00.000Z',savedAt:Date.parse('2026-12-18T20:28:00.000Z')};
 function clean(data){
  if(!data||!Number.isSafeInteger(data.signupCount)||data.signupCount<0||!Array.isArray(data.lights)||data.lights.length>8192)return null;
  const lights=[];
  for(const entry of data.lights){
   if(!Array.isArray(entry)||entry.length!==2||!Number.isSafeInteger(entry[0])||entry[0]<0||entry[0]>=8192||!Number.isSafeInteger(entry[1])||entry[1]<1)return null;
   lights.push([entry[0],entry[1]]);
  }
  return {signupCount:data.signupCount,lights};
 }
 function read(){
  try{
   const raw=JSON.parse(localStorage.getItem(KEY));
   const safe=clean(raw);
   if(safe&&Number.isFinite(raw.savedAt)&&raw.savedAt>=SEED.savedAt&&raw.savedAt<=Date.now()){
    return {...safe,savedAt:raw.savedAt,asOf:new Date(raw.savedAt).toISOString()};
   }
  }catch{}
  return SEED;
 }
 const show=(data,stale)=>({signupCount:data.signupCount,lights:data.lights,asOf:data.asOf,stale});
 window.FastMapSnapshot={
  read:()=>show(read(),true),
  async load(url){
   const last=read(),now=Date.now();
   if(last!==SEED&&now-last.savedAt<FRESH_MS)return show(last,false);
   try{
    const failed=Number(localStorage.getItem(RETRY_KEY));
    if(Number.isFinite(failed)&&failed>now)return show(last,true);
   }catch{}
   const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),3500);
   try{
    const response=await fetch(url,{signal:ctl.signal});
    const data=response.ok?clean(await response.json()):null;
    if(!data)throw Error('Invalid public lights snapshot');
    const savedAt=Date.now(),snapshot={...data,savedAt,asOf:new Date(savedAt).toISOString()};
    try{localStorage.setItem(KEY,JSON.stringify(snapshot))}catch{}
    try{localStorage.removeItem(RETRY_KEY)}catch{}
    return show(snapshot,false);
   }catch{
    try{localStorage.setItem(RETRY_KEY,String(Date.now()+FAIL_MS))}catch{}
    return show(last,true);
   }finally{clearTimeout(timer)}
  }
 };
})();
