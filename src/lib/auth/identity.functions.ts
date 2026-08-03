// Client-callable server functions for identity / account linking.
// Server-only modules (client.server, identity-linking.server) are loaded
// inside handlers so they never ship to the client bundle.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const getLinkedIdentitiesFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getLinkedIdentities } = await import("@/lib/auth/identity-linking.server");
    return getLinkedIdentities(supabaseAdmin, context.userId);
  });

export const reconcileIdentitiesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { reconcileIdentities } = await import("@/lib/auth/identity-linking.server");
    try {
      return await reconcileIdentities(supabaseAdmin, context.userId);
    } catch (e) {
      console.warn("[reconcile] failed", e instanceof Error ? e.message : e);
      return { google_filled: false };
    }
  });

const PwBody = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

export const linkPasswordFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PwBody.parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { linkPasswordToUser, linkErrorToHttp, LinkError } = await import(
      "@/lib/auth/identity-linking.server"
    );
    try {
      const res = await linkPasswordToUser(supabaseAdmin, context.userId, data.email, data.password);
      return { ok: true as const, user_id: res.user_id };
    } catch (e) {
      const mapped = linkErrorToHttp(e);
      void LinkError;
      return { ok: false as const, ...mapped.body };
    }
  });
