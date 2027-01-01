import {journeyLegs,londonDayKey} from './journeyLegs';
import {earningPence,StaffEarningInput} from './staffEarnings';
import {bookingMoney} from './bookingMoney';
import {isSyntheticBooking} from './advertisingResults';

export type Shift={state:'blank'|'done'|'cancelled';driver:string;pa:string};
export type Day={am:Shift;pm:Shift;note:string};
export type Line={date:string;leg:'am'|'pm';role:'pa'|'driver';staffId:string;earningsPence:number};
export type Register={month:string;revision:number;days:Record<string,Day>;rates:{driver:number;pa:number;spires:number};lines:Line[]};
export const blank=():Shift=>({state:'blank',driver:'',pa:''});
export const emptyDay=():Day=>({am:blank(),pm:blank(),note:''});
export const shifts=['am','pm'] as const;
export function schoolDates(month:string){
 const [year,m]=month.split('-').map(Number);
 return Array.from({length:new Date(Date.UTC(year,m,0)).getUTCDate()},(_,i)=>new Date(Date.UTC(year,m-1,i+1)))
  .filter(d=>d.getUTCDay()>=2&&d.getUTCDay()<=5).map(d=>d.toISOString().slice(0,10));
}
export function monthlyStaff(register:Register,bookings:any[]){
 const people=new Map<string,{id:string;driver:number;pa:number;school:number;other:number;pending:number}>();
 function person(id:string){
  if(!people.has(id))people.set(id,{id,driver:0,pa:0,school:0,other:0,pending:0});
  return people.get(id)!;
 }
 for(const line of register.lines){
  const s=person(line.staffId);s[line.role]++;s.school+=line.earningsPence;
 }
 for(const b of bookings){
  if(isSyntheticBooking(b))continue;
  const rows:StaffEarningInput[]=Array.isArray(b.staffEarnings)?b.staffEarnings:[];
  const completed=journeyLegs(b).filter(l=>l.status==='completed');
  const seen=new Set<StaffEarningInput>();
  for(const leg of completed){
   const inMonth=londonDayKey(leg.pickupAt).slice(0,7)===register.month;
   const matching=rows.filter(r=>r.leg===leg.leg||((!r.leg||r.leg==='booking')&&
     (!completed.some(l=>l.driverId===r.staffId)||leg.driverId===r.staffId||r.role==='pa')));
   if(inMonth&&leg.driverId&&!matching.some(r=>r.staffId===leg.driverId))person(leg.driverId).pending++;
   for(const row of matching){
    if(!row.staffId||seen.has(row))continue;
    seen.add(row);
    if(!inMonth)continue;
    const value=earningPence(bookingMoney(b).totalPence,row);
    if(value==null||!Number.isFinite(value))person(row.staffId).pending++;
    else person(row.staffId).other+=value;
   }
  }
 }
 return Array.from(people.values());
}
