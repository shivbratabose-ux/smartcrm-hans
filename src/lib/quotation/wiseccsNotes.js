// Commercial notes for a WiseCCS® quote (9 Dec 2026), in line with the WiseCCS®
// MSA & EULA (public/legal/msa-eula-wiseccs.html). The general notes speak of a
// 30-day validity, a prepayment discount, AMC and "recurring fees billed in
// advance", which do not fit the WiseCCS models (under TRS the operator is not
// invoiced at all). The revenue share, statement and hybrid rule print under the
// price table, and billing in the Payment terms section, so they are not repeated.
// Pure: unit-tested in scripts/test-wiseccs-quote.mjs.
import { SERVICES_GROUP } from "./productGroups.js";

export const WISECCS_PRODUCT_IDS = ["WiseCCS"];

/** True when the quote has WiseCCS and nothing else but shared services. */
export const isWiseCcsOnly = (productIds = []) => {
  const ids = productIds.filter(Boolean);
  return ids.some((id) => WISECCS_PRODUCT_IDS.includes(id))
    && ids.every((id) => WISECCS_PRODUCT_IDS.includes(id) || id === SERVICES_GROUP);
};

/**
 * The numbered commercial notes for a WiseCCS quote.
 * validDays: how long the quote stays open; international: customer outside India;
 * hasTrade: charges billed to the trade (TRS); hasInvoiced: fees invoiced to the customer (hybrid, subscription, one-time); gstPct: India GST rate.
 */
export function wiseccsNotesText({ validDays = 7, international = false, hasTrade = false, hasInvoiced = false, gstPct = 18 } = {}) {
  const days = Number(validDays) > 0 ? Math.round(Number(validDays)) : 7;
  const gst = Number(gstPct) || 18;
  const notes = [
    `This quotation is valid for ${days} day${days === 1 ? "" : "s"} from its date.`,
    international
      ? "Prices exclude taxes. Any tax, duty or withholding in your country is borne by you, as set out in the WiseCCS® MSA & EULA."
      : hasInvoiced && `GST at ${gst}% is charged in addition on the fees invoiced to you; any statutory change is charged at actuals.`,
    !international && hasTrade && `GST at ${gst}% is charged to the trade on the charges billed to it. Your invoice for the revenue share carries GST as applicable.`,
    "Rates rise by 10% at each annual renewal of the term, unless agreed otherwise in writing.",
    "Charges of customs, message network, bank and other third-party systems, hardware, and travel and stay for on-site work not quoted here, are not included.",
  ].filter(Boolean);
  return notes.map((t, i) => `${i + 1}. ${t}`).join("\n");
}
