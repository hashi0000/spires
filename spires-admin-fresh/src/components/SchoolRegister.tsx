import React,{useEffect,useState} from 'react';
import {httpsCallable} from 'firebase/functions';
import {functions} from '../utils/firebase';
import {londonDayKey} from '../utils/journeyLegs';
import {blank,Day,emptyDay,monthlyStaff,Register,schoolDates,Shift,shifts} from '../utils/schoolRegister';
import './SchoolRegister.css';

const call=httpsCallable<unknown,Register>(functions,'schoolRegister');
const money=(p:number)=>(p/100).toLocaleString('en-GB',{style:'currency',currency:'GBP'});
const label=(date:string)=>new Date(date+'T12:00Z').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'});
const err=(e:unknown)=>e instanceof Error?e.message:'Could not reach Firebase. Please retry.';
type Staff={id?:string;name:string};
export default function SchoolRegister({drivers,bookings,stale}:{drivers:Staff[];bookings:any[];stale:boolean}){
 const today=londonDayKey(new Date());
 const [month,setMonth]=useState(today.slice(0,7));
 const [reload,setReload]=useState(0);
 const [data,setData]=useState<Register>();
 const [edit,setEdit]=useState('');
 const [draft,setDraft]=useState<Day>(emptyDay);
 const [saving,busy]=useState(false);
 const [message,note]=useState('');
 const [error,warn]=useState('');
 const [summary,toggle]=useState(false);
 const roster=drivers.filter(d=>d.id).map(d=>({id:d.id!,name:d.name}));
 if(!roster.some(d=>/\bzoufishan\b/i.test(d.name))||data?.lines.some(l=>l.staffId==='school-zoufishan'))roster.push({id:'school-zoufishan',name:'Zoufishan'});
 const name=(id:string)=>roster.find(d=>d.id===id)?.name||'Archived staff';
 useEffect(()=>{
  let active=true;setData(undefined);warn('');note('');
  call({action:'read',month}).then(r=>{if(active)setData(r.data)}).catch(e=>{if(active)warn(err(e))});
  return ()=>{active=false};
 },[month,reload]);
 function leave(){
  if(saving|| (edit&&!window.confirm('Discard changes to '+label(edit)+'?')))return false;
  setEdit('');warn('');return true;
 }
 function start(date:string){
  if(!leave())return;
  note('');setEdit(date);setDraft(data?.days[date]||emptyDay());
 }
 async function save(){
  if(!data||saving)return;
  busy(true);warn('');note('');
  try{
   const res=await call({action:'save',month,date:edit,day:draft,revision:data.revision});
   setData(res.data);setEdit('');note(label(edit)+' saved to Firebase.');
  }catch(e){warn(err(e))}finally{busy(false)}
 }
 const dates=schoolDates(month);
 const lines=data?.lines||[];
 const done=lines.length/2;
 const missing=dates.filter(d=>d<today).reduce((n,d)=>n+shifts.filter(k=>!data?.days[d]||data.days[d][k].state==='blank').length,0);
 const invalid=shifts.some(k=>draft[k].state==='done'&&(!draft[k].driver||!draft[k].pa||draft[k].driver===draft[k].pa));
 const people=data?monthlyStaff(data,stale?[]:bookings):[];
 const rates=data?.rates;
 return <div className="sr-log">
  <div className="sr-title"><div><h2>School runs</h2><p>Tuesday to Friday · Record who worked each run.</p></div>
  <div><input aria-label="School month" type="month" value={month} min="2000-01" max="2099-12" disabled={saving} onChange={e=>{if(/^20\d\d-\d\d$/.test(e.target.value)&&leave())setMonth(e.target.value)}}/>
  <button disabled={saving} onClick={()=>{if(leave())setReload(n=>n+1)}}>Refresh</button></div></div>
  <div className="sr-tabs">{['Register','Monthly earnings'].map((text,i)=><button key={text} aria-pressed={summary===!!i} onClick={()=>{if(leave())toggle(!!i)}}>{text}</button>)}</div>
  {!edit&&error&&<p role="alert">{error}</p>}
  {message&&<p role="status">{message}</p>}
  {!data&&!error&&<p>Loading register…</p>}
  {data&&rates&&<>
   <div className="sr-totals">{[['Completed runs',done],['Contract value',money(done*(rates.driver+rates.pa+rates.spires))],['Staff earnings',money(done*(rates.driver+rates.pa))],['Spires retains',money(done*rates.spires)]].map(([a,b])=><div key={a}><span>{a}</span><strong>{b}</strong></div>)}</div>
   <p>Per run · Driver {money(rates.driver)} · PA {money(rates.pa)} · Spires {money(rates.spires)}</p>
   {missing>0&&<p className="sr-notice">{missing} past runs unmarked. Mark holidays and cancellations as “No run”.</p>}
   {summary?<section>
    <h3>Gross earnings by person</h3>
    <p>Based on dates worked. Includes saved private-hire earnings before collections and settlements. Unagreed jobs are shown separately.</p>
    {stale&&<p role="alert">Booking data unavailable. Showing school earnings only.</p>}
    {!people.length&&<p>No earnings recorded for this month.</p>}
    {people.map(p=><article className="sr-staff" key={p.id}><h3>{name(p.id)}</h3>
     <div><span>Driver × {p.driver}</span><b>{money(p.driver*rates.driver)}</b></div>
     <div><span>PA × {p.pa}</span><b>{money(p.pa*rates.pa)}</b></div>
     <div><span>School total</span><b>{money(p.school)}</b></div>
     {!stale&&<><div><span>Agreed private hire</span><b>{money(p.other)}</b></div>
     <div><strong>Recorded earnings</strong><strong>{money(p.school+p.other)}</strong></div>
     {!!p.pending&&<p className="sr-notice">{p.pending} private-hire entries pending review</p>}</>}
     <details><summary>School runs worked</summary>{lines.filter(l=>l.staffId===p.id).map(l=><div key={l.date+l.leg}>{label(l.date)} · {l.leg.toUpperCase()} · {l.role==='pa'?'PA':'Driver'} · {money(l.earningsPence)}</div>)}</details>
    </article>)}
   </section>:<>
   <div className="sr-row sr-heading"><b>Date</b><b>Morning</b><b>Afternoon</b><span/></div>
   {dates.map(date=>{
    const day=data.days[date]||emptyDay();
    return <article key={date} className={'sr-date '+(date===today?'sr-today':'')}>
     <div className="sr-row"><strong>{label(date)}{date===today?' · Today':''}</strong>
     {shifts.map(k=><div key={k}><b className="sr-part">{k.toUpperCase()} </b>{day[k].state==='done'?<><span>{name(day[k].driver)}</span><small>PA · {name(day[k].pa)}</small></>:day[k].state==='cancelled'?'No run':'Unmarked'}</div>)}
     <button disabled={saving||edit===date} aria-label={'Edit '+label(date)} onClick={()=>start(date)}>Edit</button></div>
     {day.note&&edit!==date&&<p>{day.note}</p>}
     {edit===date&&<fieldset disabled={saving}><legend>{label(date)}</legend>
      {shifts.map(k=>{
       const s=draft[k],change=(next:Shift)=>setDraft({...draft,[k]:next});
       return <div className="sr-fields" key={k}><label>{k==='am'?'Morning':'Afternoon'}
        <select value={s.state} onChange={e=>change({...blank(),state:e.target.value as Shift['state']})}>
        <option value="blank">Unmarked</option><option value="done" disabled={date>today}>Completed</option><option value="cancelled">No run</option></select></label>
        {s.state==='done'&&(['driver','pa'] as const).map(role=><label key={role}>{role==='driver'?'Driver':'PA'}
        <select value={s[role]} onChange={e=>change({...s,[role]:e.target.value})}><option value="">Choose staff</option>
        {roster.map(d=><option key={d.id} value={d.id} disabled={d.id===s[role==='pa'?'driver':'pa']}>{d.name}</option>)}</select></label>)}</div>
      })}
      {draft.am.state==='done'&&date<=today&&<button onClick={()=>setDraft({...draft,pm:{...draft.am}})}>Copy morning to afternoon</button>}
      <label>Cover notes · no pupil details<input maxLength={180} value={draft.note} onChange={e=>setDraft({...draft,note:e.target.value})}/></label>
      {error&&<p role="alert">{error}</p>}
      <button className="sr-save" disabled={invalid||saving} onClick={save}>{saving?'Saving…':'Save day'}</button>
      <button onClick={()=>{setEdit('');warn('')}}>Cancel</button>
     </fieldset>}
    </article>
   })}</>}
  </>}
 </div>
}
