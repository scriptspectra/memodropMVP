import { describe, it, expect } from "vitest";
import { evaluatePremiumAccess, GRACE_PERIOD_MS } from "./access";

const NOW = new Date("2026-06-15T12:00:00Z");

describe("evaluatePremiumAccess (48h grace)", () => {
  it("denies when there is no subscription", () => {
    expect(evaluatePremiumAccess(null, NOW)).toEqual({
      allowed: false,
      reason: "no_subscription",
    });
  });

  it("allows when billing_status is active", () => {
    const r = evaluatePremiumAccess(
      { billing_status: "active", payment_failed_at: null },
      NOW,
    );
    expect(r.allowed).toBe(true);
    expect(r.reason).toBe("active");
  });

  it("allows past_due inside the 48h window", () => {
    const failed = new Date(NOW.getTime() - (GRACE_PERIOD_MS - 60_000)).toISOString();
    const r = evaluatePremiumAccess(
      { billing_status: "past_due", payment_failed_at: failed },
      NOW,
    );
    expect(r.allowed).toBe(true);
    expect(r.reason).toBe("past_due_grace");
  });

  it("allows past_due exactly at the 48h boundary", () => {
    const failed = new Date(NOW.getTime() - GRACE_PERIOD_MS).toISOString();
    const r = evaluatePremiumAccess(
      { billing_status: "past_due", payment_failed_at: failed },
      NOW,
    );
    expect(r.allowed).toBe(true);
  });

  it("denies past_due after the 48h window", () => {
    const failed = new Date(NOW.getTime() - GRACE_PERIOD_MS - 60_000).toISOString();
    const r = evaluatePremiumAccess(
      { billing_status: "past_due", payment_failed_at: failed },
      NOW,
    );
    expect(r.allowed).toBe(false);
    expect(r.reason).toBe("past_due_grace_expired");
  });

  it("allows past_due with no timestamp (just-failed)", () => {
    const r = evaluatePremiumAccess(
      { billing_status: "past_due", payment_failed_at: null },
      NOW,
    );
    expect(r.allowed).toBe(true);
  });

  it("denies suspended", () => {
    const r = evaluatePremiumAccess(
      { billing_status: "suspended", payment_failed_at: null },
      NOW,
    );
    expect(r.allowed).toBe(false);
    expect(r.reason).toBe("billing_status_suspended");
  });

  it("denies cancelled", () => {
    const r = evaluatePremiumAccess(
      { billing_status: "cancelled", payment_failed_at: null },
      NOW,
    );
    expect(r.allowed).toBe(false);
  });
});
