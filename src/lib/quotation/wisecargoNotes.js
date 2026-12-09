// Commercial notes for a WiseCargo® quote (9 Dec 2026), in line with the
// WiseCargo® MSA & EULA (public/legal/msa-eula-wisecargo.html). The general
// notes speak of a 30-day validity, a prepayment discount and GST for every
// customer, which do not fit a WiseCargo quote. Payment milestones and the
// subscription billing are in the Payment terms section, and any AMC line is
// added by the builder (amcTermText), so they are not repeated here.
// Pure: unit-tested in scripts/test-wisecargo-quote.mjs.
import { SERVICES_GROUP } from "./productGroups.js";

export const WISECARGO_PRODUCT_IDS = ["WiseCargo"];

/** True when the quote has WiseCargo and nothing else but shared services (implementation, migration, e-AWB). */
export const isWiseCargoOnly = (productIds = []) => {
  const ids = productIds.filter(Boolean);
  return ids.some((id) => WISECARGO_PRODUCT_IDS.includes(id))
    && ids.every((id) => WISECARGO_PRODUCT_IDS.includes(id) || id === SERVICES_GROUP);
};

/**
 * The numbered commercial notes for a WiseCargo quote.
 * validDays: how long the quote stays open; international: customer outside India;
 * hasSubscription: a subscription is quoted; gstPct: India GST rate. (Charges on actual use are
 * explained under the price table, so they are not repeated here.)
 */
export function wisecargoNotesText({ validDays = 7, international = false, hasSubscription = false, gstPct = 18 } = {}) {
  const days = Number(validDays) > 0 ? Math.round(Number(validDays)) : 7;
  const notes = [
    `This quotation is valid for ${days} day${days === 1 ? "" : "s"} from its date.`,
    international
      ? "Prices exclude taxes. Any tax, duty or withholding in your country is borne by you, as set out in the WiseCargo® MSA & EULA."
      : `GST at ${Number(gstPct) || 18}% is charged in addition; any statutory change is charged at actuals.`,
    hasSubscription && "The subscription rises by 10% at each annual renewal, unless agreed otherwise in writing.",
    "Charges of third-party systems (message networks, CASS, customs and the like), hardware, handheld devices, and travel and stay for on-site work are not included unless quoted.",
  ].filter(Boolean);
  return notes.map((t, i) => `${i + 1}. ${t}`).join("\n");
}
