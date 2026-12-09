/**
 * Confirmation email dispatch via Resend, Brevo, or console fallback,
 * with signed PDF/QR links, optional PDF attachment (<= 3 tickets), and audit logging.
 */
import { EVENT_META } from "../data/event";
import { renderConfirmationEmailHtml } from "../views/email-template";
import { buildSignedDownloadUrl, getDownloadSecret } from "./auth";
import { logAudit, SUBTYPE_LABELS } from "./db";
import { formatFcfa } from "./format";
import { buildTicketsPdf } from "./pdf-badge";
import type {
  AppEnv,
  OrderRecord,
  OrderWithDetails,
  SiteConfigRecord,
  TicketWithCategory,
} from "../types";

const EMAIL_HTTP_TIMEOUT_MS = 12_000;

function uint8ToBase64(bytes: Uint8Array): string {
  const chunk = 0x4000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    const end = Math.min(i + chunk, bytes.length);
    let part = "";
    for (let j = i; j < end; j++) {
      part += String.fromCharCode(bytes[j]);
    }
    binary += part;
  }
  return btoa(binary);
}

function maskEmail(email: string): string {
  const cleaned = (email || "").trim().toLowerCase();
  const at = cleaned.indexOf("@");
  if (at <= 0) return "***";
  const local = cleaned.slice(0, at);
  const domain = cleaned.slice(at + 1);
  return `${local[0]}***@${domain}`;
}

export async function sendTicketsEmail(
  env: AppEnv,
  params: {
    recipientEmail: string;
    recipientName: string;
    tickets: TicketWithCategory[];
    order: OrderWithDetails | OrderRecord | null;
    config: SiteConfigRecord;
    assets?: Fetcher;
    lang?: "fr" | "en";
  }
): Promise<{ ok: boolean; provider: string; error?: string }> {
  const recipientEmail = (params.recipientEmail || "").trim();
  if (!recipientEmail || !params.tickets || params.tickets.length === 0) {
    return { ok: false, provider: "none", error: "Missing recipient or tickets" };
  }

  const lang: "fr" | "en" = params.lang === "en" ? "en" : "fr";
  const firstTicket = params.tickets[0];
  const cleanBase = (env.SITE_BASE_URL || "").trim().replace(/\/+$/, "");
  const downloadSecret = getDownloadSecret(env);

  const downloadUrl = params.order
    ? await buildSignedDownloadUrl(
        cleanBase,
        `/billets/commande/${params.order.reference}/pdf`,
        params.order.reference,
        downloadSecret
      )
    : await buildSignedDownloadUrl(
        cleanBase,
        `/billets/billet/${firstTicket.ticket_code}/pdf`,
        firstTicket.ticket_code,
        downloadSecret
      );

  const qrUrl = `${cleanBase}/billets/pass/${firstTicket.ticket_code}/?sig=${firstTicket.qr_signature}`;
  const orderRef = params.order?.reference || firstTicket.order_reference || firstTicket.ticket_code;

  const categoryName =
    params.order && "category_name" in params.order && params.order.category_name
      ? params.order.category_name
      : firstTicket.sub_type !== "STANDARD"
        ? SUBTYPE_LABELS[firstTicket.sub_type]
        : firstTicket.category_name;

  let totalAmountFormatted: string;
  if (params.order) {
    totalAmountFormatted = formatFcfa(params.order.total_amount_xaf);
  } else if (firstTicket.package_amount_xaf > 0) {
    totalAmountFormatted = formatFcfa(firstTicket.package_amount_xaf);
  } else if (firstTicket.order_total_amount_xaf !== null) {
    totalAmountFormatted = formatFcfa(firstTicket.order_total_amount_xaf);
  } else {
    totalAmountFormatted =
      firstTicket.category_code === "NON_PAYANT"
        ? lang === "en"
          ? "Complimentary / Protocol"
          : "Invitation protocolaire"
        : formatFcfa(0);
  }

  const supportEmail = (
    params.config.support_email ||
    env.SUPPORT_EMAIL ||
    EVENT_META.defaultSupportEmail
  ).trim();
  const supportPhone = (
    params.config.support_phone ||
    env.SUPPORT_PHONE ||
    EVENT_META.defaultSupportPhone
  ).trim();

  const recipientName =
    (params.recipientName || "").trim() ||
    `${firstTicket.holder_first_name} ${firstTicket.holder_last_name}`.trim() ||
    "Participant";

  const html = renderConfirmationEmailHtml({
    lang,
    recipient_name: recipientName,
    order_ref: orderRef,
    category_name: categoryName,
    ticket_code: firstTicket.ticket_code,
    ticket_count: params.tickets.length,
    total_amount_formatted: totalAmountFormatted,
    download_url: downloadUrl,
    qr_url: qrUrl,
    event_title: EVENT_META.title,
    event_date: `${EVENT_META.date} · ${EVENT_META.hours}`,
    event_venue: EVENT_META.venueDetail,
    support_email: supportEmail,
    support_phone: supportPhone,
  });

  let pdfBase64: string | null = null;
  const pdfFilename = `e-billet-${orderRef}.pdf`;
  if (params.tickets.length <= 3) {
    try {
      const pdfBytes = await buildTicketsPdf(
        params.tickets,
        cleanBase,
        { email: supportEmail, phone: supportPhone },
        params.assets
      );
      pdfBase64 = uint8ToBase64(pdfBytes);
    } catch (err) {
      console.warn(
        "[email] PDF attachment skipped:",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  const fromEmail = (env.DEFAULT_FROM_EMAIL || supportEmail || EVENT_META.defaultSupportEmail).trim();
  const fromName = "AJIR Cameroun 2027";
  const subject =
    lang === "en"
      ? `Your AJIR Cameroon 2027 e-ticket (${orderRef})`
      : `Votre e-billet AJIR Cameroun 2027 (${orderRef})`;

  const requestedProvider = (env.EMAIL_PROVIDER || "console").trim().toLowerCase();
  const isProd = (env.ENVIRONMENT || "").trim().toLowerCase() === "production";

  let result: { ok: boolean; provider: string; error?: string };

  if (requestedProvider === "resend") {
    const apiKey = (env.RESEND_API_KEY || "").trim();
    if (!apiKey) {
      if (isProd) {
        result = { ok: false, provider: "resend", error: "Missing RESEND_API_KEY in production" };
      } else {
        console.info("[email:console-fallback]", {
          provider: "console",
          requestedProvider,
          toMasked: maskEmail(recipientEmail),
          orderRef,
          ticketCount: params.tickets.length,
          hasPdf: Boolean(pdfBase64),
        });
        result = { ok: true, provider: "console" };
      }
    } else {
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: `${fromName} <${fromEmail}>`,
            to: [recipientEmail],
            subject,
            html,
            ...(pdfBase64
              ? {
                  attachments: [
                    {
                      filename: pdfFilename,
                      content: pdfBase64,
                    },
                  ],
                }
              : {}),
          }),
          signal: AbortSignal.timeout(EMAIL_HTTP_TIMEOUT_MS),
        });

        if (res.ok) {
          result = { ok: true, provider: "resend" };
        } else {
          const errBody = (await res.json().catch(() => ({}))) as Record<string, unknown>;
          const msg =
            typeof errBody.message === "string" ? errBody.message : `Resend HTTP ${res.status}`;
          result = { ok: false, provider: "resend", error: msg };
        }
      } catch (err) {
        result = {
          ok: false,
          provider: "resend",
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  } else if (requestedProvider === "brevo") {
    const apiKey = (env.BREVO_API_KEY || "").trim();
    if (!apiKey) {
      if (isProd) {
        result = { ok: false, provider: "brevo", error: "Missing BREVO_API_KEY in production" };
      } else {
        console.info("[email:console-fallback]", {
          provider: "console",
          requestedProvider,
          toMasked: maskEmail(recipientEmail),
          orderRef,
          ticketCount: params.tickets.length,
          hasPdf: Boolean(pdfBase64),
        });
        result = { ok: true, provider: "console" };
      }
    } else {
      try {
        const res = await fetch("https://api.brevo.com/v3/smtp/email", {
          method: "POST",
          headers: {
            "api-key": apiKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            sender: { name: fromName, email: fromEmail },
            to: [{ email: recipientEmail, name: recipientName }],
            subject,
            htmlContent: html,
            ...(pdfBase64
              ? {
                  attachment: [
                    {
                      name: pdfFilename,
                      content: pdfBase64,
                    },
                  ],
                }
              : {}),
          }),
          signal: AbortSignal.timeout(EMAIL_HTTP_TIMEOUT_MS),
        });

        if (res.ok) {
          result = { ok: true, provider: "brevo" };
        } else {
          const errBody = (await res.json().catch(() => ({}))) as Record<string, unknown>;
          const msg =
            typeof errBody.message === "string" ? errBody.message : `Brevo HTTP ${res.status}`;
          result = { ok: false, provider: "brevo", error: msg };
        }
      } catch (err) {
        result = {
          ok: false,
          provider: "brevo",
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  } else {
    console.info("[email:console]", {
      provider: "console",
      toMasked: maskEmail(recipientEmail),
      orderRef,
      ticketCount: params.tickets.length,
      hasPdf: Boolean(pdfBase64),
    });
    result = { ok: true, provider: "console" };
  }

  try {
    await logAudit(env.DB, {
      actorId: null,
      action: "CONFIRMATION_EMAIL_SENT",
      targetType: params.order ? "order" : "ticket",
      targetId: params.order ? params.order.reference : firstTicket.ticket_code,
      details: {
        provider: result.provider,
        ok: result.ok,
        ticket_count: params.tickets.length,
        ...(result.error ? { error: result.error } : {}),
      },
    });
  } catch {
    // Audit log failure must never crash the caller.
  }

  return result;
}
