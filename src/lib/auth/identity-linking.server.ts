// Server-only identity-linking service.
// Implements the conflict / merge rules from the approved plan.
//
// "Real" account  = has a Google identity OR a password OR a non-synthetic email
// "Synthetic-WA"  = email matches wa_<digits>@whatsapp.memodrop.local AND no Google AND no password
// Only synthetic-WA accounts may be auto-merged into the caller's account.

import type { SupabaseClient } from "@supabase/supabase-js";

export class LinkError extends Error {
  constructor(
    public code:
      | "ALREADY_LINKED"
      | "IDENTITY_CONFLICT"
      | "EMAIL_TAKEN"
      | "INVALID_EMAIL"
      | "WEAK_PASSWORD"
      | "INTERNAL",
    message: string,
    public meta?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const SYNTHETIC_RE = /^wa_\d+@whatsapp\.memodrop\.local$/i;

export function isSyntheticEmail(email: string | null | undefined): boolean {
  return !!email && SYNTHETIC_RE.test(email);
}

export function maskEmail(email: string | null | undefined): string {
  if (!email) return "(hidden)";
  const [user, domain] = email.split("@");
  if (!domain) return "(hidden)";
  const u = user.length <= 2 ? user[0] + "*" : user[0] + "***" + user.slice(-1);
  const [d, ...rest] = domain.split(".");
  const dm = d.length <= 2 ? d[0] + "*" : d[0] + "***";
  return `${u}@${dm}.${rest.join(".") || ""}`.replace(/\.$/, "");
}

export type AccountClassification = {
  kind: "synthetic-wa" | "real";
  masked_email: string;
  has_data: boolean;
  email: string;
};

/** Look at another user and decide whether it's safe to auto-merge into the caller. */
export async function classifyOtherAccount(
  admin: SupabaseClient,
  otherUserId: string,
): Promise<AccountClassification> {
  const { data: u } = await (admin as any).auth.admin.getUserById(otherUserId);
  const user = u?.user;
  const email: string = user?.email ?? "";
  const identities: Array<{ provider: string }> = user?.identities ?? [];
  const hasGoogle = identities.some((i) => i.provider === "google");
  // Supabase marks email/password users with provider 'email' AND a non-synthetic email.
  const hasPassword =
    identities.some((i) => i.provider === "email") && !isSyntheticEmail(email);

  // Heuristic for "has data": any row in the main user-owned tables.
  // Heuristic for "has data": any row in main user-owned tables.
  // flashcards/quizzes are owned transitively via sessions, so checking sessions covers them.
  const checks = await Promise.all([
    admin.from("sessions").select("id", { count: "exact", head: true }).eq("user_id", otherUserId),
    admin.from("invoices").select("id", { count: "exact", head: true }).eq("user_id", otherUserId),
  ]);
  const has_data = checks.some((c) => (c.count ?? 0) > 0);

  const synthetic = isSyntheticEmail(email) && !hasGoogle && !hasPassword;
  return {
    kind: synthetic ? "synthetic-wa" : "real",
    masked_email: maskEmail(email),
    has_data,
    email,
  };
}

async function callMerge(admin: SupabaseClient, from: string, into: string): Promise<void> {
  const { error } = await admin.rpc("merge_user_into", { _from: from, _into: into });
  if (error) throw new LinkError("INTERNAL", "Could not merge accounts.", { db: error.message });
}

/** Link a verified WhatsApp number to the current user, merging a synthetic source if any. */
export async function linkPhoneToUser(
  admin: SupabaseClient,
  currentUserId: string,
  phone: string,
): Promise<{ user_id: string; merged_from?: string; already_linked?: boolean }> {
  const { data: existing } = await admin
    .from("profiles")
    .select("id, whatsapp_number")
    .eq("whatsapp_number", phone)
    .maybeSingle();

  if (existing?.id === currentUserId) {
    await admin
      .from("profiles")
      .update({ whatsapp_verified: true })
      .eq("id", currentUserId);
    return { user_id: currentUserId, already_linked: true };
  }

  if (existing?.id) {
    const other = await classifyOtherAccount(admin, existing.id as string);
    if (other.kind !== "synthetic-wa") {
      throw new LinkError(
        "ALREADY_LINKED",
        `This WhatsApp number is already linked to another account (${other.masked_email}). Sign in to that account or contact support.`,
        { masked_email: other.masked_email },
      );
    }
    // Safe to absorb the synthetic-WA account
    await callMerge(admin, existing.id as string, currentUserId);
    await admin
      .from("profiles")
      .update({ whatsapp_number: phone, whatsapp_verified: true })
      .eq("id", currentUserId);
    return { user_id: currentUserId, merged_from: existing.id as string };
  }

  // Number not owned by anyone — attach directly
  const { error } = await admin
    .from("profiles")
    .update({ whatsapp_number: phone, whatsapp_verified: true })
    .eq("id", currentUserId);
  if (error) throw new LinkError("INTERNAL", "Could not link this number.");
  return { user_id: currentUserId };
}

/** Add an email + password to a synthetic-WA account (or update password for a real one). */
export async function linkPasswordToUser(
  admin: SupabaseClient,
  currentUserId: string,
  newEmail: string,
  newPassword: string,
): Promise<{ user_id: string }> {
  const email = newEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new LinkError("INVALID_EMAIL", "Please enter a valid email address.");
  }
  if ((newPassword ?? "").length < 8) {
    throw new LinkError("WEAK_PASSWORD", "Password must be at least 8 characters.");
  }

  // Email uniqueness: search auth.users via admin.listUsers (filtered)
  const { data: list } = await (admin as any).auth.admin.listUsers({
    page: 1,
    perPage: 1,
  });
  // listUsers does not support email filter in all SDKs; do a profiles lookup as a quick path:
  const { data: byEmail } = await admin
    .from("profiles")
    .select("id, email")
    .ilike("email", email)
    .maybeSingle();
  if (byEmail?.id && byEmail.id !== currentUserId) {
    throw new LinkError("EMAIL_TAKEN", "This email is already in use.");
  }
  void list;

  const { error } = await (admin as any).auth.admin.updateUserById(currentUserId, {
    email,
    password: newPassword,
    email_confirm: true,
  });
  if (error) {
    if (/already.*registered|duplicate/i.test(error.message)) {
      throw new LinkError("EMAIL_TAKEN", "This email is already in use.");
    }
    throw new LinkError("INTERNAL", "Could not update your account.");
  }

  await admin.from("profiles").update({ email }).eq("id", currentUserId);
  return { user_id: currentUserId };
}

/** Reconcile identities on sign-in: backfill google_id, merge orphan synthetic accounts found by phone. */
export async function reconcileIdentities(
  admin: SupabaseClient,
  currentUserId: string,
): Promise<{ google_filled: boolean; merged_from?: string }> {
  let google_filled = false;

  const { data: u } = await (admin as any).auth.admin.getUserById(currentUserId);
  const user = u?.user;
  const identities: Array<{ provider: string; provider_id?: string; id?: string }> =
    user?.identities ?? [];
  const google = identities.find((i) => i.provider === "google");
  const googleProviderId = google?.provider_id ?? google?.id ?? null;

  if (googleProviderId) {
    const { data: prof } = await admin
      .from("profiles")
      .select("google_id")
      .eq("id", currentUserId)
      .maybeSingle();
    if (!prof?.google_id) {
      // Make sure no other profile already owns this google_id
      const { data: clash } = await admin
        .from("profiles")
        .select("id")
        .eq("google_id", googleProviderId)
        .maybeSingle();
      if (!clash) {
        await admin
          .from("profiles")
          .update({ google_id: googleProviderId })
          .eq("id", currentUserId);
        google_filled = true;
      } else if (clash.id !== currentUserId) {
        const other = await classifyOtherAccount(admin, clash.id as string);
        if (other.kind === "synthetic-wa") {
          await callMerge(admin, clash.id as string, currentUserId);
          await admin
            .from("profiles")
            .update({ google_id: googleProviderId })
            .eq("id", currentUserId);
          return { google_filled: true, merged_from: clash.id as string };
        }
      }
    }
  }

  return { google_filled };
}

export type LinkedIdentities = {
  email: string | null;
  email_is_synthetic: boolean;
  whatsapp_number: string | null;
  whatsapp_verified: boolean;
  google_id: string | null;
  google_email: string | null;
  has_password: boolean;
};

export async function getLinkedIdentities(
  admin: SupabaseClient,
  userId: string,
): Promise<LinkedIdentities> {
  const { data: u } = await (admin as any).auth.admin.getUserById(userId);
  const user = u?.user;
  const email: string | null = user?.email ?? null;
  const identities: Array<{ provider: string; identity_data?: { email?: string } }> =
    user?.identities ?? [];
  const google = identities.find((i) => i.provider === "google");
  const password = identities.find((i) => i.provider === "email");

  const { data: prof } = await admin
    .from("profiles")
    .select("whatsapp_number, whatsapp_verified, google_id")
    .eq("id", userId)
    .maybeSingle();

  return {
    email,
    email_is_synthetic: isSyntheticEmail(email),
    whatsapp_number: prof?.whatsapp_number ?? null,
    whatsapp_verified: !!prof?.whatsapp_verified,
    google_id: prof?.google_id ?? null,
    google_email: google?.identity_data?.email ?? null,
    has_password: !!password && !isSyntheticEmail(email),
  };
}

export function linkErrorToHttp(err: unknown): { status: number; body: Record<string, unknown> } {
  if (err instanceof LinkError) {
    const base = { error: err.code, message: err.message, ...(err.meta ?? {}) };
    switch (err.code) {
      case "ALREADY_LINKED":
      case "EMAIL_TAKEN":
      case "IDENTITY_CONFLICT":
        return { status: 409, body: base };
      case "INVALID_EMAIL":
      case "WEAK_PASSWORD":
        return { status: 400, body: base };
      default:
        return { status: 500, body: base };
    }
  }
  console.warn("[link] unexpected", err);
  return { status: 500, body: { error: "INTERNAL", message: "Something went wrong." } };
}
