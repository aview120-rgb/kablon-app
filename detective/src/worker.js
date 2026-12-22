import {paidSteps} from './game.js';
import {page as file} from './static.js';
const e=s=>String(s).replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
const json=(o,status=200)=>Response.json(o,{status,headers:{'cache-control':'no-store'}});
const rnd=()=>crypto.randomUUID().replaceAll('-','');
const seller=env=>({name:env.SELLER_NAME||'',id:env.SELLER_ID||'',address:env.SELLER_ADDRESS||'',contact:env.SELLER_CONTACT||''});
// Orders open only when every seller detail that must be disclosed is set.
const isOpen=env=>env.ORDERS_OPEN==='true'&&Object.values(seller(env)).every(Boolean);
const txt=(v,n)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,n):'';
const page=(h,status=200)=>new Response(`<!DOCTYPE html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>הזמנה</title><style>body{font:18px/1.6 Arial;max-width:520px;margin:auto;padding:24px;background:#fff3e6;color:#2b0b10}button,a.b{display:inline-block;font:700 18px Arial;padding:14px 22px;border:0;border-radius:8px;background:#ffcf33;color:#2b0b10;text-decoration:none}</style>${h}`,{status,headers:{'content-type':'text/html;charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer'}});

async function count(env,event){
 await env.DB.prepare('INSERT INTO counts VALUES(?,?,1) ON CONFLICT DO UPDATE SET n=n+1').bind(new Date().toISOString().slice(0,10),event).run();
}
// WhatsApp message to the owner only. An unsent message is retried by the cron job.
async function notify(env,o,origin){
 if(!env.WA_TOKEN||!env.WA_PHONE_ID||!env.OWNER_PHONE)return;
 const g=JSON.parse(o.game);
 const r=await fetch(`https://graph.facebook.com/${env.WA_VERSION}/${env.WA_PHONE_ID}/messages`,{method:'POST',headers:{authorization:`Bearer ${env.WA_TOKEN}`,'content-type':'application/json'},
  body:JSON.stringify({messaging_product:'whatsapp',to:env.OWNER_PHONE,type:'template',template:{name:env.WA_TEMPLATE,language:{code:'he'},components:[{type:'body',parameters:[`${o.parent}, ${o.phone}, משחק עבור ${g.name}`,`${origin}/ok/${o.id}/${o.admin_key}`].map(text=>({type:'text',text}))}]}})});
 if(!r.ok){console.error('whatsapp',r.status);return}
 await env.DB.prepare('UPDATE orders SET notified=1 WHERE id=?').bind(o.id).run();
}
async function order(req,env,ctx,url){
 if(!isOpen(env))return json({error:'ההזמנות עדיין סגורות.'},403);
 const b=await req.json().catch(()=>null)||{};
 const game={name:txt(b.name,16),girl:b.girl?'1':'',age:b.age==='hard'?'hard':'easy',f1:txt(b.f1,16),f2:txt(b.f2,16)};
 const parent=txt(b.parent,40),phone=txt(b.phone,20).replace(/[\s-]/g,'');
 if(b.agree!==true)return json({error:'צריך לאשר את התנאים.'},400);
 if(!parent||!game.name||!game.f1||!game.f2)return json({error:'חסרים פרטים בהזמנה.'},400);
 if(!/^0\d{8,9}$/.test(phone))return json({error:'מספר הטלפון לא תקין.'},400);
 const now=Date.now(),c=await env.DB.prepare('SELECT count(*) h, coalesce(sum(phone=?),0) p FROM orders WHERE created>?').bind(phone,now-36e5).first();
 if(c.p>=3||c.h>=60)return json({error:'התקבלו הרבה הזמנות. נסו שוב בעוד שעה.'},429);
 const o={id:rnd(),admin_key:rnd(),parent,phone,game:JSON.stringify(game)};
 await env.DB.prepare('INSERT INTO orders(id,admin_key,created,parent,phone,game) VALUES(?,?,?,?,?,?)').bind(o.id,o.admin_key,now,parent,phone,o.game).run();
 await env.DB.prepare("INSERT INTO counts VALUES('origin',?,1) ON CONFLICT DO NOTHING").bind(url.origin).run();
 ctx.waitUntil(notify(env,o,url.origin).catch(x=>console.error('whatsapp',x.message)));
 return json({ok:true});
}
// The owner's private page: opening it changes nothing, only the button confirms the payment.
async function confirm(req,env,url,id,key){
 const o=await env.DB.prepare('SELECT * FROM orders WHERE id=? AND admin_key=?').bind(id,key).first();
 if(!o)return page('<h1>ההזמנה לא נמצאה</h1>',404);
 if(req.method==='POST'&&!o.paid){o.paid=Date.now();await env.DB.prepare('UPDATE orders SET paid=? WHERE id=?').bind(o.paid,id).run()}
 const g=JSON.parse(o.game),info=`<p>${e(o.parent)}<br><a href="tel:${o.phone}">${o.phone}</a><br>משחק עבור ${e(g.name)}, 29 ₪</p>`;
 if(!o.paid)return page(`<h1>הזמנה חדשה</h1>${info}<form method="post"><button>הכסף נכנס, לפתוח את המשחק</button></form>`);
 const link=`${url.origin}/g/${id}`,wa=`https://wa.me/972${o.phone.slice(1)}?text=${encodeURIComponent(`שלום ${o.parent}, המשחק של ${g.name} מוכן: ${link}`)}`;
 return page(`<h1>התשלום אושר</h1>${info}<p><a class="b" href="${wa}">לשלוח ללקוח את המשחק</a></p><p style="overflow-wrap:anywhere">${link}</p>`);
}
export default{
 async fetch(req,env,ctx){
  const url=new URL(req.url),p=url.pathname,post=req.method==='POST';let m;
  try{
   if(req.method==='GET'||req.method==='HEAD'){const f=file(p);if(f)return f}
   if(p==='/api/config')return json({open:isOpen(env),seller:seller(env)});
   if(p==='/api/order'&&post)return await order(req,env,ctx,url);
   if(p==='/api/count'&&post){const b=await req.json().catch(()=>null);if(b?.event!=='want')return json({error:'bad'},400);await count(env,'want');return json({ok:true})}
   if(m=p.match(/^\/api\/game\/(\w+)$/)){
    const o=await env.DB.prepare('SELECT game FROM orders WHERE id=? AND paid IS NOT NULL').bind(m[1]).first();
    if(!o)return json({error:'לא נמצא'},404);
    const game=JSON.parse(o.game);return json({game,steps:paidSteps(game)});
   }
   if(m=p.match(/^\/ok\/(\w+)\/(\w+)$/))return await confirm(req,env,url,m[1],m[2]);
   if(/^\/g\/\w+$/.test(p))return file('/');
   return json({error:'לא נמצא'},404);
  }catch(x){console.error(x.stack);return json({error:'תקלה זמנית. נסו שוב.'},500)}
 },
 async scheduled(_,env){
  const now=Date.now(),day=864e5; // retention promised in legal.html
  await env.DB.prepare('DELETE FROM orders WHERE (paid IS NULL AND created<?) OR created<?').bind(now-30*day,now-365*day).run();
  const at=await env.DB.prepare("SELECT event FROM counts WHERE day='origin' LIMIT 1").first();if(!at)return;
  const {results}=await env.DB.prepare('SELECT * FROM orders WHERE notified=0 AND paid IS NULL LIMIT 10').all();
  for(const o of results)await notify(env,o,at.event).catch(x=>console.error('whatsapp',x.message));
 }
};
