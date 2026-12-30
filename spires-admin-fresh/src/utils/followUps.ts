import type { Booking } from '../types/types';
import { bookingMoney } from './bookingMoney';
import { effectiveWorkflowStatus } from './bookingWorkflow';
import { isAccountJob } from './accountBilling';
import { hasTimedReturn, journeyLegs, londonDayKey } from './journeyLegs';

export type Contact = { email: string; blocked: boolean; reviewed: boolean; optedOut: boolean; at: number };
export type Invitation = { id: string; reference: string; email: string; at: number; status: string };
export type ReviewData = { contacts: Contact[]; history: Invitation[]; failed: string[] };
type RecordFields = Booking & {
  email?: string; hirerEmail?: string; customerStatus?: string; reviewOptOut?: boolean;
  doNotContact?: boolean; unsubscribed?: boolean; confirmationEmailStatus?: string;
  paymentReceiptEmailStatus?: string; flightDetailsException?: boolean; collectionArrangement?: string;
  returnCollectionArrangement?: string; collectionLocationKind?: string; returnCollectionLocationKind?: string;
  arrivalDate?: string; returnArrivalDate?: string; jobKind?: string;
};
const text = (v: unknown) => String(v || '').trim();
const valid = (email: string) => /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email) && email.length <= 254;
const closed = ['cancelled', 'no_show', 'quote_rejected', 'disputed'];
const hasReturn = hasTimedReturn;
const normal = (v: string) => text(v).toLowerCase().replace(/\s+/g, ' ');
export const customerEmail = (b: RecordFields) => (text(b.hirerEmail) || text(b.email)).toLowerCase();
export const money = (pence: number) => (pence / 100).toLocaleString('en-GB', { style:'currency', currency:'GBP' });
export const dateLabel = (iso: string | number) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB',{ timeZone:'Europe/London',day:'numeric',month:'short',year:'numeric' }) : 'Date missing';
};

export function reviewRows(bookings: Booking[], data: ReviewData, now: number) {
  const contacts = new Map(data.contacts.map(c => [c.email,c]));
  const history = new Set(data.history.map(item => item.id));
  const seen = new Set<string>();
  const when = (b: Booking) => text(b.returnPickupTime || b.returnDateTime || b.returnDate || b.pickupTime || b.dateTime);
  const blocked = new Set(bookings.filter((b:RecordFields) => b.doNotContact || b.reviewOptOut || b.unsubscribed).map(customerEmail));
  return bookings.filter((b:RecordFields) => b.id && !(Date.parse(when(b))>now) && effectiveWorkflowStatus(b)==='completed' &&
    ![b.status,b.adminStatus,b.customerStatus,b.returnStatus,b.outboundStatus].some(s=>closed.includes(s||'')) &&
    (!b.outboundStatus || b.outboundStatus==='completed') && (!hasReturn(b) || b.returnStatus==='completed'))
    .sort((a,b)=>(Date.parse(when(b))||0)-(Date.parse(when(a))||0))
    .flatMap(b=>{
      const email=customerEmail(b);
      if (!valid(email) || seen.has(email)) return [];
      seen.add(email);
      const contact=contacts.get(email);
      const reason = blocked.has(email) || contact?.optedOut ? 'Opted out' : contact?.blocked ? 'Excluded'
        : contact?.reviewed ? 'Review received' : history.has(b.id!) ? 'Request recorded'
        : contact?.at && now-contact.at<90*86400000 ? 'Requested within 90 days' : '';
      return [{ b, id:b.id!, email, contact, reason, date:when(b) }];
    });
}

export type Issue = { category: string; message: string; urgent: boolean };
export function bookingChecks(bookings: Booking[], failedIds: string[], now: Date) {
  const failed = new Set(failedIds), seen = new Map<string, number>();
  const today = londonDayKey(now);
  const groups = bookings.filter(b=>b.id && !closed.includes(effectiveWorkflowStatus(b))).map((b:RecordFields)=>{
    const status=effectiveWorkflowStatus(b), completed=status==='completed', issues:Issue[]=[];
    const add=(category:string,message:string,urgent=false)=>issues.push({category,message,urgent});
    const email=customerEmail(b), phone=text(b.hirerPhone).replace(/\D/g,'');
    const agreed=['confirmed','allocated','completed'].includes(status);
    const totals=bookingMoney(b);
    const pickup=text(b.pickupTime||b.dateTime||b.arrivalDate);
    const duplicateKey = (phone.length>=8 || valid(email)) && pickup && b.pickupLocation && b.destination ?
      JSON.stringify([valid(email)?email:phone,Date.parse(pickup)||pickup,normal(b.pickupLocation),normal(b.destination)]) : '';
    if (duplicateKey) seen.set(duplicateKey,(seen.get(duplicateKey)||0)+1);
    if (!valid(email) && phone.length<8) add('Contact','No usable phone or email',true);
    else if (email && !valid(email)) add('Contact','Check email address');
    else if (!email) add('Contact','No email on file');
    else if (!completed && phone.length<8) add('Contact','Missing phone number');
    if (failed.has(b.id!) || [b.quoteEmailStatus,b.paymentLinkEmailStatus,b.confirmationEmailStatus,b.paymentReceiptEmailStatus].includes('failed'))
      add('Email','Failed email recorded. Check history before resending.',true);
    if (completed && Date.parse(text(b.returnPickupTime||b.returnDateTime||pickup))>now.getTime()) add('Journey','Completed before the scheduled journey date',true);
    if (agreed && !totals.basePence) add('Fare','No positive agreed fare recorded',true);
    if (totals.totalPence>0 && b.paymentStatus!=='refunded') {
      if (totals.receivedPence>totals.totalPence) add('Payment','Recorded payments exceed the fare',true);
      else if (b.paymentStatus==='paid' && totals.outstandingPence>0) add('Payment','Marked paid but recorded payments fall short',true);
      else if (b.paymentStatus && b.paymentStatus!=='paid' && totals.outstandingPence===0) add('Payment','Balance cleared but status still shows unpaid');
      else if (completed && totals.outstandingPence>0 && !isAccountJob(b))
        add('Balance',money(totals.outstandingPence)+' outstanding on completed journey');
    }
    if (status==='awaiting_customer_confirmation') add('Quotation','Waiting for customer acceptance');
    if (status==='awaiting_deposit') add('Deposit','Deposit pending');
    if (status==='needs_review') add('Journey','Journey status needs review',true);
    if (hasReturn(b) && !['completed','cancelled','no_show'].includes(b.returnStatus||'')) {
      if (!b.returnPickupTime && !b.returnDateTime && !b.returnArrivalDate && !b.returnDate)
        add('Return',b.openReturn?'Open return awaiting details':'Return date missing');
      else if (completed && b.returnStatus) add('Return','Booking marked complete with an unfinished return',true);
      else if (!completed && (b.returnPickupTime || b.returnDateTime) && !b.returnPickupLocation)
        add('Return','Check return collection point');
    }
    if (!completed) {
      if (!text(b.pickupLocation)||!text(b.destination)) add('Journey','Pickup or destination missing',true);
      if (!pickup || !Number.isFinite(Date.parse(pickup))) add('Journey','Pickup date missing or invalid',true);
      if (b.airportCollection && b.outboundStatus!=='completed' && !b.flightDetailsException &&
        b.collectionArrangement!=='fixed_time' && b.collectionLocationKind!=='hotel' && !text(b.flightNumber)) add('Flight','Check outbound flight number');
      if (b.returnAirportCollection && !b.flightDetailsException && !['completed','cancelled'].includes(b.returnStatus||'') &&
        b.returnCollectionArrangement!=='fixed_time' && b.returnCollectionLocationKind!=='hotel' && !text(b.returnFlightNumber)) add('Flight','Check return flight number');
      if (agreed) for (const leg of journeyLegs(b)) {
        if (leg.pickupAt && ['confirmed','allocated'].includes(leg.status) && londonDayKey(leg.pickupAt)<today)
          add('Journey',leg.label+' date has passed without completion',true);
      }
    }
    return {b,issues,duplicateKey,pickup};
  });
  for (const row of groups) if ((seen.get(row.duplicateKey)||0)>1)
    row.issues.push({category:'Duplicate',message:'Possible duplicate contact, route and pickup time',urgent:true});
  return groups.filter(r=>r.issues.length).sort((a,b)=>Number(b.issues.some(i=>i.urgent))-Number(a.issues.some(i=>i.urgent)) ||
    (Date.parse(b.pickup)||0)-(Date.parse(a.pickup)||0));
}
