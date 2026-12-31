// What a phone shows. Lock screens are public, so never the message itself.
export type Due={user_id:string;kind:string;actor:string;circle:string;circle_id:string;root:string;endpoint:string;p256dh:string;auth:string};
const WORDS:Record<string,string>={mention:"mentioned you",reply:"replied to you",thread:"also replied",encourage:"encouraged you",pray:"is praying with you",all:"wrote to everyone"};
export function pushMessage(d:Due){
 const report=d.kind==="report";
 return {title:report?"A message was reported":d.actor+" "+(WORDS[d.kind]||"wrote to you"),body:d.circle,
  // One per conversation: a newer one replaces the last instead of piling up.
  tag:d.kind+":"+d.root,url:report?"/follow-circles.html?circle="+encodeURIComponent(d.circle_id)+"&tab=members":"/daily-sos.html?chat="+encodeURIComponent(d.root)};
}
