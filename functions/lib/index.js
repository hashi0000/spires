"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.spiresShareSearch = exports.spiresShareSaveConfig = exports.spiresShareGetState = exports.spiresShareSession = exports.internationalPreview = exports.reconcileEnquiryQueue = exports.markEnquiryResponded = exports.guestClaimPreview = exports.claimGuestBooking = exports.submitBusinessAccountEnquiry = exports.setRav4UpgradeStatus = exports.acceptTermsPublic = exports.createTermsAcceptanceLink = exports.recordStaffTermsAcceptance = exports.createCustomerBooking = exports.processEmailJob = exports.submitWebsiteQuote = exports.quotePublic = exports.recordFlightVerification = exports.recordAdditionalCharge = exports.resendQuoteEmail = exports.listBookingEmails = exports.retryEmailJob = exports.rejectQuote = exports.acceptQuote = exports.recordDispatchOverride = exports.recordManualAcceptance = exports.completeAndRecordPayment = exports.recordManualPayment = exports.sendPaymentRequest = exports.savePaymentLink = exports.issueQuote = exports.saveQuoteDraft = exports.stampAccountInvoiceBookings = exports.sendGeneralInvoiceEmail = exports.saveSchoolInvoiceVault = exports.getSchoolInvoiceVault = exports.sendBookingPdfToCustomer = exports.scheduledFamilyJobPush = exports.onFamilyJobPush = exports.saveFamilyPushSubscription = exports.familyPushPublicKey = exports.unlockFamilyJobs = exports.sendDriverReminderManual = exports.stripeWebhook = exports.confirmPayment = exports.createPaymentIntent = exports.scheduledBookingReminderEmails = exports.onCustomerCreate = exports.onBookingWrite = void 0;
exports.attachStaffInvoice = exports.reopenStaffSettlement = exports.recordSettlementPayment = exports.finaliseStaffSettlement = exports.driverOwnEarnings = exports.driverOwnSettlements = exports.familyTripAction = exports.driverTripAction = exports.listDriverTrips = exports.unlockDriverJobs = exports.manageDriverAccess = exports.reviewWelcomeEmail = exports.refreshAdvertisingSpend = exports.scheduledAdvertisingSpend = exports.withdrawAccountMeasurement = exports.revokeMeasurementConsent = exports.recordBookingSource = exports.recordCustomerAcquisition = exports.readAdvertisingSpend = exports.deliverBookingMeasurements = exports.queueBookingMeasurement = exports.scheduledJourneyStats = exports.publicJourneyMap = exports.publicJourneyStats = exports.refreshJourneyStats = exports.getJourneyStats = exports.searchLocations = exports.scheduledSpiresShareTick = exports.spiresShareRunTick = exports.spiresSharePublicList = exports.spiresSharePublicAccess = exports.spiresShareAdminAction = exports.spiresShareAcceptWaitlist = exports.spiresSharePreviewInterest = exports.spiresShareExpressInterest = exports.spiresShareCustomerAction = exports.spiresShareGetPaymentLink = exports.spiresShareGetMyBookings = exports.spiresShareGetMyBooking = exports.spiresShareProposeOrJoin = exports.spiresShareListDepartures = void 0;
const functions = __importStar(require("firebase-functions/v1"));
const admin = __importStar(require("firebase-admin"));
const driverTrips_1 = require("./driverTrips");
const firestore_1 = require("firebase-admin/firestore");
const sendBookingReceipt_1 = require("./sendBookingReceipt");
const sendWelcomeEmail_1 = require("./sendWelcomeEmail");
const sendBookingReminderEmails_1 = require("./sendBookingReminderEmails");
const payment_1 = require("./payment");
Object.defineProperty(exports, "createPaymentIntent", { enumerable: true, get: function () { return payment_1.createPaymentIntent; } });
Object.defineProperty(exports, "confirmPayment", { enumerable: true, get: function () { return payment_1.confirmPayment; } });
Object.defineProperty(exports, "stripeWebhook", { enumerable: true, get: function () { return payment_1.stripeWebhook; } });
const callables_1 = require("./quotes/callables");
Object.defineProperty(exports, "saveQuoteDraft", { enumerable: true, get: function () { return callables_1.saveQuoteDraft; } });
Object.defineProperty(exports, "issueQuote", { enumerable: true, get: function () { return callables_1.issueQuote; } });
Object.defineProperty(exports, "savePaymentLink", { enumerable: true, get: function () { return callables_1.savePaymentLink; } });
Object.defineProperty(exports, "sendPaymentRequest", { enumerable: true, get: function () { return callables_1.sendPaymentRequest; } });
Object.defineProperty(exports, "recordManualPayment", { enumerable: true, get: function () { return callables_1.recordManualPayment; } });
Object.defineProperty(exports, "completeAndRecordPayment", { enumerable: true, get: function () { return callables_1.completeAndRecordPayment; } });
Object.defineProperty(exports, "recordManualAcceptance", { enumerable: true, get: function () { return callables_1.recordManualAcceptance; } });
Object.defineProperty(exports, "recordDispatchOverride", { enumerable: true, get: function () { return callables_1.recordDispatchOverride; } });
Object.defineProperty(exports, "acceptQuote", { enumerable: true, get: function () { return callables_1.acceptQuote; } });
Object.defineProperty(exports, "rejectQuote", { enumerable: true, get: function () { return callables_1.rejectQuote; } });
Object.defineProperty(exports, "retryEmailJob", { enumerable: true, get: function () { return callables_1.retryEmailJob; } });
Object.defineProperty(exports, "listBookingEmails", { enumerable: true, get: function () { return callables_1.listBookingEmails; } });
Object.defineProperty(exports, "resendQuoteEmail", { enumerable: true, get: function () { return callables_1.resendQuoteEmail; } });
Object.defineProperty(exports, "recordAdditionalCharge", { enumerable: true, get: function () { return callables_1.recordAdditionalCharge; } });
Object.defineProperty(exports, "recordFlightVerification", { enumerable: true, get: function () { return callables_1.recordFlightVerification; } });
Object.defineProperty(exports, "quotePublic", { enumerable: true, get: function () { return callables_1.quotePublic; } });
Object.defineProperty(exports, "submitWebsiteQuote", { enumerable: true, get: function () { return callables_1.submitWebsiteQuote; } });
Object.defineProperty(exports, "processEmailJob", { enumerable: true, get: function () { return callables_1.processEmailJob; } });
const callables_2 = require("./terms/callables");
Object.defineProperty(exports, "createCustomerBooking", { enumerable: true, get: function () { return callables_2.createCustomerBooking; } });
Object.defineProperty(exports, "recordStaffTermsAcceptance", { enumerable: true, get: function () { return callables_2.recordStaffTermsAcceptance; } });
Object.defineProperty(exports, "createTermsAcceptanceLink", { enumerable: true, get: function () { return callables_2.createTermsAcceptanceLink; } });
Object.defineProperty(exports, "acceptTermsPublic", { enumerable: true, get: function () { return callables_2.acceptTermsPublic; } });
Object.defineProperty(exports, "setRav4UpgradeStatus", { enumerable: true, get: function () { return callables_2.setRav4UpgradeStatus; } });
const callables_3 = require("./businessAccounts/callables");
Object.defineProperty(exports, "submitBusinessAccountEnquiry", { enumerable: true, get: function () { return callables_3.submitBusinessAccountEnquiry; } });
const guestHandlers_1 = require("./bookings/guestHandlers");
Object.defineProperty(exports, "claimGuestBooking", { enumerable: true, get: function () { return guestHandlers_1.claimGuestBooking; } });
Object.defineProperty(exports, "guestClaimPreview", { enumerable: true, get: function () { return guestHandlers_1.guestClaimPreview; } });
const quoteWorkflow_1 = require("./quotes/quoteWorkflow");
const dispatchGuard_1 = require("./bookings/dispatchGuard");
const enquiryQueueHandlers_1 = require("./bookings/enquiryQueueHandlers");
Object.defineProperty(exports, "markEnquiryResponded", { enumerable: true, get: function () { return enquiryQueueHandlers_1.markEnquiryResponded; } });
Object.defineProperty(exports, "reconcileEnquiryQueue", { enumerable: true, get: function () { return enquiryQueueHandlers_1.reconcileEnquiryQueue; } });
const rules_1 = require("./international/rules");
admin.initializeApp();
admin.firestore().settings({ ignoreUndefinedProperties: true });
function isPendingRequest(data) {
    const status = data.status || "pending";
    return status === "pending" || data.customerStatus === "pending";
}
exports.onBookingWrite = functions.firestore
    .document("bookings/{bookingId}")
    .onWrite(async (change, context) => {
    const after = change.after.exists ? change.after.data() : null;
    const before = change.before.exists ? change.before.data() : null;
    const bookingId = context.params.bookingId;
    if (!after)
        return;
    const driverAdded = Boolean(String(after.driverId || "").trim() || String(after.returnDriverId || "").trim())
        && !(before && (String(before.driverId || "").trim() || String(before.returnDriverId || "").trim()));
    if (driverAdded) {
        const block = (0, dispatchGuard_1.dispatchBlockReason)(after);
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
            await (0, enquiryQueueHandlers_1.leaveEnquiryQueueIfClosed)(bookingId, after);
        }
        catch (err) {
            functions.logger.error("enquiry queue status update failed", err);
        }
    }
    await (0, driverTrips_1.touchDriverJobVersions)(before || null, after);
    if (!before) {
        await (0, callables_1.stampPromotionOnCreate)(change.after);
        const freshSnap = await change.after.ref.get();
        const fresh = freshSnap.data() || after;
        if (!(0, rules_1.skipsTaxisSideEffects)(fresh) && isPendingRequest(fresh)) {
            await (0, sendBookingReceipt_1.notifyAdminNewBookingRequest)(fresh, bookingId);
        }
        if (!(0, rules_1.skipsTaxisSideEffects)(fresh) && (0, quoteWorkflow_1.shouldSendConfirmation)(null, fresh)) {
            const familyWithoutEmail = fresh.source === "family" && !(fresh.hirerEmail || fresh.email);
            if (!familyWithoutEmail)
                await (0, callables_1.enqueueConfirmationIfNeeded)(null, fresh, bookingId);
        }
        return;
    }
    if (!(0, rules_1.skipsTaxisSideEffects)(after) && (0, quoteWorkflow_1.shouldSendConfirmation)(before, after)) {
        const familyWithoutEmail = after.source === "family" && !(after.hirerEmail || after.email);
        if (!familyWithoutEmail)
            await (0, callables_1.enqueueConfirmationIfNeeded)(before, after, bookingId);
    }
    if (before &&
        before.paymentStatus !== "paid" &&
        after.lastPaymentSource !== "driver_hub" &&
        after.paymentStatus === "paid" &&
        !after.paymentReceiptEmailSentAt &&
        (after.hirerEmail || after.email) &&
        !(0, rules_1.skipsTaxisPaymentReceipt)(after) &&
        // Past journeys: office catch-up (driver, payment status) stays silent. Staff can still email a PDF manually.
        !(0, quoteWorkflow_1.bookingPickupHasPassed)(after)) {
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
                queuedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
    }
});
// Send welcome email when a new customer signs up
exports.onCustomerCreate = functions
    .runWith({ failurePolicy: true })
    .firestore
    .document("customers/{customerId}")
    .onCreate(async (snapshot) => {
    const customerData = snapshot.data();
    await (0, sendWelcomeEmail_1.sendWelcomeEmail)(snapshot.id, customerData);
});
/** ~24h and ~1h before pickup; uses same SMTP config as welcome email (functions.config().email / .smtp) */
exports.scheduledBookingReminderEmails = functions
    .runWith({ timeoutSeconds: 300, memory: "512MB" })
    .pubsub.schedule("every 15 minutes")
    .timeZone("Europe/London")
    .onRun(async () => {
    await (0, sendBookingReminderEmails_1.processBookingReminders)(functions.logger);
});
var sendDriverReminderManual_1 = require("./sendDriverReminderManual");
Object.defineProperty(exports, "sendDriverReminderManual", { enumerable: true, get: function () { return sendDriverReminderManual_1.sendDriverReminderManual; } });
var familyJobsAuth_1 = require("./familyJobsAuth");
Object.defineProperty(exports, "unlockFamilyJobs", { enumerable: true, get: function () { return familyJobsAuth_1.unlockFamilyJobs; } });
var familyPush_1 = require("./familyPush");
Object.defineProperty(exports, "familyPushPublicKey", { enumerable: true, get: function () { return familyPush_1.familyPushPublicKey; } });
Object.defineProperty(exports, "saveFamilyPushSubscription", { enumerable: true, get: function () { return familyPush_1.saveFamilyPushSubscription; } });
Object.defineProperty(exports, "onFamilyJobPush", { enumerable: true, get: function () { return familyPush_1.onFamilyJobPush; } });
Object.defineProperty(exports, "scheduledFamilyJobPush", { enumerable: true, get: function () { return familyPush_1.scheduledFamilyJobPush; } });
var sendBookingPdfToCustomer_1 = require("./sendBookingPdfToCustomer");
Object.defineProperty(exports, "sendBookingPdfToCustomer", { enumerable: true, get: function () { return sendBookingPdfToCustomer_1.sendBookingPdfToCustomer; } });
var schoolInvoiceVault_1 = require("./schoolInvoiceVault");
Object.defineProperty(exports, "getSchoolInvoiceVault", { enumerable: true, get: function () { return schoolInvoiceVault_1.getSchoolInvoiceVault; } });
Object.defineProperty(exports, "saveSchoolInvoiceVault", { enumerable: true, get: function () { return schoolInvoiceVault_1.saveSchoolInvoiceVault; } });
var sendGeneralInvoiceEmail_1 = require("./sendGeneralInvoiceEmail");
Object.defineProperty(exports, "sendGeneralInvoiceEmail", { enumerable: true, get: function () { return sendGeneralInvoiceEmail_1.sendGeneralInvoiceEmail; } });
var stampAccountInvoice_1 = require("./bookings/stampAccountInvoice");
Object.defineProperty(exports, "stampAccountInvoiceBookings", { enumerable: true, get: function () { return stampAccountInvoice_1.stampAccountInvoiceBookings; } });
var preview_1 = require("./international/preview");
Object.defineProperty(exports, "internationalPreview", { enumerable: true, get: function () { return preview_1.internationalPreview; } });
var callables_4 = require("./spiresShare/callables");
Object.defineProperty(exports, "spiresShareSession", { enumerable: true, get: function () { return callables_4.spiresShareSession; } });
Object.defineProperty(exports, "spiresShareGetState", { enumerable: true, get: function () { return callables_4.spiresShareGetState; } });
Object.defineProperty(exports, "spiresShareSaveConfig", { enumerable: true, get: function () { return callables_4.spiresShareSaveConfig; } });
Object.defineProperty(exports, "spiresShareSearch", { enumerable: true, get: function () { return callables_4.spiresShareSearch; } });
Object.defineProperty(exports, "spiresShareListDepartures", { enumerable: true, get: function () { return callables_4.spiresShareListDepartures; } });
Object.defineProperty(exports, "spiresShareProposeOrJoin", { enumerable: true, get: function () { return callables_4.spiresShareProposeOrJoin; } });
Object.defineProperty(exports, "spiresShareGetMyBooking", { enumerable: true, get: function () { return callables_4.spiresShareGetMyBooking; } });
Object.defineProperty(exports, "spiresShareGetMyBookings", { enumerable: true, get: function () { return callables_4.spiresShareGetMyBookings; } });
Object.defineProperty(exports, "spiresShareGetPaymentLink", { enumerable: true, get: function () { return callables_4.spiresShareGetPaymentLink; } });
Object.defineProperty(exports, "spiresShareCustomerAction", { enumerable: true, get: function () { return callables_4.spiresShareCustomerAction; } });
Object.defineProperty(exports, "spiresShareExpressInterest", { enumerable: true, get: function () { return callables_4.spiresShareExpressInterest; } });
Object.defineProperty(exports, "spiresSharePreviewInterest", { enumerable: true, get: function () { return callables_4.spiresSharePreviewInterest; } });
Object.defineProperty(exports, "spiresShareAcceptWaitlist", { enumerable: true, get: function () { return callables_4.spiresShareAcceptWaitlist; } });
Object.defineProperty(exports, "spiresShareAdminAction", { enumerable: true, get: function () { return callables_4.spiresShareAdminAction; } });
Object.defineProperty(exports, "spiresSharePublicAccess", { enumerable: true, get: function () { return callables_4.spiresSharePublicAccess; } });
Object.defineProperty(exports, "spiresSharePublicList", { enumerable: true, get: function () { return callables_4.spiresSharePublicList; } });
Object.defineProperty(exports, "spiresShareRunTick", { enumerable: true, get: function () { return callables_4.spiresShareRunTick; } });
Object.defineProperty(exports, "scheduledSpiresShareTick", { enumerable: true, get: function () { return callables_4.scheduledSpiresShareTick; } });
var searchLocations_1 = require("./locations/searchLocations");
Object.defineProperty(exports, "searchLocations", { enumerable: true, get: function () { return searchLocations_1.searchLocations; } });
var publishJourneyStats_1 = require("./stats/publishJourneyStats");
Object.defineProperty(exports, "getJourneyStats", { enumerable: true, get: function () { return publishJourneyStats_1.getJourneyStats; } });
Object.defineProperty(exports, "refreshJourneyStats", { enumerable: true, get: function () { return publishJourneyStats_1.refreshJourneyStats; } });
Object.defineProperty(exports, "publicJourneyStats", { enumerable: true, get: function () { return publishJourneyStats_1.publicJourneyStats; } });
Object.defineProperty(exports, "publicJourneyMap", { enumerable: true, get: function () { return publishJourneyStats_1.publicJourneyMap; } });
Object.defineProperty(exports, "scheduledJourneyStats", { enumerable: true, get: function () { return publishJourneyStats_1.scheduledJourneyStats; } });
var confirmation_1 = require("./marketing/confirmation");
Object.defineProperty(exports, "queueBookingMeasurement", { enumerable: true, get: function () { return confirmation_1.queueBookingMeasurement; } });
Object.defineProperty(exports, "deliverBookingMeasurements", { enumerable: true, get: function () { return confirmation_1.deliverBookingMeasurements; } });
var advertisingSpend_1 = require("./marketing/advertisingSpend");
Object.defineProperty(exports, "readAdvertisingSpend", { enumerable: true, get: function () { return advertisingSpend_1.readAdvertisingSpend; } });
var acquisition_1 = require("./marketing/acquisition");
Object.defineProperty(exports, "recordCustomerAcquisition", { enumerable: true, get: function () { return acquisition_1.recordCustomerAcquisition; } });
var source_1 = require("./marketing/source");
Object.defineProperty(exports, "recordBookingSource", { enumerable: true, get: function () { return source_1.recordBookingSource; } });
var consent_1 = require("./marketing/consent");
Object.defineProperty(exports, "revokeMeasurementConsent", { enumerable: true, get: function () { return consent_1.revokeMeasurementConsent; } });
Object.defineProperty(exports, "withdrawAccountMeasurement", { enumerable: true, get: function () { return consent_1.withdrawAccountMeasurement; } });
var googleAdsSync_1 = require("./marketing/googleAdsSync");
Object.defineProperty(exports, "scheduledAdvertisingSpend", { enumerable: true, get: function () { return googleAdsSync_1.scheduledAdvertisingSpend; } });
Object.defineProperty(exports, "refreshAdvertisingSpend", { enumerable: true, get: function () { return googleAdsSync_1.refreshAdvertisingSpend; } });
var welcomeReview_1 = require("./offers/welcomeReview");
Object.defineProperty(exports, "reviewWelcomeEmail", { enumerable: true, get: function () { return welcomeReview_1.reviewWelcomeEmail; } });
var driverAccess_1 = require("./driverAccess");
Object.defineProperty(exports, "manageDriverAccess", { enumerable: true, get: function () { return driverAccess_1.manageDriverAccess; } });
Object.defineProperty(exports, "unlockDriverJobs", { enumerable: true, get: function () { return driverAccess_1.unlockDriverJobs; } });
var driverTrips_2 = require("./driverTrips");
Object.defineProperty(exports, "listDriverTrips", { enumerable: true, get: function () { return driverTrips_2.listDriverTrips; } });
Object.defineProperty(exports, "driverTripAction", { enumerable: true, get: function () { return driverTrips_2.driverTripAction; } });
Object.defineProperty(exports, "familyTripAction", { enumerable: true, get: function () { return driverTrips_2.familyTripAction; } });
var driverOwnSettlements_1 = require("./driverOwnSettlements");
Object.defineProperty(exports, "driverOwnSettlements", { enumerable: true, get: function () { return driverOwnSettlements_1.driverOwnSettlements; } });
Object.defineProperty(exports, "driverOwnEarnings", { enumerable: true, get: function () { return driverOwnSettlements_1.driverOwnEarnings; } });
var staffSettlements_1 = require("./staffSettlements");
Object.defineProperty(exports, "finaliseStaffSettlement", { enumerable: true, get: function () { return staffSettlements_1.finaliseStaffSettlement; } });
Object.defineProperty(exports, "recordSettlementPayment", { enumerable: true, get: function () { return staffSettlements_1.recordSettlementPayment; } });
Object.defineProperty(exports, "reopenStaffSettlement", { enumerable: true, get: function () { return staffSettlements_1.reopenStaffSettlement; } });
Object.defineProperty(exports, "attachStaffInvoice", { enumerable: true, get: function () { return staffSettlements_1.attachStaffInvoice; } });
