// Shared helpers for WhatsApp number health classification.
// Used by the delivery scheduler (skip unhealthy numbers) and the
// wasender webhook handler (raise admin alerts on restriction events).

export const HEALTHY_STATUSES = new Set([
  "connected",
  "authenticated",
  "online",
  "active",
  "ready",
]);

export const RESTRICTED_STATUSES = new Set([
  "disconnected",
  "logged_out",
  "loggedout",
  "logout",
  "banned",
  "restricted",
  "failed",
  "expired",
  "need_scan",
  "unauthorized",
]);

export function isHealthyConnection(status: string | null | undefined): boolean {
  if (!status) return false;
  return HEALTHY_STATUSES.has(status.toLowerCase());
}

export function isRestrictedConnection(status: string | null | undefined): boolean {
  if (!status) return false;
  return RESTRICTED_STATUSES.has(status.toLowerCase());
}

// Circuit breaker thresholds for the delivery scheduler.
export const CIRCUIT_THRESHOLD = 5;
export const CIRCUIT_COOLDOWN_MS = 15 * 60_000;
