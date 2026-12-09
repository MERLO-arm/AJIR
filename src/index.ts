/**
 * Cloudflare Worker entrypoint for AJIR Cameroun 2027:
 * - Global HTTP security headers (CSP on HTML, HSTS in production HTTPS)
 * - Global session attachment & double-submit CSRF protection
 * - Route mounting (public, ticketing, payments, backoffice, checkin)
 * - Trailing-slash normalization in fetch + 404/500 AJIR shell fallbacks
 * - Scheduled 5-minute Cron cleanup (expired orders, sessions, rate limits, kv_cache)
 */
import { Hono } from "hono";
import { attachSession, csrfProtect } from "./lib/auth";
import { lucideIcon } from "./lib/brand";
import { AppError, expireStaleOrders } from "./lib/db";
import { escapeHtml } from "./lib/format";
import { backofficeRoutes } from "./routes/backoffice";
import { checkinRoutes } from "./routes/checkin";
import { paymentsRoutes } from "./routes/payments";
import { publicRoutes } from "./routes/public";
import { ticketingRoutes } from "./routes/ticketing";
import { renderPublicLayout } from "./views/layout";
import type { AppContext, AppEnv, AppVariables, FlashMessage, SiteConfigRecord } from "./types";

function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function buildHtmlCsp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' https://challenges.cloudflare.com`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "frame-src https://maps.google.com https://www.google.com https://www.youtube.com https://www.youtube-nocookie.com https://challenges.cloudflare.com",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

function isHttpsRequest(c: AppContext): boolean {
  try {
    if (new URL(c.req.url).protocol === "https:") return true;
  } catch {
    // ignore malformed URL
  }
  return (c.req.header("x-forwarded-proto") || "").toLowerCase() === "https";
}

function applySecurityHeaders(c: AppContext, response: Response): Response {
  const isProd = (c.env.ENVIRONMENT || "").trim().toLowerCase() === "production";
  const isHttps = isHttpsRequest(c);
  const contentType = (response.headers.get("Content-Type") || "").toLowerCase();
  const isHtml = contentType.includes("text/html");

  const cspNonce = (c.get("cspNonce") as string | undefined) || generateCspNonce();

  const setAll = (headers: Headers): void => {
    headers.set("X-Frame-Options", "DENY");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
    if (isHtml) {
      headers.set("Content-Security-Policy", buildHtmlCsp(cspNonce));
    }
    if (isProd && isHttps) {
      headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
  };

  try {
    setAll(response.headers);
    return response;
  } catch {
    const clonedHeaders = new Headers(response.headers);
    setAll(clonedHeaders);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: clonedHeaders,
    });
  }
}

function prefersJson(c: AppContext): boolean {
  const accept = (c.req.header("Accept") || "").toLowerCase();
  const ct = (c.req.header("Content-Type") || "").toLowerCase();
  return accept.includes("application/json") || ct.includes("application/json");
}

function renderStatusCardHtml(opts: {
  kicker: string;
  heading: string;
  message: string;
  icon: "alert-triangle" | "x-circle";
}): string {
  return `<section class="py-16 bg-[#F6F1E7] flex-1">
  <div class="max-w-lg mx-auto px-4 sm:px-6">
    <div class="rounded-2xl bg-white border border-[#E2DACB] p-8 text-center shadow-sm space-y-6">
      <div class="flex justify-center text-[#85601A]">
        ${lucideIcon(opts.icon, 36)}
      </div>
      <div class="space-y-2">
        <div class="text-xs font-bold uppercase tracking-widest text-[#85601A]">${escapeHtml(opts.kicker)}</div>
        <h1 class="font-raleway text-2xl sm:text-3xl font-bold text-[#14324A]">${escapeHtml(opts.heading)}</h1>
        <p class="text-sm sm:text-base text-[#56626E] leading-relaxed">${escapeHtml(opts.message)}</p>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-3">
        <a href="/" class="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-sm font-raleway font-bold transition shadow-xs">
          ${lucideIcon("arrow-right", 16)}
          <span>Retour à l'accueil</span>
        </a>
        <a href="/billets/acheter/" class="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#F6F1E7] hover:bg-[#EDE7DA] border border-[#E2DACB] text-[#14324A] text-sm font-raleway font-semibold transition">
          ${lucideIcon("ticket", 16)}
          <span>Prendre un billet</span>
        </a>
      </div>
    </div>
  </div>
</section>`;
}

const app = new Hono<{ Bindings: AppEnv; Variables: AppVariables }>({ strict: false });

app.use("*", async (c, next) => {
  c.set("cspNonce", generateCspNonce());
  await next();
  if (c.res) {
    c.res = applySecurityHeaders(c, c.res);
  }
});

app.use("*", attachSession);
app.use("*", csrfProtect);

app.route("/", publicRoutes);
app.route("/", ticketingRoutes);
app.route("/", paymentsRoutes);
app.route("/", backofficeRoutes);
app.route("/", checkinRoutes);

app.notFound((c) => {
  if (prefersJson(c)) {
    return applySecurityHeaders(
      c,
      c.json({ ok: false, error: "Ressource introuvable." }, 404)
    );
  }

  const siteConfig = c.get("siteConfig") as SiteConfigRecord | undefined;
  const csrfToken = (c.get("csrfToken") as string | undefined) ?? "";
  const flash = (c.get("flash") as FlashMessage | null | undefined) ?? null;

  const html = renderPublicLayout({
    title: "Page introuvable (404) — AJIR Cameroun 2027",
    description: "La page demandée n'existe pas ou a été déplacée.",
    content: renderStatusCardHtml({
      kicker: "Erreur 404",
      heading: "Ressource introuvable",
      message:
        "La page que vous recherchez n'est pas disponible ou l'adresse saisie est incomplète.",
      icon: "alert-triangle",
    }),
    csrfToken,
    cspNonce: (c.get("cspNonce") as string | undefined) ?? "",
    flash,
    siteConfig,
    showAiAssistant: true,
  });

  return applySecurityHeaders(c, c.html(html, 404));
});

app.onError((err, c) => {
  const isProd = (c.env.ENVIRONMENT || "").trim().toLowerCase() === "production";
  const requestId = (c.get("requestId") as string | undefined) ?? "n/a";
  console.error("[AJIR unhandled error]", {
    requestId,
    method: c.req.method,
    path: c.req.path,
    message: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });

  const statusCode =
    err instanceof AppError && err.statusCode >= 400 && err.statusCode < 600
      ? (err.statusCode as 400 | 403 | 404 | 409 | 500)
      : 500;

  const publicMessage =
    err instanceof AppError
      ? err.message
      : isProd
        ? "Une erreur technique est survenue. Veuillez réessayer dans un instant."
        : "Une erreur interne est survenue lors du traitement de votre requête.";

  if (prefersJson(c)) {
    return applySecurityHeaders(
      c,
      c.json({ ok: false, error: publicMessage }, statusCode)
    );
  }

  const siteConfig = c.get("siteConfig") as SiteConfigRecord | undefined;
  const csrfToken = (c.get("csrfToken") as string | undefined) ?? "";
  const flash = (c.get("flash") as FlashMessage | null | undefined) ?? null;

  try {
    const html = renderPublicLayout({
      title: "Incident technique — AJIR Cameroun 2027",
      description: "Une erreur technique est survenue sur la plateforme AJIR Cameroun 2027.",
      content: renderStatusCardHtml({
        kicker: `Erreur ${statusCode}`,
        heading: "Incident temporaire",
        message: publicMessage,
        icon: "x-circle",
      }),
      csrfToken,
      cspNonce: (c.get("cspNonce") as string | undefined) ?? "",
      flash,
      siteConfig,
      showAiAssistant: false,
    });
    return applySecurityHeaders(c, c.html(html, statusCode));
  } catch {
    return applySecurityHeaders(
      c,
      new Response(
        `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Erreur 500 — AJIR Cameroun</title></head><body><h1>Incident temporaire</h1><p>${escapeHtml(
          publicMessage
        )}</p><p><a href="/">Retour à l'accueil</a></p></body></html>`,
        {
          status: statusCode,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }
      )
    );
  }
});

export { app };

export default {
  async fetch(request: Request, env: AppEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
      url.pathname = url.pathname.replace(/\/+$/, "") || "/";
      const normalizedReq = new Request(url.toString(), request);
      return app.fetch(normalizedReq, env, ctx);
    }
    return app.fetch(request, env, ctx);
  },

  async scheduled(
    _controller: ScheduledController,
    env: AppEnv,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(
      (async () => {
        const now = Date.now();
        await expireStaleOrders(env.DB, now);
        await env.DB.batch([
          env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
          env.DB.prepare("DELETE FROM rate_limits WHERE reset_at <= ?").bind(now),
          env.DB
            .prepare("DELETE FROM kv_cache WHERE expires_at IS NOT NULL AND expires_at <= ?")
            .bind(now),
        ]);
      })()
    );
  },
} satisfies ExportedHandler<AppEnv>;
