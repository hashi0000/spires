import React, { useEffect, useMemo, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../utils/firebase';
import type { Booking } from '../types/types';
import { bookingChecks, customerEmail, dateLabel, reviewRows, type ReviewData } from '../utils/followUps';

type Preview = { id:string; email:string; subject:string; html:string; stamp:string };
type Customer = ReturnType<typeof reviewRows>[number];
type Tab = 'Ready' | 'Follow-ups' | 'History' | 'Excluded';
const centre = httpsCallable(functions,'reviewCentre');
const mailLog = httpsCallable(functions,'listBookingEmails');
const send = httpsCallable(functions,'sendReviewRequest');
const blank:ReviewData = {contacts:[],history:[],failed:[]};
const follow = ['Balance','Email','Quotation','Deposit','Return','Flight'];
const reference = (b: Booking) => b.bookingNumber || b.id;
const statusLabel = (s:string) => s==='sent' ? 'Sent to mail provider' : s==='sending' ? 'Sending or awaiting confirmation' : 'Send unconfirmed';
const matches = (query:string,...values:unknown[]) => values.join(' ').toLowerCase().includes(query.trim().toLowerCase());
type MailEvent = {id:string;kind:string;status:string;at:string};
function BookingHistory({id}:{id:string}) {
  const [events,setEvents]=useState<MailEvent[]>([]);
  const [state,setState]=useState('idle');
  const load=async()=>{
    setState('loading');
    try {
      const result=await mailLog({bookingId:id});
      setEvents((result.data as {emails:MailEvent[]}).emails);
      setState('ready');
    } catch {setState('error');}
  };
  return <details className="fu-history" onToggle={e=>{if(e.currentTarget.open && state==='idle')void load();}}>
    <summary>Booking email history</summary>
    {state==='loading'&&<p role="status">Loading…</p>}
    {state==='error'&&<button type="button" className="fu-link" onClick={load}>Retry email history</button>}
    {state==='ready'&&(events.length?<ul>{events.map(event=><li key={event.id}>
      {event.kind.replace(/_/g,' ')} · {event.status} · {dateLabel(event.at)}
    </li>)}</ul>:<p>No queued emails recorded for this booking.</p>)}
  </details>;
}
function Journey({b,open}:{b:Booking;open:(b:Booking)=>void}) {
  return <div className="fu-journey"><button type="button" className="fu-link" onClick={()=>open(b)}>{reference(b)}</button>
    <span>{[b.pickupLocation,b.destination].filter(Boolean).join(' → ')}</span>{b.id&&<BookingHistory id={b.id}/>}</div>;
}

export default function FollowUps({bookings,health=false,open,stale=false}:{
  bookings:Booking[]; health?:boolean; open:(b:Booking)=>void; stale?:boolean;
}) {
  const [data,setData]=useState<ReviewData>(blank);
  const [ready,setReady]=useState(false);
  const [version,setVersion]=useState(0);
  const [tab,setTab]=useState<Tab>('Ready');
  const [query,setQuery]=useState('');
  const [category,setCategory]=useState('All');
  const [urgent,setUrgent]=useState(false);
  const [limit,setLimit]=useState(30);
  const [picked,setPicked]=useState<Customer[]>([]);
  const [previews,setPreviews]=useState<Preview[]>([]);
  const [index,setIndex]=useState(0);
  const [checked,setChecked]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [problem,setProblem]=useState('');
  const [loadError,setLoadError]=useState(false);
  useEffect(()=>{
    let active=true;
    setLoadError(false);
    centre({action:'list'}).then(result=>{
      if(active){setData(result.data as ReviewData);setReady(true);}
    }).catch(()=>{if(active)setLoadError(true);});
    return ()=>{active=false;};
  },[version]);
  const reset=()=>{setPicked([]);setPreviews([]);setChecked(false);setIndex(0);};
  const refresh=()=>{reset();setReady(false);setLoadError(false);setVersion(v=>v+1);};
  const rows=useMemo(()=>reviewRows(bookings,data,Date.now()),[bookings,data]);
  const issues=useMemo(()=>bookingChecks(bookings,data.failed,new Date()),[bookings,data]);
  const tasks=health || tab==='Follow-ups';
  const candidates=useMemo(()=>health?issues:issues.map(r=>({...r,issues:r.issues.filter(i=>follow.includes(i.category))})).filter(r=>r.issues.length),[health,issues]);
  const categories=Array.from(new Set(candidates.flatMap(r=>r.issues.map(i=>i.category)))).sort();
  const filtered=candidates.filter(({b,issues:list})=>
    list.some(i=>(category==='All'||i.category===category)&&(!urgent||i.urgent)) &&
    matches(query,b.hirerName,customerEmail(b),b.hirerPhone,reference(b),b.pickupLocation,b.destination,...list.map(i=>i.message)));
  const eligible=rows.filter(r=>!r.reason);
  const excluded=rows.filter(r=>r.reason);
  const shown=(tab==='Ready'?eligible:excluded).filter(r=>matches(query,r.email,r.b.hirerName,reference(r.b),r.b.hirerPhone,r.reason));
  const history=data.history.filter(r=>matches(query,r.email,r.reference,statusLabel(r.status)));
  const count=tasks?filtered.length:tab==='History'?history.length:shown.length;
  const locked=busy||!ready||stale;
  const preview=previews[index];
  const selected=(row:Customer)=>picked.some(p=>p.id===row.id && p.email===row.email);
  const changePreference=async(row:Customer,field:'blocked'|'reviewed')=>{
    if(locked)return;
    const value=!row.contact?.[field];
    const action=field==='blocked'?(value?'Exclude from review emails':'Allow review emails'):(value?'Mark review received':'Remove review received mark');
    if(!window.confirm(action+' for '+row.email+'? This will clear your selection.'))return;
    setBusy(true);setProblem('');setNotice('');
    try {await centre({action:'preference',id:row.id,email:row.email,field,value});refresh();}
    catch {setProblem('Preference not saved. Refresh and check the contact.');}
    finally {setBusy(false);}
  };
  const prepare=async()=>{
    if(locked||!picked.length)return;
    setBusy(true);setProblem('');setNotice('');
    try {
      const result=await centre({action:'preview',items:picked.map(({id,email})=>({id,email}))});
      const list=(result.data as {previews:Preview[]}).previews;
      if(!list?.length||list.length!==picked.length) throw new Error();
      setIndex(0);setChecked(false);setPreviews(list);
    } catch {setProblem('Could not prepare every email. Refresh and check the selected addresses, journey status and request history. Nothing was sent.');}
    finally {setBusy(false);}
  };
  const deliver=async()=>{
    if(locked||!checked||!previews.length)return;
    if(!window.confirm('Send '+previews.length+' individual review '+(previews.length===1?'email':'emails')+' now?'))return;
    setBusy(true);setProblem('');let sent=0;
    const failed:string[]=[];
    for(const {id,email,stamp} of previews){
      setNotice('Processing '+(sent+failed.length+1)+' of '+previews.length+'…');
      try {await send({id,email,stamp,confirmed:true});sent++;}
      catch {failed.push(email);}
    }
    setNotice(sent+' of '+previews.length+' accepted by the mail provider.');
    if(failed.length)setProblem('Not confirmed: '+failed.join(', ')+'. Check History before trying again.');
    refresh();setBusy(false);
  };
  const counts={'Ready':eligible.length,'Follow-ups':candidates.length,'History':data.history.length,'Excluded':excluded.length};
  return <section className="fu">
    <div className="fu-head"><div><h2>{health?'Booking health check':'Customer follow-up centre'}</h2>
      <p>{health?'Check flagged details before editing. No booking is changed by this scan.':'Review requests are manual. Each customer gets a separate email with Google and Trustpilot links.'}</p></div>
      {!preview&&<button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>{if(!picked.length||window.confirm('Refresh and clear your selection?'))refresh();}}>Refresh</button>}
    </div>
    {loadError&&<p role="alert">Could not load email history and preferences. {health?'Email checks are incomplete.':'Sending is disabled.'} Refresh to retry.</p>}
    {!ready&&!loadError&&<p role="status">Loading email history…</p>}
    {stale&&<p role="alert">Booking data is unavailable or out of date. Sending is disabled.</p>}
    {notice&&<p role="status" className="fu-notice">{notice}</p>}
    {problem&&<p role="alert">{problem}</p>}
    {preview?<div className="card fu-preview">
      <h3>Review before sending</h3>
      <p>Check every recipient below. Select a name to preview their message.</p>
      <div className="fu-recipients">{previews.map((item,i)=><button type="button" key={item.id} aria-pressed={index===i} onClick={()=>setIndex(i)}>{item.email}</button>)}</div>
      <p><strong>Subject</strong> {preview.subject}</p>
      <iframe title="Review email preview" sandbox="" srcDoc={preview.html} />
      <label className="fu-check"><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/>I have checked the recipients and can contact them about their experience.</label>
      <div className="fu-actions"><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>{setPreviews([]);setChecked(false);}}>Back to selection</button>
        <button type="button" className="btn btn-primary" disabled={locked||!checked} onClick={deliver}>Send {previews.length} {previews.length===1?'request':'requests'}</button></div>
    </div>:<>
      {health?<div className="fu-stats"><div><strong>{bookings.length}</strong>Bookings loaded</div><div><strong>{issues.length}</strong>Flagged bookings</div><div><strong>{issues.filter(r=>r.issues.some(i=>i.urgent)).length}</strong>Priority checks</div></div>:
        <div className="fu-tabs" role="group" aria-label="Customer follow-up views">{(Object.keys(counts) as Tab[]).map(t=>
          <button type="button" key={t} disabled={busy} aria-pressed={tab===t} onClick={()=>{if(t===tab)return;if(picked.length&&!window.confirm('Clear your selection and change view?'))return;reset();setTab(t);setLimit(30);setQuery('');setCategory('All');}}>{t==='Ready'?'Review requests':t==='Excluded'?'On hold':t} <span>{ready?counts[t]:'…'}</span></button>)}</div>}
      <div className="fu-tools">
        <input className="form-input" type="search" aria-label="Search follow-ups" placeholder="Name, email or booking reference" value={query} onChange={e=>{setQuery(e.target.value);setLimit(30);}}/>
        {tasks&&<select className="form-select" aria-label="Check type" value={category} onChange={e=>{setCategory(e.target.value);setLimit(30);}}><option value="All">All checks</option>{categories.map(c=><option key={c}>{c}</option>)}</select>}
        {health&&<label className="fu-check"><input type="checkbox" checked={urgent} onChange={e=>setUrgent(e.target.checked)}/>Priority only</label>}
      </div>
      {!health&&tab==='Ready'&&<><p>Completed journeys only. Choose customers fairly, regardless of the rating you expect. One request per booking and at most one per email address in 90 days.</p>
        <div className="fu-bar"><strong>{picked.length} of 20 selected</strong><button type="button" className="btn btn-secondary" disabled={!picked.length||busy} onClick={reset}>Clear</button>
          <button type="button" disabled={locked||!picked.length} className="btn btn-primary" onClick={prepare}>Preview emails</button></div></>}
      {tab==='History'&&<p>Review requests only. Sent means the mail provider accepted the message, not that it reached the inbox.</p>}
      {tab==='Follow-ups'&&<p>Open a booking to check the details and decide how to follow up. No reminder is sent automatically from this page.</p>}
      {(ready||health)&&<div className="fu-list">
        {!count&&<p className="card">{query?'No matches. Try a different search.':health?'No bookings match these checks.':'Nothing in this view yet.'}</p>}
        {tasks?filtered.slice(0,limit).map(({b,issues:list,pickup})=><article className="fu-row" key={b.id}>
          <div><strong>{b.hirerName||'Customer'}</strong><p>{dateLabel(pickup)}</p><Journey b={b} open={open}/></div>
          <ul>{list.map(i=><li key={i.category+i.message}><span className={i.urgent?'fu-high':'fu-tag'}>{i.category}</span> {i.message}</li>)}</ul>
          <button type="button" className="btn btn-secondary" onClick={()=>open(b)}>Open booking</button>
        </article>):tab==='History'?history.slice(0,limit).map(h=><article className="fu-row" key={h.id}>
          <strong>{h.email}</strong><span>{h.reference} · {new Date(h.at).toLocaleString('en-GB',{timeZone:'Europe/London'})}</span>
          <span className={h.status==='sent'?'fu-tag':'fu-high'}>{statusLabel(h.status)}</span></article>):
          shown.slice(0,limit).map(row=><article className="fu-row" key={row.id}>
            <div><label className="fu-check">{!row.reason&&<input type="checkbox" aria-label={'Select '+row.email} checked={selected(row)} disabled={locked||(!selected(row)&&picked.length>=20)} onChange={e=>setPicked(e.target.checked?[...picked,row]:picked.filter(p=>p.id!==row.id))}/>}
              <strong>{row.b.hirerName||'Customer'}</strong></label><p>{row.email}</p>{row.reason&&<span className="fu-tag">{row.reason}</span>}</div>
            <div><Journey b={row.b} open={open}/><p>{dateLabel(row.date)}{row.contact?.at?' · Last request '+dateLabel(row.contact.at):''}</p></div>
            <div className="fu-actions">
              <button type="button" className="fu-link" disabled={locked} onClick={()=>changePreference(row,'reviewed')}>{row.contact?.reviewed?'Undo review mark':'Mark reviewed'}</button>
              {row.reason!=='Opted out'&&<button type="button" className="fu-link" disabled={locked} onClick={()=>changePreference(row,'blocked')}>{row.contact?.blocked?'Allow requests':'Exclude'}</button>}
            </div>
          </article>)}
        {limit<count&&<button type="button" className="btn btn-secondary" onClick={()=>setLimit(limit+30)}>Show more ({count-limit} remaining)</button>}
      </div>}
    </>}
  </section>;
}
