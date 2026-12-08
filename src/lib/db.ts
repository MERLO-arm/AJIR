/**
 * Typed D1 database layer with atomic db.batch() transactions and SQLite trigger error mapping.
 */
import {
  randomHex,
  signTicketPayload,
  verifyTicketSignature,
} from "./crypto";
import { formatDoualaDateTime, formatFcfa } from "./format";
import { calculateOrderPricing, validatePromoForCategory } from "./pricing";
import type {
  AccountingStage,
  AuditLogRecord,
  BackofficeNotification,
  CategoryStats,
  CreatePendingOrderInput,
  IssueManualTicketInput,
  OfflineScanInput,
  OfflineSyncResult,
  OrderWithDetails,
  PaymentChannel,
  PromoCodeRecord,
  PublicCategoryAvailability,
  PublicUser,
  ScanResult,
  SiteConfigRecord,
  TicketCategoryCode,
  TicketCategoryRecord,
  TicketStatus,
  TicketSubType,
  TicketWithCategory,
  UserRecord,
  UserRole,
} from "../types";

export class AppError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    username: user.username,
    first_name: user.first_name,
    last_name: user.last_name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    is_superuser: Boolean(user.is_superuser),
    is_active: Boolean(user.is_active),
    is_2fa_enabled: Boolean(user.is_2fa_enabled),
    created_at: user.created_at,
    updated_at: user.updated_at,
  };
}

export function prefixForCategory(code: TicketCategoryCode): string {
  switch (code) {
    case "UNIVERSITE":
      return "U";
    case "GRAND_PUBLIC":
      return "G";
    case "ENTREPRISE_CADRE":
      return "E";
    case "NON_PAYANT":
      return "N";
  }
}

export const SUBTYPE_LABELS: Record<TicketSubType, string> = {
  STANDARD: "Participant individuel",
  ENTREPRISE_200K: "Package Entreprise 200 000 FCFA",
  ENTREPRISE_400K: "Package Entreprise 400 000 FCFA",
  ENTREPRISE_800K: "Package Entreprise 800 000 FCFA",
  MEDIA: "Invité Média",
  VIP: "Invité VIP",
  INFLUENCEUR: "Ambassadeur / Influenceur",
  INTERVENANT: "Intervenant / Panéliste",
  PARTENAIRE: "Partenaire / Comité",
};

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  VALID: "Valide",
  USED: "Scanné / Présent",
  CANCELLED: "Annulé",
};

export const ACCOUNTING_STAGE_LABELS: Record<AccountingStage, string> = {
  N_A: "Billetterie publique / Gratuit",
  SIGNED: "Signé / Promis",
  INVOICED: "Facturé",
  COLLECTED: "Encaissé",
};

export const PAYMENT_CHANNEL_LABELS: Record<PaymentChannel, string> = {
  MOMO_MTN: "MTN Mobile Money",
  ORANGE_MONEY: "Orange Money",
  CARD: "Carte Visa / Mastercard",
  EXPRESS_UNION: "Express Union Mobile",
  UNKNOWN: "CinetPay",
};

export const ROLE_LABELS: Record<UserRole, string> = {
  TECH_ADMIN: "Administrateur Technique (Pôle 6)",
  FINANCE_ADMIN: "Administrateur Finance (Pôle 2)",
  CHECKIN_OPERATOR: "Opérateur Accueil / Scan Jour J",
};

function mapDbTriggerError(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("CATEGORY_QUOTA_EXCEEDED")) {
    throw new AppError(
      "CATEGORY_QUOTA_EXCEEDED",
      "Plus aucune place disponible dans cette catégorie de billet.",
      409
    );
  }
  if (msg.includes("GLOBAL_CAPACITY_EXCEEDED") || msg.includes("GLOBAL_QUOTA_CAP_EXCEEDED")) {
    throw new AppError(
      "GLOBAL_CAPACITY_EXCEEDED",
      "La capacité maximale de 400 participants est atteinte.",
      409
    );
  }
  if (msg.includes("MEDIA_QUOTA_EXCEEDED")) {
    throw new AppError(
      "MEDIA_QUOTA_EXCEEDED",
      "Le quota maximal de 6 accréditations Médias est atteint.",
      409
    );
  }
  if (msg.includes("ENTERPRISE_200K_QUOTA_EXCEEDED")) {
    throw new AppError(
      "ENTERPRISE_200K_QUOTA_EXCEEDED",
      "Le quota maximal de 12 packages Entreprise 200 000 FCFA est atteint.",
      409
    );
  }
  if (msg.includes("ENTERPRISE_400K_QUOTA_EXCEEDED")) {
    throw new AppError(
      "ENTERPRISE_400K_QUOTA_EXCEEDED",
      "Le quota maximal de 9 packages Entreprise 400 000 FCFA est atteint.",
      409
    );
  }
  if (msg.includes("ENTERPRISE_800K_QUOTA_EXCEEDED")) {
    throw new AppError(
      "ENTERPRISE_800K_QUOTA_EXCEEDED",
      "Le quota maximal de 5 packages Entreprise 800 000 FCFA est atteint.",
      409
    );
  }
  if (msg.includes("PROMO_QUOTA_EXCEEDED")) {
    throw new AppError(
      "PROMO_QUOTA_EXCEEDED",
      "Le quota d'utilisation de ce code promotionnel est atteint.",
      409
    );
  }
  if (msg.includes("MAX_ADMINS_EXCEEDED")) {
    throw new AppError(
      "MAX_ADMINS_EXCEEDED",
      "Gouvernance AJIR : maximum 3 administrateurs actifs autorisés.",
      409
    );
  }
  throw err instanceof Error ? err : new Error(msg);
}

export async function getSiteConfig(db: D1Database): Promise<SiteConfigRecord> {
  const existing = await db
    .prepare("SELECT * FROM site_configuration WHERE id = 1")
    .first<SiteConfigRecord>();
  if (existing) return existing;

  const now = Date.now();
  await db
    .prepare(
      `INSERT OR IGNORE INTO site_configuration (
        id, sales_open, lists_frozen, absorb_cinetpay_fees,
        cinetpay_momo_fee_rate, cinetpay_card_fee_rate,
        support_email, support_phone, updated_at
      ) VALUES (1, 1, 0, 1, 0.025, 0.035, 'contact@ajir-cameroun.com', '+237 6XX XXX XXX', ?)`
    )
    .bind(now)
    .run();

  const created = await db
    .prepare("SELECT * FROM site_configuration WHERE id = 1")
    .first<SiteConfigRecord>();
  if (!created) {
    throw new AppError("CONFIG_ERROR", "Impossible d'initialiser la configuration.", 500);
  }
  return created;
}

export async function updateSiteConfig(
  db: D1Database,
  input: Partial<
    Pick<
      SiteConfigRecord,
      | "sales_open"
      | "lists_frozen"
      | "absorb_cinetpay_fees"
      | "cinetpay_momo_fee_rate"
      | "cinetpay_card_fee_rate"
      | "support_email"
      | "support_phone"
    >
  >,
  nowMs = Date.now()
): Promise<SiteConfigRecord> {
  const current = await getSiteConfig(db);
  await db
    .prepare(
      `UPDATE site_configuration SET
        sales_open = ?,
        lists_frozen = ?,
        absorb_cinetpay_fees = ?,
        cinetpay_momo_fee_rate = ?,
        cinetpay_card_fee_rate = ?,
        support_email = ?,
        support_phone = ?,
        updated_at = ?
      WHERE id = 1`
    )
    .bind(
      input.sales_open ?? current.sales_open,
      input.lists_frozen ?? current.lists_frozen,
      input.absorb_cinetpay_fees ?? current.absorb_cinetpay_fees,
      input.cinetpay_momo_fee_rate ?? current.cinetpay_momo_fee_rate,
      input.cinetpay_card_fee_rate ?? current.cinetpay_card_fee_rate,
      (input.support_email ?? current.support_email).trim(),
      (input.support_phone ?? current.support_phone).trim(),
      nowMs
    )
    .run();
  return getSiteConfig(db);
}

export async function expireStaleOrders(db: D1Database, nowMs = Date.now()): Promise<number> {
  // Note: SQLite trigger trg_orders_promo_refund automatically decrements promo_codes.used_count.
  const res = await db
    .prepare(
      `UPDATE orders
       SET status = 'EXPIRED', updated_at = ?
       WHERE status = 'PENDING' AND expires_at <= ?`
    )
    .bind(nowMs, nowMs)
    .run();
  return res.meta.changes ?? 0;
}

/**
 * Public-safe availability summary per public paid category.
 * NEVER exposes remaining_seats, issued counts, or exact quotas to the public.
 */
export async function getPublicCategoriesAvailability(
  db: D1Database,
  nowMs = Date.now()
): Promise<PublicCategoryAvailability[]> {
  const rows = await db
    .prepare(
      `SELECT
        c.id,
        c.code,
        c.name,
        c.description,
        c.price_xaf,
        c.quota,
        c.is_paid,
        c.is_public,
        c.requires_organization,
        c.display_order,
        (SELECT COUNT(*) FROM tickets t WHERE t.category_id = c.id AND t.status IN ('VALID', 'USED')) AS issued_count,
        COALESCE((SELECT SUM(o.quantity) FROM orders o WHERE o.category_id = c.id AND o.status = 'PENDING' AND o.expires_at > ?), 0) AS reserved_count
      FROM ticket_categories c
      WHERE c.is_public = 1
      ORDER BY c.display_order ASC`
    )
    .bind(nowMs)
    .all<
      TicketCategoryRecord & {
        issued_count: number;
        reserved_count: number;
      }
    >();

  return (rows.results ?? []).map((row) => {
    const remaining = Math.max(0, row.quota - (row.issued_count ?? 0) - (row.reserved_count ?? 0));
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description,
      price_xaf: row.price_xaf,
      is_paid: Boolean(row.is_paid),
      is_public: Boolean(row.is_public),
      requires_organization: Boolean(row.requires_organization),
      display_order: row.display_order,
      available: remaining > 0,
      sold_out: remaining <= 0,
    };
  });
}

/**
 * Full category seat counters for back-office supervision only.
 */
export async function getCategoryWithStats(
  db: D1Database,
  nowMs = Date.now()
): Promise<CategoryStats[]> {
  const rows = await db
    .prepare(
      `SELECT
        c.*,
        (SELECT COUNT(*) FROM tickets t WHERE t.category_id = c.id AND t.status IN ('VALID', 'USED')) AS issued_count,
        COALESCE((SELECT SUM(o.quantity) FROM orders o WHERE o.category_id = c.id AND o.status = 'PENDING' AND o.expires_at > ?), 0) AS reserved_count
      FROM ticket_categories c
      ORDER BY c.display_order ASC`
    )
    .bind(nowMs)
    .all<
      TicketCategoryRecord & {
        issued_count: number;
        reserved_count: number;
      }
    >();

  return (rows.results ?? []).map((row) => {
    const issued = Number(row.issued_count ?? 0);
    const reserved = Number(row.reserved_count ?? 0);
    const remaining = Math.max(0, row.quota - issued - reserved);
    const fillPct = row.quota > 0 ? Math.round((issued / row.quota) * 100) : 0;
    return {
      category: {
        id: row.id,
        code: row.code,
        name: row.name,
        description: row.description,
        price_xaf: row.price_xaf,
        quota: row.quota,
        is_paid: row.is_paid,
        is_public: row.is_public,
        requires_organization: row.requires_organization,
        display_order: row.display_order,
      },
      issued,
      reserved,
      remaining,
      fill_pct: fillPct,
    };
  });
}

export async function getPromoByCode(
  db: D1Database,
  code: string
): Promise<{ promo: PromoCodeRecord; allowedCategoryIds: number[] } | null> {
  const clean = (code || "").trim().toUpperCase();
  if (!clean) return null;

  const promo = await db
    .prepare("SELECT * FROM promo_codes WHERE code = ?")
    .bind(clean)
    .first<PromoCodeRecord>();
  if (!promo) return null;

  const cats = await db
    .prepare("SELECT category_id FROM promo_code_categories WHERE promo_code_id = ?")
    .bind(promo.id)
    .all<{ category_id: number }>();

  return {
    promo,
    allowedCategoryIds: (cats.results ?? []).map((r) => r.category_id),
  };
}

export async function createPendingOrder(
  db: D1Database,
  input: CreatePendingOrderInput,
  nowMs = Date.now()
): Promise<OrderWithDetails> {
  const config = await getSiteConfig(db);
  if (!config.sales_open) {
    throw new AppError("SALES_CLOSED", "Les ventes publiques sont actuellement fermées.", 403);
  }
  if (config.lists_frozen) {
    throw new AppError(
      "LISTS_FROZEN",
      "Les listes sont gelées (jalon du 20 février 2027).",
      403
    );
  }
  if (!input.accepted_terms) {
    throw new AppError(
      "TERMS_REQUIRED",
      "Veuillez accepter les Conditions Générales de Vente.",
      400
    );
  }

  const quantity = Math.round(input.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5) {
    throw new AppError(
      "INVALID_QUANTITY",
      "La quantité par commande doit être comprise entre 1 et 5 billets.",
      400
    );
  }

  const firstName = (input.buyer_first_name || "").trim();
  const lastName = (input.buyer_last_name || "").trim();
  const email = (input.buyer_email || "").trim().toLowerCase();
  const phone = (input.buyer_phone || "").trim();
  const org = (input.buyer_organization || "").trim();
  const specialNeeds = (input.special_needs || "").trim().slice(0, 300);
  const cleanAttendees = (input.attendees ?? []).slice(0, quantity).map((a) => ({
    first_name: (a.first_name || "").trim(),
    last_name: (a.last_name || "").trim(),
    email: (a.email || "").trim().toLowerCase(),
    phone: (a.phone || "").trim(),
    organization: (a.organization || "").trim(),
    special_needs: (a.special_needs || "").trim().slice(0, 300),
  }));
  const attendeesJson = JSON.stringify(cleanAttendees);

  if (!firstName || !lastName || !email || !phone) {
    throw new AppError(
      "MISSING_BUYER_FIELDS",
      "Veuillez renseigner votre prénom, nom, e-mail et téléphone.",
      400
    );
  }

  await expireStaleOrders(db, nowMs);

  const category = await db
    .prepare(
      "SELECT * FROM ticket_categories WHERE code = ? AND is_public = 1 AND is_paid = 1"
    )
    .bind(input.category_code)
    .first<TicketCategoryRecord>();

  if (!category) {
    throw new AppError(
      "INVALID_CATEGORY",
      "Catégorie de billet invalide ou non ouverte au public.",
      400
    );
  }
  if (category.requires_organization && !org) {
    throw new AppError(
      "ORGANIZATION_REQUIRED",
      "Veuillez renseigner votre université ou établissement pour ce tarif.",
      400
    );
  }

  let promo: PromoCodeRecord | null = null;
  const cleanPromo = (input.promo_code || "").trim().toUpperCase();
  if (cleanPromo) {
    const promoRes = await getPromoByCode(db, cleanPromo);
    if (!promoRes) {
      throw new AppError(
        "PROMO_NOT_FOUND",
        `Le code promotionnel « ${cleanPromo} » n'existe pas.`,
        400
      );
    }
    const err = validatePromoForCategory(
      promoRes.promo,
      category.id,
      promoRes.allowedCategoryIds,
      nowMs
    );
    if (err) {
      throw new AppError("PROMO_INVALID", err, 400);
    }
    promo = promoRes.promo;
  }

  const pricing = calculateOrderPricing({
    category,
    quantity,
    promo,
    config,
  });

  if (pricing.total_amount_xaf > 0 && pricing.total_amount_xaf < 100) {
    throw new AppError(
      "AMOUNT_TOO_LOW",
      "Le montant final d'une commande payante doit être d'au moins 100 FCFA.",
      400
    );
  }

  const reference = `AJIR-${randomHex(4).toUpperCase()}`;
  const expiresAt = nowMs + 15 * 60 * 1000;

  const statements: D1PreparedStatement[] = [];
  if (promo) {
    statements.push(
      db
        .prepare(
          `UPDATE promo_codes
           SET used_count = used_count + 1, updated_at = ?
           WHERE id = ? AND is_active = 1`
        )
        .bind(nowMs, promo.id)
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO orders (
          reference, category_id, quantity,
          buyer_first_name, buyer_last_name, buyer_email, buyer_phone, buyer_organization,
          special_needs, attendees_json,
          accepted_terms, promo_code_id,
          gross_amount_xaf, discount_amount_xaf, buyer_fee_xaf, total_amount_xaf,
          status, expires_at, paid_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 'PENDING', ?, NULL, ?, ?)`
      )
      .bind(
        reference,
        category.id,
        quantity,
        firstName,
        lastName,
        email,
        phone,
        org,
        specialNeeds,
        attendeesJson,
        promo ? promo.id : null,
        pricing.gross_amount_xaf,
        pricing.discount_amount_xaf,
        pricing.buyer_fee_xaf,
        pricing.total_amount_xaf,
        expiresAt,
        nowMs,
        nowMs
      )
  );

  try {
    const batchResults = await db.batch(statements);
    if (promo && (batchResults[0]?.meta.changes ?? 0) === 0) {
      throw new AppError(
        "PROMO_INVALID",
        "Ce code promotionnel n'est plus actif ou disponible.",
        409
      );
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    mapDbTriggerError(err);
  }

  const created = await getOrderByReference(db, reference);
  if (!created) {
    throw new AppError("ORDER_CREATE_FAILED", "Erreur lors de la création de la commande.", 500);
  }
  return created;
}

export async function getOrderByReference(
  db: D1Database,
  reference: string
): Promise<OrderWithDetails | null> {
  const cleanRef = (reference || "").trim().toUpperCase();
  if (!cleanRef) return null;
  return db
    .prepare(
      `SELECT o.*, c.code AS category_code, c.name AS category_name, p.code AS promo_code
       FROM orders o
       JOIN ticket_categories c ON c.id = o.category_id
       LEFT JOIN promo_codes p ON p.id = o.promo_code_id
       WHERE o.reference = ?`
    )
    .bind(cleanRef)
    .first<OrderWithDetails>();
}

export async function listOrderTickets(
  db: D1Database,
  orderId: number
): Promise<TicketWithCategory[]> {
  const res = await db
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
      WHERE t.order_id = ?
      ORDER BY t.seat_index ASC, t.id ASC`
    )
    .bind(orderId)
    .all<TicketWithCategory>();
  return res.results ?? [];
}

/**
 * Atomically and idempotently confirm a PAID order and issue its nominative QR tickets.
 * Updates orders.status = 'PAID' FIRST inside db.batch() so trg_tickets_quota_check does not
 * double-count this order's reserved seats against the category or 400-seat cap.
 */
export async function fulfillPaidOrderWithStatus(
  db: D1Database,
  orderIdOrRef: number | string,
  qrSecret: string,
  options?: { attendees?: Array<{ first_name: string; last_name: string; email?: string; phone?: string; organization?: string; special_needs?: string }>; nowMs?: number }
): Promise<{ tickets: TicketWithCategory[]; newlyFulfilled: boolean }> {
  const nowMs = options?.nowMs ?? Date.now();
  const order =
    typeof orderIdOrRef === "number"
      ? await db
          .prepare(
            `SELECT o.*, c.code AS category_code, c.name AS category_name, p.code AS promo_code
             FROM orders o
             JOIN ticket_categories c ON c.id = o.category_id
             LEFT JOIN promo_codes p ON p.id = o.promo_code_id
             WHERE o.id = ?`
          )
          .bind(orderIdOrRef)
          .first<OrderWithDetails>()
      : await getOrderByReference(db, orderIdOrRef);

  if (!order) {
    throw new AppError("ORDER_NOT_FOUND", "Commande introuvable.", 404);
  }

  if (order.status === "PAID") {
    return { tickets: await listOrderTickets(db, order.id), newlyFulfilled: false };
  }
  if (order.status === "CANCELLED" || order.status === "REFUNDED") {
    throw new AppError(
      "ORDER_INVALID_STATE",
      "Cette commande a été annulée ou remboursée.",
      409
    );
  }

  let storedAttendees: Array<{ first_name?: string; last_name?: string; email?: string; phone?: string; organization?: string; special_needs?: string }> = [];
  if (!options?.attendees && order.attendees_json) {
    try {
      const parsed = JSON.parse(order.attendees_json);
      if (Array.isArray(parsed)) storedAttendees = parsed;
    } catch {
      storedAttendees = [];
    }
  }
  const resolvedAttendees = options?.attendees ?? storedAttendees;

  const prefix = prefixForCategory(order.category_code);
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE orders
         SET status = 'PAID', paid_at = COALESCE(paid_at, ?), updated_at = ?
         WHERE id = ? AND status IN ('PENDING', 'EXPIRED')`
      )
      .bind(nowMs, nowMs, order.id),
  ];

  for (let i = 0; i < order.quantity; i++) {
    const attendee = resolvedAttendees[i];
    const firstName = (attendee?.first_name || order.buyer_first_name).trim();
    const lastName = (attendee?.last_name || order.buyer_last_name).trim();
    const email = (attendee?.email || order.buyer_email).trim().toLowerCase();
    const phone = (attendee?.phone || order.buyer_phone).trim();
    const org = (attendee?.organization ?? order.buyer_organization).trim();
    const specialNeeds = (attendee?.special_needs ?? order.special_needs ?? "").trim().slice(0, 300);
    const ticketUuid = crypto.randomUUID();
    const shortHex = ticketUuid.replace(/-/g, "").slice(0, 6).toUpperCase();
    const ticketCode = `AJ-${prefix}-${shortHex}`;
    const qrSignature = await signTicketPayload(ticketUuid, order.category_code, qrSecret);

    statements.push(
      db
        .prepare(
          `INSERT INTO tickets (
            ticket_uuid, ticket_code, order_id, seat_index, category_id, sub_type,
            holder_first_name, holder_last_name, holder_email, holder_phone, holder_organization,
            special_needs, package_amount_xaf, accounting_stage, qr_signature, status,
            scanned_at, scanned_by_id, created_by_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'STANDARD', ?, ?, ?, ?, ?, ?, 0, 'COLLECTED', ?, 'VALID', NULL, NULL, NULL, ?, ?)`
        )
        .bind(
          ticketUuid,
          ticketCode,
          order.id,
          i + 1,
          order.category_id,
          firstName,
          lastName,
          email,
          phone,
          org,
          specialNeeds,
          qrSignature,
          nowMs,
          nowMs
        )
    );
  }

  let batchResults: D1Result[] = [];
  try {
    batchResults = await db.batch(statements);
  } catch (err) {
    const refreshed = await getOrderByReference(db, order.reference);
    if (refreshed?.status === "PAID") {
      return { tickets: await listOrderTickets(db, refreshed.id), newlyFulfilled: false };
    }
    mapDbTriggerError(err);
  }

  const updatedOrderRows = batchResults[0]?.meta.changes ?? 0;
  return {
    tickets: await listOrderTickets(db, order.id),
    newlyFulfilled: updatedOrderRows === 1,
  };
}

export async function fulfillPaidOrder(
  db: D1Database,
  orderIdOrRef: number | string,
  qrSecret: string,
  options?: { attendees?: Array<{ first_name: string; last_name: string; email?: string; phone?: string; organization?: string; special_needs?: string }>; nowMs?: number }
): Promise<TicketWithCategory[]> {
  const res = await fulfillPaidOrderWithStatus(db, orderIdOrRef, qrSecret, options);
  return res.tickets;
}

export async function issueManualTicket(
  db: D1Database,
  input: IssueManualTicketInput,
  qrSecret: string,
  nowMs = Date.now()
): Promise<TicketWithCategory> {
  await expireStaleOrders(db, nowMs);
  const config = await getSiteConfig(db);
  if (config.lists_frozen) {
    throw new AppError(
      "LISTS_FROZEN",
      "Les listes sont gelées (jalon du 20 février 2027).",
      409
    );
  }

  const firstName = (input.holder_first_name || "").trim();
  const lastName = (input.holder_last_name || "").trim();
  if (!firstName || !lastName) {
    throw new AppError(
      "MISSING_HOLDER_NAME",
      "Veuillez renseigner le prénom et le nom du participant.",
      400
    );
  }

  const category = await db
    .prepare("SELECT * FROM ticket_categories WHERE code = ?")
    .bind(input.category_code)
    .first<TicketCategoryRecord>();
  if (!category) {
    throw new AppError("CATEGORY_NOT_FOUND", "Catégorie de billet introuvable.", 404);
  }

  // Enforce strict category <-> sub_type coherence
  const allowedSubTypes: Record<TicketCategoryCode, TicketSubType[]> = {
    UNIVERSITE: ["STANDARD"],
    GRAND_PUBLIC: ["STANDARD"],
    ENTREPRISE_CADRE: ["ENTREPRISE_200K", "ENTREPRISE_400K", "ENTREPRISE_800K"],
    NON_PAYANT: ["MEDIA", "VIP", "INFLUENCEUR", "INTERVENANT", "PARTENAIRE", "STANDARD"],
  };
  if (!allowedSubTypes[category.code].includes(input.sub_type)) {
    throw new AppError(
      "INVALID_SUBTYPE",
      "Le sous-type sélectionné ne correspond pas à la catégorie choisie.",
      400
    );
  }

  const packageAmountBySubType: Partial<Record<TicketSubType, number>> = {
    ENTREPRISE_200K: 200_000,
    ENTREPRISE_400K: 400_000,
    ENTREPRISE_800K: 800_000,
  };
  const packageAmount =
    packageAmountBySubType[input.sub_type] ?? Math.max(0, Math.round(input.package_amount_xaf ?? 0));

  const ticketUuid = crypto.randomUUID();
  const prefix = prefixForCategory(category.code);
  const ticketCode = `AJ-${prefix}-${ticketUuid.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
  const qrSignature = await signTicketPayload(ticketUuid, category.code, qrSecret);

  try {
    await db
      .prepare(
        `INSERT INTO tickets (
          ticket_uuid, ticket_code, order_id, seat_index, category_id, sub_type,
          holder_first_name, holder_last_name, holder_email, holder_phone, holder_organization,
          special_needs, package_amount_xaf, accounting_stage, qr_signature, status,
          scanned_at, scanned_by_id, created_by_id, created_at, updated_at
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VALID', NULL, NULL, ?, ?, ?)`
      )
      .bind(
        ticketUuid,
        ticketCode,
        category.id,
        input.sub_type,
        firstName,
        lastName,
        (input.holder_email || "").trim().toLowerCase(),
        (input.holder_phone || "").trim(),
        (input.holder_organization || "").trim(),
        (input.special_needs || "").trim().slice(0, 300),
        packageAmount,
        input.accounting_stage ?? "N_A",
        qrSignature,
        input.created_by_id,
        nowMs,
        nowMs
      )
      .run();
  } catch (err) {
    mapDbTriggerError(err);
  }

  const created = await getTicketByCode(db, ticketCode);
  if (!created) {
    throw new AppError("TICKET_CREATE_FAILED", "Impossible de créer le billet.", 500);
  }
  return created;
}

export async function getTicketByCode(
  db: D1Database,
  ticketCode: string
): Promise<TicketWithCategory | null> {
  const cleanCode = (ticketCode || "").trim().toUpperCase();
  if (!cleanCode) return null;
  return db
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
      WHERE t.ticket_code = ?`
    )
    .bind(cleanCode)
    .first<TicketWithCategory>();
}

export async function cancelTicket(
  db: D1Database,
  ticketIdOrCode: number | string,
  nowMs = Date.now()
): Promise<TicketWithCategory | null> {
  const config = await getSiteConfig(db);
  if (config.lists_frozen) {
    throw new AppError(
      "LISTS_FROZEN",
      "Les listes sont gelées : impossible d'annuler un billet après le 20 février 2027.",
      409
    );
  }
  const byId = typeof ticketIdOrCode === "number";
  await db
    .prepare(
      byId
        ? "UPDATE tickets SET status = 'CANCELLED', updated_at = ? WHERE id = ?"
        : "UPDATE tickets SET status = 'CANCELLED', updated_at = ? WHERE ticket_code = ?"
    )
    .bind(nowMs, byId ? ticketIdOrCode : String(ticketIdOrCode).trim().toUpperCase())
    .run();

  return db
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
      WHERE ${byId ? "t.id = ?" : "t.ticket_code = ?"}`
    )
    .bind(byId ? ticketIdOrCode : String(ticketIdOrCode).trim().toUpperCase())
    .first<TicketWithCategory>();
}

export async function updateAccountingStage(
  db: D1Database,
  ticketIdOrCode: number | string,
  stage: AccountingStage,
  nowMs = Date.now()
): Promise<TicketWithCategory | null> {
  const byId = typeof ticketIdOrCode === "number";
  await db
    .prepare(
      byId
        ? "UPDATE tickets SET accounting_stage = ?, updated_at = ? WHERE id = ?"
        : "UPDATE tickets SET accounting_stage = ?, updated_at = ? WHERE ticket_code = ?"
    )
    .bind(stage, nowMs, byId ? ticketIdOrCode : String(ticketIdOrCode).trim().toUpperCase())
    .run();

  return db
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
      WHERE ${byId ? "t.id = ?" : "t.ticket_code = ?"}`
    )
    .bind(byId ? ticketIdOrCode : String(ticketIdOrCode).trim().toUpperCase())
    .first<TicketWithCategory>();
}

function parseQrOrCodeInput(rawPayload: string):
  | { kind: "empty" }
  | { kind: "url"; ticketCode: string; sig: string }
  | { kind: "compact"; ticketUuid: string; sig: string }
  | { kind: "manual"; ticketCode: string }
  | { kind: "malformed" } {
  const raw = (rawPayload || "").trim();
  if (!raw) return { kind: "empty" };

  if (raw.includes("/billets/pass/")) {
    try {
      const parsed = raw.startsWith("http://") || raw.startsWith("https://")
        ? new URL(raw)
        : new URL(raw, "https://ajir.local");
      const parts = parsed.pathname.split("/").filter(Boolean);
      const code = (parts[parts.length - 1] ?? "").trim().toUpperCase();
      const sig = (parsed.searchParams.get("sig") ?? "").trim().toUpperCase();
      if (!code || !sig) return { kind: "malformed" };
      return { kind: "url", ticketCode: code, sig };
    } catch {
      return { kind: "malformed" };
    }
  }

  if (raw.toUpperCase().startsWith("AJIR27:")) {
    const parts = raw.split(":");
    if (parts.length !== 3 || !parts[1] || !parts[2]) {
      return { kind: "malformed" };
    }
    return {
      kind: "compact",
      ticketUuid: parts[1].trim(),
      sig: parts[2].trim().toUpperCase(),
    };
  }

  return { kind: "manual", ticketCode: raw.toUpperCase() };
}

export async function verifyAndConsumeScan(
  db: D1Database,
  rawPayload: string,
  operatorUserId: number,
  qrSecret: string,
  nowMs = Date.now()
): Promise<ScanResult> {
  const parsed = parseQrOrCodeInput(rawPayload);
  if (parsed.kind === "empty") {
    return { result: "INVALID", title: "CODE VIDE", message: "Aucun code fourni." };
  }
  if (parsed.kind === "malformed") {
    return {
      result: "INVALID",
      title: "BILLET INVALIDE",
      message: "Code QR falsifié, corrompu ou format non reconnu.",
    };
  }

  let ticket: TicketWithCategory | null = null;
  if (parsed.kind === "compact") {
    ticket = await db
      .prepare(
        `SELECT t.*, c.code AS category_code, c.name AS category_name,
                o.reference AS order_reference, o.total_amount_xaf AS order_total_amount_xaf,
                u.username AS scanned_by_username
         FROM tickets t
         JOIN ticket_categories c ON c.id = t.category_id
         LEFT JOIN orders o ON o.id = t.order_id
         LEFT JOIN users u ON u.id = t.scanned_by_id
         WHERE t.ticket_uuid = ?`
      )
      .bind(parsed.ticketUuid)
      .first<TicketWithCategory>();
    if (!ticket) {
      return {
        result: "INVALID",
        title: "BILLET INVALIDE",
        message: "Code QR introuvable dans le registre officiel.",
      };
    }
    const sigOk = await verifyTicketSignature(
      ticket.ticket_uuid,
      ticket.category_code,
      parsed.sig,
      qrSecret
    );
    if (!sigOk) {
      return {
        result: "INVALID",
        title: "SIGNATURE INVALIDE",
        message: "Code QR falsifié ou signature cryptographique invalide.",
      };
    }
  } else if (parsed.kind === "url") {
    ticket = await getTicketByCode(db, parsed.ticketCode);
    if (!ticket) {
      return {
        result: "INVALID",
        title: "BILLET INVALIDE",
        message: "Code QR introuvable dans le registre officiel.",
      };
    }
    const sigOk = await verifyTicketSignature(
      ticket.ticket_uuid,
      ticket.category_code,
      parsed.sig,
      qrSecret
    );
    if (!sigOk) {
      return {
        result: "INVALID",
        title: "SIGNATURE INVALIDE",
        message: "Code QR falsifié ou signature cryptographique invalide.",
      };
    }
  } else {
    ticket = await getTicketByCode(db, parsed.ticketCode);
    if (!ticket) {
      return {
        result: "INVALID",
        title: "BILLET INTROUVABLE",
        message: `Aucun billet enregistré pour le code « ${parsed.ticketCode} ».`,
      };
    }
  }

  const holderName = `${ticket.holder_first_name} ${ticket.holder_last_name}`.trim();
  const catLabel =
    ticket.sub_type !== "STANDARD" ? SUBTYPE_LABELS[ticket.sub_type] : ticket.category_name;

  if (ticket.status === "CANCELLED") {
    return {
      result: "INVALID",
      title: "BILLET ANNULÉ",
      message: `Le billet ${ticket.ticket_code} (${holderName}) a été annulé.`,
      ticket_code: ticket.ticket_code,
      holder_name: holderName,
      category: catLabel,
      organization: ticket.holder_organization,
    };
  }

  // Atomic conditional consume to prevent concurrent duplicate entry
  const upd = await db
    .prepare(
      `UPDATE tickets
       SET status = 'USED', scanned_at = ?, scanned_by_id = ?, updated_at = ?
       WHERE id = ? AND status = 'VALID'`
    )
    .bind(nowMs, operatorUserId, nowMs, ticket.id)
    .run();

  if ((upd.meta.changes ?? 0) === 1) {
    return {
      result: "VALID",
      title: "ACCÈS AUTORISÉ — VALIDE",
      message: "Participant enregistré comme présent.",
      ticket_code: ticket.ticket_code,
      holder_name: holderName,
      category: catLabel,
      organization: ticket.holder_organization,
      special_needs: ticket.special_needs,
      scanned_at: nowMs,
    };
  }

  const latest = (await getTicketByCode(db, ticket.ticket_code)) ?? ticket;
  if (latest.status === "CANCELLED") {
    return {
      result: "INVALID",
      title: "BILLET ANNULÉ",
      message: `Le billet ${latest.ticket_code} (${holderName}) a été annulé.`,
      ticket_code: latest.ticket_code,
      holder_name: holderName,
      category: catLabel,
      organization: latest.holder_organization,
      special_needs: latest.special_needs,
    };
  }

  const when = latest.scanned_at
    ? formatDoualaDateTime(latest.scanned_at, { includeSeconds: true })
    : "inconnue";
  const who = latest.scanned_by_username || "un opérateur";

  return {
    result: "DUPLICATE",
    title: "DÉJÀ SCANNÉ (DOUBLON)",
    message: `Déjà validé le ${when} par ${who}.`,
    ticket_code: latest.ticket_code,
    holder_name: holderName,
    category: catLabel,
    organization: latest.holder_organization,
    special_needs: latest.special_needs,
    scanned_at: latest.scanned_at,
  };
}

/**
 * Synchronize offline scanner batches in atomic chunks of 50 statements per D1 batch.
 */
export async function syncOfflineScans(
  db: D1Database,
  scans: OfflineScanInput[],
  operatorUserId: number,
  nowMs = Date.now()
): Promise<OfflineSyncResult> {
  if (!Array.isArray(scans) || scans.length === 0) {
    return { synced: 0, conflicts: 0, invalid: 0 };
  }

  let synced = 0;
  let conflicts = 0;
  let invalid = 0;
  const conflict_details: Array<{ ticket_code: string; scanned_at: number | null }> = [];

  const CHUNK_SIZE = 50;
  for (let offset = 0; offset < scans.length; offset += CHUNK_SIZE) {
    const chunk = scans.slice(offset, offset + CHUNK_SIZE);
    const normalizedCodes: string[] = [];
    const statements: D1PreparedStatement[] = [];

    for (const entry of chunk) {
      const code = (entry.ticket_code || "").trim().toUpperCase();
      if (!code) {
        invalid++;
        continue;
      }
      let scanTs = nowMs;
      if (typeof entry.scanned_at === "number" && Number.isFinite(entry.scanned_at)) {
        scanTs = entry.scanned_at;
      } else if (typeof entry.scanned_at === "string" && entry.scanned_at.trim()) {
        const parsed = Date.parse(entry.scanned_at);
        if (Number.isFinite(parsed)) scanTs = parsed;
      }
      normalizedCodes.push(code);
      statements.push(
        db
          .prepare(
            `UPDATE tickets
             SET status = 'USED', scanned_at = ?, scanned_by_id = ?, updated_at = ?
             WHERE ticket_code = ? AND status = 'VALID'`
          )
          .bind(scanTs, operatorUserId, nowMs, code)
      );
    }

    if (statements.length === 0) continue;
    const results = await db.batch(statements);
    const unappliedCodes: string[] = [];
    for (let i = 0; i < results.length; i++) {
      if ((results[i]?.meta.changes ?? 0) === 1) {
        synced++;
      } else {
        unappliedCodes.push(normalizedCodes[i]);
      }
    }

    if (unappliedCodes.length > 0) {
      const uniqueCodes = Array.from(new Set(unappliedCodes));
      const placeholders = uniqueCodes.map(() => "?").join(", ");
      const existing = await db
        .prepare(`SELECT ticket_code, status, scanned_at FROM tickets WHERE ticket_code IN (${placeholders})`)
        .bind(...uniqueCodes)
        .all<{ ticket_code: string; status: TicketStatus; scanned_at: number | null }>();

      const rowByCode = new Map<string, { status: TicketStatus; scanned_at: number | null }>();
      for (const row of existing.results ?? []) {
        rowByCode.set(row.ticket_code, { status: row.status, scanned_at: row.scanned_at });
      }
      for (const code of unappliedCodes) {
        const hit = rowByCode.get(code);
        if (hit?.status === "USED") {
          conflicts++;
          conflict_details.push({ ticket_code: code, scanned_at: hit.scanned_at });
        } else {
          invalid++;
        }
      }
    }
  }

  return { synced, conflicts, invalid, conflict_details };
}

export async function logAudit(
  db: D1Database,
  params: {
    actorId?: number | null;
    action: string;
    targetType?: string;
    targetId?: string | number;
    details?: Record<string, unknown>;
    ipAddress?: string;
    nowMs?: number;
  }
): Promise<void> {
  const nowMs = params.nowMs ?? Date.now();
  await db
    .prepare(
      `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.actorId ?? null,
      params.action,
      params.targetType ?? "",
      params.targetId !== undefined ? String(params.targetId) : "",
      JSON.stringify(params.details ?? {}),
      params.ipAddress ?? "",
      nowMs
    )
    .run();
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  CHECKIN_SCAN: "Contrôle d'accès · Scan QR",
  CHECKIN_OFFLINE_SYNC: "Synchronisation scans hors ligne",
  EXPORT_CSV: "Export CSV participants",
  EXPORT_EXCEL: "Export financier Excel généré",
  EXPORT_EMERGENCY_PDF: "Listing de secours PDF généré",
  LOGIN: "Connexion sécurisée opérateur",
  LOGOUT: "Déconnexion session",
  "2FA_VERIFIED": "Validation double authentification",
  UPDATE_SITE_CONFIG: "Mise à jour des paramètres",
  UPDATE_CATEGORY_PRICE: "Mise à jour d'un tarif",
  UPDATE_PROMO: "Mise à jour d'un code promo",
  ISSUE_MANUAL_TICKET: "Invitation protocolaire émise",
  CANCEL_TICKET: "Billet annulé par le Pôle Finance",
  UPDATE_PACKAGE_STAGE: "Stade comptable mis à jour",
  PUBLIC_CONTACT_INQUIRY: "Nouveau message formulaire contact",
};

export async function getBackofficeNotifications(
  db: D1Database,
  nowMs = Date.now()
): Promise<BackofficeNotification[]> {
  const [paidOrders, failedTx, audits] = await Promise.all([
    db
      .prepare(
        `SELECT o.id, o.reference, o.buyer_first_name, o.buyer_last_name,
                o.total_amount_xaf, o.paid_at, o.updated_at, c.name AS category_name
         FROM orders o
         JOIN ticket_categories c ON c.id = o.category_id
         WHERE o.status = 'PAID'
         ORDER BY COALESCE(o.paid_at, o.updated_at) DESC
         LIMIT 4`
      )
      .all<{
        id: number;
        reference: string;
        buyer_first_name: string;
        buyer_last_name: string;
        total_amount_xaf: number;
        paid_at: number | null;
        updated_at: number;
        category_name: string;
      }>(),
    db
      .prepare(
        `SELECT t.id, t.amount_xaf, t.channel, t.created_at,
                o.buyer_first_name, o.buyer_last_name
         FROM payment_transactions t
         LEFT JOIN orders o ON o.id = t.order_id
         WHERE t.status IN ('REFUSED', 'CANCELLED')
         ORDER BY t.created_at DESC
         LIMIT 3`
      )
      .all<{
        id: number;
        amount_xaf: number;
        channel: PaymentChannel;
        created_at: number;
        buyer_first_name: string | null;
        buyer_last_name: string | null;
      }>(),
    db
      .prepare(
        `SELECT a.id, a.action, a.target_type, a.created_at, u.username AS actor_username
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_id
         ORDER BY a.created_at DESC
         LIMIT 4`
      )
      .all<Pick<AuditLogRecord, "id" | "action" | "target_type" | "created_at" | "actor_username">>(),
  ]);

  const notifs: BackofficeNotification[] = [];

  for (const o of paidOrders.results ?? []) {
    const fullName = `${o.buyer_first_name} ${o.buyer_last_name}`.trim();
    notifs.push({
      id: `paid_${o.id}`,
      type: "success",
      title: "Paiement CinetPay Encaissé",
      message: `${fullName} · ${formatFcfa(o.total_amount_xaf)} (${o.category_name})`,
      time: o.paid_at ?? o.updated_at ?? nowMs,
      link: `/backoffice/participants/?q=${encodeURIComponent(o.reference)}`,
    });
  }

  for (const tx of failedTx.results ?? []) {
    const buyer =
      tx.buyer_first_name || tx.buyer_last_name
        ? `${tx.buyer_first_name ?? ""} ${tx.buyer_last_name ?? ""}`.trim()
        : "Client";
    const chLabel = PAYMENT_CHANNEL_LABELS[tx.channel] ?? "CinetPay";
    notifs.push({
      id: `tx_${tx.id}`,
      type: "error",
      title: "Paiement échoué CinetPay",
      message: `${buyer} · ${formatFcfa(tx.amount_xaf)} (${chLabel})`,
      time: tx.created_at ?? nowMs,
      link: "/backoffice/",
    });
  }

  for (const a of audits.results ?? []) {
    const label = AUDIT_ACTION_LABELS[a.action] ?? a.action;
    const actor = a.actor_username || "Système";
    const target = a.target_type ? ` · ${a.target_type}` : "";
    notifs.push({
      id: `audit_${a.id}`,
      type: "info",
      title: label,
      message: `Par ${actor}${target}`,
      time: a.created_at ?? nowMs,
      link: "/backoffice/config/",
    });
  }

  notifs.sort((a, b) => b.time - a.time);
  return notifs.slice(0, 6);
}

export async function createUserWithGovernance(
  db: D1Database,
  input: {
    username: string;
    password_hash: string;
    first_name?: string;
    last_name?: string;
    email?: string;
    phone?: string;
    role: UserRole;
    is_superuser?: boolean;
    is_active?: boolean;
    nowMs?: number;
  }
): Promise<PublicUser> {
  const nowMs = input.nowMs ?? Date.now();
  const username = (input.username || "").trim().toLowerCase();
  if (!username) {
    throw new AppError("INVALID_USERNAME", "Le nom d'utilisateur est obligatoire.", 400);
  }

  const isSuper = input.is_superuser ? 1 : 0;
  const isActive = input.is_active === false ? 0 : 1;

  try {
    await db
      .prepare(
        `INSERT INTO users (
          username, password_hash, first_name, last_name, email, phone,
          role, is_superuser, is_active, totp_secret, is_2fa_enabled,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, ?, ?)`
      )
      .bind(
        username,
        input.password_hash,
        (input.first_name || "").trim(),
        (input.last_name || "").trim(),
        (input.email || "").trim().toLowerCase(),
        (input.phone || "").trim(),
        input.role,
        isSuper,
        isActive,
        nowMs,
        nowMs
      )
      .run();
  } catch (err) {
    mapDbTriggerError(err);
  }

  const created = await db
    .prepare("SELECT * FROM users WHERE username = ?")
    .bind(username)
    .first<UserRecord>();
  if (!created) {
    throw new AppError("USER_CREATE_FAILED", "Impossible de créer l'utilisateur.", 500);
  }
  return toPublicUser(created);
}

export async function listAdminAndCheckinUsers(db: D1Database): Promise<PublicUser[]> {
  const res = await db
    .prepare(
      `SELECT id, username, first_name, last_name, email, phone, role,
              is_superuser, is_active, is_2fa_enabled, created_at, updated_at
       FROM users
       ORDER BY
         CASE role
           WHEN 'FINANCE_ADMIN' THEN 1
           WHEN 'TECH_ADMIN' THEN 2
           ELSE 3
         END ASC,
         username ASC`
    )
    .all<
      Omit<UserRecord, "password_hash" | "totp_secret">
    >();

  return (res.results ?? []).map((row) => ({
    id: row.id,
    username: row.username,
    first_name: row.first_name,
    last_name: row.last_name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    is_superuser: Boolean(row.is_superuser),
    is_active: Boolean(row.is_active),
    is_2fa_enabled: Boolean(row.is_2fa_enabled),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }));
}
