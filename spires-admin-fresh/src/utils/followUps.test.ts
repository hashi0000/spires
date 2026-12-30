import { bookingChecks, reviewRows, type ReviewData } from './followUps';
import type { Booking } from '../types/types';
const now=new Date('2026-12-30T12:00:00Z');
const data:ReviewData={contacts:[],history:[],failed:[]};
const sample={id:'a',bookingNumber:'TEST-A',hirerName:'Example',hirerEmail:'EXAMPLE@example.invalid',hirerPhone:'07700900111',pickupLocation:'Oxford',destination:'Heathrow',status:'completed',actualFare:235,amountReceivedPence:3500,paymentStatus:'partial',pickupTime:'2026-12-29T15:30:00Z'} as unknown as Booking;
test('keeps the latest eligible booking per normalized email and excludes open returns',()=>{
 const rows=reviewRows([sample,{...sample,id:'b',pickupTime:'2026-12-29T17:00:00Z'}],data,+now);
 expect(rows.map(r=>r.id)).toEqual(['b']);
 expect(rows[0].email).toBe('example@example.invalid');
 for(const delta of [{returnTrip:true},{openReturn:true},{returnDate:'2027-01-01'},{status:'no_show'},{outboundStatus:'cancelled'},{pickupTime:'2027-01-01'}])
   expect(reviewRows([{...sample,...delta} as Booking],data,+now)).toHaveLength(0);
 expect(reviewRows([{...sample,bookingType:'return',outboundStatus:'completed',returnStatus:'completed'}],data,+now)).toHaveLength(1);
});
test('respects review history, manual exclusion, opt-out and cooldown',()=>{
 const c={email:'example@example.invalid',blocked:false,reviewed:false,optedOut:false,at:0};
 for(const patch of [{blocked:true},{reviewed:true},{optedOut:true},{at:+now-86400000}])
   expect(reviewRows([sample],{...data,contacts:[{...c,...patch}]},+now)[0].reason).toBeTruthy();
 expect(reviewRows([sample],{...data,history:[{id:'a',reference:'TEST-A',email:c.email,status:'sent',at:1}]},+now)[0].reason).toBeTruthy();
});
test('checks recorded payments, account jobs and duplicates without editing bookings',()=>{
 const rows=bookingChecks([Object.freeze(sample),{...sample,id:'b',paymentMethod:'account'}],['a'],now);
 expect(rows.find(r=>r.b.id==='a')?.issues.map(i=>i.message).join(' ')).toMatch(/200\.00 outstanding/);
 expect(rows.find(r=>r.b.id==='b')?.issues.some(i=>i.category==='Balance')).toBe(false);
 expect(rows.every(r=>r.issues.some(i=>i.category==='Duplicate'))).toBe(true);
 expect(rows.some(r=>r.issues.some(i=>i.category==='Email'))).toBe(true);
 expect(bookingChecks([{...sample,status:'cancelled'}],[],now)).toEqual([]);
});
test('distinguishes monitored pickups from fixed times and flags unfinished trips',()=>{
 const b:Booking={...sample,status:'confirmed',airportCollection:true};
 expect(bookingChecks([b],[],now)[0].issues.map(i=>i.category)).toEqual(expect.arrayContaining(['Flight','Journey']));
 const fixed={...b,collectionArrangement:'fixed_time'};
 expect(bookingChecks([fixed],[],now)[0].issues.some(i=>i.category==='Flight')).toBe(false);
});
