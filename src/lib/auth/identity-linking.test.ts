import { describe, expect, it, vi } from "vitest";
import { LinkError, linkPhoneToUser } from "./identity-linking.server";
import { hashOtp, verifyOtp } from "./whatsapp-otp.server";

function createLinkingAdmin(existingOwner: string, phone: string, ownerEmail: string) {
  const updates: Array<{ table: string; values: Record<string, unknown>; filters: Record<string, unknown> }> = [];
  const rpc = vi.fn(async () => ({ error: null }));

  const admin = {
    auth: {
      admin: {
        getUserById: vi.fn(async () => ({
          data: {
            user: {
              email: ownerEmail,
              identities: [{ provider: "email" }],
            },
          },
        })),
      },
    },
    rpc,
    from(table: string) {
      if (table === "sessions" || table === "invoices") {
        return {
          select: () => ({
            eq: async () => ({ count: 0 }),
          }),
        };
      }

      const filters: Record<string, unknown> = {};
      let updateValues: Record<string, unknown> | null = null;
      const builder = {
        select: () => builder,
        update(values: Record<string, unknown>) {
          updateValues = values;
          return builder;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          if (updateValues) {
            updates.push({ table, values: updateValues, filters: { ...filters } });
            return Promise.resolve({ error: null });
          }
          return builder;
        },
        maybeSingle: async () => {
          if (filters.whatsapp_number === phone) {
            return { data: { id: existingOwner, whatsapp_number: phone } };
          }
          return { data: null };
        },
      };
      return builder;
    },
  };

  return { admin, updates, rpc };
}

describe("WhatsApp identity linking", () => {
  it("merges a WhatsApp-only synthetic account into the signed-in email account", async () => {
    const phone = "+94771234567";
    const sourceUser = "11111111-1111-1111-1111-111111111111";
    const destinationUser = "22222222-2222-2222-2222-222222222222";
    const { admin, updates, rpc } = createLinkingAdmin(
      sourceUser,
      phone,
      "wa_94771234567@whatsapp.memodrop.local",
    );

    const result = await linkPhoneToUser(admin as any, destinationUser, phone);

    expect(result).toEqual({ user_id: destinationUser, merged_from: sourceUser });
    expect(rpc).toHaveBeenCalledWith("merge_user_into", {
      _from: sourceUser,
      _into: destinationUser,
    });
    expect(updates).toContainEqual({
      table: "profiles",
      values: { whatsapp_number: phone, whatsapp_verified: true },
      filters: { id: destinationUser },
    });
  });

  it("does not merge when the WhatsApp number belongs to a real email account", async () => {
    const phone = "+94771234567";
    const sourceUser = "11111111-1111-1111-1111-111111111111";
    const destinationUser = "22222222-2222-2222-2222-222222222222";
    const { admin, rpc } = createLinkingAdmin(sourceUser, phone, "existing@example.com");

    await expect(linkPhoneToUser(admin as any, destinationUser, phone)).rejects.toMatchObject({
      code: "ALREADY_LINKED" satisfies LinkError["code"],
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("WhatsApp OTP verification", () => {
  it("can validate a link code without consuming it before account merge succeeds", async () => {
    const phone = "+94771234567";
    const code = "123456";
    const updates: Array<Record<string, unknown>> = [];
    const row = {
      id: "otp-1",
      code_hash: await hashOtp(code, phone),
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      attempts: 0,
      locked_until: null,
      user_id: "22222222-2222-2222-2222-222222222222",
      consumed: false,
    };

    const admin = {
      from: () => {
        let updateValues: Record<string, unknown> | null = null;
        const builder = {
          select: () => builder,
          eq: () => builder,
          order: () => builder,
          limit: async () => ({ data: [row] }),
          update(values: Record<string, unknown>) {
            updateValues = values;
            return {
              eq: async () => {
                updates.push(updateValues ?? {});
                return { error: null };
              },
            };
          },
        };
        return builder;
      },
    };

    await expect(
      verifyOtp({ admin: admin as any, phone, code, purpose: "link", consumeOnSuccess: false }),
    ).resolves.toEqual({ phone, user_id: row.user_id });
    expect(updates).toContainEqual({ consumed: false, attempts: 1 });
  });
});