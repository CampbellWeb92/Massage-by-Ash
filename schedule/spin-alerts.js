// Authenticated schedule only. Keep personal details out of device notifications.
window.SpinAlerts=(()=>{
 const get=id=>document.getElementById(id);
 let timer,hide,seq=0,seen=null,lastView='';
 const box=get('spinInbox'),badge=get('spinBadge'),popup=get('spinAlertPopup');
 function add(parent,tag,txt,cls){
   const node=document.createElement(tag);node.textContent=txt;
   if(cls)node.className=cls;
   if(tag==='button')node.type='button';
   parent.append(node);return node;
 }
 function draw(rows){
   badge.textContent=String(rows.length);
   badge.classList.toggle('hidden',!rows.length);
   box.replaceChildren();
   const header=add(box,'div','','manage-heading');
   add(header,'strong','Invitation requests ('+rows.length+')');
   add(header,'small','Check the booking, deposit and WhatsApp sender before inviting. A request does not confirm payment.');
   for(const row of rows){
     const card=add(box,'article','','notification-card');
     card.style.overflowWrap='anywhere';
     add(card,'strong',row.client+' · +'+row.phone);
     add(card,'p',new Date(row.created_at).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})+' SAST','admin-help');
     const actions=add(card,'div','','fans-admin-actions');
     add(actions,'button','Use details','admin-primary').onclick=()=>{
       const form=get('inviteWheel');
       if(!form)return alert('Please wait for the invitation form to load.');
       form.elements.namedItem('client').value=row.client;
       form.elements.namedItem('phone').value='+'+row.phone;
       form.scrollIntoView({block:'center'});
     };
     const chat=add(actions,'a','WhatsApp','admin-outline');
     chat.href='https://wa.me/'+row.phone;chat.target='_blank';chat.rel='noopener noreferrer';
     add(actions,'button','Dismiss','admin-outline').onclick=()=>{
       if(confirm('Remove this request from the pending list?'))refresh(row.id);
     };
   }
 }
 function notify(message){
   if(document.visibilityState!=='visible'||get('adminModal').classList.contains('hidden'))return;
   get('spinAlertDetails').textContent=message;
   popup.classList.remove('hidden');
   clearTimeout(hide);hide=setTimeout(()=>popup.classList.add('hidden'),18000);
   if(bookingAlertsEnabled){
     playBookingAlertSound().catch(()=>{});
     navigator.vibrate?.([160,70,160]);
   }
 }
 async function refresh(id=null){
   if(!db||!timer)return;
   const key=++seq;
   try{
     const {data,error}=await db.rpc('mba_spin_inbox',{close_id:id});
     if(key!==seq)return;
     if(error)throw error;
     const view=JSON.stringify(data.pending);
     if(view!==lastView){draw(data.pending);lastView=view;}
     const fresh=seen?data.recent.filter(x=>!seen.has(x.event)):[];
     seen=new Set(data.recent.map(x=>x.event));
     if(fresh.length){
       notify(fresh.length===1?fresh[0].body:fresh.length+' new Spin & Win updates. Open the notification centre for details.');
       window.StudioAlerts?.();
     }
   }catch(e){
     if(key===seq){lastView='';box.textContent='Unable to refresh requests. Check your connection or sign in again.';}
   }
 }
 function start(){
   if(!timer)timer=setInterval(()=>{if(document.visibilityState==='visible')refresh();},20000);
   refresh();
 }
 function stop(){
   ++seq;clearInterval(timer);timer=null;clearTimeout(hide);lastView='';seen=null;
   box.replaceChildren();badge.classList.add('hidden');popup.classList.add('hidden');
 }
 get('openWheelAlert').onclick=()=>{popup.classList.add('hidden');openFansRequests('spin');};
 get('closeWheelAlert').onclick=()=>popup.classList.add('hidden');
 get('logoutBtn').addEventListener('click',stop);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh();});
 return {refresh,start,stop};
})();
