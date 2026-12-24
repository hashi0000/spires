# Journey date, duplicate leg and payment audit

Read-only audit on 24 December 2026. No booking records were changed.

## Ben, SPMXTALT3N6A752C01

One Firestore document, id `VgGN5YBJk0fMMEZxiwXx`, revision 6, status confirmed.

Authoritative fields:

- Outbound pickup: 26 January 2027 at 13:00, stored in `pickupTime`.
- `dateTime` is 18 December 2026, the recorded booking time, not the journey date.
- Return date: `returnDate` and `returnArrivalDate` are 5 February 2027.
- Return flight CX255, terminal 3, scheduled arrival 06:50.
- `returnAirportCollection` true, `returnCollectionArrangement` flight_monitored.
- `returnPickupTime` and `returnDateTime` are empty.
- `openReturn` is true, which is inconsistent with a flight-monitored collection.
- Fare £212, `paymentStatus` paid, `amountReceivedPence` 21200.

No second document shares this booking number. The visible duplicate was not a duplicate Firestore record.

## Cause

Driver Hub dated a return only from `returnPickupTime` or `returnDateTime`. A stored `returnDate` was ignored, so the return was grouped under Time not recorded.

Family Jobs and assigned-driver lists also omitted `returnDate`, arrival dates, landing times, terminals and collection arrangement. A family device therefore could not see the flight-monitored return date even after the display is corrected, until those operational fields are included.

Admin `hasTimedReturn` treated a return without a fixed pickup time as having no return leg. That hid the return from some office journey lists.

The Admin return form offered only a fixed pickup time or return time to be confirmed. A flight-monitored return could be saved with a date and flight, an empty pickup time, and `openReturn` true.

Payment on Ben's document is consistent: paid in full. A fully paid return can still look unpaid if the Driver Hub recalculates from a payload that omitted receipt fields, or if a legacy paid flag has no recorded amount. The software now keeps the receipt fields and does not request payment when the booking is fully paid.

## Other affected confirmed bookings

Return date present, pickup time empty, flight-monitored:

- SPMXTALT3N6A752C01, Ben, CX255, 5 February 2027, paid.
- SPMWNCVWMO9FA4EA52, Craig Carter, BA060, 2 March 2027, part paid.

Flight-monitored returns also marked open return:

- CUST925FBD, Edith Lai, CX 255, return pickup time present.
- SPMXN5AHMR6F026583, Nacho Gimenez, BA250, return pickup time present.
- SPMWNCVWMO9FA4EA52, Craig Carter.
- SPMXTALT3N6A752C01, Ben.
- SPMWTK8SEB61F6BBCF, Daniel Crouch, return flight number missing, return pickup time present. This return date is 27 November 2026.
- SPMW9AE1PX21C26704, Frances, TOM4319, return pickup time present.
- SPMWXXKC79C7FB75BD, completed, BA437, return date 4 December 2026.
- SP008841, completed, return flight number missing, return date 25 November 2026.

No duplicate booking numbers were found. No confirmed outbound was missing both `pickupTime` and `dateTime`.

Legacy paid flags with no recorded amount remain on older confirmed records, including SP514455, BK1767620962141, BK1767620965967, SP201588, SP595528, SP968470, SP742099, CUSTB0NOJ5, CUSTHOV2GB, SP968088 and CUSTUBVQKF. Those are payment-record gaps, not duplicate journeys.

## Remediation

Software now reads the stored journey date separately from the pickup time, shows flight-monitored collections on that date, and keeps each booking leg once.

Live records were not changed. A dry-run review is in `functions/scripts/corrections/flight-monitored-open-return-review.mjs`. It proposes clearing `openReturn` on flight-monitored returns and does not write. Approval is required before any production correction. Rollback would restore the previous `openReturn` value from the audit trail of that later run.
