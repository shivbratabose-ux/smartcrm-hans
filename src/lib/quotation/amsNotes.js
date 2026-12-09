// AMS® quotes: the commercial notes the builder writes when every product on
// the quote is an AMS filing service. They follow the AMS® MSA & EULA
// (public/legal/msa-eula-ams.html) instead of the general software notes
// (prepayment discount, AMC, SLAs), which do not apply to a pay-per-use
// filing service.

export const AMS_PRODUCT_IDS = ["AMSOcean", "AMSAir", "AMSIGM"];

/** True when there is at least one product and all are AMS services. */
export const isAmsOnly = (productIds = []) => {
  const ids = productIds.filter(Boolean);
  return ids.length > 0 && ids.every((id) => AMS_PRODUCT_IDS.includes(id));
};

/**
 * The numbered commercial notes for an AMS quote.
 * validDays: how long the quote stays open; hasOneTime: a registration fee is quoted.
 */
export function amsNotesText({ validDays = 7, hasOneTime = false } = {}) {
  const days = Number(validDays) > 0 ? Math.round(Number(validDays)) : 7;
  const notes = [
    `This quotation is valid for ${days} day${days === 1 ? "" : "s"} from its date.`,
    hasOneTime && "The one-time registration charge is payable with the order.",
    "Usage charges are invoiced by the 5th day of each month on the jobs created in the previous month, and are payable in full by the 15th of the same month.",
    "GST and other government levies are charged extra. Other than TDS, no deductions are allowed.",
    "Customs receipted charges, bank challans, penalties and levies are on the customer's account.",
    "The services are provided under the AMS® Master Services Agreement & EULA, which also covers confidentiality and data protection. The accepted quotation is the Order Form under it.",
  ].filter(Boolean);
  return notes.map((t, i) => `${i + 1}. ${t}`).join("\n");
}
