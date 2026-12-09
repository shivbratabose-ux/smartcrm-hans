// Commercial notes for an E-Annex Ultra quote (9 Dec 2026). The general notes
// speak of recurring fees, prepayment and a 30-day validity, which do not apply
// to a licence per location with AMC. The AMC line itself is added by the
// builder from the quote's AMC (amcTermText), so it is not repeated here.
// Pure: unit-tested in scripts/test-eannex-quote.mjs.

export const EANNEX_PRODUCT_IDS = ["EANNEX"];

/** True when every product on the quote is E-Annex Ultra. */
export const isEannexOnly = (productIds = []) => {
  const ids = productIds.filter(Boolean);
  return ids.length > 0 && ids.every((id) => EANNEX_PRODUCT_IDS.includes(id));
};

/**
 * The numbered commercial notes for an E-Annex Ultra quote.
 * validDays: how long the quote stays open; hasLicence: a licence (not only services) is quoted.
 */
export function eannexNotesText({ validDays = 7, hasLicence = false } = {}) {
  const days = Number(validDays) > 0 ? Math.round(Number(validDays)) : 7;
  const notes = [
    `This quotation is valid for ${days} day${days === 1 ? "" : "s"} from its date.`,
    hasLicence && "Each licence covers one location (branch), for up to 1+4 users; every further location is a licence of its own.",
  ].filter(Boolean);
  return notes.map((t, i) => `${i + 1}. ${t}`).join("\n");
}
