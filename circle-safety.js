// Report a post, or hide a person, from anywhere Circle posts appear.
// Reports go to the Circle's leader. Hiding someone is private to you.
const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};

// Proverbs and Navigators posts have no server-side block filter, so filter here.
export async function hiddenPeople(client,userId){
 const {data,error}=await client.from('follow_circle_blocks').select('blocked_user_id').eq('user_id',userId);
 if(error)throw error;
 return new Set((data||[]).map(row=>row.blocked_user_id));
}

// A report can only point at a Circle post. For other posts, say which one in words.
export function reportReason(reason,context,body){
 const text=reason.trim();
 if(!context)return text.slice(0,500);
 const lead=text.slice(0,300)+' ['+context+': “';
 const room=500-lead.length-2;
 return lead+Array.from(body).slice(0,Math.max(0,Math.floor(room/2))).join('')+'”]';
}

// linkable: the post lives in follow_circle_posts. context: where it was, otherwise.
export function safetyMenu({client,userId,post,linkable=false,context='',say,onHidden}){
 const wrap=node('details');wrap.className='circle-safety';
 const summary=node('summary','•••');summary.setAttribute('aria-label','More actions');
 const report=node('button','Report'),hide=node('button','Hide this person');
 report.type=hide.type='button';
 report.addEventListener('click',async()=>{
  const reason=prompt('Briefly describe the concern (4–500 characters):');
  if(!reason)return;
  if(reason.trim().length<4||reason.length>500)return say('Please describe the concern in 4–500 characters.',true);
  report.disabled=true;
  try{
   const {error}=await client.from('follow_circle_reports').insert({circle_id:post.circle_id,post_id:linkable?post.id:null,reporter_id:userId,reason:reportReason(reason,context,post.body)});
   if(error)throw error;
   wrap.open=false;say('Report submitted.');
  }catch(error){say(error.message,true)}finally{report.disabled=false}
 });
 hide.addEventListener('click',async()=>{
  if(!confirm('Hide this person’s posts from your feed?'))return;
  hide.disabled=true;
  try{
   const {error}=await client.from('follow_circle_blocks').insert({user_id:userId,blocked_user_id:post.author_id});
   if(error&&error.code!=='23505')throw error;
   await onHidden();
  }catch(error){say(error.message,true);hide.disabled=false}
 });
 wrap.append(summary,report,hide);
 return wrap;
}
