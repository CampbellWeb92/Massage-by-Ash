/* Exclusive gallery admin: uses the schedule's authenticated Supabase client. */
window.FansAdmin=(()=>{
'use strict';
const $=id=>document.getElementById(id);
const PREVIEW='mba-fans-preview',PRIVATE='mba-fans-private';
let photos=[],members=[],payments=[],requests=[],busy=false,loadEpoch=0,alertChannel=null,alertTimer=null,requestLoading=false,alertsEpoch=0,seenRequests=new Set(),popupTimer=null;
const fmt=(v)=>new Date(v).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'});
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
const button=(text,fn)=>{const b=el('button',text,'admin-outline');b.type='button';b.onclick=fn;return b;};
const phone=(value)=>{let n=value.replace(/\D/g,'');if(n.startsWith('00'))n=n.slice(2);if(n.startsWith('0')&&n.length===10)n='27'+n.slice(1);if(!/^[1-9]\d{7,14}$/.test(n))throw Error('Enter a WhatsApp number in international format (e.g. +27…).');return n;};
const msg=(s)=>{$('fansAdminStatus').textContent=s;};
function err(e){return e?.message||String(e);}
async function admin(){if(!db)throw Error('Schedule connection unavailable.');const u=await currentUser();if(!u||!await isAuthorizedAdmin(u))throw Error('Sign in as a schedule administrator.');}
async function all(table,fields,order,ascending=true){let items=[];for(let offset=0;;offset+=500){let q=db.from(table).select(fields).order(order,{ascending});if(order!=='id')q=q.order('id');const {data,error}=await q.range(offset,offset+499);if(error)throw error;items=items.concat(data);if(data.length<500)return items;}}
function memberList(){
  const list=$('fansMembers');list.replaceChildren();const filter=$('fansMemberFilter').value;
  const qs=$('fansMemberSearch').value.trim().toLowerCase();
  members.filter(m=>{const state=m.revoked?'Revoked':Date.parse(m.expires_at)>Date.now()?'Active':'Expired';return (filter==='all'||state===filter)&&(!qs||m.name.toLowerCase().includes(qs)||m.phone.includes(qs));}).forEach(m=>{
    const box=el('article',null,'fans-admin-card');const active=!m.revoked&&Date.parse(m.expires_at)>Date.now();box.append(el('strong',m.name+' · +'+m.phone),el('p',(m.revoked?'Revoked':active?'Active':'Expired')+' · Until '+fmt(m.expires_at)));
    const controls=el('div',null,'fans-admin-actions');
    controls.append(button('Renew payment',()=>{$('fansMemberName').value=m.name;$('fansMemberPhone').value='+'+m.phone;$('fansPaymentRef').value='';$('fansPaymentRef').focus();}));
    if(active)controls.append(button('Reset access code',()=>{if(confirm('Issue a replacement code and lock all previous browser sessions?'))issue(m.phone,m.name,'reset','');}),button('Revoke',()=>{if(confirm('Revoke this member’s gallery access?'))issue(m.phone,m.name,'revoke','');}));
    box.append(controls);list.append(box);
  });
  if(!list.children.length)list.append(el('p','No matching members.','admin-help'));
  const active=members.filter(m=>!m.revoked&&Date.parse(m.expires_at)>Date.now()).length;
  $('fansMemberSummary').textContent=active+' active / '+members.length+' total members';
  const now=new Date(), period=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const get=(arr,k)=>arr.find(x=>x.type===k).value;
  const y=$('fansRevenueYear').value||get(period,'year'), m=$('fansRevenueMonth').value||get(period,'month');
  const fmtDate=(iso)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg',year:'numeric',month:'2-digit'}).formatToParts(new Date(iso));
  let mon=0,year=0;for(const p of payments){const f=fmtDate(p.paid_at);if(get(f,'year')===y){year+=p.amount;if(get(f,'month')===m)mon+=p.amount;}}
  $('fansRevenue').textContent='Selected month: R'+mon.toLocaleString('en-ZA')+' · Year: R'+year.toLocaleString('en-ZA');
}
function renderPhotos(){
  const list=$('fansPhotoList');list.replaceChildren();$('fansPhotoSummary').textContent=photos.length+' photographs';
  photos.forEach((p,i)=>{
    const box=el('article',null,'fans-admin-photo');const img=el('img');img.src=db.storage.from(PREVIEW).getPublicUrl(p.id+'.webp').data.publicUrl;img.alt='Blurred preview '+(i+1);img.loading='lazy';img.draggable=false;box.append(img,el('strong','Photo '+(i+1)));
    const controls=el('div',null,'fans-admin-actions');
    controls.append(button('↑',()=>move(i,-1)),button('↓',()=>move(i,1)),button('Delete',()=>removePhoto(p)));box.append(controls);list.append(box);
  });
}
async function refresh(){
  const epoch=++loadEpoch;try{await admin();msg('Loading gallery…');const [m,p,g]=await Promise.all([all('mba_fans_members','id,name,phone,expires_at,revoked','created_at',false),all('mba_fans_payments','id,amount,paid_at','paid_at',false),all('mba_fans_photos','id,sort_order,created_at','sort_order')]);if(epoch!==loadEpoch)return;members=m;payments=p;photos=g.sort((a,b)=>a.sort_order-b.sort_order||a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));memberList();renderPhotos();await loadRequests(false);msg('Gallery up to date.');}catch(e){if(epoch===loadEpoch)msg('Gallery setup or access error: '+err(e));}
}
async function issue(p,n,action,ref){
  if(busy)return;busy=true;
  try{await admin();const {data,error}=await db.rpc('mba_fans_issue',{p_phone:p,p_name:n,p_action:action,p_reference:ref});if(error)throw error;
    await admin();
    if(data.code){
      const code=data.code;
      const text='Hello '+data.name+', your Massage by Ash Fans Gallery access is active until '+fmt(data.expires_at)+' (SA time).\nYour reusable access code: '+code+'\nEnter your WhatsApp number and code at https://massagebyash.co.za/fans.html\nUse the same code each time you sign in until your membership expires. If you need help, WhatsApp 079 556 7346.';
      $('fansCode').textContent=code;$('fansSendCode').href='https://wa.me/'+data.phone+'?text='+encodeURIComponent(text);$('fansCodeBox').hidden=false;$('fansCodeExpiry').textContent='Code valid until '+fmt(data.code_expires_at)+' (SA time). Reusable while membership is active. Send via WhatsApp.';
    }else clearCode();
    $('fansPaymentRef').value='';await refresh();msg(action==='revoke'?'Access revoked.':'Saved. '+(data.code?'Send the code via WhatsApp now.':''));
  }catch(e){msg('Could not complete action: '+err(e));}finally{busy=false;}
}
function clearCode(){$('fansCodeBox').hidden=true;$('fansCode').textContent='';$('fansSendCode').removeAttribute('href');$('fansCodeExpiry').textContent='';}
async function move(i,direction){
  const target=i+direction;if(target<0||target>=photos.length||busy)return;busy=true;
  try{await admin();const reordered=photos.slice();[reordered[i],reordered[target]]=[reordered[target],reordered[i]];
    // Persist sequential ordering. Upsert updates the existing metadata in one request.
    const rows=reordered.map((p,n)=>({id:p.id,sort_order:n,created_at:p.created_at}));const {error}=await db.from('mba_fans_photos').upsert(rows);if(error)throw error;await refresh();
  }catch(e){msg('Could not reorder: '+err(e));}finally{busy=false;}
}
async function removePhoto(p){
  if(busy||!confirm('Permanently delete this photograph from the gallery?'))return;busy=true;
  try{await admin();const {error}=await db.from('mba_fans_photos').delete().eq('id',p.id);if(error)throw error;const a=await db.storage.from(PRIVATE).remove(['full/'+p.id+'.webp','thumb/'+p.id+'.webp']);const b=await db.storage.from(PREVIEW).remove([p.id+'.webp']);await refresh();if(a.error||b.error)msg('Photo removed from gallery; storage cleanup failed. Delete leftover files in Supabase.');}catch(e){msg('Delete failed: '+err(e));}finally{busy=false;}
}

function showRequestAlert(rows){
  if(!rows.length)return;
  const popup=$('fansAlertPopup');if(!popup)return;
  $('fansAlertDetails').textContent=rows.length===1?(rows[0].kind==='recovery'?'A code-recovery request is waiting.':'A new R100 payment request is waiting.'):rows.length+' gallery requests are waiting.';
  popup.classList.remove('hidden');clearTimeout(popupTimer);popupTimer=setTimeout(()=>popup.classList.add('hidden'),20000);
  if(bookingAlertsEnabled){playBookingAlertSound().catch(()=>{});if(navigator.vibrate)navigator.vibrate([160,70,160]);}
}
function renderRequests(){
  const list=$('fansRequests');if(!list)return;list.replaceChildren();const pending=requests.filter(r=>r.status==='pending');
  $('fansPendingCount').textContent='('+pending.length+' pending)';
  for(const id of ['fansBadge','fansMoreBadge']){const badge=$(id);badge.textContent=String(pending.length);badge.classList.toggle('hidden',!pending.length);}
  if(!pending.length){list.append(el('p','No pending gallery requests.','admin-help'));return;}
  for(const r of pending){
    const box=el('article',null,'fans-admin-card');box.append(el('strong',(r.kind==='payment'?'Payment request · R100':'Access-code recovery')+' — '+r.name),el('p','+'+r.phone+' · '+fmt(r.created_at)));
    if(r.kind==='payment')box.append(el('p',r.method+' · Reference: '+r.reference));
    const buttons=el('div',null,'fans-admin-actions');
    const contact=el('a','WhatsApp customer','admin-outline');contact.href='https://wa.me/'+r.phone;contact.target='_blank';contact.rel='noopener';buttons.append(contact);
    if(r.kind==='payment')buttons.append(button('Review payment',()=>{$('fansMemberName').value=r.name;$('fansMemberPhone').value='+'+r.phone;$('fansPaymentRef').value=r.reference;$('fansPaymentForm').scrollIntoView({behavior:'smooth',block:'center'});$('fansPaymentRef').focus();}));
    else buttons.append(button('Reset code',()=>{if(confirm('Have you verified the customer’s identity and original WhatsApp number? This replaces their existing code.'))issue(r.phone,r.name,'reset','');}));
    buttons.append(button('Dismiss request',async()=>{if(!confirm('Dismiss this request without changing the membership?'))return;try{await admin();const{error}=await db.from('mba_fans_requests').update({status:'dismissed',resolved_at:new Date().toISOString()}).eq('id',r.id).eq('status','pending');if(error)throw error;await loadRequests(false);}catch(e){msg('Could not dismiss: '+err(e));}}));
    box.append(buttons);list.append(box);
  }
}
async function loadRequests(notify=true){
  if(requestLoading)return;requestLoading=true;const epoch=alertsEpoch;
  try{await admin();const data=await all('mba_fans_requests','id,kind,name,phone,method,reference,status,created_at','created_at',false);
    if(epoch!==alertsEpoch)return;requests=data;renderRequests();
    const fresh=data.filter(r=>r.status==='pending'&&!seenRequests.has(r.id));if(notify&&fresh.length)showRequestAlert(fresh);
    if(notify)for(const r of data)seenRequests.add(r.id);
  }catch(e){if(epoch===alertsEpoch&&$('fansRequests'))$('fansRequests').textContent='Unable to load gallery requests. '+err(e);}
  finally{requestLoading=false;}
}
function stopAlerts(){
  alertsEpoch++;clearInterval(alertTimer);alertTimer=null;if(alertChannel&&db)db.removeChannel(alertChannel);alertChannel=null;seenRequests.clear();requests=[];clearTimeout(popupTimer);$('fansAlertPopup')?.classList.add('hidden');$('fansBadge')?.classList.add('hidden');$('fansMoreBadge')?.classList.add('hidden');$('fansRequests')?.replaceChildren();
}
async function startAlerts(){
  if(alertTimer)return;await loadRequests(true);
  if(alertTimer||!(await currentUser()))return;
  alertChannel=db.channel('mba-fans-requests-live').on('postgres_changes',{event:'*',schema:'public',table:'mba_fans_requests'},()=>loadRequests(true)).subscribe();
  alertTimer=setInterval(()=>loadRequests(true),20000);
}
$('fansViewAlert').onclick=()=>{ $('fansAlertPopup').classList.add('hidden');activateAdminTab('fans');setTimeout(()=>$('fansRequestsAnchor').scrollIntoView({behavior:'smooth',block:'start'}),100);};
$('fansDismissAlert').onclick=()=>$('fansAlertPopup').classList.add('hidden');

const logo=new Image();logo.src='../logo.webp';
function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
function scaled(source,max){const factor=Math.min(1,max/Math.max(source.width,source.height));const c=canvas(Math.max(1,Math.round(source.width*factor)),Math.max(1,Math.round(source.height*factor)));const ctx=c.getContext('2d');ctx.fillStyle='#151510';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(source,0,0,c.width,c.height);return c;}
function watermark(c){const ctx=c.getContext('2d');const w=c.width,h=c.height;ctx.save();ctx.translate(w/2,h/2);ctx.rotate(-Math.PI/5);ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold '+Math.max(13,Math.round(Math.min(w,h)*.052))+'px Georgia';ctx.fillStyle='rgba(255,255,255,.40)';ctx.strokeStyle='rgba(0,0,0,.37)';ctx.lineWidth=Math.max(1,Math.min(w,h)*.002);const spacing=Math.max(50,Math.min(w,h)*.32);for(let y=-h-w;y<h+w;y+=spacing){for(let x=-h-w;x<h+w;x+=spacing*2.4){ctx.strokeText('Massage by Ash',x,y);ctx.fillText('Massage by Ash',x,y);}}ctx.restore();
  if(logo.complete&&logo.naturalWidth){const lw=Math.max(40,w*.22),lh=lw*logo.naturalHeight/logo.naturalWidth;ctx.globalAlpha=.76;ctx.drawImage(logo,w-lw-8,h-lh-8,lw,lh);ctx.globalAlpha=1;}
  ctx.textAlign='center';ctx.textBaseline='bottom';ctx.font='bold '+Math.max(12,Math.round(Math.min(w,h)*.055))+'px Georgia';ctx.fillStyle='rgba(0,0,0,.58)';ctx.fillRect(0,h-Math.max(23,h*.09),w,Math.max(23,h*.09));ctx.fillStyle='#f4e5ba';ctx.fillText('Massage by Ash',w/2,h-5);
}
function blur(source){const tiny=scaled(source,12),out=canvas(240,320),ctx=out.getContext('2d');ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.filter='blur(12px)';ctx.drawImage(tiny,-16,-16,out.width+32,out.height+32);ctx.filter='none';watermark(out);return out;}
function blob(c,q){return new Promise((res,rej)=>c.toBlob(b=>b&&b.type==='image/webp'?res(b):rej(Error('This browser does not support WebP export. Try Chrome.')),'image/webp',q));}
async function process(file,index){
  if(!/^image\/(jpeg|png|webp|avif|heic|heif)$/i.test(file.type))throw Error('Unsupported image format: '+file.name);
  if(file.size>30000000)throw Error('Image exceeds 30 MB: '+file.name);
  const source=await createImageBitmap(file);let full,thumb,preview;
  try{const clear=scaled(source,1600);thumb=scaled(clear,420);watermark(clear);watermark(thumb);full=await blob(clear,.82);thumb=await blob(thumb,.78);preview=await blob(blur(source),.68);}finally{source.close();}
  if(full.size>5000000||thumb.size>5000000||preview.size>1000000)throw Error('Processed file too large.');
  const id=crypto.randomUUID(),opts={contentType:'image/webp',cacheControl:'0',upsert:false};
  try{
    for(const [bucket,path,data] of [[PRIVATE,'full/'+id+'.webp',full],[PRIVATE,'thumb/'+id+'.webp',thumb],[PREVIEW,id+'.webp',preview]]){const{error}=await db.storage.from(bucket).upload(path,data,opts);if(error)throw error;}
    const {error}=await db.from('mba_fans_photos').insert({id,sort_order:index});if(error)throw error;
  }catch(e){await Promise.allSettled([db.storage.from(PRIVATE).remove(['full/'+id+'.webp','thumb/'+id+'.webp']),db.storage.from(PREVIEW).remove([id+'.webp'])]);throw e;}
}
$('fansPaymentForm').onsubmit=e=>{e.preventDefault();try{const p=phone($('fansMemberPhone').value),n=$('fansMemberName').value.trim(),r=$('fansPaymentRef').value.trim();if(!confirm('Confirm that you have verified receipt of R100 in your bank account?'))return;issue(p,n,'approve',r);}catch(e){msg(err(e));}};
$('fansUploadForm').onsubmit=async e=>{e.preventDefault();if(busy)return;const files=Array.from($('fansFiles').files);if(!files.length)return;busy=true;let done=0;const errors=[];
  try{await admin();const max=photos.reduce((n,p)=>Math.max(n,p.sort_order),-1);for(const f of files){msg('Watermarking and uploading '+(done+errors.length+1)+' / '+files.length+'…');try{await process(f,max+1+done);done++;}catch(e){errors.push(f.name+': '+err(e));}}$('fansFiles').value='';await refresh();msg('Uploaded '+done+' of '+files.length+'. '+(errors.length?'Failed: '+errors.join('; '):'All photos watermarked.'));
  }catch(e){msg(err(e));}finally{busy=false;}
};
$('fansRefresh').onclick=refresh;$('fansMemberFilter').onchange=memberList;$('fansMemberSearch').oninput=memberList;$('fansRevenueYear').onchange=memberList;$('fansRevenueMonth').onchange=memberList;$('fansCopyCode').onclick=async()=>{try{await navigator.clipboard.writeText($('fansCode').textContent);msg('Access code copied.');}catch{msg('Select and copy the access code manually.');}};
$('fansHideCode').onclick=clearCode;
$('logoutBtn')?.addEventListener('click',()=>{loadEpoch++;stopAlerts();clearCode();members=[];payments=[];photos=[];$('fansMembers').replaceChildren();$('fansPhotoList').replaceChildren();$('fansMemberName').value='';$('fansMemberPhone').value='';$('fansPaymentRef').value='';$('fansMemberSearch').value='';$('fansFiles').value='';});
const now=new Date(),parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg',year:'numeric',month:'2-digit'}).formatToParts(now);$('fansRevenueYear').value=parts.find(x=>x.type==='year').value;$('fansRevenueMonth').value=parts.find(x=>x.type==='month').value;
return {refresh,clearCode,startAlerts,stopAlerts,loadRequests};
})();
