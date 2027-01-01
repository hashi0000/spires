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
import { completionTimingDecision, legPickup } from "./bookings/completionTiming";
import { freshCorrectionReason } from "./bookings/correctionGuard";
import { fareChanged, unauthorisedClientCorrection, unauthorisedClientFareChange } from "./bookings/fareGuard";
import { unauthorisedCompletedOrFinalisedPatch } from "./bookings/finalisedCharges";
import { cancellationPatch } from "./bookings/journeyStatus";
import { leaveEnquiryQueueIfClosed, markEnquiryResponded, reconcileEnquiryQueue } from "./bookings/enquiryQueueHandlers";
import { skipsTaxisPaymentReceipt, skipsTaxisSideEffects } from "./international/rules";

admin.initializeApp();
admin.firestore().settings({ ignoreUndefinedProperties: true });

function isPendingRequest(data: admin.firestore.DocumentData): boolean {
  const status = data.status || "pending";
  return status === "pending" || data.customerStatus === "pending";
}

export const onBookingWrite = functions.runWith({ secrets: ["SPIRES_SMTP_CONFIG"] }).firestore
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
          status: before ? String(before.status || after.status || "") : String(after.status || ""),
          adminStatus: before ? String(before.adminStatus || before.status || "") : String(after.adminStatus || ""),
          dispatchBlockedReason: block,
          revision: Number(after.revision || 0) + 1,
        }, { merge: true });
      }
    }
    const issued = Number(after.quoteIssuedVersion) || 0;
    const accepted = Number(after.quoteAcceptedVersion) || 0;
    const guestQuote = after.guestRequest === true || after.source === "website" || after.source === "customer_app";
    const staffReason = String(after.staffConfirmationReason || "").trim();
    const becameConfirmed = ["confirmed", "allocated", "completed"].includes(String(after.status || ""))
      && !(before && ["confirmed", "allocated", "completed"].includes(String(before.status || "")));
    if (becameConfirmed && guestQuote && issued > 0 && accepted !== issued && staffReason.length < 3) {
      await change.after.ref.set({
        status: before ? String(before.status || "awaiting_customer_confirmation") : "awaiting_customer_confirmation",
        adminStatus: before ? String(before.adminStatus || before.status || "awaiting_customer_confirmation") : "awaiting_customer_confirmation",
        customerStatus: before ? String(before.customerStatus || before.status || "awaiting_customer_confirmation") : "awaiting_customer_confirmation",
        confirmationBlockedReason: "Customer acceptance or an authorised staff confirmation is required.",
        revision: Number(after.revision || 0) + 1,
      }, { merge: true });
      return;
    }
    const completionChanged = ["outbound", "return"].some((leg) => String(after[`${leg}Status`] || "") === "completed" && String(before?.[`${leg}Status`] || "") !== "completed")
      || (String(after.status || "") === "completed" && String(before?.status || "") !== "completed");
    const actorToken = (context.auth?.token || {}) as Record<string, unknown>;
    const correctionAllowed = freshCorrectionReason(before, after) && !unauthorisedClientCorrection(context.authType, actorToken);
    if (before && fareChanged(before, after) && unauthorisedClientFareChange(context.authType, actorToken)) {
      await change.after.ref.set({
        actualFare: before.actualFare === undefined ? FieldValue.delete() : before.actualFare,
        fareChangeBlockedReason: "Only the office can correct an agreed fare.",
        revision: Number(after.revision || 0) + 1,
      }, { merge: true });
      await change.after.ref.collection("audit").add({
        action: "unauthorised_fare_change_reverted",
        previousFare: before.actualFare ?? null,
        attemptedFare: after.actualFare ?? null,
        actorUid: context.auth?.uid || "",
        at: FieldValue.serverTimestamp(),
      });
      return;
    }
    if (before && unauthorisedClientCorrection(context.authType, actorToken)) {
      const locked = unauthorisedCompletedOrFinalisedPatch(before, after);
      if (locked) {
        const restore: Record<string, unknown> = { revision: Number(after.revision || 0) + 1 };
        for (const [key, value] of Object.entries(locked)) {
          restore[key] = value === null ? FieldValue.delete() : value;
        }
        restore.completedEditBlockedReason = "Completed journeys and finalised charges can only be corrected by the office.";
        await change.after.ref.set(restore, { merge: true });
        await change.after.ref.collection("audit").add({
          action: "unauthorised_completed_or_finalised_edit_reverted",
          actorUid: context.auth?.uid || "",
          at: FieldValue.serverTimestamp(),
        });
        return;
      }
    }
    if (before && fareChanged(before, after)) {
      await change.after.ref.collection("audit").add({
        action: "fare_corrected",
        previousFare: before.actualFare ?? null,
        nextFare: after.actualFare ?? null,
        actorUid: context.auth?.uid || "",
        actorEmail: String(actorToken.email || after.updatedByEmail || ""),
        at: FieldValue.serverTimestamp(),
      });
    }
    if (completionChanged && !correctionAllowed) {
      const leg = String(after.returnStatus || "") === "completed" && String(before?.returnStatus || "") !== "completed" ? "return" : "outbound";
      const timing = completionTimingDecision({
        when: legPickup(after, leg),
        overrideReason: after.completionOverrideReason,
      });
      if (!timing.ok) {
        await change.after.ref.set({
          status: before ? String(before.status || "allocated") : "allocated",
          adminStatus: before ? String(before.adminStatus || before.status || "allocated") : "allocated",
          customerStatus: before ? String(before.customerStatus || before.status || "allocated") : "allocated",
          outboundStatus: before ? String(before.outboundStatus || "") : "",
          returnStatus: before ? String(before.returnStatus || "") : "",
          outboundCompletedAt: before?.outboundCompletedAt || FieldValue.delete(),
          returnCompletedAt: before?.returnCompletedAt || FieldValue.delete(),
          completionBlockedReason: timing.error,
          revision: Number(after.revision || 0) + 1,
        }, { merge: true });
        return;
      }
    }
    const cancelledBefore = before && [before.status, before.adminStatus, before.customerStatus].some((value) => String(value || "") === "cancelled");
    const cancelledAfter = [after.status, after.adminStatus, after.customerStatus].some((value) => String(value || "") === "cancelled");
    const contradictory = Boolean(before) && !correctionAllowed && (
      (cancelledBefore && !cancelledAfter)
      || (String(after.status || "") !== "cancelled" && String(after.outboundStatus || "") === "completed" && String(after.bookingType || "") !== "return" && after.returnTrip !== true && String(after.status || "") !== "completed")
      || (String(before?.status || "") === "completed" && String(after.status || "") !== "completed" && (String(after.outboundStatus || "") === "completed" || String(after.returnStatus || "") === "completed"))
    );
    if (contradictory) {
      await change.after.ref.set({
        status: String(before?.status || after.status || ""),
        adminStatus: String(before?.adminStatus || before?.status || ""),
        customerStatus: String(before?.customerStatus || before?.status || ""),
        outboundStatus: String(before?.outboundStatus || ""),
        returnStatus: String(before?.returnStatus || ""),
        driverId: String(before?.driverId || ""),
        returnDriverId: String(before?.returnDriverId || ""),
        completionBlockedReason: "An older save cannot restore a contradictory status.",
        revision: Number(after.revision || 0) + 1,
      }, { merge: true });
      return;
    }
    if (correctionAllowed) {
      await change.after.ref.set({
        lastCompletionCorrectionReason: String(after.completionCorrectionReason || "").trim().slice(0, 300),
        completionCorrectionReason: FieldValue.delete(),
      }, { merge: true });
    }
    const cancelledNow = [after.status, after.adminStatus, after.customerStatus].some((value) => String(value || "") === "cancelled");
    const leftoverAssignment = Boolean(String(after.driverId || "").trim() || String(after.returnDriverId || "").trim() || String(after.vehicleId || "").trim() || String(after.returnVehicleId || "").trim());
    if (cancelledNow && leftoverAssignment) {
      await change.after.ref.set({
        ...cancellationPatch(after),
        revision: Number(after.revision || 0) + 1,
      }, { merge: true });
      return;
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
  .runWith({ secrets: ["SPIRES_SMTP_CONFIG"], failurePolicy: true })
  .firestore
  .document("customers/{customerId}")
  .onCreate(async (snapshot) => {
    const customerData = snapshot.data();
    await sendWelcomeEmail(snapshot.id, customerData);
  });

/** ~24h and ~1h before pickup; uses same SMTP config as welcome email */
export const scheduledBookingReminderEmails = functions
  .runWith({ secrets: ["SPIRES_SMTP_CONFIG"], timeoutSeconds: 300, memory: "512MB" })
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
export { listFamilyJobs } from "./familyJobsList";
export { driverOwnSettlements, driverOwnEarnings } from "./driverOwnSettlements";
export { schoolRegister } from "./schoolRuns";
export { finaliseStaffSettlement, recordSettlementPayment, reopenStaffSettlement, attachStaffInvoice } from "./staffSettlements";

export { reviewCentre, sendReviewRequest, stopReviewRequests } from "./reviewCentre";
