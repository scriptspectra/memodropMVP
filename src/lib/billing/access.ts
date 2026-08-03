// Pure helpers for the 48-hour past-due grace window. No I/O — kept in a
// separate file so they can be unit-tested without Supabase/Lemon Squeezy mocks.

export const GRACE_PERIOD_MS = 48 * 60 * 60 * 1000;

export type BillingSnapshot = {
  billing_status: string | null;
  payment_failed_at: string | null;
};

/**
 * Decides whether a subscriber currently has premium access.
 *   - billing_status === 'active'   → always allow
 *   - billing_status === 'past_due' → allow only inside the 48h grace window
 *   - anything else (suspended/cancelled/null) → deny
 */
export function evaluatePremiumAccess(
  sub: BillingSnapshot | null,
  now: Date = new Date(),
): { allowed: boolean; reason: string } {
  if (!sub) return { allowed: false, reason: "no_subscription" };
  const status = sub.billing_status;
  if (status === "active") return { allowed: true, reason: "active" };
  if (status === "past_due") {
    if (!sub.payment_failed_at) {
      // past_due with no timestamp — treat as just-failed, allow grace
      return { allowed: true, reason: "past_due_grace_no_timestamp" };
    }
    const elapsed = now.getTime() - new Date(sub.payment_failed_at).getTime();
    if (elapsed <= GRACE_PERIOD_MS) {
      return { allowed: true, reason: "past_due_grace" };
    }
    return { allowed: false, reason: "past_due_grace_expired" };
  }
  return { allowed: false, reason: `billing_status_${status ?? "unknown"}` };
}
