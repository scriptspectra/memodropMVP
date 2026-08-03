// Server-only WhatsApp OTP service.
// All access uses supabaseAdmin (RLS denies all client access to whatsapp_otps).
//
// Flow guarantees:
//  - 6-digit OTP, 10-min expiry
//  - Max 3 issue requests per 10 minutes per phone
//  - Max 5 wrong verify attempts → 30-min lockout
//  - Codes stored as peppered SHA-256 hashes; never logged
//  - One WhatsApp number ↔ one account (enforced by profiles_whatsapp_number_key)

import type { SupabaseClient } from "@supabase/supabase-js";
import { sendText } from "@/lib/wasender.server";

export type OtpPurpose = "login" | "link";

export class OtpError extends Error {
  constructor(
    public code:
      | "INVALID_PHONE"
      | "RATE_LIMITED"
      | "LOCKED_OUT"
      | "NO_PENDING_OTP"
      | "EXPIRED"
      | "INVALID_CODE"
      | "ALREADY_LINKED"
      | "NO_WA_SENDER"
      | "INTERNAL",
    message: string,
    public meta?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const MAX_ISSUE_PER_WINDOW = 3;
const ISSUE_WINDOW_MS = 10 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;
const LOCKOUT_MS = 30 * 60 * 1000;

export function normalizePhone(raw: string): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (!/^[1-9]\d{7,14}$/.test(digits)) {
    throw new OtpError("INVALID_PHONE", "Phone must be in international E.164 format, e.g. +94771234567");
  }
  return `+${digits}`;
}

function pepper(): string {
  const k = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  return k.slice(0, 16) || "memodrop-otp-pepper";
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashOtp(code: string, phone: string): Promise<string> {
  return sha256Hex(`${code}:${phone}:${pepper()}`);
}

export function generateOtp(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return (arr[0] % 1_000_000).toString().padStart(6, "0");
}

function constantTimeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let m = 0;
  for (let i = 0; i < a.length; i++) m |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return m === 0;
}

async function pickWaSender(admin: SupabaseClient) {
  const { data: nums } = await admin
    .from("whatsapp_numbers")
    .select("id, wasender_session_api_key, current_user_count, max_user_capacity, status")
    .eq("status", "active");
  if (!nums || nums.length === 0) return null;
  const eligible = nums.filter((n: any) => n.wasender_session_api_key);
  if (eligible.length === 0) return null;
  eligible.sort((a: any, b: any) => {
    const ra = (a.current_user_count ?? 0) / Math.max(1, a.max_user_capacity ?? 1);
    const rb = (b.current_user_count ?? 0) / Math.max(1, b.max_user_capacity ?? 1);
    return ra - rb;
  });
  return eligible[0];
}

export async function issueOtp(opts: {
  admin: SupabaseClient;
  phone: string; // raw, will be normalized
  purpose: OtpPurpose;
  userId?: string | null;
}): Promise<{ expiresInSeconds: number }> {
  const phone = normalizePhone(opts.phone);
  const now = Date.now();

  // Lockout check
  const { data: lockRows } = await opts.admin
    .from("whatsapp_otps")
    .select("locked_until")
    .eq("phone_number", phone)
    .gt("locked_until", new Date(now).toISOString())
    .limit(1);
  if (lockRows && lockRows.length > 0) {
    const until = new Date(lockRows[0].locked_until as string).getTime();
    throw new OtpError("LOCKED_OUT", "Too many attempts. Try again later.", {
      retryAfterSeconds: Math.max(1, Math.ceil((until - now) / 1000)),
    });
  }

  // Rate limit: count issues in last window
  const since = new Date(now - ISSUE_WINDOW_MS).toISOString();
  const { count } = await opts.admin
    .from("whatsapp_otps")
    .select("id", { count: "exact", head: true })
    .eq("phone_number", phone)
    .eq("purpose", opts.purpose)
    .gte("created_at", since);
  if ((count ?? 0) >= MAX_ISSUE_PER_WINDOW) {
    throw new OtpError("RATE_LIMITED", "Too many code requests. Please wait 10 minutes.", {
      retryAfterSeconds: 600,
    });
  }

  // Invalidate prior unconsumed OTPs for this phone+purpose
  await opts.admin
    .from("whatsapp_otps")
    .update({ consumed: true })
    .eq("phone_number", phone)
    .eq("purpose", opts.purpose)
    .eq("consumed", false);

  const code = generateOtp();
  const codeHash = await hashOtp(code, phone);
  const expiresAt = new Date(now + OTP_TTL_MS).toISOString();

  const { data: inserted, error: insertErr } = await opts.admin
    .from("whatsapp_otps")
    .insert({
      phone_number: phone,
      code_hash: codeHash,
      expires_at: expiresAt,
      attempts: 0,
      consumed: false,
      user_id: opts.userId ?? null,
      purpose: opts.purpose,
    })
    .select("id")
    .single();
  if (insertErr || !inserted) {
    console.warn("[otp] insert failed", insertErr);
    throw new OtpError("INTERNAL", "Could not create verification code");
  }
  const otpRowId = inserted.id as string;

  // Pick a WA sender and send
  const sender = await pickWaSender(opts.admin);
  if (!sender) {
    await opts.admin.from("whatsapp_otps").delete().eq("id", otpRowId);
    throw new OtpError("NO_WA_SENDER", "Verification is temporarily unavailable. Try again soon.");
  }

  try {
    await sendText({
      sessionApiKey: sender.wasender_session_api_key as string,
      to: phone,
      text: `Your Memodrop verification code is *${code}*.\n\nIt expires in 10 minutes. Do not share this code with anyone.`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn("[otp] sendText failed", msg);
    // Roll back the OTP row so the user's rate-limit quota isn't consumed
    await opts.admin.from("whatsapp_otps").delete().eq("id", otpRowId);
    // WaSender 422 = "The provided JID does not exist on WhatsApp" → bad number
    if (msg.includes("→ 422") && /JID|WhatsApp/i.test(msg)) {
      throw new OtpError(
        "INVALID_PHONE",
        "This number isn't registered on WhatsApp. Check the number and try again.",
      );
    }
    throw new OtpError("INTERNAL", "Could not send the verification code. Please try again.");
  }

  // Privacy-safe log (never log the code or hash)
  await opts.admin.from("messages_log").insert({
    user_id: opts.userId ?? null,
    direction: "outbound",
    wa_number_id: sender.id,
    recipient_number: phone,
    message_type: "text",
    content_preview: `OTP requested (${opts.purpose})`,
  });

  return { expiresInSeconds: Math.floor(OTP_TTL_MS / 1000) };
}

export async function verifyOtp(opts: {
  admin: SupabaseClient;
  phone: string;
  code: string;
  purpose: OtpPurpose;
  consumeOnSuccess?: boolean;
}): Promise<{ phone: string; user_id: string | null }> {
  const phone = normalizePhone(opts.phone);
  const code = (opts.code ?? "").trim();
  if (!/^\d{6}$/.test(code)) throw new OtpError("INVALID_CODE", "Code must be 6 digits.");

  const { data: rows } = await opts.admin
    .from("whatsapp_otps")
    .select("id, code_hash, expires_at, attempts, locked_until, user_id, consumed")
    .eq("phone_number", phone)
    .eq("purpose", opts.purpose)
    .eq("consumed", false)
    .order("created_at", { ascending: false })
    .limit(1);
  const row = rows?.[0];
  if (!row) throw new OtpError("NO_PENDING_OTP", "No active code. Please request a new one.");

  const now = Date.now();
  if (row.locked_until && new Date(row.locked_until).getTime() > now) {
    const until = new Date(row.locked_until).getTime();
    throw new OtpError("LOCKED_OUT", "Too many attempts. Try again later.", {
      retryAfterSeconds: Math.max(1, Math.ceil((until - now) / 1000)),
    });
  }
  if (new Date(row.expires_at).getTime() < now) {
    await opts.admin.from("whatsapp_otps").update({ consumed: true }).eq("id", row.id);
    throw new OtpError("EXPIRED", "This code has expired. Please request a new one.");
  }

  const candidateHash = await hashOtp(code, phone);
  if (!constantTimeEq(candidateHash, row.code_hash as string)) {
    const newAttempts = (row.attempts ?? 0) + 1;
    if (newAttempts >= MAX_VERIFY_ATTEMPTS) {
      const lockedUntil = new Date(now + LOCKOUT_MS).toISOString();
      await opts.admin
        .from("whatsapp_otps")
        .update({ attempts: newAttempts, locked_until: lockedUntil, consumed: true })
        .eq("id", row.id);
      throw new OtpError("LOCKED_OUT", "Too many wrong codes. Locked for 30 minutes.", {
        retryAfterSeconds: Math.floor(LOCKOUT_MS / 1000),
      });
    }
    await opts.admin.from("whatsapp_otps").update({ attempts: newAttempts }).eq("id", row.id);
    throw new OtpError("INVALID_CODE", "Incorrect code.", {
      attemptsRemaining: MAX_VERIFY_ATTEMPTS - newAttempts,
    });
  }

  await opts.admin
    .from("whatsapp_otps")
    .update({ consumed: opts.consumeOnSuccess ?? true, attempts: (row.attempts ?? 0) + 1 })
    .eq("id", row.id);

  return { phone, user_id: (row.user_id as string | null) ?? null };
}

export async function consumeOtp(opts: {
  admin: SupabaseClient;
  phone: string;
  purpose: OtpPurpose;
}): Promise<void> {
  const phone = normalizePhone(opts.phone);
  await opts.admin
    .from("whatsapp_otps")
    .update({ consumed: true })
    .eq("phone_number", phone)
    .eq("purpose", opts.purpose)
    .eq("consumed", false);
}

/**
 * Resolve which auth.users id should own a verified WhatsApp number.
 * - Case C (currentUserId set): link the number to that user, after uniqueness check.
 * - Case A: a profile already exists with this number → return its id.
 * - Case B: no profile → create an auth user (trigger creates profile + free plan),
 *           then stamp whatsapp_number + verified.
 */
export async function linkOrCreateUserForPhone(opts: {
  admin: SupabaseClient;
  phone: string; // already normalized
  currentUserId?: string | null;
}): Promise<{ user_id: string; email: string }> {
  const { admin, phone, currentUserId } = opts;

  const { data: existingByPhone } = await admin
    .from("profiles")
    .select("id, email, whatsapp_number")
    .eq("whatsapp_number", phone)
    .maybeSingle();

  // Case C — linking to an authenticated user
  if (currentUserId) {
    if (existingByPhone && existingByPhone.id !== currentUserId) {
      throw new OtpError("ALREADY_LINKED", "This WhatsApp number is already linked to another account.");
    }
    const { data: me, error: meErr } = await admin
      .from("profiles")
      .update({ whatsapp_number: phone, whatsapp_verified: true })
      .eq("id", currentUserId)
      .select("id, email")
      .single();
    if (meErr || !me) throw new OtpError("INTERNAL", "Could not link this number.");
    return { user_id: me.id as string, email: (me.email as string) ?? "" };
  }

  // Case A
  if (existingByPhone?.id) {
    if (existingByPhone.whatsapp_number) {
      await admin.from("profiles").update({ whatsapp_verified: true }).eq("id", existingByPhone.id);
    }
    return { user_id: existingByPhone.id as string, email: (existingByPhone.email as string) ?? "" };
  }

  // Case B — provision new auth user
  const digits = phone.replace(/\D/g, "");
  const syntheticEmail = `wa_${digits}@whatsapp.memodrop.local`;
  const password = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const { data: created, error: createErr } = await (admin as any).auth.admin.createUser({
    email: syntheticEmail,
    password,
    email_confirm: true,
    user_metadata: { source: "whatsapp", name: `WhatsApp ${phone}` },
  });
  if (createErr || !created?.user?.id) {
    // Race: another concurrent verify just created the same user
    const { data: again } = await admin
      .from("profiles")
      .select("id, email")
      .eq("whatsapp_number", phone)
      .maybeSingle();
    if (again?.id) return { user_id: again.id as string, email: (again.email as string) ?? "" };
    throw new OtpError("INTERNAL", "Could not create your account.");
  }
  const newId = created.user.id as string;
  await admin
    .from("profiles")
    .update({ whatsapp_number: phone, whatsapp_verified: true })
    .eq("id", newId);
  return { user_id: newId, email: syntheticEmail };
}

/**
 * Mint a Supabase session for the given user via the Admin API.
 * Uses generateLink(magiclink) → verifyOtp(token_hash) to produce
 * standard {access_token, refresh_token} the client will set with setSession().
 */
export async function mintSessionForUser(opts: {
  admin: SupabaseClient;
  email: string;
}): Promise<{ access_token: string; refresh_token: string }> {
  const { data, error } = await (opts.admin as any).auth.admin.generateLink({
    type: "magiclink",
    email: opts.email,
  });
  if (error || !data?.properties?.hashed_token) {
    throw new OtpError("INTERNAL", "Could not create a session.");
  }
  const hashed = data.properties.hashed_token as string;
  const { data: verify, error: verErr } = await opts.admin.auth.verifyOtp({
    type: "magiclink",
    token_hash: hashed,
  });
  if (verErr || !verify?.session) {
    throw new OtpError("INTERNAL", "Could not finalize session.");
  }
  return {
    access_token: verify.session.access_token,
    refresh_token: verify.session.refresh_token,
  };
}

export function otpErrorToHttp(err: unknown): { status: number; body: Record<string, unknown>; headers?: Record<string, string> } {
  if (err instanceof OtpError) {
    const base: any = { error: err.code, message: err.message, ...(err.meta ?? {}) };
    switch (err.code) {
      case "INVALID_PHONE":
      case "NO_PENDING_OTP":
      case "EXPIRED":
      case "INVALID_CODE":
        return { status: 400, body: base };
      case "RATE_LIMITED":
        return {
          status: 429,
          body: base,
          headers: { "Retry-After": String((err.meta?.retryAfterSeconds as number) ?? 600) },
        };
      case "LOCKED_OUT":
        return {
          status: 423,
          body: base,
          headers: { "Retry-After": String((err.meta?.retryAfterSeconds as number) ?? 1800) },
        };
      case "ALREADY_LINKED":
        return { status: 409, body: base };
      case "NO_WA_SENDER":
        return { status: 503, body: base };
      default:
        return { status: 500, body: base };
    }
  }
  console.warn("[otp] unexpected error", err);
  return { status: 500, body: { error: "INTERNAL", message: "Something went wrong." } };
}
