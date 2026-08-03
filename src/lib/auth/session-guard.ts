// Global server-function middleware that enforces subscription + account
// status on every authenticated RPC. Runs alongside `requireSupabaseAuth`:
// - server side: if the request carries a Bearer token, look up the caller's
//   profile via `check_session_access` and reject when the account is
//   suspended/disabled/deleted, the subscription is cancelled/suspended, or
//   the past_due grace period has expired.
// - client side: when a server fn rejects with SESSION_REVOKED:<reason>, sign
//   the user out and bounce them to /auth so the cleared state stops any
//   further protected requests.
//
// Public server fns (no Authorization header) pass through untouched.

import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient } from "@supabase/supabase-js";

export const SESSION_REVOKED_PREFIX = "SESSION_REVOKED:";

export const enforceSessionAccess = createMiddleware({ type: "function" })
  .client(async ({ next }) => {
    try {
      return await next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes(SESSION_REVOKED_PREFIX) && typeof window !== "undefined") {
        const reason = msg.split(SESSION_REVOKED_PREFIX)[1]?.split(/[\s"']/)[0] ?? "revoked";
        try {
          const { supabase } = await import("@/integrations/supabase/client");
          await supabase.auth.signOut();
        } catch {
          /* ignore */
        }
        window.location.replace(`/auth?reason=${encodeURIComponent(reason)}`);
      }
      throw err;
    }
  })
  .server(async ({ next }) => {
    const request = getRequest();
    const authHeader = request?.headers?.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return next();
    }
    const token = authHeader.slice("Bearer ".length);
    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !token) {
      return next();
    }

    const sb = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: claims, error: claimsError } = await sb.auth.getClaims(token);
    const uid = claims?.claims?.sub;
    if (claimsError || !uid) {
      // Let requireSupabaseAuth produce the canonical 401 if this fn requires auth.
      return next();
    }

    const { data, error } = await sb.rpc("check_session_access", { _user_id: uid });
    if (error) {
      // Fail-open on infra failure to avoid locking everyone out; the request
      // is still gated by requireSupabaseAuth + RLS.
      console.error("[session-guard] check_session_access failed:", error.message);
      return next();
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (row && row.allowed === false) {
      throw new Error(`${SESSION_REVOKED_PREFIX}${row.reason ?? "session_revoked"}`);
    }
    return next();
  });
