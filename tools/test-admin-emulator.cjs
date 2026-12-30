/** Run only against a local Firestore emulator. Never contacts SMTP or Shift4. */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
if (!/^127\.0\.0\.1:\d+$|^localhost:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) {
  throw new Error('Set FIRESTORE_EMULATOR_HOST to a localhost emulator. Production runs are refused.');
}
const projectId = 'demo-spires-admin';
process.env.GCLOUD_PROJECT = projectId;
const admin = require('../functions/node_modules/firebase-admin');
admin.initializeApp({ projectId });
admin.firestore().settings({ ignoreUndefinedProperties: true });
const flow = require('../functions/lib/quotes/callables');
const db = admin.firestore();
const staff = { auth: { uid: 'test-staff', token: { email: 'spirestaxis24@gmail.com' } } };
const customer = { auth: { uid: 'test-customer', token: {} } };
const runId = randomUUID();
const ids = [];
const call = (name, body, context = staff) => flow[name].run(body, context);
async function seed(label) {
  const id = `test-${runId}-${label}`;
  ids.push(id);
  await db.collection('bookings').doc(id).set({
    bookingNumber: id, hirerName: 'Emulator Test', hirerEmail: 'customer@example.invalid',
    hirerPhone: '07700900423', pickupLocation: 'Oxford', pickup: 'Oxford', destination: 'Test destination',
    pickupTime: '2027-01-10T16:30:00Z', dateTime: '2027-01-10T16:30:00Z',
    status: 'pending', paymentStatus: 'pending', source: 'admin', uid: 'test-customer',
    flightNumber: 'TEST123', airportCollection: true,
  });
  return id;
}
const quote = (bookingId, extra = {}) => call('issueQuote', {
  bookingId, normalFarePounds: '42.50', vehicleType: 'standard', bookingType: 'one_way',
  pickup: 'Oxford', destination: 'Test destination', dateTime: '2027-01-10T16:30:00Z',
  paymentRequirement: 'advance', paymentDescription: 'deposit', amountRequestedPounds: '12.50',
  paymentLinkUrl: 'https://pay.shift4.com/link_emulator_placeholder', ...extra,
});
const row = async id => (await db.collection('bookings').doc(id).get()).data();
async function check(label, fn) { await fn(); console.log(`PASS ${label}`); }
(async () => {
  await check('deposit before customer acceptance confirms with £30 remaining', async () => {
    const id = await seed('payment-first');
    const issued = await quote(id);
    assert.equal(issued.emailState, 'queued');
    await call('recordManualPayment', { bookingId: id, amountReceivedPounds: '12.50', method: 'card' });
    assert.equal((await row(id)).status, 'awaiting_customer_confirmation');
    await call('acceptQuote', { bookingId: id, phoneConfirmed: '07700900423', journeyConfirmed: true, termsAccepted: true }, customer);
    const result = await row(id);
    assert.equal(result.status, 'confirmed');
    assert.equal(result.paymentStatus, 'partial');
    assert.equal(result.outstandingPence, 3000);
    assert.equal(result.depositStatus, 'paid');
    assert.equal(result.paidAt, undefined);
    assert.equal(result.flightNumber, 'TEST123');
    assert.equal(result.airportCollection, true);
  });
  await check('acceptance before deposit waits, then confirms without duplicating money', async () => {
    const id = await seed('accept-first');
    await quote(id);
    await call('recordManualAcceptance', { bookingId: id, reason: 'Customer confirmed by telephone' });
    assert.equal((await row(id)).quoteAcceptanceSubstatus, 'awaiting_payment');
    assert.equal((await row(id)).status, 'awaiting_deposit');
    await call('recordManualPayment', { bookingId: id, amountReceivedPounds: '5', method: 'card' });
    assert.equal((await row(id)).status, 'awaiting_deposit');
    await call('recordManualPayment', { bookingId: id, amountReceivedPounds: '12.50', method: 'card' });
    await call('recordManualPayment', { bookingId: id, amountReceivedPounds: '12.50', method: 'card' });
    assert.equal((await row(id)).amountReceivedPence, 1250);
    assert.equal((await row(id)).status, 'confirmed');
    const entries = await db.collection('bookings').doc(id).collection('audit').where('action', '==', 'payment_recorded').get();
    assert.equal(entries.size, 2); // £5 and corrected cumulative £12.50; the repeat is a no-op.
    await call('recordManualPayment', { bookingId: id, amountReceivedPounds: '42.50', method: 'cash' });
    assert.equal((await row(id)).paymentStatus, 'paid');
    assert.equal((await row(id)).outstandingPence, 0);
    assert.ok((await row(id)).paidAt);
  });
  await check('pay later acceptance confirms without falsely marking paid', async () => {
    const id = await seed('pay-later');
    await quote(id, { paymentRequirement: 'later', paymentDescription: 'full', paymentLinkUrl: '' });
    await call('acceptQuote', { bookingId: id, phoneConfirmed: '07700900423', journeyConfirmed: true, termsAccepted: true }, customer);
    assert.equal((await row(id)).status, 'confirmed');
    assert.equal((await row(id)).paymentStatus, 'pending');
  });
  await check('reissued quotes reject the old public token', async () => {
    const id = await seed('reissue');
    await quote(id);
    const jobs = await db.collection('emailJobs').where('bookingId', '==', id).get();
    const html = jobs.docs.find(doc => doc.data().kind === 'quote').data().html;
    const token = html.match(/quote\?t=([^"&<]+)/)?.[1];
    assert.ok(token);
    await quote(id, { reissue: true, normalFarePounds: '50.00' });
    await assert.rejects(call('acceptQuote', { token, phoneConfirmed: '07700900423', journeyConfirmed: true, termsAccepted: true }, {}), /replaced/);
    assert.equal((await row(id)).quoteIssuedVersion, 2);
  });
  await check('unauthorised acceptance and invalid deposits are rejected', async () => {
    const id = await seed('invalid');
    await assert.rejects(quote(id, { amountRequestedPounds: '50.00' }), /no more than/);
    await quote(id);
    await assert.rejects(call('acceptQuote', { bookingId: id, phoneConfirmed: '07700900423', journeyConfirmed: true, termsAccepted: true }, { auth: { uid: 'other-user', token: {} } }), /cannot accept/);
  });
  await check('late email on an already confirmed booking stays silent', async () => {
    const id = await seed('late-email');
    await db.collection('bookings').doc(id).update({ status: 'confirmed', hirerEmail: admin.firestore.FieldValue.delete() });
    const before = await row(id);
    await db.collection('bookings').doc(id).update({ hirerEmail: 'customer@example.invalid' });
    const after = await row(id);
    await Promise.all([flow.enqueueConfirmationIfNeeded(before, after, id), flow.enqueueConfirmationIfNeeded(before, after, id)]);
    const jobs = await db.collection('emailJobs').where('bookingId', '==', id).get();
    assert.equal(jobs.size, 0);
  });
  await check('retry targets failed messages for this booking only', async () => {
    const id = ids[0];
    const jobs = await db.collection('emailJobs').where('bookingId', '==', id).get();
    await jobs.docs[0].ref.update({ status: 'failed' });
    const result = await call('retryEmailJob', { bookingId: id });
    assert.equal(result.retried, 1);
    assert.equal((await jobs.docs[0].ref.get()).data().status, 'queued');
  });
  async function publicCall(handler, method, body) {
    let status = 200;
    let payload = null;
    const req = { method, body, header: () => undefined, ip: '127.0.0.1' };
    const res = {
      set() { return this; },
      status(code) { status = code; return this; },
      json(value) { payload = value; return this; },
      send(value) { payload = value; return this; },
    };
    await handler(req, res);
    return { status, payload };
  }
  async function quoteToken(id) {
    const jobs = await db.collection('emailJobs').where('bookingId', '==', id).get();
    const html = jobs.docs.find(doc => doc.data().kind === 'quote').data().html;
    const token = html.match(/quote\?t=([^"&<]+)/)?.[1];
    assert.ok(token);
    return decodeURIComponent(token);
  }
  await check('opening a quote and a GET request do not accept it', async () => {
    const id = await seed('view-only');
    await quote(id, { paymentRequirement: 'later', paymentDescription: 'full', paymentLinkUrl: '' });
    const token = await quoteToken(id);
    const get = await publicCall(flow.quotePublic, 'GET', {});
    assert.equal(get.status, 405);
    const view = await publicCall(flow.quotePublic, 'POST', { action: 'view', token });
    assert.equal(view.status, 200);
    assert.equal(view.payload.quote.status, 'awaiting_customer_confirmation');
    assert.equal((await row(id)).status, 'awaiting_customer_confirmation');
    assert.equal((await row(id)).quoteAcceptedVersion, undefined);
  });
  await check('accept without confirmation fields is rejected and a later confirm is safe to repeat', async () => {
    const id = await seed('confirm-fields');
    await quote(id, { paymentRequirement: 'later', paymentDescription: 'full', paymentLinkUrl: '' });
    await assert.rejects(call('acceptQuote', { bookingId: id }, customer), /Confirm that you requested/);
    await call('acceptQuote', { bookingId: id, phoneConfirmed: '07700900423', journeyConfirmed: true, termsAccepted: true }, customer);
    await call('acceptQuote', { bookingId: id, phoneConfirmed: '07700900423', journeyConfirmed: true, termsAccepted: true }, customer);
    assert.equal((await row(id)).status, 'confirmed');
  });
  await check('an expired quote link cannot accept', async () => {
    const id = await seed('expired-link');
    await quote(id, { paymentRequirement: 'later', paymentDescription: 'full', paymentLinkUrl: '' });
    const token = await quoteToken(id);
    const emails = require('../functions/lib/quotes/emails');
    await db.collection('quoteTokens').doc(emails.hashQuoteToken(token)).update({
      expiresAt: admin.firestore.Timestamp.fromDate(new Date(Date.now() - 60_000)),
    });
    const accept = await publicCall(flow.quotePublic, 'POST', {
      action: 'accept', token, phoneConfirmed: '07700900423', journeyConfirmed: true, termsAccepted: true,
    });
    assert.equal(accept.status, 400);
    assert.match(String(accept.payload.error), /expired/);
    assert.equal((await row(id)).status, 'awaiting_customer_confirmation');
  });
  await check('a disputed booking cannot be allocated a driver', async () => {
    const id = await seed('dispute');
    await quote(id, { paymentRequirement: 'later', paymentDescription: 'full', paymentLinkUrl: '' });
    const token = await quoteToken(id);
    const missing = await publicCall(flow.quotePublic, 'POST', { action: 'dispute', token });
    assert.equal(missing.status, 400);
    const disputed = await publicCall(flow.quotePublic, 'POST', { action: 'dispute', token, disputeConfirmed: true });
    assert.equal(disputed.status, 200);
    assert.equal((await row(id)).status, 'disputed');
    const guard = require('../functions/lib/bookings/dispatchGuard');
    assert.match(guard.dispatchBlockReason(await row(id)), /disputed/);
  });
  await check('a guest request without a telephone number is rejected', async () => {
    const result = await publicCall(flow.submitWebsiteQuote, 'POST', {
      name: 'Emulator Guest', email: 'guest@example.invalid', phone: '',
      pickup: 'Oxford', destination: 'Heathrow', date: '2027-01-10', time: '09:30',
      vehicleType: 'standard', passengers: '1', luggage: '1', bookingType: 'one_way',
      paymentMethod: 'cash', termsAccepted: true, termsVersion: '2026-12-09',
      submissionId: 'emulator-missing-phone-01',
    });
    assert.equal(result.status, 400);
    assert.match(String(result.payload.error), /mobile number is required/i);
  });
  await check('an already confirmed booking without a new acceptance stays confirmed', async () => {
    const id = await seed('legacy-confirmed');
    await db.collection('bookings').doc(id).update({ status: 'confirmed', adminStatus: 'confirmed', customerStatus: 'confirmed' });
    const guard = require('../functions/lib/bookings/dispatchGuard');
    assert.equal(guard.dispatchBlockReason(await row(id)), '');
    assert.equal((await row(id)).status, 'confirmed');
  });
  console.log('emulator scenarios passed. No emails sent and no payment provider contacted.');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await db.terminate();
  await admin.app().delete();
});
