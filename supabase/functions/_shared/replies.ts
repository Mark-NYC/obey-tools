// How many people replied to someone's reflections, for emails that are already
// going out. Never sends anything itself. Counts only: no names or post text.
// The service key bypasses RLS, so people they blocked are left out here.
export async function repliesToYou(db:any,userId:string,circleId:string,from:string,to:string):Promise<number>{
 const {data:mine,error}=await db.from("follow_circle_posts").select("id").eq("circle_id",circleId).eq("author_id",userId).is("parent_id",null).order("created_at",{ascending:false}).limit(100);
 if(error)throw error;
 if(!mine?.length)return 0;
 const [replies,blocks]=await Promise.all([
  db.from("follow_circle_posts").select("author_id").in("parent_id",mine.map((p:any)=>p.id)).neq("author_id",userId).gte("created_at",from).lt("created_at",to).limit(500),
  db.from("follow_circle_blocks").select("blocked_user_id").eq("user_id",userId)]);
 if(replies.error||blocks.error)throw replies.error||blocks.error;
 const blocked=new Set((blocks.data||[]).map((b:any)=>b.blocked_user_id));
 return new Set((replies.data||[]).map((r:any)=>r.author_id).filter((id:string)=>!blocked.has(id))).size;
}
export const repliedLine=(n:number)=>n===1?"1 person replied to you":n+" people replied to you";
