// Safe, shared avatar rendering. No email lookup, no external image URLs,
// no browser persistence. Peers receive only consented photos via RLS.
const COLORS = ['#625d79','#476a67','#895e50','#637148','#647d91','#816b43','#745b6b'];
export const validAvatar = value => typeof value === 'string' && value.length >= 40 && value.length <= 88000 &&
  /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value);
export function avatarInitials(name) {
  const parts = String(name || '').trim().split(/\s+/u).filter(Boolean);
  return (parts.slice(0, 2).map(p => [...p][0]).join('') || '?').toLocaleUpperCase();
}
export function avatarColor(key) {
  let n = 0; for (const char of String(key || '?')) n = (Math.imul(n,31) + char.codePointAt(0)) >>> 0;
  return COLORS[n % COLORS.length];
}
export function paintAvatar(node, name, photo, { color = true } = {}) {
  const applyFallback = () => {
    node.textContent = avatarInitials(name);
    if (color) { node.style.background = avatarColor(name); node.style.color = '#fff'; }
  };
  node.setAttribute('aria-hidden','true');
  applyFallback();
  if (validAvatar(photo)) {
    node.style.overflow = 'hidden';
    const image = document.createElement('img');
    image.alt = ''; image.decoding = 'async'; image.referrerPolicy = 'no-referrer';
    image.style.cssText = 'display:block;width:100%;height:100%;object-fit:cover;border-radius:inherit';
    image.addEventListener('error', () => { if (image.parentNode === node) applyFallback(); }, {once:true});
    node.replaceChildren(image); image.src = photo;
  }
  return node;
}
export function communityAvatar(name, cls, photo, options) {
  const node = document.createElement('span'); node.className = cls;
  return paintAvatar(node,name,photo,options);
}
// True only when this project can store profile photos. Links to My profile stay
// hidden until then, so nobody is sent to a page that cannot save anything.
let readyPromise;
export function communityProfilesReady(client) {
  if(gone)return Promise.resolve(false);
  if(!readyPromise) readyPromise=(async()=>{
    try { const {error}=await client.from('community_avatars').select('user_id').limit(1); if(!error)return true; noteMissing(error); } catch {}
    readyPromise=null; return false;
  })();
  return readyPromise;
}
// Until the photo table exists, ask once per page instead of on every message.
// Remembered for a day, so a page without photos doesn't ask at all.
const OFF_KEY='obeytools:photos-off:v1';
let gone=(()=>{try{return Date.now()-Number(localStorage.getItem(OFF_KEY)||0)<86400000}catch{return false}})();
function noteMissing(error){if(['PGRST205','42P01'].includes(error?.code)){gone=true;try{localStorage.setItem(OFF_KEY,String(Date.now()))}catch{}}}
export async function loadAvatarMap(client, ids) {
  const keys = [...new Set(ids.filter(Boolean))], found = new Map();
  if(readyPromise&&!gone)await readyPromise; // the page is already finding out
  if(!keys.length||gone)return found;
  // Photo lookup is optional. Existing Circle feeds work if an older database,
  // offline device or RLS denial returns no photo.
  for(let start=0;start<keys.length;start+=30) {
    try {
      let query = client.from('community_avatars')
        .select('user_id,image_data').in('user_id',keys.slice(start,start+30));
      if(typeof query.abortSignal==='function'&&typeof AbortSignal.timeout==='function')query=query.abortSignal(AbortSignal.timeout(2000));
      const {data,error} = await query;
      if(error)noteMissing(error);
      else for(const row of data||[]) if(keys.includes(row.user_id)&&validAvatar(row.image_data)) found.set(row.user_id,row.image_data);
    } catch { /* initials are the fallback */ }
  }
  return found;
}
