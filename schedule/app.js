// Massage by Ash Schedule - Full live booking manager
// Shared Supabase system for public availability, bookings, buffers, custom hours,
// public notices, holiday overrides, settings, history and Realtime sync.

let db = null;
let schedule = {};
let dailyLocations = {};
let publicBlocks = {};
let holidayOverrides = {};
let settings = { defaultBufferMinutes: 15, minNoticeMinutes: 120, maxAdvanceDays: 60 };
let appointments = [];
let appointmentsLoadState = "loading";
let appointmentsLoadGeneration = 0;
let historyRows = [];
let viewDate = startOfMonth(new Date());
let adminViewDate = startOfMonth(new Date());
let selectedDate = isoDate(new Date());
let adminSelectedDate = selectedDate;
let adminDraft = null;
let manualBookingSaving = false;
let realtimeChannels = [];
let adminRealtimeSubscribed = false;
let deferredInstallPrompt = null;

// Pending booking alert preferences are stored per device/browser.
let bookingAlertsEnabled = localStorage.getItem('mba_booking_alerts_enabled') === 'true';
let bookingAlertSoundEnabled = localStorage.getItem('mba_booking_alert_sound') !== 'false';
let bookingAlertAudio = null;
let currentAlertAppointmentId = null;
let bookingAlertDismissTimer = null;
let pendingAlertOpenRequested = new URLSearchParams(location.search).get('pending') === '1';
const alertedPendingIds = new Set();

const $ = id => document.getElementById(id);
const qsa = selector => [...document.querySelectorAll(selector)];

function configured() {
  return window.SUPABASE_URL && !window.SUPABASE_URL.includes("PASTE_") &&
    window.SUPABASE_PUBLISHABLE_KEY && !window.SUPABASE_PUBLISHABLE_KEY.includes("PASTE_");
}
function pad(n) { return String(n).padStart(2, "0"); }
function isoDate(date) { return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`; }
function parseISODate(key) { const [y,m,d] = key.split("-").map(Number); return new Date(y,m-1,d); }
function startOfMonth(date) { return new Date(date.getFullYear(), date.getMonth(), 1); }
function sameMonth(a,b) { return a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth(); }
function prettyDate(key) { return parseISODate(key).toLocaleDateString("en-ZA", {weekday:"short", day:"numeric", month:"short", year:"numeric"}); }
function monthText(date) { return date.toLocaleDateString("en-ZA", {month:"long", year:"numeric"}); }
function addDays(date, amount) { const d = new Date(date); d.setDate(d.getDate()+amount); return d; }
function formatSlot(time) { return String(time).slice(0,5).replace(":", "h"); }
function timeToMinutes(value) { const [h,m] = String(value).slice(0,5).split(":").map(Number); return h*60+m; }
function minutesToTime(total) { const mins=Math.max(0,Math.min(total,23*60+59)); return `${pad(Math.floor(mins/60))}:${pad(mins%60)}`; }
function emptyDay() { return { wholeDay:false, blockedSlots:[], customSlots:[], note:"" }; }
function getDayData(key) { return schedule[key] || emptyDay(); }
function getBlocks(key) { return publicBlocks[key] || []; }
function setSync(text, error=false) { if (!$('syncStatus')) return; $('syncStatus').textContent=text; $('syncStatus').classList.toggle('error',error); }
function message(text, isError=false) { if (!$('saveMessage')) return; $('saveMessage').textContent=text; $('saveMessage').classList.toggle('error',isError); }

function makeBusinessSlots(startHour, endHour) {
  const slots=[];
  for (let hour=startHour; hour<=endHour; hour++) {
    slots.push(`${pad(hour)}:00`);
    if (hour<endHour) { slots.push(`${pad(hour)}:15`); slots.push(`${pad(hour)}:30`); }
  }
  return slots;
}
function makeCustomSlots(start, end) {
  const s=timeToMinutes(start), e=timeToMinutes(end);
  if (!Number.isFinite(s)||!Number.isFinite(e)||e<=s) return [];
  const slots=[];
  for (let mins=s; mins<=e; mins+=15) {
    const minute=mins%60;
    if (minute===0 || minute===15 || minute===30 || mins===e) slots.push(minutesToTime(mins));
  }
  if (slots[slots.length-1]!==minutesToTime(e)) slots.push(minutesToTime(e));
  return [...new Set(slots)];
}

function easterSunday(year) {
  const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3);
  const h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451);
  const month=Math.floor((h+l-7*m+114)/31),day=((h+l-7*m+114)%31)+1;
  return new Date(year,month-1,day);
}
function southAfricanPublicHolidays(year) {
  const easter=easterSunday(year);
  const holidays=[
    {date:new Date(year,0,1),name:"New Year's Day"},{date:new Date(year,2,21),name:"Human Rights Day"},
    {date:addDays(easter,-2),name:"Good Friday"},{date:addDays(easter,1),name:"Family Day"},
    {date:new Date(year,3,27),name:"Freedom Day"},{date:new Date(year,4,1),name:"Workers' Day"},
    {date:new Date(year,5,16),name:"Youth Day"},{date:new Date(year,7,9),name:"National Women's Day"},
    {date:new Date(year,8,24),name:"Heritage Day"},{date:new Date(year,11,16),name:"Day of Reconciliation"},
    {date:new Date(year,11,25),name:"Christmas Day"},{date:new Date(year,11,26),name:"Day of Goodwill"}
  ];
  const expanded=[...holidays];
  holidays.forEach(h=>{ if(h.date.getDay()===0) expanded.push({date:addDays(h.date,1),name:`${h.name} (observed)`}); });
  return expanded;
}
function automaticHolidayFor(key) {
  const d=parseISODate(key);
  return southAfricanPublicHolidays(d.getFullYear()).find(h=>isoDate(h.date)===key)||null;
}
function holidayInfoFor(key) {
  const override=holidayOverrides[key];
  const auto=automaticHolidayFor(key);
  if (override?.mode==='normal') return null;
  if (override?.mode==='closed') return {name:override.name||auto?.name||'Public holiday', closed:true, customSlots:[]};
  if (override?.mode==='holiday') return {name:override.name||auto?.name||'Public holiday', closed:false, customSlots:override.customSlots||[]};
  return auto ? {name:auto.name, closed:false, customSlots:[]} : null;
}
function baseAvailabilityForDay(key) {
  const date=parseISODate(key);
  const dayData=getDayData(key);
  const holiday=holidayInfoFor(key);
  let closed=false, slots=[], label='', holidayName='';

  // Explicit custom hours take priority over public holidays and normally closed days.
  if (dayData.customSlots?.length) {
    closed=false; slots=[...dayData.customSlots].sort(); label='Custom hours';
    holidayName=holiday?.name||'';
  } else if (holiday?.closed) {
    closed=true; label='Closed for public holiday'; holidayName=holiday.name;
  } else if (holiday) {
    closed=false; label='Public holiday hours'; holidayName=holiday.name;
    slots=(holiday.customSlots?.length ? holiday.customSlots : makeBusinessSlots(9,15));
  } else {
    const weekday=date.getDay();
    if (weekday===0) { closed=true; label='Closed'; slots=[]; }
    else if (weekday===1) { slots=makeBusinessSlots(10,17); label='Monday hours'; }
    else if (weekday===6) { slots=makeBusinessSlots(9,15); label='Saturday hours'; }
    else { slots=makeBusinessSlots(9,17); label='Business hours'; }
  }

  return { closed, holiday:!!holiday, holidayName, label, slots };
}
function allSlotsForDay(key) { return baseAvailabilityForDay(key).slots; }
function slotInsideConfirmedRange(key,time) {
  const m=timeToMinutes(time);
  return getBlocks(key).some(b=>m>=timeToMinutes(b.startTime) && m<timeToMinutes(b.endTime));
}
function slotIsBlocked(key,time) {
  const day=getDayData(key);
  return day.wholeDay || (day.blockedSlots||[]).includes(time) || slotInsideConfirmedRange(key,time);
}
function availablePointSlots(key) {
  return allSlotsForDay(key).filter(t=>!slotIsBlocked(key,t));
}
function statusForDay(key) {
  const base=baseAvailabilityForDay(key);
  if (base.closed) return 'closed';
  const day=getDayData(key);
  if (day.wholeDay) return 'blocked';
  const slots=allSlotsForDay(key), available=availablePointSlots(key);
  if (slots.length && !available.length) return 'blocked';
  if (available.length<slots.length) return 'partial';
  return base.holiday ? 'holiday' : 'available';
}
const NOTE_STICKER_RE = /^\s*\[\[sticker:([^\]]+)\]\]\s*/;
function parseDayNote(value) {
  const raw=String(value||'');
  const match=raw.match(NOTE_STICKER_RE);
  return {sticker:match?match[1]:'', text:raw.replace(NOTE_STICKER_RE,'').trim()};
}
function noteForStorage(text, sticker) {
  const clean=String(text||'').trim();
  return sticker ? `[[sticker:${sticker}]] ${clean}`.trim() : clean;
}
function publicStickerForDay(key) {
  return parseDayNote(getDayData(key).note||'').sticker;
}
function publicNoteForDay(key) {
  const dayNote=parseDayNote(getDayData(key).note||'').text;
  const holidayNote=parseDayNote(holidayOverrides[key]?.publicNote||'').text;
  const blockNotes=getBlocks(key).map(b=>parseDayNote(b.publicNote||'').text).filter(Boolean);
  return [...new Set([dayNote,holidayNote,...blockNotes].filter(Boolean))].join(' ');
}
function calendarDates(monthDate) {
  const first=new Date(monthDate.getFullYear(),monthDate.getMonth(),1),start=new Date(first);
  start.setDate(first.getDate()-((first.getDay()+6)%7));
  return Array.from({length:42},(_,i)=>{ const d=new Date(start); d.setDate(start.getDate()+i); return d; });
}

async function loadPublicData() {
  if (!db) return;
  setSync('Syncing…');
  const [daysRes,blocksRes,holidaysRes,settingsRes,locationsRes]=await Promise.all([
    db.from('public_schedule_days').select('day,whole_day,blocked_slots,custom_slots,public_note'),
    db.from('public_schedule_blocks').select('appointment_id,day,start_time,end_time,kind,public_note'),
    db.from('holiday_overrides').select('day,name,mode,custom_slots,public_note'),
    db.from('schedule_settings').select('default_buffer_minutes,min_notice_minutes,max_advance_days').eq('id',1).maybeSingle(),
    db.from('daily_locations').select('day,location,updated_at,updated_by')
  ]);
  const firstError=[daysRes.error,blocksRes.error,holidaysRes.error,settingsRes.error,locationsRes.error].find(Boolean);
  if (firstError) { console.error(firstError); setSync('Upgrade SQL required',true); return; }

  schedule={};
  (daysRes.data||[]).forEach(r=>schedule[r.day]={wholeDay:!!r.whole_day,blockedSlots:r.blocked_slots||[],customSlots:r.custom_slots||[],note:r.public_note||''});
  publicBlocks={};
  (blocksRes.data||[]).forEach(r=>{ (publicBlocks[r.day] ||= []).push({id:r.appointment_id,startTime:String(r.start_time).slice(0,5),endTime:String(r.end_time).slice(0,5),kind:r.kind,publicNote:r.public_note||''}); });
  holidayOverrides={};
  (holidaysRes.data||[]).forEach(r=>holidayOverrides[r.day]={name:r.name||'',mode:r.mode,customSlots:r.custom_slots||[],publicNote:r.public_note||''});
  if (settingsRes.data) settings={defaultBufferMinutes:settingsRes.data.default_buffer_minutes,minNoticeMinutes:settingsRes.data.min_notice_minutes,maxAdvanceDays:settingsRes.data.max_advance_days};
  dailyLocations={}; (locationsRes.data||[]).forEach(r=>dailyLocations[r.day]='Parkmore, Sandton');
  setSync('Live');
  renderPublic();
  if ($('adminModal') && !$('adminModal').classList.contains('hidden')) { await refreshAdminData(false); }
}
function subscribeRealtime() {
  if (!db) return;
  ['public_schedule_days','public_schedule_blocks','holiday_overrides','schedule_settings','daily_locations'].forEach(table=>{
    const ch=db.channel(`live-${table}`).on('postgres_changes',{event:'*',schema:'public',table},()=>loadPublicData()).subscribe();
    realtimeChannels.push(ch);
  });
}

function renderCalendar(gridId,labelId,monthDate,selectedKey,handler,isAdmin=false) {
  $(labelId).textContent=monthText(monthDate);
  const grid=$(gridId); grid.innerHTML=''; const todayKey=isoDate(new Date());
  calendarDates(monthDate).forEach(date=>{
    const key=isoDate(date),base=baseAvailabilityForDay(key),status=statusForDay(key),note=publicNoteForDay(key);
    const btn=document.createElement('button'); btn.type='button'; btn.dataset.date=key;
    btn.className=['day',sameMonth(date,monthDate)?'':'outside',key===selectedKey?'selected':'',key===todayKey?'today':'',note?'has-note':'',status].filter(Boolean).join(' ');
    btn.title=[base.holidayName||base.label,note].filter(Boolean).join(' — ');
    btn.innerHTML=`<span class="day-number">${date.getDate()}</span>${base.holiday?'<span class="holiday-star" aria-label="Public holiday">★</span>':''}${note?'<span class="note-indicator" aria-label="Public note"></span>':''}<span class="day-status"></span>`;
    btn.addEventListener('click',()=>handler(key));
    grid.appendChild(btn);
  });
}
function renderPublic() {
  if (!$('calendarGrid')) return;
  renderCalendar('calendarGrid','monthLabel',viewDate,selectedDate,key=>{selectedDate=key;viewDate=startOfMonth(parseISODate(key));renderPublic();});
  $('selectedDateLabel').textContent=prettyDate(selectedDate);
  const wrap=$('publicSlots'); wrap.innerHTML='';
  const base=baseAvailabilityForDay(selectedDate), day=getDayData(selectedDate), note=publicNoteForDay(selectedDate), noteBox=$('publicNote');
  if (note || publicStickerForDay(selectedDate)) {
    const sticker=publicStickerForDay(selectedDate);
    noteBox.innerHTML=`<strong>Client Notice</strong>${sticker?`<span class="public-note-sticker" aria-hidden="true">${escapeHtml(sticker)}</span>`:''}<p></p>`;
    noteBox.querySelector('p').textContent=note;
    noteBox.classList.remove('hidden');
  }
  else { noteBox.innerHTML=''; noteBox.classList.add('hidden'); }
  if (base.holiday) { const n=document.createElement('div'); n.className='holiday-notice'; n.innerHTML=`<strong>${base.holidayName}</strong><span>${base.closed?'Closed for this holiday':base.label}</span>`; wrap.appendChild(n); }
  if (base.closed) { wrap.insertAdjacentHTML('beforeend','<div class="empty-state"><strong>Closed</strong><br>No appointment times are available on this date.</div>'); return; }
  if (day.wholeDay) { wrap.insertAdjacentHTML('beforeend','<div class="empty-state">This date is unavailable.</div>'); return; }
  const available=availablePointSlots(selectedDate);
  if (!available.length) { wrap.insertAdjacentHTML('beforeend','<div class="empty-state">No appointment times are available on this date.</div>'); return; }
  available.forEach(time=>{ const el=document.createElement('div'); el.className='slot'; el.textContent=formatSlot(time); wrap.appendChild(el); });
}

function openModal(id) { $(id).classList.remove('hidden'); document.body.style.overflow='hidden'; }
function closeModal(id) { $(id).classList.add('hidden'); if(!document.querySelector('.modal:not(.hidden)')) document.body.style.overflow=''; }
qsa('[data-close]').forEach(b=>b.addEventListener('click',()=>closeModal(b.dataset.close)));
qsa('.modal').forEach(m=>m.addEventListener('click',e=>{if(e.target===m) closeModal(m.id);}));

async function currentUser() { if(!db)return null; const {data}=await db.auth.getUser(); return data.user||null; }
async function isAuthorizedAdmin(user) {
  if (!user?.email) return false;
  const {data,error}=await db.from('schedule_admins').select('email,active').eq('email',user.email.toLowerCase()).maybeSingle();
  return !error && !!data?.active;
}
$('therapistBtn')?.addEventListener('click',async()=>{ if(!db){$('setupBanner').classList.remove('hidden');return;} const u=await currentUser(); if(u && await isAuthorizedAdmin(u)) openAdmin(); else openModal('loginModal'); });
$('loginForm')?.addEventListener('submit',async e=>{
  e.preventDefault(); $('loginError').textContent='';
  const {error}=await db.auth.signInWithPassword({email:$('loginEmail').value.trim(),password:$('loginPassword').value});
  if(error){$('loginError').textContent='Incorrect email or password.';return;}
  const user=await currentUser();
  if(!await isAuthorizedAdmin(user)){await db.auth.signOut();$('loginError').textContent='This account is not authorised for the schedule.';return;}
  $('loginPassword').value=''; closeModal('loginModal');
  if(pendingAlertOpenRequested){pendingAlertOpenRequested=false;await openAdmin();activateBookingsTab();}
  else openAdmin();
});
$('logoutBtn')?.addEventListener('click',async()=>{resetClients();await db.auth.signOut();appointmentsLoadGeneration++;appointments=[];appointmentsLoadState='loading';renderBookingsPanels();closeModal('adminModal');});

async function loadAppointments() {
  const generation=++appointmentsLoadGeneration;
  const rows=[];
  const pageSize=500;
  // Fetch every page (Supabase caps a single response), including older years.
  for(let from=0;;from+=pageSize) {
    const {data,error}=await db.from('appointments').select('*')
      .order('day',{ascending:true}).order('start_time',{ascending:true}).order('id',{ascending:true})
      .range(from,from+pageSize-1);
    if(generation!==appointmentsLoadGeneration) return;
    if(error){
      console.error(error); appointmentsLoadState='error';
      message('Could not load bookings. Check the connection and admin access.',true); renderBookingTotals(); return;
    }
    rows.push(...(data||[]));
    if(!data || data.length<pageSize) break;
  }
  appointments=rows;
  appointmentsLoadState='ready';
}
async function loadHistory() {
  const {data,error}=await db.from('schedule_audit').select('id,table_name,action,record_key,actor_email,changed_at,old_row,new_row').order('changed_at',{ascending:false}).limit(60);
  if(!error) historyRows=data||[];
}
async function refreshAdminData(render=true) {
  await Promise.all([loadAppointments(),loadHistory()]);
  if(render) { await loadAdminDraft(); renderAdmin(); renderBookingsPanels(); renderSettings(); renderHistory(); updateAlertSettingsUI(); }
  else { renderBookingsPanels(); renderHistory(); updateAlertSettingsUI(); }
}

function ensureBookingAlertAudio() {
  if (!bookingAlertAudio) {
    bookingAlertAudio = new Audio('notification.wav');
    bookingAlertAudio.preload = 'auto';
    bookingAlertAudio.volume = 0.8;
  }
  return bookingAlertAudio;
}
async function playBookingAlertSound() {
  if (!bookingAlertSoundEnabled) return;
  try {
    const audio=ensureBookingAlertAudio();
    audio.currentTime=0;
    await audio.play();
  } catch (error) {
    console.info('Booking alert sound requires a user interaction on this device.',error);
  }
}
function notificationPermissionText() {
  if (!('Notification' in window)) return 'Device notifications are not supported by this browser.';
  if (Notification.permission==='granted') return 'Device notifications are allowed.';
  if (Notification.permission==='denied') return 'Device notifications are blocked in browser settings.';
  return 'Device notification permission has not been granted yet.';
}
function updateAlertSettingsUI() {
  const title=$('alertStatusTitle'), text=$('alertStatusText'), enable=$('enableAlertsBtn'), sound=$('toggleAlertSoundBtn');
  if (!title || !text) return;
  if (bookingAlertsEnabled) {
    title.textContent='Booking alerts are enabled';
    text.textContent=`In-app pending-booking popups are on. ${bookingAlertSoundEnabled?'Chime is on.':'Chime is muted.'} ${notificationPermissionText()}`;
    if(enable) enable.textContent='Alerts Enabled';
  } else {
    title.textContent='Booking alerts are off';
    text.textContent=`Enable alerts on this device to receive pending-booking popups. ${notificationPermissionText()}`;
    if(enable) enable.textContent='Enable Booking Alerts';
  }
  if(sound) sound.textContent=bookingAlertSoundEnabled?'Mute Sound':'Unmute Sound';
}
async function enableBookingAlerts() {
  bookingAlertsEnabled=true;
  localStorage.setItem('mba_booking_alerts_enabled','true');
  if ('Notification' in window && Notification.permission==='default') {
    try { await Notification.requestPermission(); } catch (error) { console.info(error); }
  }
  // This click is a user gesture, so use it to unlock the chime for browsers with autoplay protection.
  await playBookingAlertSound();
  updateAlertSettingsUI();
  message('Booking alerts enabled on this device. Use Test Alert to check the popup and sound.');
}
function dismissBookingAlert() {
  if(bookingAlertDismissTimer) clearTimeout(bookingAlertDismissTimer);
  bookingAlertDismissTimer=null;
  $('bookingAlertPopup')?.classList.add('hidden');
}
async function showDeviceBookingNotification(appointment, isTest=false) {
  if (!bookingAlertsEnabled || !('Notification' in window) || Notification.permission!=='granted') return;
  const start=String(appointment.start_time||'').slice(0,5);
  const title=isTest?'Test Booking Alert':'New Pending Booking';
  const body=isTest
    ? 'Your Massage by Ash booking alerts are working.'
    : `${appointment.client_name||'Client'} · ${prettyDate(appointment.day)} at ${formatSlot(start)}${appointment.service?` · ${appointment.service}`:''}`;
  const options={
    body,
    icon:'./images/logo-app.png',
    badge:'./images/logo-app.png',
    tag:isTest?'mba-booking-alert-test':`mba-booking-${appointment.id}`,
    renotify:true,
    requireInteraction:!isTest,
    data:{appointmentId:appointment.id||null,url:'./?pending=1'}
  };
  try {
    if ('serviceWorker' in navigator) {
      const registration=await navigator.serviceWorker.ready;
      await registration.showNotification(title,options);
    } else {
      new Notification(title,options);
    }
  } catch (error) { console.info('Device notification unavailable:',error); }
}
async function showPendingBookingAlert(appointment,{test=false}={}) {
  if (!test && (!bookingAlertsEnabled || appointment?.status!=='pending')) return;
  if (!test && appointment?.id && alertedPendingIds.has(String(appointment.id))) return;
  if (!test && appointment?.id) alertedPendingIds.add(String(appointment.id));

  currentAlertAppointmentId=appointment?.id||null;
  const title=$('bookingAlertTitle'), details=$('bookingAlertDetails'), popup=$('bookingAlertPopup');
  const start=String(appointment?.start_time||'09:00').slice(0,5);
  if(title) title.textContent=test?'Test alert — everything is working':(appointment?.client_name||'New pending booking');
  if(details) details.textContent=test
    ? 'This is how a new pending booking will appear.'
    : `${prettyDate(appointment.day)} at ${formatSlot(start)}${appointment.service?` · ${appointment.service}`:''}`;
  popup?.classList.remove('hidden');

  if(bookingAlertDismissTimer) clearTimeout(bookingAlertDismissTimer);
  bookingAlertDismissTimer=setTimeout(dismissBookingAlert,test?9000:20000);
  await playBookingAlertSound();
  if(navigator.vibrate && !test) navigator.vibrate([160,70,160]);
  await showDeviceBookingNotification(appointment,test);
}
function activateBookingsTab() {
  qsa('[data-admin-tab]').forEach(b=>b.classList.toggle('active',b.dataset.adminTab==='bookings'));
  qsa('[data-admin-panel]').forEach(p=>p.classList.toggle('hidden',p.dataset.adminPanel!=='bookings'));
  renderBookingsPanels();
}
async function openPendingBookings(appointmentId=null) {
  const user=await currentUser();
  if(!user || !await isAuthorizedAdmin(user)) {
    pendingAlertOpenRequested=true;
    openModal('loginModal');
    return;
  }
  if($('adminModal')?.classList.contains('hidden')) await openAdmin();
  activateBookingsTab();
  dismissBookingAlert();
  const targetId=appointmentId||currentAlertAppointmentId;
  if(targetId){
    setTimeout(()=>{
      const card=document.querySelector(`[data-appointment-id="${CSS.escape(String(targetId))}"]`);
      if(card){card.classList.add('alert-highlight');card.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>card.classList.remove('alert-highlight'),2600);}
    },60);
  } else $('pendingRequests')?.scrollIntoView({behavior:'smooth',block:'start'});
}
$('enableAlertsBtn')?.addEventListener('click',enableBookingAlerts);
$('toggleAlertSoundBtn')?.addEventListener('click',async()=>{
  bookingAlertSoundEnabled=!bookingAlertSoundEnabled;
  localStorage.setItem('mba_booking_alert_sound',String(bookingAlertSoundEnabled));
  updateAlertSettingsUI();
  if(bookingAlertSoundEnabled) await playBookingAlertSound();
});
$('testAlertBtn')?.addEventListener('click',()=>showPendingBookingAlert({id:'test',status:'pending',day:isoDate(new Date()),start_time:'09:00',service:'Test appointment',client_name:'Test client'},{test:true}));
$('dismissBookingAlertBtn')?.addEventListener('click',dismissBookingAlert);
$('viewBookingAlertBtn')?.addEventListener('click',()=>openPendingBookings(currentAlertAppointmentId));
if('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message',event=>{
  if(event.data?.type==='OPEN_PENDING_BOOKINGS') openPendingBookings(event.data.appointmentId||null);
});

document.addEventListener('pointerdown',async function primeBookingAudio(){
  document.removeEventListener('pointerdown',primeBookingAudio);
  if(!bookingAlertsEnabled || !bookingAlertSoundEnabled) return;
  try{
    const audio=ensureBookingAlertAudio(), previousVolume=audio.volume;
    audio.volume=0;
    await audio.play();
    audio.pause();
    audio.currentTime=0;
    audio.volume=previousVolume;
  }catch(error){console.info('Alert audio will unlock when Enable Alerts or Test Alert is used.',error);}
},{passive:true});
function subscribeAdminRealtime() {
  if (!db || adminRealtimeSubscribed) return;
  adminRealtimeSubscribed = true;
  const appointmentsChannel=db.channel('admin-appointments-live')
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'appointments'},async payload=>{
      await loadAppointments();
      renderBookingsPanels();
      const appointment=payload.new;
      if(appointment?.status==='pending') await showPendingBookingAlert(appointment);
    })
    .on('postgres_changes',{event:'UPDATE',schema:'public',table:'appointments'},async()=>{await loadAppointments();renderBookingsPanels();})
    .on('postgres_changes',{event:'DELETE',schema:'public',table:'appointments'},async()=>{await loadAppointments();renderBookingsPanels();})
    .subscribe();
  const historyChannel=db.channel('admin-history-live').on('postgres_changes',{event:'*',schema:'public',table:'schedule_audit'},async()=>{await loadHistory();renderHistory();}).subscribe();
  realtimeChannels.push(appointmentsChannel,historyChannel);
}
async function openAdmin() {
  adminViewDate=startOfMonth(parseISODate(adminSelectedDate));
  subscribeAdminRealtime();
  await refreshAdminData(false); await loadAdminDraft(); renderAdmin(); renderBookingsPanels(); renderSettings(); renderHistory(); updateAlertSettingsUI(); openModal('adminModal');
}
async function loadAdminDraft() {
  const src=getDayData(adminSelectedDate);
  adminDraft={wholeDay:!!src.wholeDay,blockedSlots:[...(src.blockedSlots||[])],customSlots:[...(src.customSlots||[])],note:src.note||''};
}
function autoInfoText(key) {
  const base=baseAvailabilityForDay(key), autoHoliday=automaticHolidayFor(key), override=holidayOverrides[key];
  if (override?.mode==='normal') return `<strong>Holiday override: normal day</strong><span>${base.label}</span>`;
  if (base.holiday) return `<strong>${base.holidayName}</strong><span>${base.closed?'Closed by holiday override':base.label}</span>`;
  if (adminDraft?.customSlots?.length) return `<strong>Custom hours</strong><span>${formatSlot(adminDraft.customSlots[0])} – ${formatSlot(adminDraft.customSlots.at(-1))}</span>`;
  if (base.closed) return '<strong>Automatic off day</strong><span>Closed on this date.</span>'; 
  return `<strong>${base.label}</strong><span>${formatSlot(base.slots[0])} – ${formatSlot(base.slots.at(-1))}</span>`;
}
function renderAdmin() {
  renderCalendar('adminCalendarGrid','adminMonthLabel',adminViewDate,adminSelectedDate,async key=>{adminSelectedDate=key;adminViewDate=startOfMonth(parseISODate(key));await loadAdminDraft();renderAdmin();renderBookingsPanels();});
  $('adminSelectedDateLabel').textContent=prettyDate(adminSelectedDate);
  if($('bookingDate')) $('bookingDate').value=adminSelectedDate;
  if($('dailyLocationDateLabel')) $('dailyLocationDateLabel').textContent=prettyDate(adminSelectedDate);
  if($('dailyLocationChoice')) {
    $('dailyLocationChoice').value='Parkmore, Sandton';
    $('dailyLocationStatus').textContent='Parkmore, Sandton is the location for all appointments.';
  }
  $('autoHoursInfo').innerHTML=autoInfoText(adminSelectedDate);
  $('blockWholeDay').checked=adminDraft.wholeDay;
  $('dayNote').value=parseDayNote(adminDraft.note||'').text; $('daySticker').value=parseDayNote(adminDraft.note||'').sticker; updateStickerPicker();
  const custom=adminDraft.customSlots||[];
  $('useCustomHours').checked=custom.length>0;
  if(custom.length){$('customOpen').value=custom[0];$('customClose').value=custom.at(-1);}
  const h=holidayOverrides[adminSelectedDate];
  $('holidayMode').value=h?.mode||'automatic'; $('holidayName').value=h?.name||automaticHolidayFor(adminSelectedDate)?.name||'';
  renderAdminSlotsOnly(); renderAdminBookingOptions(); renderDayAppointments();
}
function editableSlotsForDraft() {
  if(adminDraft.customSlots?.length) return adminDraft.customSlots;
  const base=baseAvailabilityForDay(adminSelectedDate);
  return base.slots;
}
function renderAdminSlotsOnly() {
  const wrap=$('adminSlots'); wrap.innerHTML=''; const slots=editableSlotsForDraft(); const blocked=new Set(adminDraft.blockedSlots||[]);
  if(!slots.length){wrap.innerHTML='<div class="empty-state">No hours to edit. Turn on custom hours to open this date.</div>';return;}
  slots.forEach(time=>{const b=document.createElement('button');b.type='button';b.textContent=formatSlot(time);b.disabled=adminDraft.wholeDay;b.className='admin-slot'+(blocked.has(time)?' is-blocked':'');b.onclick=()=>{const s=new Set(adminDraft.blockedSlots);s.has(time)?s.delete(time):s.add(time);adminDraft.blockedSlots=[...s].sort();renderAdminSlotsOnly();renderAdminBookingOptions();};wrap.appendChild(b);});
}
// Use persisted availability rather than unsaved schedule edits for a confirmed booking.
function manualBookingConflicts(key,start,end){
  if(rangeConflicts(key,start,end)) return true;
  const sm=timeToMinutes(start),em=timeToMinutes(end);
  return appointments.some(a=>a.day===key&&['confirmed','completed'].includes(a.status)&&
    sm<timeToMinutes(a.blocked_until_time||a.end_time)&&em>timeToMinutes(a.start_time));
}
function manualBookingStarts(key,duration,buffer){
  if(![30,60,90,120].includes(duration)||![0,15,30,45,60].includes(buffer)||getDayData(key).wholeDay) return [];
  const slots=[...new Set(allSlotsForDay(key))].sort();
  const close=slots.length?timeToMinutes(slots.at(-1)):0;
  return slots.filter(t=>{
    const start=timeToMinutes(t),end=start+duration,protectedEnd=end+buffer;
    // A private buffer may run beyond business closing, but an appointment may not.
    return Number.isFinite(start)&&end<=close&&protectedEnd<=1439&&!manualBookingConflicts(key,t,minutesToTime(protectedEnd));
  });
}
function renderManualBookingOptions(){
  const sel=$('bookingStart');
  if(!sel)return;
  const date=$('bookingDate').value||adminSelectedDate;
  const prev=sel.value,duration=Number($('bookingDuration').value),buffer=Number($('bookingBuffer').value);
  const slots=manualBookingStarts(date,duration,buffer);
  sel.innerHTML='<option value="">Choose time</option>';
  slots.forEach(t=>{const o=document.createElement('option');o.value=t;o.textContent=formatSlot(t);sel.appendChild(o);});
  if(slots.includes(prev))sel.value=prev;
  sel.disabled=manualBookingSaving||!slots.length;
  $('addBookingBtn').disabled=manualBookingSaving||!slots.length;
  const status=$('manualBookingAvailability');
  if(getDayData(date).wholeDay)status.textContent='This date is blocked. Unblock it and save the Schedule changes first.';
  else if(baseAvailabilityForDay(date).closed)status.textContent='Closed on this date. To open it, set and save custom hours in Schedule first.';
  else if(!slots.length)status.textContent='No available starts for this duration and buffer. Choose another date or duration.';
  else status.textContent=slots.length+' available start times on '+prettyDate(date)+'.';
}
function renderAdminBookingOptions(){
  renderManualBookingOptions();
  if(!adminDraft)return;
  const starts=adminDraft.wholeDay?[]:[...new Set(editableSlotsForDraft())].sort();
  const manualSel=$('manualBlockStart');
  if(manualSel){const prev=manualSel.value;manualSel.innerHTML='<option value="">Choose time</option>';starts.forEach(t=>{if(!slotIsBlocked(adminSelectedDate,t)){const o=document.createElement('option');o.value=t;o.textContent=formatSlot(t);manualSel.appendChild(o);}});if([...manualSel.options].some(o=>o.value===prev))manualSel.value=prev;}
}
function selectedDayAppointments() { return appointments.filter(a=>a.day===adminSelectedDate && a.status!=='cancelled').sort((a,b)=>String(a.start_time).localeCompare(String(b.start_time))); }
function clientPhone(value){
  const n=String(value||'').replace(/\D/g,'').replace(/^0027/,'27');
  return /^0\d{9}$/.test(n)?'27'+n.slice(1):n;
}
function clientKey(a){
  const phone=clientPhone(a.client_phone);
  return phone.length>=9?'tel-'+phone:'booking-'+a.id;
}
function clientGroups(rows){
  const groups=new Map();
  const stamp=a=>a.day+' '+a.start_time;
  for(const row of rows.filter(r=>r.kind==='booking').sort((a,b)=>stamp(b).localeCompare(stamp(a)))){
    const key=clientKey(row);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(row);
  }
  return groups;
}
function clientPhoneVariants(value){
  const raw=String(value||'').replace(/\D/g,'');
  const canonical=clientPhone(value);
  const local=/^27\d{9}$/.test(canonical)?'0'+canonical.slice(2):'';
  return [raw,canonical,local].filter(Boolean);
}
function matchesClient(rows,query){
  const q=query.trim().toLowerCase(),digits=q.replace(/\D/g,'');
  const phoneSearch=digits&&/^[+\d\s().-]+$/.test(q);
  return !q||rows.some(a=>[a.client_name,a.client_phone,a.client_notes].some(v=>String(v||'').toLowerCase().includes(q))||
    (phoneSearch&&clientPhoneVariants(a.client_phone).some(v=>v.includes(digits))));
}
let selectedClient='',clientLimit=30,editingNote=null;
function clientLabel(rows){
  const name=rows.find(a=>a.client_name)?.client_name||'Unnamed client';
  return name+' · '+(rows[0].client_phone||prettyDate(rows[0].day));
}
function renderClients(){
  const list=$('clientList'),summary=$('clientSummary');
  list.replaceChildren();
  if(appointmentsLoadState!=='ready'){
    summary.textContent=appointmentsLoadState==='error'?'Could not load client history. Reopen the dashboard to retry.':'Loading client history…';
    return;
  }
  const groups=clientGroups(appointments),rows=groups.get(selectedClient);
  $('clientBack').hidden=!rows;
  $('clientBack').disabled=!!editingNote; $('clientSearch').disabled=!!editingNote;
  if(!rows){
    const matches=[...groups].filter(([,group])=>matchesClient(group,$('clientSearch').value));
    summary.textContent=matches.length?matches.length+' client records':'No matching clients.';
    for(const [key,group] of matches.slice(0,clientLimit)){
      list.append(actionButton(clientLabel(group)+' · '+group.length+(group.length===1?' booking':' bookings'),()=>{
        selectedClient=key;renderClients();summary.focus();
      }));
    }
    if(matches.length>clientLimit)list.append(actionButton('Show more',()=>{clientLimit+=30;renderClients()}));
    return;
  }
  summary.textContent=clientLabel(rows)+' · '+rows.filter(a=>a.status==='completed').length+' completed';
  for(const a of rows){
    const card=appointmentCard(a,false);
    const actions=document.createElement('div');actions.className='appointment-actions';
    actions.append(actionButton(a.client_notes?'Edit client notes':'Add client notes',()=>showClient(a,true)));
    card.append(actions);list.append(card);
  }
}
function showClient(a,edit=false){
  if(editingNote && editingNote.id!==a.id){
    activateAdminTab('clients');$('clientNoteText').focus();
    $('clientNoteStatus').textContent='Save or cancel the open note first.';return;
  }
  selectedClient=clientKey(a);
  $('clientSearch').value='';
  activateAdminTab('clients');
  if(edit&&!editingNote){
    editingNote=a;
    $('clientNoteTitle').textContent=clientLabel([a])+' · '+prettyDate(a.day)+' '+formatSlot(a.start_time.slice(0,5));
    $('clientNoteText').value=a.client_notes||'';
    $('clientNoteStatus').textContent='';
    $('clientEditor').hidden=false;
    $('clientSearch').disabled=true; $('clientBack').disabled=true;
  }
  const target=editingNote?$('clientNoteText'):$('clientSummary');
  target.focus();target.scrollIntoView({block:'center'});
}
function closeClientNote(){
  editingNote=null;$('clientEditor').hidden=true;$('clientNoteText').value='';
  $('clientNoteTitle').textContent='';$('clientNoteStatus').textContent='';
  $('clientSave').disabled=false;$('clientCancel').disabled=false;
  $('clientSearch').disabled=false;$('clientBack').disabled=false;
}
function resetClients(){
  closeClientNote();selectedClient='';clientLimit=30;
  for(const id of ['clientSearch','bookingNotes','bookingClient','bookingPhone','bookingService','bookingStart'])$(id).value='';
  $('clientList').replaceChildren();$('clientSummary').textContent='';
}
async function saveClientNote(){
  const a=editingNote;
  if(!a||$('clientSave').disabled)return;
  const note=$('clientNoteText').value;
  if(note.length>2000){$('clientNoteStatus').textContent='Maximum 2,000 characters.';return}
  $('clientSave').disabled=true;$('clientCancel').disabled=true;
  $('clientNoteStatus').textContent='Saving…';
  try{
    let query=db.from('appointments').update({client_notes:note}).eq('id',a.id).eq('kind','booking');
    if(a.updated_at)query=query.eq('updated_at',a.updated_at);
    const {data,error}=await query.select('*').maybeSingle();
    if(editingNote!==a)return;
    if(error)throw error;
    if(!data){$('clientNoteStatus').textContent='Booking changed or unavailable. Copy your draft, cancel and reopen the booking before saving.';return}
    appointments=appointments.map(row=>row.id===a.id?data:row);
    closeClientNote();renderBookingsPanels();
    $('clientSummary').textContent+=' · Notes saved';
  }catch(err){
    if(editingNote===a)$('clientNoteStatus').textContent='Could not save. Your draft is still here. Please try again.';
  }finally{
    if(editingNote===a){$('clientSave').disabled=false;$('clientCancel').disabled=false}
  }
}
$('clientSearch').addEventListener('input',()=>{if(editingNote)return;selectedClient='';clientLimit=30;renderClients()});
$('clientBack').onclick=()=>{if(editingNote)return;selectedClient='';renderClients();$('clientSearch').focus()};
$('clientCancel').onclick=closeClientNote;
$('clientSave').onclick=saveClientNote;

function appointmentCard(a, includeActions=true) {
  const div=document.createElement('article'); div.className=`appointment-card status-${a.status}`; div.dataset.appointmentId=String(a.id||'');
  const end=String(a.end_time).slice(0,5), blocked=String(a.blocked_until_time).slice(0,5), start=String(a.start_time).slice(0,5);
  div.innerHTML=`<div><strong>${a.kind==='manual_block'?'Manual block':escapeHtml(a.service||'Appointment')}</strong><span>${prettyDate(a.day)} · ${formatSlot(start)}–${formatSlot(end)}${blocked!==end?` · buffer until ${formatSlot(blocked)}`:''}</span>${a.client_name||a.client_phone?`<small>${escapeHtml(a.client_name||'Unnamed client')}${a.client_phone?` · ${escapeHtml(a.client_phone)}`:''}</small>`:''}${a.client_notes?`<small class="client-note-display">Client notes · ${escapeHtml(a.client_notes)}</small>`:''}</div><span class="status-pill">${a.status}</span>`;
  if(includeActions){const row=document.createElement('div');row.className='appointment-actions';if(a.kind==='booking')row.append(actionButton('Client history',()=>showClient(a)),actionButton('Client notes',()=>showClient(a,true)));if(a.status==='pending'){row.append(actionButton('Confirm',()=>confirmAppointment(a)),actionButton('Cancel',()=>updateAppointmentStatus(a.id,'cancelled')));}else if(a.status==='confirmed'){row.append(actionButton('Complete',()=>updateAppointmentStatus(a.id,'completed')),actionButton('Cancel',()=>updateAppointmentStatus(a.id,'cancelled')));}div.appendChild(row);}return div;
}
function actionButton(text,fn){const b=document.createElement('button');b.type='button';b.className='admin-outline small-action';b.textContent=text;b.onclick=fn;return b;}
function escapeHtml(v){return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));}
function renderDayAppointments(){const w=$('dayAppointments');if(!w)return;w.innerHTML='';const rows=selectedDayAppointments();if(!rows.length){w.innerHTML='<div class="empty-state compact">No bookings or time blocks on this date.</div>';return;}rows.forEach(a=>w.appendChild(appointmentCard(a)));}
const bookingMonths=['January','February','March','April','May','June','July','August','September','October','November','December'];
const bookingStatuses=['confirmed','completed','pending','cancelled'];
const emptyBookingCounts=()=>({confirmed:0,completed:0,pending:0,cancelled:0,total:0});
function summariseBookingYear(rows,year) {
  const months=Array.from({length:12},emptyBookingCounts);
  const totals=emptyBookingCounts();
  for(const row of rows) {
    if(row.kind!=='booking' || !bookingStatuses.includes(row.status) || typeof row.day!=='string') continue;
    const match=/^(\d{4})-(\d{2})-\d{2}$/.exec(row.day);
    if(!match || Number(match[1])!==Number(year)) continue;
    const month=Number(match[2])-1;
    if(month<0 || month>11) continue;
    months[month][row.status]++; totals[row.status]++;
    if(row.status==='confirmed'||row.status==='completed'){months[month].total++;totals.total++;}
  }
  return {months,totals};
}
function renderBookingTotals() {
  const yearSelect=$('bookingTotalsYear'), monthSelect=$('bookingTotalsMonth'), content=$('bookingTotalsContent'), status=$('bookingTotalsStatus');
  if(!yearSelect||!monthSelect||!content||!status) return;
  if(appointmentsLoadState!=='ready') {
    content.hidden=true; yearSelect.disabled=true; monthSelect.disabled=true;
    status.textContent=appointmentsLoadState==='error'?'Booking totals unavailable. Reopen the dashboard to retry.':'Loading booking totals…';
    return;
  }
  const todayParts=new Intl.DateTimeFormat('en-ZA',{timeZone:'Africa/Johannesburg',year:'numeric',month:'numeric'}).formatToParts(new Date());
  const currentYear=Number(todayParts.find(p=>p.type==='year').value);
  const currentMonth=Number(todayParts.find(p=>p.type==='month').value);
  const years=[...new Set([currentYear,...appointments.filter(a=>a.kind==='booking'&&/^\d{4}-/.test(a.day)).map(a=>Number(a.day.slice(0,4)))])].sort((a,b)=>b-a);
  const previousYear=Number(yearSelect.value)||currentYear;
  yearSelect.replaceChildren(...years.map(y=>new Option(String(y),String(y))));
  yearSelect.value=String(years.includes(previousYear)?previousYear:currentYear);
  if(!monthSelect.options.length){
    monthSelect.replaceChildren(...bookingMonths.map((name,i)=>new Option(name,String(i+1))));
    monthSelect.value=String(currentMonth);
  }
  yearSelect.disabled=false; monthSelect.disabled=false; content.hidden=false;
  const year=Number(yearSelect.value),month=Number(monthSelect.value);
  const {months,totals}=summariseBookingYear(appointments,year);
  const selected=months[month-1];
  $('bookingMonthHeading').textContent=bookingMonths[month-1]+' '+year;
  $('bookingYearHeading').textContent='Year total · '+year+' · '+totals.total+(totals.total===1?' booking':' bookings');
  for(const key of ['confirmed','completed','total','pending','cancelled']) $('bookingMonth'+key[0].toUpperCase()+key.slice(1)).textContent=String(selected[key]);
  const renderRow=(label,counts,active=false)=>'<tr'+(active?' class="selected-month"':'')+'><th scope="row">'+label+'</th>'+['confirmed','completed','total','pending','cancelled'].map(key=>'<td'+(key==='total'?' class="total-column"':'')+'>'+counts[key]+'</td>').join('')+'</tr>';
  $('bookingTotalsRows').innerHTML=months.map((counts,i)=>renderRow(bookingMonths[i],counts,i===month-1)).join('');
  $('bookingTotalsYearRow').innerHTML=renderRow('Year total',totals);
  status.textContent=totals.total+totals.pending+totals.cancelled===0?'No booking records for this year.':'';
}
$('bookingTotalsYear')?.addEventListener('change',renderBookingTotals);
$('bookingTotalsMonth')?.addEventListener('change',renderBookingTotals);
function renderBookingsPanels(){
  if(adminDraft)renderManualBookingOptions();
  if(!$('clientList').closest('[data-admin-panel]').classList.contains('hidden'))renderClients();
  renderBookingTotals();
  const pending=$('pendingRequests'), upcoming=$('upcomingAppointments'); if(!pending||!upcoming)return;
  const pend=appointments.filter(a=>a.status==='pending').sort((a,b)=>`${a.day}${a.start_time}`.localeCompare(`${b.day}${b.start_time}`));
  $('pendingCount').textContent=String(pend.length); pending.innerHTML=''; upcoming.innerHTML='';
  if(!pend.length) pending.innerHTML='<div class="empty-state compact">No pending website requests.</div>'; else pend.forEach(a=>pending.appendChild(appointmentCard(a)));
  const today=isoDate(new Date()), conf=appointments.filter(a=>a.status==='confirmed'&&a.day>=today).sort((a,b)=>`${a.day}${a.start_time}`.localeCompare(`${b.day}${b.start_time}`));
  if(!conf.length) upcoming.innerHTML='<div class="empty-state compact">No upcoming confirmed appointments.</div>'; else conf.forEach(a=>upcoming.appendChild(appointmentCard(a)));
  renderDayAppointments();
}
function renderSettings(){if(!$('settingBuffer'))return;$('settingBuffer').value=String(settings.defaultBufferMinutes);$('settingNotice').value=String(settings.minNoticeMinutes);$('settingAdvance').value=String(settings.maxAdvanceDays);$('bookingBuffer').value=String(settings.defaultBufferMinutes);renderManualBookingOptions();}
function renderHistory(){const w=$('historyList');if(!w)return;w.innerHTML='';if(!historyRows.length){w.innerHTML='<div class="empty-state compact">No activity recorded yet.</div>';return;}historyRows.forEach(r=>{const el=document.createElement('article');el.className='history-item';const when=new Date(r.changed_at).toLocaleString('en-ZA',{dateStyle:'medium',timeStyle:'short'});el.innerHTML=`<strong>${escapeHtml(r.action)} · ${escapeHtml(r.table_name)}</strong><span>${escapeHtml(r.record_key)} · ${when}</span><small>${escapeHtml(r.actor_email||'system')}</small>`;w.appendChild(el);});}

$('blockWholeDay')?.addEventListener('change',e=>{adminDraft.wholeDay=e.target.checked;renderAdminSlotsOnly();});
$('dayNote')?.addEventListener('input',e=>adminDraft.note=noteForStorage(e.target.value,$('daySticker')?.value||''));
function blockTimes(predicate){const s=new Set(adminDraft.blockedSlots||[]);editableSlotsForDraft().filter(predicate).forEach(t=>s.add(t));adminDraft.blockedSlots=[...s].sort();renderAdminSlotsOnly();renderAdminBookingOptions();}
$('blockMorningBtn')?.addEventListener('click',()=>blockTimes(t=>timeToMinutes(t)<12*60));
$('blockAfternoonBtn')?.addEventListener('click',()=>blockTimes(t=>timeToMinutes(t)>=12*60));
$('restoreHoursBtn')?.addEventListener('click',()=>{adminDraft.wholeDay=false;adminDraft.blockedSlots=[];adminDraft.customSlots=[];$('blockWholeDay').checked=false;$('useCustomHours').checked=false;renderAdmin();message('Automatic hours restored in the editor. Click Save Day Changes.');});
$('useCustomHours')?.addEventListener('change',e=>{if(!e.target.checked){adminDraft.customSlots=[];renderAdminSlotsOnly();renderAdminBookingOptions();}});
$('applyCustomHoursBtn')?.addEventListener('click',()=>{if(!$('useCustomHours').checked){message('Turn on custom hours first.',true);return;}const slots=makeCustomSlots($('customOpen').value,$('customClose').value);if(slots.length<2){message('Choose a valid opening and closing time.',true);return;}adminDraft.customSlots=slots;adminDraft.blockedSlots=adminDraft.blockedSlots.filter(t=>slots.includes(t));renderAdminSlotsOnly();renderAdminBookingOptions();message(`Custom hours set to ${formatSlot(slots[0])}–${formatSlot(slots.at(-1))}. Save the day to publish them.`);});

async function saveHolidayOverride(){const mode=$('holidayMode').value,name=$('holidayName').value.trim();if(mode==='automatic'){const {error}=await db.from('holiday_overrides').delete().eq('day',adminSelectedDate);if(error)throw error;return;}const {error}=await db.from('holiday_overrides').upsert({day:adminSelectedDate,mode,name,custom_slots:[],public_note:'',updated_at:new Date().toISOString()},{onConflict:'day'});if(error)throw error;}
$('saveDayBtn')?.addEventListener('click',async()=>{
  try{$('saveDayBtn').disabled=true;message('Saving…');const payload={day:adminSelectedDate,whole_day:adminDraft.wholeDay,blocked_slots:[...new Set(adminDraft.blockedSlots)].sort(),custom_slots:[...new Set(adminDraft.customSlots||[])].sort(),public_note:noteForStorage(parseDayNote(adminDraft.note||'').text,$('daySticker')?.value||parseDayNote(adminDraft.note||'').sticker),private_note:noteForStorage(parseDayNote(adminDraft.note||'').text,$('daySticker')?.value||parseDayNote(adminDraft.note||'').sticker),updated_at:new Date().toISOString()};const {error}=await db.from('schedule_days').upsert(payload,{onConflict:'day'});if(error)throw error;await saveHolidayOverride();await loadPublicData();await loadAdminDraft();renderAdmin();message('Day changes saved.');setTimeout(()=>message(''),1800);}catch(e){console.error(e);message('Could not save. Run the upgrade SQL and check admin access.',true);}finally{$('saveDayBtn').disabled=false;}
});
$('clearDayBtn')?.addEventListener('click',async()=>{const [a,b]=await Promise.all([db.from('schedule_days').delete().eq('day',adminSelectedDate),db.from('holiday_overrides').delete().eq('day',adminSelectedDate)]);if(a.error||b.error){message('Could not clear this date.',true);return;}await loadPublicData();await loadAdminDraft();renderAdmin();message('Manual day settings cleared. Appointments were kept.');});
$('copyDayBtn')?.addEventListener('click',async()=>{const target=$('copyTargetDate').value;if(!target){message('Choose the date you want to copy to.',true);return;}const {error}=await db.from('schedule_days').upsert({day:target,whole_day:adminDraft.wholeDay,blocked_slots:[...adminDraft.blockedSlots],custom_slots:[...(adminDraft.customSlots||[])],public_note:noteForStorage(parseDayNote(adminDraft.note||'').text,$('daySticker')?.value||parseDayNote(adminDraft.note||'').sticker),private_note:noteForStorage(parseDayNote(adminDraft.note||'').text,$('daySticker')?.value||parseDayNote(adminDraft.note||'').sticker),updated_at:new Date().toISOString()},{onConflict:'day'});if(error){message('Could not copy this date.',true);return;}await loadPublicData();message(`Copied to ${prettyDate(target)}.`);});
$('blockRangeBtn')?.addEventListener('click',async()=>{const s=$('rangeStart').value,e=$('rangeEnd').value,n=$('rangeNote').value.trim();if(!s||!e){message('Choose both From and To dates.',true);return;}if(parseISODate(s)>parseISODate(e)){message('The From date must be before the To date.',true);return;}const rows=[];for(let d=parseISODate(s);d<=parseISODate(e);d=addDays(d,1)){rows.push({day:isoDate(d),whole_day:true,blocked_slots:[],custom_slots:[],public_note:n,private_note:n,updated_at:new Date().toISOString()});}const {error}=await db.from('schedule_days').upsert(rows,{onConflict:'day'});if(error){message('Could not block the date range.',true);return;}await loadPublicData();message(`Blocked ${rows.length} date${rows.length===1?'':'s'} with the public notice.`);});

function getDayCloseMinutes(key){const slots=allSlotsForDay(key);return slots.length?timeToMinutes(slots.at(-1)):0;}
function rangeConflicts(key,start,end){const sm=timeToMinutes(start),em=timeToMinutes(end);if(getDayData(key).wholeDay)return true;return (getDayData(key).blockedSlots||[]).some(t=>{const m=timeToMinutes(t);return m>=sm&&m<em;})||getBlocks(key).some(b=>sm<timeToMinutes(b.endTime)&&em>timeToMinutes(b.startTime));}
function manualBookingMessage(text,error=false){
  const el=$('manualBookingStatus');el.textContent=text;el.classList.toggle('error',error);
}
function setManualBookingSaving(saving){
  manualBookingSaving=saving;
  for(const id of ['bookingDate','bookingDuration','bookingBuffer','bookingService','bookingClient','bookingPhone','bookingNotes'])$(id).disabled=saving;
  $('addBookingBtn').textContent=saving?'Saving…':'Save Confirmed Booking';
  renderManualBookingOptions();
}
async function saveManualBooking(event){
  event.preventDefault();
  if(manualBookingSaving)return;
  if(!db){manualBookingMessage('The app is not connected. Sign in and try again.',true);return;}
  const day=$('bookingDate').value,start=$('bookingStart').value,duration=Number($('bookingDuration').value),buffer=Number($('bookingBuffer').value);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||isoDate(parseISODate(day))!==day){manualBookingMessage('Choose a valid appointment date.',true);return;}
  if(!start){manualBookingMessage('Choose an available start time.',true);return;}
  if(!manualBookingStarts(day,duration,buffer).includes(start)){manualBookingMessage('That time is no longer available or would finish after closing. Choose another start time.',true);renderManualBookingOptions();return;}
  const notes=$('bookingNotes').value,service=$('bookingService').value.trim()||'Appointment',name=$('bookingClient').value.trim(),phone=$('bookingPhone').value.trim();
  if(notes.length>2000||service.length>200||name.length>120||phone.length>60){manualBookingMessage('One or more fields exceeds the maximum length.',true);return;}
  const endM=timeToMinutes(start)+duration;
  const payload={day,start_time:start,end_time:minutesToTime(endM),blocked_until_time:minutesToTime(endM+buffer),duration_minutes:duration,buffer_minutes:buffer,kind:'booking',status:'confirmed',service,client_name:name,client_phone:phone,client_type:'',client_notes:notes,public_note:'',source:'admin'};
  setManualBookingSaving(true);manualBookingMessage('Saving confirmed booking…');
  let saved=false;
  try{
    const {error}=await db.from('appointments').insert(payload);
    if(error){manualBookingMessage(error.code==='23P01'||error.message?.includes('appointments_no_confirmed_overlap')?'That time now overlaps a confirmed booking. Choose another time.':'Could not save the booking. Check your connection and administrator access.',true);return;}
    saved=true;
    for(const id of ['bookingService','bookingClient','bookingPhone','bookingNotes','bookingStart'])$(id).value='';
    manualBookingMessage('Confirmed booking added for '+prettyDate(day)+' at '+formatSlot(start)+'.');
    await loadPublicData();await loadAppointments();renderBookingsPanels();renderAdminBookingOptions();
  }catch(error){
    console.error(error);
    manualBookingMessage(saved?'Booking was saved, but the refresh failed. Reopen the dashboard to see it.':'Booking could not be saved. Your details are still here; check your connection and try again.',!saved);
  }finally{setManualBookingSaving(false);}
}
$('manualBookingForm')?.addEventListener('submit',saveManualBooking);
$('bookingDate')?.addEventListener('change',async()=>{
  const date=$('bookingDate').value;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||isoDate(parseISODate(date))!==date){manualBookingMessage('Choose a valid appointment date.',true);return;}
  adminSelectedDate=date;adminViewDate=startOfMonth(parseISODate(date));$('bookingStart').value='';
  manualBookingMessage('');await loadAdminDraft();renderAdmin();renderBookingsPanels();
});
$('addManualBlockBtn')?.addEventListener('click',async()=>{const start=$('manualBlockStart').value,end=$('manualBlockEnd').value,note=$('manualBlockNote').value.trim();if(!start||!end||timeToMinutes(end)<=timeToMinutes(start)){message('Choose a valid start and end time.',true);return;}if(rangeConflicts(adminSelectedDate,start,end)){message('That block overlaps an existing booking or block.',true);return;}const duration=timeToMinutes(end)-timeToMinutes(start);const {error}=await db.from('appointments').insert({day:adminSelectedDate,start_time:start,end_time:end,blocked_until_time:end,duration_minutes:duration,buffer_minutes:0,kind:'manual_block',status:'confirmed',service:'Manual block',client_name:'',client_phone:'',client_type:'',client_notes:'',public_note:note,source:'admin'});if(error){message('Could not add time block.',true);return;}await loadPublicData();await loadAppointments();renderBookingsPanels();renderAdminBookingOptions();message('Time range blocked.');});
$('bookingDuration')?.addEventListener('change',renderAdminBookingOptions);
$('bookingBuffer')?.addEventListener('change',renderAdminBookingOptions);
$('manualBlockStart')?.addEventListener('change',()=>{if(!$('manualBlockStart').value)return;$('manualBlockEnd').value=minutesToTime(timeToMinutes($('manualBlockStart').value)+30);});

async function confirmAppointment(a){const buffer=settings.defaultBufferMinutes,endM=timeToMinutes(String(a.end_time).slice(0,5)),blockedUntil=minutesToTime(endM+buffer),close=getDayCloseMinutes(a.day);if(endM>close){message('This client appointment would finish after closing time and cannot be confirmed.',true);return;}const start=String(a.start_time).slice(0,5);if(rangeConflicts(a.day,start,blockedUntil)){message('Cannot confirm: that time now overlaps a confirmed booking or block.',true);return;}const {error}=await db.from('appointments').update({status:'confirmed',buffer_minutes:buffer,blocked_until_time:blockedUntil}).eq('id',a.id);if(error){console.error(error);message('Could not confirm this request.',true);return;}await loadPublicData();await loadAppointments();renderBookingsPanels();message('Booking confirmed. The website availability changed immediately.');}
async function updateAppointmentStatus(id,status){const {error}=await db.from('appointments').update({status}).eq('id',id);if(error){message('Could not update appointment.',true);return;}await loadPublicData();await loadAppointments();renderBookingsPanels();message(`Appointment marked ${status}.`);}

$('saveDailyLocationBtn')?.addEventListener('click',async()=>{
  if(!db) return;
  const location='Parkmore, Sandton';
  const user=await currentUser();
  const {error}=await db.from('daily_locations').upsert({day:adminSelectedDate,location,updated_at:new Date().toISOString(),updated_by:user?.email||null},{onConflict:'day'});
  if(error){console.error(error);$('dailyLocationStatus').textContent='Could not save. Run the updated Supabase SQL and confirm your admin account is authorised.';return;}
  dailyLocations[adminSelectedDate]=location;$('dailyLocationStatus').textContent='Saved for '+prettyDate(adminSelectedDate)+': '+location+'. All appointments on this date will use this location.';renderPublic();
});
$('saveSettingsBtn')?.addEventListener('click',async()=>{const payload={default_buffer_minutes:Number($('settingBuffer').value),min_notice_minutes:Number($('settingNotice').value),max_advance_days:Number($('settingAdvance').value)};const {error}=await db.from('schedule_settings').update(payload).eq('id',1);if(error){message('Could not save booking rules.',true);return;}settings={defaultBufferMinutes:payload.default_buffer_minutes,minNoticeMinutes:payload.min_notice_minutes,maxAdvanceDays:payload.max_advance_days};renderSettings();message('Booking rules saved and published to the website.');});
$('undoDayBtn')?.addEventListener('click',async()=>{const {data,error}=await db.rpc('undo_last_schedule_day_change',{p_day:adminSelectedDate});if(error){message('Could not undo the last day change.',true);return;}await loadPublicData();await loadHistory();await loadAdminDraft();renderAdmin();renderHistory();message(data||'Previous state restored.');});

function updateStickerPicker() {
  const selected=$('daySticker')?.value||'';
  qsa('.sticker-choice').forEach(btn=>btn.classList.toggle('active',(btn.dataset.sticker||'')===selected));
}
qsa('.sticker-choice').forEach(btn=>btn.addEventListener('click',()=>{
  if(!$('daySticker')) return;
  $('daySticker').value=btn.dataset.sticker||'';
  adminDraft.note=noteForStorage($('dayNote')?.value||'', $('daySticker').value);
  updateStickerPicker();
}));
$('viewHistoryBtn')?.addEventListener('click',()=>{
  qsa('[data-admin-tab]').forEach(b=>b.classList.toggle('active',b.dataset.adminTab==='history'));
  qsa('[data-admin-panel]').forEach(p=>p.classList.toggle('hidden',p.dataset.adminPanel!=='history'));
  renderHistory();
});
$('backToSettingsBtn')?.addEventListener('click',()=>{
  qsa('[data-admin-tab]').forEach(b=>b.classList.toggle('active',b.dataset.adminTab==='settings'));
  qsa('[data-admin-panel]').forEach(p=>p.classList.toggle('hidden',p.dataset.adminPanel!=='settings'));
});
function activateAdminTab(tabName,{scroll=true}={}){
  qsa('[data-admin-tab]').forEach(button=>{
    const active=button.dataset.adminTab===tabName;
    button.classList.toggle('active',active);
    button.setAttribute('aria-selected',String(active));
    button.setAttribute('role','tab');
    button.tabIndex=active?0:-1;
  });
  qsa('[data-admin-panel]').forEach(panel=>{
    const active=panel.dataset.adminPanel===tabName;
    panel.classList.toggle('hidden',!active);
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-hidden',String(!active));
  });
  if(tabName==='manual-booking'){
    $('bookingDate').value=adminSelectedDate;
    renderManualBookingOptions();
    if(scroll)window.requestAnimationFrame(()=>$('bookingDate').scrollIntoView({behavior:'auto',block:'center'}));
  }
  if(tabName==='clients')renderClients();
  if(tabName==='history') renderHistory();
  if(tabName==='bookings') renderBookingsPanels();
  if(tabName==='location') {
    renderAdmin();
    if(scroll && window.matchMedia('(max-width: 700px)').matches){
      window.setTimeout(()=>{
        const panel=document.querySelector('[data-admin-panel="location"]');
        panel?.scrollIntoView({behavior:'smooth',block:'nearest'});
        $('dailyLocationChoice')?.focus({preventScroll:true});
      },60);
    }
  }
}
qsa('[data-admin-tab]').forEach(btn=>btn.addEventListener('click',()=>activateAdminTab(btn.dataset.adminTab)));
qsa('[data-open-manual-booking]').forEach(btn=>btn.addEventListener('click',()=>activateAdminTab('manual-booking')));
$('manualBookingBack')?.addEventListener('click',()=>activateAdminTab('bookings'));

qsa('[data-admin-tab]').forEach(btn=>{btn.setAttribute('role','tab');btn.setAttribute('aria-selected',String(btn.classList.contains('active')));});


$('prevMonth')?.addEventListener('click',()=>{viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth()-1,1);renderPublic();});
$('nextMonth')?.addEventListener('click',()=>{viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth()+1,1);renderPublic();});
$('todayBtn')?.addEventListener('click',()=>{const t=new Date();selectedDate=isoDate(t);viewDate=startOfMonth(t);renderPublic();});
$('adminPrevMonth')?.addEventListener('click',()=>{adminViewDate=new Date(adminViewDate.getFullYear(),adminViewDate.getMonth()-1,1);renderAdmin();});
$('adminNextMonth')?.addEventListener('click',()=>{adminViewDate=new Date(adminViewDate.getFullYear(),adminViewDate.getMonth()+1,1);renderAdmin();});
$('adminTodayBtn')?.addEventListener('click',async()=>{const t=new Date();adminSelectedDate=isoDate(t);adminViewDate=startOfMonth(t);await loadAdminDraft();renderAdmin();});
window.addEventListener('keydown',e=>{if(e.key==='Escape')qsa('.modal:not(.hidden)').forEach(m=>closeModal(m.id));});

window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstallPrompt=e;$('installBtn')?.classList.remove('hidden');});
$('installBtn')?.addEventListener('click',async()=>{if(!deferredInstallPrompt)return;deferredInstallPrompt.prompt();await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;$('installBtn').classList.add('hidden');});
window.addEventListener('appinstalled',()=>{deferredInstallPrompt=null;$('installBtn')?.classList.add('hidden');});
if('serviceWorker' in navigator) window.addEventListener('load',()=>navigator.serviceWorker.register('service-worker.js').catch(console.error));

async function init(){
  renderPublic();
  if(!configured()){$('setupBanner').classList.remove('hidden');setSync('Not configured',true);return;}
  try{
    db=window.supabase.createClient(window.SUPABASE_URL,window.SUPABASE_PUBLISHABLE_KEY);
    await loadPublicData();
    subscribeRealtime();
    updateAlertSettingsUI();
    const existingUser=await currentUser();
    const existingAdmin=existingUser && await isAuthorizedAdmin(existingUser);
    if(existingAdmin){
      subscribeAdminRealtime();
      await loadAppointments();
      renderBookingsPanels();
    }
    if(pendingAlertOpenRequested){
      if(existingAdmin){pendingAlertOpenRequested=false;await openAdmin();activateBookingsTab();}
      else openModal('loginModal');
    }
  }
  catch(e){console.error(e);$('setupBanner').classList.remove('hidden');setSync('Connection error',true);}
}
init();
