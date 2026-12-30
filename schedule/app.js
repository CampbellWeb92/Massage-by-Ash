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
let backgroundPushRegistered = false;
let backgroundPushBusy = false;
let backgroundPushStatusText = 'Checking this device…';
let backgroundPushHasSubscription = false;
let bookingListLimit = 20;
const deletingBookings = new Set();
let bookingAlertSoundEnabled = localStorage.getItem('mba_booking_alert_sound') !== 'false';
const BOOKING_ALERT_TONES = Object.freeze({
  classic: {label:'Original Chime',file:'notification.wav'},
  bubbles: {label:'Bubbles',file:'tones/bubbles.wav'},
  marimba: {label:'Marimba',file:'tones/marimba.wav'},
  trumpet: {label:'Trumpet',file:'tones/trumpet.wav'},
  crystal: {label:'Crystal Chime',file:'tones/crystal.wav'},
  bells: {label:'Gentle Bells',file:'tones/bells.wav'}
});
const validBookingAlertTone = tone => Object.prototype.hasOwnProperty.call(BOOKING_ALERT_TONES,tone);
const savedBookingAlertTone = localStorage.getItem('mba_booking_alert_tone');
let bookingAlertTone = validBookingAlertTone(savedBookingAlertTone) ? savedBookingAlertTone : 'classic';
let bookingAlertAudio = null;
let bookingAlertAudioTone = null;
let bookingAlertPlaybackSequence = 0;
let currentAlertAppointmentId = null;
let bookingAlertDismissTimer = null;
let pendingAlertOpenRequested = new URLSearchParams(location.search).get('pending') === '1';
let pendingAlertAppointmentId = new URLSearchParams(location.search).get('appointment');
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
function closeModal(id) { if(id==='adminModal')window.FansAdmin?.deactivateGallery(); $(id).classList.add('hidden'); if(!document.querySelector('.modal:not(.hidden)')) document.body.style.overflow=''; }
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
  if(pendingAlertOpenRequested){pendingAlertOpenRequested=false;await openAdmin();await openPendingBookings(pendingAlertAppointmentId);pendingAlertAppointmentId=null;}
  else openAdmin();
});
$('logoutBtn')?.addEventListener('click',async()=>{window.WheelAdmin?.clear();Studio.clear();resetClients();$('bookingSearch').value='';$('bookingStatusFilter').value='all';bookingListLimit=20;await db.auth.signOut();appointmentsLoadGeneration++;appointments=[];appointmentsLoadState='loading';renderBookingsPanels();closeModal('adminModal');});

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
  await Studio.load(generation);if(generation!==appointmentsLoadGeneration)return;appointments=rows;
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
    bookingAlertAudio = new Audio();
    bookingAlertAudio.preload = 'auto';
  }
  if (bookingAlertAudioTone !== bookingAlertTone) {
    bookingAlertAudio.pause();
    bookingAlertAudio.src = BOOKING_ALERT_TONES[bookingAlertTone].file;
    bookingAlertAudio.volume = 0.8;
    bookingAlertAudioTone = bookingAlertTone;
  }
  return bookingAlertAudio;
}
function stopBookingAlertSound() {
  bookingAlertPlaybackSequence++;
  if (bookingAlertAudio) {
    bookingAlertAudio.pause();
    try { bookingAlertAudio.currentTime=0; } catch (_) {}
    bookingAlertAudio.volume=0.8;
  }
}
async function playBookingAlertSound({preview=false}={}) {
  if (!preview && !bookingAlertSoundEnabled) return false;
  const sequence=++bookingAlertPlaybackSequence;
  try {
    const audio=ensureBookingAlertAudio();
    audio.pause();
    audio.volume=0.8;
    audio.currentTime=0;
    await audio.play();
    return bookingAlertPlaybackSequence===sequence;
  } catch (error) {
    console.info('Booking alert sound requires a user interaction or a playable tone on this device.',error);
    return false;
  }
}
function updateToneSettingsUI() {
  const tone=$('bookingAlertTone'), download=$('downloadAlertTone');
  if (tone) tone.value=bookingAlertTone;
  if (download) {
    download.href=BOOKING_ALERT_TONES[bookingAlertTone].file;
    download.download='Massage-by-Ash-'+bookingAlertTone+'.wav';
  }
}
function setBookingAlertTone(tone) {
  if (!validBookingAlertTone(tone)) return;
  stopBookingAlertSound();
  bookingAlertTone=tone;
  localStorage.setItem('mba_booking_alert_tone',tone);
  ensureBookingAlertAudio();
  updateAlertSettingsUI();
  const status=$('alertToneStatus');
  if (status) status.textContent=BOOKING_ALERT_TONES[tone].label+' saved for this device.';
}
async function previewBookingAlertTone() {
  const selected=bookingAlertTone, status=$('alertToneStatus');
  if (status) status.textContent='Playing '+BOOKING_ALERT_TONES[selected].label+'…';
  const played=await playBookingAlertSound({preview:true});
  if (status && bookingAlertTone===selected) status.textContent=played?'Preview: '+BOOKING_ALERT_TONES[selected].label+'.':'Could not play the preview. Check your device sound and try again.';
}
function notificationPermissionText() {
  if (!('Notification' in window)) return 'Device notifications are not supported by this browser.';
  if (Notification.permission==='granted') return 'Device notifications are allowed.';
  if (Notification.permission==='denied') return 'Device notifications are blocked in browser settings.';
  return 'Device notification permission has not been granted yet.';
}
function updateAlertSettingsUI() {
  const title=$('alertStatusTitle'), text=$('alertStatusText'), enable=$('enableAlertsBtn'), sound=$('toggleAlertSoundBtn');
  updateToneSettingsUI();
  if (!title || !text) return;
  if (bookingAlertsEnabled) {
    title.textContent='In-app alerts are enabled';
    text.textContent=`Booking, gallery and Spin & Win alerts are on. ${bookingAlertSoundEnabled?BOOKING_ALERT_TONES[bookingAlertTone].label+' is on.':'Alert sound is muted.'} ${notificationPermissionText()}`;
    if(enable) enable.textContent='In-app Alerts Enabled';
  } else {
    title.textContent='In-app alerts are off';
    text.textContent=`Enable alerts on this device to receive booking, gallery and Spin & Win alerts. ${notificationPermissionText()}`;
    if(enable) enable.textContent='Enable In-app Alerts';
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
  message('In-app alerts enabled. Use Test Popup & Sound to check them. For closed-app notifications, enable Background Push.');
}
function pushSupported(){
  return window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
}
function pushKeyBytes(value){
  const pad='='.repeat((4-value.length%4)%4);
  return Uint8Array.from(atob((value+pad).replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
}
function samePushKey(subscription,key){
  const current=subscription?.options?.applicationServerKey;
  if(!current)return false;
  const a=new Uint8Array(current),b=pushKeyBytes(key);
  return a.length===b.length&&a.every((v,i)=>v===b[i]);
}
function pushMessage(text,error=false){
  const el=$('backgroundPushMessage');if(el){el.textContent=text;el.classList.toggle('error',error);}
}
function paintPushStatus(){
  const title=$('backgroundPushTitle'), status=$('backgroundPushStatus');
  if(!title||!status)return;
  title.textContent=backgroundPushRegistered?'Background push registered':'Background push not registered';
  status.textContent=backgroundPushStatusText;
  $('enableBackgroundPushBtn').disabled=backgroundPushBusy||!pushSupported()||Notification.permission==='denied';
  $('enableBackgroundPushBtn').textContent=backgroundPushRegistered?'Reconnect Background Push':'Enable Background Push';
  $('testBackgroundPushBtn').disabled=backgroundPushBusy||!backgroundPushRegistered;
  $('disableBackgroundPushBtn').disabled=backgroundPushBusy||!backgroundPushHasSubscription;
}
function pushWorkerHasHandler(worker){
  if(!worker||worker.state!=='activated')return Promise.resolve(false);
  return new Promise(resolve=>{
    const channel=new MessageChannel();
    const timeout=setTimeout(()=>{channel.port1.close();resolve(false);},800);
    channel.port1.onmessage=e=>{clearTimeout(timeout);channel.port1.close();resolve(e.data?.backgroundPush===true);};
    try{worker.postMessage({type:'MBA_PUSH_CAPABILITY'},[channel.port2]);}
    catch(_){clearTimeout(timeout);channel.port1.close();resolve(false);}
  });
}
async function getPushWorker(){
  const registration=await navigator.serviceWorker.register('service-worker.js',{scope:'./',updateViaCache:'none'});
  const scope=new URL('./',window.location.href).href;
  if(registration.scope!==scope)throw Error('Wrong service worker scope. Open the Schedule app directly.');
  try{await registration.update();}catch(_){}
  const deadline=Date.now()+15000;
  while(Date.now()<deadline){
    if(await pushWorkerHasHandler(registration.active))return registration;
    await new Promise(resolve=>setTimeout(resolve,300));
  }
  throw Error('The new app version is not active yet. Close and reopen the app, then try again.');
}
async function refreshBackgroundPushStatus(){
  if(backgroundPushBusy)return;
  backgroundPushRegistered=false;
  backgroundPushHasSubscription=false;
  if(!pushSupported()){
    backgroundPushStatusText='Background Web Push requires HTTPS and a supported browser. On iOS, install the app on the Home Screen.';
    paintPushStatus();return;
  }
  if(Notification.permission!=='granted'){
    backgroundPushStatusText=Notification.permission==='denied'?'Notifications are blocked. Allow them in your browser or phone settings.':'Tap Enable Background Push and allow device notifications.';
    paintPushStatus();return;
  }
  try{
    const registration=await navigator.serviceWorker.getRegistration(new URL('./',window.location.href).href);
    const subscription=await registration?.pushManager?.getSubscription();
    backgroundPushHasSubscription=!!subscription;
    const user=await currentUser();
    if(!subscription||!user){
      backgroundPushStatusText='This device is not registered for background alerts. Tap Enable Background Push.';
    }else if(!samePushKey(subscription,window.VAPID_PUBLIC_KEY||'')){
      backgroundPushStatusText='This device has an older push subscription. Tap Enable Background Push to reconnect.';
    }else if(!await pushWorkerHasHandler(registration.active)){
      backgroundPushStatusText='The app update must activate first. Tap Enable Background Push to reconnect.';
    }else{
      const {data,error}=await db.from('push_subscriptions').select('enabled').eq('user_id',user.id).eq('endpoint',subscription.endpoint).maybeSingle();
      backgroundPushRegistered=!error&&data?.enabled===true;
      backgroundPushStatusText=backgroundPushRegistered?'This device is registered for background alerts, including after signing out. Use Test Background Push to verify delivery.':error?'Could not verify registration. Reconnect and try again.':'This browser is subscribed, but the server has no active registration. Reconnect.';
    }
  }catch(_){backgroundPushStatusText='Could not check registration. Reconnect while online.';}
  paintPushStatus();
}
async function enableBackgroundPush(){
  if(backgroundPushBusy)return;
  if(!pushSupported()){pushMessage('Use a supported browser over HTTPS or an installed Home Screen app.',true);return;}
  backgroundPushBusy=true;paintPushStatus();
  try{
    // Request permission directly in the tap handler, before network requests.
    const permission=Notification.permission==='default'?await Notification.requestPermission():Notification.permission;
    if(permission!=='granted')throw Error('Notification permission was not granted. Check your phone or browser settings.');
    const key=window.VAPID_PUBLIC_KEY||'';
    if(!key||pushKeyBytes(key).length!==65)throw Error('The public Web Push key is missing or invalid.');
    const user=await currentUser();
    if(!user||!await isAuthorizedAdmin(user))throw Error('Sign in as an authorised administrator first.');
    pushMessage('Registering this device…');
    const registration=await getPushWorker();
    let subscription=await registration.pushManager.getSubscription();
    if(subscription&&!samePushKey(subscription,key)){
      await db.from('push_subscriptions').delete().eq('user_id',user.id).eq('endpoint',subscription.endpoint);
      await subscription.unsubscribe();subscription=null;
    }
    if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:pushKeyBytes(key)});
    backgroundPushHasSubscription=true;
    const details=subscription.toJSON();
    if(!details.endpoint||!details.keys?.p256dh||!details.keys?.auth)throw Error('The browser returned an incomplete push subscription.');
    const {data,error}=await db.from('push_subscriptions').upsert({user_id:user.id,endpoint:details.endpoint,p256dh:details.keys.p256dh,auth:details.keys.auth,user_agent:navigator.userAgent||'',device_label:'Schedule app',enabled:true,updated_at:new Date().toISOString()},{onConflict:'endpoint'}).select('enabled').maybeSingle();
    if(error||!data?.enabled)throw Error('The server could not register this device. Check administrator access and reconnect.');
    backgroundPushRegistered=true;
    backgroundPushStatusText='Registered for background notifications. You can sign out or close the app without disabling push.';
    bookingAlertsEnabled=true;localStorage.setItem('mba_booking_alerts_enabled','true');updateAlertSettingsUI();
    pushMessage('Registration saved. Tap Test Background Push and check your notification tray.');
  }catch(e){backgroundPushRegistered=false;backgroundPushStatusText='Background push is not verified yet.';pushMessage(e.message||'Could not register this device.',true);}
  finally{backgroundPushBusy=false;paintPushStatus();}
}
async function testBackgroundPush(){
  if(backgroundPushBusy||!backgroundPushRegistered)return;
  backgroundPushBusy=true;paintPushStatus();pushMessage('Sending a real Web Push test from Supabase…');
  try{
    const {data,error}=await db.functions.invoke('send-booking-push',{body:{type:'TEST_PUSH'}});
    if(error)throw Error('The server could not send the test. Check your connection and sign-in.');
    const sent=Number(data?.sent)||0;
    if(sent>0)pushMessage('Push service accepted the test for '+sent+' device'+(sent===1?'':'s')+'. Check your notification tray to confirm receipt.');
    else {backgroundPushRegistered=false;backgroundPushStatusText='No push delivery was accepted. Reconnect this device.';pushMessage('No device accepted the test. Tap Enable Background Push again.',true);}
  }catch(e){pushMessage(e.message||'Background push test failed.',true);}
  finally{backgroundPushBusy=false;paintPushStatus();await refreshBackgroundPushStatus();}
}
async function disableBackgroundPush(){
  if(backgroundPushBusy)return;
  backgroundPushBusy=true;paintPushStatus();
  try{
    const reg=await navigator.serviceWorker.getRegistration(new URL('./',window.location.href).href);
    const sub=await reg?.pushManager?.getSubscription();
    if(sub){
      const user=await currentUser();
      if(user)await db.from('push_subscriptions').delete().eq('user_id',user.id).eq('endpoint',sub.endpoint);
      const removed=await sub.unsubscribe();
      if(!removed&&await reg.pushManager.getSubscription())throw Error('The browser could not remove this subscription.');
    }
    backgroundPushRegistered=false;backgroundPushHasSubscription=false;backgroundPushStatusText='Background push is disabled on this device.';pushMessage('Background push disabled. In-app alerts are unchanged.');
  }catch(e){pushMessage(e.message||'Could not disable push. Use your browser notification settings.',true);}
  finally{backgroundPushBusy=false;paintPushStatus();}
}
$('enableBackgroundPushBtn')?.addEventListener('click',enableBackgroundPush);
$('testBackgroundPushBtn')?.addEventListener('click',testBackgroundPush);
$('disableBackgroundPushBtn')?.addEventListener('click',disableBackgroundPush);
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
    : 'A new appointment request is waiting. Open the Schedule app for details.';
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
  if(!test&&!backgroundPushRegistered)await showDeviceBookingNotification(appointment,false);
}
function activateBookingsTab(){activateAdminTab('bookings',{scroll:false});}
async function openPendingBookings(appointmentId=null) {
  const user=await currentUser();
  if(!user || !await isAuthorizedAdmin(user)) {
    pendingAlertOpenRequested=true;
    pendingAlertAppointmentId=appointmentId||pendingAlertAppointmentId;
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
$('bookingAlertTone')?.addEventListener('change',event=>setBookingAlertTone(event.target.value));
$('previewAlertToneBtn')?.addEventListener('click',previewBookingAlertTone);
$('toggleAlertSoundBtn')?.addEventListener('click',async()=>{
  bookingAlertSoundEnabled=!bookingAlertSoundEnabled;
  localStorage.setItem('mba_booking_alert_sound',String(bookingAlertSoundEnabled));
  updateAlertSettingsUI();
  if(bookingAlertSoundEnabled) await playBookingAlertSound();
  else stopBookingAlertSound();
});
$('testAlertBtn')?.addEventListener('click',()=>showPendingBookingAlert({id:'test',status:'pending',day:isoDate(new Date()),start_time:'09:00',service:'Test appointment',client_name:'Test client'},{test:true}));
$('dismissBookingAlertBtn')?.addEventListener('click',dismissBookingAlert);
$('viewBookingAlertBtn')?.addEventListener('click',()=>openPendingBookings(currentAlertAppointmentId));
if('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message',event=>{
  if(event.data?.type==='OPEN_PENDING_BOOKINGS') openPendingBookings(event.data.appointmentId||null);
  if(event.data?.type==='OPEN_FANS_REQUESTS') openFansRequests();
  if(event.data?.type==='OPEN_SPIN') openFansRequests('spin');
  if(event.data?.type==='MBA_ACTIVITY'&&!$('adminModal').classList.contains('hidden')){
    if(event.data.category==='fans')window.FansAdmin?.loadRequests(true);
    if(event.data.category==='spin')window.SpinAlerts?.refresh();
    window.StudioAlerts?.();
  }
});

document.addEventListener('pointerdown',async function primeBookingAudio(){
  document.removeEventListener('pointerdown',primeBookingAudio);
  if(!bookingAlertsEnabled || !bookingAlertSoundEnabled) return;
  const sequence=++bookingAlertPlaybackSequence;
  try{
    const audio=ensureBookingAlertAudio();
    audio.volume=0;
    await audio.play();
    if(sequence===bookingAlertPlaybackSequence) {
      audio.pause();
      audio.currentTime=0;
      audio.volume=0.8;
    }
  }catch(error){
    if(sequence===bookingAlertPlaybackSequence && bookingAlertAudio) bookingAlertAudio.volume=0.8;
    console.info('Alert audio will unlock when Enable Alerts or Preview Tone is used.',error);
  }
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
async function openFansRequests(section='fans'){
  const user=await currentUser();if(!user||!await isAuthorizedAdmin(user)){
    const url=new URL(location.href);url.searchParams.set(section,'1');window.history.replaceState({},'',url);openModal('loginModal');return;
  }
  if($('adminModal')?.classList.contains('hidden'))await openAdmin();
  activateAdminTab(section);
}
async function openAdmin() {
  adminViewDate=startOfMonth(parseISODate(adminSelectedDate));
  subscribeAdminRealtime();
  await refreshAdminData(false); await loadAdminDraft(); renderAdmin(); renderBookingsPanels(); renderSettings(); renderHistory(); updateAlertSettingsUI(); openModal('adminModal'); activateAdminTab(new URLSearchParams(location.search).has('spin')?'spin':new URLSearchParams(location.search).has('fans')?'fans':new URLSearchParams(location.search).has('alerts')?'notifications':'home');
  window.SpinAlerts?.start();
  window.FansAdmin?.startAlerts().catch(console.error);
  if(new URLSearchParams(location.search).has('spin')||new URLSearchParams(location.search).has('alerts')||new URLSearchParams(location.search).has('fans'))window.history.replaceState({},'',location.pathname); refreshBackgroundPushStatus();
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
  renderAdminSlotsOnly(); renderAdminBookingOptions(); renderDayAppointments();Studio.calendar();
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
  if(![30,60].includes(duration)||![0,15,30,45,60].includes(buffer)||getDayData(key).wholeDay) return [];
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
  sel.dispatchEvent(new Event('optionsupdated'));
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
  const phone=whatsappNumber(a.client_phone)||clientPhone(a.client_phone);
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
function whatsappNumber(value){
  const raw=String(value||'').trim();
  if(!/^\+?[\d ().-]+$/.test(raw))return '';
  let number=raw.replace(/\D/g,'').replace(/^00/,'').replace(/^270(?=\d{9}$)/,'27');
  if(/^0[1-9]\d{8}$/.test(number))number='27'+number.slice(1);
  else if(/^[6-8]\d{8}$/.test(number)&&!raw.startsWith('+'))number='27'+number;
  if(number.startsWith('27')&&!/^27[1-9]\d{8}$/.test(number))return '';
  return /^[1-9]\d{7,14}$/.test(number)?number:'';
}
function phoneLink(value){
  const number=whatsappNumber(value);
  if(!number)return document.createTextNode(value);
  const a=document.createElement('a');
  a.className='client-whatsapp';
  a.href='https://wa.me/'+number;
  a.target='_blank';a.rel='noopener noreferrer';
  a.textContent=value;
  a.setAttribute('aria-label','Message '+value+' on WhatsApp');
  return a;
}
function clientHeading(element,rows,suffix){
  element.replaceChildren(clientLabel(rows),' · ',rows[0].client_phone?phoneLink(rows[0].client_phone):prettyDate(rows[0].day),suffix);
}

const nameField=$('bookingClient'),phoneField=$('bookingPhone'),suggestions=$('clientSuggestions');
let filledPhone='';
function hideSuggestions(){
  suggestions.replaceChildren();
  suggestions.hidden=true;
  nameField.setAttribute('aria-expanded','false');
}
function suggestClients(){
  hideSuggestions();
  const normalize=s=>String(s||'').trim().toLowerCase().replace(/\s+/g,' ');
  const query=normalize(nameField.value);
  if(!query||manualBookingSaving||appointmentsLoadState!=='ready')return;
  const seen=new Set();
  for(let i=appointments.length-1;i>=0;i--){
    const row=appointments[i],name=normalize(row.client_name);
    if(row.kind!=='booking'||!name.includes(query))continue;
    const phone=String(row.client_phone||'').trim();
    const key=name+'|'+(whatsappNumber(phone)||phone);
    if(seen.has(key))continue;
    seen.add(key);
    const button=actionButton(row.client_name+' · '+(phone||'No phone saved'),()=>{
      nameField.value=row.client_name.trim();
      filledPhone=phoneField.value=phone;Studio.match(row);
      hideSuggestions();
      phoneField.focus();
    });
    suggestions.append(button);
  }
  if(seen.size){
    suggestions.hidden=false;
    nameField.setAttribute('aria-expanded','true');
  }
}
nameField.addEventListener('input',()=>{
  if(filledPhone && phoneField.value===filledPhone)phoneField.value='';
  filledPhone='';
  suggestClients();
});
phoneField.addEventListener('input',()=>{filledPhone='';});
nameField.addEventListener('focus',suggestClients);
$('clientPicker').addEventListener('keydown',event=>{
  const buttons=[nameField,...suggestions.children];
  const i=buttons.indexOf(event.target);
  if(event.key==='Escape'){nameField.focus();hideSuggestions();}
  if(buttons.length<2)return;
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
    event.preventDefault();
    const next=i+(event.key==='ArrowDown'?1:-1);
    buttons[(next+buttons.length)%buttons.length].focus();
  }
  if(event.key==='Enter'&&i===0){event.preventDefault();buttons[1].focus();}
});
document.addEventListener('focusin',event=>{
  if(!$('clientPicker').contains(event.target))hideSuggestions();
});
document.addEventListener('pointerdown',event=>{
  if(!$('clientPicker').contains(event.target))hideSuggestions();
});
function clientLabel(rows){
  const name=rows.find(a=>a.client_name)?.client_name||'Unnamed client';
  return name;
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
      const entry=document.createElement('div');
      entry.className='client-entry';
      entry.append(actionButton(clientLabel(group)+(group[0].client_phone?'':' · '+prettyDate(group[0].day))+' · '+group.length+(group.length===1?' booking':' bookings'),()=>{
        selectedClient=key;renderClients();summary.focus();
      }));
      if(group[0].client_phone)entry.append(phoneLink(group[0].client_phone));
      list.append(entry);
    }
    if(matches.length>clientLimit)list.append(actionButton('Show more',()=>{clientLimit+=30;renderClients()}));
    return;
  }
  clientHeading(summary,rows,' · '+rows.filter(a=>a.status==='completed').length+' completed');
  Studio.profile(list,rows);
  for(const a of rows){
    const card=appointmentCard(a,false);
    const actions=document.createElement('div');actions.className='appointment-actions';
    actions.append(actionButton(a.client_notes?'Edit client notes':'Add client notes',()=>showClient(a,true)),deleteAction(a));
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
    clientHeading($('clientNoteTitle'),[a],' · '+prettyDate(a.day)+' '+formatSlot(a.start_time.slice(0,5)));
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
  hideSuggestions();filledPhone="";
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
    $('clientSummary').append(' · Notes saved');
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

function deleteAction(a){
  const button=actionButton(a.kind==='manual_block'?'Delete block':'Delete booking',()=>deleteAppointment(a));
  button.classList.add('delete-booking-button');button.disabled=deletingBookings.has(a.id);return button;
}
async function deleteAppointment(a){
  if(!a?.id||deletingBookings.has(a.id))return;
  if(editingNote?.id===a.id&&$('clientSave').disabled){message('Wait for the note save to finish before deleting.',true);return;}
  const label=a.kind==='manual_block'?'time block':'booking';
  if(!window.confirm('Delete this '+label+' on '+prettyDate(a.day)+' at '+formatSlot(a.start_time)+'? This removes it from the calendar, booking totals and client history.'))return;
  deletingBookings.add(a.id);if(!await Studio.undo(label)){deletingBookings.delete(a.id);renderBookingsPanels();return;}renderBookingsPanels();
  let deleted=false;
  try{
    const {data,error}=await db.from('appointments').delete().eq('id',a.id).select('id').maybeSingle();
    if(error||!data?.id)throw Error('Could not delete. Confirm the booking still exists and administrator access is valid.');
    deleted=true;
    appointments=appointments.filter(row=>row.id!==a.id);
    if(publicBlocks[a.day])publicBlocks[a.day]=publicBlocks[a.day].filter(row=>row.id!==a.id);
    if(editingNote?.id===a.id)closeClientNote();
    renderBookingsPanels();renderPublic();if(adminDraft)renderAdminBookingOptions();
    message('Booking deleted. Calendar, totals and history updated.');
    await loadPublicData();await loadAppointments();renderBookingsPanels();
  }catch(e){message(deleted?'Booking deleted; reopen the app to refresh the calendar.':e.message||'Could not delete booking.',!deleted);}
  finally{deletingBookings.delete(a.id);renderBookingsPanels();}
}
function renderAllBookings(){
  const list=$('allBookingsList');if(!list)return;
  list.replaceChildren();
  if(appointmentsLoadState!=='ready'){$('bookingListSummary').textContent=appointmentsLoadState==='error'?'Could not load bookings. Reopen the dashboard.':'Loading bookings…';$('showMoreBookings').hidden=true;return;}
  const status=$('bookingStatusFilter').value||'all',query=$('bookingSearch').value.trim().toLowerCase();
  const matches=appointments.filter(a=>a.kind==='booking'&&(status==='all'||a.status===status)&&(!query||matchesClient([a],query)||String(a.day).includes(query)||String(a.service||'').toLowerCase().includes(query))).sort((a,b)=>(b.day+' '+b.start_time).localeCompare(a.day+' '+a.start_time));
  $('bookingListSummary').textContent=matches.length?matches.length+' matching booking'+(matches.length===1?'':'s'):'No matching bookings.';
  matches.slice(0,bookingListLimit).forEach(a=>list.appendChild(appointmentCard(a)));
  $('showMoreBookings').hidden=matches.length<=bookingListLimit;
}
$('bookingSearch')?.addEventListener('input',()=>{bookingListLimit=20;renderAllBookings();});
$('bookingStatusFilter')?.addEventListener('change',()=>{bookingListLimit=20;renderAllBookings();});
$('showMoreBookings')?.addEventListener('click',()=>{bookingListLimit+=20;renderAllBookings();});
function appointmentCard(a, includeActions=true) {
  const div=document.createElement('article'); div.className=`appointment-card status-${a.status}`; div.dataset.appointmentId=String(a.id||'');
  const end=String(a.end_time).slice(0,5), blocked=String(a.blocked_until_time).slice(0,5), start=String(a.start_time).slice(0,5);
  div.innerHTML=`<div><strong>${a.kind==='manual_block'?'Manual block':escapeHtml(a.service||'Appointment')}</strong><span>${prettyDate(a.day)} · ${formatSlot(start)}–${formatSlot(end)}${blocked!==end?` · buffer until ${formatSlot(blocked)}`:''}</span>${a.client_name||a.client_phone?`<small>${escapeHtml(a.client_name||'Unnamed client')}</small>`:''}${a.client_notes?`<small class="client-note-display">Client notes · ${escapeHtml(a.client_notes)}</small>`:''}</div><span class="status-pill">${a.status}</span>`;
  if(a.client_phone)div.querySelector('small').append(' · ',phoneLink(a.client_phone));
  Studio.decorate(div,a);
  if(includeActions){const row=document.createElement('div');row.className='appointment-actions';if(a.kind==='booking')row.append(actionButton('Client history',()=>showClient(a)),actionButton('Client notes',()=>showClient(a,true)));if(a.status==='pending'){row.append(actionButton('Confirm',()=>confirmAppointment(a)),actionButton('Cancel',()=>updateAppointmentStatus(a.id,'cancelled')));}else if(a.status==='confirmed'){row.append(actionButton('Complete',()=>updateAppointmentStatus(a.id,'completed')),actionButton('Cancel',()=>updateAppointmentStatus(a.id,'cancelled')));}row.append(deleteAction(a));div.appendChild(row);}return div;
}
function actionButton(text,fn){const b=document.createElement('button');b.type='button';b.className='admin-outline small-action';b.textContent=text;b.onclick=fn;return b;}
function escapeHtml(v){return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));}
function renderDayAppointments(){const w=$('dayAppointments');if(!w)return;w.innerHTML='';const rows=selectedDayAppointments();if(!rows.length){w.innerHTML='<div class="empty-state compact">No bookings or time blocks on this date.</div>';return;}rows.forEach(a=>w.appendChild(appointmentCard(a)));}
const bookingMonths=['January','February','March','April','May','June','July','August','September','October','November','December'];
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
  const prefix=year+'-'+String(month).padStart(2,'0')+'-';
  const counted=appointments.filter(a=>a.kind==='booking'&&['confirmed','completed'].includes(a.status));
  $('bookingMonthHeading').textContent=bookingMonths[month-1]+' '+year;
  $('bookingMonthTotal').textContent=String(counted.filter(a=>a.day?.startsWith(prefix)).length);
  $('bookingAllTotal').textContent=String(counted.length);
  status.textContent='';
}
$('bookingTotalsYear')?.addEventListener('change',renderBookingTotals);
$('bookingTotalsMonth')?.addEventListener('change',renderBookingTotals);
function renderBookingsPanels(){
  Studio.refresh();
  if(adminDraft)renderManualBookingOptions();
  if(!$('clientList').closest('[data-admin-panel]').classList.contains('hidden'))renderClients();
  renderBookingTotals();
  renderAllBookings();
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
  manualBookingSaving=saving;hideSuggestions();
  for(const id of ['bookingDate','bookingDuration','bookingBuffer','bookingService','bookingClient','bookingPhone','bookingNotes'])$(id).disabled=saving;
  for(const id of ['menu','gfe','covered','frequency'])$(id).disabled=saving;
  $('visits').disabled=saving||!$('frequency').value;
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
  if(duration!==60 && /^Sensual Massage with FH/i.test(service)){
    manualBookingMessage('Massage with FH is offered for one hour only.',true);return;
  }
  if(notes.length>2000||service.length>200||name.length>120||phone.length>60){manualBookingMessage('One or more fields exceeds the maximum length.',true);return;}
  const endM=timeToMinutes(start)+duration;
  const payload={day,start_time:start,end_time:minutesToTime(endM),blocked_until_time:minutesToTime(endM+buffer),duration_minutes:duration,buffer_minutes:buffer,kind:'booking',status:'confirmed',service,client_name:name,client_phone:phone,client_type:'',client_notes:notes,public_note:'',source:'admin'};
  const batch=Studio.batch(payload);if(!batch)return;
  setManualBookingSaving(true);manualBookingMessage('Saving confirmed booking…');
  let saved=false;
  try{
    const {error}=await db.from('appointments').insert(batch);
    if(error){manualBookingMessage(error.code==='23P01'||error.message?.includes('appointments_no_confirmed_overlap')?'That time now overlaps a confirmed booking. Choose another time.':'Could not save the booking. Check your connection and administrator access.',true);return;}
    saved=true;filledPhone="";Studio.resetForm();
    for(const id of ['bookingService','bookingClient','bookingPhone','bookingNotes','bookingStart'])$(id).value='';
    manualBookingMessage(batch.length+' confirmed. First visit on '+prettyDate(day)+' at '+formatSlot(start)+'.');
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
  renderManualBookingOptions();manualBookingMessage('');await loadAdminDraft();renderAdmin();renderBookingsPanels();
});
$('addManualBlockBtn')?.addEventListener('click',async()=>{const start=$('manualBlockStart').value,end=$('manualBlockEnd').value,note=$('manualBlockNote').value.trim();if(!start||!end||timeToMinutes(end)<=timeToMinutes(start)){message('Choose a valid start and end time.',true);return;}if(rangeConflicts(adminSelectedDate,start,end)){message('That block overlaps an existing booking or block.',true);return;}const duration=timeToMinutes(end)-timeToMinutes(start);const {error}=await db.from('appointments').insert({day:adminSelectedDate,start_time:start,end_time:end,blocked_until_time:end,duration_minutes:duration,buffer_minutes:0,kind:'manual_block',status:'confirmed',service:'Manual block',client_name:'',client_phone:'',client_type:'',client_notes:'',public_note:note,source:'admin'});if(error){message('Could not add time block.',true);return;}await loadPublicData();await loadAppointments();renderBookingsPanels();renderAdminBookingOptions();message('Time range blocked.');});
$('bookingDuration')?.addEventListener('change',renderAdminBookingOptions);
$('bookingBuffer')?.addEventListener('change',renderAdminBookingOptions);
$('manualBlockStart')?.addEventListener('change',()=>{if(!$('manualBlockStart').value)return;$('manualBlockEnd').value=minutesToTime(timeToMinutes($('manualBlockStart').value)+30);});

async function confirmAppointment(a){if(Studio.blocked(a))return;const buffer=settings.defaultBufferMinutes,endM=timeToMinutes(String(a.end_time).slice(0,5)),blockedUntil=minutesToTime(endM+buffer),close=getDayCloseMinutes(a.day);if(endM>close){message('This client appointment would finish after closing time and cannot be confirmed.',true);return;}const start=String(a.start_time).slice(0,5);if(rangeConflicts(a.day,start,blockedUntil)){message('Cannot confirm: that time now overlaps a confirmed booking or block.',true);return;}const {error}=await db.from('appointments').update({status:'confirmed',buffer_minutes:buffer,blocked_until_time:blockedUntil}).eq('id',a.id);if(error){console.error(error);message('Could not confirm this request.',true);return;}await loadPublicData();await loadAppointments();renderBookingsPanels();message('Booking confirmed. The website availability changed immediately.');}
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
$('viewHistoryBtn')?.addEventListener('click',()=>activateAdminTab('history'));
$('backToSettingsBtn')?.addEventListener('click',()=>activateAdminTab('settings'));
function activateAdminTab(tabName,{scroll=true}={}){
  const subpage=['location','notifications','history','bookings','totals','fans','spin'].includes(tabName);
  const activeTab=subpage?'settings':tabName;
  qsa('[data-admin-tab]').forEach(button=>{
    const active=button.dataset.adminTab===activeTab;
    button.classList.toggle('active',active);
    button.setAttribute('aria-selected',String(active));button.setAttribute('role','tab');
    button.tabIndex=0;
  });
  qsa('[data-admin-panel]').forEach(panel=>{
    const active=panel.dataset.adminPanel===tabName;
    panel.classList.toggle('hidden',!active);panel.setAttribute('role','tabpanel');panel.setAttribute('aria-hidden',String(!active));
  });
  const showCalendar=['day','location'].includes(tabName);
  $('adminCalendarPanel').hidden=!showCalendar;
  $('adminGrid').classList.toggle('single-panel',!showCalendar);
  $('adminDateContext').hidden=!showCalendar;
  if(tabName==='manual-booking'){$('bookingDate').value=adminSelectedDate;renderManualBookingOptions();}
  if(tabName==='clients')renderClients();
  if(tabName==='history')renderHistory();
  if(tabName==='bookings')renderBookingsPanels();
  if(tabName==='totals')renderBookingTotals();
  if(tabName==='location')renderAdmin();
  if(tabName==='notifications'){updateAlertSettingsUI();refreshBackgroundPushStatus();}
  if(tabName==='fans')window.FansAdmin?.refresh();else window.FansAdmin?.deactivateGallery();
  if(tabName==='spin'){window.SpinAlerts?.refresh();window.WheelAdmin?.load();}else window.WheelAdmin?.clear();
  Studio.tab(tabName);
  if(scroll)window.requestAnimationFrame(()=>{
    const panel=document.querySelector('[data-admin-panel="'+tabName+'"]');
    if(tabName==='home')document.querySelector('.admin-card').scrollTop=0;
    else if(tabName==='day')$('adminCalendarPanel').scrollIntoView({block:'start'});
    else if(tabName==='manual-booking')panel.scrollIntoView({block:'start'});
    else panel?.scrollIntoView({behavior:'auto',block:'start'});
  });
}
qsa('[data-admin-tab]').forEach(btn=>btn.addEventListener('click',()=>activateAdminTab(btn.dataset.adminTab)));
qsa('[data-open-manual-booking]').forEach(btn=>btn.addEventListener('click',()=>activateAdminTab('manual-booking')));
qsa('[data-admin-link]').forEach(btn=>btn.addEventListener('click',()=>activateAdminTab(btn.dataset.adminLink)));
$('manualBookingBack')?.addEventListener('click',()=>activateAdminTab('bookings'));

qsa('[data-admin-tab]').forEach(btn=>{btn.setAttribute('role','tab');btn.setAttribute('aria-selected',String(btn.classList.contains('active')));});


$('prevMonth')?.addEventListener('click',()=>{viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth()-1,1);renderPublic();});
$('nextMonth')?.addEventListener('click',()=>{viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth()+1,1);renderPublic();});
$('todayBtn')?.addEventListener('click',()=>{const t=new Date();selectedDate=isoDate(t);viewDate=startOfMonth(t);renderPublic();});
$('adminPrevMonth')?.addEventListener('click',()=>{adminViewDate=new Date(adminViewDate.getFullYear(),adminViewDate.getMonth()-1,1);renderAdmin();});
$('adminNextMonth')?.addEventListener('click',()=>{adminViewDate=new Date(adminViewDate.getFullYear(),adminViewDate.getMonth()+1,1);renderAdmin();});
$('adminTodayBtn')?.addEventListener('click',async()=>{const t=new Date();adminSelectedDate=isoDate(t);adminViewDate=startOfMonth(t);await loadAdminDraft();renderAdmin();});
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]'))qsa('.modal:not(.hidden)').forEach(m=>closeModal(m.id));});

window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstallPrompt=e;$('installBtn')?.classList.remove('hidden');});
$('installBtn')?.addEventListener('click',async()=>{if(!deferredInstallPrompt)return;deferredInstallPrompt.prompt();await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;$('installBtn').classList.add('hidden');});
window.addEventListener('appinstalled',()=>{deferredInstallPrompt=null;$('installBtn')?.classList.add('hidden');});
if('serviceWorker' in navigator){
  window.addEventListener('load',()=>navigator.serviceWorker.register('service-worker.js',{scope:'./',updateViaCache:'none'}).then(reg=>reg.update()).catch(console.error));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)navigator.serviceWorker.getRegistration().then(reg=>reg?.update()).catch(()=>{});});
}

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
      if(!pendingAlertOpenRequested)await openAdmin();
    }
    if(!existingAdmin&&(new URLSearchParams(location.search).has('spin')||new URLSearchParams(location.search).has('alerts')||new URLSearchParams(location.search).has('fans')))openModal('loginModal');
    if(pendingAlertOpenRequested){
      if(existingAdmin){pendingAlertOpenRequested=false;await openAdmin();await openPendingBookings(pendingAlertAppointmentId);pendingAlertAppointmentId=null;}
      else openModal('loginModal');
    }
  }
  catch(e){console.error(e);$('setupBanner').classList.remove('hidden');setSync('Connection error',true);}
}

