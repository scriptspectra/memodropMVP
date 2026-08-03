import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const submitContactForm = createServerFn({ method: "POST" })
  .inputValidator((data) =>
    z.object({
      name: z.string().min(1, "Name is required").max(100),
      email: z.string().email("Invalid email address").max(255),
      message: z.string().min(1, "Message is required").max(2000),
    }).parse(data)
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("contact_submissions")
      .insert({
        name: data.name,
        email: data.email,
        message: data.message,
      });

    if (error) {
      console.error("[submitContactForm] insert error:", error);
      throw new Error("Failed to send message. Please try again later.");
    }

    return { success: true };
  });
