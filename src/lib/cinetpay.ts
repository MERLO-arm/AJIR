/**
 * CinetPay API 1.0 (Aurore) integration with D1 OAuth token cache,
 * fail-closed simulator guard, and optional fixed-IP proxy routing.
 */
import { normalizeCmPhone } from "./format";
import type { AppEnv, OrderWithDetails } from "../types";

const DEFAULT_CINETPAY_BASE_URL = "https://api.cinetpay.net";
const CINETPAY_TIMEOUT_MS = 12_000;
const TOKEN_REFRESH_MARGIN_MS = 60_000;

export class CinetPayError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = "CinetPayError";
    this.statusCode = statusCode;
  }
}

export interface CinetPayInitResult {
  isSandbox: boolean;
  paymentUrl: string;
  paymentToken: string;
  cinetpayTransactionId: string;
  notifyToken: string;
  raw: Record<string, unknown>;
}

export interface CinetPayCheckResult {
  verified: boolean;
  status: string;
  amount: number | null;
  paymentMethod: string;
  merchantTransactionId: string;
  raw: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getCinetPayTarget(env: AppEnv): {
  baseUrl: string;
  resolvedBaseUrl: string;
  proxySecret: string | null;
} {
  const baseUrl = (env.CINETPAY_BASE_URL || DEFAULT_CINETPAY_BASE_URL)
    .trim()
    .replace(/\/+$/, "");
  const proxyBase = (env.CINETPAY_PROXY_URL || "").trim().replace(/\/+$/, "");
  if (proxyBase) {
    return {
      baseUrl,
      resolvedBaseUrl: proxyBase,
      proxySecret: env.CINETPAY_PROXY_SECRET || "",
    };
  }
  return {
    baseUrl,
    resolvedBaseUrl: baseUrl,
    proxySecret: null,
  };
}

function buildHeaders(proxySecret: string | null, bearerToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }
  if (proxySecret !== null) {
    headers["X-Proxy-Auth"] = proxySecret;
  }
  return headers;
}

function extractApiError(data: Record<string, unknown>, fallback: string): string {
  const candidates = [data.message, data.description, data.error, data.detail];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }
  return fallback;
}

function ensureMinTwoChars(value: string | null | undefined, fallback: string): string {
  const cleaned = (value || "").trim() || fallback;
  return cleaned.length < 2 ? cleaned.padEnd(2, "_") : cleaned;
}

function parseStrictAmount(rawAmount: unknown): number | null {
  if (typeof rawAmount === "number" && Number.isFinite(rawAmount)) {
    return Math.round(rawAmount);
  }
  if (typeof rawAmount === "string" && /^\d+(\.\d+)?$/.test(rawAmount.trim())) {
    return Math.round(Number(rawAmount));
  }
  return null;
}

/**
 * Fail-closed simulator check: ONLY active in explicit development/test with explicit opt-in.
 */
export function isSimulatorActive(env: AppEnv): boolean {
  const envName = (env.ENVIRONMENT || "").trim().toLowerCase();
  return (
    (envName === "development" || envName === "test") &&
    env.CINETPAY_SANDBOX_SIMULATOR === "true"
  );
}

export function assertCinetPayConfig(env: AppEnv): void {
  if (!isSimulatorActive(env) && (!env.CINETPAY_API_KEY?.trim() || !env.CINETPAY_API_PASSWORD?.trim())) {
    throw new CinetPayError("Configuration CinetPay manquante en production.", 503);
  }
}

export async function getCinetPayAccessToken(env: AppEnv): Promise<string> {
  assertCinetPayConfig(env);

  const apiKey = (env.CINETPAY_API_KEY || "").trim();
  const apiPassword = (env.CINETPAY_API_PASSWORD || "").trim();
  if (!apiKey || !apiPassword) {
    throw new CinetPayError("Configuration CinetPay manquante.", 503);
  }

  const { baseUrl, resolvedBaseUrl, proxySecret } = getCinetPayTarget(env);
  const cacheKey = `cinetpay:oauth:token:${baseUrl}:${apiKey.slice(0, 8)}`;

  try {
    const cached = await env.DB.prepare(
      "SELECT value, expires_at FROM kv_cache WHERE key = ?"
    )
      .bind(cacheKey)
      .first<{ value: string; expires_at: number }>();

    if (cached && cached.value && cached.expires_at > Date.now() + TOKEN_REFRESH_MARGIN_MS) {
      return cached.value;
    }
  } catch {
    // Cache read errors are non-fatal; proceed to live OAuth login.
  }

  let res: Response;
  try {
    res = await fetch(`${resolvedBaseUrl}/v1/oauth/login`, {
      method: "POST",
      headers: buildHeaders(proxySecret),
      body: JSON.stringify({
        api_key: apiKey,
        api_password: apiPassword,
      }),
      signal: AbortSignal.timeout(CINETPAY_TIMEOUT_MS),
    });
  } catch (err) {
    throw new CinetPayError(
      `Connexion OAuth CinetPay impossible : ${err instanceof Error ? err.message : String(err)}`,
      502
    );
  }

  const rawJson = (await res.json().catch(() => ({}))) as unknown;
  const data = isRecord(rawJson) ? rawJson : {};
  const accessToken = typeof data.access_token === "string" ? data.access_token.trim() : "";

  if (!res.ok || !accessToken) {
    const status = res.status >= 400 ? res.status : 502;
    throw new CinetPayError(
      extractApiError(data, `Échec OAuth CinetPay (HTTP ${res.status}).`),
      status
    );
  }

  const ttlMs = (Number(data.expires_in) || 3600) * 1000;
  const expiresAt = Date.now() + ttlMs;

  try {
    await env.DB.prepare(
      `INSERT INTO kv_cache (key, value, expires_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         expires_at = excluded.expires_at`
    )
      .bind(cacheKey, accessToken, expiresAt)
      .run();
  } catch {
    // Cache write failure should not block payment flow.
  }

  return accessToken;
}

export async function initCinetPayPayment(
  env: AppEnv,
  order: OrderWithDetails,
  transactionId: string
): Promise<CinetPayInitResult> {
  if (isSimulatorActive(env)) {
    return {
      isSandbox: true,
      paymentUrl: `/payments/simulateur/${order.reference}/`,
      paymentToken: `SIM-${transactionId}`,
      cinetpayTransactionId: "",
      notifyToken: "",
      raw: { code: "201", message: "LOCAL_SIMULATOR" },
    };
  }

  const token = await getCinetPayAccessToken(env);
  const { resolvedBaseUrl, proxySecret } = getCinetPayTarget(env);
  const siteBase = (env.SITE_BASE_URL || "").trim().replace(/\/+$/, "");

  const notifyUrl = `${siteBase}/payments/webhook/cinetpay`.slice(0, 120);
  const returnUrl = `${siteBase}/payments/retour/${order.reference}/`.slice(0, 120);

  const payload = {
    merchant_transaction_id: transactionId.slice(0, 30),
    amount: Math.round(order.total_amount_xaf),
    currency: "XAF",
    designation: `Billet AJIR Cameroun (${order.reference})`.slice(0, 100),
    lang: "fr",
    direct_pay: false,
    client_first_name: ensureMinTwoChars(order.buyer_first_name, "Participant").slice(0, 80),
    client_last_name: ensureMinTwoChars(order.buyer_last_name, "AJIR").slice(0, 80),
    client_email: (order.buyer_email || "").trim(),
    client_phone_number: normalizeCmPhone(order.buyer_phone),
    notify_url: notifyUrl,
    success_url: returnUrl,
    failed_url: returnUrl,
  };

  let res: Response;
  try {
    res = await fetch(`${resolvedBaseUrl}/v1/payment`, {
      method: "POST",
      headers: buildHeaders(proxySecret, token),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(CINETPAY_TIMEOUT_MS),
    });
  } catch (err) {
    throw new CinetPayError(
      `Initialisation CinetPay impossible : ${err instanceof Error ? err.message : String(err)}`,
      502
    );
  }

  const rawJson = (await res.json().catch(() => ({}))) as unknown;
  const data = isRecord(rawJson) ? rawJson : {};
  const merged = isRecord(data.data) ? { ...data.data, ...data } : data;

  const paymentUrl = String(merged.payment_url || "").trim();
  const paymentToken = String(merged.payment_token || "").trim();
  const cinetpayTransactionId = String(
    merged.transaction_id || merged.cinetpay_transaction_id || ""
  ).trim();
  const notifyToken = String(merged.notify_token || "").trim();

  if (!res.ok || !paymentUrl) {
    const status = res.status >= 400 ? res.status : 502;
    throw new CinetPayError(
      extractApiError(data, `Erreur CinetPay lors de l'initialisation (HTTP ${res.status}).`),
      status
    );
  }

  return {
    isSandbox: (env.CINETPAY_BASE_URL || "").includes("api.cinetpay.net"),
    paymentUrl,
    paymentToken,
    cinetpayTransactionId,
    notifyToken,
    raw: data,
  };
}

export async function checkCinetPayPayment(
  env: AppEnv,
  transactionId: string
): Promise<CinetPayCheckResult> {
  assertCinetPayConfig(env);
  if (isSimulatorActive(env)) {
    throw new CinetPayError("Vérification API bloquée en mode simulateur.", 403);
  }

  const token = await getCinetPayAccessToken(env);
  const { resolvedBaseUrl, proxySecret } = getCinetPayTarget(env);
  const url = `${resolvedBaseUrl}/v1/payment/${encodeURIComponent(transactionId)}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: buildHeaders(proxySecret, token),
      signal: AbortSignal.timeout(CINETPAY_TIMEOUT_MS),
    });
  } catch (err) {
    throw new CinetPayError(
      `Vérification CinetPay impossible : ${err instanceof Error ? err.message : String(err)}`,
      502
    );
  }

  if (res.status >= 500) {
    throw new CinetPayError(`Erreur serveur CinetPay (HTTP ${res.status}).`, 502);
  }

  const rawJson = (await res.json().catch(() => ({}))) as unknown;
  const data = isRecord(rawJson) ? rawJson : {};
  const merged = isRecord(data.data) ? { ...data.data, ...data } : data;

  const status = String(merged.status || "").toUpperCase();
  const code = String(merged.code || "");
  const verified = res.ok && (status === "SUCCESS" || status === "ACCEPTED" || code === "100");
  const amount = parseStrictAmount(merged.amount);

  return {
    verified,
    status,
    amount,
    paymentMethod: String(merged.payment_method || ""),
    merchantTransactionId: String(merged.merchant_transaction_id || transactionId),
    raw: data,
  };
}
