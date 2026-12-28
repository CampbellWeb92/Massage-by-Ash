(() => {
'use strict';
const $=id=>document.getElementById(id);
const config={url:window.SCHEDULE_SUPABASE_URL,key:window.SCHEDULE_SUPABASE_PUBLISHABLE_KEY};
const db=window.supabase?.createClient(config.url,config.key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'mba-fans-public-v2'}});
const wa=message=>'https://wa.me/27795567346?text='+encodeURIComponent(message);
const phone=input=>{let s=input.replace(/\D/g,'');if(s.startsWith('00'))s=s.slice(2);if(s.startsWith('0')&&s.length===10)s='27'+s.slice(1);if(!/^[1-9]\d{7,14}$/.test(s))throw Error('Enter a valid WhatsApp number including country code.');return s;};
const TOKEN_KEY='mba-fans-server-session-v2';
let token=null;try{token=localStorage.getItem(TOKEN_KEY);}catch{}
let rows=[],member=null,observer,generation=0,viewerGeneration=0,index=0,urls=new Set(),viewerUrl=null,checking=false,sessionEpoch=0,started=false;
const status=text=>{$('accessStatus').textContent=text;};
function saveToken(value){sessionEpoch++;token=value;try{if(value)localStorage.setItem(TOKEN_KEY,value);else localStorage.removeItem(TOKEN_KEY);}catch{}}
async function api(action,data={},image=false){
  if(!config.url||!config.key)throw Error('Gallery connection unavailable.');
  const response=await fetch(config.url.replace(/\/$/,'')+'/functions/v1/mba-fans-access',{method:'POST',headers:{apikey:config.key,'Content-Type':'application/json'},body:JSON.stringify({action,...data}),cache:'no-store'});
  if(!response.ok){const body=await response.json().catch(()=>({}));const e=Error(body.error||'Gallery connection failed. Please try again.');e.status=response.status;throw e;}
  return image?response.blob():response.json();
}
function closeViewer(){viewerGeneration++;if($('viewer').open)$('viewer').close();$('viewerImage').removeAttribute('src');if(viewerUrl){URL.revokeObjectURL(viewerUrl);viewerUrl=null;}}
function revokeGrid(){observer?.disconnect();for(const u of urls)URL.revokeObjectURL(u);urls.clear();}
function setLocked(message='Gallery locked. Enter your personal access code to view.',clear=true){
  if(clear)saveToken(null);member=null;closeViewer();render();status(message);
}
function preview(id){return db.storage.from('mba-fans-preview').getPublicUrl(id+'.webp').data.publicUrl;}
function active(){return !!member&&!!token&&Date.parse(member.expires_at)>Date.now();}
function render(){
  generation++;const g=generation;revokeGrid();const grid=$('gallery');grid.replaceChildren();$('photoCount').textContent=rows.length+' photographs';
  $('logout').hidden=!active();$('showLogin').hidden=active();
  if(active())status('Unlocked until '+new Date(member.expires_at).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})+' (SA time).');
  if(active()&&'IntersectionObserver' in window)observer=new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;observer.unobserve(entry.target);loadThumb(entry.target,g);}}, {rootMargin:'250px'});
  rows.forEach((r,i)=>{
    const b=document.createElement('button');b.type='button';b.className='fan-tile'+(active()?' unlocked':'');b.setAttribute('aria-label',active()?'Open photo '+(i+1):'Unlock photo '+(i+1));
    const img=document.createElement('img');img.alt='Gallery photo '+(i+1);img.loading='lazy';img.draggable=false;img.src=preview(r.id);img.dataset.id=r.id;
    const lock=document.createElement('div');lock.className='lock';const span=document.createElement('span');span.textContent='🔒 Locked';lock.append(span);b.append(img,lock);grid.append(b);
    b.addEventListener('click',()=>active()?openViewer(i):$('payDialog').showModal());
    if(active()){if(observer)observer.observe(img);else loadThumb(img,g);}
  });
  $('galleryStatus').textContent=rows.length?'':'The gallery is being prepared. Please check back soon.';
}
// Limit concurrent image transfers for phones; each is independently authorized.
let transfers=0;const queue=[];
function requestImage(id,size,credential){return new Promise((resolve,reject)=>{queue.push({id,size,credential,resolve,reject});pump();});}
function pump(){while(transfers<4&&queue.length){const next=queue.shift();if(next.credential!==token){next.reject(Error('Session changed'));continue;}transfers++;api('image',{token:next.credential,id:next.id,size:next.size},true).then(next.resolve,next.reject).finally(()=>{transfers--;pump();});}}
async function loadThumb(img,g){
  try{const blob=await requestImage(img.dataset.id,'thumb',token);if(g!==generation||!active())return;const u=URL.createObjectURL(blob);urls.add(u);img.src=u;}catch(e){if(g!==generation||!active())return;if(e.status===401){setLocked('Access expired or revoked. Enter your current code.');return;}img.alt='Unable to load preview; tap to open full photo';$('galleryStatus').textContent='Some previews could not load. Tap a photograph to retry in full screen.';}
}
async function list(){
  if(!db)throw Error('Gallery connection unavailable.');
  const all=[];for(let from=0;;from+=500){const {data,error}=await db.from('mba_fans_photos').select('id,sort_order,created_at').order('sort_order').order('created_at').order('id').range(from,from+499);if(error)throw error;all.push(...data);if(data.length<500)break;}
  rows=all;render();
}
async function checkAccess(){
  if(checking||!token)return;checking=true;const epoch=sessionEpoch;
  try{const data=await api('session',{token});if(epoch!==sessionEpoch)return;if(!data.expires_at||Date.parse(data.expires_at)<=Date.now()){setLocked('Your gallery membership has expired. Renew to unlock.');return;}
    const changed=member?.expires_at!==data.expires_at;member=data;if(changed)render();
  }catch(e){if(epoch!==sessionEpoch)return;if(e.status===401)setLocked(e.message);else setLocked('Unable to verify access right now. Reconnect or enter your code again.',false);}finally{checking=false;}
}
async function openViewer(i){
  if(!active()){setLocked('Enter your active access code again.',false);return;}if(!rows.length)return;
  index=(i+rows.length)%rows.length;const ticket=++viewerGeneration;
  if(!$('viewer').open)$('viewer').showModal();
  $('viewerCounter').textContent=(index+1)+' / '+rows.length;$('viewerStatus').textContent='Loading photograph…';$('viewerImage').removeAttribute('src');
  if(viewerUrl){URL.revokeObjectURL(viewerUrl);viewerUrl=null;}
  try{const blob=await requestImage(rows[index].id,'full',token);if(ticket!==viewerGeneration||!active()||!$('viewer').open)return;viewerUrl=URL.createObjectURL(blob);$('viewerImage').src=viewerUrl;$('viewerStatus').textContent='';}
  catch(e){if(ticket!==viewerGeneration)return;if(e.status===401)setLocked(e.message);else $('viewerStatus').textContent=e.message||'Unable to load photograph. Try again.';}
}
$('showPay').onclick=()=>$('payDialog').showModal();$('showLogin').onclick=()=>$('loginDialog').showModal();
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$(b.dataset.close).close());
function openWhatsApp(message){location.href=wa(message);}
$('payForm').onsubmit=async e=>{e.preventDefault();const b=$('submitPayment');b.disabled=true;$('payError').textContent='Sending your request to Ash’s schedule app…';try{
  const p=phone($('customerPhone').value),n=$('customerName').value.trim(),m=$('method').value,r=$('reference').value.trim();
  await api('request',{kind:'payment',name:n,phone:p,method:m,reference:r});
  const msg='Hello Ash, I have paid R100 for 30-day Fans Gallery access.\nName: '+n+'\nWhatsApp: +'+p+'\nPayment method: '+m+'\nBank reference: '+r+'\nI will attach my proof of payment. Please confirm and send my access code.';
  $('payError').textContent='Request sent to Ash. Attach your proof of payment in WhatsApp.';$('payWhatsApp').href=wa(msg);$('payWhatsApp').hidden=false;openWhatsApp(msg);
}catch(err){$('payError').textContent=err.message; }finally{b.disabled=false;}};
function openRecovery(e){e.preventDefault();if($('loginDialog').open)$('loginDialog').close();$('recoveryPhone').value=$('loginPhone').value;$('recoveryDialog').showModal();}
$('recover').onclick=openRecovery;$('recoverLogin').onclick=openRecovery;
$('recoveryForm').onsubmit=async e=>{e.preventDefault();const b=$('submitRecovery');b.disabled=true;$('recoveryError').textContent='Sending recovery request…';try{
  const p=phone($('recoveryPhone').value),n=$('recoveryName').value.trim();await api('request',{kind:'recovery',name:n,phone:p});
  const message='Hello Ash, please help me retrieve my Fans Gallery access code.\nName: '+n+'\nWhatsApp: +'+p;
  $('recoveryError').textContent='Recovery request sent. Please continue on WhatsApp.';$('recoveryWhatsApp').href=wa(message);$('recoveryWhatsApp').hidden=false;openWhatsApp(message);
}catch(err){$('recoveryError').textContent=err.message;}finally{b.disabled=false;}};
$('loginForm').onsubmit=async e=>{e.preventDefault();const b=$('unlock');b.disabled=true;$('loginError').textContent='Verifying…';try{
  const p=phone($('loginPhone').value),c=$('loginCode').value.replace(/[\s-]/g,'').toUpperCase();if(!/^[0-9A-F]{24}$/.test(c))throw Error('Please paste the complete 24-character code from WhatsApp.');
  const data=await api('login',{phone:p,code:c});if(!data.token||!data.expires_at)throw Error('The server did not return gallery access.');
  saveToken(data.token);member={expires_at:data.expires_at};render();
  $('loginCode').value='';$('loginError').textContent='';$('loginDialog').close();
  try{await list();}catch(err){$('galleryStatus').textContent='Code accepted, but the photographs could not load. Refresh the page to retry.';}
}catch(err){$('loginError').textContent=err.message||'Unable to unlock the gallery.';}finally{b.disabled=false;}};
$('logout').onclick=async()=>{if(!confirm('Sign out and lock the gallery? You can use the same code until your membership expires.'))return;const old=token;setLocked();if(old)api('logout',{token:old}).catch(()=>{});};
$('viewerClose').onclick=closeViewer;$('viewer').addEventListener('cancel',e=>{e.preventDefault();closeViewer();});$('viewer').addEventListener('close',()=>{if(viewerUrl){URL.revokeObjectURL(viewerUrl);viewerUrl=null;}});
$('prev').onclick=()=>openViewer(index-1);$('next').onclick=()=>openViewer(index+1);
document.addEventListener('keydown',e=>{if(!$('viewer').open)return;if(e.key==='ArrowLeft'){e.preventDefault();openViewer(index-1);}if(e.key==='ArrowRight'){e.preventDefault();openViewer(index+1);}});
let sx=0;$('viewer').addEventListener('touchstart',e=>{sx=e.changedTouches[0].clientX;},{passive:true});$('viewer').addEventListener('touchend',e=>{const d=e.changedTouches[0].clientX-sx;if(Math.abs(d)>55)openViewer(index+(d<0?1:-1));},{passive:true});
document.addEventListener('contextmenu',e=>{if(e.target.closest('.fan-grid,.viewer,.fans-logo'))e.preventDefault();});document.addEventListener('dragstart',e=>{if(e.target.tagName==='IMG')e.preventDefault();});
async function start(){if(started)return;started=true;try{await list();if(token)await checkAccess();else status('Gallery locked. Enter your personal access code to view.');}catch(e){$('galleryStatus').textContent='Gallery unavailable. Refresh to try again.';status('Gallery connection is not ready.');if(token)checkAccess();}}
$('ageDialog').addEventListener('cancel',e=>e.preventDefault());$('ageYes').onclick=()=>{sessionStorage.setItem('massageByAshAgeVerifiedSessionV4','true');$('ageDialog').close();start();};if(sessionStorage.getItem('massageByAshAgeVerifiedSessionV4'))start();else $('ageDialog').showModal();
setInterval(()=>{if(member&&Date.parse(member.expires_at)<=Date.now())setLocked('Your gallery membership has expired. Renew to unlock.');},1000);
setInterval(()=>{if(started&&token)checkAccess();},30000);document.addEventListener('visibilitychange',()=>{if(started&&!document.hidden&&token)checkAccess();});
})();
