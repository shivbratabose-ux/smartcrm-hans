// Edge Function: em-ingest
// -----------------------------------------------------------------------------
// Email-to-CRM Activity Agent (Module B, E1+E2) — turns an email CC'd to the
// capture mailbox (communication@hansinfomatic.com) into a concise CRM
// activity, without ever persisting the email itself.
//
// THE PRIVACY CONTRACT (spec §2/§3/§10) — enforced in this file:
//   - The raw email exists only in this function's memory during one request.
//   - Nothing content-bearing is written anywhere: not the body, not the
//     subject, not addresses, not attachment names, not the .eml. The only
//     durable rows are em_processed metadata, the AI-generated activity
//     summary, tasks, and append-only audit events.
//   - NEVER console.log email content — Supabase retains function logs.
//   - Attachments are not downloaded, opened, named, or sent to the model.
//
// Modes (POST, service-role bearer only):
//   { mode: "ingest", email: {...} }  process ONE payload (tests / replay).
//   { mode: "poll" }                  E2: pull unread mail from the capture
//     mailbox via Microsoft Graph (application permission, scoped to this
//     one mailbox by ApplicationAccessPolicy), run each through the same
//     pipeline, then mark it read + categorised "CRM-Processed". Invoked
//     by pg_cron (schedule_em_poll_v1.sql) every few minutes.
//
// Env (supabase secrets):
//   EM_FINGERPRINT_SECRET   HMAC key for content-free dedupe. Required.
//   EM_MAILBOX              capture mailbox address. Required.
//   EM_GRAPH_TENANT_ID      Entra tenant — required for mode:"poll".
//   EM_GRAPH_CLIENT_ID      app registration (Mail.ReadWrite application
//   EM_GRAPH_CLIENT_SECRET  permission; ReadWrite because polling marks
//                           messages read/categorised after processing).
//
// Shared sales mailbox (optional, both off by default):
//   EM_TRUSTED_SENDERS      addresses whose mail counts although they are
//                           not CRM users, e.g. "sales@hansinfomatic.in".
//                           Credited to the CRM user in Reply-To/CC, else
//                           the matched record's owner. When EM_MAILBOX is
//                           listed here, its Sent Items are polled too, so
//                           first emails sent from it are logged.
//   EM_ACCEPT_CUSTOMER_MAIL "true" to process a customer's email sent
//                           straight to the mailbox — only when it matches
//                           exactly one CRM record by id or email, and its
//                           sender authentication did not fail.
//
// Reply reminders (need EM_ACCEPT_CUSTOMER_MAIL, since they start from a
// customer's email):
//   EM_REPLY_SLA_HOURS      a customer's email opens a "reply" task for the
//                           record's owner, due this many hours later
//                           (default 24; "0" turns reminders off). Any
//                           later email from Hans to that record closes it.
//   EM_REPLY_ESCALATE_HOURS reply task still open this long after it was
//                           created (default 48) → an escalation task for
//   EM_REPLY_ESCALATE_TO    this CRM user's email address (no address = no
//                           escalation). Checked on every mode:"poll" run.
//
// deno-lint-ignore-file no-explicit-any
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import {
  splitEmailBody, scanIdentifiers, decideMatch,
  filterAutoUpdates, summaryViolations, fingerprintEmail, mapGraphMessage,
  splitConditionalUpdates, highImpactFromIntent, automatedReason,
  classifySender, externalAddresses, ownerAddressCandidates, senderAuthFailed, parseAddressList,
  replyReminderSettings, replyReminderAction, recordLinkColumn, localDueSlot, escalationTaskId,
  REPLY_TASK_PREFIX, ESCALATION_TASK_PREFIX,
} from "./logic.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// Service-caller check that survives both key regimes. On new-API-key
// projects the platform injects an sb_secret (not a JWT) as
// SUPABASE_SERVICE_ROLE_KEY while the functions gateway only admits
// JWTs — so equality with the env var can never pass there. The gateway
// has already verified the JWT signature; trusting its role claim is
// exactly what the legacy service_role key encodes.
function isServiceCaller(bearer: string, envKey: string): boolean {
  if (bearer && bearer === envKey) return true;
  try {
    const payload = JSON.parse(atob(bearer.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload?.role === "service_role";
  } catch { return false; }
}


// Field-level writers for allowlisted auto-updates (spec §7). Only columns
// that exist get a writer; each validates its value in code. Everything the
// model proposes outside this map is rejected upstream by filterAutoUpdates
// and again here by simple absence.
const VALID_TEMPS = new Set(["Hot", "Warm", "Cool", "Cold", "Dead"]);
const AUTO_WRITERS: Record<string, { table: string; column: string; valid: (v: string) => boolean }> = {
  "lead:nextCall":    { table: "leads", column: "next_call",   valid: v => /^\d{4}-\d{2}-\d{2}$/.test(v) },
  "lead:temperature": { table: "leads", column: "temperature", valid: v => VALID_TEMPS.has(v) },
  "opp:nextStep":     { table: "opportunities",  column: "next_step",   valid: v => v.length > 0 && v.length <= 200 },
};

type Env = {
  SUPABASE_URL: string; SERVICE_ROLE: string;
  FP_SECRET: string; MAILBOX: string;
  CALLER_BEARER: string; // forwarded to ai-claude — a gateway-valid JWT
  TRUSTED_SENDERS: string[];     // EM_TRUSTED_SENDERS (shared sales mailbox)
  ACCEPT_CUSTOMER_MAIL: boolean; // EM_ACCEPT_CUSTOMER_MAIL
  REPLY: {                       // EM_REPLY_* (reply reminders)
    enabled: boolean; slaHours: number; escalateHours: number;
    escalateTo: string; escalationEnabled: boolean;
  };
};

// LIKE pattern for an id prefix; "_" escaped so it is not a wildcard.
const likePrefix = (prefix: string) => `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ── Reply reminders (logic.mjs replyReminderSettings) ─────────────────
// Runs only for a processed email with a clean match. open: a customer
// wrote in → one open "reply" task per record for its owner (a second
// customer email while one is open adds nothing). close: Hans wrote to
// the customer → every open reply/escalation task on that record is
// completed. Task text holds dates only, never email content.
async function applyReplyReminder(
  admin: any, env: Env,
  p: { senderKind: string; match: { type: string; id: string }; actorId: string | null;
       receivedAt: string; act: any; fp: string },
) {
  if (!env.REPLY.enabled) return null;
  const action = replyReminderAction(p.senderKind);
  const col = recordLinkColumn(p.match.type);
  if (action === "none" || !col) return null;

  if (action === "close") {
    // The reply may match a different record than the customer's email
    // did (the lead by address vs. the opp by an OPP-/quote number), so
    // close on every record the reply's activity is linked to.
    const links = (["lead_id", "opp_id", "account_id", "contact_id"] as const)
      .filter((c) => p.act[c]).map((c) => [c, p.act[c]] as const);
    let done = 0;
    for (const [c, v] of links) {
      for (const prefix of [REPLY_TASK_PREFIX, ESCALATION_TASK_PREFIX]) {
        const { data } = await admin.from("activities")
          .update({ status: "Completed", outcome: "Replied", updated_at: new Date().toISOString() })
          .like("id", likePrefix(prefix)).eq("status", "Planned").eq(c, v)
          .select("id");
        done += (data || []).length;
      }
    }
    return done ? { closed: done } : null;
  }

  if (!p.actorId) return null; // no owner to remind
  const { data: open } = await admin.from("activities")
    .select("id").like("id", likePrefix(REPLY_TASK_PREFIX)).eq("status", "Planned")
    .eq(col, p.match.id).eq("is_deleted", false).limit(1);
  if (open && open.length) return { alreadyOpen: true };

  const due = localDueSlot(p.receivedAt, env.REPLY.slaHours);
  const got = localDueSlot(p.receivedAt, 0);
  const task: any = {
    id: `${REPLY_TASK_PREFIX}${p.fp.slice(0, 12)}`,
    type: "Follow-up",
    status: "Planned",
    date: due?.date || null,
    time: due?.time || null,
    duration: "15",
    owner: p.actorId,
    title: "Reply to the customer's email",
    notes: `Customer email received ${got ? `${got.date} ${got.time}` : ""} IST. Reply within ${env.REPLY.slaHours} h` +
      (env.REPLY.escalationEnabled ? `; escalated after ${env.REPLY.escalateHours} h.` : ".") +
      ` Closes automatically when a reply to this customer reaches the CRM mailbox. [from email activity ${p.act.id}]`,
    account_id: p.act.account_id || null,
    opp_id: p.act.opp_id || null,
  };
  if (p.act.contact_id) task.contact_id = p.act.contact_id;
  if (p.act.lead_id) task.lead_id = p.act.lead_id;
  const { error } = await admin.from("activities").insert(task);
  return error ? { error: error.message.slice(0, 200) } : { opened: task.id };
}

// Sweep (poll mode): reply tasks still open escalateHours after they were
// created get one escalation task for EM_REPLY_ESCALATE_TO. The clock is
// the task's created_at — normally minutes after the customer's email;
// later only if the poller had a backlog. Deterministic ids make re-runs
// no-ops.
async function escalateOverdueReplies(admin: any, env: Env) {
  if (!env.REPLY.escalationEnabled) return { skipped: "reply escalation off (EM_REPLY_ESCALATE_TO not set)" };
  const { data: boss } = await admin.from("users")
    .select("id").eq("email", env.REPLY.escalateTo).eq("active", true).maybeSingle();
  if (!boss) return { skipped: "EM_REPLY_ESCALATE_TO is not an active CRM user" };

  const cutoff = new Date(Date.now() - env.REPLY.escalateHours * 3600e3).toISOString();
  const { data: overdue, error } = await admin.from("activities")
    .select("id, owner, account_id, opp_id, contact_id, lead_id, created_at")
    .like("id", likePrefix(REPLY_TASK_PREFIX)).eq("status", "Planned").eq("is_deleted", false)
    .lte("created_at", cutoff).order("created_at", { ascending: true }).limit(50);
  if (error) return { error: error.message.slice(0, 200) };

  const now = localDueSlot(new Date().toISOString(), 0);
  let escalated = 0;
  for (const t of overdue || []) {
    if (t.owner === boss.id) continue; // the owner's own task already reminds them
    const id = escalationTaskId(t.id);
    if (!id) continue;
    const { data: owner } = await admin.from("users").select("name").eq("id", t.owner).maybeSingle();
    const esc: any = {
      id,
      type: "Follow-up",
      status: "Planned",
      date: now?.date || null,
      time: now?.time || null,
      duration: "15",
      owner: boss.id,
      title: `Escalation: customer email unanswered for ${env.REPLY.escalateHours} h`,
      notes: `${owner?.name || "The owner"} has not replied to this customer's email. ` +
        `Closes automatically when a reply reaches the CRM mailbox. [reply task ${t.id}]`,
      account_id: t.account_id || null,
      opp_id: t.opp_id || null,
    };
    if (t.contact_id) esc.contact_id = t.contact_id;
    if (t.lead_id) esc.lead_id = t.lead_id;
    // ignoreDuplicates: an existing escalation (even one completed) stays
    // as it is; .select() returns only rows actually inserted.
    const { data: ins, error: ierr } = await admin.from("activities")
      .upsert(esc, { onConflict: "id", ignoreDuplicates: true }).select("id");
    if (!ierr && ins && ins.length) escalated++;
  }
  return { checked: (overdue || []).length, escalated };
}

// Owner of the matched record — who a mailbox- or customer-sent email's
// activity is credited to. Contacts have no owner; their account's is used.
async function ownerOf(admin: any, match: { type: string; id: string }): Promise<string | null> {
  const table = { lead: "leads", opp: "opportunities", account: "accounts" }[match.type];
  if (table) {
    const { data } = await admin.from(table).select("owner").eq("id", match.id).maybeSingle();
    return data?.owner || null;
  }
  if (match.type === "contact") {
    const { data: c } = await admin.from("contacts").select("account_id").eq("id", match.id).maybeSingle();
    if (!c?.account_id) return null;
    const { data: a } = await admin.from("accounts").select("owner").eq("id", c.account_id).maybeSingle();
    return a?.owner || null;
  }
  return null;
}

// ── The per-email pipeline (shared by ingest + poll) ─────────────────
async function processEmail(admin: any, cfg: any, env: Env, email: any) {
  const audit = (ref: string, event: string, detail: Record<string, unknown> = {}, actor = "agent") =>
    admin.from("agent_audit_events").insert({ module: "email_agent", ref, event, actor, detail });

  if (!email?.messageId || !email?.fromAddress) return { ok: false, error: "email.messageId and email.fromAddress are required" };

  // 1 ── Fingerprint first; duplicates cost nothing (spec §4).
  const fp = await fingerprintEmail(email.messageId, env.MAILBOX, env.FP_SECRET);
  const { data: dupe } = await admin.from("em_processed").select("fingerprint").eq("fingerprint", fp).maybeSingle();
  if (dupe) return { ok: true, fingerprint: fp, status: "duplicate" };

  const receivedAt = email.receivedAt || new Date().toISOString();
  const row: any = {
    fingerprint: fp,
    received_at: receivedAt,
    auth_results: String(email.authenticationResults || "").slice(0, 300),
    attachment_omitted: !!email.hasAttachments,
  };

  // 1b ── Auto-replies, bounces and SmartCRM's own notifications are not
  // interactions (this mailbox also sends notifications). Skip before any
  // lookup or AI; record only the reason code.
  const automated = automatedReason(email);
  if (automated) {
    row.status = "automated";
    await admin.from("em_processed").insert(row);
    await audit(fp, "skipped_automated", { reason: automated });
    return { ok: true, fingerprint: fp, status: "automated" };
  }

  // 2 ── Who sent it (spec §1/§2.1). An active CRM user always qualifies.
  // With a shared sales mailbox two more senders can (see logic.mjs
  // classifySender): the mailbox itself (EM_TRUSTED_SENDERS) and, when
  // EM_ACCEPT_CUSTOMER_MAIL is on, a customer — but only after a
  // deterministic CRM match below, and never if their mail failed
  // authentication. Anyone else is recorded as unverified, before any AI.
  const fromAddr = String(email.fromAddress || "").trim().toLowerCase();
  const activeUser = async (addr: string) => {
    const { data } = await admin.from("users")
      .select("id, name, role, active, email")
      .eq("email", addr).eq("active", true).maybeSingle();
    return data;
  };
  const rejectSender = async (event: string) => {
    row.status = "unverified_sender";
    await admin.from("em_processed").insert(row);
    await audit(fp, event, { fromDomain: fromAddr.split("@")[1] || "" });
    return { ok: true, fingerprint: fp, status: "unverified_sender" };
  };
  const sender = await activeUser(fromAddr);
  const senderKind = classifySender({ fromAddress: fromAddr, isCrmUser: !!sender, trustedSenders: env.TRUSTED_SENDERS });
  // The CRM user the activity is credited to. Employee: the sender.
  // Trusted mailbox: the owner it was sent for (Reply-To/CC), else the
  // matched record's owner. Customer: the matched record's owner.
  let actorId: string | null = sender?.id || null;
  if (senderKind === "employee") {
    row.sender_user_id = sender.id;
    await audit(fp, "verified", { userId: sender.id });
  } else if (senderKind === "trusted_mailbox") {
    for (const addr of ownerAddressCandidates(email, { mailbox: env.MAILBOX })) {
      const u = await activeUser(addr);
      if (u) { actorId = u.id; break; }
    }
    await audit(fp, "verified", { trustedMailbox: true, ownerFound: !!actorId });
  } else if (senderKind === "external" && env.ACCEPT_CUSTOMER_MAIL) {
    if (senderAuthFailed(email.authenticationResults)) return await rejectSender("rejected_auth_failed");
    // Provisional: confirmed only if the CRM match below is deterministic.
  } else {
    return await rejectSender("rejected_unverified");
  }

  // 3 ── Strip signatures / disclaimers / quoted bulk (spec §2.4).
  const { fresh, quoted } = splitEmailBody(email.body || "");

  // 4 ── Deterministic identifier scan before any AI (spec §4).
  const ids = scanIdentifiers(`${fresh}\n${quoted}`);
  const candidates: any[] = [];
  for (const hit of ids) {
    if (hit.type === "lead") {
      const { data } = await admin.from("leads").select("id").eq("lead_id", `#${hit.value}`).maybeSingle();
      if (data) candidates.push({ type: "lead", id: data.id, basis: `explicit id ${hit.value}`, confidence: 0.97 });
    } else if (hit.type === "opp") {
      const { data } = await admin.from("opportunities").select("id").eq("opp_no", hit.value).maybeSingle();
      if (data) candidates.push({ type: "opp", id: data.id, basis: `explicit id ${hit.value}`, confidence: 0.97 });
    } else if (hit.type === "quote") {
      const { data } = await admin.from("quotations").select("id, opp_id").eq("quote_no", hit.value).maybeSingle();
      if (data?.opp_id) candidates.push({ type: "opp", id: data.opp_id, basis: `quote ${hit.value}`, confidence: 0.95 });
    } else if (hit.type === "ticket") {
      const { data } = await admin.from("tickets").select("id, account_id").eq("id", hit.value).maybeSingle();
      if (data?.account_id) candidates.push({ type: "account", id: data.account_id, basis: `ticket ${hit.value}`, confidence: 0.93 });
    }
  }
  // Customer-side addresses: the recipients, plus the sender when a
  // customer wrote in directly.
  const external = externalAddresses(
    [...(senderKind === "external" ? [fromAddr] : []), ...(Array.isArray(email.toAddresses) ? email.toAddresses : [])],
    { mailbox: env.MAILBOX, trustedSenders: env.TRUSTED_SENDERS });
  for (const addr of external) {
    // Lead by email (primary or alternate). Exactly one live lead only —
    // duplicates are left for a human. ilike = case-insensitive equality
    // once LIKE wildcards are escaped.
    const pat = addr.replace(/[\\%_]/g, (c) => `\\${c}`);
    const leadIds = new Set<string>();
    for (const col of ["email", "alternate_email"]) {
      const { data: hits } = await admin.from("leads")
        .select("id").ilike(col, pat).eq("is_deleted", false).limit(2);
      for (const h of hits || []) leadIds.add(h.id);
    }
    if (leadIds.size === 1) {
      candidates.push({ type: "lead", id: [...leadIds][0], basis: "lead email", confidence: 0.92 });
    }
    const { data } = await admin.from("contacts")
      .select("id, account_id").eq("email", addr).eq("is_deleted", false).limit(2);
    if (data && data.length === 1) {
      candidates.push({ type: "contact", id: data[0].id, basis: "contact email", confidence: 0.92 });
      if (data[0].account_id) candidates.push({ type: "account", id: data[0].account_id, basis: "contact's account", confidence: 0.9 });
    }
    const domain = addr.split("@")[1];
    if (domain) {
      const { data: accs } = await admin.from("accounts")
        .select("id").ilike("website", `%${domain}%`).eq("is_deleted", false).limit(2);
      if (accs && accs.length === 1) {
        candidates.push({ type: "account", id: accs[0].id, basis: `unique domain ${domain}`, confidence: 0.8 });
      }
    }
  }

  const minAuto = Number(cfg?.em_min_match_confidence) || 0.9;
  const decision = decideMatch(candidates, minAuto);
  await audit(fp, "matched", { status: decision.status, basis: decision.match?.basis || "", candidateCount: decision.candidates.length });

  // 4b ── A customer's email is only taken when it clearly belongs to one
  // CRM record; otherwise it is recorded as unverified without an AI call.
  if (senderKind === "external") {
    if (decision.status !== "processed" || !decision.match) return await rejectSender("rejected_customer_no_match");
    await audit(fp, "verified", { customer: true, basis: decision.match.basis });
  }
  if (!actorId && decision.match) actorId = await ownerOf(admin, decision.match);

  // 5 ── AI extraction — email text as untrusted data, schema-bound output.
  const aiRes = await fetch(`${env.SUPABASE_URL}/functions/v1/ai-claude`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.CALLER_BEARER}` },
    body: JSON.stringify({
      action: "run",
      feature: "emailToActivity",
      payload: {
        freshBody: fresh.slice(0, 12000),
        quotedContext: quoted.slice(0, 6000),
        senderIsEmployee: senderKind === "employee",
        senderRole: senderKind === "external" ? "customer" : senderKind === "trusted_mailbox" ? "shared_sales_mailbox" : "employee",
        identifierHits: ids,
        candidateEntities: decision.candidates,
      },
    }),
  });
  const ai = await aiRes.json().catch(() => ({}));
  if (!ai?.ok || !ai?.result) {
    row.status = "failed";
    row.error = String(ai?.error || `ai-claude HTTP ${aiRes.status}`).slice(0, 300);
    await admin.from("em_processed").insert(row);
    await audit(fp, "failed", { stage: "ai", error: row.error });
    return { ok: false, fingerprint: fp, status: "failed", error: row.error };
  }
  const r = ai.result;

  // 6 ── Server-side validation — the model proposes, code disposes.
  const violations = summaryViolations(r.summary);
  const offered = new Set(decision.candidates.map((c: any) => `${c.type}:${c.id}`));
  const modelPick = r.matchedEntity?.entityId && offered.has(`${r.matchedEntity.entityType}:${r.matchedEntity.entityId}`)
    ? r.matchedEntity : null;
  const finalMatch = decision.match
    || (modelPick && (r.matchingConfidence || 0) >= minAuto && decision.candidates.length === 1
        ? { type: modelPick.entityType, id: modelPick.entityId, basis: "model-confirmed sole candidate", confidence: r.matchingConfidence }
        : null);

  row.direction = ["Outbound", "Inbound", "Internal"].includes(r.direction) ? r.direction : "";
  row.direction_confidence = Math.max(0, Math.min(1, Number(r.directionConfidence) || 0));
  // Known from the sender, so not left to the model.
  if (senderKind === "external") { row.direction = "Inbound"; row.direction_confidence = 1; }
  if (senderKind === "trusted_mailbox") { row.direction = "Outbound"; row.direction_confidence = 1; }
  row.extract_confidence = Math.max(0, Math.min(1, Number(r.extractConfidence) || 0));
  row.match_confidence = finalMatch ? finalMatch.confidence : (decision.candidates[0]?.confidence || 0);
  row.intent = Array.isArray(r.intent) ? r.intent.slice(0, 5) : [];
  row.sentiment = r.sentiment || "";
  row.match_candidates = decision.candidates;
  row.attachment_omitted = row.attachment_omitted || !!r.attachmentNoted;

  if (violations.length > 0 || row.extract_confidence < 0.4) {
    row.status = "needs_match";
    row.error = violations.join("; ").slice(0, 300);
  } else if (finalMatch) {
    row.status = "processed";
    row.matched_entity_type = finalMatch.type;
    row.matched_entity_id = finalMatch.id;
  } else {
    row.status = decision.status === "needs_match" ? "needs_match" : "unmatched";
  }

  // 7 ── Activity + tasks + allowlisted auto-updates for clean matches.
  if (row.status === "processed") {
    const actId = `act_em_${fp.slice(0, 12)}`;
    const attachNote = row.attachment_omitted
      ? " [This email contained an attachment that was not captured or analysed.]" : "";
    const act: any = {
      id: actId,
      type: "Email",
      status: "Completed",
      date: String(receivedAt).slice(0, 10),
      time: String(receivedAt).slice(11, 16),
      duration: "0",
      owner: actorId,
      title: `Email — ${(r.intent || [])[0] || "General follow-up"}`,
      notes: `${r.summary}${attachNote}`,
      outcome: r.sentiment === "Negative" ? "Negative" : r.sentiment === "Positive" ? "Positive" : "Neutral",
    };
    if (finalMatch!.type === "account") act.account_id = finalMatch!.id;
    if (finalMatch!.type === "contact") {
      act.contact_id = finalMatch!.id;
      const { data: c } = await admin.from("contacts").select("account_id").eq("id", finalMatch!.id).maybeSingle();
      if (c?.account_id) act.account_id = c.account_id;
    }
    if (finalMatch!.type === "opp") {
      act.opp_id = finalMatch!.id;
      const { data: o } = await admin.from("opportunities").select("account_id").eq("id", finalMatch!.id).maybeSingle();
      if (o?.account_id) act.account_id = o.account_id;
    }
    if (finalMatch!.type === "lead") act.lead_id = finalMatch!.id;

    const { error: aerr } = await admin.from("activities").insert(act);
    if (aerr) {
      row.status = "failed";
      row.error = `activity insert: ${aerr.message}`.slice(0, 300);
    } else {
      row.activity_id = actId;
      await audit(fp, "activity_created", { activityId: actId, entity: `${finalMatch!.type}:${finalMatch!.id}` });

      // Follow-up tasks (spec §8), deduped per email by deterministic ids.
      const tasks = (Array.isArray(r.taskRecommendations) ? r.taskRecommendations : []).slice(0, 3);
      for (let i = 0; i < tasks.length; i++) {
        const t = tasks[i];
        if (!t?.title) continue;
        await admin.from("activities").insert({
          id: `act_emt_${fp.slice(0, 12)}_${i}`,
          type: "Call",
          status: "Planned",
          date: /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate || "") ? t.dueDate : null,
          owner: actorId,
          title: String(t.title).slice(0, 200),
          notes: `${String(t.description || "").slice(0, 400)} [from email activity ${actId}]`,
          account_id: act.account_id || null,
          opp_id: act.opp_id || null,
        });
      }
      if (tasks.length) await audit(fp, "tasks_created", { count: tasks.length });

      // Reply reminder: open on a customer's email, close on Hans's reply.
      const reminder = await applyReplyReminder(admin, env, {
        senderKind, match: finalMatch!, actorId, receivedAt, act, fp,
      });
      if (reminder) await audit(fp, "reply_reminder", reminder);

      // E2 ── Allowlisted auto-updates (spec §7 permitted list). Three
      // gates, all in code: filterAutoUpdates' allowlist + confidence,
      // the update must target THE MATCHED RECORD (a model proposing a
      // different record's id is refused), and the field must have a
      // writer with a validator here. Every applied update is audited
      // with old + new values.
      const { applied, rejected } = filterAutoUpdates(r.automaticUpdates, minAuto);
      for (const u of applied) {
        const writer = AUTO_WRITERS[`${u.entityType}:${u.field}`];
        if (!writer) continue; // allowlisted but no column exists yet
        if (u.entityType !== finalMatch!.type || u.entityId !== finalMatch!.id) {
          await audit(fp, "update_refused", { field: u.field, why: "targets non-matched record" });
          continue;
        }
        const newValue = String(u.newValue || "").trim();
        if (!writer.valid(newValue)) {
          await audit(fp, "update_refused", { field: u.field, why: "value failed validation" });
          continue;
        }
        const { data: cur } = await admin.from(writer.table).select(writer.column).eq("id", u.entityId).maybeSingle();
        const oldValue = cur ? String(cur[writer.column] ?? "") : "";
        if (oldValue === newValue) continue;
        const { error: uerr } = await admin.from(writer.table)
          .update({ [writer.column]: newValue, updated_at: new Date().toISOString() })
          .eq("id", u.entityId);
        if (!uerr) {
          await audit(fp, "field_updated", {
            entity: `${u.entityType}:${u.entityId}`, field: u.field,
            oldValue: oldValue.slice(0, 120), newValue: newValue.slice(0, 120),
            reason: String(u.reason || "").slice(0, 200), confidence: u.confidence,
          });
        }
      }
      // E3 ── Conditional suggestions (spec §7 conditional + §9 conflict
      // flow). Allowlist-rejected updates naming a conditional field —
      // when the admin has enabled that rule, or always for Won/Lost —
      // become PENDING suggestions carrying old value, new value, reason
      // and confidence. Nothing is applied here; a human approves in the
      // Email Agent page. Won/Lost-flavoured intents also raise a
      // high-impact suggestion even when the model proposed no update.
      const rules = (cfg?.em_conditional_rules || {}) as Record<string, boolean>;
      const { suggest, drop } = splitConditionalUpdates(rejected, rules);
      const intentHi = highImpactFromIntent(row.intent, finalMatch!.type, finalMatch!.id);
      if (intentHi && !suggest.some((x: any) => x.field === "stage" && x.entityType === "opp")) suggest.push(intentHi);
      let si = 0;
      for (const u of suggest) {
        // Only ever about the matched record — same rule as auto-updates.
        if (u.entityType !== finalMatch!.type || u.entityId !== finalMatch!.id) continue;
        const { data: cur } = await admin.from(u.table).select(u.column).eq("id", u.entityId).maybeSingle();
        const oldValue = cur ? String(cur[u.column] ?? "") : "";
        const newValue = String(u.newValue).trim();
        if (oldValue === newValue) continue;
        await admin.from("em_suggested_updates").insert({
          id: `ems_${fp.slice(0, 12)}_${si++}`,
          fingerprint: fp,
          entity_type: u.entityType, entity_id: u.entityId,
          field: u.field,
          old_value: oldValue.slice(0, 200), new_value: newValue.slice(0, 200),
          reason: String(u.reason || "").slice(0, 300),
          confidence: Math.max(0, Math.min(1, Number(u.confidence) || 0)),
          high_impact: !!u.highImpact,
          status: "pending",
        });
        await audit(fp, "update_suggested", {
          entity: `${u.entityType}:${u.entityId}`, field: u.field,
          highImpact: !!u.highImpact, oldValue: oldValue.slice(0, 120), newValue: newValue.slice(0, 120),
        });
      }
      if (drop.length) {
        await audit(fp, "updates_rejected", {
          count: drop.length,
          fields: drop.map((x: any) => `${x?.entityType}:${x?.field}`).slice(0, 10),
        });
      }
    }
  }

  await admin.from("em_processed").insert(row);
  await audit(fp, "recorded", { status: row.status });
  return {
    ok: true,
    fingerprint: fp,
    status: row.status,
    matched: row.matched_entity_type ? { type: row.matched_entity_type, id: row.matched_entity_id } : null,
    activityId: row.activity_id || null,
    candidates: decision.candidates.length,
  };
}

// ── Microsoft Graph (E2 polling) ─────────────────────────────────────
const GRAPH = "https://graph.microsoft.com/v1.0";
const PROCESSED_CATEGORY = "CRM-Processed";
const POLL_CAP = 20; // messages per run; cron cadence covers the rest

async function graphToken(tenant: string, clientId: string, secret: string): Promise<string> {
  const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: secret,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }),
  });
  const j = await res.json();
  if (!res.ok || !j.access_token) throw new Error(`Graph token: HTTP ${res.status} ${j.error || ""}`);
  return j.access_token;
}

async function pollMailbox(admin: any, cfg: any, env: Env) {
  const tenant = Deno.env.get("EM_GRAPH_TENANT_ID") || "";
  const clientId = Deno.env.get("EM_GRAPH_CLIENT_ID") || "";
  const secret = Deno.env.get("EM_GRAPH_CLIENT_SECRET") || "";
  if (!tenant || !clientId || !secret) {
    return { ok: false, skipped: "mailbox polling not configured — set EM_GRAPH_TENANT_ID / EM_GRAPH_CLIENT_ID / EM_GRAPH_CLIENT_SECRET (Graph app registration + ApplicationAccessPolicy)" };
  }

  const token = await graphToken(tenant, clientId, secret);
  const gh = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const box = encodeURIComponent(env.MAILBOX);

  // Unread = unprocessed. This is a dedicated capture mailbox; the poller
  // owns its read-state. Oldest first so a backlog drains in order; the
  // fingerprint also protects against any re-read.
  const listRes = await fetch(
    `${GRAPH}/users/${box}/messages?$filter=isRead eq false&$orderby=receivedDateTime asc&$top=${POLL_CAP}&$select=id`,
    { headers: gh });
  const listJson = await listRes.json();
  if (!listRes.ok) throw new Error(`Graph list: HTTP ${listRes.status} ${listJson?.error?.code || ""}`);
  const idsToFetch: string[] = (listJson.value || []).map((m: any) => m.id);

  // Mail sent FROM a trusted shared mailbox sits in its Sent Items, already
  // read, so the unread scan never sees it. Pick up the last 24 h of sent
  // mail not yet categorised; the fingerprint dedupes any overlap.
  const sentIds: string[] = [];
  if (env.TRUSTED_SENDERS.includes(env.MAILBOX)) {
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const sentRes = await fetch(
      `${GRAPH}/users/${box}/mailFolders/SentItems/messages?$filter=sentDateTime ge ${since}&$orderby=sentDateTime desc&$top=50&$select=id,categories`,
      { headers: gh });
    const sentJson = await sentRes.json();
    if (!sentRes.ok) throw new Error(`Graph sent list: HTTP ${sentRes.status} ${sentJson?.error?.code || ""}`);
    for (const m of (sentJson.value || []).reverse()) { // oldest first
      if (!(m.categories || []).includes(PROCESSED_CATEGORY)) sentIds.push(m.id);
    }
  }

  const results: any[] = [];
  const work = [
    ...idsToFetch.map((id) => ({ id, sent: false })),
    ...sentIds.map((id) => ({ id, sent: true })),
  ].slice(0, POLL_CAP * 2);
  for (const { id: gid, sent } of work) {
    // Full fetch per message: internetMessageHeaders (auth-results) is only
    // available on single-message GETs. POLL_CAP bounds the extra calls.
    const mRes = await fetch(
      `${GRAPH}/users/${box}/messages/${gid}?$select=id,internetMessageId,receivedDateTime,subject,from,sender,toRecipients,ccRecipients,replyTo,body,hasAttachments,internetMessageHeaders`,
      { headers: gh });
    const msg = await mRes.json();
    let outcome: any;
    if (!mRes.ok) {
      outcome = { ok: false, status: "failed", error: `Graph get: HTTP ${mRes.status}` };
    } else {
      outcome = await processEmail(admin, cfg, env, mapGraphMessage(msg));
    }
    results.push({ status: outcome?.status || "failed", fingerprint: outcome?.fingerprint || null });

    // Mark handled regardless of outcome — unverified/failed rows are
    // recorded in em_processed and must not loop back every poll. The
    // category makes state visible to a human opening the mailbox. Sent
    // mail keeps its read state; only the category is added.
    await fetch(`${GRAPH}/users/${box}/messages/${gid}`, {
      method: "PATCH", headers: gh,
      body: JSON.stringify(sent ? { categories: [PROCESSED_CATEGORY] } : { isRead: true, categories: [PROCESSED_CATEGORY] }),
    });
  }

  return {
    ok: true,
    polled: work.length,
    byStatus: results.reduce((m: any, r) => { m[r.status] = (m[r.status] || 0) + 1; return m; }, {}),
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const env: Env = {
    SUPABASE_URL: Deno.env.get("SUPABASE_URL")!,
    SERVICE_ROLE: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    FP_SECRET: Deno.env.get("EM_FINGERPRINT_SECRET") || "",
    MAILBOX: (Deno.env.get("EM_MAILBOX") || "communication@hansinfomatic.com").toLowerCase(),
    CALLER_BEARER: "",
    TRUSTED_SENDERS: parseAddressList(Deno.env.get("EM_TRUSTED_SENDERS")),
    ACCEPT_CUSTOMER_MAIL: /^(1|true|yes|on)$/i.test(Deno.env.get("EM_ACCEPT_CUSTOMER_MAIL") || ""),
    REPLY: replyReminderSettings({
      slaHours: Deno.env.get("EM_REPLY_SLA_HOURS"),
      escalateHours: Deno.env.get("EM_REPLY_ESCALATE_HOURS"),
      escalateTo: Deno.env.get("EM_REPLY_ESCALATE_TO"),
    }),
  };

  // Service-role only: this function writes with elevated rights and its
  // input is raw mail — no browser has any business calling it.
  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!isServiceCaller(bearer, env.SERVICE_ROLE)) return json({ error: "Service credential required" }, 401);
  // The internal ai-claude hop forwards the caller's own (gateway-valid)
  // JWT — the injected env key may be an sb_secret the gateway rejects.
  env.CALLER_BEARER = bearer;

  const admin = createClient(env.SUPABASE_URL, env.SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const body = await req.json().catch(() => ({}));
    const mode = body.mode || "ingest";

    const { data: cfg } = await admin.from("agent_config").select("*").eq("scope", "org").maybeSingle();
    if (!cfg?.em_enabled) return json({ ok: false, skipped: "email agent is disabled (agent_config.em_enabled)" });
    if (cfg?.em_paused) return json({ ok: false, skipped: "email agent is PAUSED (agent_config.em_paused)" });
    if (!env.FP_SECRET) return json({ error: "EM_FINGERPRINT_SECRET is not set" }, 503);

    if (mode === "poll") {
      const polled = await pollMailbox(admin, cfg, env);
      // Escalation sweep rides on the same cron; a failure here must not
      // hide the poll result.
      let reminders: any;
      try { reminders = await escalateOverdueReplies(admin, env); }
      catch (e) { reminders = { error: (e as Error).message.slice(0, 200) }; }
      return json({ ...polled, reminders });
    }
    if (mode !== "ingest") return json({ error: `Unknown mode: ${mode}` }, 400);
    return json(await processEmail(admin, cfg, env, body.email || {}));
  } catch (e) {
    // Never include email content in errors — message text only.
    return json({ error: `Unexpected: ${(e as Error).message}` }, 500);
  }
});
