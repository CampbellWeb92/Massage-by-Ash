/* Exclusive gallery admin: uses the schedule's authenticated Supabase client. */
window.FansAdmin=(()=>{
'use strict';
const $=id=>document.getElementById(id);
const PREVIEW='mba-fans-preview',PRIVATE='mba-fans-private';
let photos=[],members=[],payments=[],requests=[],busy=false,selection=null,loadEpoch=0,alertChannel=null,alertTimer=null,requestLoading=false,alertsEpoch=0,seenRequests=new Set(),popupTimer=null;
const fmt=(v)=>new Date(v).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'});
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
const button=(text,fn)=>{const b=el('button',text,'admin-outline');b.type='button';b.onclick=fn;return b;};
const phone=(value)=>{let n=value.replace(/\D/g,'');if(n.startsWith('00'))n=n.slice(2);if(n.startsWith('0')&&n.length===10)n='27'+n.slice(1);if(!/^[1-9]\d{7,14}$/.test(n))throw Error('Enter a WhatsApp number in international format (e.g. +27…).');return n;};
const msg=(s)=>{$('fansAdminStatus').textContent=s;};
function err(e){return e?.message||String(e);}
async function admin(){if(!db)throw Error('Schedule connection unavailable.');const u=await currentUser();if(!u||!await isAuthorizedAdmin(u))throw Error('Sign in as a schedule administrator.');}
async function all(table,fields,order,ascending=true){let items=[];for(let offset=0;;offset+=500){let q=db.from(table).select(fields).order(order,{ascending});if(order!=='id')q=q.order('id');const {data,error}=await q.range(offset,offset+499);if(error)throw error;items=items.concat(data);if(data.length<500)return items;}}
function paymentMode(next=null){
  selection=next;
  const selected=!!next;
  $('fansPaymentHeading').textContent=next?.action==='renew'?'Renew membership · R100':'Approve verified R100 payment';
  $('fansPaymentMode').textContent=selected?(next.action==='renew'?'Verify a NEW R100 payment. Revoked or expired membership starts a fresh 30-day period; active membership gains another 30 days.':'Verify the customer’s R100 bank payment before approving this request.'):'A new payment gives 30 days of access. An active renewal extends the existing expiry; a revoked or expired renewal starts a new 30-day period.';
  $('fansApprovePayment').textContent=next?.action==='renew'?'Renew R100 & generate code':'Approve R100 & generate code';
  $('fansCancelPayment').hidden=!selected;$('fansMemberPhone').readOnly=selected;
  $('fansPaymentMessage').textContent='';
}
function selectPayment(member,request=null){
  if(busy)return;
  paymentMode({action:member?'renew':'approve',memberId:member?.id||null,requestId:request?.id||null});
  $('fansMemberName').value=request?.name||member?.name||'';
  $('fansMemberPhone').value='+'+(request?.phone||member?.phone||'');
  $('fansPaymentRef').value=request?.reference||'';
  $('fansPaymentForm').scrollIntoView({behavior:'smooth',block:'center'});
  $('fansPaymentRef').focus({preventScroll:true});
}
function resetPaymentForm(){
  paymentMode();$('fansMemberName').value='';$('fansMemberPhone').value='';$('fansPaymentRef').value='';
}
function memberAction(text){$('fansMemberActionStatus').textContent=text;}
function memberList(){
  const list=$('fansMembers');list.replaceChildren();const filter=$('fansMemberFilter').value;
  const qs=$('fansMemberSearch').value.trim().toLowerCase();
  members.filter(m=>{const state=m.revoked?'Revoked':Date.parse(m.expires_at)>Date.now()?'Active':'Expired';return (filter==='all'||state===filter)&&(!qs||m.name.toLowerCase().includes(qs)||m.phone.includes(qs));}).forEach(m=>{
    const box=el('article',null,'fans-admin-card');const active=!m.revoked&&Date.parse(m.expires_at)>Date.now();box.append(el('strong',m.name+' · +'+m.phone),el('p',(m.revoked?'Revoked':active?'Active':'Expired')+' · Until '+fmt(m.expires_at)));
    const controls=el('div',null,'fans-admin-actions');
    controls.append(button('Renew R100',()=>selectPayment(m)));
    if(m.revoked&&Date.parse(m.expires_at)>Date.now())controls.append(button('Restore access',()=>{if(confirm('Restore the remaining paid membership until '+fmt(m.expires_at)+'? No payment will be recorded and a new access code will be generated.'))issue(m.phone,m.name,'restore','',m.id);}));
    if(active)controls.append(button('Reset access code',()=>{if(confirm('Issue a replacement code and lock all previous browser sessions?'))issue(m.phone,m.name,'reset','',m.id);}),button('Revoke',()=>{if(confirm('Revoke this member’s gallery access?'))issue(m.phone,m.name,'revoke','',m.id);}));
    const del=button('Delete member',()=>{if(confirm('Permanently delete '+m.name+'’s gallery membership? All access codes and sessions will be invalidated, and pending requests dismissed. Historical payments are kept.'))issue(m.phone,m.name,'delete','',m.id);});del.classList.add('fans-danger');controls.append(del);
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
/* The administrator uses authenticated downloads, never public or signed URLs. */
let photoGeneration=0,thumbnailObserver=null,thumbnailQueue=[],thumbnailBusy=0,photoUrls=new Set();
let viewerGeneration=0,viewerId=null,viewerUrl=null,selectMode=false,selectedPhotos=new Set(),pendingUploads=[];
const photoPanel=()=>document.querySelector('[data-admin-panel="fans"]');
const galleryActive=()=>!$('adminModal').classList.contains('hidden')&&!photoPanel()?.classList.contains('hidden');
const photoStatus=text=>{$('fansPhotoStatus').textContent=text;};
const uploadStatus=text=>{$('fansUploadStatus').textContent=text;};
function chunks(items,n){const out=[];for(let i=0;i<items.length;i+=n)out.push(items.slice(i,i+n));return out;}
function revokeViewerUrl(){if(viewerUrl){URL.revokeObjectURL(viewerUrl);viewerUrl=null;}}
function closeViewer(){
  viewerGeneration++;viewerId=null;revokeViewerUrl();const viewer=$('fansAdminViewer');
  $('fansViewerImage').removeAttribute('src');$('fansViewerImage').hidden=true;$('fansViewerStatus').hidden=false;
  if(viewer.open){if(typeof viewer.close==='function')viewer.close();else viewer.removeAttribute('open');}
}
function clearGalleryMedia(){
  photoGeneration++;thumbnailObserver?.disconnect();thumbnailObserver=null;thumbnailQueue=[];
  for(const url of photoUrls)URL.revokeObjectURL(url);photoUrls.clear();
  closeViewer();$('fansPhotoList').replaceChildren();
}
function deactivateGallery(){
  loadEpoch++;clearGalleryMedia();selectedPhotos.clear();selectMode=false;renderSelection();
}
async function privatePhoto(id,size){
  let response=await db.storage.from(PRIVATE).download(size+'/'+id+'.webp');
  if((response.error||!response.data)&&size==='thumb')response=await db.storage.from(PRIVATE).download('full/'+id+'.webp');
  if(response.error||!response.data)throw response.error||Error('Private photograph not found');
  return response.data;
}
function pumpThumbs(){
  while(thumbnailBusy<4&&thumbnailQueue.length){
    const job=thumbnailQueue.shift();if(job.g!==photoGeneration||!galleryActive())continue;
    thumbnailBusy++;
    (async()=>{try{
      const data=await privatePhoto(job.id,'thumb');if(job.g!==photoGeneration||!galleryActive()||!job.img.isConnected)return;
      const url=URL.createObjectURL(data);photoUrls.add(url);
      job.img.onerror=()=>{if(job.g!==photoGeneration)return;job.img.hidden=true;job.frame.classList.remove('loaded');job.loading.textContent='Preview unavailable. Tap to open.';job.frame.removeAttribute('aria-busy');URL.revokeObjectURL(url);photoUrls.delete(url);};
      job.img.src=url;job.img.hidden=false;job.frame.classList.add('loaded');job.frame.removeAttribute('aria-busy');
    }catch(e){if(job.g===photoGeneration&&galleryActive()){job.loading.textContent='Preview unavailable. Tap to retry.';job.frame.removeAttribute('aria-busy');}}
    finally{thumbnailBusy--;pumpThumbs();}})();
  }
}
function queueThumbnail(frame,g){
  if(frame.dataset.queued==='1')return;frame.dataset.queued='1';
  thumbnailQueue.push({id:frame.dataset.photoId,g,frame,img:frame.querySelector('img'),loading:frame.querySelector('.fans-photo-loading')});pumpThumbs();
}
function renderSelection(){
  $('fansToggleSelect').textContent=selectMode?'Done selecting':'Select multiple';$('fansToggleSelect').setAttribute('aria-pressed',String(selectMode));
  $('fansBulkBar').hidden=!selectMode;$('fansSelectedCount').textContent=selectedPhotos.size+' selected';
  $('fansDeleteSelected').textContent='Delete selected'+(selectedPhotos.size?' ('+selectedPhotos.size+')':'');$('fansDeleteSelected').disabled=!selectedPhotos.size||busy;
  $('fansPhotoList').querySelectorAll('.fans-admin-photo').forEach(card=>{
    const chosen=selectedPhotos.has(card.dataset.photoId);card.classList.toggle('selected',chosen);
    const label=card.querySelector('.fans-photo-select');if(label){label.hidden=!selectMode;label.querySelector('input').checked=chosen;}
    const b=card.querySelector('.fans-photo-preview');if(b)b.setAttribute('aria-label',(selectMode?'Select photo ':'View photo ')+card.dataset.number);
  });
}
function toggleSelected(id){if(selectedPhotos.has(id))selectedPhotos.delete(id);else selectedPhotos.add(id);renderSelection();}
function renderPhotos(){
  clearGalleryMedia();if(!galleryActive())return;
  const list=$('fansPhotoList'),g=photoGeneration;
  const existing=new Set(photos.map(p=>p.id));selectedPhotos=new Set([...selectedPhotos].filter(id=>existing.has(id)));
  $('fansPhotoSummary').textContent=photos.length+' photograph'+(photos.length===1?'':'s');
  if(!photos.length){list.append(el('p','No photographs uploaded yet. Choose photos above to begin.','admin-help'));renderSelection();return;}
  if(typeof IntersectionObserver==='function'){
    thumbnailObserver=new IntersectionObserver(entries=>{for(const entry of entries){if(entry.isIntersecting){thumbnailObserver?.unobserve(entry.target);queueThumbnail(entry.target,g);}}},{root:null,rootMargin:'220px'});
  }
  const cards=document.createDocumentFragment();
  photos.forEach((p,i)=>{
    const box=el('article',null,'fans-admin-photo');box.dataset.photoId=p.id;box.dataset.number=String(i+1);
    const frame=el('button',null,'fans-photo-preview');frame.type='button';frame.dataset.photoId=p.id;
    frame.setAttribute('aria-label','View photo '+(i+1));frame.setAttribute('aria-busy','true');
    const img=el('img');img.alt='Private watermarked photograph '+(i+1);img.draggable=false;img.hidden=true;img.decoding='async';
    const loading=el('span','Loading private preview…','fans-photo-loading');frame.append(img,loading);
    frame.onclick=()=>selectMode?toggleSelected(p.id):openViewer(p.id);
    const heading=el('div',null,'fans-photo-heading');heading.append(el('strong','Photo '+(i+1)));
    const check=el('label',null,'fans-photo-select');const input=el('input');input.type='checkbox';input.setAttribute('aria-label','Select photo '+(i+1));input.onchange=()=>toggleSelected(p.id);check.append(input,el('span','Select'));heading.append(check);
    const controls=el('div',null,'fans-admin-actions');
    const up=button('↑',()=>move(+box.dataset.number-1,+box.dataset.number-2));up.setAttribute('aria-label','Move photo '+(i+1)+' earlier');up.disabled=i===0;
    const down=button('↓',()=>move(+box.dataset.number-1,+box.dataset.number));down.setAttribute('aria-label','Move photo '+(i+1)+' later');down.disabled=i===photos.length-1;
    const del=button('Delete',()=>removePhoto(p));del.classList.add('fans-danger');controls.append(up,down,del);
    box.append(frame,heading,dragHandle(box,list,move),controls);cards.append(box);
  });
  list.append(cards);renderSelection();
  list.querySelectorAll('.fans-photo-preview').forEach(frame=>thumbnailObserver?thumbnailObserver.observe(frame):queueThumbnail(frame,g));
}
async function openViewer(id){
  if(!galleryActive()||!photos.some(p=>p.id===id))return;
  const g=++viewerGeneration;viewerId=id;revokeViewerUrl();
  const dialog=$('fansAdminViewer'),idx=photos.findIndex(p=>p.id===id);
  $('fansViewerCounter').textContent='Photo '+(idx+1)+' of '+photos.length;
  $('fansViewerPrev').disabled=idx<=0;$('fansViewerNext').disabled=idx>=photos.length-1;
  $('fansViewerImage').hidden=true;$('fansViewerImage').removeAttribute('src');$('fansViewerStatus').hidden=false;$('fansViewerStatus').textContent='Loading full photograph…';
  if(!dialog.open){if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');}
  try{await admin();if(g!==viewerGeneration||!galleryActive())return;
    const data=await privatePhoto(id,'full');if(g!==viewerGeneration||!galleryActive()||!dialog.open)return;
    viewerUrl=URL.createObjectURL(data);const img=$('fansViewerImage');
    img.onerror=()=>{if(g!==viewerGeneration)return;revokeViewerUrl();img.hidden=true;$('fansViewerStatus').hidden=false;$('fansViewerStatus').textContent='This photograph could not be displayed.';};
    img.src=viewerUrl;img.hidden=false;$('fansViewerStatus').hidden=true;
  }catch(e){if(g===viewerGeneration){$('fansViewerStatus').textContent='Cannot load photograph: '+err(e);}}
}
function viewerMove(direction){const i=photos.findIndex(p=>p.id===viewerId);if(i>=0&&photos[i+direction])openViewer(photos[i+direction].id);}
$('fansViewerClose').onclick=closeViewer;$('fansViewerBack').onclick=closeViewer;
$('fansViewerPrev').onclick=()=>viewerMove(-1);$('fansViewerNext').onclick=()=>viewerMove(1);
$('fansViewerDelete').onclick=()=>{const p=photos.find(p=>p.id===viewerId);if(p)removePhoto(p);};
$('fansAdminViewer').addEventListener('cancel',e=>{e.preventDefault();closeViewer();});
$('fansAdminViewer').addEventListener('close',()=>{if(!$('fansAdminViewer').open){viewerId=null;revokeViewerUrl();$('fansViewerImage').removeAttribute('src');$('fansViewerImage').hidden=true;}});
document.addEventListener('keydown',e=>{if(!$('fansAdminViewer').open)return;if(e.key==='ArrowLeft'){e.preventDefault();viewerMove(-1);}if(e.key==='ArrowRight'){e.preventDefault();viewerMove(1);}});
let touchStart=0;$('fansAdminViewer').addEventListener('touchstart',e=>{touchStart=e.changedTouches[0].clientX;},{passive:true});
$('fansAdminViewer').addEventListener('touchend',e=>{const dx=e.changedTouches[0].clientX-touchStart;if(Math.abs(dx)>65)viewerMove(dx<0?1:-1);},{passive:true});
$('fansToggleSelect').onclick=()=>{selectMode=!selectMode;if(!selectMode)selectedPhotos.clear();renderSelection();};
$('fansClearSelected').onclick=()=>{selectedPhotos.clear();renderSelection();};
$('fansDeleteSelected').onclick=()=>deletePhotos([...selectedPhotos]);
$('fansJumpPhotos').onclick=()=>$('fansPhotosAnchor').scrollIntoView({behavior:'smooth',block:'start'});
$('fansReloadPhotos').onclick=()=>refresh();
$('fansJumpLatest').onclick=()=>$('fansPhotoList').lastElementChild?.scrollIntoView({behavior:'smooth',block:'center'});
document.addEventListener('contextmenu',e=>{if(e.target.closest?.('.fans-photo-preview,#fansAdminViewer,.fans-upload-tile'))e.preventDefault();});
document.addEventListener('dragstart',e=>{if(e.target.closest?.('.fans-photo-preview,#fansAdminViewer,.fans-upload-tile'))e.preventDefault();});

let mediaAuthBound=false;
function bindMediaAuth(){if(mediaAuthBound||!db?.auth?.onAuthStateChange)return;mediaAuthBound=true;db.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){deactivateGallery();clearUploadQueue();}});}
async function refresh(){
  const epoch=++loadEpoch;try{await admin();bindMediaAuth();msg('Loading gallery…');const [m,p,g]=await Promise.all([all('mba_fans_members','id,name,phone,expires_at,revoked','created_at',false),all('mba_fans_payments','id,amount,paid_at','paid_at',false),all('mba_fans_photos','id,sort_order,created_at','sort_order')]);if(epoch!==loadEpoch)return;members=m;payments=p;photos=g.sort((a,b)=>a.sort_order-b.sort_order||a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));memberList();renderPhotos();await loadRequests(false);msg('Gallery up to date.');}catch(e){if(epoch===loadEpoch){clearGalleryMedia();photoStatus('Unable to load private gallery: '+err(e));msg('Gallery setup or access error: '+err(e));}}
}
async function issue(p,n,action,ref,memberId=null,requestId=null){
  if(busy)return;busy=true;
  const isPayment=action==='approve'||action==='renew';
  const submit=$('fansApprovePayment');submit.disabled=true;
  if(isPayment)$('fansPaymentMessage').textContent='Verifying payment and generating code…';else memberAction('Updating membership…');
  try{await admin();const {data,error}=await db.rpc('mba_fans_manage',{p_phone:p,p_name:n,p_action:action,p_reference:ref,p_member_id:memberId,p_request_id:requestId});if(error)throw error;
    if(!data)throw Error('The membership service returned no result.');
    await admin();
    if(data.code){
      const code=data.code;
      const text='Hello '+data.name+', your Massage by Ash Fans Gallery access is active until '+fmt(data.expires_at)+' (SA time).\nYour reusable access code: '+code+'\nEnter your WhatsApp number and code at https://massagebyash.co.za/fans.html\nUse the same code each time you sign in until your membership expires. If you need help, WhatsApp 079 556 7346.';
      $('fansCode').textContent=code;$('fansSendCode').href='https://wa.me/'+data.phone+'?text='+encodeURIComponent(text);$('fansCodeBox').hidden=false;$('fansCodeExpiry').textContent='Code valid until '+fmt(data.code_expires_at)+' (SA time). Reusable while membership is active. Send via WhatsApp.';
    }else clearCode();
    if(isPayment)resetPaymentForm();
    await refresh();
    const result=action==='delete'?'Member deleted. Historical payments retained.':action==='revoke'?'Access revoked.':action==='restore'?'Remaining paid access restored. Send the replacement code via WhatsApp.':action==='renew'?'Membership renewed for R100. Send the new code via WhatsApp.':action==='reset'?'Replacement code created. Send via WhatsApp.':'R100 payment approved. Send the access code via WhatsApp.';
    msg(result);memberAction(result);if(isPayment)$('fansPaymentMessage').textContent=result;
    if(data.code)$('fansCodeBox').scrollIntoView({behavior:'smooth',block:'center'});
    else if(action==='delete'||action==='revoke')$('fansMemberActionStatus').scrollIntoView({behavior:'smooth',block:'nearest'});
  }catch(e){const error='Could not complete action: '+err(e);msg(error);memberAction(error);if(isPayment)$('fansPaymentMessage').textContent=error;else $('fansMemberActionStatus').scrollIntoView({behavior:'smooth',block:'nearest'});}
  finally{busy=false;submit.disabled=false;}
}
function clearCode(){$('fansCodeBox').hidden=true;$('fansCode').textContent='';$('fansSendCode').removeAttribute('href');$('fansCodeExpiry').textContent='';}
// Use the same pointer interaction for queued files and saved photos.
function dragHandle(card, list, commit) {
  const grip=button('⠿ Drag',()=>{});
  grip.className='orderGrip';
  grip.title='Drag to move, or use the arrow keys';
  const index=node=>Array.prototype.indexOf.call(list.children,node);
  grip.onkeydown=e=>{
    const step={ArrowLeft:-1,ArrowUp:-1,ArrowRight:1,ArrowDown:1}[e.key];
    if(!step||busy)return;
    e.preventDefault();
    const i=index(card);
    if(list.children[i+step])commit(i,i+step);
  };
  grip.onpointerdown=e=>{
    if(busy||!e.isPrimary||e.button!==0||list.children.length<2)return;
    grip.setPointerCapture(e.pointerId);
    let target,raf,x=e.clientX,y=e.clientY;
    const scroll=$('adminModal').querySelector('.admin-card');
    function highlight(){
      target?.classList.remove('dropHere');
      target=document.elementFromPoint(x,y)?.closest('.fans-admin-photo,.fans-upload-tile');
      if(target===card||target?.parentNode!==list)target=null;
      target?.classList.add('dropHere');
    }
    function tick(){
      if(!card.isConnected)return stop();
      const bounds=scroll.getBoundingClientRect();
      const delta=y<bounds.top+65?-9:y>Math.min(innerHeight,bounds.bottom)-90?9:0;
      if(delta){scroll.scrollTop+=delta;highlight();}
      raf=requestAnimationFrame(tick);
    }
    function stop(){
      cancelAnimationFrame(raf);
      target?.classList.remove('dropHere');
      card.classList.remove('movingPhoto');
      grip.onpointermove=grip.onpointerup=grip.onpointercancel=grip.onlostpointercapture=null;
    }
    grip.onpointermove=ev=>{
      x=ev.clientX;y=ev.clientY;
      if(!raf&&Math.hypot(x-e.clientX,y-e.clientY)<5)return;
      if(!raf){card.classList.add('movingPhoto');tick();}
      highlight();
    };
    grip.onpointerup=ev=>{
      if(raf){x=ev.clientX;y=ev.clientY;highlight();}
      stop();
      if(target&&!busy&&card.isConnected)commit(index(card),index(target));
    };
    grip.onpointercancel=grip.onlostpointercapture=stop;
  };
  return grip;
}
async function move(i,target){
  if(!photos[i]||!photos[target]||busy||target===i)return;
  const original=photos, reordered=photos.slice(), generation=photoGeneration;
  reordered.splice(target,0,reordered.splice(i,1)[0]);
  busy=true;
  const list=$('fansPhotoList');
  list.setAttribute('aria-busy','true');
  photoStatus('Saving photo order…');
  try{
    await admin();
    if(generation!==photoGeneration)return;
    const rows=reordered.map((p,n)=>({id:p.id,sort_order:n,created_at:p.created_at}));
    const {error}=await db.from('mba_fans_photos').upsert(rows);
    if(error)throw error;
    if(generation!==photoGeneration||original!==photos){if(galleryActive())await refresh();return;}
    photos=rows;
    const card=list.children[i],dest=list.children[target];
    dest[i<target?'after':'before'](card);
    Array.from(list.children).forEach((node,n)=>{
      const number=n+1;
      node.dataset.number=number;
      node.querySelector('strong').textContent='Photo '+number;
      node.querySelector('input').setAttribute('aria-label','Select photo '+number);
      node.querySelector('img').alt='Private watermarked photograph '+number;
      const [up,down]=node.querySelectorAll('.fans-admin-actions button');
      up.disabled=n===0;down.disabled=n===photos.length-1;
      up.setAttribute('aria-label','Move photo '+number+' earlier');
      down.setAttribute('aria-label','Move photo '+number+' later');
    });
    card.querySelector('.orderGrip').focus({preventScroll:true});
    photoStatus('Saved · Photo '+(i+1)+' moved to position '+(target+1));
    orderNotice('Saved at position '+(target+1));
  }catch(e){
    if(generation===photoGeneration){
      photoStatus('Could not save order. '+err(e));
      orderNotice('Order not confirmed. Refresh photos to check.');
    }
  }finally{busy=false;list.removeAttribute('aria-busy');renderSelection();}
}
function orderNotice(text){
  const note=el('div',text,'ashNotice');
  photoPanel().append(note);setTimeout(()=>note.remove(),3000);
}
async function removePhoto(p){return deletePhotos([p.id]);}
async function deletePhotos(ids){
  const valid=[...new Set(ids)].filter(id=>photos.some(p=>p.id===id));
  if(busy||!valid.length)return;
  const i=photos.findIndex(p=>p.id===valid[0]);
  const prompt=valid.length===1?'Permanently delete photo '+(i+1)+' from your gallery?':'Permanently delete '+valid.length+' selected photographs from your gallery?';
  if(!confirm(prompt+' This cannot be undone.'))return;
  busy=true;renderSelection();photoStatus('Deleting selected photographs…');$('fansViewerDelete').disabled=true;
  const removed=[];const warnings=[];
  try{
    await admin();
    for(const group of chunks(valid,80)){
      const {data,error}=await db.from('mba_fans_photos').delete().in('id',group).select('id');
      if(error){warnings.push(err(error));break;}
      const deleted=(data||[]).map(row=>row.id).filter(id=>group.includes(id));
      removed.push(...deleted);
      if(deleted.length!==group.length)warnings.push('Some selected photos were not deleted.');
      if(deleted.length){
        const results=await Promise.allSettled([
          db.storage.from(PRIVATE).remove(deleted.flatMap(id=>['full/'+id+'.webp','thumb/'+id+'.webp'])),
          db.storage.from(PREVIEW).remove(deleted.map(id=>id+'.webp'))
        ]);
        if(results.some(r=>r.status==='rejected'||r.value?.error))warnings.push('Some storage files could not be removed. Check Supabase Storage for leftovers.');
      }
    }
    for(const id of removed)selectedPhotos.delete(id);
    if(removed.includes(viewerId))closeViewer();
    await refresh();
    const result=removed.length+' photograph'+(removed.length===1?'':'s')+' deleted.'+(warnings.length?' '+[...new Set(warnings)].join(' '):'');
    photoStatus(result);msg(result);
  }catch(e){photoStatus('Delete failed: '+err(e));msg('Delete failed: '+err(e));}
  finally{busy=false;$('fansViewerDelete').disabled=false;renderSelection();}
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
    const member=members.find(m=>m.phone===r.phone);
    if(r.kind==='payment')buttons.append(button('Review R100 payment',()=>selectPayment(member,r)));
    else if(member?.revoked&&Date.parse(member.expires_at)>Date.now())buttons.append(button('Restore access',()=>{if(confirm('Have you verified the customer’s identity? Restore their remaining paid membership and replace the code?'))issue(r.phone,r.name,'restore','',member.id,r.id);}));
    else if(member&&Date.parse(member.expires_at)<=Date.now())buttons.append(el('span','Paid period expired. Verify a new R100 payment to renew.','admin-help'));
    else buttons.append(button('Reset code',()=>{if(confirm('Have you verified the customer’s identity and original WhatsApp number? This replaces their existing code.'))issue(r.phone,r.name,'reset','',member?.id||null,r.id);}));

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
$('fansPaymentForm').onsubmit=e=>{e.preventDefault();if(busy)return;try{const p=phone($('fansMemberPhone').value),n=$('fansMemberName').value.trim(),r=$('fansPaymentRef').value.trim();if(!r)throw Error('Enter the unique transaction ID for this R100 payment.');if(!confirm('Confirm that you have verified a NEW R100 payment in your bank account?'))return;issue(p,n,selection?.action||'approve',r,selection?.memberId||null,selection?.requestId||null);}catch(e){$('fansPaymentMessage').textContent=err(e);msg(err(e));}};
$('fansCancelPayment').onclick=resetPaymentForm;
$('fansRefreshApp').onclick=async()=>{if(busy)return;if(!confirm('Refresh the app to check for updates? Unsaved form entries will be lost.'))return;msg('Checking for the latest app version…');try{const reg=await navigator.serviceWorker?.getRegistration();await reg?.update();}catch(e){console.warn('App update check failed',e);}const url=new URL(location.href);url.searchParams.set('fans','1');url.searchParams.set('refresh',Date.now().toString());location.replace(url.href);};

function uploadKey(file){return [file.name,file.size,file.lastModified,file.type].join('|');}
function renderUploadQueue(){
  const list=$('fansUploadPreviews');list.replaceChildren();$('fansUploadQueue').hidden=!pendingUploads.length;
  $('fansUploadCount').textContent=pendingUploads.length+' selected';
  $('fansUploadButton').disabled=busy||!pendingUploads.length;
  $('fansUploadButton').textContent=pendingUploads.length?'Watermark & upload '+pendingUploads.length+' photo'+(pendingUploads.length===1?'':'s'):'Watermark & upload';
  $('fansClearUploads').disabled=busy;$('fansFiles').disabled=busy;
  for(const item of pendingUploads){
    const tile=el('article',null,'fans-upload-tile');const img=el('img');img.src=item.url;img.alt=item.file.name;img.loading='lazy';img.draggable=false;
    const name=el('span',item.file.name);name.title=item.file.name;
    const remove=button('Remove',()=>{if(busy)return;URL.revokeObjectURL(item.url);pendingUploads=pendingUploads.filter(i=>i!==item);renderUploadQueue();});remove.disabled=busy;
    const grip=dragHandle(tile,list,(from,to)=>{
      pendingUploads.splice(to,0,pendingUploads.splice(from,1)[0]);
      renderUploadQueue();
      list.children[to].querySelector('.orderGrip').focus();
      uploadStatus('Photo moved to position '+(to+1)+'. Upload to publish.');
    });
    grip.disabled=busy;
    tile.append(img,name,grip,remove);list.append(tile);
  }
}
function clearUploadQueue(){for(const item of pendingUploads)URL.revokeObjectURL(item.url);pendingUploads=[];$('fansFiles').value='';renderUploadQueue();}
$('fansFiles').onchange=()=>{if(busy)return;let skipped=0;for(const file of Array.from($('fansFiles').files||[])){
  if(!/^image\/(jpeg|png|webp|avif|heic|heif)$/i.test(file.type)||file.size>30000000){skipped++;continue;}
  const key=uploadKey(file);if(pendingUploads.some(i=>i.key===key)){skipped++;continue;}
  pendingUploads.push({file,key,url:URL.createObjectURL(file)});
} $('fansFiles').value='';renderUploadQueue();uploadStatus(skipped?skipped+' duplicate or unsupported file(s) skipped.':'Review selected photographs before uploading.');};
$('fansClearUploads').onclick=()=>{if(!busy){clearUploadQueue();uploadStatus('Selection cleared.');}};
$('fansUploadForm').onsubmit=async e=>{
  e.preventDefault();if(busy||!pendingUploads.length)return;const files=pendingUploads.slice();busy=true;renderUploadQueue();let done=0;const errors=[];
  try{await admin();const max=photos.reduce((n,p)=>Math.max(n,p.sort_order),-1);
    for(const item of files){
      if(!pendingUploads.includes(item))break; // sign-out clears the remaining upload queue
      uploadStatus('Watermarking and uploading '+(done+errors.length+1)+' / '+files.length+'…');
      try{await process(item.file,max+1+done);done++;URL.revokeObjectURL(item.url);pendingUploads=pendingUploads.filter(x=>x!==item);}
      catch(e){errors.push(item.file.name+': '+err(e));}
      renderUploadQueue();
    }
    await refresh();const text='Uploaded '+done+' of '+files.length+'. '+(errors.length?'Failed files remain selected for retry: '+errors.join('; '):'All uploaded photographs are watermarked.');uploadStatus(text);msg(text);
  }catch(e){uploadStatus(err(e));msg(err(e));}
  finally{busy=false;renderUploadQueue();}
};
$('fansRefresh').onclick=refresh;$('fansMemberFilter').onchange=memberList;$('fansMemberSearch').oninput=memberList;$('fansRevenueYear').onchange=memberList;$('fansRevenueMonth').onchange=memberList;$('fansCopyCode').onclick=async()=>{try{await navigator.clipboard.writeText($('fansCode').textContent);msg('Access code copied.');}catch{msg('Select and copy the access code manually.');}};
$('fansHideCode').onclick=clearCode;
$('logoutBtn')?.addEventListener('click',()=>{loadEpoch++;deactivateGallery();clearUploadQueue();stopAlerts();clearCode();resetPaymentForm();memberAction('');members=[];payments=[];photos=[];$('fansMembers').replaceChildren();$('fansMemberName').value='';$('fansMemberPhone').value='';$('fansPaymentRef').value='';$('fansMemberSearch').value='';$('fansFiles').value='';});
const now=new Date(),parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg',year:'numeric',month:'2-digit'}).formatToParts(now);$('fansRevenueYear').value=parts.find(x=>x.type==='year').value;$('fansRevenueMonth').value=parts.find(x=>x.type==='month').value;
return {refresh,clearCode,startAlerts,stopAlerts,loadRequests,deactivateGallery};
})();
