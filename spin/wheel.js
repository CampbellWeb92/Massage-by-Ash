'use strict';
const $=s=>document.querySelector(s), link=location.hash.slice(1);
const labels=['R500 off a 60-minute session','R200 off any session','One month of OnlyFans','30 days of exclusive gallery access','Better luck next time','Better luck next time','R100 off any session','R250 off any 60-minute session'];
const parts=[['R500','OFF · 60 MIN'],['Better luck','NEXT TIME'],['OnlyFans','1 MONTH'],['R100','OFF · ANY'],['R250','OFF · 60 MIN'],['Better luck','NEXT TIME'],['Gallery','30 DAYS'],['R200','OFF · ANY']];
const order=[1,5,3,7,8,6,4,2],svg=$('svg'),statusLine=$('#status'),reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
svg.innerHTML='<circle r="248" fill="#05231d" stroke="#bca06c" stroke-width="4"/>'+parts.map(([a,b],i)=>`<g transform="rotate(${45*i})"><path d="M0 0L-91.46 -220.81 A239 239 0 0 1 91.46 -220.81Z" fill="${i%2?'#cdb17e':'#074136'}" stroke="#ebd6ac" stroke-width="2"/><g fill="${i%2?'#072920':'#fff3db'}" text-anchor="middle"><circle cy="-215" r="4"/><text y="-165" font-family="Ash,serif" font-size="${a.length>8?23:30}">${a}</text><text y="-136" font-weight="bold" font-size="13" letter-spacing=".3">${b}</text></g></g>`).join('')+'<circle r="52" stroke="#dec28f" stroke-width="5" fill="#04271f"/><text y="13" text-anchor="middle" font-family="Ash,serif" font-size="42" fill="#dec28f">Ash</text>';
let terms,passcode;
if(!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(link)){
 $('form').hidden=true;statusLine.textContent='Open the personal invitation sent to you by Massage by Ash.';
}
async function request(play){
 const res=await fetch(window.SUPABASE_URL+'/rest/v1/rpc/mba_wheel_play',{method:'POST',headers:{apikey:window.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},body:JSON.stringify({link,passcode,play,accepted:true,terms:terms||'wheel8'}),cache:'no-store',signal:AbortSignal.timeout(18000)});
 const data=await res.json();
 if(!res.ok)throw Error(data.code==='P0001'?data.message:'Unable to check your invitation. Please retry.');
 return data;
}
function confetti(){
 if(reduced)return;
 for(let n=0;n<60;n++){
 const dot=document.createElement('i');
 dot.style.cssText='position:fixed;pointer-events:none;top:-16px;width:7px;height:13px;background:'+(n%2?'#d6b879':'#fff2d2')+';left:'+Math.random()*100+'%';
 document.body.append(dot);
 dot.animate([{transform:'translateY(0)'},{transform:'translateY(110vh) rotate(620deg)'}],{duration:1500+Math.random()*1800,delay:Math.random()*600}).onfinish=()=>dot.remove();
 }
}
async function show(d,animate){
 const angle=-45*order.indexOf(d.prize);
 if(animate&&!reduced)await svg.animate([{transform:'rotate(0deg)'},{transform:'rotate('+(2160+angle)+'deg)'}],{duration:4400,easing:'cubic-bezier(.14,.65,.12,1)'}).finished;
 svg.style.transform='rotate('+angle+'deg)';
 $('#ready').hidden=true;$('#result').hidden=false;statusLine.textContent='';
 $('h2').textContent=labels[d.prize-1];
 $('#voucher').textContent=d.voucher||'';
 const valid=d.voucher&&!d.expired&&!d.redeemed;
 $('#message').textContent=!d.voucher?'Thank you for taking part. Your spin is complete.':d.redeemed?'This voucher has been redeemed.':d.expired?'This voucher has expired.':'You won! Claim by '+new Date(d.expires).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})+' SAST.';
 if(valid){
 $('#claim').href='https://wa.me/27795567346?text='+encodeURIComponent('Hello Ash, I would like to claim my Spin & Win prize — '+labels[d.prize-1]+'. Voucher '+d.voucher);
 $('#claim').hidden=false;if(animate)confetti();
 }
}
async function act(play,button){
 button.disabled=true;statusLine.textContent='Checking your invitation…';
 try{
 const d=await request(play);terms=d.terms;
 $('form').hidden=true;
 $('#odds').textContent=labels.slice(0,d.odds.length).map((v,i)=>v+' '+d.odds[i]+'%').join(' · ')+'. Vouchers are valid for '+d.days+' days.';
 if(d.prize){statusLine.textContent=play?'Good luck!':'';await show(d,play);}
 else{$('#summary').textContent='One spin • Vouchers valid for '+d.days+' days';$('#ready').hidden=false;$('details').open=true;}
 }catch(e){statusLine.textContent=e.message+' Reopen your link to recover a saved result.';}
 finally{button.disabled=false;}
}
$('form').onsubmit=e=>{e.preventDefault();passcode=$('input').value.trim();act(false,$('form button'));};
$('#play').onclick=()=>act(true,$('#play'));
