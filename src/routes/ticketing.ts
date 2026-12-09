/**
 * Public ticketing, live pricing, order lookup, PDF badge download,
 * public QR verification, and email preview routes for AJIR Cameroun 2027.
 */
import { Hono } from "hono";
import { EVENT_META } from "../data/event";
import {
  authorizeBuyerOrder,
  authorizeBuyerTicket,
  getClientIp,
  getDownloadSecret,
  getQrSecret,
  rateLimit,
  setBuyerSessionCookie,
  verifySignedDownloadSig,
  verifyTurnstileIfConfigured,
} from "../lib/auth";
import { verifyTicketSignature } from "../lib/crypto";
import {
  AppError,
  createPendingOrder,
  expireStaleOrders,
  fulfillPaidOrderWithStatus,
  getOrderByReference,
  getPromoByCode,
  getPublicCategoriesAvailability,
  getTicketByCode,
  listOrderTickets,
  logAudit,
} from "../lib/db";
import { sendTicketsEmail } from "../lib/email";
import { formatFcfa, normalizeCmPhone } from "../lib/format";
import { buildTicketsPdf } from "../lib/pdf-badge";
import { calculateOrderPricing, validatePromoForCategory } from "../lib/pricing";
import {
  type CheckoutFormValues,
  renderAccessDeniedPage,
  renderCheckoutPage,
  renderEmailPreviewPage,
  renderOrderStatusPage,
  renderRecoverTicketPage,
  renderTicketVerifyPage,
} from "../views/checkout";
import { renderConfirmationEmailHtml } from "../views/email-template";
import type {
  AppContext,
  AppEnv,
  AppVariables,
  AttendeeInput,
  OrderStatus,
  PricingBreakdown,
  PromoCodeRecord,
  PublicCategoryAvailability,
  TicketCategoryCode,
  TicketCategoryRecord,
  TicketWithCategory,
} from "../types";

export const ticketingRoutes = new Hono<{
  Bindings: AppEnv;
  Variables: AppVariables;
}>();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_NORMALIZED_REGEX = /^\+?[0-9]{8,15}$/;

function getSiteBaseUrl(c: AppContext): string {
  const configured = (c.env.SITE_BASE_URL || "").trim().replace(/\/+$/, "");
  if (configured) return configured;
  try {
    return new URL(c.req.url).origin;
  } catch {
    return "https://ajir-cameroun.com";
  }
}

function getAssetsBinding(c: AppContext): Fetcher | undefined {
  return (c.env as { ASSETS?: Fetcher }).ASSETS;
}

function runInBackground(c: AppContext, promise: Promise<unknown>): void {
  const safe = promise.catch((err) => {
    console.error("[AJIR background error]", err instanceof Error ? err.message : String(err));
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

function normalizePublicCategoryCode(raw: string | null | undefined): TicketCategoryCode | null {
  const clean = (raw || "").trim().toUpperCase();
  if (!clean) return null;
  if (clean === "UNIVERSITE" || clean === "PASS_ETUDIANT") return "UNIVERSITE";
  if (clean === "GRAND_PUBLIC" || clean === "PASS_STANDARD") return "GRAND_PUBLIC";
  return null;
}

function sanitizePublicErrorMessage(message: string): string {
  if (/quota/i.test(message)) {
    return "Ce code promotionnel a atteint sa limite d'utilisation.";
  }
  return message;
}

async function readRequestParams(c: AppContext): Promise<Record<string, unknown>> {
  const ct = (c.req.header("Content-Type") || "").toLowerCase();
  if (ct.includes("application/json")) {
    try {
      const json = await c.req.json();
      if (json && typeof json === "object") {
        return json as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  try {
    const body = await c.req.parseBody();
    return body as Record<string, unknown>;
  } catch {
    return {};
  }
}

function fieldStr(body: Record<string, unknown>, key: string): string {
  const val = body[key];
  return typeof val === "string" ? val : "";
}

function parseQuantity(raw: unknown, fallback = 1): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(5, Math.round(num)));
}

async function resolvePricingContext(
  c: AppContext,
  params: { categoryCode: TicketCategoryCode; quantity: number; promoCode: string },
  nowMs = Date.now()
): Promise<{
  category: TicketCategoryRecord | null;
  availability: PublicCategoryAvailability | null;
  pricing: PricingBreakdown | null;
  promoValid: boolean | null;
  promoMessage: string;
}> {
  const config = c.get("siteConfig");
  const categories = await getPublicCategoriesAvailability(c.env.DB, nowMs);
  const availability = categories.find((cat) => cat.code === params.categoryCode) ?? null;

  const category = await c.env.DB.prepare(
    "SELECT * FROM ticket_categories WHERE code = ? AND is_public = 1 AND is_paid = 1"
  )
    .bind(params.categoryCode)
    .first<TicketCategoryRecord>();

  if (!category) {
    return {
      category: null,
      availability: null,
      pricing: null,
      promoValid: null,
      promoMessage: "",
    };
  }

  let promo: PromoCodeRecord | null = null;
  let promoValid: boolean | null = null;
  let promoMessage = "";
  const cleanPromo = params.promoCode.trim().toUpperCase();

  if (cleanPromo) {
    const promoRes = await getPromoByCode(c.env.DB, cleanPromo);
    if (!promoRes) {
      promoValid = false;
      promoMessage = `Le code promotionnel « ${cleanPromo} » n'existe pas.`;
    } else {
      const validationError = validatePromoForCategory(
        promoRes.promo,
        category.id,
        promoRes.allowedCategoryIds,
        nowMs
      );
      if (validationError) {
        promoValid = false;
        promoMessage = sanitizePublicErrorMessage(validationError);
      } else {
        promo = promoRes.promo;
        promoValid = true;
        const discountLabel =
          promo.discount_type === "PERCENT"
            ? `${promo.discount_value}%`
            : formatFcfa(promo.discount_value);
        promoMessage = `Code ${promo.code} appliqué (-${discountLabel}).`;
      }
    }
  }

  const pricing = calculateOrderPricing({
    category,
    quantity: params.quantity,
    promo,
    config,
  });

  return {
    category,
    availability,
    pricing,
    promoValid,
    promoMessage,
  };
}

function defaultPricingForFallback(
  categories: PublicCategoryAvailability[],
  code: TicketCategoryCode,
  quantity: number,
  absorbFees: boolean
): PricingBreakdown {
  const cat = categories.find((item) => item.code === code) ?? categories[0];
  const unitPrice = cat?.price_xaf ?? (code === "UNIVERSITE" ? 5000 : 10000);
  const gross = unitPrice * quantity;
  return {
    unit_price_xaf: unitPrice,
    quantity,
    gross_amount_xaf: gross,
    discount_amount_xaf: 0,
    subtotal_xaf: gross,
    buyer_fee_xaf: 0,
    total_amount_xaf: gross,
    absorb_fees: absorbFees,
    promo_code: null,
  };
}

// ---------------------------------------------------------------------------
// 1. Live pricing endpoints: GET /api/pricing & GET /billets/htmx/prix
// ---------------------------------------------------------------------------
async function handlePricing(c: AppContext): Promise<Response> {
  const nowMs = Date.now();
  await expireStaleOrders(c.env.DB, nowMs);

  const rawCategory = c.req.query("category");
  let categoryCode: TicketCategoryCode = "GRAND_PUBLIC";
  if (rawCategory !== undefined && rawCategory.trim() !== "") {
    const normalized = normalizePublicCategoryCode(rawCategory);
    if (!normalized) {
      return c.json({ ok: false, error: "Catégorie de billet invalide." }, 400);
    }
    categoryCode = normalized;
  }

  const quantity = parseQuantity(c.req.query("quantity"), 1);
  const promoCode = (c.req.query("promo") ?? "").trim().toUpperCase();

  const resolved = await resolvePricingContext(
    c,
    { categoryCode, quantity, promoCode },
    nowMs
  );
  if (!resolved.category || !resolved.pricing) {
    return c.json({ ok: false, error: "Catégorie de billet introuvable." }, 404);
  }

  c.header("Cache-Control", "no-store");
  return c.json({
    ok: true,
    category_code: resolved.category.code,
    available: resolved.availability?.available ?? false,
    sold_out: resolved.availability?.sold_out ?? true,
    unit_price_xaf: resolved.pricing.unit_price_xaf,
    quantity: resolved.pricing.quantity,
    gross_amount_xaf: resolved.pricing.gross_amount_xaf,
    discount_amount_xaf: resolved.pricing.discount_amount_xaf,
    subtotal_xaf: resolved.pricing.subtotal_xaf,
    buyer_fee_xaf: resolved.pricing.buyer_fee_xaf,
    total_amount_xaf: resolved.pricing.total_amount_xaf,
    absorb_fees: resolved.pricing.absorb_fees,
    promo_valid: resolved.promoValid,
    promo_message: resolved.promoMessage,
  });
}

ticketingRoutes.get("/api/pricing", handlePricing);
ticketingRoutes.get("/api/pricing/", handlePricing);
ticketingRoutes.get("/billets/htmx/prix", handlePricing);
ticketingRoutes.get("/billets/htmx/prix/", handlePricing);

// ---------------------------------------------------------------------------
// 2. Public checkout page: GET /billets/acheter
// ---------------------------------------------------------------------------
async function handleCheckoutGet(c: AppContext): Promise<Response> {
  const config = c.get("siteConfig");
  if (!config.sales_open || config.lists_frozen) {
    return c.redirect("/prelancement/", 303);
  }

  const nowMs = Date.now();
  await expireStaleOrders(c.env.DB, nowMs);
  const categories = await getPublicCategoriesAvailability(c.env.DB, nowMs);

  const requestedCode = normalizePublicCategoryCode(c.req.query("category"));
  const firstAvailable = categories.find((cat) => cat.available);
  let selectedCode: TicketCategoryCode = "GRAND_PUBLIC";

  if (requestedCode) {
    const match = categories.find((cat) => cat.code === requestedCode);
    if (match && (match.available || !firstAvailable)) {
      selectedCode = match.code;
    } else if (firstAvailable) {
      selectedCode = firstAvailable.code;
    }
  } else if (firstAvailable) {
    selectedCode = firstAvailable.code;
  } else if (categories[0]) {
    selectedCode = categories[0].code;
  }

  const quantity = parseQuantity(c.req.query("quantity"), 1);
  const promoCode = (c.req.query("promo") ?? "").trim().toUpperCase();

  const resolved = await resolvePricingContext(
    c,
    { categoryCode: selectedCode, quantity, promoCode },
    nowMs
  );

  const initialValues: CheckoutFormValues = {
    category_code: selectedCode,
    quantity,
    buyer_first_name: "",
    buyer_last_name: "",
    buyer_email: "",
    buyer_phone: "",
    buyer_organization: "",
    special_needs: "",
    promo_code: promoCode,
    accepted_terms: false,
    attendees: [],
  };

  const initialPricing =
    resolved.pricing ??
    defaultPricingForFallback(
      categories,
      selectedCode,
      quantity,
      Boolean(config.absorb_cinetpay_fees)
    );

  return c.html(
    renderCheckoutPage({
      categories,
      initialValues,
      initialPricing,
      promoValid: resolved.promoValid,
      promoMessage: resolved.promoMessage,
      siteConfig: config,
      csrfToken: c.get("csrfToken"),
      cspNonce: c.get("cspNonce"),
      flash: c.get("flash"),
      turnstileSiteKey: c.env.TURNSTILE_SITE_KEY,
    })
  );
}

ticketingRoutes.get("/billets/acheter", handleCheckoutGet);
ticketingRoutes.get("/billets/acheter/", handleCheckoutGet);

// ---------------------------------------------------------------------------
// 3. Checkout form submission: POST /billets/acheter
// ---------------------------------------------------------------------------
async function handleCheckoutPost(c: AppContext): Promise<Response> {
  const config = c.get("siteConfig");
  if (!config.sales_open || config.lists_frozen) {
    return c.redirect("/prelancement/", 303);
  }

  const nowMs = Date.now();
  await expireStaleOrders(c.env.DB, nowMs);
  const categories = await getPublicCategoriesAvailability(c.env.DB, nowMs);

  const renderFormError = async (
    values: CheckoutFormValues,
    errorMsg: string,
    statusCode: 400 | 409 | 429,
    pendingOrder?: { ref: string; href: string } | null
  ): Promise<Response> => {
    const resolved = await resolvePricingContext(
      c,
      {
        categoryCode: values.category_code,
        quantity: values.quantity,
        promoCode: values.promo_code,
      },
      nowMs
    );
    const pricing =
      resolved.pricing ??
      defaultPricingForFallback(
        categories,
        values.category_code,
        values.quantity,
        Boolean(config.absorb_cinetpay_fees)
      );

    return c.html(
      renderCheckoutPage({
        categories,
        initialValues: values,
        initialPricing: pricing,
        promoValid: resolved.promoValid,
        promoMessage: resolved.promoMessage,
        error: errorMsg,
        pendingOrderRef: pendingOrder?.ref ?? null,
        pendingOrderHref: pendingOrder?.href ?? null,
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
        flash: c.get("flash"),
        turnstileSiteKey: c.env.TURNSTILE_SITE_KEY,
      }),
      statusCode
    );
  };

  const rl = await rateLimit(c, "checkout", 5, 600);
  const body = await readRequestParams(c);

  const rawCategory = fieldStr(body, "category_code");
  const normalizedCategory = normalizePublicCategoryCode(rawCategory);
  const fallbackCategory =
    categories.find((cat) => cat.available)?.code ?? categories[0]?.code ?? "GRAND_PUBLIC";
  const categoryCode: TicketCategoryCode = normalizedCategory ?? fallbackCategory;

  const rawQty = Number(fieldStr(body, "quantity") || body.quantity || 1);
  const quantity = Number.isInteger(rawQty) ? Math.max(1, Math.min(5, rawQty)) : parseQuantity(rawQty, 1);

  const buyerFullNameRaw = fieldStr(body, "buyer_full_name").trim();
  let buyerFirstName = fieldStr(body, "buyer_first_name").trim();
  let buyerLastName = fieldStr(body, "buyer_last_name").trim();
  if ((!buyerFirstName || !buyerLastName) && buyerFullNameRaw) {
    const cleaned = buyerFullNameRaw.replace(/\s+/g, " ");
    const spaceIdx = cleaned.indexOf(" ");
    const parsedFirst = spaceIdx === -1 ? cleaned : cleaned.slice(0, spaceIdx).trim();
    const parsedLast =
      spaceIdx === -1 ? parsedFirst : cleaned.slice(spaceIdx + 1).trim() || parsedFirst;
    if (!buyerFirstName) buyerFirstName = parsedFirst.slice(0, 80);
    if (!buyerLastName) buyerLastName = parsedLast.slice(0, 80);
  }
  const buyerEmail = fieldStr(body, "buyer_email").trim().toLowerCase();
  const buyerPhoneRaw = fieldStr(body, "buyer_phone").trim();
  const buyerPhone = normalizeCmPhone(buyerPhoneRaw);
  const buyerOrg = fieldStr(body, "buyer_organization").trim();
  const specialNeeds = fieldStr(body, "special_needs").trim().slice(0, 300);
  const promoCode = fieldStr(body, "promo_code").trim().toUpperCase();
  const rawTerms = fieldStr(body, "accepted_terms").toLowerCase();
  const acceptedTerms =
    rawTerms === "1" || rawTerms === "on" || rawTerms === "true" || body.accepted_terms === true;

  const attendees: AttendeeInput[] = [
    {
      first_name: buyerFirstName,
      last_name: buyerLastName,
      email: buyerEmail,
      phone: buyerPhone,
      organization: buyerOrg,
      special_needs: specialNeeds,
    },
  ];

  for (let i = 2; i <= quantity; i++) {
    const rawPhoneI = fieldStr(body, `attendee_phone_${i}`).trim();
    const fullNameI = fieldStr(body, `attendee_full_name_${i}`).trim();
    let firstI = fieldStr(body, `attendee_first_name_${i}`).trim();
    let lastI = fieldStr(body, `attendee_last_name_${i}`).trim();
    if ((!firstI || !lastI) && fullNameI) {
      const cleaned = fullNameI.replace(/\s+/g, " ");
      const spaceIdx = cleaned.indexOf(" ");
      const parsedFirst = spaceIdx === -1 ? cleaned : cleaned.slice(0, spaceIdx).trim();
      const parsedLast =
        spaceIdx === -1 ? parsedFirst : cleaned.slice(spaceIdx + 1).trim() || parsedFirst;
      if (!firstI) firstI = parsedFirst.slice(0, 80);
      if (!lastI) lastI = parsedLast.slice(0, 80);
    }
    attendees.push({
      first_name: firstI,
      last_name: lastI,
      email: fieldStr(body, `attendee_email_${i}`).trim().toLowerCase(),
      phone: rawPhoneI ? normalizeCmPhone(rawPhoneI) : "",
      organization: (
        fieldStr(body, `attendee_org_${i}`) || fieldStr(body, `attendee_organization_${i}`)
      ).trim(),
      special_needs: fieldStr(body, `attendee_special_needs_${i}`).trim().slice(0, 300),
    });
  }

  const formValues: CheckoutFormValues = {
    category_code: categoryCode,
    quantity,
    buyer_full_name:
      buyerFullNameRaw || [buyerFirstName, buyerLastName].filter(Boolean).join(" ").trim(),
    buyer_first_name: buyerFirstName,
    buyer_last_name: buyerLastName,
    buyer_email: buyerEmail,
    buyer_phone: buyerPhone || buyerPhoneRaw,
    buyer_organization: buyerOrg,
    special_needs: specialNeeds,
    promo_code: promoCode,
    accepted_terms: acceptedTerms,
    attendees,
  };

  if (!rl.allowed) {
    return renderFormError(
      formValues,
      "Trop de tentatives de réservation en quelques minutes. Veuillez patienter avant de réessayer.",
      429
    );
  }

  const turnstileOk = await verifyTurnstileIfConfigured(
    c,
    fieldStr(body, "cf-turnstile-response")
  );
  if (!turnstileOk) {
    return renderFormError(
      formValues,
      "La vérification de sécurité anti-robot a échoué. Veuillez réessayer.",
      400
    );
  }

  if (!normalizedCategory) {
    return renderFormError(formValues, "Catégorie de billet invalide.", 400);
  }

  if (!Number.isInteger(rawQty) || rawQty < 1 || rawQty > 5) {
    return renderFormError(
      formValues,
      "La quantité par commande doit être comprise entre 1 et 5 billets.",
      400
    );
  }

  const selectedAvailability = categories.find((cat) => cat.code === categoryCode);
  if (!selectedAvailability || selectedAvailability.sold_out) {
    return renderFormError(
      formValues,
      "Plus aucune place disponible dans cette catégorie de billet.",
      409
    );
  }

  if (!buyerFirstName || !buyerLastName) {
    return renderFormError(
      formValues,
      "Veuillez renseigner votre prénom et votre nom.",
      400
    );
  }

  if (!buyerEmail || !EMAIL_REGEX.test(buyerEmail)) {
    return renderFormError(
      formValues,
      "Veuillez renseigner une adresse e-mail valide.",
      400
    );
  }

  if (!buyerPhone || !PHONE_NORMALIZED_REGEX.test(buyerPhone)) {
    return renderFormError(
      formValues,
      "Veuillez saisir un numéro de téléphone valide (ex. 6XX XX XX XX ou +237 6XX XX XX XX).",
      400
    );
  }

  if (selectedAvailability.requires_organization && !buyerOrg) {
    return renderFormError(
      formValues,
      "Veuillez renseigner votre université ou établissement pour le Pass Université.",
      400
    );
  }

  const resolvedAttendees: AttendeeInput[] = [attendees[0]];
  for (let i = 2; i <= quantity; i++) {
    const item = attendees[i - 1];
    if (!item?.first_name || !item?.last_name) {
      return renderFormError(
        formValues,
        `Veuillez renseigner le prénom et le nom du titulaire du billet ${i}.`,
        400
      );
    }
    if (item.email && !EMAIL_REGEX.test(item.email)) {
      return renderFormError(
        formValues,
        `L'adresse e-mail du titulaire du billet ${i} est invalide.`,
        400
      );
    }
    if (item.phone && !PHONE_NORMALIZED_REGEX.test(item.phone)) {
      return renderFormError(
        formValues,
        `Le numéro de téléphone du titulaire du billet ${i} est invalide.`,
        400
      );
    }
    resolvedAttendees.push({
      first_name: item.first_name,
      last_name: item.last_name,
      email: item.email || buyerEmail,
      phone: item.phone || buyerPhone,
      organization: item.organization || buyerOrg,
      special_needs: item.special_needs || "",
    });
  }

  if (!acceptedTerms) {
    return renderFormError(
      formValues,
      "Veuillez accepter les Conditions Générales de Vente (CGV).",
      400
    );
  }

  // Enforce maximum 1 active PENDING order per buyer email
  const existingPending = await c.env.DB.prepare(
    `SELECT reference, expires_at
     FROM orders
     WHERE LOWER(buyer_email) = ? AND status = 'PENDING' AND expires_at > ?
     ORDER BY created_at DESC
     LIMIT 1`
  )
    .bind(buyerEmail, nowMs)
    .first<{ reference: string; expires_at: number }>();

  if (existingPending) {
    const canSeeRef = authorizeBuyerOrder(c, existingPending.reference);
    return renderFormError(
      formValues,
      "Une réservation en attente de paiement existe déjà pour cette adresse e-mail. Finalisez votre règlement en cours ou patientez jusqu'à l'expiration du délai de 15 minutes.",
      409,
      canSeeRef
        ? {
            ref: existingPending.reference,
            href: `/payments/init/${encodeURIComponent(existingPending.reference)}/`,
          }
        : null
    );
  }

  let order;
  try {
    order = await createPendingOrder(
      c.env.DB,
      {
        category_code: categoryCode,
        quantity,
        buyer_first_name: buyerFirstName,
        buyer_last_name: buyerLastName,
        buyer_email: buyerEmail,
        buyer_phone: buyerPhone,
        buyer_organization: buyerOrg,
        special_needs: specialNeeds,
        promo_code: promoCode,
        accepted_terms: true,
        attendees: resolvedAttendees,
      },
      nowMs
    );
  } catch (err) {
    if (err instanceof AppError) {
      if (err.code === "SALES_CLOSED" || err.code === "LISTS_FROZEN") {
        return c.redirect("/prelancement/", 303);
      }
      const status = err.statusCode === 409 ? 409 : 400;
      return renderFormError(formValues, sanitizePublicErrorMessage(err.message), status);
    }
    throw err;
  }

  if (order.total_amount_xaf === 0) {
    const { tickets, newlyFulfilled } = await fulfillPaidOrderWithStatus(
      c.env.DB,
      order.id,
      getQrSecret(c.env),
      { attendees: resolvedAttendees, nowMs }
    );

    await grantBuyerAccess(c, {
      addOrders: [order.reference],
      addTickets: tickets.map((t) => t.ticket_code),
    });

    if (newlyFulfilled) {
      await logAudit(c.env.DB, {
        action: "ORDER_FREE_PROMO_CONFIRMED",
        targetType: "order",
        targetId: order.reference,
        details: {
          quantity: order.quantity,
          promo_code: order.promo_code,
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

    return c.redirect(`/billets/commande/${encodeURIComponent(order.reference)}/`, 303);
  }

  await setBuyerSessionCookie(c, { addOrderRef: order.reference });
  return c.redirect(`/payments/init/${encodeURIComponent(order.reference)}/`, 303);
}

ticketingRoutes.post("/billets/acheter", handleCheckoutPost);
ticketingRoutes.post("/billets/acheter/", handleCheckoutPost);

// ---------------------------------------------------------------------------
// 4. Order status & download hub: GET /billets/commande/:ref
// ---------------------------------------------------------------------------
async function handleOrderView(c: AppContext): Promise<Response> {
  const ref = (c.req.param("ref") || "").trim().toUpperCase();
  const exp = c.req.query("exp") ?? "";
  const sig = c.req.query("sig") ?? "";
  const config = c.get("siteConfig");

  const hasSession = authorizeBuyerOrder(c, ref);
  const hasSig = await verifySignedDownloadSig(ref, exp, sig, getDownloadSecret(c.env));

  if (!hasSession && !hasSig) {
    return c.html(
      renderAccessDeniedPage({
        title: "Accès protégé",
        message:
          "Vous n'avez pas accès à cette commande depuis cette session. Utilisez le lien de votre e-mail de confirmation ou retrouvez votre billet ci-dessous.",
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
      renderAccessDeniedPage({
        title: "Commande introuvable",
        message: "Aucune commande enregistrée ne correspond à cette référence.",
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      404
    );
  }

  const nowMs = Date.now();
  if (order.status === "PENDING" && order.expires_at <= nowMs) {
    await expireStaleOrders(c.env.DB, nowMs);
    order = (await getOrderByReference(c.env.DB, ref)) ?? order;
  }

  const tickets = order.status === "PAID" ? await listOrderTickets(c.env.DB, order.id) : [];
  const signedQuery = hasSig
    ? `?exp=${encodeURIComponent(exp)}&sig=${encodeURIComponent(sig)}`
    : "";

  return c.html(
    renderOrderStatusPage({
      order,
      tickets,
      signedQuery,
      siteConfig: config,
      csrfToken: c.get("csrfToken"),
      cspNonce: c.get("cspNonce"),
      flash: c.get("flash"),
    })
  );
}

ticketingRoutes.get("/billets/commande/:ref", handleOrderView);
ticketingRoutes.get("/billets/commande/:ref/", handleOrderView);

// ---------------------------------------------------------------------------
// 5. Order PDF download: GET /billets/commande/:ref/pdf
// ---------------------------------------------------------------------------
async function handleOrderPdf(c: AppContext): Promise<Response> {
  const ref = (c.req.param("ref") || "").trim().toUpperCase();
  const exp = c.req.query("exp") ?? "";
  const sig = c.req.query("sig") ?? "";
  const config = c.get("siteConfig");

  const hasSession = authorizeBuyerOrder(c, ref);
  const hasSig = await verifySignedDownloadSig(ref, exp, sig, getDownloadSecret(c.env));

  if (!hasSession && !hasSig) {
    return c.text("Accès non autorisé à ce document PDF.", 403);
  }

  const order = await getOrderByReference(c.env.DB, ref);
  if (!order) {
    return c.text("Commande introuvable.", 404);
  }
  if (order.status !== "PAID") {
    return c.text("Les billets PDF ne sont disponibles qu'après confirmation du paiement.", 409);
  }

  const tickets = await listOrderTickets(c.env.DB, order.id);
  if (tickets.length === 0) {
    return c.text("Aucun billet associé à cette commande.", 404);
  }

  const pdfBytes = await buildTicketsPdf(
    tickets,
    getSiteBaseUrl(c),
    {
      email: config.support_email || EVENT_META.defaultSupportEmail,
      phone: config.support_phone || EVENT_META.defaultSupportPhone,
    },
    getAssetsBinding(c)
  );

  return new Response(pdfBytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="billets-${order.reference}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}

ticketingRoutes.get("/billets/commande/:ref/pdf", handleOrderPdf);
ticketingRoutes.get("/billets/commande/:ref/pdf/", handleOrderPdf);

// ---------------------------------------------------------------------------
// 6. Single ticket PDF download: /billets/billet/:code/pdf & /billets/telecharger/:code
// ---------------------------------------------------------------------------
async function handleSingleTicketPdf(c: AppContext): Promise<Response> {
  const code = (c.req.param("code") || "").trim().toUpperCase();
  const exp = c.req.query("exp") ?? "";
  const sig = c.req.query("sig") ?? "";
  const downloadSecret = getDownloadSecret(c.env);
  const config = c.get("siteConfig");

  const ticket = await getTicketByCode(c.env.DB, code);
  if (!ticket) {
    const preAuth =
      authorizeBuyerTicket(c, code, null) ||
      (await verifySignedDownloadSig(code, exp, sig, downloadSecret));
    return c.text(preAuth ? "Billet introuvable." : "Accès non autorisé à ce billet.", preAuth ? 404 : 403);
  }

  const allowed =
    authorizeBuyerTicket(c, ticket.ticket_code, ticket.order_reference) ||
    (await verifySignedDownloadSig(ticket.ticket_code, exp, sig, downloadSecret)) ||
    (ticket.order_reference
      ? await verifySignedDownloadSig(ticket.order_reference, exp, sig, downloadSecret)
      : false);

  if (!allowed) {
    return c.text("Accès non autorisé à ce document PDF.", 403);
  }

  if (ticket.status === "CANCELLED") {
    return c.text("Ce billet a été annulé.", 403);
  }

  const pdfBytes = await buildTicketsPdf(
    [ticket],
    getSiteBaseUrl(c),
    {
      email: config.support_email || EVENT_META.defaultSupportEmail,
      phone: config.support_phone || EVENT_META.defaultSupportPhone,
    },
    getAssetsBinding(c)
  );

  return new Response(pdfBytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="billet-${ticket.ticket_code}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}

ticketingRoutes.get("/billets/billet/:code/pdf", handleSingleTicketPdf);
ticketingRoutes.get("/billets/billet/:code/pdf/", handleSingleTicketPdf);
ticketingRoutes.get("/billets/telecharger/:code", handleSingleTicketPdf);
ticketingRoutes.get("/billets/telecharger/:code/", handleSingleTicketPdf);

// ---------------------------------------------------------------------------
// 7. Public QR verification & order redirect: GET /billets/pass/:code
// ---------------------------------------------------------------------------
async function handlePassVerify(c: AppContext): Promise<Response> {
  const rl = await rateLimit(c, "pass_verify", 30, 60);
  if (!rl.allowed) {
    return c.text("Trop de vérifications. Merci de patienter une minute.", 429);
  }

  const code = (c.req.param("code") || "").trim().toUpperCase();
  const exp = c.req.query("exp") ?? "";
  const sig = (c.req.query("sig") ?? "").trim().toUpperCase();
  const qrSecret = getQrSecret(c.env);
  const downloadSecret = getDownloadSecret(c.env);
  const config = c.get("siteConfig");

  if (code.startsWith("AJIR-")) {
    const hasSession = authorizeBuyerOrder(c, code);
    const hasSig = await verifySignedDownloadSig(code, exp, sig, downloadSecret);
    if (hasSession) {
      return c.redirect(`/billets/commande/${encodeURIComponent(code)}/`, 303);
    }
    if (hasSig) {
      return c.redirect(
        `/billets/commande/${encodeURIComponent(code)}/?exp=${encodeURIComponent(
          exp
        )}&sig=${encodeURIComponent(sig)}`,
        303
      );
    }
    return c.redirect("/billets/retrouver/", 303);
  }

  const ticket = await getTicketByCode(c.env.DB, code);
  const signatureValid = ticket
    ? await verifyTicketSignature(ticket.ticket_uuid, ticket.category_code, sig, qrSecret)
    : false;
  const canDownloadPdf =
    Boolean(ticket && signatureValid) &&
    authorizeBuyerTicket(c, ticket!.ticket_code, ticket!.order_reference);

  return c.html(
    renderTicketVerifyPage({
      ticket,
      signatureValid,
      canDownloadPdf,
      siteConfig: config,
      csrfToken: c.get("csrfToken"),
      cspNonce: c.get("cspNonce"),
      flash: c.get("flash"),
    })
  );
}

ticketingRoutes.get("/billets/pass/:code", handlePassVerify);
ticketingRoutes.get("/billets/pass/:code/", handlePassVerify);

// ---------------------------------------------------------------------------
// 8. Ticket recovery: GET/POST /billets/retrouver
// ---------------------------------------------------------------------------
async function handleRecoverGet(c: AppContext): Promise<Response> {
  return c.html(
    renderRecoverTicketPage({
      siteConfig: c.get("siteConfig"),
      csrfToken: c.get("csrfToken"),
      cspNonce: c.get("cspNonce"),
      flash: c.get("flash"),
    })
  );
}

async function handleRecoverPost(c: AppContext): Promise<Response> {
  const config = c.get("siteConfig");
  const rl = await rateLimit(c, "recover", 10, 900);
  const body = await readRequestParams(c);
  const refOrCode = (
    fieldStr(body, "reference_or_code") ||
    fieldStr(body, "reference") ||
    fieldStr(body, "code")
  )
    .trim()
    .toUpperCase();
  const email = fieldStr(body, "email").trim().toLowerCase();

  if (!rl.allowed) {
    return c.html(
      renderRecoverTicketPage({
        referenceOrCode: refOrCode,
        email,
        error:
          "Trop de tentatives de recherche. Veuillez patienter quelques minutes avant de réessayer.",
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      429
    );
  }

  const genericNotFoundError =
    "Aucune commande confirmée ou billet actif ne correspond à ces informations. Vérifiez votre référence et votre adresse e-mail.";

  if (!refOrCode || !email || !EMAIL_REGEX.test(email)) {
    return c.html(
      renderRecoverTicketPage({
        referenceOrCode: refOrCode,
        email,
        error: genericNotFoundError,
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      400
    );
  }

  if (refOrCode.startsWith("AJIR-")) {
    const order = await c.env.DB.prepare(
      `SELECT id, reference
       FROM orders
       WHERE reference = ? AND LOWER(buyer_email) = ? AND status = 'PAID'
       LIMIT 1`
    )
      .bind(refOrCode, email)
      .first<{ id: number; reference: string }>();

    if (!order) {
      return c.html(
        renderRecoverTicketPage({
          referenceOrCode: refOrCode,
          email,
          error: genericNotFoundError,
          siteConfig: config,
          csrfToken: c.get("csrfToken"),
        }),
        404
      );
    }

    const tickets = await listOrderTickets(c.env.DB, order.id);
    await grantBuyerAccess(c, {
      addOrders: [order.reference],
      addTickets: tickets.map((t) => t.ticket_code),
    });

    return c.redirect(`/billets/commande/${encodeURIComponent(order.reference)}/`, 303);
  }

  const ticketRow = await c.env.DB.prepare(
    `SELECT
       t.*,
       c.code AS category_code,
       c.name AS category_name,
       o.reference AS order_reference,
       o.total_amount_xaf AS order_total_amount_xaf,
       o.buyer_email AS order_buyer_email,
       o.status AS order_status,
       u.username AS scanned_by_username
     FROM tickets t
     JOIN ticket_categories c ON c.id = t.category_id
     LEFT JOIN orders o ON o.id = t.order_id
     LEFT JOIN users u ON u.id = t.scanned_by_id
     WHERE t.ticket_code = ? AND t.status IN ('VALID', 'USED')
     LIMIT 1`
  )
    .bind(refOrCode)
    .first<
      TicketWithCategory & {
        order_buyer_email: string | null;
        order_status: OrderStatus | null;
      }
    >();

  if (!ticketRow) {
    return c.html(
      renderRecoverTicketPage({
        referenceOrCode: refOrCode,
        email,
        error: genericNotFoundError,
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      404
    );
  }

  const holderEmailMatch = (ticketRow.holder_email || "").trim().toLowerCase() === email;
  const buyerEmailMatch =
    Boolean(ticketRow.order_buyer_email) &&
    ticketRow.order_buyer_email!.trim().toLowerCase() === email;

  if (!holderEmailMatch && !buyerEmailMatch) {
    return c.html(
      renderRecoverTicketPage({
        referenceOrCode: refOrCode,
        email,
        error: genericNotFoundError,
        siteConfig: config,
        csrfToken: c.get("csrfToken"),
        cspNonce: c.get("cspNonce"),
      }),
      404
    );
  }

  if (ticketRow.order_id && ticketRow.order_reference) {
    if (ticketRow.order_status !== "PAID") {
      return c.html(
        renderRecoverTicketPage({
          referenceOrCode: refOrCode,
          email,
          error: genericNotFoundError,
          siteConfig: config,
          csrfToken: c.get("csrfToken"),
        }),
        404
      );
    }

    const orderTickets = await listOrderTickets(c.env.DB, ticketRow.order_id);
    await grantBuyerAccess(c, {
      addOrders: [ticketRow.order_reference],
      addTickets: orderTickets.map((t) => t.ticket_code),
    });

    return c.redirect(
      `/billets/commande/${encodeURIComponent(ticketRow.order_reference)}/`,
      303
    );
  }

  await grantBuyerAccess(c, { addTickets: [ticketRow.ticket_code] });
  return c.redirect(
    `/billets/pass/${encodeURIComponent(ticketRow.ticket_code)}/?sig=${encodeURIComponent(
      ticketRow.qr_signature
    )}`,
    303
  );
}

ticketingRoutes.get("/billets/retrouver", handleRecoverGet);
ticketingRoutes.get("/billets/retrouver/", handleRecoverGet);
ticketingRoutes.post("/billets/retrouver", handleRecoverPost);
ticketingRoutes.post("/billets/retrouver/", handleRecoverPost);

// ---------------------------------------------------------------------------
// 9. Email template preview: GET /billets/apercu-email (ZERO D1 orders/tickets queries)
// ---------------------------------------------------------------------------
function handleEmailPreview(c: AppContext): Response {
  const langParam = (c.req.query("lang") ?? "fr").trim().toLowerCase();
  const lang: "fr" | "en" = langParam === "en" ? "en" : "fr";
  const config = c.get("siteConfig");
  const baseUrl = getSiteBaseUrl(c);

  const emailHtml = renderConfirmationEmailHtml({
    lang,
    recipient_name: "Jean-Marc Ndongo",
    order_ref: "AJIR-DEMO2027",
    category_name: "Pass Grand Public",
    ticket_code: "AJ-G-94F2A1",
    ticket_count: 1,
    total_amount_formatted: "10 000 FCFA",
    download_url: `${baseUrl}/billets/commande/AJIR-DEMO2027/`,
    qr_url: `${baseUrl}/billets/pass/AJ-G-94F2A1/?sig=DEMO2027SIGN`,
    event_title: EVENT_META.title,
    event_date: `${EVENT_META.date} · ${EVENT_META.hours} (${EVENT_META.duration})`,
    event_venue: EVENT_META.venueDetail,
    support_email: config.support_email || EVENT_META.defaultSupportEmail,
    support_phone: config.support_phone || EVENT_META.defaultSupportPhone,
  });

  return c.html(
    renderEmailPreviewPage({
      lang,
      emailHtml,
      csrfToken: c.get("csrfToken"),
    })
  );
}

ticketingRoutes.get("/billets/apercu-email", handleEmailPreview);
ticketingRoutes.get("/billets/apercu-email/", handleEmailPreview);
