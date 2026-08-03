import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import {
  consumeOtp,
  linkOrCreateUserForPhone,
  mintSessionForUser,
  otpErrorToHttp,
  verifyOtp,
} from "@/lib/auth/whatsapp-otp.server";
import { linkPhoneToUser, linkErrorToHttp } from "@/lib/auth/identity-linking.server";
import { sendWhatsappWelcome } from "@/lib/auth/whatsapp-welcome.server";

const Body = z.object({
  phone: z.string().min(6).max(20),
  code: z.string().regex(/^\d{6}$/),
  purpose: z.enum(["login", "link"]).default("login"),
});

export const Route = createFileRoute("/api/public/auth/whatsapp/verify-otp")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let parsed: z.infer<typeof Body>;
        try {
          parsed = Body.parse(await request.json());
        } catch {
          return Response.json({ error: "INVALID_BODY", message: "Invalid request." }, { status: 400 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        // For link flow, require an authenticated caller
        let currentUserId: string | null = null;
        if (parsed.purpose === "link") {
          const auth = request.headers.get("authorization") ?? "";
          const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "";
          if (!token) {
            return Response.json({ error: "UNAUTHORIZED", message: "Sign in required." }, { status: 401 });
          }
          const { data: u, error: uErr } = await supabaseAdmin.auth.getUser(token);
          if (uErr || !u?.user) {
            return Response.json({ error: "UNAUTHORIZED", message: "Your session has expired." }, { status: 401 });
          }
          currentUserId = u.user.id;
        }

        try {
          const { phone } = await verifyOtp({
            admin: supabaseAdmin,
            phone: parsed.phone,
            code: parsed.code,
            purpose: parsed.purpose,
            consumeOnSuccess: parsed.purpose !== "link",
          });

          if (parsed.purpose === "link" && currentUserId) {
            // Conflict-safe link with auto-merge of synthetic-WA accounts
            try {
              const res = await linkPhoneToUser(supabaseAdmin, currentUserId, phone);
              await consumeOtp({ admin: supabaseAdmin, phone, purpose: "link" });
              if (!res.already_linked) {
                await sendWhatsappWelcome(supabaseAdmin, res.user_id, phone);
              }
              return Response.json({ ok: true, linked: true, ...res });
            } catch (e) {
              const mapped = linkErrorToHttp(e);
              return Response.json(mapped.body, { status: mapped.status });
            }
          }

          // login flow
          const before = await supabaseAdmin
            .from("profiles")
            .select("id")
            .eq("whatsapp_number", phone)
            .maybeSingle();
          const existedBefore = !!before.data?.id;

          const { user_id, email } = await linkOrCreateUserForPhone({
            admin: supabaseAdmin,
            phone,
            currentUserId: null,
          });

          if (!existedBefore) {
            await sendWhatsappWelcome(supabaseAdmin, user_id, phone);
          }

          const session = await mintSessionForUser({ admin: supabaseAdmin, email });
          return Response.json({ ok: true, user_id, session, created: !existedBefore });
        } catch (err) {
          const mapped = otpErrorToHttp(err);
          return Response.json(mapped.body, { status: mapped.status, headers: mapped.headers });
        }
      },
    },
  },
});
