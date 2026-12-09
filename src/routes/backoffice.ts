/**
 * Back-Office Hono routes for AJIR Cameroun 2027:
 * - GET/POST /backoffice/login & /backoffice/2fa & POST /backoffice/logout
 * - GET /backoffice (dashboard, KPIs, 75/15/10 allocation, 10-day Africa/Douala SVG chart)
 * - GET/POST /backoffice/participants (filter, paginate, manual issue, Finance-only cancel/stage)
 * - Exports: CSV, OOXML XLSX, Emergency Master List PDF, Individual Badge PDF, Email preview
 * - GET /backoffice/offres (400-seat compartment & 3 enterprise package overview)
 * - GET/POST /backoffice/config (strict requireFinance on POST)
 * - GET /backoffice/aide-faq & /backoffice/aide (guide + launch_subscribers)
 * - GET/POST /backoffice/profil (password change + session purge, TOTP 2FA SVG, Finance-only user governance)
 */
import { Hono } from "hono";
import QRCode from "qrcode";
import { EVENT_META } from "../data/event";
import {
  canAccessBackoffice,
  canAccessCheckin,
  canAccessFinance,
  clearAdminSessionCookie,
  getClientIp,
  getQrSecret,
  is2faRequiredForUser,
  markAdminSessionOtpVerified,
  rateLimit,
  rateLimitByKey,
  requireBackoffice,
  requireFinance,
  setAdminSessionCookie,
  setFlash,
} from "../lib/auth";
import {
  buildTotpUri,
  DUMMY_PASSWORD_HASH,
  generateTotpSecret,
  hashPassword,
  verifyPassword,
  verifyTotp,
} from "../lib/crypto";
import {
  AppError,
  cancelTicket,
  createUserWithGovernance,
  expireStaleOrders,
  getBackofficeNotifications,
  getCategoryWithStats,
  getSiteConfig,
  getTicketByCode,
  issueManualTicket,
  listAdminAndCheckinUsers,
  logAudit,
  toPublicUser,
  updateAccountingStage,
  updateSiteConfig,
} from "../lib/db";
import { sendTicketsEmail } from "../lib/email";
import {
  exportCsvParticipants,
  exportXlsxWorkbook,
  type FinanceOrderExportRow,
} from "../lib/excel";
import { doualaDateKey } from "../lib/format";
import {
  ALLOWED_ENGAGEMENT_TYPES,
  ALLOWED_GRADES,
  ALLOWED_STATUSES,
  exportCsvMemberships,
  MEMBERSHIP_STATUS_LABELS,
} from "../lib/membership";
import { buildEmergencyMasterListPdf, buildTicketsPdf } from "../lib/pdf-badge";
import { computeEstimatedFee } from "../lib/pricing";
import {
  render2faView,
  renderConfigView,
  renderDashboardView,
  renderEmailPreviewView,
  renderHelpFaqView,
  renderLoginView,
  renderOffersView,
  renderParticipantsView,
  renderProfileView,
  type ChannelBreakdownItem,
  type DailyChartPoint,
  type DashboardKpis,
  type ParticipantFilters,
  type RecentOrderItem,
} from "../views/backoffice-views";
import { renderBackofficeLayout, renderMinimalLayout } from "../views/layout";
import { renderBackofficeMembershipsView } from "../views/membership";
import type {
  AccountingStage,
  AppContext,
  AppEnv,
  AppVariables,
  AuditLogRecord,
  DiscountType,
  LaunchSubscriberRecord,
  MembershipApplicationRecord,
  MembershipStatus,
  PaymentChannel,
  PromoCodeRecord,
  SiteConfigRecord,
  TicketCategoryCode,
  TicketCategoryRecord,
  TicketStatus,
  TicketSubType,
  TicketWithCategory,
  UserRecord,
  UserRole,
} from "../types";

export const backofficeRoutes = new Hono<{
  Bindings: AppEnv;
  Variables: AppVariables;
}>();

function runInBackground(c: AppContext, task: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    void task.catch((err) => {
      console.error("Backoffice background task error:", err instanceof Error ? err.message : String(err));
    });
  }
}

function wantsJson(c: AppContext): boolean {
  const accept = (c.req.header("Accept") || "").toLowerCase();
  const ct = (c.req.header("Content-Type") || "").toLowerCase();
  return accept.includes("application/json") || ct.includes("application/json");
}

function strField(form: FormData, key: string, maxLen = 400): string {
  const raw = form.get(key);
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, maxLen);
}

async function resolveSiteConfig(c: AppContext): Promise<SiteConfigRecord> {
  return c.get("siteConfig") ?? (await getSiteConfig(c.env.DB));
}

function handleAppError(
  c: AppContext,
  err: unknown,
  redirectPath: string
): Promise<Response> | Response {
  if (err instanceof AppError) {
    if (wantsJson(c)) {
      return c.json({ ok: false, code: err.code, error: err.message }, err.statusCode as 400 | 403 | 404 | 409 | 500);
    }
    return setFlash(c, "error", err.message).then(() => c.redirect(redirectPath, 303));
  }
  throw err;
}

// ---------------------------------------------------------------------------
// GET / POST /backoffice/login
// ---------------------------------------------------------------------------
async function handleLoginGet(c: AppContext) {
  const sess = c.get("adminSession");
  if (sess) {
    if (is2faRequiredForUser(c.env, sess.user) && !sess.otp_verified) {
      return c.redirect("/backoffice/2fa/", 303);
    }
    if (canAccessBackoffice(sess.user)) {
      return c.redirect("/backoffice/", 303);
    }
    if (canAccessCheckin(sess.user)) {
      return c.redirect("/checkin/", 303);
    }
  }

  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;
  const html = renderMinimalLayout({
    title: `Connexion Back-Office · ${EVENT_META.brandName}`,
    description: "Authentification sécurisée Back-Office et Opérateurs Accueil AJIR Cameroun 2027.",
    content: renderLoginView({ csrfToken }),
    csrfToken,
    cspNonce: c.get("cspNonce"),
    flash,
  });
  return c.html(html);
}

interface LoginLockoutState {
  attempts: number;
  lockedUntil: number;
}

function computeLockoutBackoffMs(attempts: number): number {
  if (attempts < 5) return 0;
  if (attempts === 5) return 60_000;
  if (attempts === 6) return 300_000;
  if (attempts === 7) return 900_000;
  return 1_800_000;
}

async function readLoginLockout(
  db: D1Database,
  username: string,
  nowMs: number
): Promise<LoginLockoutState> {
  if (!username) return { attempts: 0, lockedUntil: 0 };
  const row = await db
    .prepare("SELECT value, expires_at FROM kv_cache WHERE key = ?")
    .bind(`login_lockout:${username}`)
    .first<{ value: string; expires_at: number | null }>();
  if (!row || (row.expires_at !== null && row.expires_at <= nowMs)) {
    return { attempts: 0, lockedUntil: 0 };
  }
  try {
    const parsed = JSON.parse(row.value) as Partial<LoginLockoutState>;
    return {
      attempts: typeof parsed.attempts === "number" ? parsed.attempts : 0,
      lockedUntil: typeof parsed.lockedUntil === "number" ? parsed.lockedUntil : 0,
    };
  } catch {
    return { attempts: 0, lockedUntil: 0 };
  }
}

async function handleLoginPost(c: AppContext) {
  const rl = await rateLimit(c, "login", 10, 60);
  const csrfToken = c.get("csrfToken") ?? "";

  if (!rl.allowed) {
    const html = renderMinimalLayout({
      title: `Connexion Back-Office · ${EVENT_META.brandName}`,
      content: renderLoginView({
        csrfToken,
        error: "Trop de tentatives de connexion. Merci de patienter une minute.",
      }),
      csrfToken,
      cspNonce: c.get("cspNonce"),
    });
    return c.html(html, 429);
  }

  const form = await c.req.formData();
  const username = strField(form, "username", 80).toLowerCase();
  const password = typeof form.get("password") === "string" ? String(form.get("password")) : "";
  const nowMs = Date.now();

  const lockState = await readLoginLockout(c.env.DB, username, nowMs);
  if (username && lockState.lockedUntil > nowMs) {
    await logAudit(c.env.DB, {
      actorId: null,
      action: "LOGIN_LOCKED",
      targetType: "user",
      targetId: username,
      details: { attempts: lockState.attempts, locked_until: lockState.lockedUntil },
      ipAddress: getClientIp(c),
      nowMs,
    });

    const html = renderMinimalLayout({
      title: `Connexion Back-Office · ${EVENT_META.brandName}`,
      content: renderLoginView({
        csrfToken,
        username,
        error: "Trop de tentatives échouées sur ce compte. Merci de patienter avant de réessayer.",
      }),
      csrfToken,
      cspNonce: c.get("cspNonce"),
    });
    return c.html(html, 429);
  }

  const user = username
    ? await c.env.DB.prepare("SELECT * FROM users WHERE username = ?")
        .bind(username)
        .first<UserRecord>()
    : null;

  // Constant-work PBKDF2 check even on unknown or inactive username to prevent timing enumeration
  const hashToVerify =
    user && user.is_active === 1 ? user.password_hash : DUMMY_PASSWORD_HASH;
  const verified = await verifyPassword(password || "invalid-empty-password", hashToVerify);
  const passwordOk = Boolean(user && user.is_active === 1 && verified);

  if (!user || !passwordOk) {
    if (username) {
      const nextAttempts = lockState.attempts + 1;
      const backoffMs = computeLockoutBackoffMs(nextAttempts);
      const lockedUntil = backoffMs > 0 ? nowMs + backoffMs : 0;
      const expiresAt = Math.max(lockedUntil, nowMs + 1_800_000);
      await c.env.DB.prepare(
        `INSERT INTO kv_cache (key, value, expires_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           expires_at = excluded.expires_at`
      )
        .bind(
          `login_lockout:${username}`,
          JSON.stringify({ attempts: nextAttempts, lockedUntil }),
          expiresAt
        )
        .run();
    }

    await logAudit(c.env.DB, {
      actorId: user?.id ?? null,
      action: "LOGIN_FAILED",
      targetType: "user",
      targetId: username || "inconnu",
      details: { reason: !user ? "unknown_user" : user.is_active !== 1 ? "inactive" : "bad_password" },
      ipAddress: getClientIp(c),
      nowMs,
    });

    const html = renderMinimalLayout({
      title: `Connexion Back-Office · ${EVENT_META.brandName}`,
      content: renderLoginView({
        csrfToken,
        username,
        error: "Identifiant ou mot de passe incorrect, ou compte désactivé.",
      }),
      csrfToken,
      cspNonce: c.get("cspNonce"),
    });
    return c.html(html, 401);
  }

  if (username) {
    await c.env.DB.prepare("DELETE FROM kv_cache WHERE key = ?")
      .bind(`login_lockout:${username}`)
      .run();
  }

  await c.env.DB.prepare("UPDATE users SET updated_at = ? WHERE id = ?")
    .bind(nowMs, user.id)
    .run();

  const needs2fa = is2faRequiredForUser(c.env, user);
  await setAdminSessionCookie(c, user.id, !needs2fa);

  await logAudit(c.env.DB, {
    actorId: user.id,
    action: "LOGIN",
    targetType: "user",
    targetId: user.id,
    details: {
      username: user.username,
      role: user.role,
      needs_2fa: needs2fa,
    },
    ipAddress: getClientIp(c),
    nowMs,
  });

  if (needs2fa) {
    return c.redirect("/backoffice/2fa/", 303);
  }
  const dest = user.role === "CHECKIN_OPERATOR" ? "/checkin/" : "/backoffice/";
  return c.redirect(dest, 303);
}

backofficeRoutes.get("/backoffice/login", handleLoginGet);
backofficeRoutes.get("/backoffice/login/", handleLoginGet);
backofficeRoutes.post("/backoffice/login", handleLoginPost);
backofficeRoutes.post("/backoffice/login/", handleLoginPost);

// ---------------------------------------------------------------------------
// GET / POST /backoffice/2fa
// ---------------------------------------------------------------------------
async function render2faPage(
  c: AppContext,
  userRow: UserRecord,
  error?: string,
  status: 200 | 401 | 429 = 200
) {
  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;
  let secret = userRow.totp_secret;
  const needsSetup = userRow.is_2fa_enabled === 0;
  const require2fa = is2faRequiredForUser(c.env, userRow);

  if (needsSetup && !secret && require2fa) {
    secret = generateTotpSecret();
    await c.env.DB.prepare("UPDATE users SET totp_secret = ?, updated_at = ? WHERE id = ?")
      .bind(secret, Date.now(), userRow.id)
      .run();
  }

  let qrSvg: string | undefined;
  if (needsSetup && secret) {
    const uri = buildTotpUri(secret, userRow.username);
    qrSvg = await QRCode.toString(uri, { type: "svg", margin: 1 });
  }

  const html = renderMinimalLayout({
    title: `Validation 2FA · ${EVENT_META.brandName}`,
    content: render2faView({
      csrfToken,
      user: toPublicUser(userRow),
      setupRequired: Boolean(needsSetup && secret),
      qrSvg,
      totpSecret: needsSetup ? secret : undefined,
      error,
    }),
    csrfToken,
    cspNonce: c.get("cspNonce"),
    flash,
  });
  return c.html(html, status);
}

async function handle2faGet(c: AppContext) {
  const sess = c.get("adminSession");
  if (!sess) return c.redirect("/backoffice/login/", 303);

  if (sess.otp_verified) {
    return c.redirect(sess.user.role === "CHECKIN_OPERATOR" ? "/checkin/" : "/backoffice/", 303);
  }

  const userRow = await c.env.DB.prepare("SELECT * FROM users WHERE id = ? AND is_active = 1")
    .bind(sess.user.id)
    .first<UserRecord>();
  if (!userRow) return c.redirect("/backoffice/login/", 303);

  return render2faPage(c, userRow);
}

async function handle2faPost(c: AppContext) {
  const sess = c.get("adminSession");
  if (!sess) return c.redirect("/backoffice/login/", 303);

  const userRow = await c.env.DB.prepare("SELECT * FROM users WHERE id = ? AND is_active = 1")
    .bind(sess.user.id)
    .first<UserRecord>();
  if (!userRow) return c.redirect("/backoffice/login/", 303);

  const [rl, userRl] = await Promise.all([
    rateLimit(c, "2fa", 12, 60),
    rateLimitByKey(c.env.DB, `2fa_user:${userRow.id}`, 6, 300),
  ]);

  if (!rl.allowed || !userRl.allowed) {
    return render2faPage(
      c,
      userRow,
      "Trop de tentatives de validation 2FA. Patienter une minute.",
      429
    );
  }

  const form = await c.req.formData();
  const code = strField(form, "code", 16);
  if (!userRow.totp_secret) {
    return render2faPage(
      c,
      userRow,
      "Clé 2FA non initialisée. Rechargez la page.",
      401
    );
  }

  const verified = await verifyTotp(userRow.totp_secret, code);
  if (!verified.valid || verified.step === null) {
    return render2faPage(
      c,
      userRow,
      "Code TOTP invalide ou expiré. Vérifiez l'heure de votre appareil.",
      401
    );
  }

  const nowMs = Date.now();
  const stepUpdate = await c.env.DB.prepare(
    `UPDATE users
     SET last_totp_step = ?,
         is_2fa_enabled = 1,
         updated_at = ?
     WHERE id = ? AND COALESCE(last_totp_step, -1) < ?`
  )
    .bind(verified.step, nowMs, userRow.id, verified.step)
    .run();

  if ((stepUpdate.meta.changes ?? 0) !== 1) {
    return render2faPage(
      c,
      userRow,
      "Ce code à usage unique a déjà été utilisé. Veuillez attendre le code suivant.",
      401
    );
  }

  await markAdminSessionOtpVerified(c);
  await logAudit(c.env.DB, {
    actorId: userRow.id,
    action: "2FA_VERIFIED",
    targetType: "user",
    targetId: userRow.id,
    details: { step: verified.step },
    ipAddress: getClientIp(c),
    nowMs,
  });

  const dest = userRow.role === "CHECKIN_OPERATOR" ? "/checkin/" : "/backoffice/";
  return c.redirect(dest, 303);
}

backofficeRoutes.get("/backoffice/2fa", handle2faGet);
backofficeRoutes.get("/backoffice/2fa/", handle2faGet);
backofficeRoutes.post("/backoffice/2fa", handle2faPost);
backofficeRoutes.post("/backoffice/2fa/", handle2faPost);

// ---------------------------------------------------------------------------
// POST /backoffice/logout
// ---------------------------------------------------------------------------
async function handleLogoutPost(c: AppContext) {
  const sess = c.get("adminSession");
  if (sess) {
    await logAudit(c.env.DB, {
      actorId: sess.user.id,
      action: "LOGOUT",
      targetType: "user",
      targetId: sess.user.id,
      ipAddress: getClientIp(c),
    });
  }
  await clearAdminSessionCookie(c);
  await setFlash(c, "info", "Vous avez été déconnecté en toute sécurité.");
  return c.redirect("/backoffice/login/", 303);
}

backofficeRoutes.post("/backoffice/logout", handleLogoutPost);
backofficeRoutes.post("/backoffice/logout/", handleLogoutPost);

// ---------------------------------------------------------------------------
// GET /backoffice — Dashboard
// ---------------------------------------------------------------------------
async function handleDashboardGet(c: AppContext) {
  const sess = c.get("adminSession")!;
  const siteConfig = await resolveSiteConfig(c);
  const nowMs = Date.now();
  await expireStaleOrders(c.env.DB, nowMs);

  const [
    categoryStats,
    ticketCountsRow,
    paidOrdersRes,
    acceptedTxRes,
    enterpriseStatsRow,
    recentTicketsRes,
    recentOrdersRes,
    recentAuditsRes,
    notifications,
  ] = await Promise.all([
    getCategoryWithStats(c.env.DB, nowMs),
    c.env.DB.prepare(
      `SELECT
         SUM(CASE WHEN status IN ('VALID', 'USED') THEN 1 ELSE 0 END) AS issued_count,
         SUM(CASE WHEN status = 'USED' THEN 1 ELSE 0 END) AS used_count,
         SUM(CASE WHEN status = 'CANCELLED' THEN 1 ELSE 0 END) AS cancelled_count
       FROM tickets`
    ).first<{ issued_count: number | null; used_count: number | null; cancelled_count: number | null }>(),
    c.env.DB.prepare(
      `SELECT
         o.id,
         o.quantity,
         o.total_amount_xaf,
         (SELECT COUNT(*) FROM tickets t WHERE t.order_id = o.id AND t.status IN ('VALID', 'USED')) AS active_tickets
       FROM orders o
       WHERE o.status = 'PAID'`
    ).all<{ id: number; quantity: number; total_amount_xaf: number; active_tickets: number }>(),
    c.env.DB.prepare(
      `SELECT order_id, channel, amount_xaf, estimated_cinetpay_fee_xaf
       FROM payment_transactions
       WHERE status = 'ACCEPTED'`
    ).all<{
      order_id: number;
      channel: PaymentChannel;
      amount_xaf: number;
      estimated_cinetpay_fee_xaf: number;
    }>(),
    c.env.DB.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN accounting_stage = 'COLLECTED' THEN package_amount_xaf ELSE 0 END), 0) AS collected_xaf,
         COALESCE(SUM(CASE WHEN accounting_stage IN ('SIGNED', 'INVOICED') THEN package_amount_xaf ELSE 0 END), 0) AS pipeline_xaf
       FROM tickets t
       JOIN ticket_categories c ON c.id = t.category_id
       WHERE c.code = 'ENTREPRISE_CADRE' AND t.status IN ('VALID', 'USED')`
    ).first<{ collected_xaf: number | null; pipeline_xaf: number | null }>(),
    c.env.DB.prepare(
      `SELECT t.created_at, t.order_id, c.code AS category_code
       FROM tickets t
       JOIN ticket_categories c ON c.id = t.category_id
       WHERE t.status IN ('VALID', 'USED') AND t.created_at >= ?`
    )
      .bind(nowMs - 11 * 86_400_000)
      .all<{ created_at: number; order_id: number | null; category_code: TicketCategoryCode }>(),
    c.env.DB.prepare(
      `SELECT
         o.reference,
         o.buyer_first_name,
         o.buyer_last_name,
         c.name AS category_name,
         o.quantity,
         o.total_amount_xaf,
         o.status,
         o.created_at
       FROM orders o
       JOIN ticket_categories c ON c.id = o.category_id
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT 8`
    ).all<{
      reference: string;
      buyer_first_name: string;
      buyer_last_name: string;
      category_name: string;
      quantity: number;
      total_amount_xaf: number;
      status: string;
      created_at: number;
    }>(),
    c.env.DB.prepare(
      `SELECT a.*, u.username AS actor_username
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.created_at DESC
       LIMIT 10`
    ).all<AuditLogRecord>(),
    getBackofficeNotifications(c.env.DB, nowMs),
  ]);

  const txByOrderId = new Map<
    number,
    { channel: PaymentChannel; amount_xaf: number; fee_xaf: number }
  >();
  const channelAcc = new Map<PaymentChannel, ChannelBreakdownItem>();

  for (const tx of acceptedTxRes.results ?? []) {
    if (!txByOrderId.has(tx.order_id)) {
      txByOrderId.set(tx.order_id, {
        channel: tx.channel,
        amount_xaf: Number(tx.amount_xaf ?? 0),
        fee_xaf: Number(tx.estimated_cinetpay_fee_xaf ?? 0),
      });
    }
  }

  let grossTicketingXaf = 0;
  let estimatedFeesXaf = 0;
  let paidOrdersCount = 0;

  for (const ord of paidOrdersRes.results ?? []) {
    const qty = Math.max(1, Number(ord.quantity ?? 1));
    const active = Math.min(qty, Math.max(0, Number(ord.active_tickets ?? 0)));
    if (active === 0) continue;
    paidOrdersCount += 1;
    const ratio = active / qty;

    const tx = txByOrderId.get(ord.id);
    const channel: PaymentChannel = tx?.channel ?? "UNKNOWN";
    const orderGross = Math.round((tx ? tx.amount_xaf : Number(ord.total_amount_xaf ?? 0)) * ratio);
    const orderFee = Math.round(
      (tx
        ? tx.fee_xaf
        : computeEstimatedFee(Number(ord.total_amount_xaf ?? 0), channel, siteConfig)) * ratio
    );

    grossTicketingXaf += orderGross;
    estimatedFeesXaf += orderFee;

    const existing = channelAcc.get(channel) ?? {
      channel,
      txCount: 0,
      amountXaf: 0,
      estimatedFeeXaf: 0,
    };
    existing.txCount += 1;
    existing.amountXaf += orderGross;
    existing.estimatedFeeXaf += orderFee;
    channelAcc.set(channel, existing);
  }

  const netPublicXaf = Math.max(0, grossTicketingXaf - estimatedFeesXaf);
  const enterpriseCollectedXaf = Number(enterpriseStatsRow?.collected_xaf ?? 0);
  const enterprisePipelineXaf = Number(enterpriseStatsRow?.pipeline_xaf ?? 0);

  // Build 10-day Africa/Douala series
  const seriesMap = new Map<string, DailyChartPoint>();
  const dailySeries: DailyChartPoint[] = [];
  for (let offset = 9; offset >= 0; offset--) {
    const key = doualaDateKey(nowMs - offset * 86_400_000);
    const pt: DailyChartPoint = {
      dateKey: key,
      paidCount: 0,
      enterpriseCount: 0,
      nonPayantCount: 0,
      totalCount: 0,
    };
    seriesMap.set(key, pt);
    dailySeries.push(pt);
  }

  for (const row of recentTicketsRes.results ?? []) {
    const key = doualaDateKey(row.created_at);
    const bucket = seriesMap.get(key);
    if (!bucket) continue;
    if (row.category_code === "UNIVERSITE" || row.category_code === "GRAND_PUBLIC") {
      bucket.paidCount += 1;
    } else if (row.category_code === "ENTREPRISE_CADRE") {
      bucket.enterpriseCount += 1;
    } else {
      bucket.nonPayantCount += 1;
    }
    bucket.totalCount += 1;
  }

  const totalReserved = categoryStats.reduce((acc, s) => acc + s.reserved, 0);
  const totalIssued = Number(ticketCountsRow?.issued_count ?? 0);
  const totalCheckedIn = Number(ticketCountsRow?.used_count ?? 0);
  const totalCancelled = Number(ticketCountsRow?.cancelled_count ?? 0);

  const kpis: DashboardKpis = {
    totalIssued,
    totalReserved,
    totalCheckedIn,
    totalCancelled,
    paidOrdersCount,
    grossPublicXaf: grossTicketingXaf,
    estimatedFeesXaf,
    netPublicXaf,
    enterpriseCollectedXaf,
    enterprisePipelineXaf,
    totalNetConsolidatedXaf: netPublicXaf + enterpriseCollectedXaf,
  };

  const recentOrders: RecentOrderItem[] = (recentOrdersRes.results ?? []).map((o) => ({
    reference: o.reference,
    buyer_name: `${o.buyer_first_name} ${o.buyer_last_name}`.trim(),
    category_name: o.category_name,
    quantity: Number(o.quantity ?? 1),
    total_amount_xaf: Number(o.total_amount_xaf ?? 0),
    status: o.status,
    created_at: Number(o.created_at ?? 0),
  }));

  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  const content = renderDashboardView({
    user: sess.user,
    siteConfig,
    categories: categoryStats,
    kpis,
    dailySeries,
    channelBreakdown: Array.from(channelAcc.values()),
    recentAudits: recentAuditsRes.results ?? [],
    recentOrders,
    cspNonce: c.get("cspNonce"),
  });

  return c.html(
    renderBackofficeLayout({
      title: `Supervision & Finance · ${EVENT_META.brandName}`,
      activePage: "dashboard",
      user: sess.user,
      content,
      csrfToken,
      cspNonce: c.get("cspNonce"),
      flash,
      notifications,
    })
  );
}

backofficeRoutes.get("/backoffice", requireBackoffice, handleDashboardGet);
backofficeRoutes.get("/backoffice/", requireBackoffice, handleDashboardGet);

// ---------------------------------------------------------------------------
// Helpers for participant querying (shared by UI + CSV/XLSX exports)
// ---------------------------------------------------------------------------

function buildParticipantWhere(filters: ParticipantFilters): {
  whereSql: string;
  binds: Array<string | number>;
} {
  const clauses: string[] = [];
  const binds: Array<string | number> = [];

  if (filters.q) {
    const like = `%${filters.q}%`;
    clauses.push(
      `(t.ticket_code LIKE ? OR t.holder_first_name LIKE ? OR t.holder_last_name LIKE ? OR t.holder_email LIKE ? OR t.holder_phone LIKE ? OR t.holder_organization LIKE ? OR COALESCE(o.reference, '') LIKE ?)`
    );
    binds.push(like, like, like, like, like, like, like);
  }
  if (
    filters.category &&
    filters.category !== "ALL" &&
    ["UNIVERSITE", "GRAND_PUBLIC", "ENTREPRISE_CADRE", "NON_PAYANT"].includes(filters.category)
  ) {
    clauses.push("c.code = ?");
    binds.push(filters.category);
  }
  if (
    filters.status &&
    filters.status !== "ALL" &&
    ["VALID", "USED", "CANCELLED"].includes(filters.status)
  ) {
    clauses.push("t.status = ?");
    binds.push(filters.status);
  }
  if (
    filters.accounting_stage &&
    filters.accounting_stage !== "ALL" &&
    ["N_A", "SIGNED", "INVOICED", "COLLECTED"].includes(filters.accounting_stage)
  ) {
    clauses.push("t.accounting_stage = ?");
    binds.push(filters.accounting_stage);
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
    binds,
  };
}

async function queryParticipants(
  db: D1Database,
  filters: ParticipantFilters,
  pagination?: { limit: number; offset: number }
): Promise<{ tickets: TicketWithCategory[]; totalCount: number }> {
  const { whereSql, binds } = buildParticipantWhere(filters);
  const countRow = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM tickets t
       JOIN ticket_categories c ON c.id = t.category_id
       LEFT JOIN orders o ON o.id = t.order_id
       ${whereSql}`
    )
    .bind(...binds)
    .first<{ cnt: number }>();

  const limitSql = pagination ? " LIMIT ? OFFSET ?" : "";
  const queryBinds = pagination ? [...binds, pagination.limit, pagination.offset] : binds;

  const listRes = await db
    .prepare(
      `SELECT
         t.*,
         c.code AS category_code,
         c.name AS category_name,
         o.reference AS order_reference,
         o.total_amount_xaf AS order_total_amount_xaf,
         u.username AS scanned_by_username
       FROM tickets t
       JOIN ticket_categories c ON c.id = t.category_id
       LEFT JOIN orders o ON o.id = t.order_id
       LEFT JOIN users u ON u.id = t.scanned_by_id
       ${whereSql}
       ORDER BY t.created_at DESC, t.id DESC${limitSql}`
    )
    .bind(...queryBinds)
    .all<TicketWithCategory>();

  return {
    tickets: listRes.results ?? [],
    totalCount: Number(countRow?.cnt ?? 0),
  };
}

// ---------------------------------------------------------------------------
// GET / POST /backoffice/participants
// ---------------------------------------------------------------------------
async function handleParticipantsGet(c: AppContext) {
  const sess = c.get("adminSession")!;
  const siteConfig = await resolveSiteConfig(c);
  const q = (c.req.query("q") ?? "").trim().slice(0, 120);
  const category = (c.req.query("category") ?? "ALL").trim().toUpperCase();
  const status = (c.req.query("status") ?? "ALL").trim().toUpperCase();
  const accounting_stage = (c.req.query("accounting_stage") ?? "ALL").trim().toUpperCase();
  const pageRaw = Number(c.req.query("page") ?? "1");
  const page = Number.isInteger(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
  const pageSize = 25;

  const filters: ParticipantFilters = { q, category, status, accounting_stage };
  const [{ tickets, totalCount }, categories, notifications] = await Promise.all([
    queryParticipants(c.env.DB, filters, {
      limit: pageSize,
      offset: (page - 1) * pageSize,
    }),
    getCategoryWithStats(c.env.DB),
    getBackofficeNotifications(c.env.DB),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  const cspNonce = c.get("cspNonce") ?? "";

  const content = renderParticipantsView({
    user: sess.user,
    csrfToken,
    cspNonce,
    siteConfig,
    tickets,
    totalCount,
    page,
    totalPages,
    filters,
    categories,
  });

  return c.html(
    renderBackofficeLayout({
      title: `Base 400 & Invitations · ${EVENT_META.brandName}`,
      activePage: "participants",
      user: sess.user,
      content,
      csrfToken,
      cspNonce,
      flash,
      notifications,
      searchQuery: q,
    })
  );
}

async function handleParticipantsPost(c: AppContext) {
  const sess = c.get("adminSession")!;
  const siteConfig = await resolveSiteConfig(c);
  const form = await c.req.formData();
  const action = strField(form, "action", 40);

  if (action === "issue_manual") {
    const categoryCode = strField(form, "category_code", 40) as TicketCategoryCode;
    const subType = strField(form, "sub_type", 40) as TicketSubType;
    const stageRaw = strField(form, "accounting_stage", 30) as AccountingStage;
    const stage: AccountingStage = ["N_A", "SIGNED", "INVOICED", "COLLECTED"].includes(stageRaw)
      ? stageRaw
      : "N_A";
    const pkgRaw = Number(strField(form, "package_amount_xaf", 20) || "0");
    const packageAmountXaf = Number.isFinite(pkgRaw) && pkgRaw > 0 ? Math.round(pkgRaw) : 0;
    const sendEmail = strField(form, "send_email", 5) === "1";

    try {
      const ticket = await issueManualTicket(
        c.env.DB,
        {
          category_code: categoryCode,
          sub_type: subType,
          holder_first_name: strField(form, "holder_first_name", 100),
          holder_last_name: strField(form, "holder_last_name", 100),
          holder_email: strField(form, "holder_email", 180),
          holder_phone: strField(form, "holder_phone", 40),
          holder_organization: strField(form, "holder_organization", 160),
          special_needs: strField(form, "special_needs", 300),
          package_amount_xaf: packageAmountXaf,
          accounting_stage: stage,
          created_by_id: sess.user.id,
        },
        getQrSecret(c.env)
      );

      await logAudit(c.env.DB, {
        actorId: sess.user.id,
        action: "ISSUE_MANUAL_TICKET",
        targetType: "ticket",
        targetId: ticket.ticket_code,
        details: {
          category_code: ticket.category_code,
          sub_type: ticket.sub_type,
          accounting_stage: ticket.accounting_stage,
          package_amount_xaf: ticket.package_amount_xaf,
        },
        ipAddress: getClientIp(c),
      });

      if (sendEmail && ticket.holder_email) {
        const recipientName = `${ticket.holder_first_name} ${ticket.holder_last_name}`.trim();
        runInBackground(
          c,
          sendTicketsEmail(c.env, {
            recipientEmail: ticket.holder_email,
            recipientName,
            tickets: [ticket],
            order: null,
            config: siteConfig,
            assets: c.env.ASSETS,
          })
        );
      }

      await setFlash(
        c,
        "success",
        `Billet ${ticket.ticket_code} émis pour ${ticket.holder_first_name} ${ticket.holder_last_name}.`
      );
      return c.redirect("/backoffice/participants/", 303);
    } catch (err) {
      return handleAppError(c, err, "/backoffice/participants/");
    }
  }

  if (action === "cancel_ticket") {
    if (!canAccessFinance(sess.user)) {
      return c.text("Seul le Pôle Finance peut annuler un billet.", 403);
    }
    const ticketIdRaw = Number(strField(form, "ticket_id", 20));
    const ticketCode = strField(form, "ticket_code", 40).toUpperCase();
    const ticketTarget: number | string | null =
      Number.isInteger(ticketIdRaw) && ticketIdRaw > 0
        ? ticketIdRaw
        : ticketCode || null;
    if (ticketTarget === null) {
      await setFlash(c, "error", "Identifiant ou code billet manquant pour l'annulation.");
      return c.redirect("/backoffice/participants/", 303);
    }
    try {
      const updated = await cancelTicket(c.env.DB, ticketTarget);
      if (!updated) {
        await setFlash(c, "error", `Billet ${ticketCode || ticketIdRaw} introuvable.`);
        return c.redirect("/backoffice/participants/", 303);
      }
      await logAudit(c.env.DB, {
        actorId: sess.user.id,
        action: "CANCEL_TICKET",
        targetType: "ticket",
        targetId: updated.ticket_code,
        details: { holder: `${updated.holder_first_name} ${updated.holder_last_name}`.trim() },
        ipAddress: getClientIp(c),
      });
      await setFlash(c, "success", `Billet ${updated.ticket_code} annulé.`);
      return c.redirect("/backoffice/participants/", 303);
    } catch (err) {
      return handleAppError(c, err, "/backoffice/participants/");
    }
  }

  if (action === "update_stage") {
    if (!canAccessFinance(sess.user)) {
      return c.text("Seul le Pôle Finance peut modifier le stade comptable.", 403);
    }
    const ticketIdRaw = Number(strField(form, "ticket_id", 20));
    const ticketCode = strField(form, "ticket_code", 40).toUpperCase();
    const ticketTarget: number | string | null =
      Number.isInteger(ticketIdRaw) && ticketIdRaw > 0
        ? ticketIdRaw
        : ticketCode || null;
    const stageRaw = strField(form, "accounting_stage", 30) as AccountingStage;
    if (ticketTarget === null || !["N_A", "SIGNED", "INVOICED", "COLLECTED"].includes(stageRaw)) {
      await setFlash(c, "error", "Paramètres de stade comptable invalides.");
      return c.redirect("/backoffice/participants/", 303);
    }
    const updated = await updateAccountingStage(c.env.DB, ticketTarget, stageRaw);
    if (!updated) {
      await setFlash(c, "error", `Billet ${ticketCode || ticketIdRaw} introuvable.`);
      return c.redirect("/backoffice/participants/", 303);
    }
    await logAudit(c.env.DB, {
      actorId: sess.user.id,
      action: "UPDATE_PACKAGE_STAGE",
      targetType: "ticket",
      targetId: updated.ticket_code,
      details: { accounting_stage: stageRaw },
      ipAddress: getClientIp(c),
    });
    await setFlash(
      c,
      "success",
      `Stade comptable du billet ${updated.ticket_code} mis à jour (${stageRaw}).`
    );
    return c.redirect("/backoffice/participants/", 303);
  }

  await setFlash(c, "error", "Action non reconnue.");
  return c.redirect("/backoffice/participants/", 303);
}

backofficeRoutes.get("/backoffice/participants", requireBackoffice, handleParticipantsGet);
backofficeRoutes.get("/backoffice/participants/", requireBackoffice, handleParticipantsGet);
backofficeRoutes.post("/backoffice/participants", requireBackoffice, handleParticipantsPost);
backofficeRoutes.post("/backoffice/participants/", requireBackoffice, handleParticipantsPost);

// ---------------------------------------------------------------------------
// Exports: CSV, Excel XLSX, Emergency Master List PDF, Individual Badge PDF
// ---------------------------------------------------------------------------
async function handleExportCsv(c: AppContext) {
  const sess = c.get("adminSession")!;
  const { tickets } = await queryParticipants(c.env.DB, {
    q: (c.req.query("q") ?? "").trim(),
    category: (c.req.query("category") ?? "ALL").trim().toUpperCase(),
    status: (c.req.query("status") ?? "ALL").trim().toUpperCase(),
    accounting_stage: (c.req.query("accounting_stage") ?? "ALL").trim().toUpperCase(),
  });
  const csvBytes = exportCsvParticipants(tickets);

  await logAudit(c.env.DB, {
    actorId: sess.user.id,
    action: "EXPORT_CSV",
    targetType: "tickets",
    targetId: tickets.length,
    ipAddress: getClientIp(c),
  });

  return new Response(csvBytes, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="ajir-2027-participants.csv"',
      "Cache-Control": "no-store",
    },
  });
}

async function handleExportXlsx(c: AppContext) {
  const sess = c.get("adminSession")!;
  const nowMs = Date.now();
  await expireStaleOrders(c.env.DB, nowMs);

  const [{ tickets }, categories, ordersRes] = await Promise.all([
    queryParticipants(c.env.DB, {
      q: "",
      category: "ALL",
      status: "ALL",
      accounting_stage: "ALL",
    }),
    getCategoryWithStats(c.env.DB, nowMs),
    c.env.DB.prepare(
      `SELECT
         o.reference,
         c.name AS category_name,
         c.code AS category_code,
         o.quantity,
         o.buyer_first_name,
         o.buyer_last_name,
         o.buyer_email,
         o.buyer_phone,
         o.buyer_organization,
         p.code AS promo_code,
         o.gross_amount_xaf,
         o.discount_amount_xaf,
         o.buyer_fee_xaf,
         o.total_amount_xaf,
         o.status,
         o.paid_at,
         o.created_at,
         (SELECT pt.channel FROM payment_transactions pt WHERE pt.order_id = o.id AND pt.status = 'ACCEPTED' ORDER BY pt.id DESC LIMIT 1) AS channel,
         (SELECT pt.estimated_cinetpay_fee_xaf FROM payment_transactions pt WHERE pt.order_id = o.id AND pt.status = 'ACCEPTED' ORDER BY pt.id DESC LIMIT 1) AS estimated_cinetpay_fee_xaf
       FROM orders o
       JOIN ticket_categories c ON c.id = o.category_id
       LEFT JOIN promo_codes p ON p.id = o.promo_code_id
       WHERE o.status IN ('PAID', 'PENDING', 'REFUNDED')
       ORDER BY o.created_at DESC`
    ).all<FinanceOrderExportRow>(),
  ]);

  const xlsxBytes = exportXlsxWorkbook({
    tickets,
    orders: ordersRes.results ?? [],
    categories,
    generatedAtMs: nowMs,
  });

  await logAudit(c.env.DB, {
    actorId: sess.user.id,
    action: "EXPORT_EXCEL",
    targetType: "workbook",
    targetId: tickets.length,
    ipAddress: getClientIp(c),
    nowMs,
  });

  return new Response(xlsxBytes, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="ajir-2027-finance-participants.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}

async function handleExportEmergencyPdf(c: AppContext) {
  const sess = c.get("adminSession")!;
  const res = await c.env.DB.prepare(
    `SELECT
       t.*,
       c.code AS category_code,
       c.name AS category_name,
       o.reference AS order_reference,
       o.total_amount_xaf AS order_total_amount_xaf,
       u.username AS scanned_by_username
     FROM tickets t
     JOIN ticket_categories c ON c.id = t.category_id
     LEFT JOIN orders o ON o.id = t.order_id
     LEFT JOIN users u ON u.id = t.scanned_by_id
     WHERE t.status IN ('VALID', 'USED')
     ORDER BY t.holder_last_name ASC, t.holder_first_name ASC, t.ticket_code ASC`
  ).all<TicketWithCategory>();

  const tickets = res.results ?? [];
  const pdfBytes = await buildEmergencyMasterListPdf(tickets, c.env.ASSETS);

  await logAudit(c.env.DB, {
    actorId: sess.user.id,
    action: "EXPORT_EMERGENCY_PDF",
    targetType: "tickets",
    targetId: tickets.length,
    ipAddress: getClientIp(c),
  });

  return new Response(pdfBytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'inline; filename="ajir-2027-liste-secours.pdf"',
      "Cache-Control": "no-store",
    },
  });
}

async function handleBadgePdf(c: AppContext) {
  const siteConfig = await resolveSiteConfig(c);
  const code = (c.req.param("code") ?? "").trim().toUpperCase();
  const ticket = await getTicketByCode(c.env.DB, code);
  if (!ticket) {
    return c.text("Billet introuvable.", 404);
  }

  const pdfBytes = await buildTicketsPdf(
    [ticket],
    c.env.SITE_BASE_URL,
    {
      email: siteConfig.support_email,
      phone: siteConfig.support_phone,
    },
    c.env.ASSETS
  );

  return new Response(pdfBytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="badge-${ticket.ticket_code}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

backofficeRoutes.get("/backoffice/participants/export.csv", requireBackoffice, handleExportCsv);
backofficeRoutes.get("/backoffice/exports/csv", requireBackoffice, handleExportCsv);
backofficeRoutes.get("/backoffice/exports/csv/", requireBackoffice, handleExportCsv);

backofficeRoutes.get("/backoffice/participants/export.xlsx", requireBackoffice, handleExportXlsx);
backofficeRoutes.get("/backoffice/exports/excel", requireBackoffice, handleExportXlsx);
backofficeRoutes.get("/backoffice/exports/excel/", requireBackoffice, handleExportXlsx);

backofficeRoutes.get(
  "/backoffice/participants/liste-urgence.pdf",
  requireBackoffice,
  handleExportEmergencyPdf
);
backofficeRoutes.get("/backoffice/exports/secours-pdf", requireBackoffice, handleExportEmergencyPdf);
backofficeRoutes.get("/backoffice/exports/secours-pdf/", requireBackoffice, handleExportEmergencyPdf);

backofficeRoutes.get("/backoffice/participants/:code/badge.pdf", requireBackoffice, handleBadgePdf);
backofficeRoutes.get("/backoffice/participants/:code/badge.pdf/", requireBackoffice, handleBadgePdf);

// Preview Email (sidebar link in layout.ts)
async function handleEmailPreviewGet(c: AppContext) {
  const sess = c.get("adminSession")!;
  const siteConfig = await resolveSiteConfig(c);
  const notifications = await getBackofficeNotifications(c.env.DB);
  const csrfToken = c.get("csrfToken") ?? "";
  const cspNonce = c.get("cspNonce") ?? "";
  return c.html(
    renderBackofficeLayout({
      title: `Aperçu Email Billet · ${EVENT_META.brandName}`,
      activePage: "offers",
      user: sess.user,
      content: renderEmailPreviewView({
        siteConfig,
        siteBaseUrl: c.env.SITE_BASE_URL,
        cspNonce,
      }),
      csrfToken,
      cspNonce,
      notifications,
    })
  );
}
backofficeRoutes.get("/backoffice/apercu-email", requireBackoffice, handleEmailPreviewGet);
backofficeRoutes.get("/backoffice/apercu-email/", requireBackoffice, handleEmailPreviewGet);

// ---------------------------------------------------------------------------
// GET /backoffice/offres
// ---------------------------------------------------------------------------
async function handleOffersGet(c: AppContext) {
  const sess = c.get("adminSession")!;
  const nowMs = Date.now();
  await expireStaleOrders(c.env.DB, nowMs);

  const [categoryStats, subtypeRes, promosRes, promoCatsRes, notifications] = await Promise.all([
    getCategoryWithStats(c.env.DB, nowMs),
    c.env.DB.prepare(
      `SELECT sub_type, COUNT(*) AS cnt
       FROM tickets
       WHERE status IN ('VALID', 'USED')
       GROUP BY sub_type`
    ).all<{ sub_type: TicketSubType; cnt: number }>(),
    c.env.DB.prepare("SELECT * FROM promo_codes ORDER BY code ASC").all<PromoCodeRecord>(),
    c.env.DB.prepare(
      `SELECT pc.promo_code_id, c.name AS category_name
       FROM promo_code_categories pc
       JOIN ticket_categories c ON c.id = pc.category_id
       ORDER BY c.display_order ASC`
    ).all<{ promo_code_id: number; category_name: string }>(),
    getBackofficeNotifications(c.env.DB, nowMs),
  ]);

  const subTypeCounts: Record<string, number> = {
    STANDARD: 0,
    ENTREPRISE_200K: 0,
    ENTREPRISE_400K: 0,
    ENTREPRISE_800K: 0,
    MEDIA: 0,
    VIP: 0,
    INFLUENCEUR: 0,
    INTERVENANT: 0,
    PARTENAIRE: 0,
  };

  for (const row of subtypeRes.results ?? []) {
    subTypeCounts[row.sub_type] = Number(row.cnt ?? 0);
  }

  const scopesByPromo = new Map<number, string[]>();
  for (const row of promoCatsRes.results ?? []) {
    const arr = scopesByPromo.get(row.promo_code_id) ?? [];
    arr.push(row.category_name);
    scopesByPromo.set(row.promo_code_id, arr);
  }

  const promos = (promosRes.results ?? []).map((p) => ({
    ...p,
    scope_labels: scopesByPromo.get(p.id) ?? [],
  }));

  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;
  const content = renderOffersView({
    categories: categoryStats,
    subTypeCounts,
    promos,
  });

  return c.html(
    renderBackofficeLayout({
      title: `Grille & Packages · ${EVENT_META.brandName}`,
      activePage: "offers",
      user: sess.user,
      content,
      csrfToken,
      cspNonce: c.get("cspNonce"),
      flash,
      notifications,
    })
  );
}

backofficeRoutes.get("/backoffice/offres", requireBackoffice, handleOffersGet);
backofficeRoutes.get("/backoffice/offres/", requireBackoffice, handleOffersGet);

// ---------------------------------------------------------------------------
// GET / POST /backoffice/config (POST strictly guarded by requireFinance!)
// ---------------------------------------------------------------------------
async function handleConfigGet(c: AppContext) {
  const sess = c.get("adminSession")!;
  const siteConfig = await resolveSiteConfig(c);

  const [categoriesRes, promosRes, promoCatsRes, auditsRes, notifications] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM ticket_categories ORDER BY display_order ASC").all<TicketCategoryRecord>(),
    c.env.DB.prepare("SELECT * FROM promo_codes ORDER BY id ASC").all<PromoCodeRecord>(),
    c.env.DB.prepare(
      `SELECT pc.promo_code_id, c.name AS category_name
       FROM promo_code_categories pc
       JOIN ticket_categories c ON c.id = pc.category_id
       ORDER BY c.display_order ASC`
    ).all<{ promo_code_id: number; category_name: string }>(),
    c.env.DB.prepare(
      `SELECT a.*, u.username AS actor_username
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.created_at DESC
       LIMIT 50`
    ).all<AuditLogRecord>(),
    getBackofficeNotifications(c.env.DB),
  ]);

  const scopesByPromo = new Map<number, string[]>();
  for (const row of promoCatsRes.results ?? []) {
    const arr = scopesByPromo.get(row.promo_code_id) ?? [];
    arr.push(row.category_name);
    scopesByPromo.set(row.promo_code_id, arr);
  }

  const promos = (promosRes.results ?? []).map((p) => ({
    ...p,
    scope_labels: scopesByPromo.get(p.id) ?? [],
  }));

  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  const content = renderConfigView({
    user: sess.user,
    csrfToken,
    siteConfig,
    categories: categoriesRes.results ?? [],
    promos,
    audits: auditsRes.results ?? [],
  });

  return c.html(
    renderBackofficeLayout({
      title: `Tarifs, Promos & Audit · ${EVENT_META.brandName}`,
      activePage: "config",
      user: sess.user,
      content,
      csrfToken,
      cspNonce: c.get("cspNonce"),
      flash,
      notifications,
    })
  );
}

async function handleConfigPost(c: AppContext) {
  const sess = c.get("adminSession")!;
  const form = await c.req.formData();
  const action = strField(form, "action", 40);
  const nowMs = Date.now();

  if (action === "update_site_config") {
    const salesOpen = form.get("sales_open") !== null || form.get("ticketing_open") !== null ? 1 : 0;
    const absorbFees =
      form.get("absorb_cinetpay_fees") !== null || form.get("absorb_fees") !== null ? 1 : 0;
    const listsFrozen = form.get("lists_frozen") !== null ? 1 : 0;
    const momoRaw = Number(strField(form, "cinetpay_momo_fee_rate", 16) || "0.025");
    const cardRaw = Number(strField(form, "cinetpay_card_fee_rate", 16) || "0.035");
    const momoRate = Number.isFinite(momoRaw) ? Math.min(0.25, Math.max(0, momoRaw)) : 0.025;
    const cardRate = Number.isFinite(cardRaw) ? Math.min(0.25, Math.max(0, cardRaw)) : 0.035;
    const supportEmail = strField(form, "support_email", 180) || EVENT_META.defaultSupportEmail;
    const supportPhone = strField(form, "support_phone", 60) || EVENT_META.defaultSupportPhone;

    const updated = await updateSiteConfig(
      c.env.DB,
      {
        sales_open: salesOpen,
        lists_frozen: listsFrozen,
        absorb_cinetpay_fees: absorbFees,
        cinetpay_momo_fee_rate: momoRate,
        cinetpay_card_fee_rate: cardRate,
        support_email: supportEmail,
        support_phone: supportPhone,
      },
      nowMs
    );

    await logAudit(c.env.DB, {
      actorId: sess.user.id,
      action: "UPDATE_SITE_CONFIG",
      targetType: "site_configuration",
      targetId: 1,
      details: {
        sales_open: updated.sales_open,
        lists_frozen: updated.lists_frozen,
        absorb_cinetpay_fees: updated.absorb_cinetpay_fees,
      },
      ipAddress: getClientIp(c),
      nowMs,
    });

    await setFlash(c, "success", "Configuration générale mise à jour.");
    return c.redirect("/backoffice/config/", 303);
  }

  if (action === "update_category") {
    const categoryId = Number(strField(form, "category_id", 16));
    const priceRaw = Number(strField(form, "price_xaf", 16));
    const isPublicRaw = form.get("is_public") ?? form.get("is_active");
    const requestedPublic = isPublicRaw === "1" || isPublicRaw === "true" || isPublicRaw === "on" ? 1 : 0;

    if (!Number.isInteger(categoryId) || categoryId < 1 || !Number.isFinite(priceRaw) || priceRaw < 0) {
      await setFlash(c, "error", "Paramètres de catégorie invalides.");
      return c.redirect("/backoffice/config/", 303);
    }

    const catRow = await c.env.DB.prepare("SELECT * FROM ticket_categories WHERE id = ?")
      .bind(categoryId)
      .first<TicketCategoryRecord>();
    if (!catRow) {
      await setFlash(c, "error", "Catégorie introuvable.");
      return c.redirect("/backoffice/config/", 303);
    }

    const priceXaf = catRow.is_paid ? Math.round(priceRaw) : 0;
    const isPublic = catRow.is_paid ? requestedPublic : 0;
    await c.env.DB.prepare(
      "UPDATE ticket_categories SET price_xaf = ?, is_public = ? WHERE id = ?"
    )
      .bind(priceXaf, isPublic, categoryId)
      .run();

    await logAudit(c.env.DB, {
      actorId: sess.user.id,
      action: "UPDATE_CATEGORY_PRICE",
      targetType: "ticket_category",
      targetId: categoryId,
      details: { price_xaf: priceXaf, is_public: isPublic },
      ipAddress: getClientIp(c),
      nowMs,
    });

    await setFlash(c, "success", "Tarif et visibilité de la catégorie enregistrés.");
    return c.redirect("/backoffice/config/", 303);
  }

  if (action === "create_promo") {
    const code = strField(form, "code", 32)
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, "");
    const discountTypeRaw = strField(form, "discount_type", 16).toUpperCase();
    const discountType: DiscountType = discountTypeRaw === "FIXED" ? "FIXED" : "PERCENT";
    const discountValRaw = Number(strField(form, "discount_value", 16));
    const maxUsesRaw = Number(strField(form, "max_uses", 16) || "0");
    const scopeCategory = strField(form, "scope_category", 40).toUpperCase();
    const description = strField(form, "description", 200);
    const isActive = form.get("is_active") !== null ? 1 : 0;

    if (!code || !Number.isFinite(discountValRaw) || discountValRaw <= 0) {
      await setFlash(c, "error", "Code promotionnel ou valeur de remise invalide.");
      return c.redirect("/backoffice/config/", 303);
    }

    const discountValue =
      discountType === "PERCENT"
        ? Math.min(100, Math.round(discountValRaw))
        : Math.round(discountValRaw);
    const maxUses = Number.isFinite(maxUsesRaw) && maxUsesRaw >= 0 ? Math.round(maxUsesRaw) : 0;

    try {
      await c.env.DB.prepare(
        `INSERT INTO promo_codes (
           code, description, discount_type, discount_value, max_uses, used_count,
           valid_from, valid_until, is_active, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?, ?)`
      )
        .bind(code, description, discountType, discountValue, maxUses, isActive, nowMs, nowMs)
        .run();

      const createdPromo = await c.env.DB.prepare("SELECT id FROM promo_codes WHERE code = ?")
        .bind(code)
        .first<{ id: number }>();

      if (createdPromo && scopeCategory && scopeCategory !== "ALL") {
        const cat = await c.env.DB.prepare("SELECT id FROM ticket_categories WHERE code = ?")
          .bind(scopeCategory)
          .first<{ id: number }>();
        if (cat) {
          await c.env.DB.prepare(
            "INSERT OR IGNORE INTO promo_code_categories (promo_code_id, category_id) VALUES (?, ?)"
          )
            .bind(createdPromo.id, cat.id)
            .run();
        }
      }

      await logAudit(c.env.DB, {
        actorId: sess.user.id,
        action: "UPDATE_PROMO",
        targetType: "promo_code",
        targetId: code,
        details: {
          operation: "create",
          discount_type: discountType,
          discount_value: discountValue,
          scope_category: scopeCategory || "ALL",
          max_uses: maxUses,
          is_active: isActive,
        },
        ipAddress: getClientIp(c),
        nowMs,
      });

      await setFlash(c, "success", `Code promotionnel ${code} créé.`);
      return c.redirect("/backoffice/config/", 303);
    } catch {
      await setFlash(c, "error", `Impossible de créer le code promo « ${code} » (peut-être déjà existant).`);
      return c.redirect("/backoffice/config/", 303);
    }
  }

  if (action === "toggle_promo") {
    const promoId = Number(strField(form, "promo_id", 16));
    if (!Number.isInteger(promoId) || promoId < 1) {
      await setFlash(c, "error", "Identifiant code promotionnel invalide.");
      return c.redirect("/backoffice/config/", 303);
    }
    const existing = await c.env.DB.prepare("SELECT * FROM promo_codes WHERE id = ?")
      .bind(promoId)
      .first<PromoCodeRecord>();
    if (!existing) {
      await setFlash(c, "error", "Code promotionnel introuvable.");
      return c.redirect("/backoffice/config/", 303);
    }
    const nextActive = existing.is_active === 1 ? 0 : 1;
    await c.env.DB.prepare("UPDATE promo_codes SET is_active = ?, updated_at = ? WHERE id = ?")
      .bind(nextActive, nowMs, promoId)
      .run();

    await logAudit(c.env.DB, {
      actorId: sess.user.id,
      action: "UPDATE_PROMO",
      targetType: "promo_code",
      targetId: existing.code,
      details: { is_active: nextActive },
      ipAddress: getClientIp(c),
      nowMs,
    });

    await setFlash(
      c,
      "success",
      `Code ${existing.code} ${nextActive === 1 ? "activé" : "désactivé"}.`
    );
    return c.redirect("/backoffice/config/", 303);
  }

  await setFlash(c, "error", "Action de configuration non reconnue.");
  return c.redirect("/backoffice/config/", 303);
}

backofficeRoutes.get("/backoffice/config", requireBackoffice, handleConfigGet);
backofficeRoutes.get("/backoffice/config/", requireBackoffice, handleConfigGet);
backofficeRoutes.post("/backoffice/config", requireFinance, handleConfigPost);
backofficeRoutes.post("/backoffice/config/", requireFinance, handleConfigPost);

// ---------------------------------------------------------------------------
// GET /backoffice/aide-faq & /backoffice/aide
// ---------------------------------------------------------------------------
async function handleHelpFaqGet(c: AppContext) {
  const sess = c.get("adminSession")!;
  const [subsRes, notifications] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM launch_subscribers ORDER BY created_at DESC LIMIT 500").all<LaunchSubscriberRecord>(),
    getBackofficeNotifications(c.env.DB),
  ]);

  const subscribers = subsRes.results ?? [];
  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  return c.html(
    renderBackofficeLayout({
      title: `Guide & Liste d'attente · ${EVENT_META.brandName}`,
      activePage: "help_faq",
      user: sess.user,
      content: renderHelpFaqView({
        subscribers,
        subscriberCount: subscribers.length,
      }),
      csrfToken,
      cspNonce: c.get("cspNonce"),
      flash,
      notifications,
    })
  );
}

backofficeRoutes.get("/backoffice/aide-faq", requireBackoffice, handleHelpFaqGet);
backofficeRoutes.get("/backoffice/aide-faq/", requireBackoffice, handleHelpFaqGet);
backofficeRoutes.get("/backoffice/aide", requireBackoffice, handleHelpFaqGet);
backofficeRoutes.get("/backoffice/aide/", requireBackoffice, handleHelpFaqGet);

// ---------------------------------------------------------------------------
// GET / POST /backoffice/profil
// ---------------------------------------------------------------------------
async function handleProfileGet(c: AppContext) {
  const sess = c.get("adminSession")!;
  const [userRow, usersList, notifications] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(sess.user.id).first<UserRecord>(),
    listAdminAndCheckinUsers(c.env.DB),
    getBackofficeNotifications(c.env.DB),
  ]);
  if (!userRow) return c.redirect("/backoffice/login/", 303);

  const hasPendingTotpSecret = Boolean(userRow.totp_secret && userRow.is_2fa_enabled === 0);
  let pendingQrSvg: string | undefined;
  if (hasPendingTotpSecret) {
    const uri = buildTotpUri(userRow.totp_secret, userRow.username);
    pendingQrSvg = await QRCode.toString(uri, { type: "svg", margin: 1 });
  }

  const activeAdminCount = usersList.filter(
    (u) =>
      u.is_active &&
      (u.role === "TECH_ADMIN" || u.role === "FINANCE_ADMIN" || u.is_superuser)
  ).length;

  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  return c.html(
    renderBackofficeLayout({
      title: `Profil & Sécurité 2FA · ${EVENT_META.brandName}`,
      activePage: "profile",
      user: toPublicUser(userRow),
      content: renderProfileView({
        user: toPublicUser(userRow),
        rawUser: {
          totp_secret: userRow.totp_secret,
          is_2fa_enabled: userRow.is_2fa_enabled,
        },
        csrfToken,
        requireAdmin2fa: is2faRequiredForUser(c.env, { ...userRow, is_2fa_enabled: 0 }),
        qrSvg: pendingQrSvg,
        allUsers: usersList,
        activeAdminCount,
        maxAdmins: Number(c.env.MAX_ADMIN_USERS) || 3,
      }),
      csrfToken,
      cspNonce: c.get("cspNonce"),
      flash,
      notifications,
    })
  );
}

async function handleProfilePost(c: AppContext) {
  const sess = c.get("adminSession")!;
  const form = await c.req.formData();
  const action = strField(form, "action", 40);
  const nowMs = Date.now();

  const userRow = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?")
    .bind(sess.user.id)
    .first<UserRecord>();
  if (!userRow) return c.redirect("/backoffice/login/", 303);

  if (action === "change_password") {
    const currentPassword =
      typeof form.get("current_password") === "string" ? String(form.get("current_password")) : "";
    const newPassword =
      typeof form.get("new_password") === "string" ? String(form.get("new_password")) : "";
    const confirmPassword =
      typeof form.get("confirm_password") === "string" ? String(form.get("confirm_password")) : "";

    const validCurrent = await verifyPassword(currentPassword, userRow.password_hash);
    if (!validCurrent) {
      await setFlash(c, "error", "Le mot de passe actuel est incorrect.");
      return c.redirect("/backoffice/profil/", 303);
    }
    if (newPassword.length < 10) {
      await setFlash(c, "error", "Le nouveau mot de passe doit comporter au moins 10 caractères.");
      return c.redirect("/backoffice/profil/", 303);
    }
    if (newPassword !== confirmPassword) {
      await setFlash(c, "error", "Les deux nouveaux mots de passe ne correspondent pas.");
      return c.redirect("/backoffice/profil/", 303);
    }

    const newHash = await hashPassword(newPassword);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(
        newHash,
        nowMs,
        userRow.id
      ),
      c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?").bind(
        userRow.id,
        sess.session_id
      ),
    ]);

    await logAudit(c.env.DB, {
      actorId: userRow.id,
      action: "CHANGE_PASSWORD",
      targetType: "user",
      targetId: userRow.id,
      ipAddress: getClientIp(c),
      nowMs,
    });

    await setFlash(
      c,
      "success",
      "Mot de passe mis à jour. Toutes vos autres sessions ont été fermées."
    );
    return c.redirect("/backoffice/profil/", 303);
  }

  if (action === "setup_2fa") {
    const secret = generateTotpSecret();
    await c.env.DB.prepare(
      "UPDATE users SET totp_secret = ?, is_2fa_enabled = 0, updated_at = ? WHERE id = ?"
    )
      .bind(secret, nowMs, userRow.id)
      .run();

    await logAudit(c.env.DB, {
      actorId: userRow.id,
      action: "SETUP_2FA_INITIATED",
      targetType: "user",
      targetId: userRow.id,
      ipAddress: getClientIp(c),
      nowMs,
    });

    await setFlash(
      c,
      "info",
      "Clé 2FA générée. Scannez le code QR puis saisissez le premier code à 6 chiffres."
    );
    return c.redirect("/backoffice/profil/", 303);
  }

  if (action === "enable_2fa") {
    const code = strField(form, "code", 16);
    if (!userRow.totp_secret) {
      await setFlash(c, "error", "Veuillez d'abord générer une clé secrète 2FA.");
      return c.redirect("/backoffice/profil/", 303);
    }
    const check = await verifyTotp(userRow.totp_secret, code);
    if (!check.valid || check.step === null) {
      await setFlash(c, "error", "Code TOTP invalide. Vérifiez le code à 6 chiffres.");
      return c.redirect("/backoffice/profil/", 303);
    }

    const res = await c.env.DB.prepare(
      `UPDATE users
       SET is_2fa_enabled = 1, last_totp_step = ?, updated_at = ?
       WHERE id = ? AND COALESCE(last_totp_step, -1) < ?`
    )
      .bind(check.step, nowMs, userRow.id, check.step)
      .run();

    if ((res.meta.changes ?? 0) !== 1) {
      await setFlash(c, "error", "Ce code TOTP a déjà été utilisé. Attendez le prochain intervalle.");
      return c.redirect("/backoffice/profil/", 303);
    }

    await markAdminSessionOtpVerified(c);
    await logAudit(c.env.DB, {
      actorId: userRow.id,
      action: "ENABLE_2FA",
      targetType: "user",
      targetId: userRow.id,
      ipAddress: getClientIp(c),
      nowMs,
    });

    await setFlash(c, "success", "Double authentification TOTP activée avec succès.");
    return c.redirect("/backoffice/profil/", 303);
  }

  if (action === "disable_2fa") {
    if (c.env.REQUIRE_ADMIN_2FA === "true" && canAccessBackoffice(sess.user)) {
      return c.text(
        "La double authentification est obligatoire sur cet environnement.",
        403
      );
    }
    const currentPassword =
      typeof form.get("current_password") === "string" ? String(form.get("current_password")) : "";
    const totpCode = strField(form, "totp_code", 16);

    const passwordValid = await verifyPassword(currentPassword, userRow.password_hash);
    if (!passwordValid) {
      await setFlash(c, "error", "Mot de passe actuel invalide.");
      return c.redirect("/backoffice/profil/", 303);
    }

    const check = await verifyTotp(userRow.totp_secret, totpCode);
    if (!check.valid || check.step === null) {
      await setFlash(c, "error", "Code TOTP à 6 chiffres invalide.");
      return c.redirect("/backoffice/profil/", 303);
    }

    const res = await c.env.DB.prepare(
      `UPDATE users
       SET is_2fa_enabled = 0, totp_secret = '', last_totp_step = ?, updated_at = ?
       WHERE id = ? AND COALESCE(last_totp_step, -1) < ?`
    )
      .bind(check.step, nowMs, userRow.id, check.step)
      .run();

    if ((res.meta.changes ?? 0) !== 1) {
      await setFlash(c, "error", "Ce code TOTP a déjà été utilisé.");
      return c.redirect("/backoffice/profil/", 303);
    }

    await logAudit(c.env.DB, {
      actorId: userRow.id,
      action: "DISABLE_2FA",
      targetType: "user",
      targetId: userRow.id,
      ipAddress: getClientIp(c),
      nowMs,
    });

    await setFlash(c, "warning", "Double authentification 2FA désactivée.");
    return c.redirect("/backoffice/profil/", 303);
  }

  // Strict Finance-only account governance
  if (action === "create_user") {
    if (!canAccessFinance(sess.user)) {
      return c.text("Seul le Pôle Finance peut créer un compte utilisateur.", 403);
    }
    const username = strField(form, "username", 60).toLowerCase();
    const roleRaw = strField(form, "role", 30) as UserRole;
    const password = typeof form.get("password") === "string" ? String(form.get("password")) : "";

    if (!["TECH_ADMIN", "FINANCE_ADMIN", "CHECKIN_OPERATOR"].includes(roleRaw)) {
      await setFlash(c, "error", "Rôle utilisateur invalide.");
      return c.redirect("/backoffice/profil/", 303);
    }
    if (password.length < 10) {
      await setFlash(c, "error", "Le mot de passe initial doit contenir au moins 10 caractères.");
      return c.redirect("/backoffice/profil/", 303);
    }

    try {
      const passwordHash = await hashPassword(password);
      const created = await createUserWithGovernance(c.env.DB, {
        username,
        password_hash: passwordHash,
        first_name: strField(form, "first_name", 80),
        last_name: strField(form, "last_name", 80),
        email: strField(form, "email", 180),
        phone: strField(form, "phone", 40),
        role: roleRaw,
        is_superuser: false,
        is_active: true,
        nowMs,
      });

      await logAudit(c.env.DB, {
        actorId: sess.user.id,
        action: "CREATE_USER",
        targetType: "user",
        targetId: created.username,
        details: { role: created.role },
        ipAddress: getClientIp(c),
        nowMs,
      });

      await setFlash(c, "success", `Compte « ${created.username} » créé avec le rôle ${created.role}.`);
      return c.redirect("/backoffice/profil/", 303);
    } catch (err) {
      return handleAppError(c, err, "/backoffice/profil/");
    }
  }

  if (action === "toggle_user_active") {
    if (!canAccessFinance(sess.user)) {
      return c.text("Seul le Pôle Finance peut modifier le statut d'un compte.", 403);
    }
    const targetId = Number(strField(form, "target_user_id", 16));
    if (!Number.isInteger(targetId) || targetId < 1 || targetId === sess.user.id) {
      await setFlash(c, "error", "Opération de gouvernance non autorisée sur ce compte.");
      return c.redirect("/backoffice/profil/", 303);
    }
    const target = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?")
      .bind(targetId)
      .first<UserRecord>();
    if (!target) {
      await setFlash(c, "error", "Compte utilisateur introuvable.");
      return c.redirect("/backoffice/profil/", 303);
    }
    const nextActive = target.is_active === 1 ? 0 : 1;
    try {
      await c.env.DB.prepare("UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?")
        .bind(nextActive, nowMs, targetId)
        .run();
      if (nextActive === 0) {
        await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(targetId).run();
      }
      await logAudit(c.env.DB, {
        actorId: sess.user.id,
        action: "TOGGLE_USER_ACTIVE",
        targetType: "user",
        targetId: target.username,
        details: { is_active: nextActive },
        ipAddress: getClientIp(c),
        nowMs,
      });
      await setFlash(
        c,
        "success",
        `Compte « ${target.username} » ${nextActive === 1 ? "réactivé" : "désactivé"}.`
      );
      return c.redirect("/backoffice/profil/", 303);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("MAX_ADMINS_EXCEEDED")) {
        return handleAppError(
          c,
          new AppError(
            "MAX_ADMINS_EXCEEDED",
            "Gouvernance AJIR : maximum 3 administrateurs actifs autorisés.",
            409
          ),
          "/backoffice/profil/"
        );
      }
      throw err;
    }
  }

  await setFlash(c, "error", "Action de profil non reconnue.");
  return c.redirect("/backoffice/profil/", 303);
}

backofficeRoutes.get("/backoffice/profil", requireBackoffice, handleProfileGet);
backofficeRoutes.get("/backoffice/profil/", requireBackoffice, handleProfileGet);
backofficeRoutes.post("/backoffice/profil", requireBackoffice, handleProfilePost);
backofficeRoutes.post("/backoffice/profil/", requireBackoffice, handleProfilePost);

// ---------------------------------------------------------------------------
// GET/POST /backoffice/adhesions & GET /backoffice/adhesions/export.csv
// ---------------------------------------------------------------------------
interface MembershipFilterInput {
  q: string;
  status: string;
  engagement: string;
  grade: string;
}

async function queryMembershipApplications(
  db: D1Database,
  filters: MembershipFilterInput
): Promise<MembershipApplicationRecord[]> {
  const clauses: string[] = [];
  const binds: Array<string | number> = [];

  if (filters.status && filters.status !== "ALL" && ALLOWED_STATUSES.has(filters.status)) {
    clauses.push("m.status = ?");
    binds.push(filters.status);
  }
  if (
    filters.engagement &&
    filters.engagement !== "ALL" &&
    ALLOWED_ENGAGEMENT_TYPES.has(filters.engagement)
  ) {
    clauses.push("m.engagement_type = ?");
    binds.push(filters.engagement);
  }
  if (filters.grade && filters.grade !== "ALL" && ALLOWED_GRADES.has(filters.grade)) {
    clauses.push("m.desired_grade = ?");
    binds.push(filters.grade);
  }
  if (filters.q) {
    const like = `%${filters.q.toLowerCase()}%`;
    clauses.push(
      `(LOWER(m.reference) LIKE ? OR LOWER(m.first_name) LIKE ? OR LOWER(m.last_name) LIKE ? OR LOWER(m.email) LIKE ? OR LOWER(m.phone) LIKE ? OR LOWER(m.city_country) LIKE ? OR LOWER(m.organization_sector) LIKE ?)`
    );
    binds.push(like, like, like, like, like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const sql = `SELECT m.*, u.username AS reviewed_by_username
    FROM membership_applications m
    LEFT JOIN users u ON u.id = m.reviewed_by_id
    ${whereSql}
    ORDER BY m.created_at DESC
    LIMIT 500`;

  const stmt = binds.length > 0 ? db.prepare(sql).bind(...binds) : db.prepare(sql);
  const res = await stmt.all<MembershipApplicationRecord>();
  return res.results ?? [];
}

async function handleMembershipsGet(c: AppContext) {
  const sess = c.get("adminSession")!;
  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  const filters: MembershipFilterInput = {
    q: (c.req.query("q") ?? "").trim().slice(0, 100),
    status: (c.req.query("status") ?? "ALL").trim().toUpperCase(),
    engagement: (c.req.query("engagement") ?? "ALL").trim().toUpperCase(),
    grade: (c.req.query("grade") ?? "ALL").trim().toUpperCase(),
  };

  const [applications, countsRes, notifications] = await Promise.all([
    queryMembershipApplications(c.env.DB, filters),
    c.env.DB.prepare(
      `SELECT status, COUNT(*) AS cnt FROM membership_applications GROUP BY status`
    ).all<{ status: MembershipStatus; cnt: number }>(),
    getBackofficeNotifications(c.env.DB),
  ]);

  const countMap: Record<string, number> = {};
  for (const row of countsRes.results ?? []) {
    countMap[row.status] = Number(row.cnt ?? 0);
  }
  const counts = {
    newCount: countMap.NEW ?? 0,
    reviewingCount: countMap.REVIEWING ?? 0,
    approvedCount: countMap.APPROVED ?? 0,
    rejectedCount: countMap.REJECTED ?? 0,
    total:
      (countMap.NEW ?? 0) +
      (countMap.REVIEWING ?? 0) +
      (countMap.APPROVED ?? 0) +
      (countMap.REJECTED ?? 0),
  };

  const base = (c.env.SITE_BASE_URL || "https://ajir-cameroun.merlodassi36.workers.dev").replace(
    /\/+$/,
    ""
  );
  const shareUrl = `${base}/rejoindre/`;

  return c.html(
    renderBackofficeLayout({
      title: `Adhésions AJIR · ${EVENT_META.brandName}`,
      activePage: "memberships",
      user: sess.user,
      content: renderBackofficeMembershipsView({
        applications,
        counts,
        filters,
        csrfToken,
        cspNonce: c.get("cspNonce"),
        shareUrl,
      }),
      csrfToken,
      cspNonce: c.get("cspNonce"),
      flash,
      notifications,
      searchQuery: filters.q,
    })
  );
}

async function handleMembershipsPost(c: AppContext) {
  const sess = c.get("adminSession")!;
  const form = await c.req.formData();
  const appId = Number(strField(form, "application_id", 20));
  const nextStatus = strField(form, "status", 20).toUpperCase() as MembershipStatus;
  const adminNotes = strField(form, "admin_notes", 500);

  if (!Number.isInteger(appId) || appId < 1 || !ALLOWED_STATUSES.has(nextStatus)) {
    await setFlash(c, "error", "Paramètres de mise à jour de candidature invalides.");
    return c.redirect("/backoffice/adhesions/", 303);
  }

  const existing = await c.env.DB.prepare(
    "SELECT id, reference, first_name, last_name FROM membership_applications WHERE id = ?"
  )
    .bind(appId)
    .first<{ id: number; reference: string; first_name: string; last_name: string }>();

  if (!existing) {
    await setFlash(c, "error", "Candidature d'adhésion introuvable.");
    return c.redirect("/backoffice/adhesions/", 303);
  }

  const nowMs = Date.now();
  await c.env.DB.prepare(
    `UPDATE membership_applications
     SET status = ?, admin_notes = ?, reviewed_by_id = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(nextStatus, adminNotes, sess.user.id, nowMs, appId)
    .run();

  await logAudit(c.env.DB, {
    actorId: sess.user.id,
    action: "MEMBERSHIP_APPLICATION_UPDATED",
    targetType: "membership_application",
    targetId: existing.reference,
    details: { status: nextStatus },
    ipAddress: getClientIp(c),
    nowMs,
  });

  await setFlash(
    c,
    "success",
    `Dossier ${existing.reference} (${existing.first_name} ${existing.last_name}) mis à jour : ${
      MEMBERSHIP_STATUS_LABELS[nextStatus] ?? nextStatus
    }.`
  );
  return c.redirect("/backoffice/adhesions/", 303);
}

async function handleExportMembershipsCsv(c: AppContext) {
  const sess = c.get("adminSession")!;
  const rows = await queryMembershipApplications(c.env.DB, {
    q: (c.req.query("q") ?? "").trim().slice(0, 100),
    status: (c.req.query("status") ?? "ALL").trim().toUpperCase(),
    engagement: (c.req.query("engagement") ?? "ALL").trim().toUpperCase(),
    grade: (c.req.query("grade") ?? "ALL").trim().toUpperCase(),
  });
  const csvBytes = exportCsvMemberships(rows);

  await logAudit(c.env.DB, {
    actorId: sess.user.id,
    action: "EXPORT_MEMBERSHIPS_CSV",
    targetType: "membership_applications",
    targetId: rows.length,
    ipAddress: getClientIp(c),
  });

  return new Response(csvBytes, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="ajir-cameroun-adhesions.csv"',
      "Cache-Control": "no-store",
    },
  });
}

backofficeRoutes.get("/backoffice/adhesions", requireBackoffice, handleMembershipsGet);
backofficeRoutes.get("/backoffice/adhesions/", requireBackoffice, handleMembershipsGet);
backofficeRoutes.post("/backoffice/adhesions", requireBackoffice, handleMembershipsPost);
backofficeRoutes.post("/backoffice/adhesions/", requireBackoffice, handleMembershipsPost);
backofficeRoutes.get(
  "/backoffice/adhesions/export.csv",
  requireBackoffice,
  handleExportMembershipsCsv
);
backofficeRoutes.get(
  "/backoffice/adhesions/export.csv/",
  requireBackoffice,
  handleExportMembershipsCsv
);
