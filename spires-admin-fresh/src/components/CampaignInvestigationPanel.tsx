import React, { useMemo, useState } from "react";
import type { Booking } from "../types/types";
import { conversionMatch, investigateCampaign, type CampaignMetric } from "../utils/campaignInvestigation";
import { formatGbp } from "../utils/advertisingResults";

export default function CampaignInvestigationPanel({
  bookings,
  campaigns,
  from,
  to,
  onOpenBooking,
}: {
  bookings: Booking[];
  campaigns: CampaignMetric[];
  from: string;
  to: string;
  onOpenBooking?: (bookingId: string) => void;
}) {
  const [name, setName] = useState("Oxford Airport Transfers");
  const [rangeFrom, setRangeFrom] = useState("2026-11-23");
  const [rangeTo, setRangeTo] = useState("2026-11-29");
  const result = useMemo(() => investigateCampaign({
    campaignName: name,
    from: rangeFrom,
    to: rangeTo,
    bookings,
    campaigns,
  }), [name, rangeFrom, rangeTo, bookings, campaigns]);
  const match = useMemo(() => conversionMatch(campaigns, bookings, from, to), [campaigns, bookings, from, to]);

  return (
    <section className="advertising-results__panel">
      <h2>Campaign investigation</h2>
      <p>Google Ads conversions stay separate from Spires bookings. Verified means a consented click id. Likely means someone said Google Ads. Unknown stays visible.</p>
      <form className="advertising-results__filters" onSubmit={(event) => event.preventDefault()}>
        <label>Campaign <input className="form-input" value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>From <input className="form-input" type="date" value={rangeFrom} onChange={(event) => setRangeFrom(event.target.value)} /></label>
        <label>To <input className="form-input" type="date" value={rangeTo} onChange={(event) => setRangeTo(event.target.value)} /></label>
        <button type="button" className="btn btn-secondary" onClick={() => { setName("Oxford Airport Transfers"); setRangeFrom("2026-11-23"); setRangeTo("2026-11-29"); }}>23 to 29 November 2026</button>
      </form>
      <p>Spend {result.spendPence == null ? "not stored for this name" : formatGbp(result.spendPence)}. Clicks {result.clicks == null ? "not stored" : result.clicks}. Google Ads conversions {result.googleAdsConversions == null ? "not stored" : result.googleAdsConversions}.</p>
      <p>{result.metricNote}</p>
      <p>WhatsApp records in the range: {result.whatsappInPeriod}. Records with no advertising source: {result.unknownInPeriod}.</p>
      <p>{match}</p>
      <div className="table-scroll">
        <table className="plain-table">
          <thead><tr><th>Date</th><th>Record</th><th>Status</th><th>Channel</th><th>Attribution</th><th>Link</th><th>Completed revenue</th><th>Payments</th></tr></thead>
          <tbody>
            {result.leads.length ? result.leads.map((lead) => (
              <tr key={`${lead.bookingId}-${lead.link}`}>
                <td>{lead.date}</td>
                <td>{onOpenBooking ? <button type="button" className="btn btn-secondary" onClick={() => onOpenBooking(lead.bookingId)}>{lead.bookingNumber}</button> : lead.bookingNumber}</td>
                <td>{lead.status}</td>
                <td>{lead.channel}</td>
                <td>{lead.attribution}</td>
                <td>{lead.link}. {lead.detail}</td>
                <td>{formatGbp(lead.revenuePence)}</td>
                <td>{formatGbp(lead.paymentsPence)}</td>
              </tr>
            )) : <tr><td colSpan={8}>No Spires enquiry, WhatsApp lead or booking in this range can be linked, including the unknown ones selected for review.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
