// Paste / type updates on the Targets page (src/utils/targetPaste.js).
// Run: node scripts/test-target-paste.mjs
import { findPeriod, parseAmountLakh, matchUser, parseTargetText, planTargetUpdates, validateTarget, aiChangesToRows } from "../src/utils/targetPaste.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`}`);
};

// Sample org (no real names): a VP at the top, one line manager with two reps.
const users = [
  { id: "vp", name: "Vera Patel" },
  { id: "mgr", name: "Manoj Gupta" },
  { id: "r1", name: "Ravi Kumar" },
  { id: "r2", name: "Ravi Shah" },
  { id: "r3", name: "Sita Rao", email: "sita@example.com" },
];
const products = [{ id: "iCAFFE", name: "iCAFFE" }, { id: "WiseCargo", name: "WiseCargo" }, { id: "WiseCCS", name: "WiseCCS" }];
const verticals = ["Freight Forwarder", "CHA / End Customer"];
const pctx = { users, products, verticals, defaultPeriod: "2026-Q3" };
const mgrOf = { r1: "mgr", r2: "mgr", r3: "mgr", mgr: "vp" };
const vctx = {
  salesManagerOf: (u) => mgrOf[u] || null,
  isOwnerRow: (u) => u === "mgr" || u === "vp",
  userName: (u) => users.find((x) => x.id === u)?.name || u,
  money: (n) => `₹${n}L`,
  productName: (p) => p,
  blank: { userId: "", period: "", product: "All", vertical: "", targetValue: 0, achievedValue: 0, targetDeals: 0, achievedDeals: 0, targetCalls: 0, achievedCalls: 0 },
};
let n = 0; vctx.newId = () => `new${++n}`;
const pick = (r) => ({ userId: r.userId, period: r.period, product: r.product, vertical: r.vertical, targetValue: r.targetValue, targetDeals: r.targetDeals, targetCalls: r.targetCalls, errors: r.errors });

// ── Periods ──
check("periods: 2026-Q3, Q3 2026-27, 2026-27 Q3, Q3 FY27, FY27 Q3, Q3 FY2027, Q3 26-27, Q3 2026",
  ["2026-Q3", "Q3 2026-27", "2026-27 Q3", "Q3 FY27", "FY27 Q3", "Q3 FY2027", "Q3 26-27", "Q3 2026"].map((s) => findPeriod(s)?.period),
  Array(8).fill("2026-Q3"));
check("Q4 FY27 is Jan–Mar 2027, stored as 2026-Q4", findPeriod("Q4 FY27").period, "2026-Q4");
check("a bare Q2 takes the default period's FY", findPeriod("Q2", "2026-Q3"), { period: "2026-Q2", span: [0, 2], assumedFy: true });
check("no period and no default → null", findPeriod("Ravi 30L"), null);

// ── Amounts ──
check("amounts: 30L, 30 lakh, 2.5 Cr, ₹30,00,000, 3000000, 500k, 45, Rs 1,20,00,000",
  ["30L", "30 lakh", "2.5 Cr", "₹30,00,000", "3000000", "500k", "45", "Rs 1,20,00,000"].map(parseAmountLakh),
  [30, 30, 250, 30, 30, 5, 45, 120]);

// ── Names ──
check("full name wins over a shared first name", matchUser("ravi kumar", users), { userId: "r1" });
check("a first name shared by two people is an error, not a guess", matchUser("Ravi", users).error, '"ravi" matches Ravi Kumar, Ravi Shah; use the full name');
check("a unique first or last name works, with 's", [matchUser("Sita's", users).userId, matchUser("Gupta", users).userId], ["r3", "mgr"]);
check("an email works", matchUser("sita@example.com", users).userId, "r3");
check("an unknown name is an error", matchUser("Zubin", users).error, 'no user named "zubin"');

// ── Plain lines ──
const lines = parseTargetText([
  "Ravi Kumar Q3 2026-27 iCAFFE 30L 8 deals 40 calls",
  "Set Sita's 2026-Q4 target to 2.5 Cr",
  "Manoj Gupta, Q3, 60, 20, 90",
  "Ravi Shah Freight Forwarder WiseCargo ₹12,00,000",
  "Ravi 2026-Q3 10L",
].join("\n"), pctx);
check("a full sentence: name, period, product, amount, deals, calls", pick(lines[0]),
  { userId: "r1", period: "2026-Q3", product: "iCAFFE", vertical: "", targetValue: 30, targetDeals: 8, targetCalls: 40, errors: [] });
check("'Set X's period target to 2.5 Cr' → company-wide, 250 lakh", pick(lines[1]),
  { userId: "r3", period: "2026-Q4", product: "All", vertical: "", targetValue: 250, errors: [] });
check("bare numbers in order are target, deals, calls; bare Q3 uses the default FY", pick(lines[2]),
  { userId: "mgr", period: "2026-Q3", product: "All", vertical: "", targetValue: 60, targetDeals: 20, targetCalls: 90, errors: [] });
check("vertical + product + rupee amount; no period → the default, with a note", [pick(lines[3]), lines[3].notes],
  [{ userId: "r2", period: "2026-Q3", product: "WiseCargo", vertical: "Freight Forwarder", targetValue: 12, errors: [] }, ["no period given; used 2026-Q3"]]);
check("an ambiguous name stops the line", lines[4].errors, ['"ravi" matches Ravi Kumar, Ravi Shah; use the full name']);

// ── Review fixes ──
const fx = parseTargetText([
  "Sita Rao 2026-Q3 ₹2.5 Cr",
  "Sita Rao 2026-Q3 Rs 40 lakh",
  "Ravi Kumar and Sita Rao 2026-Q3 10L",
  "Ravi Kumar 2026-Q3 WiseFoo 30L",
  "Ravi Kumar Q5 30L",
  "Ravi Kumar 2026-Q3 Freight Forwarders 30L",
].join("\n"), pctx);
check("₹ with a unit: '₹2.5 Cr' = 250, 'Rs 40 lakh' = 40", [fx[0].targetValue, fx[1].targetValue, fx[0].errors, fx[1].errors], [250, 40, [], []]);
check("two full names of different length on one line is an error", fx[2].errors, ["more than one person named (Ravi Kumar, Sita Rao); one target per line"]);
check("a longer name that contains a shorter one picks the longer person",
  matchUser("Ravi Kumar Singh", [...users, { id: "r9", name: "Ravi Kumar Singh" }]).userId, "r9");
check("an unknown product, quarter or vertical is an error, not a company-wide target",
  [fx[3].errors, fx[4].errors, fx[5].errors], [['didn\'t understand "wisefoo"'], ['didn\'t understand "q5"'], ['didn\'t understand "freight forwarders"']]);

const odd = [{ id: "d1", name: "Neil D'Souza" }, { id: "k1", name: "R. K. Sharma" }];
const oddRows = parseTargetText("Neil D'Souza 2026-Q3 10L\nR. K. Sharma 2026-Q3 12L\nSet R.K. Sharma's Q3 target to 14L", { ...pctx, users: odd });
check("names with an apostrophe or initials are understood in full", oddRows.map((r) => [r.userId, r.targetValue, r.errors]),
  [["d1", 10, []], ["k1", 12, []], ["k1", 14, []]]);

// ── The Export layout, pasted back (tab-separated, as Excel copies it) ──
const exported = [
  "Salesperson\tLine Manager\tPeriod\tProduct\tVertical\tTarget (L)\tAchieved (L)\tGap (L)\t% Achievement\tTarget Deals\tAchieved Deals\tTarget Calls\tAchieved Calls",
  "Ravi Kumar\tManoj Gupta\t2026-Q3\tAll Products\t\t25\t40\t-15\t160\t6\t9\t30\t44",
  "Sita Rao\tManoj Gupta\t2026-Q3\tWiseCCS\tCHA / End Customer\t15\t0\t15\t0\t3\t0\t20\t0",
  "Nobody Here\tManoj Gupta\t2026-Q3\tAll Products\t\t5\t0\t5\t0\t1\t0\t1\t0",
].join("\n");
const tab = parseTargetText(exported, pctx);
check("Export rows read by header; Achieved / Gap / % / Line Manager ignored", tab.slice(0, 2).map(pick), [
  { userId: "r1", period: "2026-Q3", product: "All", vertical: "", targetValue: 25, targetDeals: 6, targetCalls: 30, errors: [] },
  { userId: "r3", period: "2026-Q3", product: "WiseCCS", vertical: "CHA / End Customer", targetValue: 15, targetDeals: 3, targetCalls: 20, errors: [] },
]);
check("line numbers follow the pasted text (header is line 1)", tab.map((r) => r.line), [2, 3, 4]);
check("an unknown person in a table row is an error", tab[2].errors, ['no user named "nobody here"']);
const csv = parseTargetText('Owner,Quarter,Target\n"Kumar, Ravi",Q3 FY27,"1,20,00,000"', pctx);
check("CSV with quotes, surname first; rupees in a target column → lakh", [csv[0].userId, csv[0].period, csv[0].targetValue], ["r1", "2026-Q3", 120]);
check("two different people on one line is an error", matchUser("Sita and Manoj", users).error, "more than one person named (Sita Rao, Manoj Gupta); one target per line");

// ── Plan: update vs add, checks, team cap ──
const existing = [
  { id: "t_mgr", userId: "mgr", period: "2026-Q3", product: "All", vertical: "", targetValue: 50, targetDeals: 10, targetCalls: 0, achievedValue: 33 },
  { id: "t_r1", userId: "r1", period: "2026-Q3", product: "All", vertical: "", targetValue: 20, targetDeals: 5, targetCalls: 25, achievedValue: 12 },
  { id: "t_old", userId: "r3", period: "2026-Q3", product: "All", vertical: "", targetValue: 9, isDeleted: true },
];
const plan = (text) => planTargetUpdates(parseTargetText(text, pctx), existing, vctx);

let p = plan("Ravi Kumar 2026-Q3 25L");
check("same person + period + product + vertical → update, other fields kept, achieved untouched",
  [p[0].status, p[0].before.targetValue, p[0].after.targetValue, p[0].after.targetDeals, p[0].after.achievedValue, p[0].after.id], ["update", 20, 25, 5, 12, "t_r1"]);
p = plan("Ravi Kumar 2026-Q3 iCAFFE 10L");
check("a different product → a new target", [p[0].status, p[0].after.product, p[0].after.id.startsWith("new")], ["add", "iCAFFE", true]);
p = plan("Ravi Kumar 2026-Q3 9 deals");
check("only deals given → update deals, keep the target", [p[0].status, p[0].after.targetValue, p[0].after.targetDeals], ["update", 20, 9]);
p = plan("Ravi Kumar 2026-Q3 20L");
check("no change → 'same', nothing to save", p[0].status, "same");
p = plan("Sita Rao 2026-Q3 8L");
check("a soft-deleted target does not count: adds a new one", p[0].status, "add");
p = plan("Ravi Shah 2026-Q3 5 deals");
check("a new target with no amount fails the 'Target must be > 0' check", [p[0].status, p[0].errors], ["error", ["Target must be > 0"]]);
p = plan("Ravi Shah 2026-Q3 40L");
check("team cap: members may not exceed the manager's team target", [p[0].status, p[0].errors[0]],
  ["error", "Manoj Gupta's team target for 2026-Q3 is ₹50L and ₹20L is already allocated — at most ₹30L is left. Raise the team target first, or reduce another member's."]);
p = plan("Ravi Shah 2026-Q3 40L\nManoj Gupta 2026-Q3 80L");
check("raising the team target in the same paste counts first, whatever the line order", p.map((r) => r.status), ["add", "update"]);
p = plan("Ravi Shah 2026-Q3 20L\nSita Rao 2026-Q3 20L");
check("rows are checked against the earlier rows of the same paste", [p[0].status, p[1].status, p[1].errors[0].includes("at most ₹10L is left")], ["add", "error", true]);
p = plan("Ravi Kumar 2026-Q3 22L\nRavi Kumar Q3 FY27 23L");
check("the same target twice in one paste is an error on the second line", [p[0].status, p[1].errors], ["update", ["same salesperson, period, product and vertical as line 1"]]);

// ── AI chat proposals go through the same plan ──
const ai = aiChangesToRows([
  { userId: "r1", period: "2026-Q3", product: "All", vertical: "", targetValue: 26.456, targetDeals: null, targetCalls: null, why: "Q2 achieved 24.05L + 10%" },
  { userId: "r9", period: "2026-Q3", product: "All", vertical: "", targetValue: 5, targetDeals: null, targetCalls: null, why: "" },
  { userId: "r3", period: "Q3", product: "WiseFoo", vertical: "Ports", targetValue: -4, targetDeals: 2.6, targetCalls: null, why: "" },
  { userId: "r2", period: "2026-Q3", product: "iCAFFE", vertical: "Freight Forwarder", targetValue: 12, targetDeals: 3, targetCalls: 10, why: "split" },
], pctx);
check("AI changes: known ids pass, numbers rounded, null = keep",
  [ai[0].userId, ai[0].targetValue, "targetDeals" in ai[0], ai[0].errors, ai[0].notes], ["r1", 26.46, false, [], ["Q2 achieved 24.05L + 10%"]]);
check("AI changes: unknown person, period, product, vertical and bad numbers are errors, not trusted",
  [ai[1].errors, ai[2].errors], [['unknown person "r9"'], ['period "Q3" not understood', 'unknown product "WiseFoo"', 'unknown vertical "Ports"', 'target "-4" is not a valid number']]);
p = planTargetUpdates(ai, existing, vctx);
check("AI changes are planned with the same checks (update / error / error / add within the team cap)",
  [p.map((r) => r.status), p[0].after.targetDeals], [["update", "error", "error", "add"], 5]);

// ── validateTarget, as the Add Target form uses it ──
check("form check: duplicate key is refused", Object.keys(validateTarget({ id: "x", userId: "r1", period: "2026-Q3", product: "All", vertical: "", targetValue: 5 }, existing, vctx)), ["period"]);
check("form check: editing the target itself is fine", validateTarget({ ...existing[1], targetValue: 21 }, existing, vctx), {});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
