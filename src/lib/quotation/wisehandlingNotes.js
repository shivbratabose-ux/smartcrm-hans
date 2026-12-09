// Commercial notes for a WiseHandling® quote (9 Dec 2026). The general notes speak
// of a 30-day validity, a prepayment discount and "recurring fees billed in
// advance", which do not fit per-flight charges billed in arrears, and say nothing
// of the AMC on a licence. Billing is in the Payment terms section, so it is not repeated.
// Pure: unit-tested in scripts/test-wisehandling-quote.mjs.
import { SERVICES_GROUP } from "./productGroups.js";

export const WISEHANDLING_PRODUCT_IDS = ["WiseHandling"];

/** True when the quote has WiseHandling and nothing else but shared services. */
export const isWiseHandlingOnly = (productIds = []) => {
  const ids = productIds.filter(Boolean);
  return ids.some((id) => WISEHANDLING_PRODUCT_IDS.includes(id))
    && ids.every((id) => WISEHANDLING_PRODUCT_IDS.includes(id) || id === SERVICES_GROUP);
};

/**
 * The numbered commercial notes for a WiseHandling quote.
 * validDays: how long the quote stays open; international: customer outside India;
 * perFlight: a per-flight (SaaS) charge is quoted; licence: a perpetual licence is quoted; gstPct: India GST rate.
 */
export function wisehandlingNotesText({ validDays = 7, international = false, perFlight = false, licence = false, gstPct = 18 } = {}) {
  const days = Number(validDays) > 0 ? Math.round(Number(validDays)) : 7;
  const gst = Number(gstPct) || 18;
  const notes = [
    `This quotation is valid for ${days} day${days === 1 ? "" : "s"} from its date.`,
    international
      ? "Prices exclude taxes. Any tax, duty or withholding in your country is borne by you."
      : `GST at ${gst}% is charged in addition; any statutory change is charged at actuals.`,
    perFlight && "Per-flight charges are billed monthly in arrears on the flights handled, subject to the minimum monthly charge where one is shown above.",
    licence && "The licence fee is one-time. Annual maintenance (AMC) starts from year 2, at the rate shown above.",
    "GSE trackers and their installation, SIM plans, field engineers, hardware, third-party licences, and travel and stay for on-site work are not included unless quoted above.",
  ].filter(Boolean);
  return notes.map((t, i) => `${i + 1}. ${t}`).join("\n");
}
