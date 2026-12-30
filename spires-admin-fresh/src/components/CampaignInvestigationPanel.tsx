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
  const result = useMemo(() => investigateCampaign({
    campaignName: name,
    from,
    to,
    bookings,
    campaigns,
  }), [name, from, to, bookings, campaigns]);
  const match = useMemo(() => conversionMatch(campaigns, bookings, from, to), [campaigns, bookings, from, to]);

  return (
    <details className="advertising-results__panel campaign-review">
      <summary>Campaign investigation</summary>
      <p>Showing {from} to {to}. Change the dates in Advertising results.</p>
      <p>Google Ads conversions stay separate from Spires bookings. Verified means a consented click id. Likely means someone said Google Ads. Unknown stays visible.</p>
      <form className="advertising-results__filters" onSubmit={(event) => event.preventDefault()}>
        <label>Campaign <input className="form-input" value={name} onChange={(event) => setName(event.target.value)} /></label>
        <button type="button" className="btn btn-secondary" onClick={() => setName("Oxford Airport Transfers")}>Reset campaign</button>
      </form>
      <p>Spend {result.spendPence == null ? "not stored for this name" : formatGbp(result.spendPence)}. Clicks {result.clicks == null ? "not stored" : result.clicks}. Google Ads conversions {result.googleAdsConversions == null ? "not stored" : result.googleAdsConversions}.</p>
      <p>{result.metricNote}</p>
      <p>WhatsApp records in the range: {result.whatsappInPeriod}. Records with no advertising source: {result.unknownInPeriod}.</p>
      <p>{match}</p>
      <div className="table-scroll" role="region" aria-label="Campaign bookings" tabIndex={0}>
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
    </details>
  );
}
