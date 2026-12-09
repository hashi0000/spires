import * as functions from "firebase-functions/v1";
import { searchLocationSuggestions } from "./places";

function cors(res: functions.Response) {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type");
}

/** Public location search. The API key stays on the server. */
export const searchLocations = functions.https.onRequest(async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") {
    res.status(204).send("");
    return;
  }
  if (req.method !== "GET") {
    res.status(405).json({ ok: false, error: "Use GET." });
    return;
  }
  const placeId = String(req.query.placeId || "").trim();
  const query = String(req.query.q || "").trim().slice(0, 120);
  try {
    if (placeId) {
      res.json({ ok: true, suggestion: null });
      return;
    }
    if (query.length < 3) {
      res.json({ ok: true, provider: "curated", attribution: "© OpenStreetMap contributors", suggestions: [] });
      return;
    }
    const result = await searchLocationSuggestions({ query });
    res.json({ ok: true, provider: result.provider, attribution: result.attribution, suggestions: result.suggestions });
  } catch {
    res.json({ ok: true, provider: "curated", suggestions: [] });
  }
});
