/**
 * CinetPay v2 payment initiation, local sandbox simulator, server-to-server webhook,
 * and hardened return URL routes for AJIR Cameroun 2027.
 */
import { Hono } from "hono";
import {
  authorizeBuyerOrder,
  getClientIp,
  getDownloadSecret,
  getQrSecret,
  setBuyerSessionCookie,
  verifySignedDownloadSig,
} from "../lib/auth";
import {
  assertCinetPayConfig,
  checkCinetPayPayment,
  CinetPayError,
  initCinetPayPayment,
  isSimulatorActive,
} from "../lib/cinetpay";
import { randomHex, timingSafeEqualStrings } from "../lib/crypto";
import {
  expireStaleOrders,
  fulfillPaidOrderWithStatus,
  getOrderByReference,
  logAudit,
} from "../lib/db";
import { sendTicketsEmail } from "../lib/email";
import { computeEstimatedFee, inferPaymentChannel } from "../lib/pricing";
import {
  renderPaymentErrorView,
  renderPaymentReturnNeutralPage,
  renderSimulatorPage,
} from "../views/checkout";
import type {
  AppContext,
  AppEnv,
  AppVariables,
  OrderWithDetails,
  PaymentChannel,
  PaymentTransactionRecord,
} from "../types";

export const paymentsRoutes = new Hono<{
  Bindings: AppEnv;
  Variables: AppVariables;
}>();

const ALLOWED_SIMULATOR_CHANNELS = new Set<PaymentChannel>([
  "MOMO_MTN",
  "ORANGE_MONEY",
  "CARD",
  "EXPRESS_UNION",
]);

function getAssetsBinding(c: AppContext): Fetcher | undefined {
  return (c.env as { ASSETS?: Fetcher }).ASSETS;
}

function runInBackground(c: AppContext, promise: Promise<unknown>): void {
  const safe = promise.catch((err) => {
    console.error("[AJIR payment background error]", err instanceof Error ? err.message : String(err));
  });
  try {
    const ctx = c.executionCtx;
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(safe);
      return;
    }
  } catch {
    // Hono throws when ExecutionContext is absent in unit tests
  }
  void safe;
}

async function grantBuyerAccess(
  c: AppContext,
  opts: { addOrders?: string[]; addTickets?: string[] }
): Promise<void> {
  const current = c.get("buyerSession");
  const orders = [...(current?.authorized_orders ?? [])];
  const tickets = [...(current?.authorized_tickets ?? [])];

  for (const raw of opts.addOrders ?? []) {
    const ref = raw.trim().toUpperCase();
    if (ref && !orders.includes(ref)) orders.push(ref);
  }
  for (const raw of opts.addTickets ?? []) {
    const code = raw.trim().toUpperCase();
    if (code && !tickets.includes(code)) tickets.push(code);
  }

  await setBuyerSessionCookie(c, {
    authorized_orders: orders.slice(-25),
    authorized_tickets: tickets.slice(-25),
    exp: Date.now() + 7 * 24 * 3600 * 1000,
  });
}

function getCinetPayErrorStatus(err: unknown, fallback = 502): number {
  if (err && typeof err === "object") {
    const rec = err as { statusCode?: unknown; status?: unknown };
    if (typeof rec.statusCode === "number" && rec.statusCode >= 400 && rec.statusCode < 600) {
      return rec.statusCode;
    }
    if (typeof rec.status === "number" && rec.status >= 400 && rec.status < 600) {
      return rec.status;
    }
  }
  return fallback;
}

async function parseFormOrJsonBody(c: AppContext): Promise<Record<string, string>> {
  const ct = (c.req.header("Content-Type") || "").toLowerCase();
  if (ct.includes("multipart/form-data")) {
    try {
      const fd = await c.req.formData();
      const out: Record<string, string> = {};
      fd.forEach((value, key) => {
        if (typeof value === "string") out[key] = value;
      });
      return out;
    } catch {
      return {};
    }
  }

  let rawText = "";
  try {
    rawText = await c.req.text();
  } catch {
    return {};
  }

  const trimmed = rawText.trim();
  if (!trimmed) return {};

  if (ct.includes("application/json") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v !== null && v !== undefined) out[k] = String(v);
        }
        return out;
      }
    } catch {
      // fallback to URLSearchParams
    }
  }

  try {
    const params = new URLSearchParams(trimmed);
    const out: Record<string, string> = {};
    params.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  } catch {
    return {};
  }
}

async function getOrderByIdWithDetails(
  db: D1Database,
  orderId: number
): Promise<OrderWithDetails | null> {
  return db
    .prepare(
      `SELECT o.*, c.code AS category_code, c.name AS category_name, p.code AS promo_code
       FROM orders o
       JOIN ticket_categories c ON c.id = o.category_id
       LEFT JOIN promo_codes p ON p.id = o.promo_code_id
       WHERE o.id = ?`
    )
    .bind(orderId)
    .first<OrderWithDetails>();
}

// ---------------------------------------------------------------------------
// 1. Payment initiation: GET /payments/init/:ref
// ---------------------------------------------------------------------------
async function handlePaymentInit(c: AppContext): Promise<Response> {
  const ref = (c.req.param("ref") || "").trim().toUpperCase();
  const config = c.get("siteConfig");

  if (!authorizeBuyerOrder(c, ref)) {
    return c.html(
      renderPaymentErrorView({
        title: "Accès refusé",
        message:
          "Cette session n'est pas autorisée à initier le paiement pour cette commande. Veuillez reprendre votre réservation ou retrouver votre billet.",
        backHref: "/billets/acheter/",
        backLabel: "Prendre un billet",
        secondaryHref: "/billets/retrouver/",
        secondaryLabel: "Retrouver mon billet",
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      403
    );
  }

  let order = await getOrderByReference(c.env.DB, ref);
  if (!order) {
    return c.html(
      renderPaymentErrorView({
        title: "Commande introuvable",
        message: "Aucune commande ne correspond à cette référence.",
        backHref: "/billets/acheter/",
        backLabel: "Retour à la billetterie",
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      404
    );
  }

  if (order.status === "PAID") {
    return c.redirect(`/billets/commande/${encodeURIComponent(order.reference)}/`, 303);
  }

  const nowMs = Date.now();
  if (order.status === "PENDING" && order.expires_at <= nowMs) {
    await expireStaleOrders(c.env.DB, nowMs);
    order = (await getOrderByReference(c.env.DB, ref)) ?? order;
  }

  if (order.status !== "PENDING" || order.expires_at <= nowMs) {
    return c.html(
      renderPaymentErrorView({
        title: "Réservation expirée ou clôturée",
        message:
          "Le délai de réservation de 15 minutes est dépassé ou cette commande n'est plus active. Veuillez effectuer une nouvelle réservation.",
        backHref: "/billets/acheter/",
        backLabel: "Nouvelle réservation",
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      409
    );
  }

  try {
    assertCinetPayConfig(c.env);
  } catch (err) {
    const status = getCinetPayErrorStatus(err, 503);
    const msg =
      err instanceof Error
        ? err.message
        : "La configuration du prestataire de paiement est incomplète.";
    return c.html(
      renderPaymentErrorView({
        title: "Service de paiement temporairement indisponible",
        message: msg,
        backHref: `/billets/commande/${encodeURIComponent(order.reference)}/`,
        backLabel: "Voir ma commande",
        secondaryHref: "/billets/acheter/",
        secondaryLabel: "Billetterie",
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      status as 502 | 503
    );
  }

  const transactionId = `AJ${order.reference.replace("AJIR-", "")}-${randomHex(3).toUpperCase()}`.slice(
    0,
    30
  );

  let initRes;
  try {
    initRes = await initCinetPayPayment(c.env, order, transactionId);
  } catch (err) {
    const status = err instanceof CinetPayError ? getCinetPayErrorStatus(err, 502) : 502;
    const msg =
      err instanceof Error
        ? err.message
        : "Impossible d'initialiser la session de paiement CinetPay.";
    return c.html(
      renderPaymentErrorView({
        title: "Erreur d'initialisation du paiement",
        message: msg,
        backHref: `/payments/init/${encodeURIComponent(order.reference)}/`,
        backLabel: "Réessayer le paiement",
        secondaryHref: `/billets/commande/${encodeURIComponent(order.reference)}/`,
        secondaryLabel: "Voir ma commande",
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      status as 502 | 503
    );
  }

  await c.env.DB.prepare(
    `INSERT INTO payment_transactions (
      order_id, transaction_id, cinetpay_payment_token, cinetpay_transaction_id,
      notify_token, payment_url, channel, amount_xaf, estimated_cinetpay_fee_xaf,
      status, is_sandbox, raw_init_response, raw_check_response,
      verified_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'UNKNOWN', ?, 0, 'INITIATED', ?, ?, '{}', NULL, ?, ?)`
  )
    .bind(
      order.id,
      transactionId,
      initRes.paymentToken || "",
      initRes.cinetpayTransactionId || "",
      initRes.notifyToken || "",
      initRes.paymentUrl || "",
      order.total_amount_xaf,
      initRes.isSandbox ? 1 : 0,
      JSON.stringify(initRes.raw ?? {}),
      nowMs,
      nowMs
    )
    .run();

  return c.redirect(initRes.paymentUrl, 302);
}

paymentsRoutes.get("/payments/init/:ref", handlePaymentInit);
paymentsRoutes.get("/payments/init/:ref/", handlePaymentInit);

// ---------------------------------------------------------------------------
// 2. Local sandbox simulator: GET/POST /payments/simulateur/:ref
// ---------------------------------------------------------------------------
async function loadSimulatorOrderContext(
  c: AppContext,
  ref: string
): Promise<
  | { kind: "response"; response: Response }
  | { kind: "ok"; order: OrderWithDetails; nowMs: number }
> {
  const config = c.get("siteConfig");

  if (!isSimulatorActive(c.env)) {
    return {
      kind: "response",
      response: c.html(
        renderPaymentErrorView({
          title: "Simulateur désactivé",
          message: "Le simulateur de paiement local n'est pas autorisé dans cet environnement.",
          backHref: "/",
          backLabel: "Retour à l'accueil",
          siteConfig: config,
          csrfToken: c.get("csrfToken"),
        }),
        403
      ),
    };
  }

  if (!authorizeBuyerOrder(c, ref)) {
    return {
      kind: "response",
      response: c.html(
        renderPaymentErrorView({
          title: "Accès refusé",
          message: "Votre session n'est pas autorisée à accéder au paiement de cette commande.",
          backHref: "/billets/acheter/",
          backLabel: "Retour à la billetterie",
          siteConfig: config,
          csrfToken: c.get("csrfToken"),
        }),
        403
      ),
    };
  }

  let order = await getOrderByReference(c.env.DB, ref);
  if (!order) {
    return {
      kind: "response",
      response: c.html(
        renderPaymentErrorView({
          title: "Commande introuvable",
          message: "Aucune commande ne correspond à cette référence.",
          backHref: "/billets/acheter/",
          backLabel: "Retour à la billetterie",
          siteConfig: config,
          csrfToken: c.get("csrfToken"),
        }),
        404
      ),
    };
  }

  if (order.status === "PAID") {
    return {
      kind: "response",
      response: c.redirect(`/billets/commande/${encodeURIComponent(order.reference)}/`, 303),
    };
  }

  const nowMs = Date.now();
  if (order.status === "PENDING" && order.expires_at <= nowMs) {
    await expireStaleOrders(c.env.DB, nowMs);
    order = (await getOrderByReference(c.env.DB, ref)) ?? order;
  }

  if (order.status !== "PENDING" || order.expires_at <= nowMs) {
    return {
      kind: "response",
      response: c.html(
        renderPaymentErrorView({
          title: "Réservation expirée ou clôturée",
          message:
            "Le délai de réservation de 15 minutes est dépassé. Veuillez créer une nouvelle réservation.",
          backHref: "/billets/acheter/",
          backLabel: "Nouvelle réservation",
          siteConfig: config,
          csrfToken: c.get("csrfToken"),
        }),
        409
      ),
    };
  }

  return { kind: "ok", order, nowMs };
}

async function handleSimulatorGet(c: AppContext): Promise<Response> {
  const ref = (c.req.param("ref") || "").trim().toUpperCase();
  const ctx = await loadSimulatorOrderContext(c, ref);
  if (ctx.kind === "response") return ctx.response;

  return c.html(
    renderSimulatorPage({
      order: ctx.order,
      siteConfig: c.get("siteConfig"),
      csrfToken: c.get("csrfToken"),
      cspNonce: c.get("cspNonce"),
      flash: c.get("flash"),
    })
  );
}

async function handleSimulatorPost(c: AppContext): Promise<Response> {
  const ref = (c.req.param("ref") || "").trim().toUpperCase();
  const ctx = await loadSimulatorOrderContext(c, ref);
  if (ctx.kind === "response") return ctx.response;

  const { order, nowMs } = ctx;
  const config = c.get("siteConfig");
  const body = await parseFormOrJsonBody(c);
  const action = (body.action || "accept").trim().toLowerCase();
  const rawChannel = (body.channel || "MOMO_MTN").trim().toUpperCase() as PaymentChannel;
  const channel: PaymentChannel = ALLOWED_SIMULATOR_CHANNELS.has(rawChannel)
    ? rawChannel
    : "MOMO_MTN";

  let tx = await c.env.DB.prepare(
    `SELECT * FROM payment_transactions WHERE order_id = ? ORDER BY id DESC LIMIT 1`
  )
    .bind(order.id)
    .first<PaymentTransactionRecord>();

  if (!tx) {
    const transactionId = `AJ${order.reference.replace("AJIR-", "")}-${randomHex(3).toUpperCase()}`.slice(
      0,
      30
    );
    await c.env.DB.prepare(
      `INSERT INTO payment_transactions (
        order_id, transaction_id, cinetpay_payment_token, cinetpay_transaction_id,
        notify_token, payment_url, channel, amount_xaf, estimated_cinetpay_fee_xaf,
        status, is_sandbox, raw_init_response, raw_check_response,
        verified_at, created_at, updated_at
      ) VALUES (?, ?, '', ?, '', ?, ?, ?, 0, 'INITIATED', 1, '{}', '{}', NULL, ?, ?)`
    )
      .bind(
        order.id,
        transactionId,
        transactionId,
        `/payments/simulateur/${order.reference}/`,
        channel,
        order.total_amount_xaf,
        nowMs,
        nowMs
      )
      .run();

    tx = await c.env.DB.prepare(
      `SELECT * FROM payment_transactions WHERE transaction_id = ?`
    )
      .bind(transactionId)
      .first<PaymentTransactionRecord>();
  }

  if (!tx) {
    return c.html(
      renderPaymentErrorView({
        title: "Erreur transaction simulateur",
        message: "Impossible d'enregistrer la transaction simulée.",
        backHref: `/payments/simulateur/${encodeURIComponent(order.reference)}/`,
        backLabel: "Réessayer",
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      500
    );
  }

  if (action === "decline") {
    await c.env.DB.prepare(
      `UPDATE payment_transactions
       SET status = 'REFUSED', channel = ?, raw_check_response = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        channel,
        JSON.stringify({ simulator: true, action: "decline", channel }),
        nowMs,
        tx.id
      )
      .run();

    await logAudit(c.env.DB, {
      action: "PAYMENT_SIMULATOR_DECLINED",
      targetType: "order",
      targetId: order.reference,
      details: { transaction_id: tx.transaction_id, channel },
      ipAddress: getClientIp(c),
      nowMs,
    });

    return c.html(
      renderPaymentErrorView({
        title: "Paiement refusé (simulation)",
        message:
          "Le paiement simulé a été refusé. Votre réservation reste disponible pendant la fenêtre de 15 minutes si vous souhaitez réessayer.",
        backHref: `/payments/init/${encodeURIComponent(order.reference)}/`,
        backLabel: "Réessayer le paiement",
        secondaryHref: `/billets/commande/${encodeURIComponent(order.reference)}/`,
        secondaryLabel: "Voir ma commande",
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      200
    );
  }

  const estimatedFee = computeEstimatedFee(order.total_amount_xaf, channel, config);
  await c.env.DB.prepare(
    `UPDATE payment_transactions
     SET status = 'ACCEPTED',
         channel = ?,
         estimated_cinetpay_fee_xaf = ?,
         verified_at = ?,
         updated_at = ?
     WHERE id = ?`
  )
    .bind(channel, estimatedFee, nowMs, nowMs, tx.id)
    .run();

  const { tickets, newlyFulfilled } = await fulfillPaidOrderWithStatus(
    c.env.DB,
    order.id,
    getQrSecret(c.env),
    {}
  );

  await grantBuyerAccess(c, {
    addOrders: [order.reference],
    addTickets: tickets.map((t) => t.ticket_code),
  });

  if (newlyFulfilled) {
    runInBackground(
      c,
      (async () => {
        await sendTicketsEmail(c.env, {
          recipientEmail: order.buyer_email,
          recipientName: `${order.buyer_first_name} ${order.buyer_last_name}`.trim(),
          tickets,
          order,
          config,
          assets: getAssetsBinding(c),
        });
      })()
    );
  }

  await logAudit(c.env.DB, {
    action: "PAYMENT_SIMULATOR_ACCEPTED",
    targetType: "order",
    targetId: order.reference,
    details: {
      transaction_id: tx.transaction_id,
      channel,
      amount_xaf: order.total_amount_xaf,
      estimated_fee_xaf: estimatedFee,
    },
    ipAddress: getClientIp(c),
    nowMs,
  });

  return c.redirect(`/billets/commande/${encodeURIComponent(order.reference)}/`, 303);
}

paymentsRoutes.get("/payments/simulateur/:ref", handleSimulatorGet);
paymentsRoutes.get("/payments/simulateur/:ref/", handleSimulatorGet);
paymentsRoutes.post("/payments/simulateur/:ref", handleSimulatorPost);
paymentsRoutes.post("/payments/simulateur/:ref/", handleSimulatorPost);

// ---------------------------------------------------------------------------
// 3. Server-to-server CinetPay webhook: POST /payments/webhook/cinetpay
// ---------------------------------------------------------------------------
async function handleCinetPayWebhook(c: AppContext): Promise<Response> {
  if (isSimulatorActive(c.env)) {
    return c.json(
      { ok: false, error: "Webhook CinetPay refusé lorsque le simulateur est actif." },
      403
    );
  }

  const body = await parseFormOrJsonBody(c);
  const transactionId = (
    body.merchant_transaction_id ||
    body.cpm_trans_id ||
    body.transaction_id ||
    ""
  ).trim();

  if (!transactionId) {
    return c.json({ ok: false, error: "Identifiant de transaction manquant." }, 400);
  }

  const tx = await c.env.DB.prepare(
    `SELECT * FROM payment_transactions WHERE transaction_id = ? LIMIT 1`
  )
    .bind(transactionId)
    .first<PaymentTransactionRecord>();

  if (!tx) {
    return c.json({ ok: false, error: "Transaction introuvable." }, 404);
  }

  const order = await getOrderByIdWithDetails(c.env.DB, tx.order_id);
  if (!order) {
    return c.json({ ok: false, error: "Commande introuvable." }, 404);
  }

  if (tx.notify_token && tx.notify_token.trim() !== "") {
    const receivedToken = (
      body.notify_token ||
      body.token ||
      c.req.header("X-Token") ||
      c.req.header("x-token") ||
      c.req.query("token") ||
      ""
    ).trim();

    if (!receivedToken) {
      return c.json({ ok: false, error: "Jeton de notification manquant." }, 403);
    }

    const tokenMatches = await timingSafeEqualStrings(
      tx.notify_token.trim(),
      receivedToken
    );
    if (!tokenMatches) {
      return c.json({ ok: false, error: "Jeton de notification invalide." }, 403);
    }
  }

  let check;
  try {
    check = await checkCinetPayPayment(c.env, tx.transaction_id);
  } catch (err) {
    const status = err instanceof CinetPayError ? getCinetPayErrorStatus(err, 502) : 502;
    return c.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Erreur de vérification CinetPay.",
      },
      status as 502 | 503
    );
  }

  const nowMs = Date.now();
  const config = c.get("siteConfig");

  if (!check.verified) {
    const nextStatus =
      check.status === "REFUSED" || check.status === "CANCELLED"
        ? check.status
        : tx.status;
    await c.env.DB.prepare(
      `UPDATE payment_transactions
       SET status = CASE WHEN status = 'INITIATED' THEN ? ELSE status END,
           raw_check_response = ?,
           updated_at = ?
       WHERE id = ?`
    )
      .bind(nextStatus, JSON.stringify(check.raw ?? {}), nowMs, tx.id)
      .run();

    return c.text("IGNORED", 200);
  }

  if (
    check.merchantTransactionId !== tx.transaction_id ||
    typeof check.amount !== "number" ||
    check.amount !== order.total_amount_xaf
  ) {
    await logAudit(c.env.DB, {
      action: "PAYMENT_WEBHOOK_MISMATCH",
      targetType: "order",
      targetId: order.reference,
      details: {
        expected_tx: tx.transaction_id,
        got_tx: check.merchantTransactionId,
        expected_amount: order.total_amount_xaf,
        got_amount: check.amount,
      },
      ipAddress: getClientIp(c),
      nowMs,
    });
    return c.json(
      { ok: false, error: "Montant ou identifiant de transaction non conforme." },
      400
    );
  }

  const channel = inferPaymentChannel(check.paymentMethod);
  const estimatedFee = computeEstimatedFee(order.total_amount_xaf, channel, config);

  await c.env.DB.prepare(
    `UPDATE payment_transactions
     SET status = 'ACCEPTED',
         channel = ?,
         estimated_cinetpay_fee_xaf = ?,
         raw_check_response = ?,
         verified_at = COALESCE(verified_at, ?),
         updated_at = ?
     WHERE id = ? AND status != 'ACCEPTED'
     RETURNING id`
  )
    .bind(
      channel,
      estimatedFee,
      JSON.stringify(check.raw ?? {}),
      nowMs,
      nowMs,
      tx.id
    )
    .first<{ id: number }>();

  const { tickets, newlyFulfilled } = await fulfillPaidOrderWithStatus(
    c.env.DB,
    order.id,
    getQrSecret(c.env),
    {}
  );

  if (newlyFulfilled) {
    await logAudit(c.env.DB, {
      action: "PAYMENT_CINETPAY_ACCEPTED",
      targetType: "order",
      targetId: order.reference,
      details: {
        transaction_id: tx.transaction_id,
        channel,
        amount_xaf: order.total_amount_xaf,
      },
      ipAddress: getClientIp(c),
      nowMs,
    });

    runInBackground(
      c,
      (async () => {
        await sendTicketsEmail(c.env, {
          recipientEmail: order.buyer_email,
          recipientName: `${order.buyer_first_name} ${order.buyer_last_name}`.trim(),
          tickets,
          order,
          config,
          assets: getAssetsBinding(c),
        });
      })()
    );
  }

  return c.text("OK", 200);
}

paymentsRoutes.post("/payments/webhook/cinetpay", handleCinetPayWebhook);
paymentsRoutes.post("/payments/webhook/cinetpay/", handleCinetPayWebhook);

// ---------------------------------------------------------------------------
// 4. Hardened return URL: GET /payments/retour/:ref
//    NEVER grants buyer session cookie without existing proof!
// ---------------------------------------------------------------------------
async function handlePaymentReturn(c: AppContext): Promise<Response> {
  const ref = (c.req.param("ref") || "").trim().toUpperCase();
  const exp = c.req.query("exp") ?? "";
  const sig = c.req.query("sig") ?? "";
  const config = c.get("siteConfig");

  const hasSession = authorizeBuyerOrder(c, ref);
  const hasSig = await verifySignedDownloadSig(ref, exp, sig, getDownloadSecret(c.env));

  if (!hasSession && !hasSig) {
    return c.html(
      renderPaymentReturnNeutralPage({
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      200
    );
  }

  const order = await getOrderByReference(c.env.DB, ref);
  if (!order) {
    return c.redirect("/billets/retrouver/", 303);
  }

  if (order.status === "PENDING" && !isSimulatorActive(c.env)) {
    const tx = await c.env.DB.prepare(
      `SELECT * FROM payment_transactions WHERE order_id = ? ORDER BY id DESC LIMIT 1`
    )
      .bind(order.id)
      .first<PaymentTransactionRecord>();

    if (tx) {
      try {
        const check = await checkCinetPayPayment(c.env, tx.transaction_id);
        if (
          check.verified === true &&
          check.merchantTransactionId === tx.transaction_id &&
          typeof check.amount === "number" &&
          check.amount === order.total_amount_xaf
        ) {
          const nowMs = Date.now();
          const channel = inferPaymentChannel(check.paymentMethod);
          const estimatedFee = computeEstimatedFee(order.total_amount_xaf, channel, config);

          await c.env.DB.prepare(
            `UPDATE payment_transactions
             SET status = 'ACCEPTED',
                 channel = ?,
                 estimated_cinetpay_fee_xaf = ?,
                 raw_check_response = ?,
                 verified_at = COALESCE(verified_at, ?),
                 updated_at = ?
             WHERE id = ? AND status != 'ACCEPTED'
             RETURNING id`
          )
            .bind(
              channel,
              estimatedFee,
              JSON.stringify(check.raw ?? {}),
              nowMs,
              nowMs,
              tx.id
            )
            .first<{ id: number }>();

          const { tickets, newlyFulfilled } = await fulfillPaidOrderWithStatus(
            c.env.DB,
            order.id,
            getQrSecret(c.env),
            {}
          );

          if (hasSession) {
            await grantBuyerAccess(c, {
              addOrders: [order.reference],
              addTickets: tickets.map((t) => t.ticket_code),
            });
          }

          if (newlyFulfilled) {
            await logAudit(c.env.DB, {
              action: "PAYMENT_CINETPAY_ACCEPTED_ON_RETURN",
              targetType: "order",
              targetId: order.reference,
              details: {
                transaction_id: tx.transaction_id,
                channel,
                amount_xaf: order.total_amount_xaf,
              },
              ipAddress: getClientIp(c),
              nowMs,
            });

            runInBackground(
              c,
              (async () => {
                await sendTicketsEmail(c.env, {
                  recipientEmail: order.buyer_email,
                  recipientName: `${order.buyer_first_name} ${order.buyer_last_name}`.trim(),
                  tickets,
                  order,
                  config,
                  assets: getAssetsBinding(c),
                });
              })()
            );
          }
        }
      } catch {
        // Ignore transient verification error on return redirect; webhook remains authoritative
      }
    }
  }

  const signedSuffix =
    !hasSession && hasSig
      ? `?exp=${encodeURIComponent(exp)}&sig=${encodeURIComponent(sig)}`
      : "";

  return c.redirect(`/billets/commande/${encodeURIComponent(order.reference)}/${signedSuffix}`, 303);
}

paymentsRoutes.get("/payments/retour/:ref", handlePaymentReturn);
paymentsRoutes.get("/payments/retour/:ref/", handlePaymentReturn);
