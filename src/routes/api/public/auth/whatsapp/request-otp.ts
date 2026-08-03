import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { issueOtp, normalizePhone, OtpError, otpErrorToHttp } from "@/lib/auth/whatsapp-otp.server";
import { classifyOtherAccount } from "@/lib/auth/identity-linking.server";

const Body = z.object({
  phone: z.string().min(6).max(20),
  purpose: z.enum(["login", "link"]).default("login"),
});

export const Route = createFileRoute("/api/public/auth/whatsapp/request-otp")({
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

        let userId: string | null = null;
        if (parsed.purpose === "link") {
          const auth = request.headers.get("authorization") ?? "";
          const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "";
          if (!token) {
            return Response.json({ error: "UNAUTHORIZED", message: "Sign in required to link a number." }, { status: 401 });
          }
          const { data: u, error: uErr } = await supabaseAdmin.auth.getUser(token);
          if (uErr || !u?.user) {
            return Response.json({ error: "UNAUTHORIZED", message: "Your session has expired." }, { status: 401 });
          }
          userId = u.user.id;

          // Pre-check uniqueness so the user gets immediate feedback before SMS is sent.
          try {
            const phone = normalizePhone(parsed.phone);
            const { data: other } = await supabaseAdmin
              .from("profiles")
              .select("id")
              .eq("whatsapp_number", phone)
              .maybeSingle();
            if (other && other.id !== userId) {
              const klass = await classifyOtherAccount(supabaseAdmin, other.id as string);
              if (klass.kind !== "synthetic-wa") {
                return Response.json(
                  {
                    error: "ALREADY_LINKED",
                    message: `This WhatsApp number is already linked to another account (${klass.masked_email}).`,
                    masked_email: klass.masked_email,
                  },
                  { status: 409 },
                );
              }
              // synthetic-WA: allow OTP; verify-otp will merge into current user.
            }
          } catch (err) {
            const mapped = otpErrorToHttp(err);
            return Response.json(mapped.body, { status: mapped.status, headers: mapped.headers });
          }
        }

        // Login flow: existing numbers are allowed — they log in to the linked
        // account on successful verification (spec 5.1). New numbers create a
        // fresh account during verify-otp.

        try {
          const res = await issueOtp({
            admin: supabaseAdmin,
            phone: parsed.phone,
            purpose: parsed.purpose,
            userId,
          });
          return Response.json({ ok: true, expiresInSeconds: res.expiresInSeconds });
        } catch (err) {
          const mapped = otpErrorToHttp(err);
          return Response.json(mapped.body, { status: mapped.status, headers: mapped.headers });
        }
      },
    },
  },
});
