window.WheelAdmin=(()=>{
 const root=document.getElementById('wheelAdmin'), labels=['R500 off 60 min','R200 off any','OnlyFans · 1 month','Gallery · 30 days','Better luck A','Better luck B','R100 off any session','R250 off 60 min'];
 let version=0,round,entries=[],busy=false;
 const find=s=>root.querySelector(s);
 function clear(){version++;root.replaceChildren();round=null;entries=[];busy=false;}
 const date=x=>new Date(x).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'});
 const make=(el,txt,parent)=>{const n=document.createElement(el);n.textContent=txt;parent.append(n);return n;};
 function btn(txt,parent,fn){const n=make('button',txt,parent);n.type='button';n.className='admin-outline';n.onclick=fn;}
 function wa(txt,parent,phone,msg){
 const n=make('a',txt,parent);n.href='https://wa.me/'+phone+'?text='+encodeURIComponent(msg);n.target='_blank';n.rel='noopener noreferrer';n.className='admin-outline';
 }
 async function call(op,args={}){
 const {data,error}=await db.rpc('mba_wheel_admin',{op,args:{...args,round:round?.id}});
 if(error)throw error;return data;
 }
 async function load(op='list',args={}){
 if(busy)return;
 const key=++version;busy=true;
 if(!round)root.textContent='Loading Spin & Win…';
 try{
 let gift;
 if(op!=='list')gift=await call(op,args);
 if(key!==version)return;
 if(gift?.code){
 const box=find('.gift');box.replaceChildren();
 make('p','Gallery granted until '+date(gift.expires_at)+' SAST. New code '+gift.code,box);
 wa('Send gallery code',box,gift.phone,'Your complimentary Massage by Ash gallery access is active until '+date(gift.expires_at)+' SAST. Open https://massagebyash.co.za/fans.html and use your new code '+gift.code);
 box.scrollIntoView({block:'center'});
 }
 const data=await call('list');if(key!==version)return;
 round=data.round;entries=data.entries;
 render(gift,op);
 if(op==='invite'||op==='extra')window.SpinAlerts?.refresh();
 }catch(e){if(key!==version)return;
 if(!round)root.textContent='Spin & Win unavailable. '+e.message;
 else alert(e.message+' Refresh to check the latest status.');}
 finally{if(key===version)busy=false;}
 }
 function render(gift,op){
 const oldGift=find('.gift');
 root.innerHTML=`<style>
 #wheelAdmin{padding:10px 0 100px;overflow-wrap:anywhere;text-align:left}
 #wheelAdmin article,#wheelAdmin details,#wheelAdmin form,#wheelAdmin .gift:not(:empty){background:#092e27;color:#fff9ef;border:1px solid #b99d675e;border-radius:16px;padding:15px;margin:12px 0}
 #wheelAdmin h2,#wheelAdmin strong,#wheelAdmin summary{color:#dfc18d}
 #wheelAdmin summary{cursor:pointer}#wheelAdmin p{font-size:14px;line-height:1.5;margin:9px 0}
 #wheelAdmin a,#wheelAdmin button{display:inline-block;width:auto;margin:5px 5px 3px 0;padding:10px 13px;font-size:14px;cursor:pointer;text-decoration:none}
 #wheelAdmin input:not([type=checkbox]),#wheelAdmin select{padding:10px;border:1px solid #a28b62;border-radius:10px;background:#021f19;color:white;width:100%;min-width:0;font-size:16px;margin:4px 0}
 #wheelAdmin input[type=checkbox]{width:auto}#wheelAdmin .line{display:grid;grid-template-columns:1fr 66px 72px;align-items:center;gap:6px;font-size:13px}
 </style><h2>Spin &amp; Win</h2><div class="gift"></div>
 <p class="stats"></p><button class="admin-outline" type="button" id="wheelRefresh">Refresh</button>
 <details><summary>Odds, prize limits &amp; promotions</summary>
 <p>Set percentages in 0.5% steps totalling 100%. A limit of 0 means unlimited. Reaching a limit pauses all new spins. Raise the limit or redistribute the odds before resuming.</p>
 <form id="configure"><div class="line"><b>Prize · won</b><b>Odds %</b><b>Limit</b></div><div class="lines"></div>
 <p class="sum"></p><label>Voucher validity in days<input type="number" name="days" min="1" max="365" required></label>
 <label><input type="checkbox" name="paused"> Pause promotion</label><br>
 <button class="admin-primary">Save settings</button></form>
 <p>On the 1st at midnight South African time, unused links close and prize counts reset. Odds and limits carry over. Manual pauses stay in place. Vouchers keep their original expiry. Use All history to re-invite a client.</p>
 </details>
 <form id="inviteWheel"><strong>Private invitation</strong>
 <input required maxlength="90" name="client" placeholder="Client name" aria-label="Client name">
 <input required type="tel" name="phone" placeholder="WhatsApp number" aria-label="WhatsApp number">
 <button class="admin-primary">Create invitation</button></form>
 <p>After confirming the booking and deposit, send each link and PIN separately to the client's verified WhatsApp number. Check the sender and voucher before redeeming. Arrange OnlyFans access manually before marking it redeemed.</p>
 <input type="search" placeholder="Search name, number or voucher" aria-label="Search invitations">
 <select aria-label="Filter invitations"><option>This month</option><option>Unclaimed prizes · all promotions</option><option>All history</option></select>
 <div class="people"></div>`;
 if(gift?.code&&oldGift)find('.gift').replaceWith(oldGift);
 const live=entries.filter(x=>x.campaign===round.id);
 const month=new Date(round.started).toLocaleDateString('en-ZA',{timeZone:'Africa/Johannesburg',month:'long',year:'numeric'});
 find('.stats').textContent=month+' · '+(round.paused?'Paused':'Active')+' · '+new Set(live.map(x=>x.phone)).size+' clients · '+live.length+' spins issued · '+live.filter(x=>x.prize).length+' played · '+live.filter(x=>x.voucher).length+' won · '+live.filter(x=>x.redeemed).length+' claimed';
 find('#wheelRefresh').onclick=()=>load();
 const form=find('#configure');
 labels.forEach((name,i)=>{
 const row=make('div','',find('.lines'));row.className='line';
 make('span',name+' · '+live.filter(e=>e.prize===i+1).length,row);
 for(const prop of i!==4&&i!==5?['odds','caps']:['odds']){
 const input=make('input','',row);input.type='number';input.min=0;input.step=prop==='odds'?0.5:1;input.max=prop==='odds'?100:999999;input.required=true;input.value=round[prop][i];input.className=prop;input.setAttribute('aria-label',name+' '+prop);
 }
 });
 const values=cls=>Array.from(form.querySelectorAll('.'+cls),i=>Number(i.value));
 form.days.value=round.days;form.paused.checked=round.paused;
 form.oninput=()=>{const sum=values('odds').reduce((a,b)=>a+b,0);find('.sum').textContent='Total '+sum+'%';form.querySelector('button').disabled=sum!==100;};form.oninput();
 form.onsubmit=e=>{e.preventDefault();load('settings',{odds:values('odds'),caps:[...values('caps').slice(0,4),0,0,...values('caps').slice(4)],days:+form.days.value,paused:form.paused.checked});};
 find('#inviteWheel').onsubmit=e=>{e.preventDefault();load('invite',Object.fromEntries(new FormData(e.target)));};
 find('select').onchange=list;find('[type=search]').oninput=list;list();
 if(op==='invite'||op==='extra')find('.people').scrollIntoView({block:'start'});
 if(op==='redeem'||op==='settings'||op==='new')root.scrollIntoView({block:'start'});
 }
 function list(){
 const box=find('.people'),q=find('[type=search]').value.toLowerCase(),mode=find('select').selectedIndex;
 box.replaceChildren();
 const latest=new Map(),shown=new Set();
 for(const row of entries)if(row.campaign===round.id)latest.set(row.phone,Math.max(latest.get(row.phone)||0,row.attempt));
 for(const e of entries){
 const current=e.campaign===round.id,valid=e.voucher&&!e.redeemed&&Date.parse(e.expires)>Date.now();
 if((mode===0&&!current)||(mode===1&&!valid)||![e.client,e.phone,e.voucher||''].join(' ').toLowerCase().includes(q))continue;
 const card=make('article','',box);
 make('strong',e.client+' · +'+e.phone,card);
 make('p',(e.attempt===1?'Monthly spin':'Extra spin '+(e.attempt-1))+' · '+date(e.invited)+' · '+(e.prize?labels[e.prize-1]:current?'Invited':'Closed'),card);
 if(current&&e.attempt===latest.get(e.phone)){
 const grant=make('div','',card);
 const label=make('label','Number of extra spins',grant);
 const qty=make('input','',label);qty.type='number';qty.min=1;qty.max=100;qty.step=1;qty.value='1';qty.required=true;
 btn('Grant Extra Spins',grant,()=>{
 if(!qty.reportValidity())return;
 const count=Number(qty.value);
 if(confirm('Grant '+count+' extra spin(s) to '+e.client+' on +'+e.phone+' for this month? Each gets a separate link and PIN.'))
 load('extra',{ticket:e.ticket,quantity:count,previous:e.attempt});
 });
 }
 if(!current&&!latest.has(e.phone)&&!shown.has(e.phone)){
 shown.add(e.phone);
 btn('Invite this month',card,()=>{if(confirm('Create a new invitation for '+e.client+' on +'+e.phone+'?'))load('invite',{client:e.client,phone:e.phone});});
 }
 if(!e.prize&&current){
 const url='https://massagebyash.co.za/spin/#'+e.ticket;
 wa('1 · Send link',card,e.phone,'Massage by Ash 💚 '+(e.attempt===1?'Monthly spin':'Extra spin '+(e.attempt-1))+' for '+new Date(e.invited).toLocaleDateString('en-ZA',{timeZone:'Africa/Johannesburg',month:'long',year:'numeric'})+'. Spin once before month-end (SAST). 18+ only. Your private link is '+url+'\nYour PIN will follow separately.');
 wa('2 · Send PIN',card,e.phone,'Your '+(e.attempt===1?'monthly spin':'extra spin '+(e.attempt-1))+' PIN is '+e.pin+'. Please keep it private.');
 btn('Copy link',card,async()=>{try{await navigator.clipboard.writeText(url);alert('Link copied');}catch{prompt('Copy your link',url);}});
 make('p','PIN '+e.pin,card);
 }
 if(e.voucher){
 make('p',e.voucher+' · '+(e.redeemed?'Redeemed '+date(e.redeemed):(valid?'Expires ':'Expired ')+date(e.expires))+' SAST',card);
 if(valid)btn(e.prize===4?'Grant 30 days & redeem':'Mark redeemed',card,()=>{
 if(confirm('Verified +'+e.phone+' and '+e.voucher+'? '+(e.prize===4?'This will issue a new gallery code and replace existing sign-ins. ':'')+'Redeem once?'))load('redeem',{ticket:e.ticket});});
 }
 }
 if(!box.children.length)make('p','No matching invitations.',box);
 }
 return {load,clear};
})();