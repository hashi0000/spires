import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import { isQuoteAdmin } from './quotes/quoteWorkflow';

export const schoolRates = { driver: 5000, pa: 1927, spires: 1854 };
const shifts = ['am','pm'] as const;
type Shift = { state:'blank'|'cancelled'|'done'; driver:string; pa:string };
type Day = { am:Shift; pm:Shift; note:string };
type Days = Record<string,Day>;
const fail = (message:string):never => { throw new functions.https.HttpsError('failed-precondition',message); };
const validId = (s:unknown) => typeof s==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s);
export function validateDay(date:string,month:string,raw:any,today:string):Day {
  const d=new Date(date+'T00:00:00Z');
  if (!/^\d{4}-\d\d-\d\d$/.test(date)||!date.startsWith(month+'-')||!Number.isFinite(+d)||d.toISOString().slice(0,10)!==date||d.getUTCDay()<2||d.getUTCDay()>5) fail('Choose a Tuesday to Friday in this month.');
  function shift(s:any):Shift {
    if (s?.state==='blank'||s?.state==='cancelled') return {state:s.state,driver:'',pa:''};
    if(s?.state!=='done'||!validId(s.driver)||!validId(s.pa)||s.driver===s.pa) fail('Choose a different person for each role.');
    if(date>today) fail('Only record completed runs on or after their working date.');
    return {state:'done',driver:s.driver,pa:s.pa};
  }
  return {am:shift(raw?.am),pm:shift(raw?.pm),note:String(raw?.note||'').trim().slice(0,180)};
}

export function schoolLines(days:Days={},rates=schoolRates){
  return Object.entries(days).sort(([a],[b])=>a.localeCompare(b)).flatMap(([date,day])=>shifts.flatMap(shift=>{
    const run=day[shift];
    if(run.state!=='done') return [];
    return (['driver','pa'] as const).map(role=>({
      staffId:run[role],date,leg:shift,role,bookingNumber:'School '+shift.toUpperCase(),
      description:role==='driver'?'School run · Driver':'School run · PA',
      earningsPence:rates[role],collectedPence:0
    }));
  }));
}

export const schoolRegister=functions.https.onCall(async(data,context)=>{
  if(!context.auth||!isQuoteAdmin(context.auth.token.email)) throw new functions.https.HttpsError('permission-denied','Admin access required.');
  const month=String(data?.month||'');
  if(!/^20\d\d-(0[1-9]|1[012])$/.test(month)) fail('Choose a valid month.');
  const db=admin.firestore(),ref=db.collection('schoolRegisters').doc(month);
  const view=(row:any)=>({month,revision:row.revision||0,days:row.days||{},rates:row.rates||schoolRates,lines:schoolLines(row.days,row.rates)});
  if(data.action==='read') return view((await ref.get()).data()||{});
  if(data.action!=='save') fail('Unknown register action.');
  const date=String(data.date||'');
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/London'});
  const day=validateDay(date,month,data.day,today);
  const uid=context.auth.uid;
  return db.runTransaction(async tx=>{
    const old=(await tx.get(ref)).data()||{};
    if(data.revision!==(old.revision||0)) fail('The register changed on another device. Refresh and review the day before saving.');
    const before=old.days?.[date] as Day|undefined;
    const affected=new Set<string>();
    for(const key of shifts){
      const a=before?.[key],b=day[key];
      for(const role of ['driver','pa'] as const){
        if(a?.[role]!==b[role]){
          if(a?.[role]) affected.add(a[role]);
          if(b[role]) affected.add(b[role]);
        }
      }
    }
    const roster=new Set(schoolLines({[date]:day}).map(l=>l.staffId));
    for(const id of roster){
      if(id!=='school-zoufishan'&&!(await tx.get(db.collection('drivers').doc(id))).exists) fail('Staff profile missing. Refresh the roster.');
    }
    if(affected.size){
      const settled=await tx.get(db.collection('financeSettlements').where('month','==',month));
      if(settled.docs.some(s=>affected.has(s.get('staffId')||s.get('driverId'))&&['approved','partially_paid','paid','reconciled'].includes(s.get('status')))) fail('This person has a finalised settlement. Reopen it before changing earnings.');
    }
    const row={days:{...old.days,[date]:day},rates:old.rates||schoolRates,revision:data.revision+1};
    const updatedAt=admin.firestore.FieldValue.serverTimestamp();
    tx.set(ref,{...row,staffIds:Array.from(new Set(schoolLines(row.days).map(l=>l.staffId))),updatedAt,updatedBy:uid});
    tx.create(ref.collection('history').doc(),{date,before:before||null,day,uid,updatedAt,revision:row.revision});
    return view(row);
  });
});
