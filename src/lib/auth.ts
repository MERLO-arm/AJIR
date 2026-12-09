/**
 * Authentication, D1 server-side sessions, signed buyer/flash cookies,
 * double-submit + Origin/Sec-Fetch-Site CSRF protection, rate limiting,
 * role/2FA guards, and signed download URLs.
 */
import type { MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  hmacSha256Hex,
  randomHex,
  sha256Hex,
  signToken,
  timingSafeEqualStrings,
  verifyToken,
} from "./crypto";
import { getSiteConfig, toPublicUser } from "./db";
import type {
  AdminSession,
  AppContext,
  AppEnv,
  AppVariables,
  BuyerSession,
  FlashMessage,
  PublicUser,
  UserRecord,
} from "../types";

export const ADMIN_SESSION_COOKIE = "ajir_admin_sess";
export const BUYER_SESSION_COOKIE = "ajir_buyer_sess";
export const FLASH_COOKIE = "ajir_flash";
export const CSRF_COOKIE = "ajir_csrf";

const ADMIN_SESSION_TTL_SEC = 12 * 3600;
const BUYER_SESSION_TTL_SEC = 7 * 24 * 3600;
const FLASH_TTL_SEC = 300;
const CSRF_TTL_SEC = 24 * 3600;

const MIN_SECRET_LENGTH = 32;
const DISALLOWED_SECRET_FRAGMENTS = ["dev-only-fallback", "change-me"];

function assertStrongSecret(name: string, raw: string | undefined): string {
  const cleaned = (raw || "").trim();
  const lower = cleaned.toLowerCase();
  const hasDisallowed = DISALLOWED_SECRET_FRAGMENTS.some((frag) => lower.includes(frag));
  if (cleaned.length < MIN_SECRET_LENGTH || hasDisallowed) {
    throw new Error(
      `CONFIGURATION_ERROR: Secret ${name} manquant ou trop faible (${MIN_SECRET_LENGTH} caractères minimum requis).`
    );
  }
  return cleaned;
}

export function getSessionSecret(env: AppEnv): string {
  return assertStrongSecret("SESSION_SECRET", env.SESSION_SECRET);
}

export function getQrSecret(env: AppEnv): string {
  return assertStrongSecret("QR_SIGNING_SECRET", env.QR_SIGNING_SECRET);
}

export function getDownloadSecret(env: AppEnv): string {
  return assertStrongSecret("DOWNLOAD_SIGNING_SECRET", env.DOWNLOAD_SIGNING_SECRET);
}

export function assertRuntimeSecrets(env: AppEnv): void {
  const s = getSessionSecret(env);
  const q = getQrSecret(env);
  const d = getDownloadSecret(env);
  if (s === q || s === d || q === d) {
    throw new Error(
      "CONFIGURATION_ERROR: SESSION_SECRET, QR_SIGNING_SECRET et DOWNLOAD_SIGNING_SECRET doivent être strictement distincts."
    );
  }
}

export function isSecureRequest(c: AppContext): boolean {
  try {
    const url = new URL(c.req.url);
    if (url.protocol === "https:") return true;
  } catch {
    // ignore malformed URL
  }
  const xfProto = c.req.header("x-forwarded-proto");
  if (xfProto?.toLowerCase() === "https") return true;
  return (c.env.SITE_BASE_URL || "").startsWith("https://");
}

export function getClientIp(c: AppContext): string {
  const cfIp = c.req.header("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const xff = c.req.header("X-Forwarded-For");
  if (xff) return xff.split(",")[0].trim();
  return "127.0.0.1";
}

export function canAccessBackoffice(user: PublicUser | null | undefined): boolean {
  if (!user || !user.is_active) return false;
  return (
    user.role === "TECH_ADMIN" ||
    user.role === "FINANCE_ADMIN" ||
    user.is_superuser
  );
}

export function canAccessFinance(user: PublicUser | null | undefined): boolean {
  if (!user || !user.is_active) return false;
  return user.role === "FINANCE_ADMIN" || user.is_superuser;
}

export function canAccessCheckin(user: PublicUser | null | undefined): boolean {
  if (!user || !user.is_active) return false;
  return (
    user.role === "TECH_ADMIN" ||
    user.role === "FINANCE_ADMIN" ||
    user.role === "CHECKIN_OPERATOR" ||
    user.is_superuser
  );
}

export function is2faRequiredForUser(
  env: AppEnv,
  user: {
    role: PublicUser["role"];
    is_superuser: number | boolean;
    is_2fa_enabled: number | boolean;
  }
): boolean {
  return (
    Boolean(user.is_2fa_enabled) ||
    (env.REQUIRE_ADMIN_2FA === "true" &&
      (user.role === "TECH_ADMIN" ||
        user.role === "FINANCE_ADMIN" ||
        Boolean(user.is_superuser)))
  );
}

function emptyBuyerSession(nowMs = Date.now()): BuyerSession {
  return {
    authorized_orders: [],
    authorized_tickets: [],
    exp: nowMs + BUYER_SESSION_TTL_SEC * 1000,
  };
}

/**
 * Global middleware populating siteConfig, adminSession, buyerSession, flash, and csrfToken.
 */
export const attachSession: MiddlewareHandler<{
  Bindings: AppEnv;
  Variables: AppVariables;
}> = async (c, next) => {
  assertRuntimeSecrets(c.env);
  const nowMs = Date.now();
  const secret = getSessionSecret(c.env);
  const secure = isSecureRequest(c);

  c.set("requestId", randomHex(8));

  const siteConfig = await getSiteConfig(c.env.DB);
  c.set("siteConfig", siteConfig);

  // 1. D1 Admin / Operator Session
  let adminSession: AdminSession | null = null;
  const rawAdminToken = getCookie(c, ADMIN_SESSION_COOKIE);
  if (rawAdminToken) {
    const sessionId = await sha256Hex(rawAdminToken);
    const row = await c.env.DB.prepare(
      `SELECT
        s.id AS sid, s.otp_verified AS s_otp_verified, s.expires_at AS s_expires_at,
        u.*
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.expires_at > ? AND u.is_active = 1`
    )
      .bind(sessionId, nowMs)
      .first<
        UserRecord & {
          sid: string;
          s_otp_verified: number;
          s_expires_at: number;
        }
      >();

    if (row) {
      adminSession = {
        session_id: row.sid,
        user: toPublicUser(row),
        otp_verified: Boolean(row.s_otp_verified),
        expires_at: row.s_expires_at,
      };
    }
  }
  c.set("adminSession", adminSession);

  // 2. Signed Buyer Session Cookie
  let buyerSession = emptyBuyerSession(nowMs);
  const rawBuyerCookie = getCookie(c, BUYER_SESSION_COOKIE);
  if (rawBuyerCookie) {
    const verified = await verifyToken<BuyerSession>(rawBuyerCookie, secret);
    if (
      verified &&
      Array.isArray(verified.authorized_orders) &&
      Array.isArray(verified.authorized_tickets)
    ) {
      buyerSession = {
        authorized_orders: verified.authorized_orders.filter(
          (v): v is string => typeof v === "string"
        ),
        authorized_tickets: verified.authorized_tickets.filter(
          (v): v is string => typeof v === "string"
        ),
        exp: typeof verified.exp === "number" ? verified.exp : nowMs + BUYER_SESSION_TTL_SEC * 1000,
      };
    }
  }
  c.set("buyerSession", buyerSession);

  // 3. One-time Signed Flash Cookie
  let flash: FlashMessage | null = null;
  const rawFlashCookie = getCookie(c, FLASH_COOKIE);
  if (rawFlashCookie) {
    const parsedFlash = await verifyToken<FlashMessage & { exp?: number }>(
      rawFlashCookie,
      secret
    );
    if (parsedFlash && typeof parsedFlash.text === "string") {
      flash = {
        kind: parsedFlash.kind,
        text: parsedFlash.text,
      };
    }
    deleteCookie(c, FLASH_COOKIE, { path: "/" });
  }
  c.set("flash", flash);

  // 4. Double-submit CSRF Cookie
  let csrfToken = getCookie(c, CSRF_COOKIE);
  if (!csrfToken || !/^[0-9a-f]{32}$/i.test(csrfToken)) {
    csrfToken = randomHex(16);
    setCookie(c, CSRF_COOKIE, csrfToken, {
      httpOnly: true,
      path: "/",
      sameSite: "Lax",
      secure,
      maxAge: CSRF_TTL_SEC,
    });
  }
  c.set("csrfToken", csrfToken);

  await next();
};

export async function setFlash(
  c: AppContext,
  kind: FlashMessage["kind"],
  text: string
): Promise<void> {
  const token = await signToken({ kind, text }, getSessionSecret(c.env), FLASH_TTL_SEC);
  setCookie(c, FLASH_COOKIE, token, {
    httpOnly: true,
    path: "/",
    sameSite: "Lax",
    secure: isSecureRequest(c),
    maxAge: FLASH_TTL_SEC,
  });
}

export async function setAdminSessionCookie(
  c: AppContext,
  userId: number,
  otpVerified: boolean
): Promise<string> {
  const nowMs = Date.now();
  const expiresAt = nowMs + ADMIN_SESSION_TTL_SEC * 1000;
  const rawToken = randomHex(32);
  const sessionId = await sha256Hex(rawToken);
  const ipAddress = getClientIp(c);
  const userAgent = (c.req.header("User-Agent") || "").slice(0, 255);

  await c.env.DB.prepare(
    `INSERT INTO sessions (id, user_id, otp_verified, ip_address, user_agent, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(sessionId, userId, otpVerified ? 1 : 0, ipAddress, userAgent, expiresAt, nowMs, nowMs)
    .run();

  setCookie(c, ADMIN_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    path: "/",
    sameSite: "Lax",
    secure: isSecureRequest(c),
    maxAge: ADMIN_SESSION_TTL_SEC,
  });

  return sessionId;
}

export async function markAdminSessionOtpVerified(c: AppContext): Promise<void> {
  const sess = c.get("adminSession");
  if (!sess) return;
  await c.env.DB.prepare("UPDATE sessions SET otp_verified = 1, updated_at = ? WHERE id = ?")
    .bind(Date.now(), sess.session_id)
    .run();
  sess.otp_verified = true;
}

export async function clearAdminSessionCookie(c: AppContext): Promise<void> {
  const sess = c.get("adminSession");
  if (sess?.session_id) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sess.session_id).run();
  } else {
    const rawToken = getCookie(c, ADMIN_SESSION_COOKIE);
    if (rawToken) {
      const sid = await sha256Hex(rawToken);
      await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sid).run();
    }
  }
  deleteCookie(c, ADMIN_SESSION_COOKIE, { path: "/" });
  c.set("adminSession", null);
}

export async function setBuyerSessionCookie(
  c: AppContext,
  updater:
    | BuyerSession
    | { addOrderRef?: string; addTicketCode?: string }
): Promise<BuyerSession> {
  const current = c.get("buyerSession") ?? emptyBuyerSession();
  let nextSession: BuyerSession;

  if ("authorized_orders" in updater) {
    nextSession = updater;
  } else {
    const orders = [...current.authorized_orders];
    const tickets = [...current.authorized_tickets];
    if (updater.addOrderRef) {
      const ref = updater.addOrderRef.trim().toUpperCase();
      if (ref && !orders.includes(ref)) orders.push(ref);
    }
    if (updater.addTicketCode) {
      const code = updater.addTicketCode.trim().toUpperCase();
      if (code && !tickets.includes(code)) tickets.push(code);
    }
    nextSession = {
      authorized_orders: orders.slice(-25),
      authorized_tickets: tickets.slice(-25),
      exp: Date.now() + BUYER_SESSION_TTL_SEC * 1000,
    };
  }

  const signed = await signToken(
    {
      authorized_orders: nextSession.authorized_orders,
      authorized_tickets: nextSession.authorized_tickets,
      exp: nextSession.exp,
    },
    getSessionSecret(c.env),
    BUYER_SESSION_TTL_SEC
  );

  setCookie(c, BUYER_SESSION_COOKIE, signed, {
    httpOnly: true,
    path: "/",
    sameSite: "Lax",
    secure: isSecureRequest(c),
    maxAge: BUYER_SESSION_TTL_SEC,
  });
  c.set("buyerSession", nextSession);
  return nextSession;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

async function extractSubmittedCsrfToken(c: AppContext): Promise<string> {
  const headerToken = c.req.header("X-CSRF-Token") || c.req.header("x-csrf-token");
  if (headerToken) return headerToken.trim();

  const contentType = (c.req.header("Content-Type") || "").toLowerCase();
  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  ) {
    try {
      const formData = await c.req.raw.clone().formData();
      const val = formData.get("_csrf");
      if (typeof val === "string") return val.trim();
    } catch {
      return "";
    }
  } else if (contentType.includes("application/json")) {
    try {
      const body = (await c.req.raw.clone().json()) as Record<string, unknown> | null;
      if (body && typeof body._csrf === "string") return body._csrf.trim();
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * CSRF protection via double-submit cookie (ajir_csrf) + Origin / Sec-Fetch-Site verification.
 * Exempts ONLY the server-to-server CinetPay webhook endpoint (/payments/webhook/cinetpay).
 */
export const csrfProtect: MiddlewareHandler<{
  Bindings: AppEnv;
  Variables: AppVariables;
}> = async (c, next) => {
  if (!MUTATING_METHODS.has(c.req.method.toUpperCase())) {
    await next();
    return;
  }

  const pathname = new URL(c.req.url).pathname.replace(/\/+$/, "") || "/";
  if (pathname === "/payments/webhook/cinetpay") {
    await next();
    return;
  }

  const reqOrigin = new URL(c.req.url).origin;
  const siteOrigin = (() => {
    try {
      return new URL(c.env.SITE_BASE_URL || reqOrigin).origin;
    } catch {
      return reqOrigin;
    }
  })();

  const originHeader = c.req.header("Origin");
  if (originHeader && originHeader !== reqOrigin && originHeader !== siteOrigin) {
    return rejectCsrf(c, "Origine de requête non autorisée.");
  }

  const secFetchSite = (c.req.header("Sec-Fetch-Site") || "").toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return rejectCsrf(c, "Requête cross-site bloquée.");
  }

  const cookieToken = getCookie(c, CSRF_COOKIE) || "";
  const submittedToken = await extractSubmittedCsrfToken(c);

  if (!cookieToken || !submittedToken) {
    return rejectCsrf(c, "Jeton de sécurité CSRF manquant. Veuillez recharger la page.");
  }
  const matches = await timingSafeEqualStrings(cookieToken, submittedToken);
  if (!matches) {
    return rejectCsrf(c, "Jeton de sécurité CSRF invalide. Veuillez recharger la page.");
  }

  await next();
};

function rejectCsrf(c: AppContext, message: string): Response {
  const accept = (c.req.header("Accept") || "").toLowerCase();
  const ct = (c.req.header("Content-Type") || "").toLowerCase();
  if (accept.includes("application/json") || ct.includes("application/json")) {
    return c.json({ ok: false, error: message }, 403);
  }
  return c.text(message, 403);
}

/**
 * Fixed-window D1 rate limiter keyed by an explicit arbitrary key.
 */
export async function rateLimitByKey(
  db: D1Database,
  fullKey: string,
  maxReq: number,
  windowSec: number
): Promise<{ allowed: boolean; remaining: number; resetAt: number }> {
  const nowMs = Date.now();
  const windowMs = Math.max(1, Math.round(windowSec)) * 1000;
  const nextReset = nowMs + windowMs;

  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, reset_at)
       VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= ? THEN ? ELSE rate_limits.reset_at END
       RETURNING count, reset_at`
    )
    .bind(fullKey, nextReset, nowMs, nowMs, nextReset)
    .first<{ count: number; reset_at: number }>();

  const count = row?.count ?? 1;
  const resetAt = row?.reset_at ?? nextReset;
  return {
    allowed: count <= maxReq,
    remaining: Math.max(0, maxReq - count),
    resetAt,
  };
}

/**
 * Fixed-window D1 rate limiter keyed by route key + CF-Connecting-IP.
 */
export async function rateLimit(
  c: AppContext,
  key: string,
  maxReq: number,
  windowSec: number
): Promise<{ allowed: boolean; remaining: number; resetAt: number }> {
  const ip = getClientIp(c);
  return rateLimitByKey(c.env.DB, `${key}:${ip}`, maxReq, windowSec);
}

/**
 * Verify Cloudflare Turnstile token when TURNSTILE_SECRET_KEY is configured.
 */
export async function verifyTurnstileIfConfigured(
  c: AppContext,
  tokenRaw: unknown
): Promise<boolean> {
  const secret = (c.env.TURNSTILE_SECRET_KEY || "").trim();
  if (!secret) return true;

  const token = typeof tokenRaw === "string" ? tokenRaw.trim() : "";
  if (!token) return false;

  try {
    const body = new URLSearchParams({
      secret,
      response: token,
      remoteip: getClientIp(c),
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { success?: boolean };
      return data.success === true;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

function wantsJson(c: AppContext): boolean {
  const accept = (c.req.header("Accept") || "").toLowerCase();
  const ct = (c.req.header("Content-Type") || "").toLowerCase();
  return accept.includes("application/json") || ct.includes("application/json");
}

export const requireBackoffice: MiddlewareHandler<{
  Bindings: AppEnv;
  Variables: AppVariables;
}> = async (c, next) => {
  const sess = c.get("adminSession");
  if (!sess) {
    if (wantsJson(c)) return c.json({ ok: false, error: "Authentification requise." }, 401);
    return c.redirect("/backoffice/login/");
  }
  if (!canAccessBackoffice(sess.user)) {
    if (canAccessCheckin(sess.user)) {
      return c.redirect("/checkin/");
    }
    return c.text("Accès réservé aux administrateurs AJIR habilités.", 403);
  }
  if (is2faRequiredForUser(c.env, sess.user) && !sess.otp_verified) {
    return c.redirect("/backoffice/2fa/");
  }
  await next();
};

export const requireFinance: MiddlewareHandler<{
  Bindings: AppEnv;
  Variables: AppVariables;
}> = async (c, next) => {
  const sess = c.get("adminSession");
  if (!sess) {
    if (wantsJson(c)) return c.json({ ok: false, error: "Authentification requise." }, 401);
    return c.redirect("/backoffice/login/");
  }
  if (!canAccessFinance(sess.user)) {
    return c.text("Seul le Pôle Finance peut effectuer cette action.", 403);
  }
  if (is2faRequiredForUser(c.env, sess.user) && !sess.otp_verified) {
    return c.redirect("/backoffice/2fa/");
  }
  await next();
};

export const requireCheckin: MiddlewareHandler<{
  Bindings: AppEnv;
  Variables: AppVariables;
}> = async (c, next) => {
  const sess = c.get("adminSession");
  if (!sess) {
    if (wantsJson(c)) return c.json({ ok: false, error: "Authentification requise." }, 401);
    return c.redirect("/backoffice/login/");
  }
  if (!canAccessCheckin(sess.user)) {
    return c.text("Accès réservé aux opérateurs d'accueil.", 403);
  }
  if (is2faRequiredForUser(c.env, sess.user) && !sess.otp_verified) {
    return c.redirect("/backoffice/2fa/");
  }
  await next();
};

export function authorizeBuyerOrder(c: AppContext, reference: string): boolean {
  const cleanRef = (reference || "").trim().toUpperCase();
  const buyer = c.get("buyerSession");
  if (buyer?.authorized_orders.includes(cleanRef)) return true;
  const admin = c.get("adminSession");
  return canAccessBackoffice(admin?.user);
}

export function authorizeBuyerTicket(
  c: AppContext,
  ticketCode: string,
  orderReference?: string | null
): boolean {
  const cleanCode = (ticketCode || "").trim().toUpperCase();
  const buyer = c.get("buyerSession");
  if (buyer?.authorized_tickets.includes(cleanCode)) return true;
  if (orderReference && buyer?.authorized_orders.includes(orderReference.trim().toUpperCase())) {
    return true;
  }
  const admin = c.get("adminSession");
  return canAccessBackoffice(admin?.user);
}

export async function signDownloadTarget(
  targetId: string,
  expiresAtMs: number,
  secret: string
): Promise<string> {
  const mac = await hmacSha256Hex(
    secret,
    `download:${targetId.trim().toUpperCase()}:${expiresAtMs}`
  );
  return mac.slice(0, 32).toUpperCase();
}

export async function buildSignedDownloadUrl(
  baseUrl: string,
  path: string,
  targetId: string,
  secret: string,
  ttlSeconds = 7 * 24 * 3600
): Promise<string> {
  const exp = Date.now() + ttlSeconds * 1000;
  const sig = await signDownloadTarget(targetId, exp, secret);
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${cleanBase}${cleanPath}?exp=${exp}&sig=${sig}`;
}

export async function verifySignedDownloadSig(
  targetId: string,
  expParam: string | null | undefined,
  sigParam: string | null | undefined,
  secret: string,
  nowMs = Date.now()
): Promise<boolean> {
  const exp = Number(expParam);
  const sig = (sigParam || "").trim().toUpperCase();
  if (!Number.isFinite(exp) || exp < nowMs || !sig || sig.length !== 32) {
    return false;
  }
  const expected = await signDownloadTarget(targetId, exp, secret);
  return timingSafeEqualStrings(expected, sig);
}
