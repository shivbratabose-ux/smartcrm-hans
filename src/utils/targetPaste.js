// Update targets / goals by pasting rows or typing lines.
//
// Two kinds of input, mixed freely:
//   • Rows copied from Excel or a CSV, with a header row. The Targets page's
//     Export layout works as-is (Achieved / Gap / % / Line Manager columns are
//     ignored), so the round trip is: Export → edit in Excel → paste back.
//   • Plain lines, one target per line, e.g.
//       Ravi Kumar Q3 2026-27 iCAFFE 30L 8 deals 40 calls
//       Set Ravi's 2026-Q4 target to 2.5 Cr
//
// Nothing is guessed: a name that matches no one, or more than one person, is
// an error on that line. Each line becomes an update of the existing target
// with the same salesperson + period + product + vertical (the uniqueness key
// the Add Target form and the database enforce), or a new target. Every line
// goes through the same checks as the Add Target form (validateTarget), in
// order, against the targets as they will stand after the lines before it.
// Achieved figures are never written: they are calculated from won deals.
//
// Plain JS (no JSX) so the Node tests can load it.

// ── Periods ──────────────────────────────────────────────────────────
// Stored as "YYYY-Qn", YYYY = the year the financial year starts (April).
// "FY27" (Indian usage) = 2026-27, so "Q3 FY27" → "2026-Q3".
const fyStartFromShort = (s) => {
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return (n < 100 ? 2000 + n : n) - 1;      // FY27 / FY2027 → starts 2026
};

const PERIOD_PATTERNS = [
  // Q3 2026-27, Q3 FY2026-27, Q3 FY 26-27
  { re: /\bq([1-4])\s*,?\s*(?:fy\s*)?(20\d{2}|\d{2})\s*[-–/]\s*(\d{2}|20\d{2})\b/i, key: (m) => `${m[2].length === 2 ? 2000 + Number(m[2]) : m[2]}-Q${m[1]}` },
  // 2026-27 Q3, FY2026-27 Q3
  { re: /\b(?:fy\s*)?(20\d{2})\s*[-–/]\s*(\d{2}|20\d{2})\s*,?\s*q([1-4])\b/i, key: (m) => `${m[1]}-Q${m[3]}` },
  // Q3 FY27, Q3-FY'27, Q3 FY2027
  { re: /\bq([1-4])\s*[-,]?\s*fy\s*'?(\d{2}|20\d{2})\b/i, key: (m) => `${fyStartFromShort(m[2])}-Q${m[1]}` },
  // FY27 Q3
  { re: /\bfy\s*'?(\d{2}|20\d{2})\s*[-,]?\s*q([1-4])\b/i, key: (m) => `${fyStartFromShort(m[1])}-Q${m[2]}` },
  // 2026-Q3, 2026 Q3 (the app's own key)
  { re: /\b(20\d{2})\s*[-/ ]?\s*q([1-4])\b/i, key: (m) => `${m[1]}-Q${m[2]}` },
  // Q3 2026 (read as the app's key 2026-Q3)
  { re: /\bq([1-4])\s*[-, ]\s*(20\d{2})\b/i, key: (m) => `${m[2]}-Q${m[1]}` },
];

/** Find a period in text. Returns { period, span:[start,end], assumedFy } or null.
 *  A bare "Q3" takes the financial year of `defaultPeriod`. */
export function findPeriod(text, defaultPeriod = "") {
  const s = String(text || "");
  for (const p of PERIOD_PATTERNS) {
    const m = p.re.exec(s);
    if (m) return { period: p.key(m), span: [m.index, m.index + m[0].length] };
  }
  const bare = /\bq([1-4])\b/i.exec(s);
  const fy = /^(\d{4})-Q[1-4]$/.exec(defaultPeriod || "");
  if (bare && fy) return { period: `${fy[1]}-Q${bare[1]}`, span: [bare.index, bare.index + bare[0].length], assumedFy: true };
  return null;
}

// ── Amounts (₹ lakh) ─────────────────────────────────────────────────
// "30L" / "30 lakh" → 30 · "2.5 Cr" → 250 · "₹30,00,000" → 30 · "500k" → 5.
// A plain number is lakh, unless it is 1,00,000 or more, which can only be
// rupees (1,00,000 lakh would be ₹1,000 Cr).
const AMOUNT_RE = /(₹|\brs\.?|\binr)?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)\s*(crores?|cr|lakhs?|lacs?|lac|l|k|thousand)?(?![a-z0-9])/i;

export function parseAmountLakh(text) {
  const m = AMOUNT_RE.exec(String(text || ""));
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const unit = (m[3] || "").toLowerCase();
  let lakh;
  if (unit.startsWith("cr")) lakh = n * 100;
  else if (unit.startsWith("l")) lakh = n;
  else if (unit === "k" || unit === "thousand") lakh = n / 100;
  else lakh = n >= 100000 ? n / 100000 : n;
  return Math.round(lakh * 100) / 100;
}

// ── Names ────────────────────────────────────────────────────────────
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const STOP = new Set(("set target targets goal goals to for of the is at as on in update change make put revenue abp aop " +
  "quarter fy q and with deal deals call calls all products product company wide companywide lakh lakhs lac l cr crore rs inr " +
  "new vertical please his her their from by be should will this that next").split(" "));

/** Who a line or cell names. Returns { userId } or { error }. */
export function matchUser(text, users) {
  const t = norm(text).replace(/['’]s\b/g, "");
  if (!t) return { error: "no salesperson named" };
  const live = (users || []).filter((u) => u && u.id && u.name);
  // 1. A full name (or email) in the text; the longest one wins.
  const full = live.filter((u) => new RegExp(`(^|[^a-z])${escapeRe(norm(u.name))}([^a-z]|$)`).test(t)
    || (u.email && t.includes(norm(u.email))));
  if (full.length) {
    // "Ravi Kumar Singh" also contains "Ravi Kumar": keep the longer one.
    // Two names that aren't part of each other are two people: an error.
    const best = full.filter((u) => !full.some((o) => o !== u && o.name.length > u.name.length && norm(o.name).includes(norm(u.name))));
    if (best.length === 1) return { userId: best[0].id };
    const names = [...new Set(best.map((u) => u.name))];
    if (names.length === 1) return { error: `"${names[0]}" matches more than one user` };
    return { error: `more than one person named (${names.join(", ")}); one target per line` };
  }
  // 2. A first or last name on its own.
  const words = t.split(/[^a-z]+/).filter((w) => w.length >= 2 && !STOP.has(w));
  const found = new Map();                // word → users it matches
  words.forEach((w) => {
    const hits = live.filter((u) => norm(u.name).split(" ").includes(w));
    if (hits.length) found.set(w, hits);
  });
  if (found.size === 0) return { error: words.length ? `no user named "${words.join(" ")}"` : "no salesperson named" };
  const people = new Set([...found.values()].flat().map((u) => u.id));
  if (people.size === 1) return { userId: [...people][0] };
  // "Kumar, Ravi": one person carries every name given.
  const all = [...people].filter((id) => [...found.values()].every((hits) => hits.some((u) => u.id === id)));
  if (all.length === 1 && found.size > 1) return { userId: all[0] };
  if (found.size === 1) {
    const [w, hits] = [...found.entries()][0];
    return { error: `"${w}" matches ${hits.map((u) => u.name).join(", ")}; use the full name` };
  }
  return { error: `more than one person named (${[...found.values()].flat().map((u) => u.name).join(", ")}); one target per line` };
}

// ── Products & verticals ─────────────────────────────────────────────
const ALL_PRODUCT_RE = /\b(all[ -]?products?|company[ -]?wide|overall|all)\b/i;

function findProduct(text, products) {
  const s = String(text || "");
  const list = [...(products || [])].flatMap((p) => [p.id, p.name].filter(Boolean).map((label) => ({ id: p.id, label })))
    .sort((a, b) => b.label.length - a.label.length);
  for (const { id, label } of list) {
    const m = new RegExp(`(^|[^a-z0-9])(${escapeRe(label)})(?![a-z0-9])`, "i").exec(s);
    if (m) { const start = m.index + m[1].length; return { product: id, span: [start, start + m[2].length] }; }
  }
  const all = ALL_PRODUCT_RE.exec(s);
  if (all) return { product: "All", span: [all.index, all.index + all[0].length] };
  return null;
}

function findVertical(text, verticals) {
  const s = String(text || "");
  const list = [...(verticals || [])].sort((a, b) => b.length - a.length);
  for (const v of list) {
    const m = new RegExp(`(^|[^a-z0-9])(${escapeRe(v)})(?![a-z0-9])`, "i").exec(s);
    if (m) { const start = m.index + m[1].length; return { vertical: v, span: [start, start + m[2].length] }; }
  }
  return null;
}

// ── One plain line ───────────────────────────────────────────────────
const cut = (s, span) => s.slice(0, span[0]) + " ".repeat(span[1] - span[0]) + s.slice(span[1]);

function parseLine(raw, ctx) {
  let rest = raw;
  const row = { raw, errors: [], notes: [] };
  // Deals and calls first, so their numbers are not read as the amount.
  const count = (re, field) => {
    const m = re.exec(rest);
    if (m) { row[field] = Number(m[1] ?? m[2]); rest = cut(rest, [m.index, m.index + m[0].length]); }
  };
  count(/\b(\d+)\s*(?:deals?|wins?)\b|\bdeals?\s*[:=]?\s*(\d+)\b/i, "targetDeals");
  count(/\b(\d+)\s*(?:calls?|meetings?)\b|\bcalls?\s*[:=]?\s*(\d+)\b/i, "targetCalls");

  const per = findPeriod(rest, ctx.defaultPeriod);
  if (per) {
    row.period = per.period; rest = cut(rest, per.span);
    if (per.assumedFy) row.notes.push(`FY taken as ${per.period.slice(0, 4)}-${String(Number(per.period.slice(0, 4)) + 1).slice(2)}`);
  } else if (ctx.defaultPeriod) { row.period = ctx.defaultPeriod; row.notes.push(`no period given; used ${ctx.defaultPeriod}`); }
  else row.errors.push("no period");

  const prod = findProduct(rest, ctx.products);
  if (prod) { row.product = prod.product; rest = cut(rest, prod.span); } else row.product = "All";
  const vert = findVertical(rest, ctx.verticals);
  if (vert) { row.vertical = vert.vertical; rest = cut(rest, vert.span); } else row.vertical = "";

  // The amount: a number with a unit or ₹ wins; otherwise bare numbers in
  // order are target, deals, calls (the Add Target form's order).
  // With a unit (₹ optional) first, so "₹2.5 Cr" is 250, not 2.5.
  const withUnit = /(?:(?:₹|\brs\.?|\binr)\s*)?\d[\d,]*(?:\.\d+)?\s*(?:crores?|cr|lakhs?|lacs?|lac|l|k)(?![a-z0-9])/i;
  const withCurrency = /(?:₹|\brs\.?|\binr)\s*\d[\d,]*(?:\.\d+)?/i;
  const um = withUnit.exec(rest) || withCurrency.exec(rest);
  if (um) { row.targetValue = parseAmountLakh(um[0]); rest = cut(rest, [um.index, um.index + um[0].length]); }
  const bare = [];
  rest = rest.replace(/(^|[^a-z0-9.])(\d[\d,]*(?:\.\d+)?)(?![a-z0-9])/gi, (all, pre, num) => { bare.push(num); return pre + " ".repeat(num.length); });
  const slots = ["targetValue", "targetDeals", "targetCalls"].filter((f) => row[f] === undefined);
  bare.forEach((num, i) => {
    const f = slots[i];
    if (!f) { row.errors.push(`extra number "${num}"`); return; }
    row[f] = f === "targetValue" ? parseAmountLakh(num) : Number(num.replace(/,/g, ""));
  });

  const who = matchUser(rest, ctx.users);
  if (who.error) { row.errors.push(who.error); return row; }
  row.userId = who.userId;
  // Every other word must be understood: a misspelt product, vertical or
  // quarter must not quietly turn into a company-wide or default target.
  const u = (ctx.users || []).find((x) => x.id === who.userId) || {};
  // Name, email and the line are split the same way, so "D'Souza" or
  // "R. K. Sharma" leave nothing behind.
  const tokens = (s) => norm(s).replace(/['’]s\b/g, "").split(/[^a-z0-9@._-]+/)
    .map((w) => w.replace(/^[._-]+|[._-]+$/g, "")).filter(Boolean);
  const known = new Set([...tokens(u.name), ...tokens(u.name.replace(/['’.]/g, "")), ...tokens(u.email)]);
  const left = tokens(rest).filter((w) => !STOP.has(w) && !known.has(w)
    && !w.split(".").every((p) => !p || known.has(p)));      // "R.K." = R. K.
  if (left.length) row.errors.push(`didn't understand "${left.join(" ")}"`);
  return row;
}

// ── Tables (header row) ──────────────────────────────────────────────
function splitCells(line, delim) {
  if (delim === "\t") return line.split("\t").map((c) => c.trim());
  const out = []; let cur = ""; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

// Which field a header cell holds; null = ignore (Achieved, Gap, %, Line Manager…).
function headerField(h) {
  const s = norm(h);
  if (!s || /achiev|gap|%|percent|manager|attain|balance|pipeline/.test(s)) return null;
  if (/deal|win/.test(s)) return "targetDeals";
  if (/call|meeting/.test(s)) return "targetCalls";
  if (/sales ?person|owner|^name$|user|person|employee|rep\b/.test(s)) return "person";
  if (/period|quarter/.test(s)) return "period";
  if (/vertical/.test(s)) return "vertical";
  if (/product/.test(s)) return "product";
  if (/target|goal|amount|value|abp|aop|quota/.test(s)) return "targetValue";
  return null;
}

function parseTableRow(cells, cols, raw, ctx) {
  const row = { raw, errors: [], notes: [] };
  const cell = (f) => { const i = cols.indexOf(f); return i >= 0 ? (cells[i] ?? "").trim() : undefined; };
  const who = matchUser(cell("person"), ctx.users);
  if (who.error) row.errors.push(who.error); else row.userId = who.userId;

  const p = cell("period");
  if (p) { const per = findPeriod(p, ctx.defaultPeriod); if (per) row.period = per.period; else row.errors.push(`period "${p}" not understood (use e.g. 2026-Q3)`); }
  else if (ctx.defaultPeriod) { row.period = ctx.defaultPeriod; row.notes.push(`no period given; used ${ctx.defaultPeriod}`); }
  else row.errors.push("no period");

  const pr = cell("product");
  if (pr === undefined || pr === "") row.product = "All";
  else { const f = findProduct(pr, ctx.products); if (f) row.product = f.product; else row.errors.push(`unknown product "${pr}"`); }

  const v = cell("vertical");
  if (v === undefined || v === "" || /^(—|-|none)$/i.test(v)) row.vertical = "";
  else { const f = (ctx.verticals || []).find((x) => norm(x) === norm(v)); if (f) row.vertical = f; else row.errors.push(`unknown vertical "${v}"`); }

  const tv = cell("targetValue");
  if (tv) { const a = parseAmountLakh(tv); if (a === null) row.errors.push(`target "${tv}" is not a number`); else row.targetValue = a; }
  for (const f of ["targetDeals", "targetCalls"]) {
    const c = cell(f);
    if (c) { const n = Number(c.replace(/,/g, "")); if (Number.isFinite(n) && n >= 0) row[f] = Math.round(n); else row.errors.push(`${f === "targetDeals" ? "deals" : "calls"} "${c}" is not a number`); }
  }
  return row;
}

/**
 * Parse pasted / typed text into rows.
 * ctx: { users:[{id,name,email}], products:[{id,name}], verticals:[string], defaultPeriod:"2026-Q3" }
 * Each row: { line, raw, userId?, period?, product, vertical, targetValue?, targetDeals?, targetCalls?, errors[], notes[] }
 * A field left undefined means "not given": an update keeps its current value.
 */
export function parseTargetText(text, ctx) {
  const lines = String(text || "").split(/\r?\n/).map((raw, i) => ({ raw, line: i + 1 })).filter((l) => l.raw.trim());
  if (!lines.length) return [];
  const first = lines[0].raw;
  const delim = first.includes("\t") ? "\t" : first.includes(",") ? "," : null;
  let cols = null;
  if (delim) {
    const fields = splitCells(first, delim).map(headerField);
    if (fields.includes("person") && (fields.includes("period") || fields.includes("targetValue"))) cols = fields;
  }
  if (cols) {
    return lines.slice(1).map(({ raw, line }) => ({ line, ...parseTableRow(splitCells(raw, delim), cols, raw.trim(), ctx) }));
  }
  return lines.map(({ raw, line }) => ({ line, ...parseLine(raw.replace(/\t/g, "  "), ctx) }));
}

// ── Checks shared with the Add Target form ───────────────────────────
const keyOf = (t) => `${t.userId}|${t.period}|${t.product || "All"}|${t.vertical || ""}`;

/**
 * The Add Target form's checks, for one target against a list of targets.
 * ctx: { salesManagerOf(uid), isOwnerRow(uid), userName(uid), money(n), productName(id) }
 * Returns an errors object ({} when fine): { userId?, period?, targetValue? }.
 */
export function validateTarget(form, targets, ctx) {
  const errs = {};
  if (!form.userId) errs.userId = "Salesperson is required";
  if (!String(form.period || "").trim()) errs.period = "Period is required";
  if (!(Number(form.targetValue) > 0)) errs.targetValue = "Target must be > 0";
  // One commitment per salesperson × period × product × vertical: a second
  // one would claim the same won deals and be counted twice. Checked against
  // ALL targets, not a filtered view; the database has the same unique index.
  const dupe = (targets || []).find((t) => t.id !== form.id && !t.isDeleted && keyOf(t) === keyOf(form));
  if (dupe) {
    errs.period = `${ctx.userName(form.userId)} already has a ${(!form.product || form.product === "All") ? "company-wide" : ctx.productName(form.product)} target for ${form.period} (${ctx.money(dupe.targetValue)}). Edit that one instead — a second target double-counts the same won deals.`;
  }
  // Team-member allocations must not exceed the manager's team target for
  // the period (all live targets count, filtered or not).
  if (!Object.keys(errs).length) {
    const mgrId = ctx.salesManagerOf(form.userId);
    if (mgrId && !ctx.isOwnerRow(form.userId)) {
      const live = (targets || []).filter((t) => !t.isDeleted && t.period === form.period);
      const teamTarget = live.filter((t) => t.userId === mgrId).reduce((a, t) => a + (Number(t.targetValue) || 0), 0);
      if (teamTarget > 0) {
        const others = live.filter((t) => t.id !== form.id && ctx.salesManagerOf(t.userId) === mgrId && !ctx.isOwnerRow(t.userId))
          .reduce((a, t) => a + (Number(t.targetValue) || 0), 0);
        if (others + (Number(form.targetValue) || 0) > teamTarget) {
          errs.targetValue = `${ctx.userName(mgrId)}'s team target for ${form.period} is ${ctx.money(teamTarget)} and ${ctx.money(others)} is already allocated — at most ${ctx.money(+(teamTarget - others).toFixed(2))} is left. Raise the team target first, or reduce another member's.`;
        }
      }
    }
  }
  return errs;
}

const EDITABLE = ["targetValue", "targetDeals", "targetCalls"];

/**
 * Turn parsed rows into a plan against the current targets.
 * ctx: validateTarget's ctx plus { blank: BLANK_TARGET, newId: () => string }
 * Returns rows (in the original order) with status "add" | "update" | "same" | "error",
 * `before` (the existing target, for updates) and `after` (what will be saved).
 * Managers' rows are checked first, so a team target raised in the same paste
 * already counts when their members' rows are checked.
 */
export function planTargetUpdates(rows, targets, ctx) {
  const working = [...(targets || [])];
  const seen = new Map();                  // key → line that set it
  const order = rows.map((r, i) => i).sort((a, b) =>
    (ctx.isOwnerRow(rows[b].userId) ? 1 : 0) - (ctx.isOwnerRow(rows[a].userId) ? 1 : 0) || a - b);
  const out = rows.map((r) => ({ ...r, errors: [...(r.errors || [])] }));
  for (const i of order) {
    const r = out[i];
    if (r.errors.length) { r.status = "error"; continue; }
    const k = keyOf(r);
    if (seen.has(k)) { r.errors.push(`same salesperson, period, product and vertical as line ${seen.get(k)}`); r.status = "error"; continue; }
    seen.set(k, r.line);
    const existing = working.find((t) => !t.isDeleted && keyOf(t) === k);
    const given = Object.fromEntries(EDITABLE.filter((f) => r[f] !== undefined && r[f] !== null).map((f) => [f, r[f]]));
    const after = existing
      ? { ...existing, ...given }
      : { ...ctx.blank, id: ctx.newId(), userId: r.userId, period: r.period, product: r.product || "All", vertical: r.vertical || "",
          targetValue: 0, targetDeals: 0, targetCalls: 0, ...given };
    if (existing && EDITABLE.every((f) => Number(existing[f] || 0) === Number(after[f] || 0))) {
      r.status = "same"; r.before = existing; r.after = existing; continue;
    }
    const errs = validateTarget(after, working, ctx);
    if (Object.keys(errs).length) { r.errors.push(...Object.values(errs)); r.status = "error"; continue; }
    r.status = existing ? "update" : "add"; r.before = existing || null; r.after = after;
    if (existing) working[working.indexOf(existing)] = after; else working.push(after);
  }
  return out;
}

// ── AI chat proposals ────────────────────────────────────────────────
/**
 * Turn the Targets Assistant's proposed changes into rows for
 * planTargetUpdates, so they go through exactly the same checks and preview
 * as pasted lines. Nothing from the model is trusted: an unknown person,
 * product, vertical or period, or a bad number, is an error on that row.
 * A null number means "keep the current value".
 * ctx: { users:[{id,name}], products:[{id}], verticals:[string] }
 */
export function aiChangesToRows(changes, ctx) {
  const users = new Map((ctx.users || []).map((u) => [u.id, u]));
  const products = new Set((ctx.products || []).map((p) => p.id));
  const verticals = new Set(ctx.verticals || []);
  return (Array.isArray(changes) ? changes : []).slice(0, 200).map((c, i) => {
    const row = { line: i + 1, raw: String(c?.why || ""), errors: [], notes: c?.why ? [String(c.why)] : [] };
    const uid = String(c?.userId || "");
    if (users.has(uid)) row.userId = uid; else row.errors.push(`unknown person "${uid || "?"}"`);
    const period = String(c?.period || "");
    if (/^\d{4}-Q[1-4]$/.test(period)) row.period = period; else row.errors.push(`period "${period || "?"}" not understood`);
    const product = !c?.product || c.product === "All" ? "All" : String(c.product);
    if (product === "All" || products.has(product)) row.product = product; else row.errors.push(`unknown product "${product}"`);
    const vertical = String(c?.vertical || "");
    if (!vertical || verticals.has(vertical)) row.vertical = vertical; else row.errors.push(`unknown vertical "${vertical}"`);
    for (const f of ["targetValue", "targetDeals", "targetCalls"]) {
      const v = c?.[f];
      if (v === null || v === undefined || v === "") continue;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) { row.errors.push(`${f === "targetValue" ? "target" : f === "targetDeals" ? "deals" : "calls"} "${v}" is not a valid number`); continue; }
      row[f] = f === "targetValue" ? Math.round(n * 100) / 100 : Math.round(n);
    }
    return row;
  });
}
