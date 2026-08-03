# Payment & Subscription Audit — 2026-06-19

Auditor: senior backend / QA pass against `main`.
Scope: Lemon Squeezy subscription pipeline (webhook → DB → feature gating).

## Result legend

- ✅ **PASS** — already correct in the codebase, no change needed
- 🔧 **FIXED** — gap found, change shipped in this PR
- ⚠ **MANUAL REVIEW** — works today but deserves a future hardening pass
- ❌ **NOT IMPLEMENTED** — intentionally out of scope this round

---

## Part 1 — Webhook reliability

| # | Scenario | Result | Notes |
|---|----------|--------|-------|
| 1.1 | Duplicate delivery (3×) | ✅ PASS | `webhook_events.unique(provider,event_id)` plus `processed_at` short-circuit. Test: `duplicate delivery only upserts the subscription once`. |
| 1.2 | Out-of-order delivery | 🔧 FIXED | New: out-of-order guard compares `attrs.updated_at` to stored `subscriptions.updated_at`; refusal to revive terminal `expired`/`cancelled` subs from non-explicit events. Test: `out-of-order: older subscription_updated cannot revive an expired sub`. |
| 1.3 | Delayed webhook | ✅ PASS | Access granted only by webhook; redirect page reads from DB. |
| 1.4 | Missing webhook | 🔧 FIXED | New `/admin/billing-ops` page: `resyncSubscription(lsSubscriptionId)` re-pulls from LS and dispatches a synthetic `subscription_updated`. |
| 1.5 | Retry after 5xx | 🔧 FIXED | Events are now marked `processed_at` only after successful dispatch; failures return 5xx + alert; LS retries until success or `attempts > 5` (then we ack + alert to stop the storm). Test: `unknown LS status surfaces 5xx so Lemon Squeezy retries`. |

## Part 2 — Checkout

| # | Scenario | Result |
|---|----------|--------|
| 2.1 | User closes checkout | ✅ PASS — no DB row created until webhook |
| 2.2 | Pays then closes browser | ✅ PASS — same |
| 2.3 | Refreshes checkout | ✅ PASS — LS handles checkout idempotency |
| 2.4 | Spam-clicks subscribe | ⚠ MANUAL REVIEW — `hasCurrentSubscriptionForPlan` blocks dup *after* activation; rapid clicks before that just mint LS checkout URLs (no charge until pay) |
| 2.5 | Multi-tab checkout | ⚠ MANUAL REVIEW — same as 2.4 |

## Part 3 — Payment failure

All payment failures (declined / NSF / expired / 3DS / timeout) reach us as `subscription_payment_failed` → `past_due` + 48h grace. ✅ PASS for every variant.

## Part 4 — State machine

- 🔧 FIXED: `mapLSStatus` no longer falls back to `active` on unknown statuses — it returns `null` and the handler throws (→ 5xx + LS retry + admin alert) instead of silently coercing.
- ⚠ MANUAL REVIEW: We still store the raw LS status string rather than a typed enum. A full FSM enum migration is out of scope for this pass.

## Part 5 — Database consistency

- ⚠ MANUAL REVIEW. Each event still performs multiple sequential updates (subscriptions → profiles → invoices) without a transaction. A partial failure mid-flow leaves split state; the new 5xx + retry pathway means LS retries until consistent, but the proper fix is a transactional RPC `apply_subscription_event(...)`. **Recommended next PR.**

## Part 6 — Server crash

🔧 FIXED via Part 1.5 (`processed_at` only on success; 5xx for partial failure; LS retries until success).

## Part 7 — Plan change

✅ PASS — `changeSubscription` uses LS `updateSubscription` with `invoice_immediately` (upgrades) / `disable_prorations` (downgrades). LS itself rejects overlapping calls until the first settles.

## Part 8 — Feature gating

- ✅ PASS — `evaluatePremiumAccess` honoring 48h grace is the single source of truth; covered by `src/lib/billing/access.test.ts` (8 cases including boundaries).
- ⚠ MANUAL REVIEW: Verify every premium server fn calls `checkPremiumAccess` (not in scope here).

## Part 9 — Security

| # | Scenario | Result | Notes |
|---|----------|--------|-------|
| 9.1 | Invalid signature | ✅ PASS — returns 401, no DB writes. Test: `invalid signature is rejected with 401 and never dispatches` |
| 9.2 | Fake request | ✅ PASS — HMAC required |
| 9.3 | Replay | ✅ PASS — `event_id` uniqueness blocks reuse |
| 9.4 | Modified payload | ✅ PASS — HMAC over raw body fails to verify |

## Part 10 — Concurrency

✅ PASS. The `webhook_events` insert is a serialization point; `ON CONFLICT (lemon_squeezy_subscription_id)` upsert on subscriptions is atomic. Load testing not run (would only validate infra).

## Part 11 — 48h grace period

✅ PASS. `evaluatePremiumAccess` + `suspend-overdue` cron + 8 boundary tests in `access.test.ts`. New observability: `listStuckSubscriptions()` surfaces past-due > 48h rows on the admin page when the sweeper falls behind.

## Part 12 — Admin recovery

🔧 FIXED — New page `/admin/billing-ops` (superadmin only):

- **Stuck subscriptions** — past-due > 48h with "Force suspend" action
- **Recent webhook events** — list with `Replay` and `Mark processed` actions
- **Resync subscription** — input LS sub id → calls LS API → dispatches synthetic event
- **Manual user ops** — find by email → Activate / Suspend / Expire / Resend invoice notice
- **Scenario simulator** — buttons that POST properly-HMAC-signed synthetic webhooks back into the production handler (duplicate, out-of-order, past-due → recovered, invalid signature, modified payload)

## Part 13 — Observability

🔧 FIXED — `admin_alerts` row inserted on webhook failure (`kind='billing_webhook'`, `severity='warning'`) and on retry exhaustion (`severity='error'`). `last_error` and `attempts` now persisted on the event row and visible in the admin UI.

---

## Files changed / added

```
supabase/migrations/<ts>_webhook_processing_semantics.sql            ← processed_at, attempts, last_error
src/routes/api/public/webhooks/lemon-squeezy.ts                      ← rewrite: idempotency, retries, out-of-order guard, strict status, alerts
src/lib/billing/admin-ops.functions.ts                               ← superadmin server fns (list/replay/resync/manual ops/scenarios)
src/routes/_authenticated/_admin/admin.billing-ops.tsx               ← admin recovery + scenario UI
src/components/admin/admin-sidebar.tsx                               ← nav link "Billing ops"
src/lib/billing/__tests__/webhook-simulator.test.ts                  ← in-process simulator suite (5 tests, all passing)
docs/payment-audit-2026-06.md                                        ← this report
```

## Test results

```
src/lib/billing/__tests__/webhook-simulator.test.ts  ✓ 5/5 passed
src/lib/billing/access.test.ts                       ✓ 8/8 passed (pre-existing)
```

Run them with:

```bash
bunx vitest run src/lib/billing
```

## Known limitations (won't fix this PR)

- **Cross-table transactionality** (Part 5): the per-event flow still writes to subscriptions / profiles / invoices in sequence. Mitigated for the common case by the new 5xx-retry pathway, but a proper fix is `apply_subscription_event` RPC inside a single transaction.
- **Spam-click checkout dedup** (Part 2.4/2.5): we don't rate-limit checkout creation. Low risk because no charge happens until pay.
- **Subscription FSM enum**: still raw LS strings in DB.
- **Load tests** (Part 10).

## Runbook — Admin scenario simulator

1. Sign in as a superadmin and open **Admin → Billing ops**.
2. Use **Find** under "Manual user ops" to select a target user (any signed-in test user works).
3. Click any scenario button. The page POSTs an HMAC-signed synthetic webhook to `/api/public/webhooks/lemon-squeezy` and refreshes the event list.
4. Verify behavior in the "Recent webhook events" table — `processed` badges, `attempts`, `last_error`.
5. For destructive scenarios run against a test account, not a real paying user.
