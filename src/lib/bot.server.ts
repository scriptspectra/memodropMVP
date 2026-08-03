// WhatsApp bot state machine.
// Handles every inbound message, drives the new-session flow, and triggers
// the session generator on completion.
//
// States:
//   general                  → free-form chat with conversational AI
//   awaiting_content         → waiting for a YouTube link or PDF
//   awaiting_flashcard_count → got source, ask how many cards
//   awaiting_time_gap        → ask gap between deliveries
//   processing               → generation in flight (no new input accepted)
//   session_active           → cards being delivered on schedule; grade quiz answers

import type { SupabaseClient } from "@supabase/supabase-js";


import type { GenerateInput } from "./session-generator.server";
import { normalizeRecallName } from "./session-generator.server";
import { getWaSenderMessageId, sendPoll, sendText } from "./wasender.server";

type Convo = {
  id: string;
  wa_number_id: string | null;
  user_phone: string;
  user_id: string | null;
  state: string;
  context: Record<string, any>;
  history: { role: "user" | "assistant"; content: string }[];
};

export type PdfMedia = {
  messageId: string;
  mimetype: string;
  mediaKey: string;
  url: string;
  fileName: string | null;
  fileSha256: string | null;
  fileLength: number | string | null;
};

// Command intents. We accept a wide range of phrasings, casings, and punctuation
// for each command. detectCommand() returns the canonical intent or null.
export type CommandIntent = "NEW" | "CANCEL" | "PAUSE" | "RESUME" | "HELP" | "EXIT";

export function detectCommand(text: string): CommandIntent | null {
  if (!text) return null;
  const clean = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s?]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return null;

  // Bare-word / ultra-short matches.
  if (/^(help|menu|commands?|\?+)$/.test(clean)) return "HELP";
  if (/^(pause|hold|wait)$/.test(clean)) return "PAUSE";
  if (/^(resume|continue|unpause)$/.test(clean)) return "RESUME";
  if (/^(cancel|stop|end|quit|kill|terminate)$/.test(clean)) return "CANCEL";
  if (/^(new|start|begin|go|create|build|restart)$/.test(clean)) return "NEW";
  if (/^(exit|nevermind|never mind|back|abort|forget it)$/.test(clean)) return "EXIT";

  // EXIT flow phrases — check BEFORE cancel so "cancel flow" / "never mind" win.
  if (/\b(exit (this|the) (flow|setup)|go back|never ?mind|cancel (this )?(flow|setup)|abort( this)?|forget (it|this))\b/.test(clean)) {
    return "EXIT";
  }

  // HELP phrases.
  if (/\b(help me|what can (you|u) do|how does (this|it) work|show (me )?(the )?(commands|menu|help)|list (the )?commands|what are (the|your) commands|need help)\b/.test(clean)) {
    return "HELP";
  }

  // PAUSE phrases.
  if (/\bpause\b/.test(clean)) return "PAUSE";
  if (/\b(hold (on|off)|take a break|stop for now|snooze)\b/.test(clean)) return "PAUSE";

  // RESUME phrases.
  if (/\b(resume|unpause|keep going|carry on|start (it )?again|pick (it|things) up)\b/.test(clean)) return "RESUME";
  if (/\bcontinue( (it|my|the))?( (session|sessions|study|cards|deliveries))?\b/.test(clean)) return "RESUME";

  // NEW phrases — check before CANCEL so "start new session" wins over "stop".
  if (/\b(new (session|set|study ?set|one)|another (one|set|session|round)|start (over|new|again|fresh|another)|begin (new|again|another)|(create|build|make|generate) (a |an |another )?(new )?(session|set|study ?set|flashcards?|quiz)|let'?s (start|begin|go|do (it|this|another))|i (want|wanna|would like) to (start|begin|make|create|study|learn)|ready to (start|begin|study|learn)|study (new|something|more)|teach me)\b/.test(clean)) {
    return "NEW";
  }

  // CANCEL phrases.
  if (/\b(cancel|stop|end|delete|kill|terminate|quit)\b.*\b(session|sessions|set|study ?set|deliveries|sending|cards|messages|everything|all|it|them)\b/.test(clean)) {
    return "CANCEL";
  }
  if (/\b(i (want|wanna|would like) to (cancel|stop|quit|end)|stop sending( me)?( cards| messages| anything)?|no more (cards|messages|sessions))\b/.test(clean)) {
    return "CANCEL";
  }

  return null;
}

export async function handleIncoming(opts: {
  admin: SupabaseClient;
  waNumberId: string;
  sessionApiKey: string;
  fromPhone: string;
  text: string;
  pdfMedia?: PdfMedia | null;
  /** Selected option text from an inbound poll response; treated as if the user typed it. */
  pollResponse?: string | null;
  /** WhatsApp message id of the poll the user voted on. Used to grade the exact quiz. */
  pollMessageId?: string | null;
  /** Set when an inbound document is not a PDF (e.g. docx, image, audio). */
  unsupportedDocType?: string | null;
}) {
  const {
    admin,
    waNumberId,
    sessionApiKey,
    fromPhone,
    pdfMedia,
    pollResponse,
    pollMessageId,
    unsupportedDocType,
  } = opts;
  // Poll responses are routed in as text.
  const text = pollResponse ? pollResponse : opts.text;
  const body = (text ?? "").trim();
  const convo = await loadOrCreate(admin, waNumberId, fromPhone);

  // Backfill: legacy conversations created before WhatsApp-only auto-provisioning
  // may have user_id = null. Resolve/create the profile now, reset to "new",
  // and run onboarding as if it were the first message.
  if (!convo.user_id) {
    const userId = await resolveOrCreateUserId(admin, fromPhone);
    convo.user_id = userId;
    convo.state = "new";
    convo.context = {};
    await admin
      .from("bot_conversations")
      .update({ user_id: userId, state: "new", context: {} })
      .eq("id", convo.id);
  }

  // Ensure this user has an assigned WA number (load-balanced).
  await ensureNumberAssignment(admin, convo, sessionApiKey, fromPhone);

  // Log inbound
  await admin.from("messages_log").insert({
    user_id: convo.user_id,
    direction: "inbound",
    wa_number_id: waNumberId,
    recipient_number: fromPhone,
    message_type: pdfMedia
      ? "document"
      : pollResponse
        ? "poll"
        : unsupportedDocType
          ? "document"
          : "text",
    content_preview: body.slice(0, 200),
  });

  // ===== First-touch onboarding =====
  // Any newly created conversation starts in "new". Send the welcome once,
  // then move straight to awaiting_content so the very next message can be
  // a YouTube link or PDF.
  if (convo.state === "new") {
    await transition(admin, convo, "awaiting_content", {});
    const welcome = await renderWelcomeMessage(admin, convo.user_id!);
    return reply(admin, convo, sessionApiKey, fromPhone, welcome);
  }


  // Unsupported attachment short-circuit.
  if (unsupportedDocType && !pdfMedia) {
    return reply(
      admin,
      convo,
      sessionApiKey,
      fromPhone,
      "Sorry, I can only process PDF files and YouTube links right now.",
    );
  }

  // Poll votes must always grade the exact quiz identified by the poll's
  // WhatsApp message id, regardless of conversation state (session may have
  // finished, user may be uploading a new set, etc.). If the vote matches a
  // known quiz row for this user, handle it and return before state routing.
  if (pollResponse && pollMessageId) {
    const handled = await tryGradeQuizAnswer(admin, convo, sessionApiKey, fromPhone, {
      pollText: pollResponse,
      pollMessageId,
    });
    if (handled) return;
  }

  // ===== Implicit new-session upload detection =====
  // If a YouTube link or PDF arrives OUTSIDE of awaiting_content (the
  // explicit path right after *new*), treat it as an implicit new-session
  // request and confirm before processing. This avoids losing uploads sent
  // from general / session_active, and avoids asking the user to resend.
  const incomingYtMatch = body.match(/https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\/\S+/i);
  const hasIncomingUpload = !!incomingYtMatch || !!pdfMedia;
  if (
    hasIncomingUpload &&
    convo.state !== "awaiting_content" &&
    convo.state !== "awaiting_new_session_confirmation"
  ) {
    const blockingMidFlow =
      convo.state === "awaiting_flashcard_count" ||
      convo.state === "awaiting_time_gap" ||
      convo.state === "awaiting_recall_time_gap" ||
      convo.state === "awaiting_recall_pick" ||
      convo.state === "awaiting_dupe_decision" ||
      convo.state === "awaiting_start_choice" ||
      convo.state === "awaiting_start_datetime" ||
      convo.state === "processing";

    if (blockingMidFlow) {
      return reply(
        admin,
        convo,
        sessionApiKey,
        fromPhone,
        "Let's finish your current setup first, or type *cancel* to abort.",
      );
    }
    const pending_source = incomingYtMatch
      ? { kind: "youtube" as const, url: incomingYtMatch[0] }
      : { kind: "pdf" as const, pdf: pdfMedia! };
    await transition(admin, convo, "awaiting_new_session_confirmation", { pending_source });
    const desc =
      pending_source.kind === "youtube"
        ? "*YouTube video*"
        : `*PDF*${pending_source.pdf.fileName ? ` (${pending_source.pdf.fileName})` : ""}`;
    return reply(
      admin,
      convo,
      sessionApiKey,
      fromPhone,
      `I see you sent a ${desc}. Start a new study set with it? Reply *yes* or *no*.`,
    );
  }

  // ===== New-session upload confirmation state =====
  // Handles the yes/no answer after we asked the user whether to start a
  // new study set with a YouTube link or PDF they sent unprompted.
  if (convo.state === "awaiting_new_session_confirmation") {
    const yes = /^(y|yes|yep|yeah|yup|confirm|ok|okay|sure|do it|go ahead|proceed)$/i.test(body.trim());
    const no = /^(n|no|nope|nah|cancel|nevermind|never ?mind|back|abort|skip|drop|ignore|forget it)$/i.test(body.trim());
    if (yes) {
      const pending = convo.context?.pending_source as GenerateInput | undefined;
      if (!pending) {
        await transition(admin, convo, "general", {});
        return reply(
          admin,
          convo,
          sessionApiKey,
          fromPhone,
          "I lost track of that upload, please send it again.",
        );
      }
      await transition(admin, convo, "awaiting_content", {});
      return processNewSessionSource(admin, convo, sessionApiKey, fromPhone, pending);
    }
    if (no) {
      await transition(admin, convo, "general", {});
      return reply(
        admin,
        convo,
        sessionApiKey,
        fromPhone,
        "No problem, ignored 👍 Type *new* anytime to start one.",
      );
    }
    // Unclear answer: drop the pending upload and let the message route normally.
    await transition(admin, convo, "general", {});
  }


  let intent = detectCommand(body);


  // AI fallback: if regex didn't recognize a command, ask the classifier.
  // Skip when the message is trivial, when an attachment / URL is present
  // (that's data, not a command), and when the conversation is mid-flow
  // expecting a specific structured reply (poll options, numeric counts).
  const midFlowState =
    convo.state === "awaiting_flashcard_count" ||
    convo.state === "awaiting_time_gap" ||
    convo.state === "awaiting_recall_time_gap" ||
    convo.state === "awaiting_recall_pick" ||
    convo.state === "awaiting_dupe_decision" ||
    convo.state === "awaiting_session_action_pick" ||
    convo.state === "awaiting_start_choice" ||
    convo.state === "awaiting_start_datetime" ||
    convo.state === "processing";

  const looksLikeYoutube = /https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//i.test(body);
  const isContentUpload = convo.state === "awaiting_content" && (looksLikeYoutube || !!pdfMedia);
  if (
    !intent &&
    body.length > 2 &&
    !pdfMedia &&
    !looksLikeYoutube &&
    !midFlowState &&
    !isContentUpload &&
    !pollResponse
  ) {
    try {
      const { classifyCommandIntent } = await import("./ai/roles.server");
      const classified = await classifyCommandIntent({
        userMessage: body,
        currentState: convo.state,
      });
      if (classified) {
        intent = classified;
        console.log(`[bot] AI classifier routed message to ${classified}`);
      }
    } catch (err) {
      console.error("[bot] intent classifier failed, falling through to chat", err);
    }
  }


  // ===== Single-session cancel confirmation =====
  if (convo.state === "awaiting_single_cancel_confirmation") {
    const clean = body.trim().toLowerCase();
    const yes = /^(y|yes|yep|yeah|confirm|ok|okay|sure|do it|go ahead)$/.test(clean);
    const no = /^(n|no|nope|nah|cancel|nevermind|never ?mind|abort|stop|keep it|don'?t)$/.test(clean);
    const pendingId = (convo.context.pending_cancel_id as string | undefined) ?? null;
    const pendingLabel = (convo.context.pending_cancel_label as string | undefined) ?? "that session";
    if (yes && pendingId) {
      const { pending_cancel_id: _a, pending_cancel_label: _b, ...rest } = convo.context;
      await transition(admin, convo, "general", rest);
      return applySessionAction(admin, convo, sessionApiKey, fromPhone, "cancel", [pendingId]);
    }
    if (no) {
      const { pending_cancel_id: _a, pending_cancel_label: _b, ...rest } = convo.context;
      await transition(admin, convo, "general", rest);
      return reply(admin, convo, sessionApiKey, fromPhone, `Kept *${pendingLabel}* running.`);
    }
    return reply(admin, convo, sessionApiKey, fromPhone, `Cancel *${pendingLabel}*? Reply *yes* or *no*.`);
  }

  // ===== Cancel confirmation state (legacy: just clear if user is here) =====
  if (convo.state === "awaiting_cancel_confirmation") {
    await transition(admin, convo, "general", {});
  }

  // ===== Global session commands (any phrasing, any state) =====
  if (intent === "PAUSE") {
    return startSessionActionFlow(admin, convo, sessionApiKey, fromPhone, "pause");
  }
  if (intent === "RESUME") {
    return startSessionActionFlow(admin, convo, sessionApiKey, fromPhone, "resume");
  }
  if (intent === "CANCEL") {
    return startSessionActionFlow(admin, convo, sessionApiKey, fromPhone, "cancel");
  }


  // NEW / HELP / EXIT apply in idle states AND in session_active so users can
  // start a fresh set while old cards are still being delivered. They do NOT
  // override mid-flow states (awaiting_flashcard_count, awaiting_time_gap,
  // awaiting_dupe_decision, processing) — except NEW, which always restarts.
  const inIdleState = convo.state === "general" || convo.state === "awaiting_content";
  const inShortcutState = inIdleState || convo.state === "session_active";
  const inMidFlowState =
    convo.state === "awaiting_flashcard_count" ||
    convo.state === "awaiting_time_gap" ||
    convo.state === "awaiting_recall_time_gap" ||
    convo.state === "awaiting_recall_pick";

  if (intent === "EXIT" && inShortcutState) {
    await transition(admin, convo, "general", {});
    return reply(admin, convo, sessionApiKey, fromPhone, "No problem, back to the main chat. Type *new* whenever you're ready 🙌");
  }
  if (intent === "NEW" && (inShortcutState || inMidFlowState)) {
    await transition(admin, convo, "awaiting_content", {});
    const usage = await uploadUsageLine(admin, convo.user_id!);
    return reply(admin, convo, sessionApiKey, fromPhone, "Awesome, let's build a new study set 🎯\n\nSend me a *YouTube link* or upload a *PDF* to get started." + usage);
  }
  if (intent === "HELP" && inShortcutState) {
    const usage = await uploadUsageLine(admin, convo.user_id!);
    return reply(admin, convo, sessionApiKey, fromPhone, "Here's what I can do 📚\n• Type *new* to make a study set from a YouTube video or PDF\n• Ask me anything about Memodrop\n• *PAUSE* / *RESUME* / *CANCEL* to control your active sessions" + usage);
  }

  // Recall keyword detection — in idle states (general/awaiting_content) or
  // during an active session, a bare short message that matches a saved
  // recall name jumps straight into the restart flow. Skip if we already
  // recognised a command intent, if there is media, or if the text looks
  // like a URL / very long free-form message.
  if (
    !intent &&
    !pdfMedia &&
    inShortcutState &&
    convo.user_id &&
    body &&
    body.trim().length <= 60 &&
    !/https?:\/\//i.test(body)
  ) {
    const matches = await findRecallMatches(admin, convo.user_id, body);
    if (matches.length === 1) {
      return promptRecallTimeGap(admin, convo, sessionApiKey, fromPhone, matches[0]);
    }
    if (matches.length > 1) {
      await transition(admin, convo, "awaiting_recall_pick", {
        ...convo.context,
        recall_candidates: matches,
      });
      const list = matches
        .map((m, i) => `${i + 1}. *${m.name}* (${m.flashcard_count ?? 0} cards)`)
        .join("\n");
      return reply(
        admin,
        convo,
        sessionApiKey,
        fromPhone,
        `Found a few sets that match — which one? Reply with the number:\n\n${list}`,
      );
    }
  }




  switch (convo.state) {
    case "awaiting_content": {
      const ytMatch = body.match(/https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\/\S+/i);
      let source: GenerateInput | null = null;
      if (ytMatch) {
        source = { kind: "youtube", url: ytMatch[0] };
      } else if (pdfMedia) {
        source = { kind: "pdf", pdf: pdfMedia };
      }
      if (!source) {
        return reply(admin, convo, sessionApiKey, fromPhone, "Send me a YouTube link or upload a PDF to continue. (*cancel* to exit.)");
      }
      return processNewSessionSource(admin, convo, sessionApiKey, fromPhone, source);
    }

    case "awaiting_dupe_decision": {
      const options: string[] = Array.isArray(convo.context.dupe_options)
        ? convo.context.dupe_options
        : ["Use existing", "Replace it", "Cancel"];
      const source = convo.context.source as GenerateInput | undefined;
      const existingId = convo.context.existing_session_id as string | undefined;
      if (!source || !existingId) {
        await transition(admin, convo, "general", {});
        return reply(admin, convo, sessionApiKey, fromPhone, "Something went wrong, let's start over. Type *new*.");
      }
      const choice = options.find((o) => o.toLowerCase() === body.toLowerCase());
      if (!choice) {
        await reply(admin, convo, sessionApiKey, fromPhone, `Please reply with one of: ${options.join(", ")}.`);
        try {
          await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
            question: "What should I do with the existing study set?",
            options,
          });
        } catch (err) {
          console.error("[bot] sendPoll dupe resend failed", err);
        }
        return;
      }
      if (/^cancel$/i.test(choice)) {
        await transition(admin, convo, "general", {});
        return reply(admin, convo, sessionApiKey, fromPhone, "Okay, your existing study set is unchanged. Type *new* whenever you want another set.");
      }
      if (/^use existing/i.test(choice)) {
        await transition(admin, convo, "session_active", {});
        return sendCannedNextItemReply(admin, convo, sessionApiKey, fromPhone);
      }
      // Replace: cancel the old session AND its pending deliveries, then
      // continue into the normal flashcard-count flow. Generation will hit
      // the dedupe path (no AI re-call, no upload counted) and build a fresh
      // schedule with the new count + gap.
      await admin
        .from("sessions")
        .update({ status: "cancelled" })
        .eq("id", existingId);
      await admin
        .from("delivery_schedule")
        .update({ status: "cancelled" })
        .eq("session_id", existingId)
        .eq("status", "pending");

      const plan = await loadUserPlan(admin, convo.user_id!);
      if (!plan) {
        await transition(admin, convo, "general", {});
        return reply(admin, convo, sessionApiKey, fromPhone, "I couldn't load your plan. Please try again in a moment.");
      }
      const flashcardOptions = Array.isArray(plan.flashcard_poll_options)
        ? plan.flashcard_poll_options.filter((n: any) => Number.isInteger(n) && n > 0)
        : [];
      if (flashcardOptions.length < 2) {
        await transition(admin, convo, "general", {});
        return reply(admin, convo, sessionApiKey, fromPhone, "Plan misconfigured (no flashcard options). Please contact support.");
      }
      await transition(admin, convo, "awaiting_flashcard_count", {
        source,
        flashcard_options: flashcardOptions,
      });
      try {
        await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
          question: "Old set cancelled ♻️ How many flashcards in the new one?",
          options: flashcardOptions.map((n: number) => String(n)),
        });
      } catch (err) {
        console.error("[bot] sendPoll dupe-replace flashcard failed", err);
        await reply(admin, convo, sessionApiKey, fromPhone, `Old set cancelled. How many flashcards? Reply with one of: ${flashcardOptions.join(", ")}`);
      }
      return;
    }
    case "awaiting_flashcard_count": {
      // Re-load plan to catch mid-flow plan changes.
      const plan = await loadUserPlan(admin, convo.user_id!);
      const offered = await ensureFlashcardOptions(admin, convo, plan);
      if (!plan) {
        return reply(admin, convo, sessionApiKey, fromPhone, "I couldn't load your plan. Please try again in a moment.");
      }
      if (offered.length < 2) {
        return reply(admin, convo, sessionApiKey, fromPhone, "Plan misconfigured (no flashcard options). Please contact support.");
      }
      const n = parseInt(body, 10);
      const matched = Number.isFinite(n) && offered.includes(n);
      if (!matched || !plan || n > plan.max_flashcards_per_session) {
        await reply(admin, convo, sessionApiKey, fromPhone, `Please reply with one of: ${offered.join(", ")}.`);
        try {
          await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
            question: "How many flashcards?",
            options: offered.map((x) => String(x)),
          });
        } catch (err) {
          console.error("[bot] sendPoll flashcard resend failed", err);
          await reply(admin, convo, sessionApiKey, fromPhone, `Reply with one of: ${offered.join(", ")}`);
        }
        return;
      }

      // Dedupe branch: if this count flow was started because the user re-sent
      // content that already has an active set, decide based on whether the
      // chosen count matches the existing one.
      const existingSessionId = convo.context.existing_session_id as string | undefined;
      const existingFlashcardCount = convo.context.existing_flashcard_count as number | undefined;
      const existingSessionsRaw = convo.context.existing_sessions as
        | Array<{ id: string; flashcard_count: number | null; status?: string | null }>
        | undefined;
      const existingSessions: Array<{ id: string; flashcard_count: number | null; status?: string | null }> =
        Array.isArray(existingSessionsRaw) && existingSessionsRaw.length > 0
          ? existingSessionsRaw
          : existingSessionId
            ? [{ id: existingSessionId, flashcard_count: existingFlashcardCount ?? null, status: null }]
            : [];
      if (existingSessions.length > 0) {
        const used = await countMonthlyUploads(admin, convo.user_id!);
        // existing_sessions is newest-first, so the first match keeps the freshest set.
        // Only live (active/paused/completed) sets can be "kept" as-is; a cancelled
        // match still has its flashcards cached, so we restart from that cache
        // (no AI re-run, no upload counted) via the recall/restart path.
        const liveMatch = existingSessions.find(
          (s) => s.flashcard_count === n && s.status !== "cancelled",
        );
        if (liveMatch) {
          // Same content + same count → just keep that existing set. No AI, no upload.
          await transition(admin, convo, "session_active", {});
          await reply(
            admin,
            convo,
            sessionApiKey,
            fromPhone,
            `♻️ Keeping your existing ${n}-card set (*no upload counted*, still ${used}/${plan.max_uploads_per_month} this month)`,
          );
          return sendCannedNextItemReply(admin, convo, sessionApiKey, fromPhone);
        }
        const cancelledMatch = existingSessions.find(
          (s) => s.flashcard_count === n && s.status === "cancelled",
        );
        if (cancelledMatch) {
          // Cached flashcards from the cancelled set are still in the DB — restart
          // from them via the recall path (no AI, no upload counted).
          const { data: srcMeta } = await admin
            .from("sessions")
            .select("id, recall_name, content_title")
            .eq("id", cancelledMatch.id)
            .maybeSingle();
          const name =
            ((srcMeta as any)?.recall_name as string | null) ??
            ((srcMeta as any)?.content_title as string | null) ??
            "your set";
          return promptRecallTimeGap(admin, convo, sessionApiKey, fromPhone, {
            id: cancelledMatch.id,
            name,
            flashcard_count: n,
          });
        }
        // Different count → re-runs the AI on cached content, so it DOES count
        // as an upload. Pre-check the monthly cap before cancelling the old sets.
        if (used >= plan.max_uploads_per_month) {
          return reply(
            admin,
            convo,
            sessionApiKey,
            fromPhone,
            overCapMessage(plan.display_name, plan.max_uploads_per_month),
          );
        }
        const idsToCancel = existingSessions.map((s) => s.id);
        await admin
          .from("sessions")
          .update({ status: "cancelled" })
          .in("id", idsToCancel);
        await admin
          .from("delivery_schedule")
          .update({ status: "cancelled" })
          .in("session_id", idsToCancel)
          .eq("status", "pending");
        await reply(
          admin,
          convo,
          sessionApiKey,
          fromPhone,
          `♻️ Rebuilding from cached content at ${n} cards (*1 upload counted*, ${used + 1}/${plan.max_uploads_per_month} this month)`,
        );
      }




      const timeLabels: string[] = Array.isArray(plan.time_gap_poll_options)
        ? plan.time_gap_poll_options.filter((s: any) => typeof s === "string")
        : [];
      const timeOptions = timeLabels
        .map((label) => ({ label, minutes: parseTimeGapLabel(label) }))
        .filter((o): o is { label: string; minutes: number } => o.minutes !== null);
      if (timeOptions.length < 2) {
        return reply(admin, convo, sessionApiKey, fromPhone, "Plan misconfigured (no time-gap options). Please contact support.");
      }

      await transition(admin, convo, "awaiting_time_gap", {
        ...convo.context,
        flashcard_count: n,
        time_gap_options: timeOptions,
      });
      try {
        await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
          question: `${n} it is 💪 How often should I send a card?`,
          options: timeOptions.map((o) => o.label),
        });
      } catch (err) {
        console.error("[bot] sendPoll time-gap failed", err);
        await reply(
          admin,
          convo,
          sessionApiKey,
          fromPhone,
          `${n} it is 💪\n\nHow often should I send a card? Reply with one of: ${timeOptions.map((o) => o.label).join(", ")}`,
        );
      }
      return;
    }
    case "awaiting_time_gap": {
      const plan = await loadUserPlan(admin, convo.user_id!);
      const offered = await ensureTimeGapOptions(admin, convo, plan);
      if (!plan) {
        return reply(admin, convo, sessionApiKey, fromPhone, "I couldn't load your plan. Please try again in a moment.");
      }
      if (offered.length < 2) {
        return reply(admin, convo, sessionApiKey, fromPhone, "Plan misconfigured (no time-gap options). Please contact support.");
      }
      const picked = offered.find((o) => o.label === body);
      if (
        !picked ||
        !Array.isArray(plan.time_gap_poll_options) ||
        !plan.time_gap_poll_options.includes(picked?.label ?? "")
      ) {
        await reply(admin, convo, sessionApiKey, fromPhone, `Please reply with one of: ${offered.map((o) => o.label).join(", ")}.`);
        try {
          await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
            question: "Time between cards?",
            options: offered.map((o) => o.label),
          });
        } catch (err) {
          console.error("[bot] sendPoll time-gap resend failed", err);
          await reply(admin, convo, sessionApiKey, fromPhone, `Reply with one of: ${offered.map((o) => o.label).join(", ")}`);
        }
        return;
      }
      const source = convo.context.source as GenerateInput | undefined;
      const count = convo.context.flashcard_count as number | undefined;
      if (!source || !count) {
        await transition(admin, convo, "general", {});
        return reply(admin, convo, sessionApiKey, fromPhone, "Something went wrong, let's start over. Type *new*.");
      }
      // Paid plans get a scheduling choice; free plans start immediately.
      if (!plan.is_free) {
        return promptStartChoice(admin, convo, sessionApiKey, fromPhone, {
          flavor: "new",
          flashcardCount: count,
          timeGapMinutes: picked.minutes,
          extraContext: { session_api_key: sessionApiKey },
        });
      }
      return finalizeNewGeneration(admin, convo, sessionApiKey, fromPhone, {
        timeGapMinutes: picked.minutes,
        startAtIso: null,
      });
    }

    case "awaiting_recall_pick": {
      const candidates = Array.isArray(convo.context.recall_candidates)
        ? (convo.context.recall_candidates as Array<{ id: string; name: string; flashcard_count: number | null }>)
        : [];
      const n = parseInt(body.trim(), 10);
      if (!Number.isFinite(n) || n < 1 || n > candidates.length) {
        return reply(
          admin,
          convo,
          sessionApiKey,
          fromPhone,
          `Please reply with a number between 1 and ${candidates.length}.`,
        );
      }
      const chosen = candidates[n - 1];
      return promptRecallTimeGap(admin, convo, sessionApiKey, fromPhone, chosen);
    }
    case "awaiting_recall_time_gap": {
      const plan = await loadUserPlan(admin, convo.user_id!);
      const offered = await ensureTimeGapOptions(admin, convo, plan);
      if (!plan || offered.length < 2) {
        return reply(admin, convo, sessionApiKey, fromPhone, "Plan misconfigured (no time-gap options). Please contact support.");
      }
      const picked = offered.find((o) => o.label === body);
      if (!picked) {
        await reply(admin, convo, sessionApiKey, fromPhone, `Please reply with one of: ${offered.map((o) => o.label).join(", ")}.`);
        try {
          await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
            question: "Time between cards?",
            options: offered.map((o) => o.label),
          });
        } catch (err) {
          console.error("[bot] sendPoll recall time-gap resend failed", err);
        }
        return;
      }
      const sourceSessionId = convo.context.recall_source_session_id as string | undefined;
      const recallName = (convo.context.recall_source_name as string | undefined) ?? null;
      if (!sourceSessionId || !convo.user_id) {
        await transition(admin, convo, "general", {});
        return reply(admin, convo, sessionApiKey, fromPhone, "Something went wrong, let's start over. Type *new*.");
      }
      // Paid plans get the same scheduling choice for recalls.
      const flashcardCount = (convo.context.recall_source_flashcard_count as number | undefined) ?? 0;
      if (!plan.is_free) {
        return promptStartChoice(admin, convo, sessionApiKey, fromPhone, {
          flavor: "recall",
          flashcardCount: flashcardCount || 10,
          timeGapMinutes: picked.minutes,
          extraContext: {},
        });
      }
      return finalizeRecallGeneration(admin, convo, sessionApiKey, fromPhone, {
        timeGapMinutes: picked.minutes,
        startAtIso: null,
      });
    }

    case "awaiting_start_choice": {
      const startNow = /^(?:1|start now|now|start)$/i.test(body.trim());
      const later = /^(?:2|schedule|schedule for later|later)$/i.test(body.trim());
      const flavor = (convo.context.schedule_flavor as "new" | "recall" | undefined) ?? "new";
      const timeGapMinutes = convo.context.time_gap_minutes as number;
      if (startNow) {
        if (flavor === "recall") {
          return finalizeRecallGeneration(admin, convo, sessionApiKey, fromPhone, { timeGapMinutes, startAtIso: null });
        }
        return finalizeNewGeneration(admin, convo, sessionApiKey, fromPhone, { timeGapMinutes, startAtIso: null });
      }
      if (later) {
        await transition(admin, convo, "awaiting_start_datetime", { ...convo.context });
        return reply(
          admin,
          convo,
          sessionApiKey,
          fromPhone,
          "When should I start? Reply with a date and time (Sri Lanka).\nExamples: *tomorrow 8am*, *today 9:30pm*, *2026-07-20 19:30*, *in 3 hours*.",
        );
      }
      await reply(admin, convo, sessionApiKey, fromPhone, "Please tap *Start now* or *Schedule for later*.");
      return;
    }

    case "awaiting_start_datetime": {
      const { parseSriLankaDateTime, formatSriLankaDateTime } = await import("./scheduling/datetime");
      const parsed = parseSriLankaDateTime(body);
      if (!parsed.ok) {
        const msg =
          parsed.reason === "past"
            ? "That's in the past. Give me a time at least a couple of minutes from now."
            : parsed.reason === "too_far"
            ? "Please pick a start time within the next 30 days."
            : "I couldn't understand that time 🤔 Try *tomorrow 8am*, *today 9:30pm*, or *2026-07-20 19:30*.";
        return reply(admin, convo, sessionApiKey, fromPhone, msg);
      }
      const flavor = (convo.context.schedule_flavor as "new" | "recall" | undefined) ?? "new";
      const timeGapMinutes = convo.context.time_gap_minutes as number;
      const startAtIso = parsed.date.toISOString();
      await reply(
        admin,
        convo,
        sessionApiKey,
        fromPhone,
        `Got it — starting *${formatSriLankaDateTime(parsed.date)}* ⏰`,
      );
      if (flavor === "recall") {
        return finalizeRecallGeneration(admin, convo, sessionApiKey, fromPhone, { timeGapMinutes, startAtIso });
      }
      return finalizeNewGeneration(admin, convo, sessionApiKey, fromPhone, { timeGapMinutes, startAtIso });
    }



    case "awaiting_session_action_pick": {
      return handleSessionActionPick(admin, convo, sessionApiKey, fromPhone, body);
    }
    case "processing":
      return reply(admin, convo, sessionApiKey, fromPhone, "Still generating your set, give me a moment ⏳");
    case "session_active": {
      // Quiz answers are only accepted via poll taps.
      if (pollResponse) {
        const handled = await tryGradeQuizAnswer(admin, convo, sessionApiKey, fromPhone, { pollText: pollResponse, pollMessageId });
        if (handled) return;
        // Poll text didn't match a pending quiz — fall through to chat.
      }
      // Free-form messages during an active session should still get an
      // intelligent, FAQ-grounded reply instead of the canned ETA message.
      return handleGeneralChat(admin, convo, sessionApiKey, fromPhone, body);
    }
    case "general":
    default:
      return handleGeneralChat(admin, convo, sessionApiKey, fromPhone, body);
  }
}

// ===== Free-form chat (FAQ-grounded website assistant) =====

async function handleGeneralChat(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  body: string,
) {
  if (!body) {
    return reply(admin, convo, sessionApiKey, fromPhone, "Say something and I'll help 🙂 Type *new* to build a study set.");
  }
  try {
    const { conversationalReply } = await import("./ai/roles.server");
    const [faqContext, userName] = await Promise.all([
      loadFaqContext(admin),
      loadUserDisplayName(admin, convo.user_id),
    ]);
    const text = await conversationalReply({
      userMessage: body,
      userName,
      history: convo.history,
      faqContext,
    });
    // Persist the user turn alongside the assistant turn (reply() appends the assistant turn).
    convo.history = [...convo.history, { role: "user" as const, content: body }].slice(-20);
    return reply(admin, convo, sessionApiKey, fromPhone, text);
  } catch (err) {
    console.error("[bot] general chat AI failed", err);
    return reply(
      admin,
      convo,
      sessionApiKey,
      fromPhone,
      "I'm having trouble thinking right now, please try again in a moment. Or type *new* to build a study set.",
    );
  }
}

async function loadFaqContext(admin: SupabaseClient): Promise<string> {
  try {
    const { data } = await admin
      .from("faqs")
      .select("question_pattern, answer")
      .eq("is_active", true)
      .order("priority", { ascending: false })
      .limit(20);
    if (!data || data.length === 0) return "";
    return data
      .map((f: any) => `Q: ${f.question_pattern}\nA: ${f.answer}`)
      .join("\n\n");
  } catch (err) {
    console.warn("[bot] loadFaqContext failed", err);
    return "";
  }
}

async function loadUserDisplayName(
  admin: SupabaseClient,
  userId: string | null,
): Promise<string | null> {
  if (!userId) return null;
  try {
    const { data } = await admin
      .from("profiles")
      .select("full_name, email")
      .eq("id", userId)
      .maybeSingle();
    const name = (data?.full_name ?? "").trim();
    if (name) return name.split(/\s+/)[0];
    const email = (data?.email ?? "").trim();
    if (email) return email.split("@")[0];
    return null;
  } catch {
    return null;
  }
}

// ===== Number assignment / load balancing =====

async function ensureNumberAssignment(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
): Promise<boolean> {
  // user_id is guaranteed by loadOrCreate → resolveUserId (auto-provisions a profile).
  const { data: profile } = await admin
    .from("profiles")
    .select("assigned_wa_number_id")
    .eq("id", convo.user_id)
    .maybeSingle();
  if (profile?.assigned_wa_number_id) return true;

  const target = await pickLoadBalancedNumber(admin);
  if (!target) {
    await reply(
      admin,
      convo,
      sessionApiKey,
      fromPhone,
      "We're at capacity right now. Please try again soon!",
    );
    return false;
  }

  await admin
    .from("profiles")
    .update({ assigned_wa_number_id: target.id })
    .eq("id", convo.user_id);
  await admin
    .from("whatsapp_numbers")
    .update({ current_user_count: target.current_user_count + 1 })
    .eq("id", target.id);

  const pct = ((target.current_user_count + 1) / Math.max(1, target.max_user_capacity)) * 100;
  if (pct >= 80) {
    console.warn(
      `[capacity warning] whatsapp_numbers id=${target.id} is at ${Math.round(pct)}% capacity`,
    );
  }
  return true;
}

async function pickLoadBalancedNumber(admin: SupabaseClient) {
  const { data: nums } = await admin
    .from("whatsapp_numbers")
    .select("id, current_user_count, max_user_capacity, status")
    .eq("status", "active");
  if (!nums || nums.length === 0) return null;
  const eligible = nums.filter(
    (n) => (n.current_user_count ?? 0) < (n.max_user_capacity ?? 0),
  );
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => {
    const ra = (a.current_user_count ?? 0) / Math.max(1, a.max_user_capacity ?? 1);
    const rb = (b.current_user_count ?? 0) / Math.max(1, b.max_user_capacity ?? 1);
    return ra - rb;
  });
  return eligible[0];
}

// ===== PAUSE / RESUME / CANCEL =====

type SessionAction = "pause" | "resume" | "cancel";
const ALL_SESSIONS_LABEL = "All sessions";

function eligibleStatusesFor(action: SessionAction): string[] {
  if (action === "pause") return ["active"];
  if (action === "resume") return ["paused"];
  return ["active", "paused"];
}

function pastTenseFor(action: SessionAction) {
  return action === "pause" ? "paused" : action === "resume" ? "resumed" : "cancelled";
}

function emptyMsgFor(action: SessionAction) {
  if (action === "pause") return "No active sessions to pause.";
  if (action === "resume") return "No paused sessions to resume.";
  return "No active sessions to cancel.";
}

function shortLabelForSession(row: { recall_name: string | null; content_title: string | null; flashcard_count_requested: number | null }, index: number): string {
  const base = (row.recall_name ?? row.content_title ?? `Session ${index + 1}`).trim();
  const truncated = base.length > 60 ? base.slice(0, 57) + "…" : base;
  const cards = row.flashcard_count_requested;
  const suffix = cards ? ` · ${cards} cards` : "";
  return truncated + suffix;
}

async function startSessionActionFlow(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  action: SessionAction,
) {
  if (!convo.user_id) {
    return reply(admin, convo, sessionApiKey, fromPhone, emptyMsgFor(action));
  }
  const { data: rows, error } = await admin
    .from("sessions")
    .select("id, recall_name, content_title, flashcard_count_requested, created_at")
    .eq("user_id", convo.user_id)
    .in("status", eligibleStatusesFor(action))
    .order("created_at", { ascending: false });
  if (error) {
    console.warn(`[bot] ${action} lookup failed`, error);
    return reply(admin, convo, sessionApiKey, fromPhone, `Couldn't ${action} right now, try again in a moment.`);
  }
  const eligible = rows ?? [];
  if (eligible.length === 0) {
    return reply(admin, convo, sessionApiKey, fromPhone, emptyMsgFor(action));
  }
  if (eligible.length === 1) {
    if (action === "cancel") {
      const only = eligible[0] as any;
      const label = shortLabelForSession(only, 0);
      await transition(admin, convo, "awaiting_single_cancel_confirmation", {
        ...convo.context,
        pending_cancel_id: only.id as string,
        pending_cancel_label: label,
      });
      return reply(
        admin,
        convo,
        sessionApiKey,
        fromPhone,
        `Cancel *${label}*? Reply *yes* to confirm or *no* to keep it.`,
      );
    }
    return applySessionAction(admin, convo, sessionApiKey, fromPhone, action, [eligible[0].id as string]);
  }
  // >1 → show one-time picker poll.
  const items = eligible.slice(0, 11).map((r: any, i: number) => ({
    id: r.id as string,
    label: shortLabelForSession(r, i),
  }));
  // Ensure labels are unique to avoid poll rejections.
  const seen = new Map<string, number>();
  for (const it of items) {
    const n = (seen.get(it.label) ?? 0) + 1;
    seen.set(it.label, n);
    if (n > 1) it.label = `${it.label} (${n})`;
  }
  const options = [...items.map((it) => it.label), ALL_SESSIONS_LABEL];
  await transition(admin, convo, "awaiting_session_action_pick", {
    ...convo.context,
    pending_action: action,
    picker_items: items,
    all_label: ALL_SESSIONS_LABEL,
  });
  const verb = action === "pause" ? "pause" : action === "resume" ? "resume" : "cancel";
  try {
    await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
      question: `Which session should I ${verb}?`,
      options,
    });
  } catch (err) {
    console.error(`[bot] sendPoll ${action} picker failed`, err);
    await reply(admin, convo, sessionApiKey, fromPhone, `Which session should I ${verb}? Reply with one of:\n${options.map((o, i) => `${i + 1}. ${o}`).join("\n")}`);
  }
}

async function handleSessionActionPick(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  body: string,
) {
  const action = (convo.context.pending_action as SessionAction | undefined) ?? null;
  const items = Array.isArray(convo.context.picker_items)
    ? (convo.context.picker_items as Array<{ id: string; label: string }>)
    : [];
  const allLabel = (convo.context.all_label as string | undefined) ?? ALL_SESSIONS_LABEL;
  if (!action || items.length === 0) {
    await transition(admin, convo, "general", {});
    return reply(admin, convo, sessionApiKey, fromPhone, "That request expired. Send *pause*, *resume*, or *cancel* again.");
  }
  const trimmed = body.trim();
  let ids: string[] | null = null;
  if (trimmed.toLowerCase() === allLabel.toLowerCase()) {
    ids = items.map((it) => it.id);
  } else {
    const byLabel = items.find((it) => it.label.toLowerCase() === trimmed.toLowerCase());
    if (byLabel) {
      ids = [byLabel.id];
    } else {
      const n = parseInt(trimmed, 10);
      if (Number.isFinite(n) && n >= 1 && n <= items.length + 1) {
        ids = n === items.length + 1 ? items.map((it) => it.id) : [items[n - 1].id];
      }
    }
  }
  if (!ids) {
    return reply(
      admin,
      convo,
      sessionApiKey,
      fromPhone,
      `Please pick one of:\n${[...items.map((it) => it.label), allLabel].map((o, i) => `${i + 1}. ${o}`).join("\n")}`,
    );
  }
  return applySessionAction(admin, convo, sessionApiKey, fromPhone, action, ids);
}

async function applySessionAction(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  action: SessionAction,
  ids: string[],
) {
  if (ids.length === 0) {
    await transition(admin, convo, "general", {});
    return reply(admin, convo, sessionApiKey, fromPhone, emptyMsgFor(action));
  }
  if (action === "pause") {
    const { error } = await admin.from("sessions").update({ status: "paused" }).in("id", ids);
    if (error) {
      console.warn("[bot] pause failed", error);
      return reply(admin, convo, sessionApiKey, fromPhone, "Couldn't pause right now, try again in a moment.");
    }
    await transition(admin, convo, "general", {});
    return reply(
      admin, convo, sessionApiKey, fromPhone,
      ids.length === 1
        ? "Paused ⏸️ Send *RESUME* to continue."
        : `Paused ${ids.length} sessions ⏸️ Send *RESUME* to continue.`,
    );
  }
  if (action === "resume") {
    const { error } = await admin.from("sessions").update({ status: "active" }).in("id", ids);
    if (error) {
      console.warn("[bot] resume failed", error);
      return reply(admin, convo, sessionApiKey, fromPhone, "Couldn't resume right now, try again in a moment.");
    }
    await transition(admin, convo, "general", {});
    return reply(
      admin, convo, sessionApiKey, fromPhone,
      ids.length === 1 ? "Resumed ▶️" : `Resumed ${ids.length} sessions ▶️`,
    );
  }
  // cancel
  const { error: sessErr } = await admin.from("sessions").update({ status: "cancelled" }).in("id", ids);
  if (sessErr) {
    console.warn("[bot] cancel sessions failed", sessErr);
    return reply(admin, convo, sessionApiKey, fromPhone, "Couldn't cancel right now, try again in a moment.");
  }
  const { error: schedErr } = await admin
    .from("delivery_schedule")
    .update({ status: "cancelled" })
    .in("session_id", ids)
    .eq("status", "pending");
  if (schedErr) console.warn("[bot] cancel schedule failed", schedErr);

  await transition(admin, convo, "general", {});
  await reply(
    admin, convo, sessionApiKey, fromPhone,
    ids.length === 1
      ? "Cancelled ❌ Sending your recap PDF now…"
      : `Cancelled ${ids.length} sessions ❌ Sending recap PDFs now…`,
  );

  // Fire-and-forget recap delivery for each cancelled session.
  const { deliverRecapAndRestartTip } = await import("./session-recap.server");
  for (const sid of ids) {
    try { await deliverRecapAndRestartTip(sid); } catch (err) {
      console.warn("[bot] recap after cancel failed", sid, err);
    }
  }
  return;
}


// Shared "process this YouTube/PDF source as a new study set" pipeline.
// Used both from the natural awaiting_content path (right after *new*) and
// from the implicit-upload confirmation yes-branch. Runs the upload-cap
// check, dedupe, and flashcard-count poll, transitioning state on success.
async function processNewSessionSource(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  source: GenerateInput,
): Promise<void> {
  // Enforce monthly upload cap before offering options.
  const plan = await loadUserPlan(admin, convo.user_id!);
  if (!plan) {
    return reply(admin, convo, sessionApiKey, fromPhone, "I couldn't load your plan. Please try again in a moment.");
  }
  const used = await countMonthlyUploads(admin, convo.user_id!);
  if (used >= plan.max_uploads_per_month) {
    return reply(
      admin,
      convo,
      sessionApiKey,
      fromPhone,
      overCapMessage(plan.display_name, plan.max_uploads_per_month),
    );
  }

  // Dedupe: for YouTube we hash the URL; for PDF we have to download +
  // extract the file to hash it. We cache the extracted markdown on
  // convo.context so the generator can skip the second round-trip.
  if (source.kind === "youtube") {
    const { youtubeDedupeKey } = await import("./ingest/youtube.server");
    const hash = await sha256HexBot(youtubeDedupeKey(source.url));
    const dupes = await findLiveDupes(admin, convo.user_id!, hash);
    if (dupes.length > 0) {
      (source as any).prefetchedHash = hash;
      return offerDupeChoice(admin, convo, sessionApiKey, fromPhone, source, dupes);
    }
  } else if (source.kind === "pdf") {
    try {
      const ex = await prefetchPdf(sessionApiKey, source.pdf);
      const hash = await sha256HexBot(`pdf:${ex.markdown}`);
      source.prefetchedMarkdown = ex.markdown;
      source.prefetchedTitle = ex.title;
      source.prefetchedHash = hash;
      source.prefetchedPageCount = ex.pageCount;
      const dupes = await findLiveDupes(admin, convo.user_id!, hash);
      if (dupes.length > 0) {
        return offerDupeChoice(admin, convo, sessionApiKey, fromPhone, source, dupes);
      }
    } catch (err: any) {
      const code = String(err?.message ?? "");
      const { UNREADABLE_PDF_MSG } = await import("./ingest/pdf.server");
      let userMsg: string;
      if (code === "MEDIA_TOO_LARGE") {
        userMsg = "That PDF is too big to process (WhatsApp caps attachments at 25 MB). Please upload a smaller file 📄";
      } else if (code === "MEDIA_DECRYPT_FAILED") {
        userMsg = "I couldn't download that PDF. Please try sending it again.";
      } else if (code === UNREADABLE_PDF_MSG) {
        userMsg = code;
      } else {
        console.error("[bot] prefetchPdf failed:", err);
        userMsg = "Something went wrong reading that PDF. Please try again.";
      }
      return reply(admin, convo, sessionApiKey, fromPhone, userMsg);
    }
  }

  const flashcardOptions = Array.isArray(plan.flashcard_poll_options)
    ? plan.flashcard_poll_options.filter((n: any) => Number.isInteger(n) && n > 0)
    : [];
  if (flashcardOptions.length < 2) {
    return reply(admin, convo, sessionApiKey, fromPhone, "Plan misconfigured (no flashcard options). Please contact support.");
  }

  await transition(admin, convo, "awaiting_flashcard_count", {
    source,
    flashcard_options: flashcardOptions,
  });
  const ackMsg = source.kind === "youtube" ? "Got the video ✨" : "Got the PDF 📄";
  const usageLine = `\n\n📊 Uploads this month: ${used}/${plan.max_uploads_per_month}`;
  try {
    await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
      question: `${ackMsg} How many flashcards should I generate?${usageLine}`,
      options: flashcardOptions.map((n: number) => String(n)),
    });
  } catch (err) {
    console.error("[bot] sendPoll flashcard failed", err);
    await reply(
      admin,
      convo,
      sessionApiKey,
      fromPhone,
      `${ackMsg}\n\nHow many flashcards? Reply with one of: ${flashcardOptions.join(", ")}${usageLine}`,
    );
  }
}



// Canned reply used when a user types free-form text during an active session.
// We never forward arbitrary user messages to the AI — AI is only used for
// generating flashcards & quizzes. If we can find their next scheduled item,
// tell them when it's coming; otherwise send a generic nudge.
async function sendCannedNextItemReply(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
) {
  let minutesUntilNext: number | null = null;
  if (convo.user_id) {
    try {
      const { data } = await admin
        .from("delivery_schedule")
        .select("actual_scheduled_at, sessions!inner(user_id, status)")
        .eq("status", "pending")
        .eq("sessions.user_id", convo.user_id)
        .order("actual_scheduled_at", { ascending: true })
        .limit(1);
      const nextAt = data?.[0]?.actual_scheduled_at;
      if (nextAt) {
        const diffMs = new Date(nextAt).getTime() - Date.now();
        minutesUntilNext = Math.max(1, Math.round(diffMs / 60000));
      }
    } catch (err) {
      console.warn("[bot] next-item lookup failed", err);
    }
  }
  const msg =
    minutesUntilNext !== null
      ? `📚 Your next card is coming in about ${minutesUntilNext} minute${minutesUntilNext === 1 ? "" : "s"}.\n\nType *new* to start another study set, or *PAUSE* / *RESUME* / *CANCEL* to control your session.`
      : "📚 You're all set, your next card will arrive on schedule.\n\nType *new* to start another study set, or *PAUSE* / *RESUME* / *CANCEL* to control your session.";
  return reply(admin, convo, sessionApiKey, fromPhone, msg);
}

async function tryGradeQuizAnswer(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  input: { letter?: "A" | "B" | "C" | "D"; pollText?: string; pollMessageId?: string | null },
): Promise<boolean> {
  if (!convo.user_id) return false;

  let quiz: any = null;
  let idx = -1;

  // Preferred path: look up the exact quiz by the poll's WhatsApp message id.
  // This avoids grading the wrong quiz when multiple are pending.
  if (input.pollMessageId && input.pollText !== undefined) {
    // 1) Direct match on wasender_message_id (numeric WaSender msgId).
    const { data: exact } = await admin
      .from("quizzes")
      .select("id, question, options, correct_index, explanation, delivered_at, session_id, user_answer_index, sessions!inner(user_id)")
      .eq("wasender_message_id", input.pollMessageId)
      .eq("sessions.user_id", convo.user_id)
      .maybeSingle();
    if (exact) {
      const opts: string[] = Array.isArray(exact.options) ? exact.options : [];
      const i = opts.indexOf(input.pollText);
      if (i >= 0) {
        quiz = exact;
        idx = i;
      }
    }

    // 2) WAMID path: WaSender webhooks give us the Baileys WAMID
    //    (e.g. "3EB0..."), not the numeric wasender msgId stored on quizzes.
    //    poll_messages is keyed by WAMID and stores the poll's question +
    //    options, so we can resolve the quiz for this user through it.
    if (!quiz) {
      const { data: pollRow } = await admin
        .from("poll_messages")
        .select("question, options")
        .eq("message_id", input.pollMessageId)
        .maybeSingle();
      if (pollRow && Array.isArray(pollRow.options)) {
        // Quiz question is stored without the "🎯 Quiz N: " prefix that
        // appears in the poll question. Strip that prefix if present.
        const rawQ: string = String(pollRow.question ?? "");
        const strippedQ = rawQ.replace(/^🎯\s*Quiz\s*\d+:\s*/i, "").trim();
        const { data: candidates } = await admin
          .from("quizzes")
          .select("id, question, options, correct_index, explanation, delivered_at, session_id, user_answer_index, sessions!inner(user_id)")
          .eq("sessions.user_id", convo.user_id)
          .in("question", [strippedQ, rawQ])
          .order("delivered_at", { ascending: false });
        const optsJson = JSON.stringify(pollRow.options);
        const match = (candidates ?? []).find(
          (q: any) => JSON.stringify(q.options ?? []) === optsJson,
        );
        if (match) {
          const opts: string[] = Array.isArray(match.options) ? match.options : [];
          const i = opts.indexOf(input.pollText);
          if (i >= 0) {
            quiz = match;
            idx = i;
          }
        }
      }
    }
  }

  // Fallback: scan all delivered quizzes (covers legacy rows without
  // wasender_message_id and the typed-letter path). Do NOT restrict to
  // unanswered — users can re-answer the same poll and expect fresh feedback.
  if (!quiz) {
    const { data: rows } = await admin
      .from("quizzes")
      .select("id, question, options, correct_index, explanation, delivered_at, session_id, user_answer_index, sessions!inner(user_id)")
      .eq("delivered", true)
      .eq("sessions.user_id", convo.user_id)
      .order("delivered_at", { ascending: false });
    const pending = rows ?? [];
    if (!pending.length) return false;

    if (input.pollText !== undefined) {
      for (const q of pending) {
        const opts: string[] = Array.isArray(q.options) ? q.options : [];
        const i = opts.indexOf(input.pollText);
        if (i >= 0) { quiz = q; idx = i; break; }
      }
      if (!quiz) return false;
    } else if (input.letter) {
      // Letter path grades the most recent unanswered quiz to preserve prior
      // behaviour when the user types "A"/"B"/"C"/"D" without a poll tap.
      quiz = pending.find((q: any) => q.user_answer_index === null) ?? null;
      if (!quiz) return false;
      const opts: string[] = Array.isArray(quiz.options) ? quiz.options : [];
      idx = { A: 0, B: 1, C: 2, D: 3 }[input.letter];
      if (idx >= opts.length) return false;
    } else {
      return false;
    }
  }

  const opts: string[] = Array.isArray(quiz.options) ? quiz.options : [];

  const correct = idx === quiz.correct_index;
  await admin
    .from("quizzes")
    .update({
      user_answer_index: idx,
      answered_correctly: correct,
      answered_at: new Date().toISOString(),
    })
    .eq("id", quiz.id);

  const correctText = opts[quiz.correct_index] ?? "";
  const msg = correct
    ? `✅ Correct! ${quiz.explanation ?? ""}`.trim()
    : `❌ Not quite. The answer was *${correctText}*\n\n${quiz.explanation ?? ""}`.trim();
  await reply(admin, convo, sessionApiKey, fromPhone, msg);
  return true;
}

async function dispatchGeneration(convoId: string) {
  // Build absolute URL to our own generate-session route. In Workers a
  // fetch to our own host works as a sub-request; we don't await its body.
  const base =
    process.env.PUBLIC_APP_URL ||
    process.env.APP_URL ||
    `https://memodropmvp.lovable.app`;
  const url = `${base.replace(/\/$/, "")}/api/public/hooks/generate-session`;
  const apikey =
    process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
  try {
    // Fire-and-forget: don't await the long-running generation. We still
    // await fetch() itself so the request is initiated before this handler returns.
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({ convoId }),
    }).catch((err) => {
      console.warn(`[bot] dispatchGeneration fetch error`, err);
    });
  } catch (err) {
    console.warn(`[bot] dispatchGeneration threw`, err);
  }
}

// ===== Scheduling helpers (paid-plan start-time picker) =====

async function promptStartChoice(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  opts: {
    flavor: "new" | "recall";
    flashcardCount: number;
    timeGapMinutes: number;
    extraContext: Record<string, any>;
  },
) {
  const { estimateSessionSpanMinutes, formatSpan } = await import("./scheduling/datetime");
  const spanMin = estimateSessionSpanMinutes(opts.flashcardCount, opts.timeGapMinutes);
  const spanLabel = spanMin > 0 ? formatSpan(spanMin) : "a short window";
  const quizCount = Math.ceil(opts.flashcardCount / 2);
  const breakdown = `${opts.flashcardCount} card${opts.flashcardCount === 1 ? "" : "s"} + ${quizCount} quiz${quizCount === 1 ? "" : "zes"}`;
  await transition(admin, convo, "awaiting_start_choice", {
    ...convo.context,
    ...opts.extraContext,
    schedule_flavor: opts.flavor,
    time_gap_minutes: opts.timeGapMinutes,
  });
  try {
    await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
      question: `This set (${breakdown}) will run over ~${spanLabel}. When should I start?`,
      options: ["Start now", "Schedule for later"],
    });
  } catch (err) {
    console.error("[bot] sendPoll start-choice failed", err);
    await reply(
      admin,
      convo,
      sessionApiKey,
      fromPhone,
      `This set (${breakdown}) will run over ~${spanLabel}. Reply *start now* or *schedule for later*.`,
    );
  }

}

async function finalizeNewGeneration(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  opts: { timeGapMinutes: number; startAtIso: string | null },
) {
  await transition(admin, convo, "processing", {
    ...convo.context,
    time_gap_minutes: opts.timeGapMinutes,
    session_api_key: sessionApiKey,
    recall_name: null,
    start_at_iso: opts.startAtIso,
    schedule_flavor: undefined,
  });
  const isDedupe = !!convo.context.existing_session_id;
  let uploadLine = "";
  if (!isDedupe) {
    const usedBefore = await countMonthlyUploads(admin, convo.user_id!);
    const planForCount = await loadUserPlan(admin, convo.user_id!);
    if (planForCount) {
      uploadLine = `\n\n📊 Upload counted: ${usedBefore + 1}/${planForCount.max_uploads_per_month} this month.`;
    }
  }
  const startLine = opts.startAtIso
    ? `\n\nScheduled to start at your chosen time ⏰`
    : "";
  await reply(
    admin,
    convo,
    sessionApiKey,
    fromPhone,
    `Nice, ${formatGap(opts.timeGapMinutes)} 📬\n\nOn it ✨${startLine}${uploadLine}`,
  );
  await dispatchGeneration(convo.id);
}

async function finalizeRecallGeneration(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  opts: { timeGapMinutes: number; startAtIso: string | null },
) {
  const sourceSessionId = convo.context.recall_source_session_id as string | undefined;
  const recallName = (convo.context.recall_source_name as string | undefined) ?? null;
  if (!sourceSessionId || !convo.user_id) {
    await transition(admin, convo, "general", {});
    return reply(admin, convo, sessionApiKey, fromPhone, "Something went wrong, let's start over. Type *new*.");
  }
  const planId = await (async () => {
    const { data } = await admin.from("profiles").select("plan_id").eq("id", convo.user_id!).maybeSingle();
    return (data?.plan_id as string | null) ?? null;
  })();
  try {
    const { restartRecallSession } = await import("./session-generator.server");
    await restartRecallSession({
      admin,
      userId: convo.user_id,
      sourceSessionId,
      timeGapMinutes: opts.timeGapMinutes,
      planId,
      waNumberId: convo.wa_number_id,
      startAtIso: opts.startAtIso,
    });
  } catch (err: any) {
    const code = String(err?.message ?? "");
    if (code === "DEDUPE_SOURCE_PURGED" || code === "RECALL_SOURCE_NOT_FOUND") {
      if (sourceSessionId) {
        await admin
          .from("sessions")
          .update({ recall_name: null, recall_name_normalized: null })
          .eq("id", sourceSessionId);
      }
      await transition(admin, convo, "awaiting_content", {});
      return reply(
        admin,
        convo,
        sessionApiKey,
        fromPhone,
        `That recall set${recallName ? ` (*${recallName}*)` : ""} was auto-deleted after the retention window. Send the original YouTube link or PDF and I'll rebuild it.`,
      );
    }
    console.error("[bot] restartRecallSession failed", err);
    await transition(admin, convo, "general", {});
    return reply(admin, convo, sessionApiKey, fromPhone, "I hit a snag restarting that set 😕 Try again in a moment, or type *new*.");
  }
  await transition(admin, convo, "session_active", {});
  const startLine = opts.startAtIso ? "at your chosen time" : "in about a minute";
  return reply(
    admin,
    convo,
    sessionApiKey,
    fromPhone,
    `♻️ Restarted *${recallName ?? "your set"}* ${formatGap(opts.timeGapMinutes)} — first card ${startLine} (*no upload counted*).`,
  );
}



async function loadOrCreate(admin: SupabaseClient, waNumberId: string, phone: string): Promise<Convo> {
  const { data: existing } = await admin
    .from("bot_conversations").select("*").eq("wa_number_id", waNumberId).eq("user_phone", phone).maybeSingle();
  if (existing) return existing as unknown as Convo;
  const userId = await resolveOrCreateUserId(admin, phone);
  // Use upsert to survive concurrent webhook deliveries (race on the
  // (wa_number_id, user_phone) unique index). Initial state is "new" so the
  // very first inbound message triggers the welcome onboarding.
  const { data: created, error } = await admin
    .from("bot_conversations")
    .upsert(
      { wa_number_id: waNumberId, user_phone: phone, user_id: userId, state: "new", context: {}, history: [] },
      { onConflict: "wa_number_id,user_phone", ignoreDuplicates: false },
    )
    .select("*").single();
  if (error) throw error;
  return created as unknown as Convo;
}

/**
 * Look up an existing profile by WhatsApp number, OR auto-provision a brand
 * new auth user + profile for a WhatsApp-only signup. WhatsApp-only users are
 * fully valid — they never have to visit the website.
 */
async function resolveOrCreateUserId(admin: SupabaseClient, phone: string): Promise<string> {
  const normalized = phone.replace(/\D/g, "");
  const plusForm = `+${normalized}`;
  const { data: existing } = await admin
    .from("profiles")
    .select("id")
    .or(`whatsapp_number.eq.${phone},whatsapp_number.eq.${plusForm},whatsapp_number.eq.${normalized}`)
    .maybeSingle();
  if (existing?.id) return existing.id as string;

  // Create an auth user. The handle_new_user trigger inserts the profile row
  // with the free plan automatically; we then patch the WhatsApp fields.
  const syntheticEmail = `wa_${normalized}@whatsapp.memodrop.local`;
  const password = crypto.randomUUID() + crypto.randomUUID();
  const { data: createdAuth, error: authErr } = await (admin as any).auth.admin.createUser({
    email: syntheticEmail,
    password,
    email_confirm: true,
    user_metadata: { name: `WhatsApp ${plusForm}`, source: "whatsapp" },
  });
  if (authErr || !createdAuth?.user?.id) {
    // Likely race: another concurrent webhook just created it. Re-query.
    const { data: again } = await admin
      .from("profiles")
      .select("id")
      .eq("whatsapp_number", plusForm)
      .maybeSingle();
    if (again?.id) return again.id as string;
    throw authErr ?? new Error("Failed to provision WhatsApp user");
  }
  const newId = createdAuth.user.id as string;

  // Make sure the free plan is set (trigger picks it up via is_free flag, but
  // we re-assert for safety) and stamp the WhatsApp fields.
  const { data: freePlan } = await admin
    .from("plans")
    .select("id")
    .eq("plan_name", "free")
    .maybeSingle();
  await admin
    .from("profiles")
    .update({
      whatsapp_number: plusForm,
      whatsapp_verified: true,
      plan_id: freePlan?.id ?? null,
    })
    .eq("id", newId);

  return newId;
}

async function transition(admin: SupabaseClient, convo: Convo, state: string, context: Record<string, any>) {
  convo.state = state;
  convo.context = context;
  await admin.from("bot_conversations")
    .update({ state, context, last_message_at: new Date().toISOString() })
    .eq("id", convo.id);
}

async function patchConversationContext(
  admin: SupabaseClient,
  convo: Convo,
  context: Record<string, any>,
) {
  convo.context = context;
  await admin
    .from("bot_conversations")
    .update({ context, last_message_at: new Date().toISOString() })
    .eq("id", convo.id);
}

async function ensureFlashcardOptions(
  admin: SupabaseClient,
  convo: Convo,
  plan: UserPlan | null,
): Promise<number[]> {
  const existing = Array.isArray(convo.context.flashcard_options)
    ? convo.context.flashcard_options.filter((n: unknown): n is number => Number.isInteger(n) && Number(n) > 0)
    : [];
  if (existing.length >= 2) return existing;

  const repaired = Array.isArray(plan?.flashcard_poll_options)
    ? plan.flashcard_poll_options.filter((n: unknown): n is number => Number.isInteger(n) && Number(n) > 0)
    : [];
  if (repaired.length >= 2) {
    await patchConversationContext(admin, convo, {
      ...convo.context,
      flashcard_options: repaired,
    });
  }
  return repaired;
}

async function ensureTimeGapOptions(
  admin: SupabaseClient,
  convo: Convo,
  plan: UserPlan | null,
): Promise<Array<{ label: string; minutes: number }>> {
  const existing = Array.isArray(convo.context.time_gap_options)
    ? convo.context.time_gap_options.filter(
        (o: unknown): o is { label: string; minutes: number } =>
          !!o &&
          typeof (o as any).label === "string" &&
          typeof (o as any).minutes === "number" &&
          Number.isFinite((o as any).minutes),
      )
    : [];
  if (existing.length >= 2) return existing;

  const repaired = Array.isArray(plan?.time_gap_poll_options)
    ? plan.time_gap_poll_options
        .filter((label: unknown): label is string => typeof label === "string")
        .map((label: string) => ({ label, minutes: parseTimeGapLabel(label) }))
        .filter((o): o is { label: string; minutes: number } => o.minutes !== null)
    : [];
  if (repaired.length >= 2) {
    await patchConversationContext(admin, convo, {
      ...convo.context,
      time_gap_options: repaired,
    });
  }
  return repaired;
}

async function promptRecallTimeGap(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  chosen: { id: string; name: string; flashcard_count: number | null },
) {
  const plan = await loadUserPlan(admin, convo.user_id!);
  const offered = await ensureTimeGapOptions(admin, convo, plan);
  if (!plan || offered.length < 2) {
    await transition(admin, convo, "general", {});
    return reply(admin, convo, sessionApiKey, fromPhone, "Plan misconfigured (no time-gap options). Please contact support.");
  }
  await transition(admin, convo, "awaiting_recall_time_gap", {
    ...convo.context,
    recall_source_session_id: chosen.id,
    recall_source_name: chosen.name,
    recall_source_flashcard_count: chosen.flashcard_count,
    time_gap_options: offered,
  });

  const nCards = chosen.flashcard_count ?? 0;
  await reply(
    admin,
    convo,
    sessionApiKey,
    fromPhone,
    `♻️ Restarting *${chosen.name}* (${nCards} card${nCards === 1 ? "" : "s"}) — pick a time between cards 👇`,
  );
  try {
    await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
      question: "Time between cards?",
      options: offered.map((o) => o.label),
    });
  } catch (err) {
    console.error("[bot] sendPoll recall time-gap failed", err);
  }
}

async function findRecallMatches(
  admin: SupabaseClient,
  userId: string,
  text: string,
): Promise<Array<{ id: string; name: string; flashcard_count: number | null }>> {
  const normalized = normalizeRecallName(text);
  if (!normalized) return [];
  // Collapse rows that point at the same underlying flashcard set (same source
  // content + same requested count). Keep the newest row per group.
  const dedupe = (rows: any[]) => {
    const seen = new Set<string>();
    const out: any[] = [];
    for (const r of rows) {
      const key = `${r.content_hash ?? r.id}::${r.flashcard_count_requested ?? "-"}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
    return out;
  };
  // Exact normalized match first.
  const { data: exact } = await admin
    .from("sessions")
    .select("id, recall_name, flashcard_count_requested, content_hash, created_at")
    .eq("user_id", userId)
    .eq("recall_name_normalized", normalized)
    .in("status", ["active", "paused", "completed", "cancelled"])
    .order("created_at", { ascending: false });
  if (exact && exact.length > 0) {
    return dedupe(exact).map((r: any) => ({
      id: r.id as string,
      name: (r.recall_name as string) ?? "your set",
      flashcard_count: r.flashcard_count_requested as number | null,
    }));
  }
  // Keyword-overlap fallback: any stored recall name whose token set overlaps
  // with the user's message, ranked by overlap size.
  const userTokens = new Set(normalized.split(" ").filter((t) => t.length >= 3));
  if (userTokens.size === 0) return [];
  const { data: named } = await admin
    .from("sessions")
    .select("id, recall_name, recall_name_normalized, flashcard_count_requested, content_hash, created_at")
    .eq("user_id", userId)
    .not("recall_name_normalized", "is", null)
    .in("status", ["active", "paused", "completed", "cancelled"])
    .order("created_at", { ascending: false })
    .limit(100);
  const scored = (named ?? [])
    .map((r: any) => {
      const tokens = String(r.recall_name_normalized ?? "").split(" ").filter((t: string) => t.length >= 3);
      const overlap = tokens.filter((t: string) => userTokens.has(t)).length;
      return { r, overlap };
    })
    .filter((x) => x.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap);
  return dedupe(scored.map((s) => s.r)).slice(0, 5).map((r: any) => ({
    id: r.id as string,
    name: (r.recall_name as string) ?? "your set",
    flashcard_count: r.flashcard_count_requested as number | null,
  }));
}

async function reply(admin: SupabaseClient, convo: Convo, sessionApiKey: string, to: string, text: string) {
  await sendText({ sessionApiKey, to, text });
  const history = [...convo.history, { role: "assistant" as const, content: text }].slice(-20);
  await admin.from("bot_conversations")
    .update({ history, last_message_at: new Date().toISOString() })
    .eq("id", convo.id);
  await admin.from("messages_log").insert({
    user_id: convo.user_id,
    direction: "outbound",
    wa_number_id: convo.wa_number_id,
    recipient_number: to,
    message_type: "text",
    content_preview: text.slice(0, 200),
  });
}

async function sendTrackedPoll(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  to: string,
  poll: { question: string; options: string[] },
) {
  const response = await sendPoll({
    sessionApiKey,
    to,
    question: poll.question,
    options: poll.options,
  });
  await admin.from("messages_log").insert({
    user_id: convo.user_id,
    direction: "outbound",
    wa_number_id: convo.wa_number_id,
    recipient_number: to,
    message_type: "poll",
    wasender_message_id: getWaSenderMessageId(response),
    payload: response as any,
    content_preview: `${poll.question} | ${poll.options.join(" / ")}`.slice(0, 200),
  });
}

// ===== Plan & quota helpers (exported so generate-session can re-check) =====

export type UserPlan = {
  id: string;
  display_name: string;
  max_uploads_per_month: number;
  max_flashcards_per_session: number;
  flashcard_poll_options: number[];
  time_gap_poll_options: string[];
  is_free: boolean;
};

export async function loadUserPlan(
  admin: SupabaseClient,
  userId: string,
): Promise<UserPlan | null> {
  const { data: profile } = await admin
    .from("profiles")
    .select("plan_id")
    .eq("id", userId)
    .maybeSingle();
  if (!profile?.plan_id) return null;
  const { data: plan } = await admin
    .from("plans")
    .select("id, display_name, max_uploads_per_month, max_flashcards_per_session, flashcard_poll_options, time_gap_poll_options, is_free")
    .eq("id", profile.plan_id)
    .maybeSingle();
  if (!plan) return null;
  return plan as unknown as UserPlan;
}


/**
 * Count cost-bearing uploads this calendar month (UTC). Excludes dedup-only
 * sessions tagged with failure_reason like 'deduped_from:%' since those
 * didn't consume AI tokens.
 */
export async function countMonthlyUploads(
  admin: SupabaseClient,
  userId: string,
): Promise<number> {
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const { count } = await admin
    .from("sessions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", monthStart.toISOString())
    .or("failure_reason.is.null,failure_reason.not.like.deduped_from:%");
  return count ?? 0;
}

/** Map a plan's time_gap_poll_options label to minutes. Unknown → null. */
export function parseTimeGapLabel(label: string): number | null {
  const map: Record<string, number> = {
    "5 min": 5,
    "15 min": 15,
    "30 min": 30,
    "1 hour": 60,
    "2 hours": 120,
    "6 hours": 360,
    "1 day": 1440,
    "Once daily": 1440,
  };
  return map[label] ?? null;
}

export function overCapMessage(planDisplayName: string, cap: number): string {
  if (cap >= 500) {
    return `You've hit your monthly cap of ${cap} on the ${planDisplayName} plan 📈\n\nReach out to support@memodrop.io and we'll sort it.`;
  }
  if (cap >= 50) {
    return `You've used all ${cap} uploads on the ${planDisplayName} plan this month 📚\n\nUpgrade to Pro for 500/month: https://memodrop.io/pricing`;
  }
  return `You've used all ${cap} uploads on the ${planDisplayName} plan this month 📚\n\nUpgrade to Starter (50/mo) or Pro (500/mo): https://memodrop.io/pricing`;
}

/** Short footer like "📊 Uploads this month: 3/50" shown alongside idle/start
 *  messages so the user always sees their remaining monthly quota. Returns
 *  empty string if the plan can't be loaded so callers can safely concat. */
export async function uploadUsageLine(admin: SupabaseClient, userId: string): Promise<string> {
  const plan = await loadUserPlan(admin, userId);
  if (!plan) return "";
  const used = await countMonthlyUploads(admin, userId);
  return `\n\n📊 Uploads this month: ${used}/${plan.max_uploads_per_month}`;
}


const DEFAULT_WELCOME_TEMPLATE =
  "👋 Welcome to Memodrop, {name}! I turn YouTube videos and PDFs into bite-sized flashcards delivered right here on WhatsApp, no app needed.\n\nTo get started, just send me a YouTube link or upload a PDF you want to learn from. 🚀";

/**
 * Load the superadmin-editable welcome template from public.config and
 * substitute {name} with the user's first name (or "there" when unknown).
 * Falls back to the built-in copy if the row is missing or unreadable.
 */
export async function renderWelcomeMessage(admin: SupabaseClient, userId: string): Promise<string> {
  let template = DEFAULT_WELCOME_TEMPLATE;
  try {
    const { data } = await admin
      .from("config")
      .select("value")
      .eq("key", "welcome_message_template")
      .maybeSingle();
    const raw = (data as any)?.value;
    const str = typeof raw === "string" ? raw : raw == null ? "" : String(raw);
    if (str.trim()) template = str;
  } catch {
    // ignore — fall back to default
  }

  let firstName = "there";
  try {
    const { data: profile } = await admin
      .from("profiles")
      .select("name")
      .eq("id", userId)
      .maybeSingle();
    const n = (profile as any)?.name?.trim?.();
    if (n) firstName = n.split(/\s+/)[0];
  } catch {
    // ignore
  }
  return template.replaceAll("{name}", firstName);
}


const DEFAULT_CONTENT_LIMIT_TEMPLATE =
  "Heads up: your plan's content limit meant I only covered {percent}% of the transcript (ending around \"{ending_quote}\"). Upgrade to include the rest.";

/**
 * Load the superadmin-editable content-limit template from public.config and
 * substitute {percent} and {ending_quote}. Falls back to the built-in copy.
 * Returns null when there is nothing to send (no truncation info available).
 */
export async function renderContentLimitMessage(
  admin: SupabaseClient,
  percent: number | null,
  endingQuote: string | null,
  legacyHint: string | null,
): Promise<string | null> {
  let template = DEFAULT_CONTENT_LIMIT_TEMPLATE;
  try {
    const { data } = await admin
      .from("config")
      .select("value")
      .eq("key", "content_limit_template")
      .maybeSingle();
    const raw = (data as any)?.value;
    const str = typeof raw === "string" ? raw : raw == null ? "" : String(raw);
    if (str.trim()) template = str;
  } catch {
    // ignore — fall back to default
  }

  // If we have no structured info but a legacy hint, send the legacy string
  // verbatim so PDF page-range messages still look right.
  if ((percent == null || !endingQuote) && legacyHint) {
    return `Heads up: your plan's content limit meant I only covered ${legacyHint}. Upgrade to include the rest.`;
  }
  if (percent == null || !endingQuote) return null;

  return template
    .replaceAll("{percent}", String(percent))
    .replaceAll("{ending_quote}", endingQuote);
}


// Local SHA-256 helper for YouTube dedupe lookups. Mirrors the hash format
// used in session-generator.server.ts so lookups match.
async function sha256HexBot(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Look up the most recent live (active/paused) session for the user that
// matches this content hash AND was not itself a dedupe row. Used by both
// YouTube and PDF dedupe flows. Returns enough spec info to show the user
// what they currently have.
type DupeRow = {
  id: string;
  content_title: string | null;
  flashcard_count: number | null;
  time_gap_minutes: number | null;
  status: string | null;
  created_at: string | null;
  pending_deliveries: number;
};

async function findLiveDupes(
  admin: SupabaseClient,
  userId: string,
  hash: string,
): Promise<DupeRow[]> {
  const { data } = await admin
    .from("sessions")
    .select("id, content_title, flashcard_count_requested, time_gap_selected_minutes, status, created_at")
    .eq("user_id", userId)
    .eq("content_hash", hash)
    .in("status", ["active", "paused", "completed", "cancelled"])
    .or("failure_reason.is.null,and(failure_reason.not.like.deduped_from:%,failure_reason.not.like.regen_from_cache:%)")
    .order("created_at", { ascending: false });
  const rows = (data ?? []) as any[];
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id as string);
  const pendingBySession = new Map<string, number>();
  const { data: pending } = await admin
    .from("delivery_schedule")
    .select("session_id")
    .in("session_id", ids)
    .eq("status", "pending");
  for (const p of (pending ?? []) as any[]) {
    const sid = p.session_id as string;
    pendingBySession.set(sid, (pendingBySession.get(sid) ?? 0) + 1);
  }
  return rows.map((r) => ({
    id: r.id as string,
    content_title: (r.content_title as string | null) ?? null,
    flashcard_count: (r.flashcard_count_requested as number | null) ?? null,
    time_gap_minutes: (r.time_gap_selected_minutes as number | null) ?? null,
    status: (r.status as string | null) ?? null,
    created_at: (r.created_at as string | null) ?? null,
    pending_deliveries: pendingBySession.get(r.id as string) ?? 0,
  }));
}

async function findLiveDupe(
  admin: SupabaseClient,
  userId: string,
  hash: string,
): Promise<DupeRow | null> {
  const rows = await findLiveDupes(admin, userId, hash);
  return rows[0] ?? null;
}

function formatGap(minutes: number | null): string {
  if (!minutes || minutes <= 0) return "—";
  if (minutes < 60) return `every ${minutes} min`;
  if (minutes % 60 === 0) {
    const h = minutes / 60;
    if (h === 24) return "once daily";
    return `every ${h} hour${h === 1 ? "" : "s"}`;
  }
  return `every ${minutes} min`;
}

function formatAge(iso: string | null): string {
  if (!iso) return "";
  const diffMs = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return "";
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? "" : "s"}`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function existingSetsBlock(dupes: DupeRow[]): string {
  const newest = dupes[0];
  const title = newest?.content_title ? `"${newest.content_title}"` : "this content";
  const header =
    dupes.length === 1
      ? `📂 You already have a study set for ${title}:`
      : `📂 You already have ${dupes.length} study sets for ${title}:`;
  const blocks = dupes.map((d) => {
    const line1 = `• ${d.flashcard_count ?? "?"} flashcards · ${formatGap(d.time_gap_minutes)} · ${d.status ?? "?"}`;
    const parts: string[] = [];
    parts.push(`${d.pending_deliveries} still to send`);
    const age = formatAge(d.created_at);
    if (age) parts.push(`created ${age}`);
    return `${line1}\n  ${parts.join(" · ")}`;
  });
  return `${header}\n\n${blocks.join("\n\n")}`;
}

// When a duplicate is detected we no longer ask "Use existing / Replace /
// Cancel". Instead we go straight to the flashcard-count poll and stash
// the existing session ids + counts on the convo. In awaiting_flashcard_count
// we compare: chosen count matches any existing set → silently keep it;
// different count → cancel all old sets and rebuild at the new count.
async function offerDupeChoice(
  admin: SupabaseClient,
  convo: Convo,
  sessionApiKey: string,
  fromPhone: string,
  source: GenerateInput,
  dupes: DupeRow[],
) {
  const plan = await loadUserPlan(admin, convo.user_id!);
  const flashcardOptions = Array.isArray(plan?.flashcard_poll_options)
    ? plan!.flashcard_poll_options.filter((n: any) => Number.isInteger(n) && n > 0)
    : [];
  if (!plan || flashcardOptions.length < 2) {
    await transition(admin, convo, "general", {});
    return reply(admin, convo, sessionApiKey, fromPhone, "Plan misconfigured (no flashcard options). Please contact support.");
  }
  const newest = dupes[0];
  await transition(admin, convo, "awaiting_flashcard_count", {
    source,
    flashcard_options: flashcardOptions,
    existing_session_id: newest.id,
    existing_flashcard_count: newest.flashcard_count,
    existing_sessions: dupes.map((d) => ({ id: d.id, flashcard_count: d.flashcard_count, status: d.status })),
  });
  const specs = existingSetsBlock(dupes);
  const explainer =
    `${specs}\n\n` +
    `Pick the *same* number as one of these to KEEP that set (no new upload counted).\n` +
    `Pick a *different* number to REBUILD at the new size (counts as 1 upload, re-runs the AI on cached content).`;
  // Send the explainer as plain text first — WhatsApp poll questions have a
  // tight character limit and rich multi-line specs cause the poll send to
  // fail. The poll itself is a short, separate message.
  await reply(admin, convo, sessionApiKey, fromPhone, explainer);
  try {
    await sendTrackedPoll(admin, convo, sessionApiKey, fromPhone, {
      question: "How many flashcards?",
      options: flashcardOptions.map((n: number) => String(n)),
    });
  } catch (err) {
    console.error("[bot] sendPoll dupe-count failed", err);
    await reply(
      admin,
      convo,
      sessionApiKey,
      fromPhone,
      `How many flashcards? Reply with one of: ${flashcardOptions.join(", ")}`,
    );
  }
}


// Download + extract a PDF up-front so we can (a) hash it for dedupe and
// (b) hand the extracted markdown to the generator without re-downloading.
async function prefetchPdf(
  sessionApiKey: string,
  pdf: PdfMedia,
): Promise<{ markdown: string; title: string | null; pageCount: number }> {
  const { decryptMedia } = await import("./wasender.server");
  const { extractFromBytes, UNREADABLE_PDF_MSG } = await import("./ingest/pdf.server");
  const { publicUrl } = await decryptMedia({
    sessionApiKey,
    messageId: pdf.messageId,
    mediaKind: "documentMessage",
    media: {
      url: pdf.url,
      mediaKey: pdf.mediaKey,
      mimetype: pdf.mimetype,
      fileSha256: pdf.fileSha256,
      fileLength: pdf.fileLength,
      fileName: pdf.fileName,
    },
  });
  let bytes: Uint8Array;
  try {
    const res = await fetch(publicUrl);
    if (!res.ok) throw new Error("dl");
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    throw new Error(UNREADABLE_PDF_MSG);
  }
  const ex = await extractFromBytes(bytes, pdf.fileName ?? null);
  return { markdown: ex.markdown, title: ex.title, pageCount: ex.pageCount };
}

