// Lemon Squeezy REST API helpers (server-only).
//
// All callers must pass an explicit `PaymentProviderConfig` resolved via
// `@/lib/payments/provider-config.server`. There are no env reads here — the
// active store is selected at runtime so superadmins can switch stores
// without redeploying.
//
// Docs: https://docs.lemonsqueezy.com/api
import type { PaymentProviderConfig } from "@/lib/payments/provider-config.server";

const LS_BASE = "https://api.lemonsqueezy.com/v1";

async function lsFetch(config: PaymentProviderConfig, path: string, init?: RequestInit): Promise<Response> {
  if (!config.api_key) throw new Error(`Lemon Squeezy API key is not configured for store "${config.label}"`);
  return fetch(`${LS_BASE}${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.api+json",
      "Content-Type": "application/vnd.api+json",
      Authorization: `Bearer ${config.api_key}`,
      ...(init?.headers ?? {}),
    },
  });
}

async function lsJson<T = any>(config: PaymentProviderConfig, path: string, init?: RequestInit): Promise<T> {
  const res = await lsFetch(config, path, init);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = (json as any)?.errors?.[0]?.detail ?? `Lemon Squeezy error ${res.status}`;
    console.error("[lemonsqueezy] api error", { path, status: res.status, body: json, store: config.label });
    throw new Error(detail);
  }
  return json as T;
}

export type CreateCheckoutInput = {
  variantId: string;
  email: string | null;
  redirectUrl: string;
  custom: Record<string, string>;
};

/**
 * Creates a Lemon Squeezy hosted checkout session.
 * Returns the hosted checkout URL the browser should redirect to.
 */
export async function createCheckout(
  config: PaymentProviderConfig,
  input: CreateCheckoutInput,
): Promise<{ url: string; id: string }> {
  if (!config.store_id) throw new Error(`Lemon Squeezy store ID is not configured for "${config.label}"`);
  const body = {
    data: {
      type: "checkouts",
      attributes: {
        checkout_data: {
          email: input.email ?? undefined,
          custom: input.custom,
        },
        product_options: {
          redirect_url: input.redirectUrl,
        },
        checkout_options: {
          embed: false,
        },
        ...(config.test_mode ? { test_mode: true } : {}),
      },
      relationships: {
        store: { data: { type: "stores", id: String(config.store_id) } },
        variant: { data: { type: "variants", id: String(input.variantId) } },
      },
    },
  };
  const json = await lsJson<any>(config, "/checkouts", { method: "POST", body: JSON.stringify(body) });
  return { url: json.data.attributes.url, id: json.data.id };
}

/** Fetch a subscription by ID. */
export async function getSubscription(config: PaymentProviderConfig, id: string): Promise<any> {
  const json = await lsJson<any>(config, `/subscriptions/${id}`);
  return json.data;
}

/** Change a subscription's variant (upgrade/downgrade). */
export async function updateSubscription(
  config: PaymentProviderConfig,
  id: string,
  attrs: { variant_id?: string; invoice_immediately?: boolean; cancelled?: boolean; disable_prorations?: boolean },
): Promise<any> {
  const json = await lsJson<any>(config, `/subscriptions/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ data: { type: "subscriptions", id, attributes: attrs } }),
  });
  return json.data;
}

/** Cancel a subscription at period end. */
export async function cancelSubscriptionLS(config: PaymentProviderConfig, id: string): Promise<any> {
  const res = await lsFetch(config, `/subscriptions/${id}`, { method: "DELETE" });
  if (!res.ok && res.status !== 204) {
    const json = await res.json().catch(() => ({}));
    throw new Error((json as any)?.errors?.[0]?.detail ?? `Lemon Squeezy cancel failed (${res.status})`);
  }
  return null;
}

/** Find a variant ID by Lemon Squeezy variant ID (for resolving from webhooks). */
export async function getVariant(config: PaymentProviderConfig, id: string): Promise<any> {
  const json = await lsJson<any>(config, `/variants/${id}`);
  return json.data;
}

/**
 * Returns a signed, short-lived direct PDF URL for a subscription invoice.
 */
export async function getInvoicePdfUrl(config: PaymentProviderConfig, lsInvoiceId: string): Promise<string> {
  const invoiceParams = new URLSearchParams({
    name: "Memodrop Customer",
    address: "Not provided",
    city: "Colombo",
    zip_code: "00000",
    country: "LK",
  });

  const gen = await lsJson<any>(
    config,
    `/subscription-invoices/${lsInvoiceId}/generate-invoice?${invoiceParams}`,
    { method: "POST" },
  ).catch(() => null);
  const generated =
    gen?.meta?.urls?.download_invoice ??
    gen?.data?.attributes?.urls?.download_invoice ??
    gen?.data?.attributes?.urls?.download ??
    gen?.data?.attributes?.download_url ??
    gen?.data?.attributes?.url ??
    null;
  if (generated) return generated;

  const invoice = await lsJson<any>(config, `/subscription-invoices/${lsInvoiceId}`);
  const attrs = invoice?.data?.attributes ?? {};

  const url =
    attrs?.urls?.invoice_pdf ??
    attrs?.urls?.download_invoice ??
    attrs?.urls?.invoice_url ??
    null;
  if (!url) throw new Error("Invoice PDF URL unavailable");
  return url;
}

async function fetchPdfUrl(url: string): Promise<{ base64: string; contentType: string }> {
  const res = await fetch(url, { headers: { Accept: "application/pdf,*/*" } });
  if (!res.ok) throw new Error(`Invoice URL returned ${res.status}`);
  let contentType = res.headers.get("content-type") ?? "application/pdf";
  const buf = new Uint8Array(await res.arrayBuffer());

  const head = String.fromCharCode(...buf.slice(0, 5));
  if (head !== "%PDF-") throw new Error("Invoice URL did not return a PDF");
  if (!contentType.includes("pdf")) contentType = "application/pdf";

  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.byteLength; i += chunk) {
    bin += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  const base64 = typeof btoa !== "undefined" ? btoa(bin) : Buffer.from(buf).toString("base64");
  return { base64, contentType };
}

/** Fetch the raw bytes of a Lemon Squeezy invoice PDF as a base64 string. */
export async function fetchInvoicePdfBase64(
  config: PaymentProviderConfig,
  lsInvoiceId: string,
  storedInvoiceUrl?: string | null,
): Promise<{ base64: string; contentType: string }> {
  const urls: string[] = [];
  if (storedInvoiceUrl) urls.push(storedInvoiceUrl);

  const generatedUrl = await getInvoicePdfUrl(config, lsInvoiceId).catch((e) => {
    console.warn("[lemonsqueezy] could not resolve invoice PDF URL", {
      invoiceId: lsInvoiceId,
      error: e instanceof Error ? e.message : String(e),
    });
    return null;
  });
  if (generatedUrl) urls.push(generatedUrl);

  let lastError: unknown = null;
  for (const url of [...new Set(urls)]) {
    try {
      return await fetchPdfUrl(url);
    } catch (e) {
      lastError = e;
      console.warn("[lemonsqueezy] invoice PDF fetch failed", {
        invoiceId: lsInvoiceId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  throw new Error(
    lastError instanceof Error && lastError.message.includes("404")
      ? "Invoice PDF is not ready yet. Please try again in a minute."
      : "Could not download the invoice PDF.",
  );
}

async function hmacHex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verify a Lemon Squeezy webhook signature against every configured store
 * secret. Returns the matched config so the handler can stamp it on rows.
 */
export async function verifyWebhook(
  req: Request,
  configs: PaymentProviderConfig[],
): Promise<{ event: any; eventName: string; eventId: string; rawBody: string; matchedConfig: PaymentProviderConfig }> {
  const signature = req.headers.get("x-signature") ?? "";
  const eventName = req.headers.get("x-event-name") ?? "";
  const eventId = req.headers.get("x-webhook-id") ?? "";
  const rawBody = await req.text();

  if (!signature || !rawBody) throw new Error("Missing signature or body");

  const candidates = configs.filter((c) => !!c.webhook_secret);
  if (candidates.length === 0) throw new Error("No webhook secrets configured");

  let matched: PaymentProviderConfig | null = null;
  for (const cfg of candidates) {
    const expected = await hmacHex(cfg.webhook_secret, rawBody);
    if (timingSafeEqualHex(expected, signature)) {
      matched = cfg;
      break;
    }
  }
  if (!matched) throw new Error("Invalid signature");

  const event = JSON.parse(rawBody);
  return { event, eventName, eventId, rawBody, matchedConfig: matched };
}
