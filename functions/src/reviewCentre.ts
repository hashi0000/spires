import * as admin from "firebase-admin";
import * as functions from "firebase-functions/v1";
import { createHash, randomBytes } from "node:crypto";
import { operationalJourneyStatus } from "./bookings/journeyStatus";
import { isQuoteAdmin } from "./quotes/quoteWorkflow";
import { escapeHtml, getTransporter, mailFrom, reminderConfigOk } from "./driverReminderEmail";

type Row = Record<string, any>;
const error = (message: string) => new functions.https.HttpsError("failed-precondition", message);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const emailOf = (row: Row) => String(row.hirerEmail || row.email || "").trim().toLowerCase();
const subject = "How was your journey with Spires Taxis?";
const google = "https://g.page/r/CWu0N7lUD-YKEAI/review";
const trustpilot = "https://uk.trustpilot.com/evaluate/spires-taxis.com";
const cooldown = 90 * 86400000;

export function reviewEligibility(b: Row, contact: Row, now: number): string {
  if (operationalJourneyStatus(b) !== "completed" ||
      [b.status,b.adminStatus,b.customerStatus,b.outboundStatus,b.returnStatus]
        .some(s => ["disputed","cancelled","no_show","quote_rejected"].includes(s))) return "Journey not completed";
  if (b.outboundStatus && b.outboundStatus !== "completed") return "Outbound not completed";
  if ((b.returnTrip || b.bookingType === "return" || b.openReturn || b.returnPickupTime || b.returnDateTime || b.returnDate || b.returnArrivalDate || (b.returnPickupLocation && b.returnDestination)) &&
      b.returnStatus !== "completed") return "Return not completed";
  const date = b.returnPickupTime || b.returnDateTime || b.returnArrivalDate || b.returnDate || b.pickupTime || b.dateTime;
  if (date && (typeof date.toMillis === "function" ? date.toMillis() : Date.parse(String(date))) > now) return "Journey date is still ahead";
  if (b.doNotContact || b.reviewOptOut || b.unsubscribed || contact.blocked) return "Review emails off";
  if (contact.reviewed) return "Review already received";
  if (contact.at && now - contact.at < cooldown) return "Already requested within 90 days";
  if (!/^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(emailOf(b)) || emailOf(b).length > 254) return "Check customer email";
  return "";
}

export function reviewMessage(b: Row, stop: string) {
  const first = String(b.hirerName || b.name || "").trim().split(/\s+/)[0];
  const greeting = first && !/^(customer|unknown|guest|n\/a)$/i.test(first) ? "Hi " + first.slice(0,50) + "," : "Hello,";
  const intro = "Thank you for choosing Spires Taxis. As a local family-run business, we value your feedback.";
  const ask = "If you have a moment, please share your honest experience on either Google or Trustpilot. You can also reply directly to this email.";
  const button = (url: string, label: string) => '<a style="display:block;margin:12px 0;padding:14px;background:#062744;color:#fff;border-radius:8px;text-align:center;font-weight:bold;text-decoration:none" href="' + url + '">' + label + '</a>';
  const html = '<div style="background:#eef3f7;padding:16px;font:16px/1.55 Arial,sans-serif;color:#102946"><div style="max-width:520px;margin:auto;background:white;border-radius:14px;overflow:hidden;border-top:5px solid #c5a572">' +
    '<div style="background:#062744;color:#f4d59a;text-align:center;font:24px Georgia,serif;padding:22px">SPIRES TAXIS</div><div style="padding:22px"><p>' +
    escapeHtml(greeting) + '</p><p>' + intro + '</p><p>' + ask + '</p>' +
    button(google,"Leave a Google review") + button(trustpilot,"Leave a Trustpilot review") +
    '<p>Kind regards,<br><strong>Spires Taxis</strong><br><a href="https://www.spires-taxis.com">www.spires-taxis.com</a></p>' +
    '<a style="color:#475e72;font-size:13px" href="' + escapeHtml(stop) + '">Stop review requests</a></div></div></div>';
  return { subject, html, text:[greeting,intro,ask,"Google: "+google,"Trustpilot: "+trustpilot,"Kind regards,\nSpires Taxis\nwww.spires-taxis.com","Stop review requests: "+stop].join("\n\n") };
}

function checkId(id: unknown): string {
  if (typeof id !== "string" || !id || id.length > 500 || id.includes("/") || /^\.{1,2}$/.test(id)) throw error("Invalid booking");
  return id;
}

export const reviewCentre = functions.https.onCall(async (data, context) => {
  if (!context.auth || !isQuoteAdmin(context.auth.token.email)) throw new functions.https.HttpsError("permission-denied","Admin access required");
  const db = admin.firestore();
  if (data?.action === "list") {
    const [contacts,history,failed] = await Promise.all([
      db.collection("reviewContacts").get(),
      db.collection("reviewInvitations").orderBy("at","desc").get(),
      db.collection("emailJobs").where("status","==","failed").get(),
    ]);
    return {
      contacts:contacts.docs.map(d=>{const c=d.data();return {email:c.email,blocked:!!c.blocked,reviewed:!!c.reviewed,at:c.at||0,optedOut:!!c.optedOut};}),
      history:history.docs.map(d=>{const h=d.data();return {id:d.id,email:h.email,at:h.at,status:h.status,reference:h.reference};}),
      failed:[...new Set(failed.docs.map(d=>d.get("bookingId")).filter(Boolean))],
    };
  }
  if (data?.action === "preference") {
    const id = checkId(data.id);
    const field = data.field;
    if ((field !== "blocked" && field !== "reviewed") || typeof data.value !== "boolean") throw error("Invalid preference");
    await db.runTransaction(async tx=>{
      const booking = (await tx.get(db.collection("bookings").doc(id))).data();
      if (!booking || !emailOf(booking) || emailOf(booking)!==data.email) throw error("Contact changed. Refresh the list.");
      const ref = db.collection("reviewContacts").doc(hash(data.email));
      const contact = await tx.get(ref);
      if (field==="blocked" && !data.value && contact.get("optedOut")) throw error("This customer opted out.");
      tx.set(ref,{email:data.email,[field]:data.value,updatedBy:context.auth!.uid},{merge:true});
    });
    return {ok:true};
  }
  if (data?.action !== "preview" || !Array.isArray(data.items) || !data.items.length || data.items.length > 20) throw error("Select 1 to 20 customers");
  const seen = new Set<string>();
  return { previews:await Promise.all(data.items.map(async (item: Row) => {
    const id=checkId(item?.id);
    const [booking,previous]=await db.getAll(db.collection("bookings").doc(id),db.collection("reviewInvitations").doc(id));
    const b=booking.data() || {}, email=emailOf(b);
    if (!email || email!==item.email || seen.has(email) || previous.exists) throw error("Selection changed or already requested. Refresh the list.");
    seen.add(email);
    const contact=await db.collection("reviewContacts").doc(hash(email)).get();
    const reason=reviewEligibility(b,contact.data()||{},Date.now());
    if (reason) throw error(reason);
    const message=reviewMessage(b,"#preview");
    return {id,email,subject,html:message.html,stamp:hash(JSON.stringify([id,email,message]))};
  }))};
});

// One confirmed recipient per call. Claim the booking and address together, including concurrent clicks.
export const sendReviewRequest = functions.runWith({secrets:["SPIRES_SMTP_CONFIG"]}).https.onCall(async (data,context)=>{
  if (!context.auth || !isQuoteAdmin(context.auth.token.email)) throw new functions.https.HttpsError("permission-denied","Admin access required");
  if (data?.confirmed!==true || !reminderConfigOk()) throw error("Confirm the preview and check the email setup.");
  const id=checkId(data.id), db=admin.firestore(), ref=db.collection("reviewInvitations").doc(id);
  const token=randomBytes(32).toString("hex");
  const mail=await db.runTransaction(async tx=>{
    const booking=await tx.get(db.collection("bookings").doc(id));
    const b=booking.data() || {}, email=emailOf(b);
    if (!email || email!==data.email || hash(JSON.stringify([id,email,reviewMessage(b,"#preview")]))!==data.stamp)
      throw error("Contact or preview changed. Preview again.");
    const contact=db.collection("reviewContacts").doc(hash(email));
    const prior=await tx.get(ref), preferences=await tx.get(contact), at=Date.now();
    const reason=reviewEligibility(b,preferences.data()||{},at);
    if (prior.exists || reason) throw error(reason || "Already requested for this journey");
    tx.create(ref,{email,reference:String(b.bookingNumber||id),at,status:"sending",requestedBy:context.auth!.uid,tokenHash:hash(token)});
    tx.set(contact,{email,at},{merge:true});
    return {to:email,...reviewMessage(b,"https://us-central1-"+process.env.GCLOUD_PROJECT+".cloudfunctions.net/stopReviewRequests?t="+token)};
  });
  try {
    await getTransporter().sendMail({from:mailFrom(),...mail});
  } catch {
    await ref.update({status:"unconfirmed"});
    throw error("Send not confirmed. Check mail history before retrying.");
  }
  await ref.update({status:"sent",sentAt:Date.now()});
  return {ok:true};
});

export const stopReviewRequests = functions.https.onRequest(async (req,res)=>{
  res.set("Cache-Control","no-store").set("Referrer-Policy","no-referrer").set("Content-Security-Policy","default-src 'none'; form-action 'self'; style-src 'unsafe-inline'");
  const t=String(req.query.t||"");
  if (!/^[a-f0-9]{64}$/.test(t)) {res.status(400).send("Invalid request link.");return;}
  if (req.method==="GET") {
    res.type("html").send('<meta name="viewport" content="width=device-width,initial-scale=1"><main style="max-width:460px;margin:12vh auto;font:17px Arial;padding:24px;color:#062744"><h1>Spires Taxis</h1><p>Stop future review requests? Your booking emails will continue.</p><form method="post"><button style="padding:14px;font-size:16px">Stop review requests</button></form></main>');
    return;
  }
  if(req.method!=="POST"){res.status(405).end();return;}
  const db=admin.firestore();
  const docs=await db.collection("reviewInvitations").where("tokenHash","==",hash(t)).limit(1).get();
  if(docs.empty){res.status(404).send("Link not found. Please contact Spires Taxis.");return;}
  const email=docs.docs[0].get("email");
  await db.collection("reviewContacts").doc(hash(email)).set({email,blocked:true,optedOut:true},{merge:true});
  res.type("text").send("Review requests stopped. You will still receive booking emails from Spires Taxis.");
});
