import * as functions from "firebase-functions/v1";
import * as admin from "firebase-admin";
import { touchDriverJobVersions } from "./driverTrips";
import { FieldValue } from "firebase-admin/firestore";
import { notifyAdminNewBookingRequest } from "./sendBookingReceipt";
import { sendWelcomeEmail } from "./sendWelcomeEmail";
import { processBookingReminders } from "./sendBookingReminderEmails";
import { createPaymentIntent, confirmPayment, stripeWebhook } from "./payment";
import {
  enqueueConfirmationIfNeeded,
  stampPromotionOnCreate,
  saveQuoteDraft,
  issueQuote,
  savePaymentLink,
  sendPaymentRequest,
  recordManualPayment,
  completeAndRecordPayment,
  recordManualAcceptance,
  recordDispatchOverride,
  acceptQuote,
  rejectQuote,
  retryEmailJob,
  listBookingEmails,
  resendQuoteEmail,
  recordAdditionalCharge,
  recordFlightVerification,
  quotePublic,
  submitWebsiteQuote,
  processEmailJob,
} from "./quotes/callables";
import {
  createCustomerBooking,
  recordStaffTermsAcceptance,
  createTermsAcceptanceLink,
  acceptTermsPublic,
  setRav4UpgradeStatus,
} from "./terms/callables";
import { submitBusinessAccountEnquiry } from "./businessAccounts/callables";
import { claimGuestBooking, guestClaimPreview } from "./bookings/guestHandlers";
import { bookingPickupHasPassed, shouldSendConfirmation } from "./quotes/quoteWorkflow";
import { dispatchBlockReason } from "./bookings/dispatchGuard";
import { leaveEnquiryQueueIfClosed, markEnquiryResponded, reconcileEnquiryQueue } from "./bookings/enquiryQueueHandlers";
import { skipsTaxisPaymentReceipt, skipsTaxisSideEffects } from "./international/rules";

admin.initializeApp();
admin.firestore().settings({ ignoreUndefinedProperties: true });

function isPendingRequest(data: admin.firestore.DocumentData): boolean {
  const status = data.status || "pending";
  return status === "pending" || data.customerStatus === "pending";
}

export const onBookingWrite = functions.firestore
  .document("bookings/{bookingId}")
  .onWrite(async (change, context) => {
    const after = change.after.exists ? change.after.data() : null;
    const before = change.before.exists ? change.before.data() : null;
    const bookingId = context.params.bookingId as string;

    if (!after) return;
    const driverAdded = Boolean(String(after.driverId || "").trim() || String(after.returnDriverId || "").trim())
      && !(before && (String(before.driverId || "").trim() || String(before.returnDriverId || "").trim()));
    if (driverAdded) {
      const block = dispatchBlockReason(after);
      if (block) {
        await change.after.ref.set({
          driverId: before ? String(before.driverId || "") : "",
          returnDriverId: before ? String(before.returnDriverId || "") : "",
          dispatchBlockedReason: block,
          revision: Number(after.revision || 0) + 1,
        }, { merge: true });
      }
    }
    if (after.awaitingStaffResponse === true) {
      try {
        await leaveEnquiryQueueIfClosed(bookingId, after);
      } catch (err) {
        functions.logger.error("enquiry queue status update failed", err);
      }
    }
    await touchDriverJobVersions(before || null, after);

    if (!before) {
      await stampPromotionOnCreate(change.after);
      const freshSnap = await change.after.ref.get();
      const fresh = freshSnap.data() || after;
      if (!skipsTaxisSideEffects(fresh) && isPendingRequest(fresh)) {
        await notifyAdminNewBookingRequest(fresh, bookingId);
      }
      if (!skipsTaxisSideEffects(fresh) && shouldSendConfirmation(null, fresh)) {
        const familyWithoutEmail = fresh.source === "family" && !(fresh.hirerEmail || fresh.email);
        if (!familyWithoutEmail) await enqueueConfirmationIfNeeded(null, fresh, bookingId);
      }
      return;
    }

    if (!skipsTaxisSideEffects(after) && shouldSendConfirmation(before, after)) {
      const familyWithoutEmail = after.source === "family" && !(after.hirerEmail || after.email);
      if (!familyWithoutEmail) await enqueueConfirmationIfNeeded(before, after, bookingId);
    }

    if (
      before &&
      before.paymentStatus !== "paid" &&
      after.lastPaymentSource !== "driver_hub" &&
      after.paymentStatus === "paid" &&
      !after.paymentReceiptEmailSentAt &&
      (after.hirerEmail || after.email) &&
      !skipsTaxisPaymentReceipt(after) &&
      // Past journeys: office catch-up (driver, payment status) stays silent. Staff can still email a PDF manually.
      !bookingPickupHasPassed(after)
    ) {
      const receiptRef = admin.firestore().collection("emailJobs").doc(`payment_receipt__${bookingId}__1`);
      const existingReceipt = await receiptRef.get();
      if (!existingReceipt.exists) {
        await receiptRef.set({
          bookingId,
          event: "payment_receipt",
          version: "1",
          kind: "payment_receipt",
          to: after.hirerEmail || after.email || "",
          subject: "Your Spires Taxis payment receipt",
          html: "",
          status: "queued",
          queuedAt: FieldValue.serverTimestamp(),
        });
      }
    }
  });

// Send welcome email when a new customer signs up
export const onCustomerCreate = functions
  .runWith({ failurePolicy: true })
  .firestore
  .document("customers/{customerId}")
  .onCreate(async (snapshot) => {
    const customerData = snapshot.data();
    await sendWelcomeEmail(snapshot.id, customerData);
  });

/** ~24h and ~1h before pickup; uses same SMTP config as welcome email (functions.config().email / .smtp) */
export const scheduledBookingReminderEmails = functions
  .runWith({ timeoutSeconds: 300, memory: "512MB" })
  .pubsub.schedule("every 15 minutes")
  .timeZone("Europe/London")
  .onRun(async () => {
    await processBookingReminders(functions.logger);
  });

// Stripe kept in codebase but unused in customer UI for now
export { createPaymentIntent, confirmPayment, stripeWebhook };
export { sendDriverReminderManual } from "./sendDriverReminderManual";
export { unlockFamilyJobs } from "./familyJobsAuth";
export { familyPushPublicKey, saveFamilyPushSubscription, onFamilyJobPush, scheduledFamilyJobPush } from "./familyPush";
export { sendBookingPdfToCustomer } from "./sendBookingPdfToCustomer";
export { getSchoolInvoiceVault, saveSchoolInvoiceVault } from "./schoolInvoiceVault";
export { sendGeneralInvoiceEmail } from "./sendGeneralInvoiceEmail";
export { stampAccountInvoiceBookings } from "./bookings/stampAccountInvoice";
export {
  saveQuoteDraft,
  issueQuote,
  savePaymentLink,
  sendPaymentRequest,
  recordManualPayment,
  completeAndRecordPayment,
  recordManualAcceptance,
  recordDispatchOverride,
  acceptQuote,
  rejectQuote,
  retryEmailJob,
  listBookingEmails,
  resendQuoteEmail,
  recordAdditionalCharge,
  recordFlightVerification,
  quotePublic,
  submitWebsiteQuote,
  processEmailJob,
};
export {
  createCustomerBooking,
  recordStaffTermsAcceptance,
  createTermsAcceptanceLink,
  acceptTermsPublic,
  setRav4UpgradeStatus,
};
export { submitBusinessAccountEnquiry };
export { claimGuestBooking, guestClaimPreview };
export { markEnquiryResponded, reconcileEnquiryQueue };
export { internationalPreview } from "./international/preview";
export {
  spiresShareSession,
  spiresShareGetState,
  spiresShareSaveConfig,
  spiresShareSearch,
  spiresShareListDepartures,
  spiresShareProposeOrJoin,
  spiresShareGetMyBooking,
  spiresShareGetMyBookings,
  spiresShareGetPaymentLink,
  spiresShareCustomerAction,
  spiresShareExpressInterest,
  spiresSharePreviewInterest,
  spiresShareAcceptWaitlist,
  spiresShareAdminAction,
  spiresSharePublicAccess,
  spiresSharePublicList,
  spiresShareRunTick,
  scheduledSpiresShareTick,
} from "./spiresShare/callables";
export { searchLocations } from "./locations/searchLocations";
export { getJourneyStats, refreshJourneyStats, publicJourneyStats, publicJourneyMap, scheduledJourneyStats } from "./stats/publishJourneyStats";
export { queueBookingMeasurement, deliverBookingMeasurements } from "./marketing/confirmation";
export { readAdvertisingSpend } from "./marketing/advertisingSpend";
export { recordCustomerAcquisition } from "./marketing/acquisition";
export { recordBookingSource } from "./marketing/source";
export { revokeMeasurementConsent, withdrawAccountMeasurement } from "./marketing/consent";
export { scheduledAdvertisingSpend, refreshAdvertisingSpend } from "./marketing/googleAdsSync";
export { reviewWelcomeEmail } from "./offers/welcomeReview";
export { manageDriverAccess, unlockDriverJobs } from "./driverAccess";
export { listDriverTrips, driverTripAction, familyTripAction } from "./driverTrips";
export { driverOwnSettlements, driverOwnEarnings } from "./driverOwnSettlements";
export { finaliseStaffSettlement, recordSettlementPayment, reopenStaffSettlement, attachStaffInvoice } from "./staffSettlements";
