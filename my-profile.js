import {supabase,SUPABASE_URL,SUPABASE_ANON_KEY} from './supabase.js';
import {paintAvatar,validAvatar} from './community-avatars.js';
import {googleProviderEnabled,googleSignIn,mountGoogleSignIn,googleWebAvailable} from './google-profile-auth.js';
const $=id=>document.getElementById(id);
const buttons=['upload','import-google','connect-google','import-gravatar','share','save','remove'];
let currentUser=null, currentPhoto=null, persisted=null, revision=0, busy=false, ready=false;
const show=message=>{$('notice').textContent=message};
const display=()=>currentUser?.user_metadata?.full_name||currentUser?.user_metadata?.name||'My account';
function render(){
  paintAvatar($('preview'),display(),currentPhoto);
  $('photo-status').textContent=currentPhoto
    ? $('share').checked?'Visible to your own Circles after saving.':'Only you can see your photo after saving.'
    : 'Choose a photo or keep your initials.';
  $('save').disabled=busy||!ready||!currentPhoto;
  $('remove').hidden=!persisted;
}
function lock(value){
  busy=value;for(const id of buttons)$(id).disabled=value||!ready;render();
}
// Decode pixels and re-encode: no remote URL, original filename, metadata or SVG
// is stored. Center crop and bounded JPEG keep rows small.
async function squarePhoto(blob){
  if(!/^image\/(jpeg|png|webp|gif)$/.test(blob.type)||blob.size>12*1024*1024)
    throw new Error('Choose a JPEG, PNG, WebP or GIF under 12 MB.');
  const url=URL.createObjectURL(blob);
  try{
    const image=new Image();
    await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('Could not read that image.'));image.src=url});
    if(!image.naturalWidth||!image.naturalHeight)throw new Error('Invalid image.');
    const side=Math.min(image.naturalWidth,image.naturalHeight);
    const canvas=document.createElement('canvas');canvas.width=canvas.height=192;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#ece6da';ctx.fillRect(0,0,192,192);
    ctx.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,192,192);
    for(const quality of [.85,.7,.55,.4]){const result=canvas.toDataURL('image/jpeg',quality);if(validAvatar(result))return result}
    throw new Error('Photo could not be resized.');
  }finally{URL.revokeObjectURL(url)}
}
async function importPhoto(source){
  const userId=currentUser?.id;if(!userId||busy||!ready)return;
  lock(true);show('Looking for your photo…');
  try{
    const {data:{session}}=await supabase.auth.getSession();
    if(!session||session.user.id!==userId)throw new Error('Sign in again before importing.');
    const response=await fetch(SUPABASE_URL+'/functions/v1/community-avatar-import',{
      method:'POST',headers:{apikey:SUPABASE_ANON_KEY,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
      body:JSON.stringify({source}),cache:'no-store'
    });
    if(!response.ok){
      let message='No photo was imported. You can upload one instead.';
      try{const body=await response.json();if(body?.error)message=body.error}catch{}
      throw new Error(message);
    }
    const candidate=await squarePhoto(await response.blob());
    if(currentUser?.id===userId){currentPhoto=candidate;show('Photo ready. Choose whether to share it, then save.')}
  }catch(error){if(currentUser?.id===userId)show(error.message||'Could not import this photo.')}
  finally{if(currentUser?.id===userId)lock(false)}
}
async function load(user){
  const serial=++revision;currentUser=user;currentPhoto=null;persisted=null;ready=false;busy=false;
  $('editor').hidden=true;$('signed-out').hidden=!!user;show('');
  if(!user){mountGoogleSignIn($('google-login'),show);return}
  $('who').textContent=display();$('share').checked=false;
  $('import-google').hidden=!googleWebAvailable()||!user.identities?.some(i=>i.provider==='google');
  $('import-gravatar').hidden=!googleWebAvailable();
  $('connect-google').hidden=true;$('editor').hidden=false;lock(true);
  try {
    const {data,error}=await supabase.from('community_avatars').select('image_data,share_in_circles')
      .eq('user_id',user.id).maybeSingle();
    if(serial!==revision)return;
    if(error)throw error;
    if(data&&validAvatar(data.image_data)){persisted=data;currentPhoto=data.image_data;$('share').checked=data.share_in_circles===true}
    ready=true;
  }catch{if(serial===revision)show('Profile photos are temporarily unavailable. Your other tools still work.')}
  finally{if(serial===revision)lock(false)}
  if(!$('import-google').hidden)return;
  if(await googleProviderEnabled()&&serial===revision&&ready)$('connect-google').hidden=false;
}
$('upload').addEventListener('change',async()=>{
  const file=$('upload').files?.[0];if(!file||busy||!ready)return;const userId=currentUser?.id;
  lock(true);try{const photo=await squarePhoto(file);if(currentUser?.id===userId){currentPhoto=photo;show('Photo ready. Save when you are happy with it.')}}
  catch(error){if(currentUser?.id===userId)show(error.message)}
  finally{$('upload').value='';if(currentUser?.id===userId)lock(false)}
});
$('import-google').addEventListener('click',()=>importPhoto('google'));
$('import-gravatar').addEventListener('click',()=>importPhoto('gravatar'));
$('connect-google').addEventListener('click',async()=>{
  if(!confirm('Link Google to this existing account? Your progress and Circles will stay with this account.'))return;
  lock(true);try{await googleSignIn({link:true})}catch{show('Google linking is not enabled yet. You can upload a photo instead.');lock(false)}
});
$('share').addEventListener('change',render);
$('save').addEventListener('click',async()=>{
  const userId=currentUser?.id, photo=currentPhoto;if(!userId||!validAvatar(photo)||!ready||busy)return;
  const row={user_id:userId,image_data:photo,share_in_circles:$('share').checked,updated_at:new Date().toISOString()};
  lock(true);try{
    const {error}=await supabase.from('community_avatars').upsert(row,{onConflict:'user_id'});if(error)throw error;
    if(currentUser?.id===userId){persisted=row;show('Profile photo saved.')}
  }catch{if(currentUser?.id===userId)show('Photo was not saved. Please try again.')}
  finally{if(currentUser?.id===userId)lock(false)}
});
$('remove').addEventListener('click',async()=>{
  const userId=currentUser?.id;if(!userId||busy||!ready||!confirm('Remove your photo from Obey.Tools?'))return;
  lock(true);try{
    const {error}=await supabase.from('community_avatars').delete().eq('user_id',userId);if(error)throw error;
    if(currentUser?.id===userId){persisted=null;currentPhoto=null;$('share').checked=false;show('Photo removed. Your initials will be shown.')}
  }catch{if(currentUser?.id===userId)show('Photo was not removed. Please try again.')}
  finally{if(currentUser?.id===userId)lock(false)}
});
supabase.auth.onAuthStateChange((_event,session)=>{const user=session?.user||null;if(user?.id!==currentUser?.id||_event==='INITIAL_SESSION')queueMicrotask(()=>load(user))});
