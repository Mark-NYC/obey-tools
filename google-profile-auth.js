import {supabase, SUPABASE_URL, SUPABASE_ANON_KEY} from './supabase.js';

export const googleWebAvailable = () => /^https?:$/.test(location.protocol) && !window.ObeyApp?.native;
let enabledPromise;
export function googleProviderEnabled() {
  if(!googleWebAvailable()) return Promise.resolve(false);
  if(!enabledPromise) enabledPromise=fetch(SUPABASE_URL+'/auth/v1/settings',{
    headers:{apikey:SUPABASE_ANON_KEY},cache:'no-store',credentials:'omit'
  }).then(r=>r.ok?r.json():null).then(d=>d?.external?.google===true).catch(()=>false);
  return enabledPromise;
}
export async function googleSignIn({link=false}={}) {
  const options={redirectTo:location.origin+'/my-profile.html',scopes:'openid email profile'};
  const result=link
    ? await supabase.auth.linkIdentity({provider:'google',options})
    : await supabase.auth.signInWithOAuth({provider:'google',options});
  if(result.error) throw result.error;
}
// The provider may not be configured yet; never offer a broken sign-in option.
export function mountGoogleSignIn(parent,onError) {
  if(!parent || parent.querySelector('[data-community-google]')) return;
  const b=document.createElement('button');b.type='button';b.hidden=true;
  b.dataset.communityGoogle='';b.textContent='Continue with Google';
  b.style.cssText='display:none;width:100%;padding:12px;border:1px solid currentColor;border-radius:10px;background:transparent;color:inherit;font:inherit;font-weight:600;margin:12px 0;cursor:pointer';
  parent.append(b);
  googleProviderEnabled().then(enabled=>{if(enabled){b.hidden=false;b.style.display='block'}});
  b.addEventListener('click',async()=>{
    b.disabled=true;
    try{await googleSignIn()}catch(error){onError?.(error.message||'Google sign-in is not available.');b.disabled=false}
  });
}
