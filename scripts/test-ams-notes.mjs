// AMS® quotes: commercial notes that follow the AMS MSA, and the MSA page itself.
// Run: node scripts/test-ams-notes.mjs
import { readFileSync } from "node:fs";
import { amsNotesText, isAmsOnly } from "../src/lib/quotation/amsNotes.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`}`);
};

check("AMS only: one or more AMS products and nothing else", [isAmsOnly(["AMSOcean"]), isAmsOnly(["AMSAir", "AMSIGM"]), isAmsOnly(["AMSOcean", "iCAFFE"]), isAmsOnly([]), isAmsOnly([undefined])], [true, true, false, false, false]);

const withReg = amsNotesText({ validDays: 7, hasOneTime: true });
check("notes are numbered from 1", withReg.split("\n").map((l) => l.match(/^(\d+)\. /)?.[1]), ["1", "2", "3"]);
check("validity follows the quote's days", [withReg.includes("valid for 7 days"), amsNotesText({ validDays: 1 }).includes("valid for 1 day from"), amsNotesText({ validDays: 0 }).includes("valid for 7 days")], [true, true, true]);
check("three notes: validity, registration, governing agreement", withReg.split("\n").length, 3);
check("registration line only when a one-time charge is quoted", [withReg.includes("registration charge is payable with the order"), amsNotesText({}).includes("registration charge")], [true, false]);
check("no repeat of the payment terms, GST or customs charges (they print in their own sections)", ["invoiced by the 5th", "15th", "GST", "TDS", "receipted charges"].map((w) => withReg.includes(w)), [false, false, false, false, false]);
check("no software notes (prepayment, AMC, SLAs, billed in advance, 30 days)", ["prepayment", "AMC", "SLA", "in advance", "30 days"].map((w) => withReg.includes(w)), [false, false, false, false, false]);
check("points to the AMS MSA as the governing agreement", withReg.includes("AMS® Master Services Agreement & EULA"), true);

const page = readFileSync(new URL("../public/legal/msa-eula-ams.html", import.meta.url), "utf8");
check("MSA: no undefined 'Functional Specifications', no unused 'Governmental Action'", [/FUNCTIONAL SPECIFICATIONS|Functional Specifications/.test(page), page.includes("Governmental Action")], [false, false]);
check("MSA: definitions numbered 1.1 to 1.19 without gaps", [...page.matchAll(/<p>1\.(\d+) /g)].map((m) => +m[1]), Array.from({ length: 19 }, (_, i) => i + 1));
const c182 = page.slice(page.indexOf("<p>18.2 "), page.indexOf("<p>18.3 "));
check("MSA 18.2: returning the customer's information is subject to the five-year records", c182.includes("subject to Clause 15.1"), true);
check("MSA 18.2: the customer returns copies of the user guides, not the hosted service", [c182.includes("copies of the Associated Documentation"), c182.includes("return the Agreed Service")], [true, false]);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
