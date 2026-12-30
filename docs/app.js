{
const STAGES=['New lead','Checkup booked','Proposal sent','Won','Lost'];
const OPEN=STAGES.slice(0,3);
const PEOPLE=['Nathan','Tanner'];
const STYPES=['Monthly','One-time','Free'];
const SOURCES=['Referral','Facebook','Google','Cold outreach','Walk-in','Networking','Website','Other'];
const CSTAT=['Onboarding','Active','Renewal due','Paused','Ended'];
const ACT=['Onboarding','Active','Renewal due'];
const SSTAT=['Active','Proposed'];
const CYCLES=['Monthly','Yearly'];
const PAYERS=['Not set','Nathan','Tanner','Business'];
const DEF={stale:{'New lead':1,'Checkup booked':3,'Proposal sent':5},on:{newLead:true,stale:true,proposal:true,autoLost:true,onboard:true,autoActive:true,invoice:true,report:true,renew:true,unpaid:true},p1:3,p2:7,lostDays:14,reviewDay:75,reviewEvery:90,unpaidDays:15,termMonths:3,invoiceLead:2,finalDays:21};

const S={deals:[],clients:[],tasks:[],services:[],notes:[],invoices:[],subscriptions:[],settings:null};
const fresh={};
let db=null,canWrite=true,view='today',q='',tf='mine',open=null,form=null,booted=false;
let me='';try{me=localStorage.getItem('crm-me')||''}catch(e){}

const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2)).replace(/-/g,'').slice(0,16);
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parse=s=>{const [y,m,d]=String(s).split('-').map(Number);return new Date(y,(m||1)-1,d||1)};
const today=()=>ymd(new Date());
const addDays=(s,n)=>{const d=parse(s);d.setDate(d.getDate()+n);return ymd(d)};
const addMonths=(s,n)=>{const d=parse(s),day=d.getDate();d.setDate(1);d.setMonth(d.getMonth()+n);d.setDate(Math.min(day,new Date(d.getFullYear(),d.getMonth()+1,0).getDate()));return ymd(d)};
const diff=(a,b)=>Math.round((parse(b)-parse(a))/864e5);
const money=n=>'$'+Math.round(+n||0).toLocaleString('en-US');
const cents=n=>'$'+(+n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const fdate=s=>{if(!s)return '';const d=parse(s),t=today(),k=diff(t,s);if(k===0)return 'Today';if(k===1)return 'Tomorrow';if(k===-1)return 'Yesterday';return d.toLocaleDateString('en-US',{month:'short',day:'numeric',...(d.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})})};
const ftime=ms=>new Date(ms).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const daysIn=d=>Math.max(0,Math.floor((Date.now()-(d.stageAt||d.created||Date.now()))/864e5));
const cfg=()=>{const s=S.settings||{};return {...DEF,...s,stale:{...DEF.stale,...(s.stale||{})},on:{...DEF.on,...(s.on||{})}}};
const av=n=>`<span class="av ${n==='Nathan'?'N':n==='Tanner'?'T':'U'}" title="${esc(n||'No owner')}">${esc((n||'?')[0])}</span>`;
const byId=(c,id)=>S[c].find(r=>r.id===id);
// Days since anyone last did something with a deal: moved it, added a note, or finished one of its tasks.
const touched=d=>Math.max(d.stageAt||d.created||0,...S.notes.filter(n=>n.rid===d.id&&!n.sys).map(n=>n.at||0),...S.tasks.filter(t=>t.done&&t.link?.id===d.id).map(t=>t.doneAt||0));
const quiet=d=>Math.max(0,Math.floor((Date.now()-(touched(d)||Date.now()))/864e5));
// Web addresses in plain text become links. The text is escaped first.
const linkify=v=>esc(v).replace(/https:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)\S)+/g,u=>{const end=u.match(/[.,!?:)]+$/)?.[0]||'',a=end?u.slice(0,-end.length):u;return `<a href="${a}" target="_blank" rel="noopener">${a.replace('https://','')}</a>${end}`});
const telLink=v=>v?(/\d{3}/.test(v)?`<a href="tel:${esc(String(v).replace(/[^\d+]/g,''))}">${esc(v)}</a>`:esc(v)):'—';
const mailLink=v=>v?(/^[^\s@]+@[^\s@]+$/.test(v)?`<a href="mailto:${encodeURIComponent(v).replace('%40','@')}">${esc(v)}</a>`:esc(v)):'—';
const svcName=id=>byId('services',id)?.name||'';
const match=(...f)=>!q||f.join(' ').toLowerCase().includes(q);
const live=t=>!t.dismissed;
// Yearly plans count as one twelfth a month. The next date moves forward by itself once it passes.
const perMonth=s=>(+s.cost||0)/(s.cycle==='Yearly'?12:1);
const subSum=st=>S.subscriptions.filter(s=>!st||s.status===st).reduce((a,s)=>a+perMonth(s),0);
const renews=s=>{if(!s.renews)return '';const step=s.cycle==='Yearly'?12:1,t=today();let d=s.renews;for(let i=1;d<t&&i<600;i++)d=addMonths(s.renews,i*step);return d};
const mrr=()=>S.clients.filter(c=>ACT.includes(c.status)).reduce((a,c)=>a+(+c.mrr||0),0);

/* ---------- writes ---------- */
function say(t,undo){$('tmsg').textContent=t;const u=$('tundo');u.hidden=!undo;u.onclick=()=>{undo();hideToast()};$('toast').classList.add('on');clearTimeout(say.t);say.t=setTimeout(hideToast,undo?7000:3500)}
function hideToast(){$('toast').classList.remove('on')}
function fail(e){say('Couldn’t save that. '+(e&&e.message?e.message:'Try again.'))}
async function put(c,id,data){if(!db)return say('Not connected. Reload the page.');try{await db.doc(c+'/'+id).set(data)}catch(e){fail(e);throw e}}
async function patch(c,id,data){if(!db)return;try{await db.doc(c+'/'+id).update(data)}catch(e){fail(e);throw e}}
async function del(c,id){if(!db)return;try{await db.doc(c+'/'+id).delete()}catch(e){fail(e);throw e}}
function log(t,rid,text,sys){return put('notes',uid(),{t,rid,text,by:me||'',at:Date.now(),sys:!!sys}).catch(()=>{})}
const L=(t,r)=>({t,id:r.id,name:t==='deal'?r.company:r.name});
async function ensureTask(id,data){
  if(S.tasks.some(t=>t.id===id))return false;
  try{const s=await db.doc('tasks/'+id).get();if(s.exists)return false}catch(e){return false}
  await put('tasks',id,{done:false,created:Date.now(),by:'Automation',...data}).catch(()=>{});
  return true;
}

/* ---------- automations ---------- */
let autoBusy=false,autoLast=0;
function scheduleAuto(){clearTimeout(scheduleAuto.t);scheduleAuto.t=setTimeout(runAuto,1500)}
async function runAuto(){
  if(!db||!canWrite||autoBusy)return;
  if(!['deals','clients','tasks','services','notes','invoices','subscriptions','settings'].every(k=>fresh[k]))return;
  if(Date.now()-autoLast<20000){scheduleAuto();return}
  autoBusy=true;autoLast=Date.now();let made=0;
  try{
    const c=cfg(),t=today(),now=new Date();
    for(const d of S.deals){
      if(!OPEN.includes(d.stage))continue;
      const n=quiet(d);
      if(c.on.autoLost&&d.stage==='Proposal sent'&&n>=+c.lostDays){
        if(!S.tasks.some(x=>live(x)&&!x.done&&x.link?.id===d.id&&x.auto==='Follow-up')&&await ensureTask(`auto-quiet-${d.id}-${touched(d)}`,{title:`No movement with ${d.company} for ${n} days: follow up once more or mark it lost`,owner:d.owner||'',due:t,link:L('deal',d),auto:'Follow-up'}))made++;
        continue;
      }
      const lim=+c.stale[d.stage]||0;
      if(!c.on.stale||!lim||n<lim)continue;
      if(S.tasks.some(x=>live(x)&&!x.done&&x.link?.id===d.id))continue;
      if(await ensureTask(`auto-stale-${d.id}-${touched(d)}`,{title:`Follow up with ${d.company} (${n} day${n===1?'':'s'} with no contact)`,owner:d.owner||'',due:t,link:L('deal',d),auto:'Follow-up'}))made++;
    }
    for(const cl of S.clients){
      const act=ACT.includes(cl.status),monthly=+cl.mrr>0;
      if(c.on.invoice&&act&&monthly){
        const day=Math.min(28,Math.max(1,+cl.billDay||1));
        for(const bill of [0,1].map(m=>addMonths(`${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(day)}`,m))){
          if((!cl.start||bill>=cl.start)&&diff(t,bill)<=+c.invoiceLead){
            const mon=parse(bill).toLocaleDateString('en-US',{month:'long'});
            if(await ensureTask(`auto-inv-${cl.id}-${bill.slice(0,7)}`,{title:`Send ${mon} invoice to ${cl.name} (${money(cl.mrr)})`,owner:cl.owner||'',due:bill,link:L('client',cl),auto:'Invoice',amount:+cl.mrr}))made++;
          }
        }
      }
      if(c.on.report&&monthly&&(cl.status==='Active'||cl.status==='Renewal due')){
        const due=now.getDate()>=25?addMonths(`${now.getFullYear()}-${pad(now.getMonth()+1)}-05`,1):now.getDate()<=5?`${now.getFullYear()}-${pad(now.getMonth()+1)}-05`:'';
        if(due&&(!cl.start||diff(cl.start,due)>=20)){
          const mon=parse(addMonths(due,-1)).toLocaleDateString('en-US',{month:'long'});
          if(await ensureTask(`auto-rep-${cl.id}-${due.slice(0,7)}`,{title:`Build ${mon} report for ${cl.name}`,owner:cl.owner||'',due,link:L('client',cl),auto:'Report'}))made++;
        }
      }
      if(c.on.renew&&monthly&&(cl.status==='Active'||cl.status==='Onboarding')){
        const nr=cl.nextReview||(cl.start?addDays(cl.start,+c.reviewDay):'');
        if(nr&&nr<=t){
          await patch('clients',cl.id,{status:'Renewal due',nextReview:addDays(nr,+c.reviewEvery||90)}).catch(()=>{});
          log('client',cl.id,'Status set to Renewal due by automation',true);
          await ensureTask(`auto-ren-${cl.id}-${nr}`,{title:`Renewal review call with ${cl.name}`,owner:cl.owner||'',due:t,link:L('client',cl),auto:'Renewal'});made++;
        }
      }
      if(c.on.autoActive&&cl.status==='Onboarding'){
        const ob=S.tasks.filter(x=>live(x)&&x.auto==='Onboarding'&&x.link?.id===cl.id);
        if(ob.length&&ob.every(x=>x.done)){await patch('clients',cl.id,{status:'Active'}).catch(()=>{});log('client',cl.id,'Onboarding finished. Status set to Active.',true);made++}
      }
    }
    if(c.on.unpaid)for(const iv of S.invoices){
      if(iv.paid||!iv.sent||diff(iv.sent,t)<+c.unpaidDays)continue;
      const cl=byId('clients',iv.cid);if(!cl)continue;
      if(await ensureTask(`auto-unpaid-${iv.id}`,{title:`${cl.name} hasn’t paid ${money(iv.amount)} from ${fdate(iv.sent)}: pause work and call`,owner:cl.owner||'',due:t,link:L('client',cl),auto:'Unpaid'}))made++;
    }
  }finally{autoBusy=false}
  if(made)say(`Automations made ${made} update${made>1?'s':''}`);
}
const unpaid=()=>S.invoices.filter(i=>!i.paid);
async function logInvoice(cl,amount,label,taskId){
  const id=taskId?`inv-${taskId}`:uid();
  if(S.invoices.some(i=>i.id===id))return;
  await put('invoices',id,{cid:cl.id,name:cl.name,amount:+amount||0,label:label||'',sent:today(),paid:false,created:Date.now(),by:me}).catch(()=>{});
}

/* ---------- actions ---------- */
function closeDealTasks(d){for(const x of S.tasks)if(live(x)&&!x.done&&x.link?.id===d.id&&['New lead','Proposal','Follow-up'].includes(x.auto))patch('tasks',x.id,{dismissed:true}).catch(()=>{})}
async function setStage(d,st){
  if(!d||st===d.stage)return;
  if(st==='Won'&&!d.clientId){openForm('won',d);render();return}
  await patch('deals',d.id,{stage:st,stageAt:Date.now()});
  log('deal',d.id,`Moved to ${st}`,true);
  if(st==='Won'||st==='Lost')closeDealTasks(d);
  const c=cfg();
  if(st==='Proposal sent'&&c.on.proposal){const k=Date.now();
    await ensureTask(`auto-prop-${d.id}-${k}-a`,{title:`Follow up on the proposal with ${d.company}`,owner:d.owner||me,due:addDays(today(),+c.p1||3),link:L('deal',d),auto:'Proposal'});
    await ensureTask(`auto-prop-${d.id}-${k}-b`,{title:`Second proposal follow-up with ${d.company}`,owner:d.owner||me,due:addDays(today(),+c.p2||7),link:L('deal',d),auto:'Proposal'});}
}
function parseSteps(txt){
  return String(txt||'').split('\n').map(l=>l.trim()).filter(Boolean).map(l=>{
    const m=l.match(/^day\s*(\d+)\s*[:\-–·|]\s*(.*?)\s*(?:\((lead|nathan|tanner)\))?\s*$/i);
    if(m)return {d:+m[1],t:m[2],o:m[3]?m[3][0].toUpperCase()+m[3].slice(1).toLowerCase():'Lead'};
    return {d:0,t:l,o:'Lead'};
  });
}
const stepsText=st=>(st||[]).map(s=>`Day ${s.d}: ${s.t}${s.o&&s.o!=='Lead'?` (${s.o})`:''}`).join('\n');
async function startOnboarding(cid,client){
  const c=cfg(),start=client.start||today();
  let n=0;
  if(c.on.onboard){
    const seen=new Set();
    for(const sid of client.services||[]){
      const s=byId('services',sid);if(!s)continue;
      for(const st of s.steps||[]){
        const k=st.t.toLowerCase();if(seen.has(k))continue;seen.add(k);
        await put('tasks',`onb-${cid}-${n}`,{title:st.t,owner:st.o==='Lead'||!st.o?client.owner:st.o,due:addDays(start,+st.d||0),link:{t:'client',id:cid,name:client.name},auto:'Onboarding',done:false,created:Date.now(),by:'Automation'}).catch(()=>{});
        n++;
      }
    }
  }
  if(c.on.invoice&&+client.setup>0){
    const half=Math.round(+client.setup*50)/100,rest=Math.round((+client.setup-half)*100)/100;
    const inv=(k,what,amount,due)=>put('tasks',`onb-${cid}-${k}`,{title:`Send ${what} invoice to ${client.name} (${money(amount)}, half of ${money(client.setup)})`,owner:client.owner||'',due,link:{t:'client',id:cid,name:client.name},auto:'Invoice',amount,done:false,created:Date.now(),by:'Automation'}).catch(()=>{});
    await inv('dep','deposit',half,start);await inv('fin','final',rest,addDays(start,+c.finalDays||21));n+=2;
  }
  return n;
}
async function winDeal(d,v){
  const c=cfg(),cid=uid(),start=v.start||today();
  const client={name:d.company,contact:d.contact||'',email:d.email||'',phone:d.phone||'',services:v.services||[],mrr:+v.mrr||0,setup:+v.setup||0,status:'Onboarding',owner:d.owner||me,start,billDay:+v.billDay||1,...Object.fromEntries(INTAKE.filter(([k])=>d[k]).map(([k])=>[k,d[k]])),renewal:addMonths(start,+v.term||+c.termMonths||3),nextReview:addDays(start,+c.reviewDay||75),site:d.site||'',dealId:d.id,created:Date.now()};
  await put('clients',cid,client);
  await patch('deals',d.id,{stage:'Won',stageAt:Date.now(),clientId:cid,value:client.mrr,setup:client.setup});
  const n=await startOnboarding(cid,client);
  closeDealTasks(d);
  log('deal',d.id,'Marked Won and turned into a client',true);
  log('client',cid,`Won from the pipeline${n?`. ${n} onboarding tasks created.`:'.'}`,true);
  say(`${d.company} is now a client${n?` with ${n} onboarding tasks`:''}`);
  location.hash='clients';openDrawer('client',cid);
}
// Every delete button goes through here. Resolves true only if they press the red button.
function askDelete(label,name){
  const d=$('ask');if(d.open)return Promise.resolve(false);
  $('asktitle').textContent=`Delete this ${label.toLowerCase()}?`;$('askname').textContent=name;
  d.returnValue='';d.showModal();$('askno').focus();
  return new Promise(done=>d.addEventListener('close',()=>done(d.returnValue==='yes'),{once:true}));
}
async function remove(c,r,label){
  if(!await askDelete(label,r.company||r.title||(c==='invoices'?[r.label,r.name].filter(Boolean).join(', '):r.name)||'No name'))return;
  r=byId(c,r.id);if(!r)return; // the other person may have changed or deleted it meanwhile
  const copy={...r};delete copy.id;
  if(c==='tasks'&&r.auto){await patch('tasks',r.id,{dismissed:true});say('Task removed',()=>patch('tasks',r.id,{dismissed:false}));return}
  await del(c,r.id);
  if(open&&open.id===r.id)closeDrawer();
  say(`${label} deleted`,()=>put(c,r.id,copy));
}

/* ---------- consultation checklist ---------- */
// To change a question, edit its words. Keep the q_ name, or old answers stop showing.
const INTAKE=[
  ['q_want','What do they want, in their own words?'],
  ['q_goal','What should be different in six months? How will they know it worked?'],
  ['q_business','What do they do, who are their best customers, and what area do they serve?'],
  ['q_now','What do they have now? Website, Google Business Profile, social pages'],
  ['q_tried','What have they tried before, and what did they not like about it?'],
  ['q_pages','What pages or features do they need?'],
  ['q_like','Two or three websites or brands they like, and why'],
  ['q_assets','Do they have a logo, colors and photos? Who will send them?'],
  ['q_words','Who writes the words, us or them?'],
  ['q_domain','Do they own a web address? Where was it bought, and who can log in? (Never write passwords here)'],
  ['q_decide','Who makes the decision, and who approves the work?'],
  ['q_budget','Budget, one-time and monthly'],
  ['q_when','When do they need it, and why then?'],
  ['q_promised','Exactly what did we offer? Price, what’s included, what’s not'],
  ['q_next','What happens next, who does it, and by what day?']
];
function intakeBlock(t,r){
  const done=INTAKE.filter(([k])=>r[k]);
  return `<div class="sec card"><div class="head" style="margin:0 0 6px"><h3>Consultation <span class="pill ${done.length===INTAKE.length?'gr':done.length?'or':''}">${done.length} of ${INTAKE.length}</span></h3><button class="btn sm" data-act="intake">${done.length?'Edit answers':'Start checklist'}</button></div>
  ${done.length?`<details ${open?.more?'open':''} id="qa"><summary class="link" style="cursor:pointer;min-height:32px">See the answers</summary>${done.map(([k,q])=>`<div class="nt"><small>${esc(q)}</small>${linkify(r[k])}</div>`).join('')}</details>`:'<p class="mut" style="font-size:14px">What to ask on the call, so nothing gets lost between you.</p>'}</div>`;
}

/* ---------- forms ---------- */
const FORMS={
  deal:{title:r=>r?'Edit deal':'New lead',f:[['company','Business name','text',1],['contact','Contact name'],['pair',[['email','Email','email'],['phone','Phone','tel']]],['service','Interested in','service'],['pair',[['value','Monthly value ($)','number'],['setup','One-time fee ($)','number']]],['pair',[['owner','Owner','person'],['source','Lead source','select',SOURCES]]],['next','Next step']]},
  client:{title:r=>r?'Edit client':'New client',f:[['name','Business name','text',1],['contact','Contact name'],['pair',[['email','Email','email'],['phone','Phone','tel']]],['site','Website','url'],['services','Services','services'],['pair',[['mrr','Monthly ($)','number'],['setup','One-time fee ($)','number']]],['pair',[['status','Status','select',CSTAT],['owner','Account lead','person']]],['pair',[['start','Start date','date'],['renewal','Contract ends','date']]],['billDay','Monthly invoice day (1–28)','number']]},
  task:{title:r=>r?'Edit task':'New task',f:[['title','Task','text',1],['pair',[['owner','Owner','person'],['due','Due','date']]],['link','Linked to','link'],['notes','Notes and links','textarea']]},
  intake:{title:r=>`Consultation with ${r.company||r.name}`,f:INTAKE.map(([k,q])=>[k,q,'textarea']),ok:'Done'},
  service:{title:r=>r?'Edit service':'New service',f:[['name','Service name','text',1],['pair',[['type','Billing','select',STYPES],['price','Price','text']]],['desc','What’s included','textarea'],['steps','Onboarding steps','textarea','One step per line, like “Day 3: Kickoff call (Tanner)”. Leave off the name to give it to the account lead.']]},
  subscription:{title:r=>r?'Edit subscription':'New subscription',f:[['name','Name','text',1],['pair',[['status','Status','select',SSTAT],['paidBy','Paid by','select',PAYERS]]],['pair',[['cost','Cost ($)','number'],['cycle','Billed','select',CYCLES]]],['login','Login it’s under','text','The email or username only. Never write a password here.'],['pair',[['site','Website','url'],['renews','Next payment date','date']]]]},
  invoice:{title:r=>`Log an invoice for ${r.name}`,f:[['label','What it’s for','text',1],['pair',[['amount','Amount ($)','number'],['sent','Date sent','date']]]],ok:'Log invoice'},
  won:{title:r=>`Mark ${r.company} as won`,f:[['services','Services sold','services'],['pair',[['mrr','Monthly ($)','number'],['setup','One-time fee ($)','number']]],['pair',[['start','Start date','date'],['billDay','Invoice day (1–28)','number']]],['term','Contract length in months','number']],ok:'Mark won'}
};
function field(def){
  const [k,label,type='text',x]=def,id='f_'+k,opts=Array.isArray(x)?x:[],help=typeof x==='string'?x:'';
  if(k==='pair')return `<div class="pair">${label.map(field).join('')}</div>`;
  let input;
  if(type==='person')input=`<select id="${id}"><option value="">No owner</option>${PEOPLE.map(p=>`<option>${p}</option>`).join('')}</select>`;
  else if(type==='select')input=`<select id="${id}">${opts.map(o=>`<option>${esc(o)}</option>`).join('')}</select>`;
  else if(type==='service')input=`<select id="${id}"><option value="">Not sure yet</option>${S.services.map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select>`;
  else if(type==='services')input=S.services.length?`<div class="cks" id="${id}">${S.services.map(s=>`<label><input type="checkbox" value="${esc(s.id)}">${esc(s.name)}</label>`).join('')}</div>`:`<div class="help">Add services on the Services tab to pick them here.</div>`;
  else if(type==='link')input=`<select id="${id}"><option value="">Nothing</option><optgroup label="Clients">${S.clients.map(c=>`<option value="client:${esc(c.id)}">${esc(c.name)}</option>`).join('')}</optgroup><optgroup label="Deals">${S.deals.filter(d=>OPEN.includes(d.stage)).map(d=>`<option value="deal:${esc(d.id)}">${esc(d.company)}</option>`).join('')}</optgroup></select>`;
  else if(type==='textarea')input=`<textarea id="${id}"></textarea>`;
  else input=`<input id="${id}" type="${type}" ${type==='number'?'inputmode="decimal" min="0" step="any"':''} ${x===1?'required':''}>`;
  return `<label class="fl">${esc(label)}${input}${help?`<span class="help">${esc(help)}</span>`:''}</label>`;
}
const flat=f=>f.flatMap(x=>x[0]==='pair'?x[1]:[x]);
function setVals(kind,v){
  for(const [k,,type] of flat(FORMS[kind].f)){
    const el=$('f_'+k);if(!el)continue;
    if(type==='services'){for(const c of el.querySelectorAll('input'))c.checked=(v[k]||[]).includes(c.value)}
    else if(type==='link')el.value=v.link?`${v.link.t}:${v.link.id}`:(v.linkKey||'');
    else el.value=v[k]??'';
  }
}
function getVals(kind){
  const o={};
  for(const [k,,type] of flat(FORMS[kind].f)){
    const el=$('f_'+k);if(!el)continue;
    if(type==='services')o[k]=[...el.querySelectorAll('input:checked')].map(c=>c.value);
    else if(type==='number')o[k]=el.value===''?'':+el.value;
    else if(type==='link')o.linkKey=el.value;
    else o[k]=el.value.trim();
  }
  return o;
}
function openForm(kind,rec,vals){
  const F=FORMS[kind];form={kind,id:rec?.id||null};
  $('frm').innerHTML=`<h2>${esc(F.title(rec))}</h2>${F.f.map(field).join('')}<div class="foot"><button type="button" class="btn" data-act="cancel">Cancel</button><button type="submit" class="btn pri">${esc(F.ok||'Save')}</button></div>`;
  let v=vals;
  if(!v){
    if(kind==='invoice'){const m=new Date().toLocaleDateString('en-US',{month:'long'});v={label:`${m} service`,amount:rec.mrr||'',sent:today()}}
    else if(kind==='won'){const c=cfg();v={services:rec.service?[rec.service]:[],mrr:rec.value||'',setup:rec.setup||'',start:today(),billDay:1,term:c.termMonths}}
    else if(kind==='service')v=rec?{...rec,steps:stepsText(rec.steps)}:{type:'Monthly',steps:'Day 0: Send welcome email and agreement\nDay 0: Send first invoice and collect payment\nDay 1: Kickoff call\nDay 2: Collect logins and brand files'};
    else if(kind==='subscription')v=rec||{status:'Active',cycle:'Monthly',paidBy:'Not set'};
    else v=rec||{owner:me,status:'Onboarding',start:today(),billDay:1,type:'Monthly',due:kind==='task'?today():'',link:open&&kind==='task'?{t:open.t,id:open.id}:null};
  }
  setVals(kind,v);
  $('frm').classList.toggle('many',kind==='intake');
  const d=$('dlg');if(!d.open)d.showModal();$('dlg').scrollTop=0;
  setTimeout(()=>$('frm').querySelector('input,select,textarea')?.focus(),30);
}
function closeForm(){form=null;const d=$('dlg');if(d.open)d.close()}
async function submitForm(){
  if(!form)return;
  const {kind,id}=form,v=getVals(kind),now=Date.now();
  if(kind==='intake'){const col=form.col;closeForm();await patch(col,id,v);say('Consultation saved');return}
  if(kind==='won'){const d=byId('deals',id);closeForm();if(d)await winDeal(d,v);return}
  if(kind==='invoice'){const cl=byId('clients',id);closeForm();if(!cl||!v.label)return;await put('invoices',uid(),{cid:cl.id,name:cl.name,amount:+v.amount||0,label:v.label,sent:v.sent||today(),paid:false,created:now,by:me});return}
  if(kind==='deal'){
    if(!v.company)return;
    if(id){await patch('deals',id,v);closeForm();return}
    const nid=uid(),d={...v,stage:'New lead',stageAt:now,created:now,by:me};
    closeForm();await put('deals',nid,d);log('deal',nid,'Lead added',true);
    if(cfg().on.newLead)ensureTask(`auto-new-${nid}`,{title:`Call ${d.company} back within 24 hours`,owner:d.owner||me,due:addDays(today(),1),link:{t:'deal',id:nid,name:d.company},auto:'New lead'});
    say(`${d.company} added as a new lead`);return;
  }
  if(kind==='client'){
    if(!v.name)return;
    const cid=id||uid();closeForm();
    if(id)await patch('clients',id,v);else{await put('clients',cid,{...v,created:now});log('client',cid,'Client added',true)}
    // A client added by hand gets the same checklist as a won deal, once services are picked.
    const n=v.status==='Onboarding'&&v.services.length&&!S.tasks.some(t=>t.id.startsWith(`onb-${cid}-`))?await startOnboarding(cid,v):0;
    if(n)log('client',cid,`${n} onboarding tasks created.`,true);
    say(n?`${v.name} saved with ${n} onboarding tasks`:id?'Saved':`${v.name} added`);return;
  }
  if(kind==='task'){
    if(!v.title)return;
    const [lt,lid]=(v.linkKey||'').split(':');const r=lt&&byId(lt==='deal'?'deals':'clients',lid);
    const data={title:v.title,owner:v.owner,due:v.due,notes:v.notes,link:r?L(lt,r):null};
    closeForm();
    if(id)await patch('tasks',id,data);else await put('tasks',uid(),{...data,done:false,created:now,by:me});
    return;
  }
  if(kind==='subscription'){
    if(!v.name)return;
    v.cost=+v.cost||0;const sid=id||uid(),was=id&&byId('subscriptions',id)?.status;closeForm();
    if(id){await patch('subscriptions',id,v);if(was!==v.status)log('subscription',id,`Moved to ${v.status}`,true)}
    else await put('subscriptions',sid,{...v,created:now,by:me});
    say(id?'Saved':`${v.name} added`);return;
  }
  if(kind==='service'){
    if(!v.name)return;
    const data={...v,steps:parseSteps(v.steps),placeholder:false};
    closeForm();
    if(id)await patch('services',id,data);else await put('services',uid(),{...data,created:now});
  }
}

/* ---------- drawer ---------- */
function openDrawer(t,id){open={t,id};$('drawer').classList.add('on');$('drawer').setAttribute('aria-hidden','false');renderDrawer()}
function closeDrawer(){open=null;$('drawer').classList.remove('on');$('drawer').setAttribute('aria-hidden','true')}
function taskRow(t){
  const late=!t.done&&t.due&&t.due<today();
  return `<div class="row ${t.done?'done':''}"><input type="checkbox" class="chk" data-act="tick" data-id="${esc(t.id)}" ${t.done?'checked':''} aria-label="Done">
  <div class="t"><div>${linkify(t.title)}</div>${t.notes?`<p class="tn">${linkify(t.notes)}</p>`:''}<small>${t.due?`<span class="${late?'pill red':''}">${esc(fdate(t.due))}</span> `:''}${t.link&&!open?`<button class="link" data-act="openlink" data-t="${esc(t.link.t)}" data-id="${esc(t.link.id)}">${esc(t.link.name)}</button> `:''}${t.auto?`<span class="pill blue">${esc(t.auto)}</span>`:''}</small></div>
  ${av(t.owner)}<button class="x" data-act="edittask" data-id="${esc(t.id)}" aria-label="Edit task">✎</button><button class="x" data-act="deltask" data-id="${esc(t.id)}" aria-label="Delete task">×</button></div>`;
}
function notesBlock(t,id){
  const ns=S.notes.filter(n=>n.t===t&&n.rid===id).sort((a,b)=>b.at-a.at);
  return `<div class="sec card"><h3>Notes and activity</h3><div class="addn"><textarea id="nn" placeholder="Add a note, call summary or decision"></textarea><button class="btn pri sm" data-act="addnote">Add</button></div>
  ${ns.map(n=>`<div class="nt ${n.sys?'sys':''}">${linkify(n.text)}<small>${esc(n.by||'')}${n.by?' · ':''}${esc(ftime(n.at))}</small></div>`).join('')||'<p class="mut" style="font-size:14px">Nothing logged yet.</p>'}</div>`;
}
function linkedTasks(id){
  const ts=S.tasks.filter(x=>live(x)&&x.link?.id===id).sort((a,b)=>(a.done-b.done)||String(a.due||'9').localeCompare(String(b.due||'9')));
  return `<div class="sec card"><div class="head" style="margin:0 0 6px"><h3>Tasks</h3><button class="btn sm" data-act="newtask">Add task</button></div>${ts.map(taskRow).join('')||'<p class="mut" style="font-size:14px">No tasks yet.</p>'}</div>`;
}
function billing(c){
  const iv=S.invoices.filter(i=>i.cid===c.id).sort((a,b)=>String(b.sent).localeCompare(String(a.sent))),t=today(),lim=+cfg().unpaidDays;
  const owed=iv.filter(i=>!i.paid).reduce((a,i)=>a+(+i.amount||0),0);
  return `<div class="sec card"><div class="head" style="margin:0 0 6px"><h3>Invoices${owed?` <span class="pill red">${money(owed)} unpaid</span>`:''}</h3><button class="btn sm" data-act="loginv">Log invoice</button></div>
  ${iv.slice(0,12).map(i=>{const late=!i.paid&&diff(i.sent,t)>=lim;return `<div class="row"><input type="checkbox" class="chk" data-act="paid" data-id="${esc(i.id)}" ${i.paid?'checked':''} aria-label="Paid"><div class="t"><div>${esc(i.label||'Invoice')} · ${money(i.amount)}</div><small>Sent ${esc(fdate(i.sent))} · ${i.paid?'Paid':late?'<span class="pill red">Unpaid '+diff(i.sent,t)+' days</span>':'Waiting for payment'}</small></div><button class="x" data-act="delinv" data-id="${esc(i.id)}" aria-label="Delete invoice">×</button></div>`}).join('')||'<p class="mut" style="font-size:14px">No invoices logged. Ticking an invoice task logs one here; tick it again here when it’s paid.</p>'}</div>`;
}
function renderDrawer(){
  if(!open)return;
  const p=$('pane');
  open.more=!!$('qa')?.open;
  const keep=$('nn')?.value||'',foc=document.activeElement?.id==='nn';
  if(open.t==='deal'){
    const d=byId('deals',open.id);if(!d){p.innerHTML='<p class="mut">This deal was deleted.</p>';return}
    const stale=OPEN.includes(d.stage)&&quiet(d)>=(+cfg().stale[d.stage]||99);
    p.innerHTML=`<div class="dhead"><div><p class="mut" style="font-size:14px">Deal</p><h2>${esc(d.company)}</h2></div><button class="x" data-act="close" aria-label="Close">×</button></div>
    <div class="card"><div class="facts">
      <div><span>Stage</span><select id="dstage" data-act="stage" data-id="${esc(d.id)}" style="height:36px;border-radius:8px;border:1px solid var(--line);background:var(--card);padding:0 6px">${STAGES.map(s=>`<option ${s===d.stage?'selected':''}>${s}</option>`).join('')}</select></div>
      <div><span>In this stage</span>${daysIn(d)} day${daysIn(d)===1?'':'s'} ${stale?'<span class="pill or">Needs follow-up</span>':''}</div>
      <div><span>Monthly value</span>${d.value!==''&&d.value!=null?money(d.value):'—'}</div>
      <div><span>One-time fee</span>${d.setup?money(d.setup):'—'}</div>
      <div><span>Contact</span>${esc(d.contact||'—')}</div>
      <div><span>Owner</span>${esc(d.owner||'No owner')}</div>
      <div><span>Email</span>${mailLink(d.email)}</div>
      <div><span>Phone</span>${telLink(d.phone)}</div>
      <div><span>Interested in</span>${esc(svcName(d.service)||'—')}</div>
      <div><span>Source</span>${esc(d.source||'—')}</div>
      <div style="grid-column:1/-1"><span>Next step</span>${esc(d.next||'—')}</div>
    </div>
    <div class="acts">${d.stage!=='Won'?`<button class="btn pri sm" data-act="won" data-id="${esc(d.id)}">Mark won</button>`:d.clientId?`<button class="btn sm" data-act="openlink" data-t="client" data-id="${esc(d.clientId)}">Open client</button>`:''}${d.stage!=='Lost'?`<button class="btn sm" data-act="lost" data-id="${esc(d.id)}">Mark lost</button>`:''}<button class="btn sm" data-act="edit" data-k="deal" data-id="${esc(d.id)}">Edit</button><button class="btn sm dan" data-act="del" data-k="deals" data-id="${esc(d.id)}">Delete</button></div></div>
    ${intakeBlock('deal',d)}${linkedTasks(d.id)}${notesBlock('deal',d.id)}`;
  }else if(open.t==='subscription'){
    const s=byId('subscriptions',open.id);if(!s){p.innerHTML='<p class="mut">This subscription was deleted.</p>';return}
    const nx=renews(s);
    p.innerHTML=`<div class="dhead"><div><p class="mut" style="font-size:14px">Subscription</p><h2>${esc(s.name)}</h2></div><button class="x" data-act="close" aria-label="Close">×</button></div>
    <div class="card"><div class="facts">
      <div><span>Status</span><span class="pill ${s.status==='Active'?'gr':'or'}" style="display:inline-flex">${esc(s.status)}</span></div>
      <div><span>Cost</span>${cents(s.cost)} ${s.cycle==='Yearly'?`a year (${cents(perMonth(s))} a month)`:'a month'}</div>
      <div><span>Login</span>${esc(s.login||'—')}</div>
      <div><span>Paid by</span>${esc(s.paidBy||'Not set')}</div>
      <div><span>Next payment</span>${esc(nx?fdate(nx):'—')}</div>
      <div><span>Website</span>${/^https:\/\//.test(s.site||'')?`<a href="${esc(s.site)}" target="_blank" rel="noopener">${esc(s.site.replace(/^https:\/\//,''))}</a>`:esc(s.site||'—')}</div>
    </div>
    <div class="acts">${s.status==='Proposed'?`<button class="btn pri sm" data-act="substat" data-v="Active" data-id="${esc(s.id)}">Make active</button>`:`<button class="btn sm" data-act="substat" data-v="Proposed" data-id="${esc(s.id)}">Move to proposed</button>`}<button class="btn sm" data-act="edit" data-k="subscription" data-id="${esc(s.id)}">Edit</button><button class="btn sm dan" data-act="del" data-k="subscriptions" data-id="${esc(s.id)}">Delete</button></div></div>
    ${notesBlock('subscription',s.id)}`;
  }else{
    const c=byId('clients',open.id);if(!c){p.innerHTML='<p class="mut">This client was deleted.</p>';return}
    const ob=S.tasks.filter(x=>live(x)&&x.auto==='Onboarding'&&x.link?.id===c.id),obd=ob.filter(x=>x.done).length;
    p.innerHTML=`<div class="dhead"><div><p class="mut" style="font-size:14px">Client</p><h2>${esc(c.name)}</h2></div><button class="x" data-act="close" aria-label="Close">×</button></div>
    <div class="card"><div class="facts">
      <div><span>Status</span><select data-act="cstatus" data-id="${esc(c.id)}" style="height:36px;border-radius:8px;border:1px solid var(--line);background:var(--card);padding:0 6px">${CSTAT.map(s=>`<option ${s===c.status?'selected':''}>${s}</option>`).join('')}</select></div>
      <div><span>Account lead</span>${esc(c.owner||'No owner')}</div>
      <div><span>Monthly</span>${money(c.mrr)}</div>
      <div><span>One-time fee</span>${c.setup?money(c.setup):'—'}</div>
      <div style="grid-column:1/-1"><span>Services</span>${esc((c.services||[]).map(svcName).filter(Boolean).join(', ')||'—')}</div>
      <div><span>Contact</span>${esc(c.contact||'—')}</div>
      <div><span>Phone</span>${telLink(c.phone)}</div>
      <div><span>Email</span>${mailLink(c.email)}</div>
      <div><span>Website</span>${/^https:\/\//.test(c.site||'')?`<a href="${esc(c.site)}" target="_blank" rel="noopener">${esc(c.site.replace(/^https:\/\//,''))}</a>`:esc(c.site||'—')}</div>
      <div><span>Started</span>${esc(c.start?fdate(c.start):'—')}</div>
      <div><span>Contract ends</span>${esc(c.renewal?fdate(c.renewal):'—')}</div>
      <div><span>Invoice day</span>${c.billDay?`The ${esc(c.billDay)}${['th','st','nd','rd'][(c.billDay%10>3||[11,12,13].includes(+c.billDay))?0:c.billDay%10]} of each month`:'—'}</div>
    </div>
    ${ob.length?`<div style="margin-top:14px;font-size:14px">Onboarding ${obd} of ${ob.length} done<div class="prog"><i style="width:${Math.round(obd/ob.length*100)}%"></i></div></div>`:''}
    <div class="acts"><button class="btn sm" data-act="edit" data-k="client" data-id="${esc(c.id)}">Edit</button><button class="btn sm dan" data-act="del" data-k="clients" data-id="${esc(c.id)}">Delete</button></div></div>
    ${intakeBlock('client',c)}${billing(c)}${linkedTasks(c.id)}${notesBlock('client',c.id)}`;
  }
  if(keep&&$('nn'))$('nn').value=keep;
  if(foc)$('nn')?.focus();
}

/* ---------- views ---------- */
function whoBar(){
  return me?'':`<div class="card who" style="margin-bottom:16px"><b>Which partner are you?</b><span class="mut" style="font-size:14px">This picks your tasks and the default owner on this device.</span><span class="seg">${PEOPLE.map(p=>`<button data-act="me" data-v="${p}" aria-pressed="false">${p}</button>`).join('')}</span></div>`;
}
function vToday(){
  const t=today(),c=cfg();
  const open_=S.deals.filter(d=>OPEN.includes(d.stage));
  const pv=open_.reduce((a,d)=>a+(+d.value||0),0);
  const mine=S.tasks.filter(x=>live(x)&&!x.done&&(!me||x.owner===me||!x.owner)&&x.due&&diff(t,x.due)<=2).sort((a,b)=>a.due.localeCompare(b.due));
  const late=S.tasks.filter(x=>live(x)&&!x.done&&x.due&&x.due<t).length;
  const now=new Date(),monthStart=new Date(now.getFullYear(),now.getMonth(),1).getTime();
  const wonM=S.deals.filter(d=>d.stage==='Won'&&(d.stageAt||0)>=monthStart);
  const stale=open_.filter(d=>quiet(d)>=(+c.stale[d.stage]||99));
  const onb=S.clients.filter(x=>x.status==='Onboarding');
  const ren=S.clients.filter(x=>x.status==='Renewal due');
  const max=Math.max(1,...OPEN.map(s=>S.deals.filter(d=>d.stage===s).reduce((a,d)=>a+(+d.value||0),0)));
  const hr=now.getHours(),greet=hr<12?'Good morning':hr<17?'Good afternoon':'Good evening';
  const att=[
    ...stale.map(d=>`<div class="row"><span class="pill or">${quiet(d)}d</span><div class="t"><div>${esc(d.company)}</div><small>${esc(d.stage)} · waiting on a follow-up</small></div><button class="btn sm" data-act="openlink" data-t="deal" data-id="${esc(d.id)}">Open</button></div>`),
    ...onb.map(x=>{const ob=S.tasks.filter(k=>live(k)&&k.auto==='Onboarding'&&k.link?.id===x.id),dn=ob.filter(k=>k.done).length;return `<div class="row"><span class="pill blue">New</span><div class="t"><div>${esc(x.name)}</div><small>Onboarding ${dn} of ${ob.length} steps done</small></div><button class="btn sm" data-act="openlink" data-t="client" data-id="${esc(x.id)}">Open</button></div>`}),
    ...ren.map(x=>`<div class="row"><span class="pill gr">Renew</span><div class="t"><div>${esc(x.name)}</div><small>Renewal review due${x.renewal?` · contract ends ${esc(fdate(x.renewal))}`:''}</small></div><button class="btn sm" data-act="openlink" data-t="client" data-id="${esc(x.id)}">Open</button></div>`)
  ];
  return `${whoBar()}<div class="head"><div><p class="mut">${esc(new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'}))}</p><h1>${greet}${me?', '+esc(me):''}</h1></div></div>
  <div class="grid stats">
    <div class="card stat"><span>Monthly recurring revenue</span><b>${money(mrr())}</b><span>${S.clients.filter(x=>ACT.includes(x.status)).length} active clients</span></div>
    <div class="card stat"><span>Open pipeline</span><b>${money(pv)}</b><span>${open_.length} deal${open_.length===1?'':'s'} per month if all close</span></div>
    <div class="card stat"><span>Won this month</span><b>${money(wonM.reduce((a,d)=>a+(+d.value||0),0))}</b><span>${wonM.length} new client${wonM.length===1?'':'s'}</span></div>
    <div class="card stat"><span>Waiting to be paid</span><b style="color:${unpaid().some(i=>diff(i.sent,t)>=+c.unpaidDays)?'var(--red)':'inherit'}">${money(unpaid().reduce((a,i)=>a+(+i.amount||0),0))}</b><span>${unpaid().length} open invoice${unpaid().length===1?'':'s'}</span></div>
    <div class="card stat"><span>Overdue tasks</span><b style="color:${late?'var(--red)':'inherit'}">${late}</b><span>across both of you</span></div>
  </div>
  <div class="grid two">
    <div class="card"><div class="head" style="margin-bottom:6px"><h2>${me?'Your tasks':'Tasks'} due soon</h2><a class="btn ghost sm" href="#tasks">All tasks</a></div>
      <form class="quick" data-form="quick" style="margin:6px 0 4px"><input id="qt2" placeholder="Add a task for ${esc(me||'yourself')}, due today" aria-label="New task" style="flex:1;background:var(--fill);box-shadow:none"></form>
      ${mine.map(taskRow).join('')||'<div class="empty"><b>You’re clear</b>Nothing due in the next two days.</div>'}</div>
    <div class="card"><h2 style="margin-bottom:6px">Needs a look</h2>${att.join('')||'<div class="empty"><b>All caught up</b>Stale deals, onboarding clients and renewals show up here.</div>'}</div>
  </div>
  <div class="card" style="margin-top:16px"><div class="head" style="margin-bottom:14px"><h2>Pipeline by stage</h2><a class="btn ghost sm" href="#pipeline">Open board</a></div>
    <div class="lane">${OPEN.map(s=>{const ds=S.deals.filter(d=>d.stage===s),v=ds.reduce((a,d)=>a+(+d.value||0),0);return `<div class="lanebar"><span>${s} <span class="mut">${ds.length}</span></span><div class="track"><i style="width:${v/max*100}%"></i></div><b>${money(v)}</b></div>`}).join('')}</div></div>`;
}
function vPipeline(){
  const c=cfg(),cut=Date.now()-60*864e5;
  const cols=STAGES.map(s=>{
    let ds=S.deals.filter(d=>d.stage===s&&match(d.company,d.contact,d.next));
    if(s==='Won'||s==='Lost')ds=ds.filter(d=>(d.stageAt||0)>=cut);
    ds.sort((a,b)=>(b.stageAt||0)-(a.stageAt||0));
    const v=ds.reduce((a,d)=>a+(+d.value||0),0);
    return `<section class="col" aria-label="${s}"><h3>${s}<span>${ds.length}${v?' · '+money(v):''}</span></h3>
      ${s==='New lead'?'<button class="btn sm" data-act="new" style="background:var(--card)">+ Add lead</button>':''}
      ${ds.map(d=>{const n=daysIn(d),st=OPEN.includes(d.stage)&&quiet(d)>=(+c.stale[d.stage]||99);return `<div class="deal" data-act="openlink" data-t="deal" data-id="${esc(d.id)}" tabindex="0" role="button">
        <div class="top"><strong>${esc(d.company)}</strong>${av(d.owner)}</div>
        <div class="meta">${d.value?`<span>${money(d.value)}/mo</span>`:''}${d.contact?`<span>${esc(d.contact)}</span>`:''}${OPEN.includes(d.stage)?`<span class="pill ${st?'or':''}">${n}d in stage</span>`:''}</div>
        ${d.next&&OPEN.includes(d.stage)?`<div class="meta">Next: ${esc(d.next)}</div>`:''}
        <select data-act="stage" data-id="${esc(d.id)}" aria-label="Move ${esc(d.company)}">${STAGES.map(x=>`<option ${x===d.stage?'selected':''}>${x}</option>`).join('')}</select>
      </div>`}).join('')}
      ${!ds.length&&s!=='New lead'?'<p class="mut" style="font-size:14px;padding:4px">None</p>':''}</section>`;
  }).join('');
  return `${whoBar()}<div class="head"><div><h1>Pipeline</h1><p class="mut">Move a deal with its menu. Won and Lost show the last 60 days.</p></div></div>
  ${S.deals.length?'':'<div class="card empty" style="margin-bottom:16px"><b>No deals yet</b>Add your first lead. Every business you talk to starts in New lead, then moves right as the conversation moves.</div>'}
  <div class="board">${cols}</div>`;
}
function vClients(){
  const cs=S.clients.filter(c=>match(c.name,c.contact,(c.services||[]).map(svcName).join(' '))).sort((a,b)=>CSTAT.indexOf(a.status)-CSTAT.indexOf(b.status)||String(a.name).localeCompare(String(b.name)));
  const t=today();
  const next=c=>{if(!c.billDay||!(+c.mrr))return '—';const d=new Date();let b=`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(Math.min(28,+c.billDay))}`;if(b<t)b=addMonths(b,1);return fdate(b)};
  return `<div class="head"><div><h1>Clients</h1><p class="mut">${money(mrr())} a month from ${S.clients.filter(x=>ACT.includes(x.status)).length} active clients.</p></div><button class="btn pri" data-act="newclient">Add client</button></div>
  <div class="card">${cs.length?`<table class="stack"><thead><tr><th>Client</th><th>Services</th><th>Status</th><th>Lead</th><th class="num">Monthly</th><th class="num">Unpaid</th><th>Next invoice</th></tr></thead><tbody>
  ${cs.map(c=>`<tr data-act="openlink" data-t="client" data-id="${esc(c.id)}"><td><b>${esc(c.name)}</b>${c.contact?`<div class="mut" style="font-size:13px">${esc(c.contact)}</div>`:''}</td><td>${esc((c.services||[]).map(svcName).filter(Boolean).join(', ')||'—')}</td><td><span class="pill ${c.status==='Active'?'gr':c.status==='Onboarding'?'blue':c.status==='Renewal due'?'or':''}">${esc(c.status||'—')}</span></td><td>${esc(c.owner||'—')}</td><td class="num">${money(c.mrr)}</td><td class="num">${(()=>{const u=S.invoices.filter(i=>i.cid===c.id&&!i.paid).reduce((a,i)=>a+(+i.amount||0),0);return u?`<span class="pill red">${money(u)}</span>`:'—'})()}</td><td>${esc(next(c))}</td></tr>`).join('')}
  </tbody></table>`:`<div class="empty"><b>No clients yet</b>Mark a deal as won on the Pipeline and it becomes a client here, with its onboarding tasks ready.</div>`}</div>`;
}
function vTasks(){
  const t=today();
  let ts=S.tasks.filter(x=>live(x)&&match(x.title,x.link?.name));
  if(tf==='mine')ts=ts.filter(x=>!x.done&&(!me||x.owner===me||!x.owner));
  else if(tf==='all')ts=ts.filter(x=>!x.done);
  else ts=ts.filter(x=>x.done).sort((a,b)=>(b.doneAt||0)-(a.doneAt||0)).slice(0,50);
  const by=(a,b)=>String(a.due||'9999').localeCompare(String(b.due||'9999'));
  const groups=tf==='done'?[['Done',ts]]:[
    ['Overdue',ts.filter(x=>x.due&&x.due<t)],['Today',ts.filter(x=>x.due===t)],
    ['This week',ts.filter(x=>x.due&&x.due>t&&diff(t,x.due)<=7)],['Later',ts.filter(x=>x.due&&diff(t,x.due)>7)],['No date',ts.filter(x=>!x.due)]
  ].map(([h,a])=>[h,a.sort(by)]);
  return `${whoBar()}<div class="head"><h1>Tasks</h1><span class="seg">${[['mine',me?'Mine':'Open'],['all','Everyone'],['done','Done']].map(([k,l])=>`<button data-act="tf" data-v="${k}" aria-pressed="${tf===k}">${l}</button>`).join('')}</span></div>
  <form class="quick" data-form="quick2"><input id="qt" placeholder="New task" aria-label="New task"><select id="qo" aria-label="Owner">${PEOPLE.map(p=>`<option ${p===me?'selected':''}>${p}</option>`).join('')}</select><input id="qd" type="date" aria-label="Due date" value="${today()}"><button class="btn pri" type="submit" style="height:44px">Add</button></form>
  ${groups.filter(g=>g[1].length).map(([h,a])=>`<div class="group"><h3 style="${h==='Overdue'?'color:var(--red)':''}">${h} · ${a.length}</h3><div class="card" style="padding:6px 16px">${a.map(taskRow).join('')}</div></div>`).join('')||`<div class="card empty"><b>${tf==='done'?'Nothing finished yet':'No open tasks'}</b>Tasks you add, plus the ones automations create, land here.</div>`}`;
}
function vServices(){
  const ss=S.services.filter(s=>match(s.name,s.type,s.desc)).sort((a,b)=>(+a.order||99)-(+b.order||99)||String(a.name).localeCompare(String(b.name)));
  return `<div class="head"><div><h1>Services</h1><p class="mut">What you sell, its price, and the onboarding steps that become tasks when a deal is won.</p></div><button class="btn pri" data-act="newsvc">Add service</button></div>
  ${S.services.some(s=>s.fromPlaybook)?'<div class="note" style="margin:0 0 16px">Loaded from your agency playbook. Prices are proposals until you and Tanner agree them. For the Launch Bundle, tick Brand Starter Kit, Starter Website and Get Found Setup when you mark the deal won.</div>':''}
  <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr))">
  ${ss.map(s=>`<div class="card svc"><div><span class="pill ${s.type==='Monthly'?'blue':s.type==='Free'?'gr':''}">${esc(s.type||'')}</span><h2 style="margin-top:6px">${esc(s.name)}</h2></div>
    <div class="price" style="font-size:20px">${esc(s.price||'Price not set')}</div>
    ${s.desc?`<p style="font-size:15px">${esc(s.desc)}</p>`:''}
    ${(s.steps||[]).length?`<div><h3 style="font-size:14px;margin-bottom:4px">Onboarding</h3><ol>${s.steps.map(x=>`<li><span>Day ${esc(x.d)}</span><span>${esc(x.t)}${x.o&&x.o!=='Lead'?` · ${esc(x.o)}`:''}</span></li>`).join('')}</ol></div>`:''}
    <div class="acts" style="margin:0"><button class="btn sm" data-act="edit" data-k="service" data-id="${esc(s.id)}">Edit</button><button class="btn sm dan" data-act="del" data-k="services" data-id="${esc(s.id)}">Delete</button></div></div>`).join('')}
  </div>${ss.length?'':'<div class="card empty"><b>No services yet</b>Add the packages you sell so you can attach them to deals and clients.</div>'}`;
}
function vSubs(){
  const cur=subSum('Active'),pro=subSum('Proposed'),n=st=>S.subscriptions.filter(s=>s.status===st).length;
  const stat=(l,v,x)=>`<div class="card stat"><span>${l}</span><b>${cents(v)}</b><span>a month · ${cents(v*12)} a year${x?` · ${x}`:''}</span></div>`;
  const lastNote=id=>S.notes.filter(k=>k.t==='subscription'&&k.rid===id&&!k.sys).sort((a,b)=>b.at-a.at)[0]?.text||'';
  const list=(st,none)=>{
    const ss=S.subscriptions.filter(s=>s.status===st&&match(s.name,s.login,s.paidBy,lastNote(s.id))).sort((a,b)=>perMonth(b)-perMonth(a)||String(a.name).localeCompare(String(b.name)));
    return `<div class="card" style="margin-top:16px"><h2 style="margin-bottom:6px">${st}</h2>${ss.length?`<table class="stack subs"><thead><tr><th>Name</th><th>Login</th><th>Paid by</th><th>Next payment</th><th>Latest note</th><th class="num">Cost</th><th class="num">Per month</th></tr></thead><tbody>
    ${ss.map(s=>{const nx=renews(s),nt=lastNote(s.id);return `<tr data-act="openlink" data-t="subscription" data-id="${esc(s.id)}"><td><button class="link nm">${esc(s.name)}</button></td><td>${esc(s.login||'—')}</td><td>${esc(s.paidBy||'Not set')}</td><td>${esc(nx?fdate(nx):'—')}</td><td class="mut">${esc(nt.length>90?nt.slice(0,88)+'…':nt||'—')}</td><td class="num">${cents(s.cost)}/${s.cycle==='Yearly'?'yr':'mo'}</td><td class="num"><b>${cents(perMonth(s))}</b></td></tr>`}).join('')}
    </tbody></table>`:`<div class="empty">${q?'Nothing here matches your search.':none}</div>`}</div>`};
  return `<div class="head"><div><h1>Subscriptions</h1><p class="mut">What you pay for now, and what you’re thinking about. Tap one to add notes.</p></div><button class="btn pri" data-act="newsub">Add subscription</button></div>
  <div class="grid stats">${stat('Current cost',cur,`${n('Active')} active`)}${stat('Proposed cost',pro,`${n('Proposed')} proposed`)}${stat('Total if you add them all',cur+pro)}</div>
  ${list('Active','<b>No active subscriptions yet</b>Add the tools you already pay for.')}${list('Proposed','<b>Nothing proposed</b>Add a tool you’re considering to see what it would do to your total.')}`;
}
const RULES=[
  ['newLead','Call back new leads','Adding a lead gives its owner a “call back within 24 hours” task.'],
  ['proposal','Proposal follow-ups','Moving a deal to Proposal sent creates two follow-up tasks.','prop'],
  ['autoLost','Flag stalled proposals','A proposal with no contact for the days below gives its owner a task to follow up once more or mark it lost. Nothing is closed for you.','lostDays'],
  ['stale','Nudge deals that sit too long','If nobody has contacted a deal for the days below and it has no open task, its owner gets a follow-up task. A note or a finished task counts as contact.','stale'],
  ['onboard','Onboarding checklist on a win','Marking a deal won, or adding a client by hand, creates each service’s onboarding steps as tasks.'],
  ['autoActive','Active once onboarding is done','When every onboarding task is ticked, the client moves from Onboarding to Active.'],
  ['invoice','Monthly invoice reminder','Before each monthly client’s invoice day, the account lead gets a “Send invoice” task. A one-time fee gets two tasks: half at the start, and the final half later. Ticking one logs the invoice as sent.','invoiceLead'],
  ['report','Monthly report','On the 25th, each active monthly client gets a “build report” task due the 5th.'],
  ['renew','Renewal review','On the day below after a monthly client starts, they move to Renewal due and the lead gets a review-call task. It repeats each cycle.','renew'],
  ['unpaid','Unpaid invoice alert','An invoice still unpaid after the days below creates a “pause work and call” task.','unpaidDays']
];
function vAuto(){
  const c=cfg();
  const num=(k,pre,post,min=1)=>`<label>${pre}<input type="number" min="${min}" data-act="cfg" data-k="${k}" value="${esc(k.startsWith('stale.')?c.stale[k.slice(6)]:c[k])}" aria-label="${esc(pre+' '+post)}">${post}</label>`;
  const extra=k=>`<div class="inl">${
    k==='stale'?OPEN.map(s=>num('stale.'+s,s,'days')).join('')
    :k==='prop'?num('p1','First after','days')+num('p2','second after','days')
    :k==='lostDays'?num('lostDays','After','days')
    :k==='invoiceLead'?num('invoiceLead','Remind','days ahead',0)+num('finalDays','Final half due','days after start')
    :k==='renew'?num('reviewDay','Day','after start')+num('reviewEvery','then every','days')+num('termMonths','Default contract','months')
    :k==='unpaidDays'?num('unpaidDays','After','days'):''}</div>`;
  return `<div class="head"><div><h1>Automations</h1><p class="mut">These run whenever either of you opens the CRM. Nothing is sent to clients; they only create tasks and update records.</p></div></div>
  <div class="card">${RULES.map(([k,t,p,x])=>`<div class="rule"><div class="t"><h3>${t}</h3><p>${p}</p>${x?extra(x):''}</div><input type="checkbox" class="sw" data-act="rule" data-k="${k}" ${c.on[k]?'checked':''} aria-label="${t}"></div>`).join('')}</div>
  <p class="mut" style="font-size:14px;margin-top:12px">Overdue tasks are marked red everywhere. Deleting an automatic task hides it, so it won’t come back.</p>
  <div class="card" style="margin-top:16px" id="backup"><h2>Backup</h2><p class="mut" style="font-size:15px;margin:4px 0 12px">Download your records any time. The spreadsheets open in Excel or Google Sheets.</p>
  <div class="acts" style="margin:0"><button class="btn sm" data-act="export" data-v="deals">Deals spreadsheet</button><button class="btn sm" data-act="export" data-v="clients">Clients spreadsheet</button><button class="btn sm" data-act="export" data-v="json">Full backup</button><label class="btn sm" style="cursor:pointer">Load a backup<input type="file" accept=".json,application/json" data-act="import" hidden></label></div></div>`;
}
const VIEWS={today:vToday,pipeline:vPipeline,clients:vClients,tasks:vTasks,services:vServices,subscriptions:vSubs,automations:vAuto};

// Several changes arriving together are drawn once.
function renderSoon(){clearTimeout(renderSoon.t);renderSoon.t=setTimeout(render,0)}
function render(){
  clearTimeout(renderSoon.t);const side=document.querySelector('.board')?.scrollLeft;
  const a=document.activeElement,fid=a&&a.id&&a.closest('#app')?a.id:null,val=fid?a.value:null,sel=fid&&a.selectionStart!=null?[a.selectionStart,a.selectionEnd]:null;
  for(const x of document.querySelectorAll('#nav a'))x.setAttribute('aria-current',x.getAttribute('href')==='#'+view?'page':'false');
  if(!booted)return;
  $('app').innerHTML=VIEWS[view]();
  if(side){const b=document.querySelector('.board');if(b)b.scrollLeft=side}
  if(fid&&$(fid)){const e=$(fid);e.value=val;e.focus();if(sel)try{e.setSelectionRange(...sel)}catch(_){}}
  renderDrawer();
}
function route(){const h=location.hash.slice(1);view=VIEWS[h]?h:'today';render();window.scrollTo(0,0)}

/* ---------- events ---------- */
document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-act]');if(!el)return;
  const act=el.dataset.act,id=el.dataset.id;
  if(el.tagName==='SELECT'||el.tagName==='INPUT'&&act!=='tick'&&act!=='paid')return;
  if(act==='new'){openForm(view==='clients'?'client':view==='tasks'?'task':view==='services'?'service':view==='subscriptions'?'subscription':'deal');}
  else if(act==='newclient')openForm('client');
  else if(act==='newsvc')openForm('service');
  else if(act==='newsub')openForm('subscription');
  else if(act==='substat'){const v=el.dataset.v;patch('subscriptions',id,{status:v}).then(()=>log('subscription',id,`Moved to ${v}`,true)).catch(()=>{})}
  else if(act==='newtask')openForm('task',null,{owner:me,due:today(),link:open?{t:open.t,id:open.id}:null});
  else if(act==='cancel')closeForm();
  else if(act==='close')closeDrawer();
  else if(act==='openlink'){if(e.target.closest('select'))return;openDrawer(el.dataset.t,id)}
  else if(act==='me'){me=el.dataset.v;try{localStorage.setItem('crm-me',me)}catch(_){}render()}
  else if(act==='tf'){tf=el.dataset.v;render()}
  else if(act==='tick'){const t=byId('tasks',id);if(!t)return;await patch('tasks',id,{done:el.checked,doneAt:el.checked?Date.now():null}).catch(()=>{});
    if(el.checked&&t.auto==='Invoice'&&t.link?.t==='client'){const cl=byId('clients',t.link.id);if(cl){await logInvoice(cl,t.amount??cl.mrr,t.title.replace(/^Send /,'').replace(/ to .*$/,''),t.id);say(`Invoice logged as sent. Mark it paid on ${cl.name} when the money arrives.`)}}}
  else if(act==='paid'){const i=byId('invoices',id);if(i)patch('invoices',id,{paid:!i.paid,paidAt:!i.paid?Date.now():null}).catch(()=>{})}
  else if(act==='delinv'){const i=byId('invoices',id);if(i)remove('invoices',i,'Invoice')}
  else if(act==='intake'){const col=open&&(open.t==='deal'?'deals':'clients'),r=open&&byId(col,open.id);if(r){openForm('intake',r);form.col=col}}
  else if(act==='loginv'){const cl=open&&byId('clients',open.id);if(cl)openForm('invoice',cl)}
  else if(act==='edittask'){const t=byId('tasks',id);if(t)openForm('task',t)}
  else if(act==='deltask'){const t=byId('tasks',id);if(t)remove('tasks',t,'Task')}
  else if(act==='edit'){const k=el.dataset.k,r=byId(k+'s',id);if(r)openForm(k,r)}
  else if(act==='del'){const k=el.dataset.k,r=byId(k,id);if(r)remove(k,r,k==='deals'?'Deal':k==='clients'?'Client':k==='subscriptions'?'Subscription':'Service')}
  else if(act==='won'){const d=byId('deals',id);if(d)openForm('won',d)}
  else if(act==='lost'){const d=byId('deals',id);if(d)setStage(d,'Lost')}
  else if(act==='export'){
    const dl=await window.backend.use('downloads');
    if(!dl){say('Downloads aren’t available in this view.');return}
    const v=el.dataset.v,d=today();
    const csv=(rows,cols)=>[cols.map(c=>c[0]).join(','),...rows.map(r=>cols.map(c=>{let x=String(c[1](r)??'');if(/^[=+\-@]/.test(x))x="'"+x;return /[",\n]/.test(x)?'"'+x.replace(/"/g,'""')+'"':x}).join(','))].join('\n');
    let filename,data;
    if(v==='deals'){filename=`deals-${d}.csv`;data=csv(S.deals,[['Business',r=>r.company],['Contact',r=>r.contact],['Email',r=>r.email],['Phone',r=>r.phone],['Stage',r=>r.stage],['Monthly value',r=>r.value],['One-time fee',r=>r.setup],['Owner',r=>r.owner],['Interested in',r=>svcName(r.service)],['Source',r=>r.source],['Next step',r=>r.next],['Days in stage',r=>daysIn(r)]])}
    else if(v==='clients'){filename=`clients-${d}.csv`;data=csv(S.clients,[['Business',r=>r.name],['Contact',r=>r.contact],['Email',r=>r.email],['Phone',r=>r.phone],['Status',r=>r.status],['Services',r=>(r.services||[]).map(svcName).join('; ')],['Monthly',r=>r.mrr],['One-time fee',r=>r.setup],['Account lead',r=>r.owner],['Start',r=>r.start],['Contract ends',r=>r.renewal],['Invoice day',r=>r.billDay],['Unpaid',r=>S.invoices.filter(i=>i.cid===r.id&&!i.paid).reduce((a,i)=>a+(+i.amount||0),0)]])}
    else{filename=`agency-crm-backup-${d}.json`;data=JSON.stringify({exported:new Date().toISOString(),deals:S.deals,clients:S.clients,tasks:S.tasks,services:S.services,invoices:S.invoices,subscriptions:S.subscriptions,notes:S.notes,settings:S.settings},null,2)}
    try{await dl.save({filename,data});}catch(e){say('The download didn’t go through.')}
  }
  else if(act==='addnote'){const v=$('nn').value.trim();if(!v||!open)return;$('nn').value='';await log(open.t,open.id,v,false)}
});
document.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.classList?.contains('deal')&&e.target===document.activeElement){e.preventDefault();openDrawer('deal',e.target.dataset.id)}if(e.key==='Escape'&&open&&!$('dlg').open&&!$('ask').open)closeDrawer()});
document.addEventListener('change',e=>{
  // Save each consultation answer as you leave its box, so a dropped call or closed page loses nothing.
  if(form?.kind==='intake'&&e.target.id?.startsWith('f_q_'))patch(form.col,form.id,{[e.target.id.slice(2)]:e.target.value.trim()}).catch(()=>{});
  const el=e.target,act=el.dataset?.act;if(!act)return;
  if(act==='import'){const f=el.files[0];if(f)window.backend.importBackup(f).then(n=>say(`Loaded ${n} records`)).catch(e=>say('Couldn’t load that file. '+e.message));el.value='';return}
  if(act==='stage'){const d=byId('deals',el.dataset.id);if(d)setStage(d,el.value)}
  else if(act==='cstatus')patch('clients',el.dataset.id,{status:el.value}).then(()=>log('client',el.dataset.id,`Status set to ${el.value}`,true)).catch(()=>{});
  else if(act==='rule'||act==='cfg'){
    const c=cfg();
    if(act==='rule')c.on[el.dataset.k]=el.checked;
    else{const k=el.dataset.k,v=Math.max(0,+el.value||0);if(k.startsWith('stale.'))c.stale[k.slice(6)]=v;else c[k]=v}
    put('config','settings',c).then(()=>say('Automation settings saved')).catch(()=>{});
  }
});
document.addEventListener('submit',async e=>{
  const f=e.target;
  if(f.id==='frm'){e.preventDefault();await submitForm();return}
  if(f.dataset.form==='quick'||f.dataset.form==='quick2'){
    e.preventDefault();const two=f.dataset.form==='quick2',inp=$(two?'qt':'qt2'),v=inp.value.trim();if(!v)return;
    inp.value='';
    await put('tasks',uid(),{title:v,owner:two?$('qo').value:(me||''),due:two?$('qd').value:today(),link:null,done:false,created:Date.now(),by:me}).catch(()=>{});
  }
});
$('dlg').addEventListener('close',()=>{form=null});
$('q').addEventListener('input',e=>{q=e.target.value.trim().toLowerCase();render()});
addEventListener('hashchange',route);

/* ---------- data ---------- */
function showMsg(h){$('msg').innerHTML=h}
function check(){
  if(!booted&&['deals','clients','tasks','services','notes','invoices','subscriptions','settings'].every(k=>k in fresh)){booted=true;clearTimeout(check.t);showMsg('');render();restore()}
  if(booted)scheduleAuto();
}
async function boot(){
  check.t=setTimeout(()=>{if(!booted)showMsg('<div class="note">Still connecting to your saved data. If this keeps up, reload the page.</div>')},10000);
  const use=window.backend?.use;
  if(!use){clearTimeout(check.t);$('app').innerHTML='<div class="card empty"><b>Not connected</b>Reload the page to try again.</div>';return}
  db=await window.backend.use('db');
  if(!db){clearTimeout(check.t);$('app').innerHTML='<div class="card empty"><b>Sign in to use the CRM</b>Reload the page and sign in.</div>';return}
  window.backend.use('user').then(async u=>{if(!u)return;const c=await u.can?.('data.write');if(c===false){canWrite=false;showMsg('<div class="note">You can look but not edit.</div>')}}).catch(()=>{});
  for(const c of ['deals','clients','tasks','services','notes','invoices','subscriptions'])db.collection(c).onSnapshot(s=>{
    S[c]=s.docs.map(d=>({...d.data(),id:d.id}));
    if(!s.metadata?.fromCache)fresh[c]=true;else if(!(c in fresh))fresh[c]=false;
    check();if(booted)renderSoon();
  },err=>{showMsg('<div class="note">Couldn’t load some data. Reload to try again.</div>')});
  db.doc('config/settings').onSnapshot(s=>{
    S.settings=s.exists?s.data():null;
    if(!s.metadata?.fromCache)fresh.settings=true;else if(!('settings' in fresh))fresh.settings=false;
    check();if(booted)renderSoon();
  },()=>{fresh.settings=true;check()});
}

/* ---------- keep work across a page update ---------- */
let pending=null;
function restore(){if(!pending)return;const p=pending;pending=null;
  if(p.open&&byId(p.open.t+'s',p.open.id))openDrawer(p.open.t,p.open.id);
  if(p.form){const r=p.form.id?byId(p.form.kind==='won'?'deals':p.form.kind==='invoice'?'clients':p.form.kind+'s',p.form.id):null;if(!p.form.id||r)openForm(p.form.kind,r,p.form.vals)}
  if(p.note&&$('nn'))$('nn').value=p.note;
}
function start(d){
  if(d&&typeof d==='object'){if(d.tf)tf=d.tf;pending=d}
  route();boot();
}
start({});
}
