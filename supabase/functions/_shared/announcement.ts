// Rise & Shine email design, used by the one-to-one sender and by broadcasts.
export type Job={announcement_id:string;recipient:string;email:string;display_name:string;circle_id:string;
 circle_name:string;subject:string;body:string;button_label:string;button_url:string;token:string};

export const CAMPAIGNS:Record<string,{circle:string;invite:string;page:string;title:string}>={
 fast21:{circle:"853d179d-f43b-4e7b-b803-1d71f7b61211",
  invite:"https://obey.tools/follow-circles.html?invite=8c58288b3b8543a9b4fe158d88c24d2edae8f0741cfe429fb7042aa4b23aa1e9",
  page:"https://obey.tools/21-day-fast",title:"Rise & Shine 2027"}
};
export const esc=(s:string)=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));

// Shared look (matches obey.tools/21-day-fast): charcoal card, sand type, square sand button.
// Email apps won't load web fonts or reliably show images, so it is solid colour and system type.
export const SAND="#cbb894",INK="#e6e3dc",SOFT="#c6c3bb",MUTED="#8f8b83";
export const SANS="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
export const HEAVY="'Arial Black','Archivo Black',Arial,Helvetica,sans-serif";
export const kicker=(t:string)=>'<p style="margin:0 0 14px;font:700 11px/1.4 '+SANS+';letter-spacing:.24em;text-transform:uppercase;color:'+SAND+'">'+esc(t)+"</p>";
export const heading=(t:string)=>'<h1 style="margin:0 0 18px;font:900 25px/1.15 '+HEAVY+';text-transform:uppercase;letter-spacing:-.01em;color:'+SAND+'">'+esc(t)+"</h1>";
export const para=(html:string)=>'<p style="margin:0 0 16px;color:'+INK+'">'+html+"</p>";
export const button=(href:string,label:string)=>'<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr><td bgcolor="'+SAND+'" style="background:'+SAND+';border-radius:2px">'+
 '<a href="'+esc(href)+'" style="display:inline-block;padding:15px 26px;font:800 13px/1 '+SANS+';letter-spacing:.16em;text-transform:uppercase;color:#16140f;text-decoration:none">'+esc(label)+"</a></td></tr></table>";
export function shell(inner:string,footer:string){
 return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>'+
  '<body style="margin:0;padding:0;background:#0e0d0c" bgcolor="#0e0d0c">'+
  '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0e0d0c" style="background:#0e0d0c"><tr><td align="center" style="padding:26px 12px 34px">'+
  '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:0 4px 14px;font:900 14px/1 '+HEAVY+';letter-spacing:.06em;color:#eeece6">OBEY.TOOLS</td></tr>'+
  '<tr><td bgcolor="#161513" style="background:#161513;border:1px solid #4d4537;padding:30px 26px 14px;font:16px/1.6 '+SANS+';color:'+INK+'">'+inner+"</td></tr>"+
  '<tr><td style="padding:16px 4px 0;font:12px/1.6 '+SANS+';color:'+MUTED+'">'+footer+"</td></tr></table></td></tr></table></body></html>";
}

// Body is plain text written by the steward. Blank lines make paragraphs and
// {name} becomes the member's Circle name. No HTML from the database is trusted.
export function render(job:Job){
 const name=(job.display_name||"friend").trim()||"friend";
 const text=job.body.replaceAll("{name}",name);
 const optOut="https://obey.tools/circle-email.html?stop="+job.token;
 // A campaign's emails carry its name; email-only signups never joined the Circle.
 const campaign=Object.values(CAMPAIGNS).find(c=>c.circle===job.circle_id);
 const label=campaign?campaign.title:job.circle_name;
 const why=job.recipient.startsWith("g:")?"you signed up for "+label:"you joined "+job.circle_name;
 const paras=text.split(/\n\s*\n/).map(p=>para(esc(p.trim()).replace(/\n/g,"<br>"))).join("");
 // A campaign subject such as "Rise & Shine, Day 1: we begin together" becomes the heading "Day 1: we begin together".
 const title=campaign&&job.subject.startsWith(campaign.title.replace(/ \d{4}$/,""))?job.subject.slice(campaign.title.replace(/ \d{4}$/,"").length).replace(/^[\s:,·–-]+/,""):"";
 const html=shell(kicker(label)+(title?heading(title):"")+paras+button(job.button_url,job.button_label),
  "You’re getting this because "+esc(why)+' on OBEY.TOOLS. <a style="color:#b9b5ac" href="'+esc(optOut)+'">Stop these reminders</a>.');
 const plain=text+"\n\n"+job.button_label+": "+job.button_url+"\n\nStop these reminders: "+optOut;
 return {html,text:plain,optOut};
}

