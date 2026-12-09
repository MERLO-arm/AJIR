import { SELF, env } from "cloudflare:test";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { app } from "../src/index";
import { buildSignedDownloadUrl, getDownloadSecret, getQrSecret } from "../src/lib/auth";
import { isSimulatorActive } from "../src/lib/cinetpay";
import { generateTotpSecret, signTicketPayload } from "../src/lib/crypto";
import {
  AppError,
  cancelTicket,
  createPendingOrder,
  createUserWithGovernance,
  issueManualTicket,
} from "../src/lib/db";
import { FORBIDDEN_WORDS_REGEX } from "../src/lib/format";
import { buildTicketsPdf } from "../src/lib/pdf-badge";
import type { AppEnv } from "../src/types";

const BASE_ORIGIN = "http://example.com";

// Seeded PBKDF2-SHA256 hashes from migrations/0002_seed.sql
const SEED_PASSWORDS = {
  elizabeth:
    "pbkdf2_sha256$100000$a9bad8930d52d5d4ac541a1eb3710c32$b7e3e924fb6866f353ce751f405304101b760d926ffbeaee3180058ae5d5dd21",
  armel:
    "pbkdf2_sha256$100000$aa6a45f4dd714fa9446309061ad4fedf$c014aaffbb1a5fc7b12bb3f8bb9de22a244f92168f7b663b76836818194fe8dd",
  accueil:
    "pbkdf2_sha256$100000$43b348bfb12cf050a1296f874d0cb446$418056d4b46bab289568201e6a28a76fc18aa2f5d9740c35a032dd859a3f84c1",
};

const EMOJI_REGEX = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]/u;

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function stripHtmlTags(html: string): string {
  return decodeBasicHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

function createExecCtx(): {
  ctx: ExecutionContext;
  waitForAll: () => Promise<void>;
} {
  const pending: Promise<unknown>[] = [];
  const ctx: ExecutionContext = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {
      // noop
    },
  } as ExecutionContext;
  return {
    ctx,
    async waitForAll() {
      await Promise.allSettled(pending);
    },
  };
}

/**
 * Compute RFC 6238 SHA-1 6-digit TOTP code for an arbitrary counter step.
 */
async function computeTotpCodeForStep(base32Secret: string, step: number): Promise<string> {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = base32Secret.toUpperCase().replace(/[\s=-]+/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) throw new Error("Invalid base32 secret");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const secretBytes = new Uint8Array(out);
  const counter = new ArrayBuffer(8);
  new DataView(counter).setBigUint64(0, BigInt(step), false);

  const key = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter));
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return (codeInt % 1_000_000).toString().padStart(6, "0");
}

function splitSetCookieHeader(raw: string): string[] {
  // Split multiple Set-Cookie headers separated by comma outside Expires=...
  return raw.split(/,(?=\s*[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/);
}

/**
 * Browser-like cookie jar + CSRF helper driving SELF.fetch or a custom fetcher.
 */
class BrowserClient {
  private cookies = new Map<string, string>();
  private readonly origin: string;
  private readonly fetcher: (input: Request) => Promise<Response>;

  constructor(
    fetcher: (input: Request) => Promise<Response> = (req) => SELF.fetch(req),
    origin = BASE_ORIGIN
  ) {
    this.fetcher = fetcher;
    this.origin = origin;
  }

  get csrfToken(): string {
    return this.cookies.get("ajir_csrf") ?? "";
  }

  hasCookie(name: string): boolean {
    return this.cookies.has(name);
  }

  private absorbCookies(res: Response): void {
    const headersWithGetSetCookie = res.headers as Headers & {
      getSetCookie?: () => string[];
    };
    const setCookies =
      typeof headersWithGetSetCookie.getSetCookie === "function"
        ? headersWithGetSetCookie.getSetCookie()
        : res.headers.get("set-cookie")
          ? splitSetCookieHeader(res.headers.get("set-cookie")!)
          : [];

    for (const raw of setCookies) {
      const firstPart = raw.split(";")[0] ?? "";
      const eqIdx = firstPart.indexOf("=");
      if (eqIdx <= 0) continue;
      const name = firstPart.slice(0, eqIdx).trim();
      const value = firstPart.slice(eqIdx + 1).trim();
      if (/max-age=0\b/i.test(raw) || /expires=thu,\s*01 jan 1970/i.test(raw) || value === "") {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  private cookieHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  async ensureCsrf(): Promise<string> {
    if (!this.csrfToken) {
      await this.get("/healthz");
    }
    return this.csrfToken;
  }

  async request(pathOrUrl: string, init: RequestInit = {}): Promise<Response> {
    const targetUrl = pathOrUrl.startsWith("http")
      ? pathOrUrl
      : `${this.origin}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;

    const headers = new Headers(init.headers);
    const cookieStr = this.cookieHeader();
    if (cookieStr && !headers.has("Cookie")) {
      headers.set("Cookie", cookieStr);
    }

    const req = new Request(targetUrl, {
      ...init,
      headers,
      redirect: "manual",
    });
    const res = await this.fetcher(req);
    this.absorbCookies(res);
    return res;
  }

  async get(pathOrUrl: string, headers?: Record<string, string>): Promise<Response> {
    return this.request(pathOrUrl, {
      method: "GET",
      headers,
    });
  }

  async postForm(
    pathOrUrl: string,
    fields: Record<string, string>,
    options?: {
      csrf?: boolean;
      csrfViaFormField?: boolean;
      origin?: string | null;
      headers?: Record<string, string>;
    }
  ): Promise<Response> {
    const useCsrf = options?.csrf !== false;
    if (useCsrf) {
      await this.ensureCsrf();
    }

    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(fields)) {
      params.set(k, v);
    }
    if (useCsrf && options?.csrfViaFormField && this.csrfToken && !params.has("_csrf")) {
      params.set("_csrf", this.csrfToken);
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(options?.headers ?? {}),
    };
    if (options?.origin !== null) {
      headers.Origin = options?.origin ?? this.origin;
    }
    if (useCsrf && !options?.csrfViaFormField && this.csrfToken) {
      headers["X-CSRF-Token"] = this.csrfToken;
    }

    return this.request(pathOrUrl, {
      method: "POST",
      headers,
      body: params.toString(),
    });
  }

  async postJson(
    pathOrUrl: string,
    payload: unknown,
    options?: {
      csrf?: boolean;
      origin?: string | null;
      headers?: Record<string, string>;
    }
  ): Promise<Response> {
    const useCsrf = options?.csrf !== false;
    if (useCsrf) {
      await this.ensureCsrf();
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(options?.headers ?? {}),
    };
    if (options?.origin !== null) {
      headers.Origin = options?.origin ?? this.origin;
    }
    if (useCsrf && this.csrfToken) {
      headers["X-CSRF-Token"] = this.csrfToken;
    }

    return this.request(pathOrUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
  }

  async login(username: string, password: string): Promise<Response> {
    await this.get("/backoffice/login/");
    return this.postForm(
      "/backoffice/login/",
      { username, password },
      { csrfViaFormField: true }
    );
  }
}

async function resetTestDb(): Promise<void> {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM audit_logs"),
    env.DB.prepare("DELETE FROM payment_transactions"),
    env.DB.prepare("DELETE FROM tickets"),
    env.DB.prepare("DELETE FROM orders"),
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM rate_limits"),
    env.DB.prepare("DELETE FROM kv_cache"),
    env.DB.prepare("DELETE FROM membership_applications"),
    env.DB.prepare("DELETE FROM launch_subscribers"),
    env.DB.prepare("DELETE FROM promo_code_categories"),
    env.DB.prepare("DELETE FROM promo_codes"),
    env.DB.prepare("DELETE FROM users WHERE username NOT IN ('elizabeth', 'armel', 'accueil')"),
    env.DB.prepare(
      `INSERT INTO users (
         id, username, password_hash, first_name, last_name, email, phone,
         role, is_superuser, is_active, totp_secret, is_2fa_enabled, last_totp_step,
         created_at, updated_at
       ) VALUES (
         1, 'elizabeth', ?, 'Élizabeth', 'Bineli', 'finance@ajir-cameroun.com', '',
         'FINANCE_ADMIN', 0, 1, '', 0, 0, ?, ?
       )
       ON CONFLICT(username) DO UPDATE SET
         password_hash = excluded.password_hash,
         role = 'FINANCE_ADMIN',
         is_superuser = 0,
         is_active = 1,
         totp_secret = '',
         is_2fa_enabled = 0,
         last_totp_step = 0,
         updated_at = excluded.updated_at`
    ).bind(SEED_PASSWORDS.elizabeth, now, now),
    env.DB.prepare(
      `INSERT INTO users (
         id, username, password_hash, first_name, last_name, email, phone,
         role, is_superuser, is_active, totp_secret, is_2fa_enabled, last_totp_step,
         created_at, updated_at
       ) VALUES (
         2, 'armel', ?, 'Armel', 'Pôle Technique', 'tech@ajir-cameroun.com', '',
         'TECH_ADMIN', 0, 1, '', 0, 0, ?, ?
       )
       ON CONFLICT(username) DO UPDATE SET
         password_hash = excluded.password_hash,
         role = 'TECH_ADMIN',
         is_superuser = 0,
         is_active = 1,
         totp_secret = '',
         is_2fa_enabled = 0,
         last_totp_step = 0,
         updated_at = excluded.updated_at`
    ).bind(SEED_PASSWORDS.armel, now, now),
    env.DB.prepare(
      `INSERT INTO users (
         id, username, password_hash, first_name, last_name, email, phone,
         role, is_superuser, is_active, totp_secret, is_2fa_enabled, last_totp_step,
         created_at, updated_at
       ) VALUES (
         3, 'accueil', ?, 'Équipe', 'Accueil', 'accueil@ajir-cameroun.com', '',
         'CHECKIN_OPERATOR', 0, 1, '', 0, 0, ?, ?
       )
       ON CONFLICT(username) DO UPDATE SET
         password_hash = excluded.password_hash,
         role = 'CHECKIN_OPERATOR',
         is_superuser = 0,
         is_active = 1,
         totp_secret = '',
         is_2fa_enabled = 0,
         last_totp_step = 0,
         updated_at = excluded.updated_at`
    ).bind(SEED_PASSWORDS.accueil, now, now),
    env.DB.prepare(
      `UPDATE site_configuration
       SET sales_open = 1, lists_frozen = 0, absorb_cinetpay_fees = 1,
           cinetpay_momo_fee_rate = 0.025, cinetpay_card_fee_rate = 0.035,
           support_email = 'contact@ajir-cameroun.com', support_phone = '+237 6XX XXX XXX',
           updated_at = ?
       WHERE id = 1`
    ).bind(now),
    env.DB.prepare(
      `UPDATE ticket_categories SET price_xaf = 5000, quota = 127, is_paid = 1, is_public = 1, requires_organization = 1 WHERE code = 'UNIVERSITE'`
    ),
    env.DB.prepare(
      `UPDATE ticket_categories SET price_xaf = 10000, quota = 173, is_paid = 1, is_public = 1, requires_organization = 0 WHERE code = 'GRAND_PUBLIC'`
    ),
    env.DB.prepare(
      `UPDATE ticket_categories SET price_xaf = 0, quota = 26, is_paid = 0, is_public = 0, requires_organization = 1 WHERE code = 'ENTREPRISE_CADRE'`
    ),
    env.DB.prepare(
      `UPDATE ticket_categories SET price_xaf = 0, quota = 74, is_paid = 0, is_public = 0, requires_organization = 0 WHERE code = 'NON_PAYANT'`
    ),
    env.DB.prepare(
      `INSERT INTO promo_codes (
        code, description, discount_type, discount_value, max_uses, used_count,
        valid_from, valid_until, is_active, created_at, updated_at
      ) VALUES
        ('ETOO', 'Code promo ETOO', 'PERCENT', 10, 30, 0, NULL, NULL, 0, ?, ?),
        ('MISS', 'Code promo MISS', 'PERCENT', 10, 30, 0, NULL, NULL, 0, ?, ?),
        ('CUD', 'Code promo CUD', 'PERCENT', 10, 30, 0, NULL, NULL, 0, ?, ?)`
    ).bind(now, now, now, now, now, now),
  ]);
}

async function waitForAuditAction(action: string, targetId?: string): Promise<boolean> {
  for (let i = 0; i < 20; i++) {
    const row = targetId
      ? await env.DB.prepare("SELECT id FROM audit_logs WHERE action = ? AND target_id = ? LIMIT 1")
          .bind(action, targetId)
          .first<{ id: number }>()
      : await env.DB.prepare("SELECT id FROM audit_logs WHERE action = ? LIMIT 1")
          .bind(action)
          .first<{ id: number }>();
    if (row) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

describe("AJIR Cameroun 2027 — Suite QA workerd intégrale", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. Pages publiques, Santé, Sécurité HTTP, 404/500 & IA
  // =========================================================================
  describe("1. Pages publiques, Santé, En-têtes HTTP & IA", () => {
    it("sert /, /prelancement/, /cgv/, /mentions-legales/, /healthz avec 200 et en-têtes de sécurité", async () => {
      const client = new BrowserClient();

      const healthRes = await client.get("/healthz");
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toEqual({ ok: true, db: "ok" });
      expect(healthRes.headers.get("X-Frame-Options")).toBe("DENY");
      expect(healthRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(healthRes.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
      expect(healthRes.headers.get("Permissions-Policy")).toBe(
        "camera=(self), microphone=(), geolocation=()"
      );
      expect(healthRes.headers.get("Content-Security-Policy")).toBeNull();

      for (const path of ["/", "/prelancement/", "/prelancement", "/cgv/", "/mentions-legales/"]) {
        const res = await client.get(path);
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toContain("text/html");
        const csp = res.headers.get("Content-Security-Policy") || "";
        expect(csp).toContain("default-src 'self'");
        expect(csp).toContain("frame-ancestors 'none'");
        expect(csp).toContain("https://challenges.cloudflare.com");
      }
    });

    it("valide le contenu éditorial de / (charte AJIR, zéro fuite quota/mots interdits/émojis/images exclues)", async () => {
      const client = new BrowserClient();
      const res = await client.get("/");
      expect(res.status).toBe(200);
      const html = await res.text();
      const plainText = stripHtmlTags(html);

      expect(plainText).toContain("Arrête d'attendre. AJIR.");
      expect(plainText).toContain("09h00 – 15h00");
      expect(plainText).toContain("Krystal Palace");

      expect(html).not.toContain("remaining_seats");
      expect(FORBIDDEN_WORDS_REGEX.test(plainText)).toBe(false);
      FORBIDDEN_WORDS_REGEX.lastIndex = 0;
      expect(EMOJI_REGEX.test(plainText)).toBe(false);

      expect(html).toContain("/img/conf-hero.jpg");
      expect(html).toContain("/img/conf-hall.jpg");
      expect(html).toContain("/img/conf-summit.jpg");
      for (const legacyColor of ["#f82249", "#060c22", "#0e1b4d", "#465fff"]) {
        expect(html.toLowerCase()).not.toContain(legacyColor);
      }
    });

    it("répond en 200 JSON sur POST /api/ai-assistant/ (fallback déterministe sans clé Groq, zéro fuite)", async () => {
      const client = new BrowserClient();
      const res = await client.postJson("/api/ai-assistant/", {
        message: "Combien de places restantes et quels sont les tarifs ?",
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; reply: string; source: string };
      expect(body.ok).toBe(true);
      expect(body.source).toBe("fallback");
      expect(body.reply).not.toContain("remaining_seats");
      expect(FORBIDDEN_WORDS_REGEX.test(body.reply)).toBe(false);
      FORBIDDEN_WORDS_REGEX.lastIndex = 0;
      expect(EMOJI_REGEX.test(body.reply)).toBe(false);
    });

    it("gère le honeypot et l'inscription réelle sur POST /prelancement/", async () => {
      const client = new BrowserClient();
      await client.get("/prelancement/");

      // Honeypot rempli -> pas d'insertion
      const botRes = await client.postForm("/prelancement/", {
        website: "https://spam-bot.example",
        first_name: "Bot",
        last_name: "Spam",
        email: "bot@spam.example",
      });
      expect(botRes.status).toBe(303);
      const botRow = await env.DB.prepare("SELECT * FROM launch_subscribers WHERE email = ?")
        .bind("bot@spam.example")
        .first();
      expect(botRow).toBeNull();

      // Vrai inscrit -> insertion dans launch_subscribers
      const realRes = await client.postForm("/prelancement/", {
        website: "",
        first_name: "Amina",
        last_name: "Ndi",
        email: "amina.ndi@ajir-test.cm",
        preferred_category: "UNIVERSITE",
      });
      expect(realRes.status).toBe(303);
      const realRow = await env.DB.prepare("SELECT email FROM launch_subscribers WHERE email = ?")
        .bind("amina.ndi@ajir-test.cm")
        .first<{ email: string }>();
      expect(realRow?.email).toBe("amina.ndi@ajir-test.cm");
    });

    it("retourne un 404 JSON ou HTML propre et un 500 sans fuite de stack en production", async () => {
      const client = new BrowserClient();

      const json404 = await client.get("/route-inexistante-ajir", {
        Accept: "application/json",
      });
      expect(json404.status).toBe(404);
      expect(await json404.json()).toEqual({ ok: false, error: "Ressource introuvable." });

      const html404 = await client.get("/route-inexistante-ajir", {
        Accept: "text/html",
      });
      expect(html404.status).toBe(404);
      const html404Text = await html404.text();
      expect(html404Text).toContain("Ressource introuvable");
      expect(stripHtmlTags(html404Text)).toContain("Arrête d'attendre. AJIR.");

      // Test onError en mode production sans stack trace exposée
      const brokenDbEnv: AppEnv = {
        ...env,
        ENVIRONMENT: "production",
        DB: {
          prepare() {
            throw new Error("SECRET_INTERNAL_SQL_FAILURE_STACK_SENSITIVE");
          },
        } as unknown as D1Database,
      };
      const { ctx } = createExecCtx();
      const errRes = await app.fetch(
        new Request("https://ajir-cameroun.com/", {
          headers: { Accept: "text/html" },
        }),
        brokenDbEnv,
        ctx
      );
      expect(errRes.status).toBe(500);
      expect(errRes.headers.get("Strict-Transport-Security")).toBe(
        "max-age=31536000; includeSubDomains"
      );
      const errHtml = await errRes.text();
      expect(errHtml).not.toContain("SECRET_INTERNAL_SQL_FAILURE_STACK_SENSITIVE");
      expect(errHtml).not.toContain("at ");
    });
  });

  // =========================================================================
  // 2. Billetterie, Tarifs, Concurrence D1, PDF & Sécurité
  // =========================================================================
  describe("2. Billetterie, Tarifs, Concurrence D1, PDF & Sécurité", () => {
    it("retourne GET /api/pricing/?category=GRAND_PUBLIC&quantity=2 sans remaining_seats", async () => {
      const client = new BrowserClient();
      const res = await client.get("/api/pricing/?category=GRAND_PUBLIC&quantity=2");
      expect(res.status).toBe(200);
      const rawText = await res.text();
      expect(rawText).not.toContain("remaining_seats");
      const json = JSON.parse(rawText) as {
        ok: boolean;
        total_amount_xaf: number;
        available: boolean;
        remaining_seats?: unknown;
      };
      expect(json.ok).toBe(true);
      expect(json.total_amount_xaf).toBe(20000);
      expect(json.available).toBe(true);
      expect(json.remaining_seats).toBeUndefined();
    });

    it("exécute le parcours complet qty=2, simulateur, PDF A6, blocage IDOR, lien signé, pass QR, récupération & aperçu e-mail", async () => {
      const buyer = new BrowserClient();
      await buyer.get("/billets/acheter/");

      // 1. Checkout multi-billets qty=2
      const checkoutRes = await buyer.postForm("/billets/acheter/", {
        category_code: "GRAND_PUBLIC",
        quantity: "2",
        buyer_first_name: "Jean",
        buyer_last_name: "Mballa",
        buyer_email: "jean.mballa@example.cm",
        buyer_phone: "699001122",
        accepted_terms: "1",
        attendee_first_name_2: "Claire",
        attendee_last_name_2: "Fotso",
      });
      expect(checkoutRes.status).toBe(303);
      const initLoc = checkoutRes.headers.get("Location") || "";
      expect(initLoc).toMatch(/^\/payments\/init\/AJIR-[A-Z0-9]+\/$/);
      const orderRef = initLoc.split("/")[3]!;

      // 2. Init paiement -> simulateur local
      const initRes = await buyer.get(initLoc);
      expect(initRes.status).toBe(302);
      const simLoc = initRes.headers.get("Location") || "";
      expect(simLoc).toBe(`/payments/simulateur/${orderRef}/`);

      const simGet = await buyer.get(simLoc);
      expect(simGet.status).toBe(200);

      // 3. Validation simulateur -> PAID + 2 billets + email audité
      const simPost = await buyer.postForm(simLoc, {
        action: "accept",
        channel: "MOMO_MTN",
      });
      expect(simPost.status).toBe(303);
      expect(simPost.headers.get("Location")).toBe(`/billets/commande/${orderRef}/`);

      const orderRow = await env.DB.prepare("SELECT status, total_amount_xaf FROM orders WHERE reference = ?")
        .bind(orderRef)
        .first<{ status: string; total_amount_xaf: number }>();
      expect(orderRow?.status).toBe("PAID");
      expect(orderRow?.total_amount_xaf).toBe(20000);

      const ticketRows = await env.DB.prepare(
        `SELECT t.*, c.code AS category_code, c.name AS category_name,
                ? AS order_reference, ? AS order_total_amount_xaf, NULL AS scanned_by_username
         FROM tickets t
         JOIN ticket_categories c ON c.id = t.category_id
         WHERE t.order_id = (SELECT id FROM orders WHERE reference = ?)
         ORDER BY t.seat_index ASC`
      )
        .bind(orderRef, 20000, orderRef)
        .all<Parameters<typeof buildTicketsPdf>[0][number]>();

      const tickets = ticketRows.results ?? [];
      expect(tickets).toHaveLength(2);
      expect(tickets[0].ticket_code).toMatch(/^AJ-G-/);
      expect(tickets[1].ticket_code).toMatch(/^AJ-G-/);
      expect(`${tickets[0].holder_first_name} ${tickets[0].holder_last_name}`).toBe("Jean Mballa");
      expect(`${tickets[1].holder_first_name} ${tickets[1].holder_last_name}`).toBe("Claire Fotso");

      const emailAudited = await waitForAuditAction("CONFIRMATION_EMAIL_SENT", orderRef);
      expect(emailAudited).toBe(true);

      // 4. Téléchargement PDF commande via session acheteur
      const orderPdfRes = await buyer.get(`/billets/commande/${orderRef}/pdf`);
      expect(orderPdfRes.status).toBe(200);
      expect(orderPdfRes.headers.get("Content-Type")).toBe("application/pdf");
      const orderPdfBytes = new Uint8Array(await orderPdfRes.arrayBuffer());
      expect(orderPdfBytes.byteLength).toBeGreaterThan(5000);
      expect(new TextDecoder().decode(orderPdfBytes.slice(0, 7))).toBe("%PDF-1.");

      // Vérification directe buildTicketsPdf avec env.ASSETS, montant 5 000 FCFA & accents français
      const directPdfBytes = await buildTicketsPdf(
        [
          {
            ...tickets[0],
            category_name: "Pass Université — 5 000 FCFA",
            holder_first_name: "Élodie",
            holder_last_name: "Événement",
            special_needs: "Événement à Douala — 5 000 FCFA — Arrête d'attendre. AJIR.",
          },
        ],
        "http://localhost:8787",
        { email: "contact@ajir-cameroun.com", phone: "+237 6XX XXX XXX" },
        env.ASSETS
      );
      expect(directPdfBytes.byteLength).toBeGreaterThan(5000);
      expect(new TextDecoder().decode(directPdfBytes.slice(0, 7))).toBe("%PDF-1.");

      // 5. IDOR bloqué (403 sans cookie ni signature) + accès autorisé via URL signée
      const anon = new BrowserClient();
      const idorOrderRes = await anon.get(`/billets/commande/${orderRef}/pdf`);
      expect(idorOrderRes.status).toBe(403);

      const idorSingleRes = await anon.get(`/billets/billet/${tickets[0].ticket_code}/pdf`);
      expect(idorSingleRes.status).toBe(403);

      const downloadSecret = getDownloadSecret(env);
      const signedOrderUrl = await buildSignedDownloadUrl(
        BASE_ORIGIN,
        `/billets/commande/${orderRef}/pdf`,
        orderRef,
        downloadSecret
      );
      const signedOrderPdf = await anon.get(signedOrderUrl);
      expect(signedOrderPdf.status).toBe(200);
      expect(signedOrderPdf.headers.get("Content-Type")).toBe("application/pdf");
      const signedOrderBytes = new Uint8Array(await signedOrderPdf.arrayBuffer());
      expect(new TextDecoder().decode(signedOrderBytes.slice(0, 7))).toBe("%PDF-1.");

      const signedSingleUrl = await buildSignedDownloadUrl(
        BASE_ORIGIN,
        `/billets/billet/${tickets[1].ticket_code}/pdf`,
        tickets[1].ticket_code,
        downloadSecret
      );
      const signedSinglePdf = await anon.get(signedSingleUrl);
      expect(signedSinglePdf.status).toBe(200);
      expect(signedSinglePdf.headers.get("Content-Type")).toBe("application/pdf");

      // Signature QR 16 caractères hex et rejet d'une signature falsifiée
      expect(tickets[0].qr_signature).toMatch(/^[0-9A-F]{16}$/);

      // 6. Vérification publique QR /billets/pass/:code/?sig=...
      const passValidRes = await anon.get(
        `/billets/pass/${tickets[0].ticket_code}/?sig=${tickets[0].qr_signature}`
      );
      expect(passValidRes.status).toBe(200);
      const passValidHtml = await passValidRes.text();
      expect(passValidHtml).toContain("Billet authentique et valide");
      expect(passValidHtml).not.toContain("jean.mballa@example.cm");

      const passForgedRes = await anon.get(
        `/billets/pass/${tickets[0].ticket_code}/?sig=DEADBEEF00001111`
      );
      expect(passForgedRes.status).toBe(200);
      expect(await passForgedRes.text()).toContain("Signature invalide ou billet introuvable");

      // 7. Récupération billet (/billets/retrouver/)
      const recGet = await anon.get("/billets/retrouver/");
      expect(recGet.status).toBe(200);

      const recBadEmail = await anon.postForm("/billets/retrouver/", {
        reference_or_code: orderRef,
        email: "mauvais@example.cm",
      });
      expect(recBadEmail.status).toBe(404);
      expect(await recBadEmail.text()).toContain(
        "Aucune commande confirmée ou billet actif ne correspond à ces informations"
      );

      const recOk = await anon.postForm("/billets/retrouver/", {
        reference_or_code: tickets[0].ticket_code,
        email: "jean.mballa@example.cm",
      });
      expect(recOk.status).toBe(303);
      expect(recOk.headers.get("Location")).toBe(`/billets/commande/${orderRef}/`);
      const recoveredPdf = await anon.get(`/billets/commande/${orderRef}/pdf`);
      expect(recoveredPdf.status).toBe(200);

      // 8. Aperçu email FR / EN (unilingue, zéro donnée d'une vraie commande)
      const previewFrRes = await anon.get("/billets/apercu-email/?lang=fr");
      expect(previewFrRes.status).toBe(200);
      const previewFrDecoded = decodeBasicHtmlEntities(decodeBasicHtmlEntities(await previewFrRes.text()));
      expect(previewFrDecoded).toContain("Arrête d'attendre. AJIR.");
      expect(previewFrDecoded).toContain("AJ-G-94F2A1");
      expect(previewFrDecoded).not.toContain("AJIR — Act. Invest. Rise");
      expect(previewFrDecoded).not.toContain(orderRef);
      expect(previewFrDecoded).not.toContain("Jean Mballa");

      const previewEnRes = await anon.get("/billets/apercu-email/?lang=en");
      expect(previewEnRes.status).toBe(200);
      const previewEnDecoded = decodeBasicHtmlEntities(decodeBasicHtmlEntities(await previewEnRes.text()));
      expect(previewEnDecoded).toContain("AJIR — Act. Invest. Rise");
      expect(previewEnDecoded).toContain("AJ-G-94F2A1");
      expect(previewEnDecoded).not.toContain("Arrête d'attendre. AJIR.");
      expect(previewEnDecoded).not.toContain(orderRef);
    });

    it("court-circuite CinetPay sur promo 100 % et rejette un total entre 1 et 99 FCFA", async () => {
      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO promo_codes (
            code, description, discount_type, discount_value, max_uses, used_count,
            valid_from, valid_until, is_active, created_at, updated_at
          ) VALUES
            ('FREE100', 'Promo 100%', 'PERCENT', 100, 10, 0, NULL, NULL, 1, ?, ?),
            ('FIFTYXAF', 'Reste 50 XAF', 'FIXED', 9950, 10, 0, NULL, NULL, 1, ?, ?)`
        ).bind(now, now, now, now),
      ]);

      const client = new BrowserClient();
      await client.get("/billets/acheter/");

      // Promo fixe laissant 50 FCFA -> rejet 400
      const lowRes = await client.postForm("/billets/acheter/", {
        category_code: "GRAND_PUBLIC",
        quantity: "1",
        buyer_first_name: "Paul",
        buyer_last_name: "BiyaTest",
        buyer_email: "paul.low@example.cm",
        buyer_phone: "677001122",
        promo_code: "FIFTYXAF",
        accepted_terms: "1",
      });
      expect(lowRes.status).toBe(400);
      expect(await lowRes.text()).toContain("au moins 100 FCFA");

      // Promo 100% -> confirmation directe en PAID sans passer par /payments/init
      const freeRes = await client.postForm("/billets/acheter/", {
        category_code: "GRAND_PUBLIC",
        quantity: "1",
        buyer_first_name: "Sarah",
        buyer_last_name: "FreePass",
        buyer_email: "sarah.free@example.cm",
        buyer_phone: "677009988",
        promo_code: "FREE100",
        accepted_terms: "1",
      });
      expect(freeRes.status).toBe(303);
      const loc = freeRes.headers.get("Location") || "";
      expect(loc).toMatch(/^\/billets\/commande\/AJIR-[A-Z0-9]+\/$/);
      const freeRef = loc.split("/")[3]!;

      const freeOrder = await env.DB.prepare("SELECT status, total_amount_xaf FROM orders WHERE reference = ?")
        .bind(freeRef)
        .first<{ status: string; total_amount_xaf: number }>();
      expect(freeOrder?.status).toBe("PAID");
      expect(freeOrder?.total_amount_xaf).toBe(0);
    });

    it("empêche le surbooking sous concurrence (Promise.all sur la dernière place) et garde promo_codes.used_count cohérent", async () => {
      const now = Date.now();
      // Restreindre GRAND_PUBLIC à 1 place et activer un code promo à 5 usages max
      await env.DB.batch([
        env.DB.prepare("UPDATE ticket_categories SET quota = 1 WHERE code = 'GRAND_PUBLIC'"),
        env.DB.prepare(
          `INSERT INTO promo_codes (
            code, description, discount_type, discount_value, max_uses, used_count,
            valid_from, valid_until, is_active, created_at, updated_at
          ) VALUES ('CONC10', 'Test concurrence', 'PERCENT', 10, 5, 0, NULL, NULL, 1, ?, ?)`
        ).bind(now, now),
      ]);

      const results = await Promise.allSettled([
        createPendingOrder(
          env.DB,
          {
            category_code: "GRAND_PUBLIC",
            quantity: 1,
            buyer_first_name: "Acheteur",
            buyer_last_name: "Un",
            buyer_email: "acheteur1@example.cm",
            buyer_phone: "+237690000001",
            promo_code: "CONC10",
            accepted_terms: true,
          },
          now
        ),
        createPendingOrder(
          env.DB,
          {
            category_code: "GRAND_PUBLIC",
            quantity: 1,
            buyer_first_name: "Acheteur",
            buyer_last_name: "Deux",
            buyer_email: "acheteur2@example.cm",
            buyer_phone: "+237690000002",
            promo_code: "CONC10",
            accepted_terms: true,
          },
          now
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const err = (rejected[0] as PromiseRejectedResult).reason;
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe("CATEGORY_QUOTA_EXCEEDED");

      const promoRow = await env.DB.prepare("SELECT used_count FROM promo_codes WHERE code = 'CONC10'")
        .first<{ used_count: number }>();
      expect(promoRow?.used_count).toBe(1);
    });
  });

  // =========================================================================
  // 3. Sécurité Paiements, CSRF & Triggers D1
  // =========================================================================
  describe("3. Sécurité Paiements, CSRF & Triggers D1", () => {
    it("bloque POST /billets/acheter/ sans jeton CSRF (403) et exempte le webhook de CSRF tout en bloquant en mode simulateur", async () => {
      const client = new BrowserClient();

      // Sans jeton CSRF -> 403
      const noCsrfRes = await client.postForm(
        "/billets/acheter/",
        {
          category_code: "GRAND_PUBLIC",
          quantity: "1",
          buyer_first_name: "Test",
          buyer_last_name: "NoCsrf",
          buyer_email: "nocsrf@example.cm",
          buyer_phone: "699112233",
          accepted_terms: "1",
        },
        { csrf: false }
      );
      expect(noCsrfRes.status).toBe(403);
      expect(await noCsrfRes.text()).toContain("CSRF");

      // Webhook CinetPay exempt de CSRF (aucun cookie ni X-CSRF-Token), mais refusé en 403 par le garde simulateur
      const webhookRes = await SELF.fetch(
        new Request(`${BASE_ORIGIN}/payments/webhook/cinetpay`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ merchant_transaction_id: "TX-TEST" }),
        })
      );
      expect(webhookRes.status).toBe(403);
      const webhookJson = (await webhookRes.json()) as { ok: boolean; error: string };
      expect(webhookJson.error).toContain("simulateur est actif");
    });

    it("fail-closed en production : simulateur -> 403 et init sans secrets CinetPay -> 503", async () => {
      const order = await createPendingOrder(env.DB, {
        category_code: "GRAND_PUBLIC",
        quantity: 1,
        buyer_first_name: "Prod",
        buyer_last_name: "Guard",
        buyer_email: "prodguard@example.cm",
        buyer_phone: "+237690123456",
        accepted_terms: true,
      });

      const prodMissingSecretsEnv: AppEnv = {
        ...env,
        ENVIRONMENT: "production",
        CINETPAY_SANDBOX_SIMULATOR: "true",
        CINETPAY_API_KEY: "",
        CINETPAY_API_PASSWORD: "",
      };

      const prodClient = new BrowserClient(async (req) => {
        const { ctx } = createExecCtx();
        return app.fetch(req, prodMissingSecretsEnv, ctx);
      });

      // Autoriser la commande dans la session acheteur via /billets/retrouver/ ou en copiant un signed cookie ?
      // Plus simple : on passe d'abord par checkout sur le même client en simulant une session via createPendingOrder non,
      // mais on peut se connecter en admin ou créer via POST /billets/acheter/ sur prodClient :
      await prodClient.get("/billets/acheter/");
      const buyRes = await prodClient.postForm("/billets/acheter/", {
        category_code: "GRAND_PUBLIC",
        quantity: "1",
        buyer_first_name: "Prod",
        buyer_last_name: "Buyer",
        buyer_email: "prodbuyer@example.cm",
        buyer_phone: "699112233",
        accepted_terms: "1",
      });
      expect(buyRes.status).toBe(303);
      const initLoc = buyRes.headers.get("Location")!;
      const ref = initLoc.split("/")[3]!;
      expect(order.reference).toBeTruthy();

      const simRes = await prodClient.get(`/payments/simulateur/${ref}`);
      expect(simRes.status).toBe(403);

      const initRes = await prodClient.get(`/payments/init/${ref}`);
      expect(initRes.status).toBe(503);
    });

    it("vérifie le webhook CinetPay mocké (rejet si montant différent, succès idempotent si montant exact)", async () => {
      const order = await createPendingOrder(env.DB, {
        category_code: "GRAND_PUBLIC",
        quantity: 2,
        buyer_first_name: "Cinet",
        buyer_last_name: "Webhook",
        buyer_email: "webhook@example.cm",
        buyer_phone: "+237690223344",
        accepted_terms: true,
        attendees: [
          { first_name: "Cinet", last_name: "Webhook" },
          { first_name: "Invité", last_name: "Deux" },
        ],
      });

      const txId = "TX-CINET-990011";
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO payment_transactions (
          order_id, transaction_id, cinetpay_payment_token, cinetpay_transaction_id,
          notify_token, payment_url, channel, amount_xaf, estimated_cinetpay_fee_xaf,
          status, is_sandbox, raw_init_response, raw_check_response, verified_at, created_at, updated_at
        ) VALUES (?, ?, 'tok', 'cp-1', 'notify-sec-123', 'https://checkout.cinetpay.net/pay', 'UNKNOWN', ?, 0, 'INITIATED', 0, '{}', '{}', NULL, ?, ?)`
      )
        .bind(order.id, txId, order.total_amount_xaf, now, now)
        .run();

      const prodCinetEnv: AppEnv = {
        ...env,
        ENVIRONMENT: "production",
        CINETPAY_SANDBOX_SIMULATOR: "false",
        CINETPAY_API_KEY: "test-api-key",
        CINETPAY_API_PASSWORD: "test-api-password",
      };

      let mockedAmount = order.total_amount_xaf - 1000;
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const urlStr = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
        if (urlStr.includes("/v1/oauth/login")) {
          return new Response(
            JSON.stringify({ access_token: "mocked-oauth-token", expires_in: 3600 }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (urlStr.includes(`/v1/payment/${txId}`)) {
          return new Response(
            JSON.stringify({
              status: "SUCCESS",
              code: "100",
              amount: mockedAmount,
              payment_method: "MTN_MOMO",
              merchant_transaction_id: txId,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`Unexpected external fetch in test: ${urlStr}`);
      });

      // 1. Montant falsifié -> rejet 400
      const exec1 = createExecCtx();
      const badAmountRes = await app.fetch(
        new Request(`${BASE_ORIGIN}/payments/webhook/cinetpay`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            merchant_transaction_id: txId,
            notify_token: "notify-sec-123",
          }),
        }),
        prodCinetEnv,
        exec1.ctx
      );
      expect(badAmountRes.status).toBe(400);
      await exec1.waitForAll();

      const stillPending = await env.DB.prepare("SELECT status FROM orders WHERE id = ?")
        .bind(order.id)
        .first<{ status: string }>();
      expect(stillPending?.status).toBe("PENDING");

      // 2. Montant exact -> 200 OK + PAID + 2 billets
      mockedAmount = order.total_amount_xaf;
      const exec2 = createExecCtx();
      const okRes = await app.fetch(
        new Request(`${BASE_ORIGIN}/payments/webhook/cinetpay`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            merchant_transaction_id: txId,
            notify_token: "notify-sec-123",
          }),
        }),
        prodCinetEnv,
        exec2.ctx
      );
      expect(okRes.status).toBe(200);
      expect(await okRes.text()).toBe("OK");
      await exec2.waitForAll();

      const paidRow = await env.DB.prepare("SELECT status FROM orders WHERE id = ?")
        .bind(order.id)
        .first<{ status: string }>();
      expect(paidRow?.status).toBe("PAID");

      // 3. Deuxième appel webhook (idempotence) -> toujours 200 OK et exactement 2 billets
      const exec3 = createExecCtx();
      const replayRes = await app.fetch(
        new Request(`${BASE_ORIGIN}/payments/webhook/cinetpay`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            merchant_transaction_id: txId,
            notify_token: "notify-sec-123",
          }),
        }),
        prodCinetEnv,
        exec3.ctx
      );
      expect(replayRes.status).toBe(200);
      await exec3.waitForAll();

      const ticketCountRow = await env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM tickets WHERE order_id = ?"
      )
        .bind(order.id)
        .first<{ cnt: number }>();
      expect(ticketCountRow?.cnt).toBe(2);
      expect(fetchSpy).toHaveBeenCalled();
    });

    it("applique les triggers D1 (MEDIA max 6, ENTREPRISE_200K max 12, MAX_ADMINS_EXCEEDED au 4e, lists_frozen=1)", async () => {
      const secret = getQrSecret(env);

      // 1. MEDIA max 6 -> 7e échoue avec MEDIA_QUOTA_EXCEEDED
      for (let i = 1; i <= 6; i++) {
        await issueManualTicket(
          env.DB,
          {
            category_code: "NON_PAYANT",
            sub_type: "MEDIA",
            holder_first_name: `Journaliste${i}`,
            holder_last_name: "Presse",
            created_by_id: 1,
          },
          secret
        );
      }
      await expect(
        issueManualTicket(
          env.DB,
          {
            category_code: "NON_PAYANT",
            sub_type: "MEDIA",
            holder_first_name: "Journaliste7",
            holder_last_name: "Presse",
            created_by_id: 1,
          },
          secret
        )
      ).rejects.toMatchObject({ code: "MEDIA_QUOTA_EXCEEDED" });

      // 2. ENTREPRISE_200K plafonné à 12 -> 13e échoue avec ENTERPRISE_200K_QUOTA_EXCEEDED
      for (let i = 1; i <= 12; i++) {
        await issueManualTicket(
          env.DB,
          {
            category_code: "ENTREPRISE_CADRE",
            sub_type: "ENTREPRISE_200K",
            holder_first_name: `Cadre${i}`,
            holder_last_name: "PME",
            holder_organization: `Entreprise ${i}`,
            accounting_stage: "SIGNED",
            created_by_id: 1,
          },
          secret
        );
      }
      await expect(
        issueManualTicket(
          env.DB,
          {
            category_code: "ENTREPRISE_CADRE",
            sub_type: "ENTREPRISE_200K",
            holder_first_name: "Cadre13",
            holder_last_name: "PME",
            created_by_id: 1,
          },
          secret
        )
      ).rejects.toMatchObject({ code: "ENTERPRISE_200K_QUOTA_EXCEEDED" });

      // 3. MAX_ADMINS_EXCEEDED au 4e admin actif (2 seedés + 1 créé = 3, 4e rejeté)
      await createUserWithGovernance(env.DB, {
        username: "admin3",
        password_hash: SEED_PASSWORDS.armel,
        role: "TECH_ADMIN",
      });
      await expect(
        createUserWithGovernance(env.DB, {
          username: "admin4",
          password_hash: SEED_PASSWORDS.armel,
          role: "FINANCE_ADMIN",
        })
      ).rejects.toMatchObject({ code: "MAX_ADMINS_EXCEEDED" });

      // 4. lists_frozen = 1 bloque checkout + émission manuelle + annulation
      const issued = await issueManualTicket(
        env.DB,
        {
          category_code: "NON_PAYANT",
          sub_type: "VIP",
          holder_first_name: "Invité",
          holder_last_name: "Gel",
          created_by_id: 1,
        },
        secret
      );
      await env.DB.prepare("UPDATE site_configuration SET lists_frozen = 1 WHERE id = 1").run();

      await expect(
        createPendingOrder(env.DB, {
          category_code: "GRAND_PUBLIC",
          quantity: 1,
          buyer_first_name: "Test",
          buyer_last_name: "Gel",
          buyer_email: "gel@example.cm",
          buyer_phone: "+237690001122",
          accepted_terms: true,
        })
      ).rejects.toMatchObject({ code: "LISTS_FROZEN" });

      await expect(
        issueManualTicket(
          env.DB,
          {
            category_code: "NON_PAYANT",
            sub_type: "VIP",
            holder_first_name: "Autre",
            holder_last_name: "Gel",
            created_by_id: 1,
          },
          secret
        )
      ).rejects.toMatchObject({ code: "LISTS_FROZEN" });

      await expect(cancelTicket(env.DB, issued.ticket_code)).rejects.toMatchObject({
        code: "LISTS_FROZEN",
      });
    });
  });

  // =========================================================================
  // 4. Back-Office RBAC, TOTP Anti-Replay & Exports
  // =========================================================================
  describe("4. Back-Office RBAC, TOTP Anti-Replay & Exports", () => {
    it("connecte elizabeth (FINANCE_ADMIN) et applique le RBAC strict à armel (TECH_ADMIN -> 403)", async () => {
      const elizabeth = new BrowserClient();
      const loginEliz = await elizabeth.login("elizabeth", "AjirFinance2027!");
      expect(loginEliz.status).toBe(303);
      expect(loginEliz.headers.get("Location")).toBe("/backoffice/");

      const dashEliz = await elizabeth.get("/backoffice/");
      expect(dashEliz.status).toBe(200);
      const dashHtml = await dashEliz.text();
      expect(dashHtml).toContain("75 %");
      expect(dashHtml).toContain("15 %");
      expect(dashHtml).toContain("10 %");

      // Créer un billet à tester pour annulation
      const secret = getQrSecret(env);
      const ticket = await issueManualTicket(
        env.DB,
        {
          category_code: "NON_PAYANT",
          sub_type: "VIP",
          holder_first_name: "Test",
          holder_last_name: "Rbac",
          created_by_id: 1,
        },
        secret
      );

      // Login armel (TECH_ADMIN)
      const armel = new BrowserClient();
      const loginArmel = await armel.login("armel", "AjirTech2027!");
      expect(loginArmel.status).toBe(303);
      expect(loginArmel.headers.get("Location")).toBe("/backoffice/");

      const dashArmel = await armel.get("/backoffice/");
      expect(dashArmel.status).toBe(200);

      // Actions strictement Finance -> 403 pour armel
      const cfgPost = await armel.postForm(
        "/backoffice/config/",
        { action: "update_site_config", sales_open: "1" },
        { csrfViaFormField: true }
      );
      expect(cfgPost.status).toBe(403);

      const cancelPost = await armel.postForm(
        "/backoffice/participants/",
        { action: "cancel_ticket", ticket_code: ticket.ticket_code },
        { csrfViaFormField: true }
      );
      expect(cancelPost.status).toBe(403);

      const createUserPost = await armel.postForm(
        "/backoffice/profil/",
        {
          action: "create_user",
          username: "porte2",
          role: "CHECKIN_OPERATOR",
          password: "OperatorPass2027!",
        },
        { csrfViaFormField: true }
      );
      expect(createUserPost.status).toBe(403);
    });

    it("valide le cycle 2FA TOTP et bloque la réutilisation du même code/step (last_totp_step)", async () => {
      const totpSecret = generateTotpSecret();
      const now = Date.now();
      const currentStep = Math.floor(now / 1000 / 30);
      const prevStep = currentStep - 1;
      const nextStep = currentStep + 1;

      const codePrev = await computeTotpCodeForStep(totpSecret, prevStep);
      const codeCurrent = await computeTotpCodeForStep(totpSecret, currentStep);
      const codeNext = await computeTotpCodeForStep(totpSecret, nextStep);

      // Activer le secret TOTP en cours sur elizabeth et tester enable_2fa via /backoffice/profil/
      await env.DB.prepare(
        "UPDATE users SET totp_secret = ?, is_2fa_enabled = 0, last_totp_step = 0 WHERE username = 'elizabeth'"
      )
        .bind(totpSecret)
        .run();

      const admin = new BrowserClient();
      await admin.login("elizabeth", "AjirFinance2027!");

      // Validation 1 (step = prevStep) -> active la 2FA
      const enableRes = await admin.postForm(
        "/backoffice/profil/",
        { action: "enable_2fa", code: codePrev },
        { csrfViaFormField: true }
      );
      expect(enableRes.status).toBe(303);

      const userAfterEnable = await env.DB.prepare(
        "SELECT is_2fa_enabled, last_totp_step FROM users WHERE username = 'elizabeth'"
      ).first<{ is_2fa_enabled: number; last_totp_step: number }>();
      expect(userAfterEnable?.is_2fa_enabled).toBe(1);
      expect(userAfterEnable?.last_totp_step).toBe(prevStep);

      // Nouvelle connexion -> redirigée vers /backoffice/2fa/
      const admin2 = new BrowserClient();
      const login2 = await admin2.login("elizabeth", "AjirFinance2027!");
      expect(login2.status).toBe(303);
      expect(login2.headers.get("Location")).toBe("/backoffice/2fa/");

      // 1re validation sur /backoffice/2fa/ avec codeCurrent -> succès -> /backoffice/
      const ok2fa = await admin2.postForm(
        "/backoffice/2fa/",
        { code: codeCurrent },
        { csrfViaFormField: true }
      );
      expect(ok2fa.status).toBe(303);
      expect(ok2fa.headers.get("Location")).toBe("/backoffice/");

      // Tentative de replay du MÊME code/step sur une 3e session -> rejeté (401)
      const admin3 = new BrowserClient();
      await admin3.login("elizabeth", "AjirFinance2027!");

      const replay2fa = await admin3.postForm(
        "/backoffice/2fa/",
        { code: codeCurrent },
        { csrfViaFormField: true }
      );
      expect(replay2fa.status).toBe(401);
      expect(await replay2fa.text()).toContain("déjà été utilisé");

      // Code du step suivant (currentStep + 1) -> accepté
      const nextStep2fa = await admin3.postForm(
        "/backoffice/2fa/",
        { code: codeNext },
        { csrfViaFormField: true }
      );
      expect(nextStep2fa.status).toBe(303);
      expect(nextStep2fa.headers.get("Location")).toBe("/backoffice/");
    });

    it("génère les exports CSV (anti-injection formule), XLSX (ZIP PK + 3 feuilles) et PDF liste d'urgence", async () => {
      const secret = getQrSecret(env);
      await issueManualTicket(
        env.DB,
        {
          category_code: "ENTREPRISE_CADRE",
          sub_type: "ENTREPRISE_400K",
          holder_first_name: "=SUM(1+1)",
          holder_last_name: "Événement",
          holder_organization: "+CMD('calc')",
          accounting_stage: "COLLECTED",
          created_by_id: 1,
        },
        secret
      );

      const elizabeth = new BrowserClient();
      await elizabeth.login("elizabeth", "AjirFinance2027!");

      // CSV
      const csvRes = await elizabeth.get("/backoffice/participants/export.csv");
      expect(csvRes.status).toBe(200);
      expect(csvRes.headers.get("Content-Type")).toContain("text/csv");
      const csvRaw = new Uint8Array(await csvRes.arrayBuffer());
      // UTF-8 BOM EF BB BF
      expect(csvRaw[0]).toBe(0xef);
      expect(csvRaw[1]).toBe(0xbb);
      expect(csvRaw[2]).toBe(0xbf);
      const csvText = new TextDecoder().decode(csvRaw);
      expect(csvText).toContain("'=SUM(1+1)");
      expect(csvText).toContain("'+CMD('calc')");

      // XLSX
      const xlsxRes = await elizabeth.get("/backoffice/participants/export.xlsx");
      expect(xlsxRes.status).toBe(200);
      expect(xlsxRes.headers.get("Content-Type")).toBe(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      );
      const xlsxBytes = new Uint8Array(await xlsxRes.arrayBuffer());
      expect(xlsxBytes[0]).toBe(0x50); // 'P'
      expect(xlsxBytes[1]).toBe(0x4b); // 'K'

      const unzipped = unzipSync(xlsxBytes);
      expect(unzipped["[Content_Types].xml"]).toBeDefined();
      expect(unzipped["xl/workbook.xml"]).toBeDefined();
      expect(unzipped["xl/worksheets/sheet1.xml"]).toBeDefined();
      expect(unzipped["xl/worksheets/sheet2.xml"]).toBeDefined();
      expect(unzipped["xl/worksheets/sheet3.xml"]).toBeDefined();

      const workbookXml = strFromU8(unzipped["xl/workbook.xml"]);
      expect(workbookXml).toContain('name="Synthèse"');
      expect(workbookXml).toContain('name="Participants"');
      expect(workbookXml).toContain('name="Finances"');

      const sheet1Xml = strFromU8(unzipped["xl/worksheets/sheet1.xml"]);
      expect(sheet1Xml).toContain("75 %");
      expect(sheet1Xml).toContain("15 %");
      expect(sheet1Xml).toContain("10 %");

      const sheet2Xml = strFromU8(unzipped["xl/worksheets/sheet2.xml"]);
      expect(sheet2Xml).toContain("&apos;=SUM(1+1)");

      // PDF Liste de secours / urgence (routes disponibles : /backoffice/participants/liste-urgence.pdf & /backoffice/exports/secours-pdf/)
      const pdfRes = await elizabeth.get("/backoffice/participants/liste-urgence.pdf");
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("Content-Type")).toBe("application/pdf");
      const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
      expect(new TextDecoder().decode(pdfBytes.slice(0, 7))).toBe("%PDF-1.");

      const pdfAliasRes = await elizabeth.get("/backoffice/exports/secours-pdf/");
      expect(pdfAliasRes.status).toBe(200);
      expect(pdfAliasRes.headers.get("Content-Type")).toBe("application/pdf");
    });
  });

  // =========================================================================
  // 5. Check-in PWA, Hors-ligne & Cron scheduled()
  // =========================================================================
  describe("5. Check-in PWA, Hors-ligne & Cron scheduled()", () => {
    it("sert /checkin/sw.js et /checkin/manifest.webmanifest publiquement sans login", async () => {
      const anon = new BrowserClient();

      const swRes = await anon.get("/checkin/sw.js");
      expect(swRes.status).toBe(200);
      expect(swRes.headers.get("Service-Worker-Allowed")).toBe("/checkin/");
      expect(swRes.headers.get("Content-Type")).toContain("javascript");

      const manifestRes = await anon.get("/checkin/manifest.webmanifest");
      expect(manifestRes.status).toBe(200);
      const manifest = (await manifestRes.json()) as { start_url: string; scope: string };
      expect(manifest.start_url).toBe("/checkin/");
      expect(manifest.scope).toBe("/checkin/");

      // Route protégée sans login -> redirection login
      const protectedRes = await anon.get("/checkin/");
      expect(protectedRes.status).toBe(302);
      expect(protectedRes.headers.get("Location")).toBe("/backoffice/login/");
    });

    it("gère l'opérateur accueil, scan VALID/DUPLICATE/INVALID, offline-bundle et sync-offline avec conflits", async () => {
      const secret = getQrSecret(env);
      const t1 = await issueManualTicket(
        env.DB,
        {
          category_code: "GRAND_PUBLIC",
          sub_type: "STANDARD",
          holder_first_name: "Brice",
          holder_last_name: "ScanUn",
          created_by_id: 1,
        },
        secret
      );
      const t2 = await issueManualTicket(
        env.DB,
        {
          category_code: "UNIVERSITE",
          sub_type: "STANDARD",
          holder_first_name: "Nadège",
          holder_last_name: "ScanDeux",
          holder_organization: "Université de Douala",
          created_by_id: 1,
        },
        secret
      );

      const accueil = new BrowserClient();
      const loginRes = await accueil.login("accueil", "AjirScan2027!");
      expect(loginRes.status).toBe(303);
      expect(loginRes.headers.get("Location")).toBe("/checkin/");

      const checkinGet = await accueil.get("/checkin/");
      expect(checkinGet.status).toBe(200);

      // Accès back-office bloqué pour CHECKIN_OPERATOR (GET redirige vers /checkin/, POST config -> 403)
      const boGet = await accueil.get("/backoffice/");
      expect(boGet.status).toBe(302);
      expect(boGet.headers.get("Location")).toBe("/checkin/");
      const boPost = await accueil.postForm(
        "/backoffice/config/",
        { action: "update_site_config" },
        { csrfViaFormField: true }
      );
      expect(boPost.status).toBe(403);

      // Offline bundle
      const bundleRes = await accueil.get("/checkin/offline-bundle");
      expect(bundleRes.status).toBe(200);
      const bundle = (await bundleRes.json()) as {
        ok: boolean;
        tickets: Array<{ ticket_code: string; qr_url: string; qr_payload: string; qr_signature: string }>;
      };
      expect(bundle.ok).toBe(true);
      const b1 = bundle.tickets.find((item) => item.ticket_code === t1.ticket_code);
      expect(b1).toBeDefined();
      expect(b1!.qr_payload).toBe(`AJIR27:${t1.ticket_uuid}:${t1.qr_signature}`);
      expect(b1!.qr_url).toContain(`/billets/pass/${t1.ticket_code}/?sig=${t1.qr_signature}`);

      // 1er scan t1 -> VALID
      const scan1 = await accueil.postJson("/checkin/verify", { code: b1!.qr_payload });
      expect(scan1.status).toBe(200);
      expect((await scan1.json() as { result: string }).result).toBe("VALID");

      // 2e scan t1 -> DUPLICATE
      const scan2 = await accueil.postJson("/checkin/verify", { code: b1!.qr_url });
      expect(scan2.status).toBe(200);
      expect((await scan2.json() as { result: string }).result).toBe("DUPLICATE");

      // Signature falsifiée -> INVALID
      const badSig = await signTicketPayload(crypto.randomUUID(), "GRAND_PUBLIC", "wrong-secret");
      const scanInvalid = await accueil.postJson("/checkin/verify", {
        code: `AJIR27:${t2.ticket_uuid}:${badSig}`,
      });
      expect(scanInvalid.status).toBe(200);
      expect((await scanInvalid.json() as { result: string }).result).toBe("INVALID");

      // sync-offline : t2 (VALID -> synced) + t1 (déjà USED -> conflict)
      const syncRes = await accueil.postJson("/checkin/sync-offline", {
        scans: [
          { ticket_code: t2.ticket_code, scanned_at: Date.now() },
          { ticket_code: t1.ticket_code, scanned_at: Date.now() },
        ],
      });
      expect(syncRes.status).toBe(200);
      const syncJson = (await syncRes.json()) as {
        ok: boolean;
        synced: number;
        conflicts: number;
        invalid: number;
        conflict_details?: Array<{ ticket_code: string; scanned_at: number | null }>;
      };
      expect(syncJson.ok).toBe(true);
      expect(syncJson.synced).toBe(1);
      expect(syncJson.conflicts).toBe(1);
      expect(syncJson.conflict_details?.some((c) => c.ticket_code === t1.ticket_code)).toBe(true);
    });

    it("exécute le cron scheduled() : expire les commandes dépassées, rembourse les promos et purge sessions/rate_limits/kv_cache", async () => {
      const now = Date.now();
      const past = now - 60_000;

      // Activer ETOO puis créer une commande expirée (expires_at dans le passé)
      await env.DB.prepare("UPDATE promo_codes SET is_active = 1, used_count = 1 WHERE code = 'ETOO'").run();
      const promo = await env.DB.prepare("SELECT id FROM promo_codes WHERE code = 'ETOO'").first<{ id: number }>();
      const cat = await env.DB.prepare("SELECT id FROM ticket_categories WHERE code = 'GRAND_PUBLIC'").first<{ id: number }>();

      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO orders (
            reference, category_id, quantity, buyer_first_name, buyer_last_name,
            buyer_email, buyer_phone, accepted_terms, promo_code_id,
            gross_amount_xaf, discount_amount_xaf, buyer_fee_xaf, total_amount_xaf,
            status, expires_at, created_at, updated_at
          ) VALUES ('AJIR-EXPIRED1', ?, 1, 'Exp', 'Test', 'exp@example.cm', '+237690000099', 1, ?, 10000, 1000, 0, 9000, 'PENDING', ?, ?, ?)`
        ).bind(cat!.id, promo!.id, past, past - 900_000, past),
        env.DB.prepare(
          `INSERT INTO sessions (id, user_id, otp_verified, expires_at, created_at, updated_at)
           VALUES ('expired-sess-1', 1, 1, ?, ?, ?)`
        ).bind(past, past, past),
        env.DB.prepare(
          `INSERT INTO rate_limits (key, count, reset_at) VALUES ('expired-rl:1.2.3.4', 5, ?)`
        ).bind(past),
        env.DB.prepare(
          `INSERT INTO kv_cache (key, value, expires_at) VALUES ('expired-kv', 'val', ?)`
        ).bind(past),
      ]);

      const { ctx, waitForAll } = createExecCtx();
      await worker.scheduled({} as ScheduledController, env, ctx);
      await waitForAll();

      const expOrder = await env.DB.prepare("SELECT status FROM orders WHERE reference = 'AJIR-EXPIRED1'")
        .first<{ status: string }>();
      expect(expOrder?.status).toBe("EXPIRED");

      const promoAfter = await env.DB.prepare("SELECT used_count FROM promo_codes WHERE code = 'ETOO'")
        .first<{ used_count: number }>();
      expect(promoAfter?.used_count).toBe(0);

      const sessAfter = await env.DB.prepare("SELECT id FROM sessions WHERE id = 'expired-sess-1'").first();
      expect(sessAfter).toBeNull();

      const rlAfter = await env.DB.prepare("SELECT key FROM rate_limits WHERE key = 'expired-rl:1.2.3.4'").first();
      expect(rlAfter).toBeNull();

      const kvAfter = await env.DB.prepare("SELECT key FROM kv_cache WHERE key = 'expired-kv'").first();
      expect(kvAfter).toBeNull();
    });

    it("gère le formulaire public d'adhésion AJIR (/rejoindre/ & /adhesion/), le suivi Back-Office et l'export CSV protégé", async () => {
      const client = new BrowserClient();

      // 1. GET /rejoindre/ et /adhesion/ : 200, charte éditoriale respectée, zéro emoji ni mot interdit
      const joinGet = await client.get("/rejoindre/");
      expect(joinGet.status).toBe(200);
      const joinHtml = await joinGet.text();
      const joinText = stripHtmlTags(joinHtml);
      expect(joinText).toContain("Rejoindre l'Alliance AJIR Cameroun");
      expect(joinText).toContain("Adhésion au mouvement AJIR");
      expect(joinText).toContain("Arrête d'attendre. AJIR.");
      expect(joinText).not.toMatch(EMOJI_REGEX);
      expect(joinText).not.toMatch(FORBIDDEN_WORDS_REGEX);
      expect(joinHtml).not.toContain("remaining_seats");

      const aliasGet = await client.get("/adhesion/");
      expect(aliasGet.status).toBe(200);

      // 2. POST sans CSRF -> 403
      const noCsrf = await client.postForm(
        "/rejoindre/",
        {
          first_name: "Test",
          last_name: "Csrf",
          email: "nocsrf@example.cm",
        },
        { csrf: false }
      );
      expect(noCsrf.status).toBe(403);

      // 3. Honeypot rempli -> 303 silencieux sans insertion en base
      const botRes = await client.postForm(
        "/rejoindre/",
        {
          website: "https://spam.example",
          first_name: "Bot",
          last_name: "Spam",
          email: "bot@example.cm",
        },
        { csrfViaFormField: true }
      );
      expect(botRes.status).toBe(303);
      const botCount = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM membership_applications")
        .first<{ cnt: number }>();
      expect(botCount?.cnt).toBe(0);

      // 4. Formulaire incomplet (motivation trop courte, charte non cochée) -> 400
      const invalidRes = await client.postForm(
        "/rejoindre/",
        {
          first_name: "Amina",
          last_name: "Tchoumi",
          email: "amina.tchoumi@example.cm",
          phone: "690112233",
          age_bracket: "25-30",
          residence_zone: "CAMEROUN",
          city_country: "Douala, Cameroun",
          profile_type: "ENTREPRENEUR",
          engagement_type: "MEMBRE_ADHERENT",
          desired_grade: "BATISSEUR",
          motivation: "Trop court",
        },
        { csrfViaFormField: true }
      );
      expect(invalidRes.status).toBe(400);
      const invalidHtml = await invalidRes.text();
      expect(invalidHtml).toContain("au moins 20 caractères");
      expect(invalidHtml).toContain("adhérer aux valeurs");

      // 5. Soumission valide avec préfixe formule dans organization_sector pour tester l'export CSV
      const validRes = await client.postForm(
        "/rejoindre/",
        {
          first_name: "Amina",
          last_name: "Tchoumi",
          email: "amina.tchoumi@example.cm",
          phone: "690112233",
          age_bracket: "25-30",
          residence_zone: "CAMEROUN",
          city_country: "Douala, Cameroun",
          profile_type: "ENTREPRENEUR",
          organization_sector: "=SUM(A1:A2) PME Logistique",
          linkedin_url: "linkedin.com/in/amina-tchoumi",
          engagement_type: "BENEVOLE_POLE",
          desired_grade: "BATISSEUR",
          interests: "Formation",
          preferred_pole: "Pôle 3 — Communication, Digital et Influence",
          motivation:
            "Je souhaite intégrer le mouvement AJIR Cameroun pour renforcer ma discipline financière, structurer mon entreprise et m'engager bénévolement dans le Pôle Communication.",
          referral_source: "Recommandation d'un membre AJIR",
          accepted_charter: "1",
        },
        { csrfViaFormField: true }
      );
      expect(validRes.status).toBe(200);
      const confirmHtml = await validRes.text();
      expect(stripHtmlTags(confirmHtml)).toContain("Candidature d'adhésion enregistrée");
      const refMatch = confirmHtml.match(/AJIR-ADH-[0-9A-F]{12}/);
      expect(refMatch).not.toBeNull();
      const ref = refMatch![0];

      // Vérifier la persistance D1 et la normalisation téléphone
      const stored = await env.DB.prepare(
        "SELECT * FROM membership_applications WHERE reference = ?"
      )
        .bind(ref)
        .first<{
          id: number;
          reference: string;
          phone: string;
          linkedin_url: string;
          status: string;
          desired_grade: string;
        }>();
      expect(stored).not.toBeNull();
      expect(stored?.phone).toBe("+237690112233");
      expect(stored?.linkedin_url).toBe("https://linkedin.com/in/amina-tchoumi");
      expect(stored?.status).toBe("NEW");
      expect(stored?.desired_grade).toBe("BATISSEUR");

      expect(await waitForAuditAction("MEMBERSHIP_APPLICATION_SUBMITTED", ref)).toBe(true);

      // 6. Back-Office /backoffice/adhesions/ (authentification requise)
      const unauthBo = await client.get("/backoffice/adhesions/");
      expect(unauthBo.status).toBe(302);
      expect(unauthBo.headers.get("Location")).toContain("/backoffice/login/");

      const armel = new BrowserClient();
      const loginRes = await armel.login("armel", "AjirTech2027!");
      expect(loginRes.status).toBe(303);

      const boListRes = await armel.get("/backoffice/adhesions/");
      expect(boListRes.status).toBe(200);
      const boListHtml = await boListRes.text();
      expect(boListHtml).toContain(ref);
      expect(boListHtml).toContain("Amina Tchoumi");
      expect(boListHtml).toContain("/rejoindre/");

      // 7. Mise à jour du statut -> APPROVED + note interne
      const updateRes = await armel.postForm(
        "/backoffice/adhesions/",
        {
          application_id: String(stored!.id),
          status: "APPROVED",
          admin_notes: "Entretien validé — orientée Pôle 3.",
        },
        { csrfViaFormField: true }
      );
      expect(updateRes.status).toBe(303);
      expect(updateRes.headers.get("Location")).toBe("/backoffice/adhesions/");

      const updatedRow = await env.DB.prepare(
        "SELECT status, admin_notes, reviewed_by_id FROM membership_applications WHERE id = ?"
      )
        .bind(stored!.id)
        .first<{ status: string; admin_notes: string; reviewed_by_id: number | null }>();
      expect(updatedRow?.status).toBe("APPROVED");
      expect(updatedRow?.admin_notes).toBe("Entretien validé — orientée Pôle 3.");
      expect(updatedRow?.reviewed_by_id).not.toBeNull();

      expect(await waitForAuditAction("MEMBERSHIP_APPLICATION_UPDATED", ref)).toBe(true);

      // 8. Export CSV (UTF-8 BOM + neutralisation injection de formules)
      const csvRes = await armel.get("/backoffice/adhesions/export.csv");
      expect(csvRes.status).toBe(200);
      expect(csvRes.headers.get("Content-Type")).toContain("text/csv");
      const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
      expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
      const csvText = new TextDecoder("utf-8").decode(csvBytes);
      expect(csvText).toContain(ref);
      expect(csvText).toContain("Acceptée");
      expect(csvText).toContain("'=SUM(A1:A2) PME Logistique");
    });

    it("ferme le simulateur en mode fail-closed et rejette les secrets manquants, faibles ou partagés", async () => {
      // 1. Liste blanche stricte du simulateur
      expect(isSimulatorActive({ ...env, ENVIRONMENT: "", CINETPAY_SANDBOX_SIMULATOR: "true" })).toBe(false);
      expect(isSimulatorActive({ ...env, ENVIRONMENT: "staging", CINETPAY_SANDBOX_SIMULATOR: "true" })).toBe(false);
      expect(isSimulatorActive({ ...env, ENVIRONMENT: "production", CINETPAY_SANDBOX_SIMULATOR: "true" })).toBe(false);
      expect(isSimulatorActive({ ...env, ENVIRONMENT: "development", CINETPAY_SANDBOX_SIMULATOR: "false" })).toBe(false);
      expect(isSimulatorActive({ ...env, ENVIRONMENT: "development", CINETPAY_SANDBOX_SIMULATOR: "true" })).toBe(true);
      expect(isSimulatorActive({ ...env, ENVIRONMENT: "test", CINETPAY_SANDBOX_SIMULATOR: "true" })).toBe(true);

      // 2. Fail-closed si secret manquant, trop court ou identique
      const badEnvConfigs: AppEnv[] = [
        { ...env, ENVIRONMENT: "production", SESSION_SECRET: "" },
        { ...env, ENVIRONMENT: "production", QR_SIGNING_SECRET: "short" },
        { ...env, ENVIRONMENT: "production", DOWNLOAD_SIGNING_SECRET: "change-me-secret-minimum-32-chars-00" },
        {
          ...env,
          ENVIRONMENT: "production",
          QR_SIGNING_SECRET: env.SESSION_SECRET,
        },
      ];

      for (const badEnv of badEnvConfigs) {
        const { ctx } = createExecCtx();
        const res = await app.fetch(
          new Request(`${BASE_ORIGIN}/`, { headers: { Accept: "text/html" } }),
          badEnv,
          ctx
        );
        expect(res.status).toBe(500);
      }

      // 3. Un lien de téléchargement signé avec QR_SIGNING_SECRET (au lieu de DOWNLOAD_SIGNING_SECRET) doit échouer
      const qrSecretOnly = getQrSecret(env);
      const forgedWithQrSecret = await buildSignedDownloadUrl(
        BASE_ORIGIN,
        "/billets/commande/AJIR-112233445566/pdf",
        "AJIR-112233445566",
        qrSecretOnly
      );
      const client = new BrowserClient();
      const rejectRes = await client.get(forgedWithQrSecret);
      expect(rejectRes.status).toBe(403);
    });

    it("impose REQUIRE_ADMIN_2FA=true aux administrateurs Back-Office tout en laissant l'opérateur accueil accéder au scan", async () => {
      const env2fa: AppEnv = {
        ...env,
        REQUIRE_ADMIN_2FA: "true",
      };
      const makeFetcher = (customEnv: AppEnv) => async (req: Request) => {
        const { ctx } = createExecCtx();
        return app.fetch(req, customEnv, ctx);
      };

      // Admin TECH_ADMIN sans 2FA configurée -> redirigé vers /backoffice/2fa/ + clé générée + QR SVG
      const armel = new BrowserClient(makeFetcher(env2fa));
      const loginArmel = await armel.login("armel", "AjirTech2027!");
      expect(loginArmel.status).toBe(303);
      expect(loginArmel.headers.get("Location")).toBe("/backoffice/2fa/");

      const page2fa = await armel.get("/backoffice/2fa/");
      expect(page2fa.status).toBe(200);
      const html2fa = await page2fa.text();
      expect(html2fa).toContain("<svg");

      // Accès direct backoffice bloqué tant que TOTP non validé
      const blockedBo = await armel.get("/backoffice/");
      expect(blockedBo.status).toBe(302);
      expect(blockedBo.headers.get("Location")).toBe("/backoffice/2fa/");

      // Opérateur accueil exempté tant qu'il n'active pas lui-même la 2FA
      const accueil = new BrowserClient(makeFetcher(env2fa));
      const loginAccueil = await accueil.login("accueil", "AjirScan2027!");
      expect(loginAccueil.status).toBe(303);
      expect(loginAccueil.headers.get("Location")).toBe("/checkin/");
    });

    it("applique des nonces CSP uniques par requête sans unsafe-inline dans script-src ni gestionnaires inline", async () => {
      const client = new BrowserClient();
      const nonces = new Set<string>();

      const assertStrictCspPage = async (urlPath: string) => {
        const res = await client.get(urlPath);
        expect(res.status).toBe(200);
        const csp = res.headers.get("Content-Security-Policy") || "";
        const scriptSrcMatch = csp.match(/script-src\s+([^;]+)/i);
        expect(scriptSrcMatch).not.toBeNull();
        const scriptSrc = scriptSrcMatch![1];
        expect(scriptSrc).not.toContain("'unsafe-inline'");

        const nonceMatch = scriptSrc.match(/'nonce-([^']+)'/);
        expect(nonceMatch).not.toBeNull();
        const nonce = nonceMatch![1];
        expect(nonce.length).toBeGreaterThanOrEqual(16);
        nonces.add(nonce);

        const html = await res.text();
        expect(html).not.toMatch(/\son(?:click|change|submit|input|load|error|keyup|keydown)=/i);

        const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
        let match: RegExpExecArray | null;
        while ((match = scriptRegex.exec(html)) !== null) {
          const attrs = match[1] || "";
          const body = (match[2] || "").trim();
          if (body.length > 0 && !/\bsrc\s*=/i.test(attrs)) {
            expect(attrs).toContain(`nonce="${nonce}"`);
          }
        }
      };

      await assertStrictCspPage("/");
      await assertStrictCspPage("/rejoindre/");
      await assertStrictCspPage("/billets/acheter/");

      const armel = new BrowserClient();
      await armel.login("armel", "AjirTech2027!");
      for (const boPath of [
        "/backoffice/",
        "/backoffice/participants/",
        "/backoffice/profil/",
        "/backoffice/adhesions/",
      ]) {
        const res = await armel.get(boPath);
        expect(res.status).toBe(200);
        const csp = res.headers.get("Content-Security-Policy") || "";
        const scriptSrc = csp.match(/script-src\s+([^;]+)/i)?.[1] || "";
        expect(scriptSrc).not.toContain("'unsafe-inline'");
        const nonce = scriptSrc.match(/'nonce-([^']+)'/)?.[1] || "";
        expect(nonce.length).toBeGreaterThanOrEqual(16);
        nonces.add(nonce);
        const html = await res.text();
        expect(html).not.toMatch(/\son(?:click|change|submit|input|load|error|keyup|keydown)=/i);
        const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
        let match: RegExpExecArray | null;
        while ((match = scriptRegex.exec(html)) !== null) {
          const attrs = match[1] || "";
          const body = (match[2] || "").trim();
          if (body.length > 0 && !/\bsrc\s*=/i.test(attrs)) {
            expect(attrs).toContain(`nonce="${nonce}"`);
          }
        }
      }

      // Chaque réponse HTML doit recevoir un nonce distinct
      expect(nonces.size).toBe(7);
    });

    it("verrouille un compte après 5 échecs de connexion multi-IP et limite le scan public /billets/pass/", async () => {
      // 1. Verrouillage par compte armel même avec des IP différentes (CF-Connecting-IP rotatifs)
      for (let attempt = 1; attempt <= 5; attempt++) {
        const attacker = new BrowserClient();
        const failRes = await attacker.postForm(
          "/backoffice/login/",
          { username: "armel", password: `WrongPassword${attempt}!` },
          {
            csrfViaFormField: true,
            headers: { "CF-Connecting-IP": `203.0.113.${attempt}` },
          }
        );
        expect(failRes.status).toBe(401);
      }

      // 6e tentative sur armel depuis une nouvelle IP -> 429 LOGIN_LOCKED
      const attacker6 = new BrowserClient();
      const lockedRes = await attacker6.postForm(
        "/backoffice/login/",
        { username: "armel", password: "AjirTech2027!" },
        {
          csrfViaFormField: true,
          headers: { "CF-Connecting-IP": "203.0.113.99" },
        }
      );
      expect(lockedRes.status).toBe(429);
      expect(await lockedRes.text()).toContain("Trop de tentatives échouées sur ce compte");
      expect(await waitForAuditAction("LOGIN_LOCKED", "armel")).toBe(true);

      // Utilisateur inexistant : exécute sans fuite et retourne 401 générique
      const unknownClient = new BrowserClient();
      const unknownRes = await unknownClient.postForm(
        "/backoffice/login/",
        { username: "ghost_admin", password: "SomePassword123!" },
        { csrfViaFormField: true }
      );
      expect(unknownRes.status).toBe(401);

      // 2. Rate limiting dédié sur GET /billets/pass/:code (max 30 / 60s)
      const passClient = new BrowserClient();
      for (let i = 0; i < 30; i++) {
        const res = await passClient.get("/billets/pass/AJ-G-00001111/?sig=0000000000000000", {
          "CF-Connecting-IP": "198.51.100.77",
        });
        expect(res.status).toBe(200);
      }
      const blockedPass = await passClient.get(
        "/billets/pass/AJ-G-00001111/?sig=0000000000000000",
        { "CF-Connecting-IP": "198.51.100.77" }
      );
      expect(blockedPass.status).toBe(429);
    });
  });
});
