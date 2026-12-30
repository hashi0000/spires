import * as nodemailer from "nodemailer";
import * as fs from "fs";
import * as path from "path";
import * as admin from "firebase-admin";
type MailSettings = { email?: { user?: string; pass?: string }; smtp?: { host?: string; port?: string | number } };

function mailSettings(): MailSettings {
  const raw = process.env.SPIRES_SMTP_CONFIG;
  if (!raw || process.env.FUNCTIONS_EMULATOR === "true") return {};
  try {
    return JSON.parse(raw) as MailSettings;
  } catch {
    throw new Error("Invalid SPIRES_SMTP_CONFIG");
  }
}

export const ADMIN_EMAIL = "bookings@spires-taxis.com";

function localCaptureTransport(): nodemailer.Transporter {
  const inner = nodemailer.createTransport({ jsonTransport: true });
  const sendMail = inner.sendMail.bind(inner);
  const capture = (options: nodemailer.SendMailOptions) => {
    const dir = path.join(__dirname, "..", "..", "local-mail-capture");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "captured.jsonl"), `${JSON.stringify({
      to: options.to || "",
      subject: options.subject || "",
      at: new Date().toISOString(),
    })}\n`);
  };
  inner.sendMail = ((options: nodemailer.SendMailOptions, callback?: (err: Error | null, info: nodemailer.SentMessageInfo) => void) => {
    capture(options);
    if (callback) return sendMail(options, callback);
    return sendMail(options);
  }) as nodemailer.Transporter["sendMail"];
  return inner;
}

let transporter: nodemailer.Transporter | null = null;

export function getTransporter(): nodemailer.Transporter {
  if (!transporter) {
    if (process.env.FUNCTIONS_EMULATOR === "true") {
      transporter = localCaptureTransport();
    } else {
      const config = mailSettings();
      transporter = nodemailer.createTransport({
        host: config.smtp?.host || "smtp.ionos.co.uk",
        port: Number(config.smtp?.port || 587),
        secure: false,
        auth: {
          user: config.email?.user || "bookings@spires-taxis.com",
          pass: config.email?.pass,
        },
      });
    }
  }
  return transporter;
}

export function mailFrom(): string {
  const config = mailSettings();
  const fromUser = config.email?.user || "bookings@spires-taxis.com";
  return `"Spires Taxis" <${fromUser}>`;
}

export function formatPhoneUK(phone: string): string {
  let clean = phone.replace(/\D/g, "");
  if (clean.startsWith("0")) {
    clean = "44" + clean.slice(1);
  }
  return clean;
}

export function buildWhatsAppLink(phone: string, message: string): string {
  const cleanPhone = formatPhoneUK(phone);
  const encodedMessage = encodeURIComponent(message);
  return `https://wa.me/${cleanPhone}?text=${encodedMessage}`;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getPickupMs(data: admin.firestore.DocumentData): number | null {
  const raw = data.pickupTime ?? data.dateTime;
  if (raw == null) return null;
  if (
    typeof raw === "object" &&
    raw !== null &&
    "toDate" in raw &&
    typeof (raw as { toDate: () => Date }).toDate === "function"
  ) {
    const d = (raw as admin.firestore.Timestamp).toDate();
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  const d = new Date(raw as string | number | Date);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

export function formatPickupTimeLabel(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
}

export type TripDetails = {
  pickupTime: string;
  pickup: string;
  dropoff: string;
  passengerName: string;
  stops: string;
  returnSummary: string;
};

export function extractTripDetailsFromBooking(
  data: admin.firestore.DocumentData,
  pickupMsKnown?: number | null
): TripDetails | null {
  const pickupMs = pickupMsKnown !== undefined ? pickupMsKnown : getPickupMs(data);
  if (pickupMs == null) return null;
  const formatLeg = (stops: unknown) => Array.isArray(stops) && stops.length > 2
    ? stops.map((stop: { type?: string; address?: string; notes?: string }, index: number) => {
        const kind = stop?.type === "dropoff" ? "Drop off" : "Pickup";
        const note = stop?.notes ? ` (${stop.notes})` : "";
        return `${index + 1}. ${kind}: ${stop?.address || ""}${note}`;
      }).join("; ")
    : "";
  const outboundStops = formatLeg(data.stops);
  const returnStops = formatLeg(data.returnStops);
  const stops = [outboundStops, returnStops ? `Return: ${returnStops}` : ""].filter(Boolean).join(". ")
    + (outboundStops || returnStops ? ". Extra stops. Agree the fare." : "");
  const returnSummary = data.openReturn === true
    ? `Open return${data.returnDate ? ` on ${data.returnDate}` : ""}. ${data.returnPickupTime ? `Pickup time now set for ${data.returnPickupTime}.` : "Return time to be confirmed."} For a return pickup in Oxford, please give your driver at least 30 minutes' notice. For pickups outside Oxford, contact us to confirm the notice needed.${data.returnNoticeNote ? ` ${data.returnNoticeNote}` : ""}`
    : "";
  return {
    pickupTime: formatPickupTimeLabel(pickupMs),
    pickup: (data.pickupLocation || data.pickup || "").toString().trim() || "—",
    dropoff: (data.destination || "").toString().trim() || "—",
    passengerName: (data.hirerName || data.name || "—").toString().trim() || "—",
    stops,
    returnSummary,
  };
}

export type DriverInfo = { name: string; phone: string };

export type DriverResolve =
  | { status: "ok"; driver: DriverInfo }
  | { status: "not_found" }
  | { status: "no_phone"; name: string };

export async function resolveDriver(
  db: admin.firestore.Firestore,
  cache: Map<string, DriverResolve>,
  driverId: string
): Promise<DriverResolve> {
  if (cache.has(driverId)) return cache.get(driverId)!;
  const snap = await db.collection("drivers").doc(driverId).get();
  if (!snap.exists) {
    const r: DriverResolve = { status: "not_found" };
    cache.set(driverId, r);
    return r;
  }
  const d = snap.data() || {};
  const name = (d.name || "Driver").toString().trim() || "Driver";
  const phone = (d.phoneNumber || d.phone || "").toString().trim();
  if (!phone) {
    const r: DriverResolve = { status: "no_phone", name };
    cache.set(driverId, r);
    return r;
  }
  const r: DriverResolve = { status: "ok", driver: { name, phone } };
  cache.set(driverId, r);
  return r;
}

/** Colours aligned with admin PDF generator (pdfGenerator.ts). */
const BRAND = {
  navy: "#002147",
  gold: "#C5A572",
  slate: "#0f172a",
  cream: "#f7f4ec",
  creamPanel: "#f7f4e9",
  muted: "#666666",
  border: "#e5e7eb",
};

/** System stacks only — Gmail often strips webfont link tags; bgcolor helps Outlook. */
const FONT_SERIF = "Georgia,'Times New Roman',Times,serif";
const FONT_SANS =
  "'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";

/**
 * Full HTML: table layout, bgcolor + inline styles (works in Gmail / Outlook / Apple Mail).
 */
export function wrapSpiresEmailHtml(bannerTitle: string, mainInnerHtml: string, preheader?: string): string {
  const titleEsc = escapeHtml(bannerTitle);
  const pre = escapeHtml(preheader || `${bannerTitle} · Spires Taxis`);
  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${titleEsc} · Spires Taxis</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
</head>
<body style="margin:0;padding:0;background-color:#dce3ed;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <!-- Preheader (hidden in inbox preview area) -->
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#dce3ed;opacity:0;">
    ${pre}
  </div>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#dce3ed" style="background-color:#dce3ed;">
    <tr>
      <td align="center" style="padding:28px 14px;">
        <!--[if mso]>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600"><tr><td>
        <![endif]-->
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" bgcolor="#ffffff" style="max-width:600px;width:100%;background-color:#ffffff;border-collapse:separate;border-radius:12px;overflow:hidden;box-shadow:0 8px 32px rgba(0,33,71,0.12);border:1px solid ${BRAND.border};">
          <!-- Top bar -->
          <tr>
            <td bgcolor="${BRAND.navy}" style="background-color:${BRAND.navy};background-image:linear-gradient(165deg,#001a38 0%,#002147 45%,#0a3568 100%);padding:26px 24px 20px;text-align:center;">
              <div style="font-family:${FONT_SERIF};font-size:30px;font-weight:700;color:${BRAND.gold};letter-spacing:0.14em;line-height:1.15;text-shadow:0 1px 2px rgba(0,0,0,0.25);">SPIRES TAXIS</div>
              <div style="font-family:${FONT_SERIF};font-size:16px;font-style:italic;color:#e8eef5;margin-top:8px;line-height:1.3;">Your Oxford Journey Starts Here</div>
            </td>
          </tr>
          <!-- Gold rule -->
          <tr>
            <td bgcolor="${BRAND.gold}" height="5" style="height:5px;line-height:5px;font-size:0;background-color:${BRAND.gold};">&nbsp;</td>
          </tr>
          <!-- Banner -->
          <tr>
            <td bgcolor="${BRAND.cream}" style="background-color:${BRAND.cream};border-bottom:3px solid ${BRAND.slate};padding:16px 18px;text-align:center;">
              <span style="font-family:${FONT_SANS};font-weight:800;font-size:12px;letter-spacing:3px;color:${BRAND.slate};text-transform:uppercase;">${titleEsc}</span>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td bgcolor="#ffffff" style="padding:26px 24px 20px;font-family:${FONT_SANS};font-size:15px;line-height:1.6;color:#1f2937;">
              ${mainInnerHtml}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td bgcolor="${BRAND.navy}" style="background-color:${BRAND.navy};background-image:linear-gradient(165deg,#001a38 0%,#002147 100%);padding:20px 24px;text-align:center;">
              <div style="font-family:${FONT_SERIF};font-size:15px;font-weight:600;color:${BRAND.gold};margin-bottom:10px;letter-spacing:0.06em;">Spires Taxis</div>
              <div style="font-family:${FONT_SANS};font-size:12px;color:#cbd5e1;line-height:1.75;">
                Oxford licensed private hire<br />
                <a href="tel:+447776897772" style="color:${BRAND.gold};text-decoration:none;font-weight:600;">07776 897772</a>
                <span style="color:#64748b;">&nbsp;·&nbsp;</span>
                <a href="mailto:bookings@spires-taxis.com" style="color:${BRAND.gold};text-decoration:none;">bookings@spires-taxis.com</a><br />
                <a href="https://www.spires-taxis.com" style="color:${BRAND.gold};text-decoration:none;">www.spires-taxis.com</a>
              </div>
            </td>
          </tr>
        </table>
        <!--[if mso]>
        </td></tr></table>
        <![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function tripFieldRow(icon: string, label: string, value: string, isLast: boolean): string {
  const border = isLast ? "" : `border-bottom:1px solid #e8e4dc;`;
  return `
    <tr>
      <td style="padding:14px 12px 14px 16px;vertical-align:top;width:52px;${border}">
        <span style="font-size:20px;line-height:1;">${icon}</span>
      </td>
      <td style="padding:14px 8px 14px 0;vertical-align:top;${border}">
        <div style="font-family:${FONT_SANS};font-size:11px;font-weight:700;letter-spacing:0.12em;color:${BRAND.muted};text-transform:uppercase;margin:0 0 4px;">${escapeHtml(label)}</div>
        <div style="font-family:${FONT_SANS};font-size:15px;font-weight:600;color:${BRAND.navy};line-height:1.45;">${escapeHtml(value)}</div>
      </td>
    </tr>`;
}

/** Trip block: card with shadow + icon rows (reads clearly in Gmail). */
export function buildTripDetailsHtml(trip: TripDetails): string {
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${BRAND.creamPanel}" style="background-color:${BRAND.creamPanel};border-radius:10px;border:1px solid ${BRAND.border};border-left:4px solid ${BRAND.gold};margin:0 0 20px;box-shadow:0 4px 16px rgba(0,33,71,0.07);">
      <tr>
        <td style="padding:0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
            <tr>
              <td style="padding:16px 18px 12px;border-bottom:2px solid ${BRAND.gold};">
                <span style="font-family:${FONT_SERIF};font-size:17px;font-weight:700;color:${BRAND.navy};">Trip details</span>
              </td>
            </tr>
            ${tripFieldRow("🕐", "Time", trip.pickupTime, false)}
            ${tripFieldRow("📍", "Pickup", trip.pickup, false)}
            ${tripFieldRow("🏁", "Drop off", trip.dropoff, false)}
            ${trip.stops ? tripFieldRow("🧭", "Stops", trip.stops, false) : ""}
            ${trip.returnSummary ? tripFieldRow("↩", "Return", trip.returnSummary, false) : ""}
            ${tripFieldRow("👤", "Passenger", trip.passengerName, true)}
          </table>
        </td>
      </tr>
    </table>`;
}

/** Admin email: trip + WhatsApp + Call — full branded document (matches PDF look). */
export function buildAdminDriverReminderHtml(driver: DriverInfo, trip: TripDetails): string {
  const message = `Spires Taxis Job Reminder

Time: ${trip.pickupTime}
Pickup: ${trip.pickup}
Drop off: ${trip.dropoff}
${trip.stops ? `Stops: ${trip.stops}\n` : ""}${trip.returnSummary ? `Return: ${trip.returnSummary}\n` : ""}Passenger: ${trip.passengerName}`;

  const whatsappLink = buildWhatsAppLink(driver.phone, message);
  const telHref = `tel:${driver.phone}`;

  const inner = `
    <p style="margin:0 0 18px;font-family:${FONT_SANS};font-size:14px;color:#4b5563;line-height:1.55;">Use the buttons below to contact the assigned driver.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:18px;border:1px solid ${BRAND.border};border-radius:10px;box-shadow:0 2px 10px rgba(0,33,71,0.06);">
      <tr>
        <td style="padding:16px 18px;background-color:#faf8f5;border-radius:10px 10px 0 0;border-bottom:2px solid ${BRAND.gold};">
          <span style="font-family:${FONT_SERIF};font-size:15px;font-weight:700;color:${BRAND.navy};">Assigned driver</span>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 18px 18px;background-color:#ffffff;border-radius:0 0 10px 10px;">
          <p style="margin:0;font-family:${FONT_SANS};font-size:17px;color:${BRAND.navy};font-weight:700;">${escapeHtml(driver.name)}</p>
        </td>
      </tr>
    </table>
    ${buildTripDetailsHtml(trip)}
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;">
      <tr>
        <td style="padding:8px 12px 8px 0;vertical-align:middle;">
          <a href="${whatsappLink.replace(/&/g, "&amp;")}" style="display:inline-block;background-color:#25D366;color:#ffffff;padding:14px 22px;text-decoration:none;border-radius:8px;font-family:${FONT_SANS};font-size:14px;font-weight:700;box-shadow:0 2px 6px rgba(37,211,102,0.35);">Message on WhatsApp</a>
        </td>
        <td style="padding:8px 0 8px 12px;vertical-align:middle;">
          <a href="${escapeHtml(telHref)}" style="display:inline-block;background-color:${BRAND.slate};color:#ffffff;padding:14px 22px;text-decoration:none;border-radius:8px;font-family:${FONT_SANS};font-size:14px;font-weight:700;">Call driver</a>
        </td>
      </tr>
    </table>
  `;

  return wrapSpiresEmailHtml("TRIP REMINDER", inner, `Trip reminder · ${trip.pickupTime}`);
}

export async function sendAdminDriverReminderEmail(driver: DriverInfo, trip: TripDetails): Promise<void> {
  await getTransporter().sendMail({
    from: mailFrom(),
    to: ADMIN_EMAIL,
    subject: `🚖 Trip Reminder – ${trip.pickupTime}`,
    html: buildAdminDriverReminderHtml(driver, trip),
  });
}

export function buildNoDriverAssignedHtml(params: {
  pickupTime: string;
  pickup: string;
  dropoff: string;
  passengerName: string;
  headline: string;
  stops?: string;
  returnSummary?: string;
}): string {
  const { pickupTime, pickup, dropoff, passengerName, headline, stops = "", returnSummary = "" } = params;
  const trip: TripDetails = { pickupTime, pickup, dropoff, passengerName, stops, returnSummary };
  const alertText = headline.replace(/\s*:\s*$/, "").trim();
  const inner = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#fffbeb" style="background-color:#fffbeb;border-left:5px solid #d97706;border-radius:0 10px 10px 0;margin:0 0 22px;">
      <tr>
        <td style="padding:16px 18px;">
          <p style="margin:0;font-family:${FONT_SANS};font-size:14px;color:#92400e;line-height:1.55;font-weight:700;">${escapeHtml(alertText)}</p>
        </td>
      </tr>
    </table>
    ${buildTripDetailsHtml(trip)}
  `;
  return wrapSpiresEmailHtml("NO DRIVER ASSIGNED", inner, `Action needed: ${alertText}`);
}

export async function sendNoDriverAssignedWarning(params: {
  pickupTime: string;
  pickup: string;
  dropoff: string;
  passengerName: string;
  headline: string;
  stops?: string;
  returnSummary?: string;
}): Promise<void> {
  const { pickupTime, pickup, dropoff, passengerName, headline, stops, returnSummary } = params;

  await getTransporter().sendMail({
    from: mailFrom(),
    to: ADMIN_EMAIL,
    subject: "⚠️ No Driver Assigned",
    html: buildNoDriverAssignedHtml({ pickupTime, pickup, dropoff, passengerName, headline, stops, returnSummary }),
  });
}

/** Manual: email to driver — full branded layout (aligned with PDF / admin reminders). */
export function buildDriverManualReminderHtml(driverName: string, trip: TripDetails): string {
  const inner = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:22px;border-collapse:separate;">
      <tr>
        <td style="background-color:#f8fafc;border-left:4px solid ${BRAND.navy};border-radius:8px;padding:18px 20px;">
          <p style="margin:0;font-family:${FONT_SERIF};font-size:19px;font-weight:700;color:${BRAND.navy};line-height:1.3;">Dear ${escapeHtml(driverName)},</p>
          <p style="margin:10px 0 0;font-family:${FONT_SANS};font-size:15px;color:#374151;line-height:1.55;">Here is a reminder for your upcoming job.</p>
        </td>
      </tr>
    </table>
    ${buildTripDetailsHtml(trip)}
    <p style="margin:20px 0 0;font-family:${FONT_SANS};font-size:13px;color:${BRAND.muted};line-height:1.6;">Need help? Reply to this email or call the office on <a href="tel:+447776897772" style="color:${BRAND.navy};font-weight:700;text-decoration:none;">07776 897772</a>.</p>
  `;
  const pre = `Job reminder: ${trip.pickupTime} — ${trip.pickup.length > 60 ? `${trip.pickup.slice(0, 60)}…` : trip.pickup}`;
  return wrapSpiresEmailHtml("JOB REMINDER", inner, pre);
}

export async function sendDriverManualReminderEmail(params: {
  to: string;
  driverName: string;
  bookingNumber: string;
  trip: TripDetails;
}): Promise<void> {
  const { to, driverName, bookingNumber, trip } = params;
  await getTransporter().sendMail({
    from: mailFrom(),
    to,
    subject: `🚖 Job reminder – ${trip.pickupTime} (${bookingNumber})`,
    html: buildDriverManualReminderHtml(driverName, trip),
  });
}

export function reminderConfigOk(): boolean {
  return process.env.FUNCTIONS_EMULATOR === "true" || !!mailSettings().email?.pass;
}
