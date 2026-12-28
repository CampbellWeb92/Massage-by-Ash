(() => {
'use strict';
const $ = id=>document.getElementById(id);
const config = {url:window.SCHEDULE_SUPABASE_URL,key:window.SCHEDULE_SUPABASE_PUBLISHABLE_KEY};
const db = window.supabase?.createClient(config.url,config.key,{auth:{storageKey:'mba-exclusive-fans-v1',detectSessionInUrl:false}});
const wa = (message)=>'https://wa.me/27795567346?text='+encodeURIComponent(message);
const phone = (input)=>{let s=input.replace(/\D/g,''); if(s.startsWith('00'))s=s.slice(2); if(s.startsWith('0')&&s.length===10)s='27'+s.slice(1); if(!/^[1-9]\d{7,14}$/.test(s))throw Error('Enter a valid WhatsApp number including country code.');return s;};
let rows=[], member=null, observer, generation=0, viewerGeneration=0, index=0, urls=new Set(), viewerUrl=null, checking=false;
function status(text){$('accessStatus').textContent=text;}
function closeViewer(){viewerGeneration++;if($('viewer').open)$('viewer').close();$('viewerImage').removeAttribute('src');if(viewerUrl){URL.revokeObjectURL(viewerUrl);viewerUrl=null;}}
function revokeGrid(){observer?.disconnect();for(const u of urls)URL.revokeObjectURL(u);urls.clear();}
function setLocked(){member=null;closeViewer();render();status('Gallery locked. Enter your personal access code to view.');}
function preview(id){return db.storage.from('mba-fans-preview').getPublicUrl(id+'.webp').data.publicUrl;}
function render(){
  generation++; const g=generation; revokeGrid();const grid=$('gallery');grid.replaceChildren();$('photoCount').textContent=rows.length+' photographs';
  $('logout').hidden=!member;$('showLogin').hidden=!!member;
  if(member)status('Unlocked until '+new Date(member.expires_at).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})+' (SA time).');
  if(member)observer=new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;observer.unobserve(entry.target);const img=entry.target;loadThumb(img,g);}}, {rootMargin:'250px'});
  rows.forEach((r,i)=>{
    const b=document.createElement('button');b.type='button';b.className='fan-tile'+(member?' unlocked':'');b.setAttribute('aria-label',member?'Open photo '+(i+1):'Unlock photo '+(i+1));
    const img=document.createElement('img');img.alt='Gallery photo '+(i+1);img.loading='lazy';img.draggable=false;img.src=preview(r.id);img.dataset.id=r.id;
    const lock=document.createElement('div');lock.className='lock';const span=document.createElement('span');span.textContent='🔒 Locked';lock.append(span);b.append(img,lock);grid.append(b);
    b.addEventListener('click',()=>member?openViewer(i):$('payDialog').showModal());
    if(member)observer.observe(img);
  });
  $('galleryStatus').textContent=rows.length?'': 'The gallery is being prepared. Please check back soon.';
}
async function loadThumb(img,g){
  try{const {data,error}=await db.storage.from('mba-fans-private').download('thumb/'+img.dataset.id+'.webp');if(error)throw error;if(g!==generation||!member)return;const u=URL.createObjectURL(data);urls.add(u);img.src=u;}catch(e){if(g===generation&&member){img.alt='Unable to load photo';checkAccess();}}
}
async function list(){
  if(!db)throw Error('Gallery connection unavailable.');
  const all=[];for(let from=0;;from+=500){const {data,error}=await db.from('mba_fans_photos').select('id,sort_order,created_at').order('sort_order').order('created_at').order('id').range(from,from+499);if(error)throw error;all.push(...data);if(data.length<500)break;}
  rows=all;render();
}
async function checkAccess(){
  if(!db||checking)return;checking=true;
  try{const {data:{session}}=await db.auth.getSession();if(!session){if(member)setLocked();else status('Gallery locked. Enter your personal access code to view.');return;}
    const {data,error}=await db.from('mba_fans_members').select('expires_at,revoked').eq('bound_user_id',session.user.id).maybeSingle();
    if(error)throw error;
    if(!data||data.revoked||Date.parse(data.expires_at)<=Date.now()){if(member)setLocked();else status('Gallery locked. Enter your personal access code to view.');return;}
    const changed=member?.expires_at!==data.expires_at;member=data;if(changed)render();
  }catch(e){if(member)setLocked();status('Unable to verify access. Please reconnect and try again.');}finally{checking=false;}
}
async function openViewer(i){
  if(!member||Date.parse(member.expires_at)<=Date.now()){setLocked();return;}
  index=(i+rows.length)%rows.length;const ticket=++viewerGeneration;
  if(!$('viewer').open)$('viewer').showModal();
  $('viewerCounter').textContent=(index+1)+' / '+rows.length;$('viewerStatus').textContent='Loading photograph…';$('viewerImage').removeAttribute('src');
  if(viewerUrl){URL.revokeObjectURL(viewerUrl);viewerUrl=null;}
  try{const {data,error}=await db.storage.from('mba-fans-private').download('full/'+rows[index].id+'.webp');if(error)throw error;if(ticket!==viewerGeneration||!member||!$('viewer').open)return;viewerUrl=URL.createObjectURL(data);$('viewerImage').src=viewerUrl;$('viewerStatus').textContent='';}
  catch(e){if(ticket===viewerGeneration){$('viewerStatus').textContent='Unable to load this photograph.';checkAccess();}}
}
$('showPay').onclick=()=>$('payDialog').showModal();$('showLogin').onclick=()=>$('loginDialog').showModal();
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$(b.dataset.close).close());
$('payForm').onsubmit=e=>{e.preventDefault();try{const p=phone($('customerPhone').value);const msg='Hello Ash, I have paid R150 for 30-day Fans Gallery access.\nName: '+$('customerName').value.trim()+'\nWhatsApp: +'+p+'\nPayment method: '+$('method').value+'\nBank reference: '+$('reference').value.trim()+'\nI will attach my proof of payment. Please confirm and send my access code.';location.href=wa(msg);}catch(err){$('payError').textContent=err.message;}};
$('recoverLogin').onclick=e=>{e.preventDefault();let p='';try{p='\nWhatsApp: +'+phone($('loginPhone').value);}catch{}location.href=wa('Hello Ash, please help me retrieve my Fans Gallery access code.'+p);};
$('loginForm').onsubmit=async e=>{e.preventDefault();const b=$('unlock');b.disabled=true;$('loginError').textContent='Verifying…';try{
  if(!db)throw Error('Gallery connection unavailable.');
  const p=phone($('loginPhone').value),c=$('loginCode').value.replace(/[\s-]/g,'').toUpperCase();if(!/^[0-9A-F]{24}$/.test(c))throw Error('Please paste the complete 24-character code from WhatsApp.');
  const {data:{session}}=await db.auth.getSession();if(!session){const {error}=await db.auth.signInAnonymously();if(error)throw error;}else if(!session.user.is_anonymous){await db.auth.signOut({scope:'local'});const {error}=await db.auth.signInAnonymously();if(error)throw error;}
  const {error}=await db.rpc('mba_fans_redeem',{p_phone:p,p_code:c});if(error)throw error;
  $('loginCode').value='';$('loginError').textContent='';$('loginDialog').close();await checkAccess();
}catch(err){$('loginError').textContent=err.message||'Unable to unlock the gallery.';}finally{b.disabled=false;}};
$('logout').onclick=async()=>{if(!confirm('Signing out locks this device. You will need a replacement code to unlock it again. Continue?'))return;await db.auth.signOut({scope:'local'});setLocked();};
$('viewerClose').onclick=closeViewer;$('viewer').addEventListener('cancel',e=>{e.preventDefault();closeViewer();});$('viewer').addEventListener('close',()=>{if(viewerUrl){URL.revokeObjectURL(viewerUrl);viewerUrl=null;}});
$('prev').onclick=()=>openViewer(index-1);$('next').onclick=()=>openViewer(index+1);
document.addEventListener('keydown',e=>{if(!$('viewer').open)return;if(e.key==='ArrowLeft'){e.preventDefault();openViewer(index-1);}if(e.key==='ArrowRight'){e.preventDefault();openViewer(index+1);}});
let sx=0;$('viewer').addEventListener('touchstart',e=>{sx=e.changedTouches[0].clientX;},{passive:true});$('viewer').addEventListener('touchend',e=>{const d=e.changedTouches[0].clientX-sx;if(Math.abs(d)>55)openViewer(index+(d<0?1:-1));},{passive:true});
document.addEventListener('contextmenu',e=>{if(e.target.closest('.fan-grid,.viewer,.fans-logo'))e.preventDefault();});document.addEventListener('dragstart',e=>{if(e.target.tagName==='IMG')e.preventDefault();});
let started=false;async function start(){if(started)return;started=true;try{await list();await checkAccess();}catch(e){$('galleryStatus').textContent='Gallery unavailable. Please try again later.';status('Gallery setup or connection is not ready.');}}
$('ageDialog').addEventListener('cancel',e=>e.preventDefault());$('ageYes').onclick=()=>{sessionStorage.setItem('massageByAshAgeVerifiedSessionV4','true');$('ageDialog').close();start();};if(sessionStorage.getItem('massageByAshAgeVerifiedSessionV4'))start();else $('ageDialog').showModal();
setInterval(()=>{if(member&&Date.parse(member.expires_at)<=Date.now())setLocked();},1000);
setInterval(()=>{if(started)checkAccess();},30000);
document.addEventListener('visibilitychange',()=>{if(started&&!document.hidden)checkAccess();});
})();
