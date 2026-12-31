// Phone and desktop notifications for this device. Asked for only when someone
// taps the button; turned off again on sign-out (supabase.js).
import {supabase} from './supabase.js';
const native=()=>!!window.ObeyApp?.native;
const supported=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
const ios=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const bytes=s=>Uint8Array.from(atob((s+'='.repeat((4-s.length%4)%4)).replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const current=async()=>(await navigator.serviceWorker.getRegistration('/'))?.pushManager?.getSubscription()??null;
const call=async(name,args)=>{const {data,error}=await supabase.rpc(name,args);if(error)throw error;return data};
// off | on | blocked | install (iPhone: needs the Home Screen first) | none
export async function pushState(){
 if(native())return 'none';
 if(!supported())return ios()&&!navigator.standalone?'install':'none';
 if(!await call('circle_push_key').catch(()=>null))return 'none'; // not set up on the server yet
 if(Notification.permission==='denied')return 'blocked';
 const sub=await current();if(!sub)return 'off';
 // Someone else's session on a shared device: don't keep showing them names.
 if(!await call('circle_push_mine',{p_endpoint:sub.endpoint})){await sub.unsubscribe();return 'off'}
 return 'on';
}
export async function turnOn(){
 if(await Notification.requestPermission()!=='granted')return 'blocked';
 await navigator.serviceWorker.register('/service-worker.js');
 const reg=await navigator.serviceWorker.ready,key=bytes(await call('circle_push_key'));
 await (await reg.pushManager.getSubscription())?.unsubscribe();
 const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key}),j=sub.toJSON();
 try{await call('circle_push_save',{p_endpoint:sub.endpoint,p_p256dh:j.keys.p256dh,p_auth:j.keys.auth})}catch(e){await sub.unsubscribe();throw e}
 return 'on';
}
export async function turnOff(){
 const sub=await current();if(sub){await call('circle_push_remove',{p_endpoint:sub.endpoint}).catch(()=>{});await sub.unsubscribe()}
 return 'off';
}
