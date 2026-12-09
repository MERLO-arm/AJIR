/**
 * Back-office HTML view renderers for AJIR Cameroun 2027:
 * 1:1 structural parity with D:\AJIR CAM\platform\templates\backoffice\*,
 * styled strictly with AJIR Charte Graphique v1.0:
 * - Dark surfaces: #0E2436, #091926, #18354D, #14324A
 * - Primary Blue: #14324A (hover #1D4463)
 * - Gold Accent CTA / Active Pills: #B8862B (hover #9E7121) with #0E2436 bold text (never white text on #B8862B)
 * - Gold Text: #85601A on white/sable, #E3C58A on dark navy
 * - Light surfaces & borders: #F6F1E7, #FAF7F0, #E2DACB, #EDE7DA
 * - States: #2B6A4C/#EAF3EE/#BBD6C6 (success), #B3261E/#FDECEC/#F5C2C0 (error), #85601A/#FBF4E4/#E3C58A (warning)
 * - Typography: Lora (headings/.font-display) + Source Sans 3 (body, tabular-nums) — only 2 fonts, zero emojis
 */
import { ENTERPRISE_TIERS, EVENT_META, POLES } from "../data/event";
import { canAccessFinance } from "../lib/auth";
import { lucideIcon } from "../lib/brand";
import {
  ACCOUNTING_STAGE_LABELS,
  PAYMENT_CHANNEL_LABELS,
  ROLE_LABELS,
  SUBTYPE_LABELS,
  TICKET_STATUS_LABELS,
} from "../lib/db";
import {
  doualaDayLabel,
  escapeHtml,
  formatDoualaDateTime,
  formatFcfa,
  getInitials,
} from "../lib/format";
import { computeAllocation751510 } from "../lib/pricing";
import { renderConfirmationEmailHtml } from "./email-template";
import type {
  AccountingStage,
  AuditLogRecord,
  CategoryStats,
  LaunchSubscriberRecord,
  PaymentChannel,
  PromoCodeRecord,
  PublicUser,
  SiteConfigRecord,
  TicketCategoryRecord,
  TicketStatus,
  TicketWithCategory,
  UserRecord,
} from "../types";

export interface DashboardKpis {
  totalIssued: number;
  totalReserved: number;
  totalCheckedIn: number;
  totalCancelled: number;
  paidOrdersCount: number;
  grossPublicXaf: number;
  estimatedFeesXaf: number;
  netPublicXaf: number;
  enterpriseCollectedXaf: number;
  enterprisePipelineXaf: number;
  totalNetConsolidatedXaf: number;
}

export interface DailyChartPoint {
  dateKey: string;
  paidCount: number;
  enterpriseCount: number;
  nonPayantCount: number;
  totalCount: number;
}

export interface ChannelBreakdownItem {
  channel: PaymentChannel;
  txCount: number;
  amountXaf: number;
  estimatedFeeXaf: number;
}

export interface RecentOrderItem {
  reference: string;
  buyer_name: string;
  category_name: string;
  quantity: number;
  total_amount_xaf: number;
  status: string;
  created_at: number;
}

export interface ParticipantFilters {
  q: string;
  category: string;
  status: string;
  accounting_stage: string;
}

function safeJsonForScript(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

function statusBadgeHtml(status: TicketStatus): string {
  switch (status) {
    case "VALID":
      return `<span class="inline-flex px-2.5 py-1 rounded-full text-xs font-semibold bg-[#EAF3EE] text-[#2B6A4C]">${escapeHtml(TICKET_STATUS_LABELS.VALID)}</span>`;
    case "USED":
      return `<span class="inline-flex px-2.5 py-1 rounded-full text-xs font-semibold bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]">${escapeHtml(TICKET_STATUS_LABELS.USED)}</span>`;
    case "CANCELLED":
      return `<span class="inline-flex px-2.5 py-1 rounded-full text-xs font-semibold bg-[#FDECEC] text-[#B3261E]">${escapeHtml(TICKET_STATUS_LABELS.CANCELLED)}</span>`;
  }
}

function accountingBadgeHtml(stage: AccountingStage): string {
  switch (stage) {
    case "COLLECTED":
      return `<span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#EAF3EE] text-[#2B6A4C]">${escapeHtml(ACCOUNTING_STAGE_LABELS.COLLECTED)}</span>`;
    case "INVOICED":
      return `<span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]">${escapeHtml(ACCOUNTING_STAGE_LABELS.INVOICED)}</span>`;
    case "SIGNED":
      return `<span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#14324A] text-white">${escapeHtml(ACCOUNTING_STAGE_LABELS.SIGNED)}</span>`;
    default:
      return `<span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#F6F1E7] text-[#56626E] border border-[#E2DACB]">${escapeHtml(ACCOUNTING_STAGE_LABELS.N_A)}</span>`;
  }
}

function renderPaginationHtml(
  page: number,
  totalPages: number,
  totalCount: number,
  filters: ParticipantFilters
): string {
  const buildUrl = (targetPage: number) => {
    const qs = new URLSearchParams();
    if (filters.q) qs.set("q", filters.q);
    if (filters.category && filters.category !== "ALL") qs.set("category", filters.category);
    if (filters.status && filters.status !== "ALL") qs.set("status", filters.status);
    if (filters.accounting_stage && filters.accounting_stage !== "ALL") {
      qs.set("accounting_stage", filters.accounting_stage);
    }
    qs.set("page", String(targetPage));
    return `/backoffice/participants/?${qs.toString()}`;
  };

  return `<div class="px-6 py-4 border-t border-[#EDE7DA] flex flex-wrap items-center justify-between gap-3 text-xs text-[#56626E]">
  <div>
    Page <strong class="text-[#14324A] tabular-nums">${page}</strong> sur <strong class="text-[#14324A] tabular-nums">${totalPages}</strong>
    · Total : <strong class="text-[#14324A] tabular-nums">${totalCount}</strong>
  </div>
  <div class="flex items-center gap-2">
    ${
      page > 1
        ? `<a href="${escapeHtml(buildUrl(page - 1))}" class="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] font-semibold text-[#14324A] transition">${lucideIcon("arrow-left", 14, "w-3.5 h-3.5")}<span>Précédent</span></a>`
        : ""
    }
    ${
      page < totalPages
        ? `<a href="${escapeHtml(buildUrl(page + 1))}" class="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] font-semibold text-[#14324A] transition"><span>Suivant</span>${lucideIcon("arrow-right", 14, "w-3.5 h-3.5")}</a>`
        : ""
    }
  </div>
</div>`;
}

// ---------------------------------------------------------------------------
// 1. Login & 2FA Views (1:1 port of login.html & verify_2fa.html)
// ---------------------------------------------------------------------------
export function renderLoginView(params: {
  csrfToken: string;
  error?: string;
  username?: string;
}): string {
  return `<div class="min-h-[82vh] bg-[#F6F1E7] flex items-center justify-center px-4 py-14">
  <div class="max-w-md w-full bg-white rounded-2xl shadow-md border border-[#E2DACB] p-8 space-y-6">
    <div class="text-center space-y-2.5 flex flex-col items-center">
      <img src="/img/brand/ajir-logo-light.png" alt="AJIR Cameroun" class="h-12 w-auto object-contain mx-auto">
      <div class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#FBF4E4] border border-[#E3C58A] text-[11px] font-bold uppercase tracking-wider text-[#85601A]">
        <span class="w-1.5 h-1.5 rounded-full bg-[#B8862B]"></span>
        Accès restreint · Gouvernance 3 Admins
      </div>
      <h1 class="font-display text-2xl font-bold text-[#14324A]">Espace Supervision AJIR</h1>
      <p class="text-xs text-[#56626E]">
        Administration Pôle 2 (Finance) · Pôle 6 (Technique) &amp; Opérateurs Scan QR
      </p>
    </div>

    ${
      params.error
        ? `<div class="rounded-xl bg-[#FDECEC] border border-[#F5C2C0] px-4 py-3 text-xs font-semibold text-[#B3261E] flex items-start gap-2" role="alert">
      ${lucideIcon("x-circle", 16, "w-4 h-4 shrink-0 mt-0.5")}
      <span>${escapeHtml(params.error)}</span>
    </div>`
        : ""
    }

    <form method="post" action="/backoffice/login/" class="space-y-4">
      <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
      <div>
        <label for="login-username" class="block text-xs font-semibold text-[#14324A] mb-1.5">Identifiant</label>
        <input
          id="login-username"
          type="text"
          name="username"
          required
          autofocus
          autocomplete="username"
          value="${escapeHtml(params.username ?? "")}"
          placeholder="Ex. elizabeth, armel, accueil"
          class="w-full h-11 px-4 rounded-xl bg-[#FAF7F0] border border-[#E2DACB] text-sm text-[#1C2833] focus:bg-white focus:outline-none focus:border-[#B8862B]"
        >
      </div>
      <div>
        <label for="login-password" class="block text-xs font-semibold text-[#14324A] mb-1.5">Mot de passe</label>
        <input
          id="login-password"
          type="password"
          name="password"
          required
          autocomplete="current-password"
          class="w-full h-11 px-4 rounded-xl bg-[#FAF7F0] border border-[#E2DACB] text-sm text-[#1C2833] focus:bg-white focus:outline-none focus:border-[#B8862B]"
        >
      </div>
      <button type="submit" class="w-full min-h-[44px] py-3 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-bold text-sm shadow-xs transition cursor-pointer flex items-center justify-center gap-2">
        ${lucideIcon("lock", 16, "w-4 h-4")}
        <span>Se connecter</span>
      </button>
    </form>

    <div class="flex items-center justify-between pt-4 border-t border-[#EDE7DA] text-xs text-[#56626E]">
      <a href="/" class="font-semibold text-[#85601A] hover:text-[#14324A] transition">Retour au site public</a>
      <span>${escapeHtml(EVENT_META.signatureFr)}</span>
    </div>
  </div>
</div>`;
}

export function render2faView(params: {
  csrfToken: string;
  user: PublicUser;
  setupRequired: boolean;
  qrSvg?: string;
  totpSecret?: string;
  error?: string;
}): string {
  const fullName =
    `${params.user.first_name} ${params.user.last_name}`.trim() || params.user.username;
  return `<div class="min-h-[82vh] bg-[#F6F1E7] flex items-center justify-center px-4 py-14">
  <div class="max-w-md w-full bg-white rounded-2xl shadow-md border border-[#E2DACB] p-8 space-y-5">
    <div class="text-center space-y-2 flex flex-col items-center">
      <img src="/img/brand/ajir-logo-light.png" alt="AJIR Cameroun" class="h-12 w-auto object-contain mx-auto">
      <span class="inline-block px-3 py-1 rounded-full bg-[#FBF4E4] border border-[#E3C58A] text-[#85601A] text-[11px] font-bold uppercase tracking-wider">
        Sécurité TOTP
      </span>
      <h1 class="font-display text-xl font-bold text-[#14324A]">Double Authentification (2FA)</h1>
      <p class="text-xs text-[#56626E]">
        Compte : <strong class="text-[#14324A]">${escapeHtml(fullName)}</strong> (${escapeHtml(ROLE_LABELS[params.user.role])})
      </p>
      <p class="text-xs text-[#56626E]">
        Saisissez le code à 6 chiffres généré par votre application d'authentification.
      </p>
    </div>

    ${
      params.error
        ? `<div class="rounded-xl bg-[#FDECEC] border border-[#F5C2C0] px-4 py-3 text-xs font-semibold text-[#B3261E] flex items-start gap-2" role="alert">
      ${lucideIcon("x-circle", 16, "w-4 h-4 shrink-0 mt-0.5")}
      <span>${escapeHtml(params.error)}</span>
    </div>`
        : ""
    }

    ${
      params.setupRequired && params.qrSvg && params.totpSecret
        ? `<div class="rounded-xl bg-[#F6F1E7] border border-[#E2DACB] p-4 space-y-3">
      <div class="flex items-center gap-2 text-xs font-bold text-[#14324A]">
        ${lucideIcon("shield-check", 16, "w-4 h-4 text-[#2B6A4C]")}
        <span>Configuration initiale obligatoire du TOTP</span>
      </div>
      <p class="text-xs text-[#56626E] leading-relaxed">
        Scannez ce code QR avec votre application d'authentification (Google Authenticator, FreeOTP, Authy) puis saisissez le premier code à 6 chiffres.
      </p>
      <div class="flex justify-center p-3 bg-white rounded-xl border border-[#E2DACB]">
        <div class="w-40 h-40 [&>svg]:w-full [&>svg]:h-full">${params.qrSvg}</div>
      </div>
      <div>
        <div class="text-[11px] font-semibold text-[#56626E] mb-1">Clé manuelle (Base32)</div>
        <div class="px-3 py-2 rounded-lg bg-white border border-[#E2DACB] text-xs font-bold text-[#14324A] tabular-nums break-all">
          ${escapeHtml(params.totpSecret)}
        </div>
      </div>
    </div>`
        : ""
    }

    <form method="post" action="/backoffice/2fa/" class="space-y-4">
      <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
      <div>
        <label for="totp-code" class="block text-xs font-semibold text-[#14324A] mb-1.5">Code à 6 chiffres</label>
        <input
          id="totp-code"
          type="text"
          name="code"
          inputmode="numeric"
          pattern="[0-9]{6}"
          maxlength="6"
          required
          autofocus
          autocomplete="one-time-code"
          placeholder="000000"
          class="w-full h-12 rounded-xl bg-[#FAF7F0] border border-[#E2DACB] text-center text-2xl tracking-widest font-bold tabular-nums text-[#14324A] focus:bg-white focus:outline-none focus:border-[#B8862B]"
        >
      </div>
      <button type="submit" class="w-full min-h-[44px] py-3 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-bold text-sm shadow-xs transition cursor-pointer flex items-center justify-center gap-2">
        ${lucideIcon("shield-check", 16, "w-4 h-4")}
        <span>Valider le code</span>
      </button>
    </form>

    <form method="post" action="/backoffice/logout/" class="m-0">
      <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
      <button type="submit" class="w-full min-h-[44px] py-2.5 rounded-full border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] text-xs font-semibold text-[#14324A] transition cursor-pointer flex items-center justify-center gap-2">
        ${lucideIcon("log-out", 15, "w-4 h-4")}
        <span>Annuler et changer de compte</span>
      </button>
    </form>
  </div>
</div>`;
}

// ---------------------------------------------------------------------------
// 2. Dashboard View (1:1 port of dashboard.html + ApexCharts + strict RBAC)
// ---------------------------------------------------------------------------
export function renderDashboardView(params: {
  user: PublicUser;
  siteConfig: SiteConfigRecord;
  categories: CategoryStats[];
  kpis: DashboardKpis;
  dailySeries: DailyChartPoint[];
  channelBreakdown: ChannelBreakdownItem[];
  recentAudits: AuditLogRecord[];
  recentOrders: RecentOrderItem[];
  cspNonce?: string;
}): string {
  const { siteConfig, kpis, categories } = params;
  const isFinance = canAccessFinance(params.user);

  const remainingGlobal = Math.max(
    0,
    EVENT_META.maxCapacity - kpis.totalIssued - kpis.totalReserved
  );
  const fillRatePct =
    EVENT_META.maxCapacity > 0
      ? Math.round((kpis.totalIssued / EVENT_META.maxCapacity) * 1000) / 10
      : 0;
  const alloc = computeAllocation751510(kpis.totalNetConsolidatedXaf);

  const entCat = categories.find((c) => c.category.code === "ENTREPRISE_CADRE");
  const entIssuedCount = entCat ? entCat.issued : 0;

  // Channel stats + 36-tick segmented bar (["#B8862B", "#14324A", "#2B6A4C", "#85601A", "#E2DACB"])
  const channelColors: Record<PaymentChannel, string> = {
    MOMO_MTN: "#B8862B",
    ORANGE_MONEY: "#14324A",
    CARD: "#2B6A4C",
    EXPRESS_UNION: "#85601A",
    UNKNOWN: "#E2DACB",
  };
  const byChannel = new Map<PaymentChannel, ChannelBreakdownItem>();
  let totalTxCount = 0;
  for (const ch of params.channelBreakdown) {
    byChannel.set(ch.channel, ch);
    totalTxCount += ch.txCount;
  }

  const orderedChannels: PaymentChannel[] = [
    "MOMO_MTN",
    "ORANGE_MONEY",
    "CARD",
    "EXPRESS_UNION",
    "UNKNOWN",
  ];
  const channelStats: Array<{
    code: PaymentChannel;
    label: string;
    color: string;
    count: number;
    amount: number;
  }> = [];
  const ticks: string[] = [];

  for (const chCode of orderedChannels) {
    const found = byChannel.get(chCode);
    const cnt = found?.txCount ?? 0;
    const amt = found?.amountXaf ?? 0;
    const color = channelColors[chCode];
    if (
      cnt > 0 ||
      chCode === "MOMO_MTN" ||
      chCode === "ORANGE_MONEY" ||
      chCode === "CARD"
    ) {
      channelStats.push({
        code: chCode,
        label: PAYMENT_CHANNEL_LABELS[chCode] ?? chCode,
        color,
        count: cnt,
        amount: amt,
      });
    }
    if (totalTxCount > 0 && cnt > 0) {
      const nTicks = Math.max(1, Math.round((cnt / totalTxCount) * 36));
      for (let i = 0; i < nTicks; i++) {
        ticks.push(color);
      }
    }
  }
  while (ticks.length < 36) {
    ticks.push("#E2DACB");
  }
  const channelTicks = ticks.slice(0, 36);

  // Donut breakdown + ApexCharts dataset
  const catColors = ["#14324A", "#B8862B", "#2B6A4C", "#85601A"];
  const catMap = new Map<string, CategoryStats>();
  for (const item of categories) {
    catMap.set(item.category.code, item);
  }

  const chartData = {
    days: params.dailySeries.map((d) => doualaDayLabel(d.dateKey)),
    tickets_day: params.dailySeries.map((d) => d.totalCount),
    paid_day: params.dailySeries.map((d) => d.paidCount),
    compartment_labels: categories.map((item) =>
      item.category.name.split("(")[0].trim()
    ),
    compartment_issued: categories.map((item) => item.issued),
    compartment_remaining: categories.map((item) => item.remaining),
    donut_labels: [
      "Université",
      "Grand Public",
      "Entreprises",
      "Non Payants",
      "Places Libres",
    ],
    donut_values: [
      catMap.get("UNIVERSITE")?.issued ?? 0,
      catMap.get("GRAND_PUBLIC")?.issued ?? 0,
      catMap.get("ENTREPRISE_CADRE")?.issued ?? 0,
      catMap.get("NON_PAYANT")?.issued ?? 0,
      remainingGlobal,
    ],
    total_issued_label: `${kpis.totalIssued} / ${EVENT_META.maxCapacity}`,
  };

  return `<div class="space-y-6">
  <!-- Top Sales Dashboard Card (AJIR Charte v1.0) -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-5 sm:p-6 space-y-5 shadow-xs">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <div class="flex flex-wrap items-center gap-2 mb-1">
          <span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
            siteConfig.sales_open
              ? "bg-[#EAF3EE] text-[#2B6A4C]"
              : "bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]"
          }">
            ${siteConfig.sales_open ? "Billetterie ouverte" : "Billetterie suspendue"}
          </span>
          <span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
            siteConfig.lists_frozen
              ? "bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]"
              : "bg-[#F6F1E7] text-[#56626E] border border-[#E2DACB]"
          }">
            ${siteConfig.lists_frozen ? "Listes gelées" : `Gel prévu : ${escapeHtml(EVENT_META.freezeDate)}`}
          </span>
        </div>
        <h1 class="text-xl font-display font-bold text-[#14324A]">Supervision Billetterie &amp; Finance</h1>
        <p class="text-sm text-[#56626E]">
          Suivi en temps réel des 400 participants, encaissements CinetPay et clé 75 % / 15 % / 10 %
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2.5">
        <span class="inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 rounded-xl border border-[#E2DACB] bg-[#F6F1E7] text-xs font-semibold text-[#14324A]">
          ${lucideIcon("calendar", 15, "w-4 h-4 text-[#85601A]")}
          <span>Nov 2026 – 27 Fév 2027</span>
        </span>
        <a href="/backoffice/participants/export.csv" class="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] text-xs font-semibold text-[#14324A] transition">
          ${lucideIcon("download", 14, "w-3.5 h-3.5")}
          <span>CSV</span>
        </a>
        ${
          isFinance
            ? `<a href="/backoffice/participants/export.xlsx" class="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold shadow-xs transition">
          ${lucideIcon("file-spreadsheet", 15, "w-4 h-4")}
          <span>Exporter Excel</span>
        </a>`
            : `<a href="/backoffice/participants/" class="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-bold shadow-xs transition">
          ${lucideIcon("users", 15, "w-4 h-4")}
          <span>Gérer les 400 places</span>
        </a>`
        }
      </div>
    </div>

    <!-- 4 KPI Cards with Mini Sparklines -->
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      <!-- KPI 1: Revenue (RBAC masked for TECH_ADMIN) -->
      <div class="rounded-2xl border border-[#E2DACB] p-4 bg-white flex flex-col justify-between gap-3">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="text-xs font-semibold text-[#56626E]">Recettes Nettes Billetterie</div>
            <div class="text-xs font-semibold ${isFinance ? "text-[#2B6A4C]" : "text-[#85601A]"} mt-1 tabular-nums">
              ${
                isFinance
                  ? `Brut : ${escapeHtml(formatFcfa(kpis.grossPublicXaf))}`
                  : "Accès réservé Pôle 2 Finance"
              }
            </div>
          </div>
          <span class="w-9 h-9 rounded-xl bg-[#EAF3EE] text-[#2B6A4C] flex items-center justify-center shrink-0">
            ${lucideIcon("credit-card", 18, "w-5 h-5")}
          </span>
        </div>
        <div class="flex items-end justify-between gap-2">
          <div class="text-2xl font-display font-bold text-[#14324A] tracking-tight tabular-nums">
            ${isFinance ? escapeHtml(formatFcfa(kpis.netPublicXaf)) : "Confidentiel"}
          </div>
          <svg class="w-16 h-8 shrink-0" viewBox="0 0 64 28" fill="none" aria-hidden="true">
            <path d="M2 22L12 18L20 20L30 11L40 15L50 7L62 10" stroke="#2B6A4C" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>
      </div>

      <!-- KPI 2: Issued Tickets -->
      <div class="rounded-2xl border border-[#E2DACB] p-4 bg-white flex flex-col justify-between gap-3">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="text-xs font-semibold text-[#56626E]">Billets Émis (Base 400)</div>
            <div class="text-xs font-semibold text-[#85601A] mt-1 tabular-nums">
              ${remainingGlobal} libres · ${kpis.totalReserved} en cours
            </div>
          </div>
          <span class="w-9 h-9 rounded-xl bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A] flex items-center justify-center shrink-0">
            ${lucideIcon("ticket", 18, "w-5 h-5")}
          </span>
        </div>
        <div class="flex items-end justify-between gap-2">
          <div class="text-2xl font-display font-bold text-[#14324A] tracking-tight tabular-nums">
            ${kpis.totalIssued} <span class="text-sm font-medium text-[#56626E]">/ 400</span>
          </div>
          <svg class="w-16 h-8 shrink-0" viewBox="0 0 64 28" fill="none" aria-hidden="true">
            <path d="M2 23L14 14L24 19L34 8L46 16L54 10L62 14" stroke="#B8862B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>
      </div>

      <!-- KPI 3: Fill Rate & Check-in -->
      <div class="rounded-2xl border border-[#E2DACB] p-4 bg-white flex flex-col justify-between gap-3">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="text-xs font-semibold text-[#56626E]">Taux de Remplissage</div>
            <div class="text-xs font-semibold text-[#14324A] mt-1 tabular-nums">
              ${kpis.totalCheckedIn} scannés · ${kpis.totalCancelled} annulés
            </div>
          </div>
          <span class="w-9 h-9 rounded-xl bg-[#F6F1E7] text-[#14324A] border border-[#E2DACB] flex items-center justify-center shrink-0">
            ${lucideIcon("qr-code", 18, "w-5 h-5")}
          </span>
        </div>
        <div class="flex items-end justify-between gap-2">
          <div class="text-2xl font-display font-bold text-[#14324A] tracking-tight tabular-nums">
            ${fillRatePct} %
          </div>
          <svg class="w-16 h-8 shrink-0" viewBox="0 0 64 28" fill="none" aria-hidden="true">
            <path d="M2 20L12 16L22 10L32 15L42 9L52 13L62 6" stroke="#14324A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>
      </div>

      <!-- KPI 4: Enterprise Packages -->
      <div class="rounded-2xl border border-[#E2DACB] p-4 bg-white flex flex-col justify-between gap-3">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="text-xs font-semibold text-[#56626E]">Packages Entreprises</div>
            <div class="text-xs font-semibold text-[#85601A] mt-1 tabular-nums">
              ${
                isFinance
                  ? `Encaissé : ${escapeHtml(formatFcfa(kpis.enterpriseCollectedXaf))}`
                  : "Montants réservés Pôle 2"
              }
            </div>
          </div>
          <span class="w-9 h-9 rounded-xl bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A] flex items-center justify-center shrink-0">
            ${lucideIcon("building-2", 18, "w-5 h-5")}
          </span>
        </div>
        <div class="flex items-end justify-between gap-2">
          <div class="text-2xl font-display font-bold text-[#14324A] tracking-tight tabular-nums">
            ${entIssuedCount} <span class="text-sm font-medium text-[#56626E]">/ 26</span>
          </div>
          <svg class="w-16 h-8 shrink-0" viewBox="0 0 64 28" fill="none" aria-hidden="true">
            <path d="M2 18L14 13L26 20L36 12L48 16L62 9" stroke="#85601A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>
      </div>
    </div>
  </div>

  <!-- Row 2: Main Area Chart (8 cols) + Donut Chart 400 Places (4 cols) -->
  <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
    <div class="lg:col-span-8 bg-white rounded-2xl border border-[#E2DACB] p-6 shadow-xs">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 class="text-base font-display font-bold text-[#14324A]">Évolution des Ventes &amp; Émissions</h2>
          <p class="text-xs text-[#56626E]">Suivi journalier des billets émis sur 10 jours (Africa/Douala UTC+1)</p>
        </div>
        <div class="inline-flex rounded-xl bg-[#F6F1E7] border border-[#E2DACB] p-1 text-xs font-semibold">
          <span class="px-3 py-1 rounded-lg bg-white text-[#14324A] shadow-2xs">10 derniers jours</span>
          <span class="px-3 py-1 text-[#56626E]">Temps réel</span>
        </div>
      </div>
      <div id="chart-revenue-area" class="w-full min-h-[280px]"></div>
    </div>

    <div class="lg:col-span-4 bg-white rounded-2xl border border-[#E2DACB] p-6 flex flex-col justify-between shadow-xs">
      <div class="flex items-center justify-between mb-2">
        <h2 class="text-base font-display font-bold text-[#14324A]">Répartition des 400 Places</h2>
        <span class="px-2.5 py-0.5 rounded-full bg-[#FBF4E4] border border-[#E3C58A] text-xs font-bold text-[#85601A] tabular-nums">
          ${kpis.totalIssued} / 400
        </span>
      </div>
      <div id="chart-seats-donut" class="w-full min-h-[220px] flex items-center justify-center"></div>
      <div class="space-y-2.5 pt-3 border-t border-[#EDE7DA] text-xs">
        ${categories
          .map((item, idx) => {
            const dotColor = catColors[idx % catColors.length] ?? "#14324A";
            return `<div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${dotColor};"></span>
            <span class="font-medium text-[#1C2833]">${escapeHtml(item.category.name)}</span>
          </div>
          <span class="font-bold text-[#14324A] tabular-nums">${item.issued} / ${item.category.quota}</span>
        </div>`;
          })
          .join("")}
      </div>
    </div>
  </div>

  <!-- Row 3: 3-Column Analytics (Compartments Bar + Channel Ticks + 75/15/10 Rule) -->
  <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
    <!-- Stacked Rounded Bars -->
    <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 shadow-xs">
      <div class="flex items-center justify-between mb-3">
        <div>
          <h2 class="text-base font-display font-bold text-[#14324A]">Quotas par Compartiment</h2>
          <p class="text-xs text-[#56626E]">Places émises vs disponibles</p>
        </div>
        <span class="text-xs font-bold text-[#14324A] tabular-nums">Total : 400</span>
      </div>
      <div id="chart-compartments-bar" class="w-full min-h-[235px]"></div>
    </div>

    <!-- Segmented 36 Vertical Tick Bar -->
    <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 flex flex-col justify-between shadow-xs">
      <div>
        <h2 class="text-base font-display font-bold text-[#14324A]">Canaux d'Encaissement</h2>
        <p class="text-xs text-[#56626E]">Performance CinetPay par moyen de paiement</p>

        <div class="mt-4 flex items-baseline gap-2">
          <span class="text-3xl font-display font-bold text-[#14324A] tabular-nums">${totalTxCount}</span>
          <span class="text-xs font-semibold text-[#2B6A4C]">transactions confirmées</span>
        </div>

        <!-- 36 Vertical Tick Bars -->
        <div class="mt-4 flex items-center gap-[3px] h-7" aria-hidden="true">
          ${channelTicks
            .map(
              (color) =>
                `<span class="flex-1 h-full rounded-full" style="background-color: ${color};"></span>`
            )
            .join("")}
        </div>
      </div>

      <div class="mt-5 pt-4 border-t border-[#EDE7DA] space-y-2.5 text-xs">
        ${channelStats
          .map(
            (ch) => `<div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${ch.color};"></span>
            <span class="font-medium text-[#1C2833]">${escapeHtml(ch.label)}</span>
          </div>
          <div class="text-right tabular-nums">
            ${
              isFinance
                ? `<span class="font-bold text-[#14324A]">${escapeHtml(formatFcfa(ch.amount))}</span>`
                : `<span class="font-semibold text-[#56626E]">${ch.count} transac.</span>`
            }
            <span class="text-[#56626E] ml-1">(${ch.count})</span>
          </div>
        </div>`
          )
          .join("")}
      </div>
    </div>

    <!-- Clé 75 / 15 / 10 & Entreprises -->
    <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 flex flex-col justify-between space-y-4 shadow-xs">
      <div>
        <h2 class="text-base font-display font-bold text-[#14324A]">Répartition Billetterie (75/15/10)</h2>
        <p class="text-xs text-[#56626E]">Calcul automatique sur le net encaissé</p>

        <div class="mt-4 space-y-2.5 text-xs">
          <div class="p-3 rounded-xl bg-[#FBF4E4] border border-[#E3C58A] flex items-center justify-between gap-2">
            <span class="font-semibold text-[#14324A]">75 % · Caisse AJIR Cameroun</span>
            <span class="font-bold text-[#85601A] text-sm tabular-nums">
              ${isFinance ? escapeHtml(formatFcfa(alloc.caisse_xaf)) : "Réservé Pôle 2"}
            </span>
          </div>
          <div class="p-3 rounded-xl bg-[#F6F1E7] border border-[#E2DACB] flex items-center justify-between gap-2">
            <span class="font-semibold text-[#14324A]">15 % · Prime du Comité</span>
            <span class="font-bold text-[#14324A] text-sm tabular-nums">
              ${isFinance ? escapeHtml(formatFcfa(alloc.comite_xaf)) : "Réservé Pôle 2"}
            </span>
          </div>
          <div class="p-3 rounded-xl bg-[#EAF3EE] border border-[#BBD6C6] flex items-center justify-between gap-2">
            <span class="font-semibold text-[#14324A]">10 % · Dons à l'Orphelinat</span>
            <span class="font-bold text-[#2B6A4C] text-sm tabular-nums">
              ${isFinance ? escapeHtml(formatFcfa(alloc.orphelinat_xaf)) : "Réservé Pôle 2"}
            </span>
          </div>
        </div>
      </div>

      <div class="pt-3 border-t border-[#EDE7DA]">
        <div class="text-[11px] font-bold uppercase tracking-wider text-[#56626E] mb-2">
          Packages Entreprises (Cible 10 M)
        </div>
        <div class="grid grid-cols-3 gap-2 text-center text-xs">
          <div class="p-2 rounded-lg bg-[#F6F1E7] border border-[#E2DACB]">
            <div class="text-[10px] text-[#56626E]">Cadres</div>
            <div class="font-bold text-[#14324A] mt-0.5 tabular-nums">${entIssuedCount} / 26</div>
          </div>
          <div class="p-2 rounded-lg bg-[#FBF4E4] border border-[#E3C58A]">
            <div class="text-[10px] text-[#85601A]">En cours</div>
            <div class="font-bold text-[#85601A] mt-0.5 tabular-nums">
              ${isFinance ? escapeHtml(formatFcfa(kpis.enterprisePipelineXaf, false)) : "—"}
            </div>
          </div>
          <div class="p-2 rounded-lg bg-[#EAF3EE] border border-[#BBD6C6]">
            <div class="text-[10px] text-[#2B6A4C]">Encaissé</div>
            <div class="font-bold text-[#2B6A4C] mt-0.5 tabular-nums">
              ${isFinance ? escapeHtml(formatFcfa(kpis.enterpriseCollectedXaf, false)) : "—"}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Row 4: Recent Orders Table -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 shadow-xs">
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <div>
        <h2 class="text-base font-display font-bold text-[#14324A]">Dernières Commandes &amp; Transactions</h2>
        <p class="text-xs text-[#56626E]">
          ${kpis.paidOrdersCount} commande(s) confirmée(s) · Suivi temps réel D1
        </p>
      </div>
      <a href="/backoffice/participants/" class="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-[#E2DACB] text-xs font-semibold text-[#14324A] hover:bg-[#F6F1E7] transition">
        <span>Voir les 400 places</span>
        ${lucideIcon("arrow-right", 14, "w-3.5 h-3.5")}
      </a>
    </div>

    <div class="overflow-x-auto">
      <table class="table table-sm w-full">
        <thead>
          <tr class="text-[11px] uppercase tracking-wider text-[#56626E] border-b border-[#E2DACB] bg-[#FAF7F0]">
            <th>Participant</th>
            <th>Référence</th>
            <th>Catégorie</th>
            <th>Qté</th>
            <th>Montant</th>
            <th>Statut</th>
            <th>Date (Douala)</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-[#EDE7DA] text-sm">
          ${
            params.recentOrders.length > 0
              ? params.recentOrders
                  .map((o) => {
                    const initials = getInitials(o.buyer_name);
                    const statusBadge =
                      o.status === "PAID"
                        ? '<span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#EAF3EE] text-[#2B6A4C]">Confirmée</span>'
                        : o.status === "PENDING"
                          ? '<span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]">En attente</span>'
                          : `<span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#F6F1E7] text-[#56626E]">${escapeHtml(o.status)}</span>`;

                    return `<tr class="hover:bg-[#FAF7F0]">
              <td>
                <div class="flex items-center gap-3">
                  <span class="w-8 h-8 rounded-full bg-[#FBF4E4] border border-[#E3C58A] text-[#85601A] font-bold text-xs flex items-center justify-center shrink-0">${escapeHtml(initials)}</span>
                  <div class="font-semibold text-[#14324A]">${escapeHtml(o.buyer_name)}</div>
                </div>
              </td>
              <td class="text-xs font-semibold text-[#1C2833] tabular-nums">${escapeHtml(o.reference)}</td>
              <td class="text-xs text-[#56626E]">${escapeHtml(o.category_name)}</td>
              <td class="text-xs font-semibold tabular-nums text-[#14324A]">${o.quantity}</td>
              <td class="text-xs font-bold text-[#14324A] tabular-nums">
                ${isFinance ? escapeHtml(formatFcfa(o.total_amount_xaf)) : "Confidentiel"}
              </td>
              <td>${statusBadge}</td>
              <td class="text-xs text-[#56626E] tabular-nums">${escapeHtml(formatDoualaDateTime(o.created_at))}</td>
            </tr>`;
                  })
                  .join("")
              : `<tr>
              <td colspan="7" class="text-center py-8 text-sm text-[#56626E]">
                Aucune commande enregistrée pour l'instant. Les courbes et tableaux se mettront à jour automatiquement dès le premier achat.
              </td>
            </tr>`
          }
        </tbody>
      </table>
    </div>
  </div>

  <!-- Row 5: Recent Audit Logs -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 shadow-xs">
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <div>
        <h2 class="text-base font-display font-bold text-[#14324A]">Dernières Actions d'Audit</h2>
        <p class="text-xs text-[#56626E]">Journal immuable de traçabilité back-office</p>
      </div>
      <a href="/backoffice/config/" class="text-xs font-semibold text-[#85601A] hover:text-[#14324A] transition">
        Voir tout le journal &rarr;
      </a>
    </div>
    <div class="overflow-x-auto">
      <table class="table table-xs w-full">
        <thead>
          <tr class="text-[11px] uppercase tracking-wider text-[#56626E] border-b border-[#E2DACB] bg-[#FAF7F0]">
            <th>Date (Douala)</th>
            <th>Acteur</th>
            <th>Action</th>
            <th>Cible</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-[#EDE7DA] text-xs">
          ${
            params.recentAudits.length > 0
              ? params.recentAudits
                  .map(
                    (a) => `<tr class="hover:bg-[#FAF7F0]">
              <td class="text-[#56626E] tabular-nums">${escapeHtml(formatDoualaDateTime(a.created_at))}</td>
              <td class="font-semibold text-[#14324A]">${escapeHtml(a.actor_username || "Système")}</td>
              <td class="font-bold text-[#85601A] tabular-nums">${escapeHtml(a.action)}</td>
              <td class="text-[#56626E] tabular-nums">${escapeHtml(a.target_type)} ${escapeHtml(a.target_id)}</td>
            </tr>`
                  )
                  .join("")
              : `<tr><td colspan="4" class="text-center py-6 text-[#56626E]">Aucune entrée d'audit enregistrée.</td></tr>`
          }
        </tbody>
      </table>
    </div>
  </div>
</div>

<script src="/js/apexcharts.min.js"></script>
<script${params.cspNonce ? ` nonce="${escapeHtml(params.cspNonce)}"` : ""}>
  (function () {
    var CHART_DATA = ${safeJsonForScript(chartData)};
    function initAjirCharts() {
      if (typeof ApexCharts === "undefined") return;

      var areaEl = document.querySelector("#chart-revenue-area");
      if (areaEl) {
        new ApexCharts(areaEl, {
          chart: {
            type: "area",
            height: 280,
            toolbar: { show: false },
            fontFamily: "'Source Sans 3', system-ui, sans-serif"
          },
          series: [
            { name: "Billets émis (total)", data: CHART_DATA.tickets_day },
            { name: "Billetterie publique", data: CHART_DATA.paid_day }
          ],
          colors: ["#B8862B", "#14324A"],
          stroke: { curve: "smooth", width: 2.5 },
          fill: {
            type: "gradient",
            gradient: { shadeIntensity: 1, opacityFrom: 0.24, opacityTo: 0.02, stops: [0, 95, 100] }
          },
          dataLabels: { enabled: false },
          xaxis: {
            categories: CHART_DATA.days,
            axisBorder: { show: false },
            axisTicks: { show: false },
            labels: { style: { colors: "#56626E", fontSize: "11px" } }
          },
          yaxis: {
            labels: { style: { colors: "#56626E", fontSize: "11px" } }
          },
          grid: { borderColor: "#EDE7DA", strokeDashArray: 4 },
          legend: { position: "top", horizontalAlign: "left", fontSize: "12px" },
          tooltip: { theme: "light" }
        }).render();
      }

      var donutEl = document.querySelector("#chart-seats-donut");
      if (donutEl) {
        new ApexCharts(donutEl, {
          chart: {
            type: "donut",
            height: 230,
            fontFamily: "'Source Sans 3', system-ui, sans-serif"
          },
          series: CHART_DATA.donut_values,
          labels: CHART_DATA.donut_labels,
          colors: ["#14324A", "#B8862B", "#2B6A4C", "#85601A", "#E2DACB"],
          plotOptions: {
            pie: {
              donut: {
                size: "72%",
                labels: {
                  show: true,
                  total: {
                    show: true,
                    label: "Total Places",
                    fontSize: "11px",
                    color: "#56626E",
                    formatter: function () { return CHART_DATA.total_issued_label; }
                  }
                }
              }
            }
          },
          dataLabels: { enabled: false },
          legend: { show: false },
          stroke: { width: 2, colors: ["#ffffff"] }
        }).render();
      }

      var barEl = document.querySelector("#chart-compartments-bar");
      if (barEl) {
        new ApexCharts(barEl, {
          chart: {
            type: "bar",
            height: 235,
            stacked: true,
            toolbar: { show: false },
            fontFamily: "'Source Sans 3', system-ui, sans-serif"
          },
          series: [
            { name: "Émis", data: CHART_DATA.compartment_issued },
            { name: "Restants", data: CHART_DATA.compartment_remaining }
          ],
          colors: ["#14324A", "#E2DACB"],
          plotOptions: { bar: { borderRadius: 6, columnWidth: "46%" } },
          dataLabels: { enabled: false },
          xaxis: {
            categories: CHART_DATA.compartment_labels,
            axisBorder: { show: false },
            axisTicks: { show: false },
            labels: { style: { colors: "#56626E", fontSize: "11px" } }
          },
          yaxis: {
            labels: { style: { colors: "#56626E", fontSize: "11px" } }
          },
          grid: { borderColor: "#EDE7DA", strokeDashArray: 4 },
          legend: { position: "top", horizontalAlign: "left", fontSize: "11px" }
        }).render();
      }
    }

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initAjirCharts);
    } else {
      initAjirCharts();
    }
  })();
</script>`;
}

// ---------------------------------------------------------------------------
// 3. Participants View (1:1 port of participants.html + strict RBAC)
// ---------------------------------------------------------------------------
export function renderParticipantsView(params: {
  user: PublicUser;
  csrfToken: string;
  cspNonce?: string;
  siteConfig: SiteConfigRecord;
  tickets: TicketWithCategory[];
  totalCount: number;
  page: number;
  totalPages: number;
  filters: ParticipantFilters;
  categories: CategoryStats[];
}): string {
  const isFinance = canAccessFinance(params.user);
  const frozen = Boolean(params.siteConfig.lists_frozen);

  return `<div class="space-y-6">
  <!-- Header & Actions -->
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div>
      <h1 class="text-xl font-display font-bold text-[#14324A]">Base Maître des 400 Participants</h1>
      <p class="text-sm text-[#56626E]">
        <span class="tabular-nums font-semibold text-[#14324A]">${params.totalCount}</span> participant(s) trouvé(s) · Classification sans double comptage
      </p>
    </div>
    <div class="flex flex-wrap items-center gap-2.5">
      <button
        type="button"
        id="btn-toggle-manual-panel"
        data-toggle-target="manual-issue-panel"
        class="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold shadow-xs cursor-pointer transition"
      >
        ${lucideIcon("plus", 16, "w-4 h-4")}
        <span>Émettre une invitation / Cadre</span>
      </button>
      <a href="/backoffice/participants/export.csv" class="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] text-xs font-semibold text-[#14324A] transition">
        ${lucideIcon("download", 14, "w-3.5 h-3.5")}
        <span>CSV</span>
      </a>
      ${
        isFinance
          ? `<a href="/backoffice/participants/export.xlsx" class="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-[#E3C58A] bg-[#FBF4E4] hover:bg-[#E3C58A]/40 text-xs font-bold text-[#85601A] transition">
        ${lucideIcon("file-spreadsheet", 14, "w-3.5 h-3.5")}
        <span>Excel (.xlsx)</span>
      </a>`
          : ""
      }
      <a href="/backoffice/participants/liste-urgence.pdf" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] text-xs font-semibold text-[#14324A] transition">
        ${lucideIcon("printer", 14, "w-3.5 h-3.5")}
        <span>PDF Secours</span>
      </a>
    </div>
  </div>

  ${
    frozen
      ? `<div class="rounded-2xl bg-[#FBF4E4] border border-[#E3C58A] p-4 flex items-start gap-3 text-xs font-semibold text-[#85601A]" role="status">
    ${lucideIcon("alert-triangle", 18, "w-5 h-5 shrink-0")}
    <div>
      Les listes sont actuellement gelées (jalon du ${escapeHtml(EVENT_META.freezeDate)}). Aucune émission manuelle ni annulation n'est autorisée tant que le gel est actif.
    </div>
  </div>`
      : ""
  }

  <!-- Collapsible Manual Issuance Drawer -->
  <div id="manual-issue-panel" class="hidden bg-white rounded-2xl border border-[#E3C58A] p-6 shadow-xs">
    <div class="flex items-center justify-between mb-4">
      <div>
        <h2 class="text-base font-display font-bold text-[#14324A]">Nouvelle Accréditation (Entreprise / VIP / Média)</h2>
        <p class="text-xs text-[#56626E]">Décomptée automatiquement dans les quotas 26 Entreprises ou 74 Non Payants.</p>
      </div>
      <button
        type="button"
        id="btn-close-manual-panel"
        class="min-h-[36px] px-3 text-xs font-semibold text-[#56626E] hover:text-[#14324A] cursor-pointer"
      >
        Fermer &times;
      </button>
    </div>

    <form method="post" action="/backoffice/participants/" class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
      <input type="hidden" name="action" value="issue_manual">

      <div>
        <label for="manual-category" class="block text-xs font-semibold text-[#14324A] mb-1">Compartiment</label>
        <select id="manual-category" name="category_code" required class="select select-bordered border-[#E2DACB] bg-white select-sm w-full min-h-[44px]">
          <option value="NON_PAYANT">Non Payant (VIP / Médias / Intervenants · 74 max)</option>
          <option value="ENTREPRISE_CADRE">Package Entreprise (Cadre invité · 26 max)</option>
          <option value="UNIVERSITE">Pass Université (5 000 FCFA · 127 max)</option>
          <option value="GRAND_PUBLIC">Pass Grand Public (10 000 FCFA · 173 max)</option>
        </select>
      </div>

      <div>
        <label for="manual-subtype" class="block text-xs font-semibold text-[#14324A] mb-1">Sous-type d'accès</label>
        <select id="manual-subtype" name="sub_type" required class="select select-bordered border-[#E2DACB] bg-white select-sm w-full min-h-[44px]">
          <option value="VIP">Invité VIP (Non payant)</option>
          <option value="MEDIA">Invité Média (Non payant · 6 max)</option>
          <option value="INFLUENCEUR">Ambassadeur / Influenceur (Non payant)</option>
          <option value="INTERVENANT">Intervenant / Panéliste (Non payant)</option>
          <option value="PARTENAIRE">Partenaire / Comité (Non payant)</option>
          <option value="ENTREPRISE_200K">Package Entreprise 200 000 FCFA (12 max)</option>
          <option value="ENTREPRISE_400K">Package Entreprise 400 000 FCFA (9 max)</option>
          <option value="ENTREPRISE_800K">Package Entreprise 800 000 FCFA (5 max)</option>
          <option value="STANDARD">Participant individuel (Standard)</option>
        </select>
      </div>

      <div>
        <label for="manual-stage" class="block text-xs font-semibold text-[#14324A] mb-1">Stade comptable (Entreprises)</label>
        <select id="manual-stage" name="accounting_stage" class="select select-bordered border-[#E2DACB] bg-white select-sm w-full min-h-[44px]">
          <option value="N_A">Billetterie publique / Gratuit</option>
          <option value="SIGNED">Signé / Promis</option>
          <option value="INVOICED">Facturé</option>
          <option value="COLLECTED">Encaissé</option>
        </select>
      </div>

      <div>
        <label for="manual-first-name" class="block text-xs font-semibold text-[#14324A] mb-1">Prénom *</label>
        <input id="manual-first-name" type="text" name="holder_first_name" required class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px]">
      </div>

      <div>
        <label for="manual-last-name" class="block text-xs font-semibold text-[#14324A] mb-1">Nom *</label>
        <input id="manual-last-name" type="text" name="holder_last_name" required class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px]">
      </div>

      <div>
        <label for="manual-org" class="block text-xs font-semibold text-[#14324A] mb-1">Entreprise / Média / Institution</label>
        <input id="manual-org" type="text" name="holder_organization" placeholder="Ex. Canal 2, Université de Douala..." class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px]">
      </div>

      <div>
        <label for="manual-email" class="block text-xs font-semibold text-[#14324A] mb-1">E-mail (envoi PDF)</label>
        <input id="manual-email" type="email" name="holder_email" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px]">
      </div>

      <div>
        <label for="manual-phone" class="block text-xs font-semibold text-[#14324A] mb-1">Téléphone</label>
        <input id="manual-phone" type="text" name="holder_phone" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px]">
      </div>

      <div>
        <label for="manual-pkg-amount" class="block text-xs font-semibold text-[#14324A] mb-1">Montant package (FCFA, optionnel)</label>
        <input id="manual-pkg-amount" type="number" name="package_amount_xaf" min="0" step="1000" placeholder="Auto pour 200k/400k/800k" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px] tabular-nums">
      </div>

      <div class="md:col-span-2">
        <label for="manual-special-needs" class="block text-xs font-semibold text-[#14324A] mb-1">Besoins particuliers / Protocole / Accessibilité</label>
        <input id="manual-special-needs" type="text" name="special_needs" maxlength="300" placeholder="Ex. Accès PMR, placement rang 1, accueil VIP..." class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px]">
      </div>

      <div class="flex items-end justify-between gap-2">
        <label class="flex items-center gap-2 text-xs cursor-pointer text-[#1C2833] min-h-[44px]">
          <input type="checkbox" name="send_email" value="1" checked class="checkbox checkbox-xs border-[#E2DACB] checked:bg-[#14324A] checked:border-[#14324A]">
          <span>Envoyer PDF</span>
        </label>
        <button type="submit" ${frozen ? "disabled" : ""} class="min-h-[44px] px-5 py-2 rounded-full bg-[#B8862B] hover:bg-[#9E7121] disabled:opacity-50 text-[#0E2436] text-xs font-bold cursor-pointer transition">
          Valider l'émission
        </button>
      </div>
    </form>
  </div>

  <!-- DataTable Card -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] overflow-hidden shadow-xs">
    <!-- Top Filter Bar -->
    <form method="get" action="/backoffice/participants/" class="p-4 sm:px-6 border-b border-[#EDE7DA] flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2.5 text-sm text-[#56626E]">
        <select name="category" data-auto-submit="1" aria-label="Filtrer par catégorie" class="h-10 px-3 rounded-lg border border-[#E2DACB] bg-white text-[#14324A] text-xs font-medium">
          <option value="ALL"${params.filters.category === "ALL" ? " selected" : ""}>Toutes catégories</option>
          ${params.categories
            .map(
              (c) =>
                `<option value="${escapeHtml(c.category.code)}"${
                  params.filters.category === c.category.code ? " selected" : ""
                }>${escapeHtml(c.category.name)}</option>`
            )
            .join("")}
        </select>

        <select name="status" data-auto-submit="1" aria-label="Filtrer par statut" class="h-10 px-3 rounded-lg border border-[#E2DACB] bg-white text-[#14324A] text-xs font-medium">
          <option value="ALL"${params.filters.status === "ALL" ? " selected" : ""}>Tous statuts</option>
          <option value="VALID"${params.filters.status === "VALID" ? " selected" : ""}>Valide</option>
          <option value="USED"${params.filters.status === "USED" ? " selected" : ""}>Présent (scanné)</option>
          <option value="CANCELLED"${params.filters.status === "CANCELLED" ? " selected" : ""}>Annulé</option>
        </select>

        <select name="accounting_stage" data-auto-submit="1" aria-label="Filtrer par stade comptable" class="h-10 px-3 rounded-lg border border-[#E2DACB] bg-white text-[#14324A] text-xs font-medium">
          <option value="ALL"${params.filters.accounting_stage === "ALL" ? " selected" : ""}>Tous stades comptables</option>
          <option value="N_A"${params.filters.accounting_stage === "N_A" ? " selected" : ""}>Billetterie publique / Gratuit</option>
          <option value="SIGNED"${params.filters.accounting_stage === "SIGNED" ? " selected" : ""}>Signé / Promis</option>
          <option value="INVOICED"${params.filters.accounting_stage === "INVOICED" ? " selected" : ""}>Facturé</option>
          <option value="COLLECTED"${params.filters.accounting_stage === "COLLECTED" ? " selected" : ""}>Encaissé</option>
        </select>
      </div>

      <div class="flex flex-wrap items-center gap-2.5">
        <div class="relative flex items-center">
          <span class="absolute left-3 text-[#56626E] pointer-events-none">
            ${lucideIcon("search", 15, "w-4 h-4")}
          </span>
          <input
            type="search"
            name="q"
            value="${escapeHtml(params.filters.q)}"
            placeholder="Rechercher..."
            class="h-10 pl-9 pr-3 w-56 rounded-xl border border-[#E2DACB] bg-[#FAF7F0] focus:bg-white text-xs text-[#14324A] placeholder-[#56626E] focus:outline-none focus:border-[#B8862B]"
          >
        </div>
        <button type="submit" class="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-semibold cursor-pointer transition">
          Filtrer
        </button>
        <a href="/backoffice/participants/" class="inline-flex items-center h-10 px-3 rounded-xl border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] text-xs font-semibold text-[#56626E] transition">
          Réinitialiser
        </a>
        ${
          isFinance
            ? `<a href="/backoffice/participants/export.xlsx" class="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] text-xs font-semibold text-[#14324A] transition">
          <span>Télécharger</span>
          ${lucideIcon("download", 14, "w-3.5 h-3.5 text-[#85601A]")}
        </a>`
            : `<a href="/backoffice/participants/export.csv" class="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] text-xs font-semibold text-[#14324A] transition">
          <span>Export CSV</span>
          ${lucideIcon("download", 14, "w-3.5 h-3.5 text-[#85601A]")}
        </a>`
        }
      </div>
    </form>

    <!-- Participants Table -->
    <div class="overflow-x-auto">
      <table class="w-full text-left border-collapse">
        <thead>
          <tr class="border-b border-[#E2DACB] bg-[#F6F1E7] text-[12px] font-semibold text-[#56626E]">
            <th class="py-3.5 pl-6 pr-3">Participant</th>
            <th class="py-3.5 px-3">Catégorie &amp; Accès</th>
            <th class="py-3.5 px-3">Montant / Package</th>
            <th class="py-3.5 px-3">Organisation / École</th>
            <th class="py-3.5 px-3">Statut</th>
            <th class="py-3.5 pl-3 pr-6 text-right">Action</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-[#EDE7DA] text-sm">
          ${
            params.tickets.length > 0
              ? params.tickets
                  .map((t) => {
                    const holderName = `${t.holder_first_name} ${t.holder_last_name}`.trim();
                    const initials = getInitials(holderName);
                    const subLabel = SUBTYPE_LABELS[t.sub_type] ?? t.sub_type;
                    const needsBadge = t.special_needs
                      ? `<div class="mt-1"><span class="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FBF4E4] border border-[#E3C58A] text-[#85601A]">Besoin : ${escapeHtml(t.special_needs)}</span></div>`
                      : "";

                    let amountCell = `<span class="text-[#56626E] font-normal">Gratuit</span>`;
                    if (!isFinance) {
                      amountCell = `<div class="space-y-1">
                        <div class="text-xs text-[#56626E]">${t.package_amount_xaf > 0 || t.order_total_amount_xaf ? "Réservé Pôle 2" : "Gratuit"}</div>
                        ${accountingBadgeHtml(t.accounting_stage)}
                      </div>`;
                    } else if (t.order_total_amount_xaf && t.order_total_amount_xaf > 0) {
                      amountCell = `<div class="tabular-nums text-[#14324A] font-semibold">${escapeHtml(formatFcfa(t.order_total_amount_xaf))}</div>
                        ${t.order_reference ? `<div class="text-[11px] text-[#56626E] tabular-nums">${escapeHtml(t.order_reference)}</div>` : ""}`;
                    } else if (t.package_amount_xaf > 0) {
                      amountCell = `<div class="space-y-1.5">
                        <div class="tabular-nums text-[#14324A] font-bold">${escapeHtml(formatFcfa(t.package_amount_xaf))}</div>
                        <form method="post" action="/backoffice/participants/" class="flex items-center gap-1.5 m-0">
                          <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
                          <input type="hidden" name="action" value="update_stage">
                          <input type="hidden" name="ticket_id" value="${t.id}">
                          <select name="accounting_stage" data-auto-submit="1" class="h-8 px-2 rounded border border-[#E2DACB] text-[11px] bg-white text-[#14324A]">
                            <option value="N_A"${t.accounting_stage === "N_A" ? " selected" : ""}>Standard / Gratuit</option>
                            <option value="SIGNED"${t.accounting_stage === "SIGNED" ? " selected" : ""}>Signé</option>
                            <option value="INVOICED"${t.accounting_stage === "INVOICED" ? " selected" : ""}>Facturé</option>
                            <option value="COLLECTED"${t.accounting_stage === "COLLECTED" ? " selected" : ""}>Encaissé</option>
                          </select>
                        </form>
                      </div>`;
                    } else {
                      amountCell = `<div class="space-y-1">
                        <span class="text-[#56626E] font-normal">Gratuit</span>
                        <div>${accountingBadgeHtml(t.accounting_stage)}</div>
                      </div>`;
                    }

                    return `<tr class="hover:bg-[#FAF7F0] transition">
              <td class="py-4 pl-6 pr-3">
                <div class="flex items-center gap-3">
                  <span class="w-9 h-9 rounded-full bg-[#FBF4E4] border border-[#E3C58A] text-[#85601A] font-bold text-xs flex items-center justify-center shrink-0">${escapeHtml(initials)}</span>
                  <div>
                    <div class="font-semibold text-[#14324A] leading-tight">${escapeHtml(holderName)}</div>
                    <div class="text-xs text-[#56626E] mt-0.5">${escapeHtml(t.holder_email || t.ticket_code)}</div>
                    ${needsBadge}
                  </div>
                </div>
              </td>
              <td class="py-4 px-3">
                <div class="text-xs font-semibold text-[#1C2833]">${escapeHtml(t.category_name)}</div>
                <div class="text-[11px] text-[#56626E] tabular-nums mt-0.5">
                  ${escapeHtml(t.ticket_code)}${t.sub_type !== "STANDARD" ? ` · ${escapeHtml(subLabel)}` : ""}
                </div>
              </td>
              <td class="py-4 px-3 text-xs font-semibold text-[#14324A]">
                ${amountCell}
              </td>
              <td class="py-4 px-3 text-xs text-[#56626E]">${escapeHtml(t.holder_organization || "-")}</td>
              <td class="py-4 px-3">
                ${statusBadgeHtml(t.status)}
                ${t.scanned_at ? `<div class="text-[11px] text-[#56626E] tabular-nums mt-1">${escapeHtml(formatDoualaDateTime(t.scanned_at))}</div>` : ""}
              </td>
              <td class="py-4 pl-3 pr-6 text-right">
                <div class="inline-flex items-center justify-end gap-2">
                  <a
                    href="/backoffice/participants/${encodeURIComponent(t.ticket_code)}/badge.pdf"
                    target="_blank"
                    rel="noopener"
                    title="Télécharger le badge PDF"
                    class="inline-flex items-center justify-center min-w-[38px] min-h-[38px] p-2 rounded-lg text-[#56626E] hover:text-[#14324A] hover:bg-[#F6F1E7] border border-transparent hover:border-[#E2DACB] transition"
                  >
                    ${lucideIcon("download", 16, "w-4 h-4")}
                  </a>
                  ${
                    t.status !== "CANCELLED" && isFinance && !frozen
                      ? `<form method="post" action="/backoffice/participants/" data-confirm="Annuler définitivement ce billet ?" class="inline m-0">
                    <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
                    <input type="hidden" name="action" value="cancel_ticket">
                    <input type="hidden" name="ticket_id" value="${t.id}">
                    <button
                      type="submit"
                      title="Annuler le billet"
                      class="inline-flex items-center justify-center min-w-[38px] min-h-[38px] p-2 rounded-lg text-[#56626E] hover:text-[#B3261E] hover:bg-[#FDECEC] transition cursor-pointer"
                    >
                      ${lucideIcon("trash-2", 16, "w-4 h-4")}
                    </button>
                  </form>`
                      : ""
                  }
                </div>
              </td>
            </tr>`;
                  })
                  .join("")
              : `<tr>
              <td colspan="6" class="py-12 text-center text-sm text-[#56626E]">
                Aucun participant ne correspond à vos critères.
              </td>
            </tr>`
          }
        </tbody>
      </table>
    </div>

    ${renderPaginationHtml(params.page, params.totalPages, params.totalCount, params.filters)}
  </div>
</div>

<script${params.cspNonce ? ` nonce="${escapeHtml(params.cspNonce)}"` : ""}>
  (function () {
    var panel = document.getElementById("manual-issue-panel");
    if (panel && typeof window !== "undefined" && window.location.search.indexOf("new=1") !== -1) {
      panel.classList.remove("hidden");
    }

    var closeManualBtn = document.getElementById("btn-close-manual-panel");
    if (closeManualBtn && panel) {
      closeManualBtn.addEventListener("click", function () {
        panel.classList.add("hidden");
      });
    }

    document.querySelectorAll('select[data-auto-submit="1"]').forEach(function (sel) {
      sel.addEventListener("change", function () {
        if (sel.form) sel.form.submit();
      });
    });

    document.querySelectorAll("form[data-confirm]").forEach(function (formEl) {
      formEl.addEventListener("submit", function (e) {
        var msg = formEl.getAttribute("data-confirm") || "Confirmer cette action ?";
        if (!window.confirm(msg)) {
          e.preventDefault();
        }
      });
    });

    var catSelect = document.getElementById("manual-category");
    var subSelect = document.getElementById("manual-subtype");
    var stageSelect = document.getElementById("manual-stage");
    if (!catSelect || !subSelect || !stageSelect) return;

    var defaults = {
      NON_PAYANT: "VIP",
      ENTREPRISE_CADRE: "ENTREPRISE_200K",
      UNIVERSITE: "STANDARD",
      GRAND_PUBLIC: "STANDARD"
    };

    var allowed = {
      NON_PAYANT: ["VIP", "MEDIA", "INFLUENCEUR", "INTERVENANT", "PARTENAIRE", "STANDARD"],
      ENTREPRISE_CADRE: ["ENTREPRISE_200K", "ENTREPRISE_400K", "ENTREPRISE_800K"],
      UNIVERSITE: ["STANDARD"],
      GRAND_PUBLIC: ["STANDARD"]
    };

    function syncManualOptions() {
      var cat = catSelect.value;
      var okList = allowed[cat] || ["STANDARD"];
      for (var i = 0; i < subSelect.options.length; i++) {
        var opt = subSelect.options[i];
        opt.hidden = okList.indexOf(opt.value) === -1;
      }
      if (okList.indexOf(subSelect.value) === -1) {
        subSelect.value = defaults[cat] || okList[0];
      }
      if (cat === "ENTREPRISE_CADRE" && stageSelect.value === "N_A") {
        stageSelect.value = "SIGNED";
      } else if (cat === "NON_PAYANT") {
        stageSelect.value = "N_A";
      }
    }

    catSelect.addEventListener("change", syncManualOptions);
    syncManualOptions();
  })();
</script>`;
}

// ---------------------------------------------------------------------------
// 4. Offers View (1:1 port of offers.html + Promos & Non-Payant breakdown)
// ---------------------------------------------------------------------------
export function renderOffersView(params: {
  categories: CategoryStats[];
  subTypeCounts: Record<string, number>;
  promos: Array<PromoCodeRecord & { scope_labels: string[] }>;
}): string {
  const totalQuota = params.categories.reduce((acc, s) => acc + s.category.quota, 0);
  const totalIssued = params.categories.reduce((acc, s) => acc + s.issued, 0);

  const nonPayantRows: Array<{ key: string; label: string; capLabel: string }> = [
    { key: "MEDIA", label: "Invités Médias (Presse, TV, Radio)", capLabel: "Plafond strict : 6 places" },
    { key: "VIP", label: "Invités officiels & VIP", capLabel: "Inclus dans les 74 places" },
    { key: "INFLUENCEUR", label: "Ambassadeurs & Influenceurs", capLabel: "Inclus dans les 74 places" },
    { key: "INTERVENANT", label: "Intervenants & Panélistes", capLabel: "Inclus dans les 74 places" },
    { key: "PARTENAIRE", label: "Partenaires & Comité", capLabel: "Inclus dans les 74 places" },
    { key: "STANDARD", label: "Autres invitations protocolaires", capLabel: "Inclus dans les 74 places" },
  ];

  return `<div class="space-y-8">
  <!-- Block 1: 4 Compartments (400 places) -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 sm:p-8 space-y-6 shadow-xs">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-xl font-display font-bold text-[#14324A]">Grille des 4 Compartiments (${totalQuota} Places)</h1>
        <p class="text-sm text-[#56626E]">
          Répartition officielle verrouillée pour la conférence du ${escapeHtml(EVENT_META.date)} ·
          <strong class="text-[#14324A] tabular-nums">${totalIssued} / ${totalQuota} émises</strong>
        </p>
      </div>
      <a href="/backoffice/config/" class="inline-flex items-center min-h-[40px] px-4 py-2 rounded-xl border border-[#E2DACB] text-xs font-semibold text-[#14324A] hover:bg-[#F6F1E7] transition">
        Modifier les tarifs
      </a>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 items-stretch">
      ${params.categories
        .map((st) => {
          const cat = st.category;
          if (cat.code === "GRAND_PUBLIC") {
            return `<div class="rounded-2xl bg-[#0E2436] text-white p-6 flex flex-col justify-between shadow-lg border-t-4 border-[#B8862B]">
              <div class="space-y-4">
                <div class="min-h-[92px]">
                  <div class="flex items-start justify-between gap-2">
                    <h2 class="text-lg font-display font-bold leading-snug text-white">${escapeHtml(cat.name)}</h2>
                    <span class="shrink-0 px-2.5 py-1 rounded-full bg-[#B8862B] text-[#0E2436] text-[11px] font-bold">Recommandé</span>
                  </div>
                  <p class="text-xs text-[#CBD5E1] mt-1.5">Compartiment principal grand public</p>
                </div>
                <div class="min-h-[58px]">
                  <div class="text-3xl font-display font-bold leading-tight text-white tabular-nums">${escapeHtml(formatFcfa(cat.price_xaf))}</div>
                  <div class="text-xs text-[#E3C58A] mt-1 tabular-nums">Quota : ${st.issued} / ${cat.quota} émis</div>
                </div>
                <a href="/backoffice/config/" class="block w-full min-h-[44px] py-2.5 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-bold text-xs text-center transition shadow-xs leading-6">
                  Ajuster ce tarif
                </a>
                <ul class="space-y-2.5 text-xs pt-2 text-[#E7ECF2]">
                  <li class="flex items-center gap-2"><span class="text-[#E3C58A] font-bold">&#10003;</span> ${cat.quota} places dédiées</li>
                  <li class="flex items-center gap-2"><span class="text-[#E3C58A] font-bold">&#10003;</span> Paiement CinetPay (MoMo/OM/Visa)</li>
                  <li class="flex items-center gap-2"><span class="text-[#E3C58A] font-bold">&#10003;</span> E-billet PDF + QR signé</li>
                  <li class="flex items-center gap-2"><span class="text-[#E3C58A] font-bold">&#10003;</span> Répartition 75 % / 15 % / 10 %</li>
                  <li class="flex items-center gap-2"><span class="text-[#E3C58A] font-bold">&#10003;</span> ${st.remaining} places encore libres</li>
                </ul>
              </div>
            </div>`;
          }

          const subtitle =
            cat.code === "UNIVERSITE"
              ? "Tarif préférentiel étudiants"
              : cat.code === "ENTREPRISE_CADRE"
                ? "1 cadre par entreprise partenaire"
                : "VIP, 6 médias, intervenants";
          const priceLabel = cat.is_paid
            ? escapeHtml(formatFcfa(cat.price_xaf))
            : cat.code === "ENTREPRISE_CADRE"
              ? "Packages B2B"
              : "Gratuit";

          return `<div class="rounded-2xl bg-white border border-[#E2DACB] p-6 flex flex-col justify-between">
            <div class="space-y-4">
              <div class="min-h-[92px]">
                <h2 class="text-lg font-display font-bold text-[#14324A] leading-snug">${escapeHtml(cat.name)}</h2>
                <p class="text-xs text-[#56626E] mt-1.5">${subtitle}</p>
              </div>
              <div class="min-h-[58px]">
                <div class="${cat.is_paid ? "text-3xl" : "text-2xl"} font-display font-bold text-[#14324A] leading-tight tabular-nums">${priceLabel}</div>
                <div class="text-xs text-[#56626E] mt-1 tabular-nums">Quota : ${st.issued} / ${cat.quota} émis</div>
              </div>
              ${
                cat.is_paid
                  ? `<a href="/backoffice/config/" class="block w-full min-h-[44px] py-2.5 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white font-semibold text-xs text-center transition leading-6">
                Configurer le tarif
              </a>`
                  : `<a href="/backoffice/participants/?new=1" class="block w-full min-h-[44px] py-2.5 rounded-full border border-[#E2DACB] bg-[#F6F1E7] hover:bg-[#FBF4E4] hover:text-[#85601A] hover:border-[#E3C58A] text-[#14324A] font-semibold text-xs text-center transition leading-6">
                Émettre une accréditation
              </a>`
              }
              <ul class="space-y-2.5 text-xs text-[#56626E] pt-2">
                <li class="flex items-center gap-2"><span class="text-[#85601A] font-bold">&#10003;</span> Plafond fixe : ${cat.quota} places</li>
                <li class="flex items-center gap-2"><span class="text-[#85601A] font-bold">&#10003;</span> E-billet nominatif QR unique</li>
                <li class="flex items-center gap-2"><span class="text-[#85601A] font-bold">&#10003;</span> ${st.remaining} places disponibles</li>
              </ul>
            </div>
          </div>`;
        })
        .join("")}
    </div>
  </div>

  <!-- Block 2: 3 Enterprise Tiers -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 sm:p-8 space-y-6 shadow-xs">
    <div>
      <h2 class="text-xl font-display font-bold text-[#14324A]">
        Packages Entreprises (26 Entreprises · Cible 10 000 000 FCFA)
      </h2>
      <p class="text-sm text-[#56626E]">
        Encaissement direct recommandé par virement bancaire ou chèque (hors commissions CinetPay)
      </p>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
      ${ENTERPRISE_TIERS.map((tier) => {
        const count = params.subTypeCounts[tier.sub_type] ?? 0;
        return `<div class="rounded-2xl p-6 bg-white flex flex-col justify-between ${
          tier.highlight ? "border-2 border-[#B8862B] shadow-md" : "border border-[#E2DACB]"
        }">
          <div class="space-y-5">
            <div class="flex items-start justify-between gap-3">
              <div>
                <h3 class="text-lg font-display font-bold text-[#14324A]">${escapeHtml(tier.name)}</h3>
                <div class="mt-2 flex items-baseline gap-1">
                  <span class="text-3xl font-display font-bold text-[#14324A] tabular-nums">${escapeHtml(formatFcfa(tier.price_xaf, false))}</span>
                  <span class="text-xs font-medium text-[#56626E]">FCFA / pack</span>
                </div>
                <p class="text-xs text-[#56626E] mt-1.5">${escapeHtml(tier.subtitle)}</p>
              </div>
              <span class="w-11 h-11 rounded-xl ${
                tier.highlight
                  ? "bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]"
                  : "bg-[#F6F1E7] text-[#14324A] border border-[#E2DACB]"
              } flex items-center justify-center shrink-0 font-bold text-xs tabular-nums">
                ${count}/${tier.quota}
              </span>
            </div>

            <div class="border-t border-[#EDE7DA] pt-4 space-y-2.5 text-xs">
              ${tier.features
                .map((feat) => {
                  return `<div class="flex items-center gap-2.5 ${feat.included ? "text-[#1C2833]" : "text-[#56626E]/60"}">
                    ${
                      feat.included
                        ? '<span class="text-[#2B6A4C] font-bold">&#10003;</span>'
                        : '<span class="text-[#56626E]/60">&times;</span>'
                    }
                    <span>${escapeHtml(feat.label)}</span>
                  </div>`;
                })
                .join("")}
            </div>
          </div>

          <div class="pt-6">
            <a href="/backoffice/participants/?new=1" class="block w-full min-h-[44px] py-3 rounded-full text-xs text-center transition leading-5 ${
              tier.highlight
                ? "bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-bold shadow-xs"
                : "bg-[#14324A] hover:bg-[#1D4463] text-white font-semibold"
            }">
              Accréditer un cadre (${tier.quota} max)
            </a>
          </div>
        </div>`;
      }).join("")}
    </div>
  </div>

  <!-- Block 3: Non-Payant Breakdown + Promo Codes -->
  <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
    <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 space-y-4 shadow-xs">
      <div>
        <div class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Compartiment NON_PAYANT (74 places)</div>
        <h3 class="text-base font-display font-bold text-[#14324A] mt-0.5">Ventilation protocolaire &amp; quota Médias</h3>
      </div>
      <div class="overflow-x-auto">
        <table class="table table-sm w-full">
          <thead>
            <tr class="text-[11px] uppercase tracking-wider text-[#56626E] border-b border-[#E2DACB] bg-[#FAF7F0]">
              <th>Sous-type</th>
              <th>Règle</th>
              <th>Émis</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#EDE7DA] text-xs">
            ${nonPayantRows
              .map((r) => {
                const cnt = params.subTypeCounts[r.key] ?? 0;
                return `<tr>
                <td class="font-semibold text-[#14324A]">${escapeHtml(r.label)}</td>
                <td class="text-[#56626E]">${escapeHtml(r.capLabel)}</td>
                <td class="font-bold text-[#14324A] tabular-nums">${r.key === "MEDIA" ? `${cnt} / 6` : String(cnt)}</td>
              </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    </div>

    <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 space-y-4 shadow-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Mobilisation &amp; Partenaires</div>
          <h3 class="text-base font-display font-bold text-[#14324A] mt-0.5">Codes Promotionnels (ETOO, MISS, CUD)</h3>
        </div>
        <a href="/backoffice/config/" class="inline-flex items-center min-h-[38px] px-3.5 py-1.5 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold transition">
          Gérer / Activer
        </a>
      </div>
      <div class="overflow-x-auto">
        <table class="table table-sm w-full">
          <thead>
            <tr class="text-[11px] uppercase tracking-wider text-[#56626E] border-b border-[#E2DACB] bg-[#FAF7F0]">
              <th>Code</th>
              <th>Remise</th>
              <th>Usages</th>
              <th>Statut</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#EDE7DA] text-xs">
            ${params.promos
              .map(
                (p) => `<tr>
              <td>
                <strong class="text-[#85601A] tabular-nums">${escapeHtml(p.code)}</strong>
                <div class="text-[11px] text-[#56626E]">${escapeHtml(p.scope_labels.join(", ") || "Toutes payantes")}</div>
              </td>
              <td class="font-semibold text-[#14324A] tabular-nums">${
                p.discount_type === "PERCENT"
                  ? `${p.discount_value} %`
                  : escapeHtml(formatFcfa(p.discount_value))
              }</td>
              <td class="tabular-nums text-[#56626E]">${p.used_count} / ${p.max_uses > 0 ? p.max_uses : "Illimité"}</td>
              <td>
                <span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                  p.is_active
                    ? "bg-[#EAF3EE] text-[#2B6A4C]"
                    : "bg-[#F6F1E7] text-[#56626E] border border-[#E2DACB]"
                }">${p.is_active ? "Actif" : "Inactif"}</span>
              </td>
            </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </div>
  </div>
</div>`;
}

// ---------------------------------------------------------------------------
// 5. Config View (1:1 port of config.html + strict Finance RBAC + exact fields)
// ---------------------------------------------------------------------------
export function renderConfigView(params: {
  user: PublicUser;
  csrfToken: string;
  siteConfig: SiteConfigRecord;
  categories: TicketCategoryRecord[];
  promos: Array<PromoCodeRecord & { scope_labels: string[] }>;
  audits: AuditLogRecord[];
}): string {
  const isFinance = canAccessFinance(params.user);
  const cfg = params.siteConfig;
  const disAttr = isFinance ? "" : " disabled";

  return `<div class="space-y-6">
  <div>
    <h1 class="text-xl font-display font-bold text-[#14324A]">Configuration Tarifs, Codes Promo &amp; Journal d'Audit</h1>
    <p class="text-sm text-[#56626E]">Paramétrage opérationnel et traçabilité complète des actions</p>
  </div>

  ${
    !isFinance
      ? `<div class="rounded-2xl bg-[#F6F1E7] border border-[#E2DACB] p-4 flex items-start gap-3 text-xs text-[#14324A]" role="status">
    ${lucideIcon("info", 18, "w-5 h-5 shrink-0 text-[#85601A]")}
    <div>
      <strong>Lecture seule (Pôle Technique) :</strong> la modification des paramètres de facturation, des tarifs, du gel des listes et des codes promotionnels est strictement réservée au Pôle Finance.
    </div>
  </div>`
      : ""
  }

  <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
    <!-- Paramètres généraux -->
    <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 space-y-4 shadow-xs">
      <h2 class="text-base font-display font-bold text-[#14324A]">Paramètres généraux</h2>
      <form method="post" action="/backoffice/config/" class="space-y-3.5">
        <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
        <input type="hidden" name="action" value="update_site_config">

        <label class="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F6F1E7] border border-[#E2DACB] cursor-pointer min-h-[44px]">
          <span class="text-sm font-semibold text-[#14324A]">Ventes publiques ouvertes</span>
          <input type="checkbox" name="sales_open" value="1" class="toggle toggle-sm checked:bg-[#B8862B] checked:border-[#B8862B]"${cfg.sales_open ? " checked" : ""}${disAttr}>
        </label>

        <label class="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F6F1E7] border border-[#E2DACB] cursor-pointer min-h-[44px]">
          <span class="text-sm font-semibold text-[#14324A]">Geler les listes (Jalon 20 février)</span>
          <input type="checkbox" name="lists_frozen" value="1" class="toggle toggle-sm checked:bg-[#85601A] checked:border-[#85601A]"${cfg.lists_frozen ? " checked" : ""}${disAttr}>
        </label>

        <label class="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F6F1E7] border border-[#E2DACB] cursor-pointer min-h-[44px]">
          <span class="text-sm font-semibold text-[#14324A]">Frais CinetPay absorbés par AJIR (prix ronds)</span>
          <input type="checkbox" name="absorb_cinetpay_fees" value="1" class="toggle toggle-sm checked:bg-[#2B6A4C] checked:border-[#2B6A4C]"${cfg.absorb_cinetpay_fees ? " checked" : ""}${disAttr}>
        </label>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <label for="cfg-momo-rate" class="block text-xs font-semibold text-[#14324A] mb-1">Taux frais MoMo / OM</label>
            <input id="cfg-momo-rate" type="number" step="0.001" min="0" max="0.25" name="cinetpay_momo_fee_rate" value="${cfg.cinetpay_momo_fee_rate}"${disAttr} class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px] tabular-nums">
          </div>
          <div>
            <label for="cfg-card-rate" class="block text-xs font-semibold text-[#14324A] mb-1">Taux frais Carte</label>
            <input id="cfg-card-rate" type="number" step="0.001" min="0" max="0.25" name="cinetpay_card_fee_rate" value="${cfg.cinetpay_card_fee_rate}"${disAttr} class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px] tabular-nums">
          </div>
          <div>
            <label for="cfg-email" class="block text-xs font-semibold text-[#14324A] mb-1">E-mail support</label>
            <input id="cfg-email" type="email" name="support_email" value="${escapeHtml(cfg.support_email)}"${disAttr} class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px]">
          </div>
          <div>
            <label for="cfg-phone" class="block text-xs font-semibold text-[#14324A] mb-1">Téléphone support</label>
            <input id="cfg-phone" type="text" name="support_phone" value="${escapeHtml(cfg.support_phone)}"${disAttr} class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[44px]">
          </div>
        </div>

        ${
          isFinance
            ? `<button type="submit" class="min-h-[44px] px-5 py-2 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold cursor-pointer transition">
          Enregistrer
        </button>`
            : ""
        }
      </form>
    </div>

    <!-- Tarifs & Quotas -->
    <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 space-y-4 shadow-xs">
      <h2 class="text-base font-display font-bold text-[#14324A]">Tarifs &amp; Quotas (Total verrouillé à 400)</h2>
      <div class="space-y-3">
        ${params.categories
          .map(
            (cat) => `<form method="post" action="/backoffice/config/" class="p-3.5 rounded-xl bg-[#F6F1E7] border border-[#E2DACB] flex flex-wrap items-center justify-between gap-2">
          <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
          <input type="hidden" name="action" value="update_category">
          <input type="hidden" name="category_id" value="${cat.id}">
          <div>
            <div class="font-semibold text-sm text-[#14324A]">${escapeHtml(cat.name)}</div>
            <div class="text-xs text-[#56626E] tabular-nums">Quota fixe : ${cat.quota} places</div>
          </div>
          ${
            cat.is_paid
              ? isFinance
                ? `<div class="flex flex-wrap items-center gap-2">
              <label class="flex items-center gap-1.5 text-xs cursor-pointer text-[#14324A]">
                <input type="checkbox" name="is_public" value="1" class="checkbox checkbox-xs border-[#E2DACB] checked:bg-[#2B6A4C]"${cat.is_public ? " checked" : ""}>
                <span>Public</span>
              </label>
              <input type="number" name="price_xaf" min="0" step="500" value="${cat.price_xaf}" class="input input-bordered border-[#E2DACB] bg-white input-sm w-28 text-right font-bold text-[#14324A] tabular-nums min-h-[40px]">
              <span class="text-xs text-[#56626E]">FCFA</span>
              <button type="submit" class="min-h-[40px] px-3.5 py-1.5 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-semibold cursor-pointer transition">OK</button>
            </div>`
                : `<span class="text-sm font-bold text-[#14324A] tabular-nums">${escapeHtml(formatFcfa(cat.price_xaf))}</span>`
              : `<span class="px-2.5 py-1 rounded-full bg-white border border-[#E2DACB] text-[11px] font-medium text-[#56626E]">Accréditation / Direct</span>`
          }
        </form>`
          )
          .join("")}
      </div>
    </div>
  </div>

  <!-- Codes Promotionnels (ETOO, MISS, CUD) -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 space-y-4 shadow-xs">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-base font-display font-bold text-[#14324A]">Codes Promotionnels (ETOO, MISS, CUD)</h2>
        <p class="text-xs text-[#56626E]">Activation et suivi des campagnes partenaires</p>
      </div>
    </div>

    ${
      isFinance
        ? `<form method="post" action="/backoffice/config/" class="p-4 rounded-xl bg-[#FAF7F0] border border-[#E2DACB] space-y-3">
      <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
      <input type="hidden" name="action" value="create_promo">
      <div class="text-xs font-bold uppercase tracking-wider text-[#85601A]">Créer un nouveau code promotionnel</div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label for="promo-code" class="block text-xs font-semibold text-[#14324A] mb-1">Code *</label>
          <input id="promo-code" name="code" type="text" required placeholder="Ex. DOUALA27" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[40px] uppercase tabular-nums">
        </div>
        <div>
          <label for="promo-type" class="block text-xs font-semibold text-[#14324A] mb-1">Type de remise</label>
          <select id="promo-type" name="discount_type" class="select select-bordered border-[#E2DACB] bg-white select-sm w-full min-h-[40px]">
            <option value="PERCENT">Pourcentage (%)</option>
            <option value="FIXED">Montant fixe (FCFA)</option>
          </select>
        </div>
        <div>
          <label for="promo-val" class="block text-xs font-semibold text-[#14324A] mb-1">Valeur</label>
          <input id="promo-val" name="discount_value" type="number" min="1" required value="10" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[40px] tabular-nums">
        </div>
        <div>
          <label for="promo-max" class="block text-xs font-semibold text-[#14324A] mb-1">Plafond d'usages</label>
          <input id="promo-max" name="max_uses" type="number" min="0" required value="30" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[40px] tabular-nums">
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="promo-scope" class="block text-xs font-semibold text-[#14324A] mb-1">Catégorie ciblée</label>
          <select id="promo-scope" name="scope_category" class="select select-bordered border-[#E2DACB] bg-white select-sm w-full min-h-[40px]">
            <option value="ALL">Toutes les catégories publiques payantes</option>
            <option value="UNIVERSITE">Pass Université uniquement</option>
            <option value="GRAND_PUBLIC">Pass Grand Public uniquement</option>
          </select>
        </div>
        <div>
          <label for="promo-desc" class="block text-xs font-semibold text-[#14324A] mb-1">Description</label>
          <input id="promo-desc" name="description" type="text" placeholder="Ex. Campagne universitaire février 2027" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[40px]">
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
        <label class="flex items-center gap-2 text-xs cursor-pointer text-[#1C2833]">
          <input type="checkbox" name="is_active" value="1" checked class="checkbox checkbox-xs border-[#E2DACB] checked:bg-[#2B6A4C]">
          <span>Activer immédiatement le code promo</span>
        </label>
        <button type="submit" class="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold cursor-pointer transition">
          ${lucideIcon("plus", 14, "w-3.5 h-3.5")}
          <span>Créer le code promo</span>
        </button>
      </div>
    </form>`
        : ""
    }

    <div class="space-y-2.5">
      ${params.promos
        .map(
          (p) => `<div class="p-3.5 rounded-xl bg-[#F6F1E7] border border-[#E2DACB] flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-[160px]">
          <div class="font-bold text-[#85601A] tabular-nums">${escapeHtml(p.code)}</div>
          <div class="text-xs text-[#56626E]">${escapeHtml(p.description || p.scope_labels.join(", ") || "Toutes payantes")}</div>
        </div>
        <div class="flex flex-wrap items-center gap-3 text-xs">
          <span class="px-2.5 py-1 rounded-full bg-white border border-[#E2DACB] font-bold text-[#14324A] tabular-nums">
            ${p.discount_type === "PERCENT" ? `${p.discount_value} %` : escapeHtml(formatFcfa(p.discount_value))}
          </span>
          <span class="text-[#56626E] tabular-nums">
            Utilisé ${p.used_count} / ${p.max_uses > 0 ? p.max_uses : "Illimité"}
          </span>
          <span class="px-2.5 py-1 rounded-full font-semibold ${
            p.is_active
              ? "bg-[#EAF3EE] text-[#2B6A4C]"
              : "bg-white text-[#56626E] border border-[#E2DACB]"
          }">
            ${p.is_active ? "Actif" : "Inactif"}
          </span>
          ${
            isFinance
              ? `<form method="post" action="/backoffice/config/" class="m-0">
            <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
            <input type="hidden" name="action" value="toggle_promo">
            <input type="hidden" name="promo_id" value="${p.id}">
            <button type="submit" class="min-h-[38px] px-4 py-1.5 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-semibold cursor-pointer transition">
              ${p.is_active ? "Désactiver" : "Activer"}
            </button>
          </form>`
              : ""
          }
        </div>
      </div>`
        )
        .join("")}
    </div>
  </div>

  <!-- Journal d'Audit Récent -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 shadow-xs">
    <h2 class="text-base font-display font-bold text-[#14324A] mb-3">Journal d'Audit Récent (50 dernières opérations)</h2>
    <div class="overflow-x-auto">
      <table class="table table-xs w-full">
        <thead>
          <tr class="text-[#56626E] border-b border-[#E2DACB] bg-[#FAF7F0]">
            <th>Date (Douala)</th>
            <th>Acteur</th>
            <th>Action</th>
            <th>Cible</th>
            <th>Détails</th>
            <th>IP</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-[#EDE7DA]">
          ${
            params.audits.length > 0
              ? params.audits
                  .map(
                    (log) => `<tr class="hover:bg-[#FAF7F0]">
              <td class="text-[#56626E] tabular-nums">${escapeHtml(formatDoualaDateTime(log.created_at, { includeSeconds: true }))}</td>
              <td class="font-semibold text-[#14324A]">${escapeHtml(log.actor_username || "Système")}</td>
              <td class="font-bold text-[#85601A] tabular-nums">${escapeHtml(log.action)}</td>
              <td class="text-[#1C2833] tabular-nums">${escapeHtml(log.target_type)} ${escapeHtml(log.target_id)}</td>
              <td class="text-xs text-[#56626E] max-w-xs break-words">${escapeHtml(log.details)}</td>
              <td class="text-xs text-[#56626E] tabular-nums">${escapeHtml(log.ip_address)}</td>
            </tr>`
                  )
                  .join("")
              : `<tr><td colspan="6" class="text-center py-6 text-xs text-[#56626E]">Aucune entrée d'audit enregistrée.</td></tr>`
          }
        </tbody>
      </table>
    </div>
  </div>
</div>`;
}

// ---------------------------------------------------------------------------
// 6. Help & FAQ View (1:1 port of help_faq.html + 7 Pôles + Waitlist)
// ---------------------------------------------------------------------------
export function renderHelpFaqView(params: {
  subscribers: LaunchSubscriberRecord[];
  subscriberCount: number;
}): string {
  const faqItems: Array<{ q: string; a: string; open?: boolean }> = [
    {
      open: true,
      q: "Comment encaisser les 26 packages entreprises sans payer les frais CinetPay ?",
      a: `Les 26 packages (12 × 200k, 9 × 400k, 5 × 800k FCFA = 10 M FCFA) sont encaissés directement par virement bancaire ou chèque sur le compte d'AJIR Cameroun (ce qui économise 250 000 à 350 000 FCFA de commissions). Une fois l'accord signé, créez le billet nominatif du cadre invité depuis <strong>Base 400 &amp; Invitations</strong> et mettez à jour son stade comptable (<em>Signé → Facturé → Encaissé</em>).`,
    },
    {
      q: "Comment préparer le gel des listes du 20 février et le mode hors-ligne Jour J ?",
      a: `Le ${escapeHtml(EVENT_META.freezeDate)}, activez le commutateur <strong>Geler les listes</strong> dans <em>Tarifs, Promos &amp; Audit</em>, puis téléchargez l'<strong>Export Excel</strong> (pour l'impression des badges) et la <strong>Liste Secours PDF</strong> (à imprimer). Le matin du ${escapeHtml(EVENT_META.date)}, chaque contrôleur ouvre <a href="/checkin/" class="text-[#85601A] font-semibold underline">/checkin/</a> sur son smartphone et clique sur <strong>Charger les 400 billets hors-ligne</strong> avant l'ouverture des portes.`,
    },
    {
      q: "Comment fonctionne la séparation des rôles (3 administrateurs max) ?",
      a: `La plateforme bloque techniquement au niveau SQLite D1 la création d'un 4<sup>e</sup> compte administrateur actif. Seul le rôle <strong>Administrateur Finance (Pôle 2)</strong> peut annuler un billet, modifier les tarifs/promos ou changer le stade comptable d'un package entreprise. Les bénévoles d'accueil disposent d'un rôle <strong>Opérateur Accueil</strong> restreint uniquement au scanner QR.`,
    },
    {
      q: "Comment activer le mode Pré-lancement avant l'ouverture officielle ?",
      a: `Dans <em>Tarifs, Promos &amp; Audit</em>, décochez <strong>Ventes publiques ouvertes</strong> : tout visiteur cliquant sur le guichet est automatiquement redirigé vers la page <a href="/prelancement/" class="text-[#85601A] font-semibold underline">/prelancement/</a> avec compte à rebours et capture d'e-mails d'alerte.`,
    },
    {
      q: "Quelle est la clé de répartition transparente 75 % / 15 % / 10 % ?",
      a: `Les recettes nettes de la billetterie ne paient pas la location de la salle (financée par le Bureau international, les sponsors et les partenaires). Elles sont affectées automatiquement à <strong>75 % à la caisse AJIR Cameroun</strong>, <strong>15 % à la prime du comité d'organisation</strong> et <strong>10 % aux dons à l'orphelinat</strong>.`,
    },
  ];

  return `<div class="max-w-5xl mx-auto space-y-6">
  <!-- Accordion FAQ Card -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 sm:p-8 space-y-5 shadow-xs">
    <div>
      <h1 class="text-xl font-display font-bold text-[#14324A]">Guide Opérationnel &amp; Procédures Équipe AJIR</h1>
      <p class="text-sm text-[#56626E]">
        Référentiel rapide pour les Pôles Finance (Pôle 2), Technique (Pôle 6) et Accueil / Protocole
      </p>
    </div>

    <div class="space-y-3" id="ajir-faq-accordion">
      ${faqItems
        .map(
          (item) => `<details${item.open ? " open" : ""} class="group rounded-2xl border border-[#E2DACB] open:border-[#E3C58A] bg-[#F6F1E7] open:bg-[#FBF4E4] transition">
        <summary class="cursor-pointer list-none px-6 py-4 flex items-center justify-between gap-4 font-display font-semibold text-sm sm:text-base text-[#14324A] group-open:text-[#85601A] min-h-[48px]">
          <span>${escapeHtml(item.q)}</span>
          <span class="text-xl font-normal text-[#85601A] group-open:hidden shrink-0">+</span>
          <span class="text-xl font-normal text-[#85601A] hidden group-open:inline shrink-0">&minus;</span>
        </summary>
        <div class="px-6 pb-5 pt-3 border-t border-[#E3C58A]/70 text-sm text-[#1C2833] leading-relaxed">
          ${item.a}
        </div>
      </details>`
        )
        .join("")}
    </div>
  </div>

  <!-- 7 Pôles Opérationnels -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 space-y-4 shadow-xs">
    <h2 class="text-base font-display font-bold text-[#14324A]">Les 7 Pôles Opérationnels AJIR Cameroun</h2>
    <div class="overflow-x-auto">
      <table class="table table-sm w-full">
        <thead>
          <tr class="text-[11px] uppercase tracking-wider text-[#56626E] border-b border-[#E2DACB] bg-[#FAF7F0]">
            <th>Pôle</th>
            <th>Responsabilité</th>
            <th>Référents</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-[#EDE7DA] text-xs">
          ${POLES.map(
            (p) => `<tr>
            <td class="font-bold text-[#14324A]">${escapeHtml(p.num)}</td>
            <td class="text-[#1C2833]">${escapeHtml(p.name)}</td>
            <td class="text-[#56626E]">${escapeHtml(p.leads)}</td>
          </tr>`
          ).join("")}
        </tbody>
      </table>
    </div>
  </div>

  <!-- Pre-launch Waitlist Monitor -->
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-6 space-y-4 shadow-xs">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-base font-display font-bold text-[#14324A]">
          Liste d'attente Pré-lancement (<span class="tabular-nums">${params.subscriberCount}</span> inscrit(s))
        </h2>
        <p class="text-xs text-[#56626E]">E-mails collectés sur la page d'ouverture imminente (launch_subscribers)</p>
      </div>
      <a href="/prelancement/" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-full border border-[#E3C58A] bg-[#FBF4E4] text-xs font-bold text-[#85601A] hover:bg-[#B8862B] hover:text-[#0E2436] transition">
        <span>Prévisualiser la page Pré-lancement &rarr;</span>
      </a>
    </div>
    ${
      params.subscribers.length > 0
        ? `<div class="flex flex-wrap gap-2">
      ${params.subscribers
        .map(
          (sub) =>
            `<span class="px-3 py-1.5 rounded-full bg-[#F6F1E7] border border-[#E2DACB] text-xs font-medium text-[#14324A]">${escapeHtml(sub.email)}</span>`
        )
        .join("")}
    </div>`
        : `<div class="text-xs text-[#56626E] py-2">Aucun inscrit sur la liste d'alerte pré-lancement pour le moment.</div>`
    }
  </div>
</div>`;
}

// ---------------------------------------------------------------------------
// 7. Profile & 2FA View (1:1 port of profile.html + inline SVG QR + POST logout)
// ---------------------------------------------------------------------------
export function renderProfileView(params: {
  user: PublicUser;
  rawUser: Pick<UserRecord, "totp_secret" | "is_2fa_enabled">;
  csrfToken: string;
  requireAdmin2fa: boolean;
  qrSvg?: string;
  allUsers: PublicUser[];
  activeAdminCount: number;
  maxAdmins: number;
}): string {
  const isFinance = canAccessFinance(params.user);
  const fullName =
    `${params.user.first_name} ${params.user.last_name}`.trim() || params.user.username;
  const initials = getInitials(fullName);
  const hasPendingSecret =
    Boolean(params.rawUser.totp_secret) && !params.rawUser.is_2fa_enabled;

  const activeAdmins = params.allUsers.filter(
    (u) =>
      u.is_active &&
      (u.role === "TECH_ADMIN" || u.role === "FINANCE_ADMIN" || u.is_superuser)
  );
  const operatorsCount = params.allUsers.filter(
    (u) => u.is_active && u.role === "CHECKIN_OPERATOR"
  ).length;

  return `<div class="bg-white rounded-2xl border border-[#E2DACB] p-6 space-y-6 max-w-5xl mx-auto shadow-xs">
  <h1 class="text-lg font-display font-bold text-[#14324A]">Profil &amp; Sécurité Administrateur</h1>

  <!-- Card 1: Personal Information -->
  <div class="rounded-2xl border border-[#E2DACB] p-5 sm:p-6 space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-4">
        <div class="w-16 h-16 rounded-full bg-[#0E2436] text-white font-display font-bold text-xl flex items-center justify-center shadow-xs border-2 border-[#E3C58A]">
          ${escapeHtml(initials)}
        </div>
        <div>
          <div class="text-base font-bold text-[#14324A]">${escapeHtml(fullName)}</div>
          <div class="text-xs text-[#56626E] mt-0.5">${escapeHtml(ROLE_LABELS[params.user.role])} · AJIR Cameroun, Douala</div>
        </div>
      </div>
      <span class="px-3 py-1 rounded-full text-xs font-bold ${
        params.user.is_2fa_enabled
          ? "bg-[#EAF3EE] text-[#2B6A4C]"
          : "bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]"
      }">
        ${params.user.is_2fa_enabled ? "2FA Active" : "2FA Non activée"}
      </span>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-[#EDE7DA] text-sm">
      <div>
        <div class="text-xs text-[#56626E]">Prénom</div>
        <div class="font-semibold text-[#14324A] mt-0.5">${escapeHtml(params.user.first_name || "-")}</div>
      </div>
      <div>
        <div class="text-xs text-[#56626E]">Nom</div>
        <div class="font-semibold text-[#14324A] mt-0.5">${escapeHtml(params.user.last_name || "-")}</div>
      </div>
      <div>
        <div class="text-xs text-[#56626E]">Rôle Gouvernance</div>
        <div class="font-semibold text-[#85601A] mt-0.5">${escapeHtml(ROLE_LABELS[params.user.role])}</div>
      </div>
      <div>
        <div class="text-xs text-[#56626E]">Adresse e-mail</div>
        <div class="font-semibold text-[#14324A] mt-0.5">${escapeHtml(params.user.email || "-")}</div>
      </div>
      <div>
        <div class="text-xs text-[#56626E]">Téléphone (2FA / Alertes)</div>
        <div class="font-semibold text-[#14324A] mt-0.5 tabular-nums">${escapeHtml(params.user.phone || "-")}</div>
      </div>
      <div>
        <div class="text-xs text-[#56626E]">Identifiant</div>
        <div class="font-bold text-[#14324A] mt-0.5 tabular-nums">${escapeHtml(params.user.username)}</div>
      </div>
    </div>
  </div>

  <!-- Card 2: Governance Roster (Max 3 Admins + Création/Activation Finance) -->
  <div class="rounded-2xl border border-[#E2DACB] p-5 sm:p-6 space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-sm font-display font-bold text-[#14324A]">
          Gouvernance des accès (${params.activeAdminCount} / ${params.maxAdmins} Administrateurs max)
        </h2>
        <p class="text-xs text-[#56626E]">
          Règle Pôle 2 &amp; Pôle 6 : plafond strict de ${params.maxAdmins} comptes administrateurs · ${operatorsCount} opérateur(s) scan actif(s).
        </p>
      </div>
      <span class="px-3 py-1 rounded-full text-xs font-bold tabular-nums ${
        params.activeAdminCount >= params.maxAdmins
          ? "bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]"
          : "bg-[#EAF3EE] text-[#2B6A4C]"
      }">
        Admins actifs : ${params.activeAdminCount} / ${params.maxAdmins}
      </span>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
      ${activeAdmins
        .map((adm) => {
          const admName = `${adm.first_name} ${adm.last_name}`.trim() || adm.username;
          return `<div class="p-3.5 rounded-xl bg-[#F6F1E7] border border-[#E2DACB]">
          <div class="font-semibold text-sm text-[#14324A]">${escapeHtml(admName)}</div>
          <div class="text-xs text-[#56626E]">${escapeHtml(ROLE_LABELS[adm.role])}</div>
          <div class="mt-2">
            ${
              adm.is_2fa_enabled
                ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#EAF3EE] text-[#2B6A4C]">2FA Active</span>'
                : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]">2FA Non activée</span>'
            }
          </div>
        </div>`;
        })
        .join("")}
    </div>

    ${
      isFinance
        ? `<form method="post" action="/backoffice/profil/" class="p-4 rounded-xl bg-[#FAF7F0] border border-[#E2DACB] space-y-3">
      <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
      <input type="hidden" name="action" value="create_user">
      <div class="text-xs font-bold uppercase tracking-wider text-[#85601A]">
        Créer un compte opérateur ou administrateur (max. ${params.maxAdmins} admins actifs)
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label for="new-username" class="block text-xs font-semibold text-[#14324A] mb-1">Identifiant *</label>
          <input id="new-username" name="username" type="text" required placeholder="ex. accueil_porte2" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[40px]">
        </div>
        <div>
          <label for="new-role" class="block text-xs font-semibold text-[#14324A] mb-1">Rôle *</label>
          <select id="new-role" name="role" required class="select select-bordered border-[#E2DACB] bg-white select-sm w-full min-h-[40px]">
            <option value="CHECKIN_OPERATOR">Opérateur Accueil / Scan Jour J</option>
            <option value="TECH_ADMIN">Administrateur Technique (Pôle 6)</option>
            <option value="FINANCE_ADMIN">Administrateur Finance (Pôle 2)</option>
          </select>
        </div>
        <div>
          <label for="new-first-name" class="block text-xs font-semibold text-[#14324A] mb-1">Prénom</label>
          <input id="new-first-name" name="first_name" type="text" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[40px]">
        </div>
        <div>
          <label for="new-last-name" class="block text-xs font-semibold text-[#14324A] mb-1">Nom</label>
          <input id="new-last-name" name="last_name" type="text" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[40px]">
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label for="new-email" class="block text-xs font-semibold text-[#14324A] mb-1">E-mail</label>
          <input id="new-email" name="email" type="email" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[40px]">
        </div>
        <div>
          <label for="new-phone" class="block text-xs font-semibold text-[#14324A] mb-1">Téléphone</label>
          <input id="new-phone" name="phone" type="tel" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[40px]">
        </div>
        <div>
          <label for="new-password" class="block text-xs font-semibold text-[#14324A] mb-1">Mot de passe initial (10 car. min.) *</label>
          <input id="new-password" name="password" type="password" minlength="10" required class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[40px]">
        </div>
      </div>
      <div class="flex justify-end">
        <button type="submit" class="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold cursor-pointer transition">
          ${lucideIcon("plus", 14, "w-3.5 h-3.5")}
          <span>Créer le compte</span>
        </button>
      </div>
    </form>`
        : `<div class="rounded-xl bg-[#F6F1E7] border border-[#E2DACB] p-3 text-xs text-[#56626E]">
      Consultation seule : la création et l'activation/désactivation de comptes sont exclusivement réservées au Pôle Finance.
    </div>`
    }

    <div class="overflow-x-auto">
      <table class="table table-xs w-full">
        <thead>
          <tr class="text-[#56626E] border-b border-[#E2DACB] bg-[#FAF7F0]">
            <th>Identifiant</th>
            <th>Nom complet</th>
            <th>Rôle</th>
            <th>2FA</th>
            <th>Statut</th>
            ${isFinance ? "<th>Gouvernance</th>" : ""}
          </tr>
        </thead>
        <tbody class="divide-y divide-[#EDE7DA] text-xs">
          ${params.allUsers
            .map(
              (u) => `<tr>
            <td>
              <strong class="text-[#14324A] tabular-nums">${escapeHtml(u.username)}</strong>
              <div class="text-[11px] text-[#56626E]">${escapeHtml(u.email)}</div>
            </td>
            <td>${escapeHtml(`${u.first_name} ${u.last_name}`.trim() || "—")}</td>
            <td><span class="px-2 py-0.5 rounded-full bg-[#F6F1E7] border border-[#E2DACB] text-[#14324A] font-medium">${escapeHtml(ROLE_LABELS[u.role] ?? u.role)}</span></td>
            <td><span class="px-2 py-0.5 rounded-full font-semibold ${u.is_2fa_enabled ? "bg-[#EAF3EE] text-[#2B6A4C]" : "bg-[#F6F1E7] text-[#56626E]"}">${u.is_2fa_enabled ? "Active" : "Inactive"}</span></td>
            <td><span class="px-2 py-0.5 rounded-full font-semibold ${u.is_active ? "bg-[#EAF3EE] text-[#2B6A4C]" : "bg-[#FDECEC] text-[#B3261E]"}">${u.is_active ? "Actif" : "Désactivé"}</span></td>
            ${
              isFinance
                ? `<td>
              ${
                u.id === params.user.id
                  ? `<span class="text-[#56626E]">Session courante</span>`
                  : `<form method="post" action="/backoffice/profil/" class="m-0">
                <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
                <input type="hidden" name="action" value="toggle_user_active">
                <input type="hidden" name="target_user_id" value="${u.id}">
                <button type="submit" class="min-h-[34px] px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer transition ${
                  u.is_active
                    ? "bg-[#FDECEC] text-[#B3261E] hover:bg-[#B3261E] hover:text-white"
                    : "bg-[#EAF3EE] text-[#2B6A4C] hover:bg-[#2B6A4C] hover:text-white"
                }">
                  ${u.is_active ? "Désactiver" : "Réactiver"}
                </button>
              </form>`
              }
            </td>`
                : ""
            }
          </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  </div>

  <!-- Card 3: Security (Password + 2FA TOTP SVG inline) -->
  <div class="rounded-2xl border border-[#E2DACB] p-5 sm:p-6 space-y-5">
    <h2 class="text-sm font-display font-bold text-[#14324A]">Sécurité du compte</h2>

    <div class="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#EDE7DA]">
      <div>
        <div class="text-sm font-semibold text-[#14324A]">Mot de passe</div>
        <div class="text-xs text-[#56626E]">Minimum 10 caractères recommandés ; ferme vos autres sessions actives.</div>
      </div>
      <button type="button" data-toggle-target="change-pw-box" class="min-h-[40px] px-4 py-2 rounded-full border border-[#E2DACB] text-xs font-semibold text-[#14324A] hover:bg-[#F6F1E7] cursor-pointer transition">
        Changer le mot de passe
      </button>
    </div>

    <form id="change-pw-box" method="post" action="/backoffice/profil/" class="hidden space-y-3 pb-4 border-b border-[#EDE7DA] max-w-md">
      <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
      <input type="hidden" name="action" value="change_password">
      <div>
        <label for="pwd-current" class="block text-xs font-semibold text-[#14324A] mb-1">Mot de passe actuel</label>
        <input id="pwd-current" type="password" name="current_password" required autocomplete="current-password" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[42px]">
      </div>
      <div>
        <label for="pwd-new" class="block text-xs font-semibold text-[#14324A] mb-1">Nouveau mot de passe (10 car. min.)</label>
        <input id="pwd-new" type="password" name="new_password" minlength="10" required autocomplete="new-password" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[42px]">
      </div>
      <div>
        <label for="pwd-confirm" class="block text-xs font-semibold text-[#14324A] mb-1">Confirmer le nouveau mot de passe</label>
        <input id="pwd-confirm" type="password" name="confirm_password" minlength="10" required autocomplete="new-password" class="input input-bordered border-[#E2DACB] bg-white input-sm w-full min-h-[42px]">
      </div>
      <button type="submit" class="min-h-[42px] px-5 py-2 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-semibold cursor-pointer transition">
        Mettre à jour
      </button>
    </form>

    <!-- 2FA TOTP Section (inline SVG only — zero external image) -->
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div class="text-sm font-semibold text-[#14324A]">Double authentification (2FA · Google Authenticator / Authy)</div>
          <div class="text-xs text-[#56626E]">Protège l'accès aux données financières et à la base des 400 participants.</div>
        </div>
        ${
          params.rawUser.is_2fa_enabled
            ? params.requireAdmin2fa
              ? `<span class="px-3 py-1 rounded-full text-xs font-semibold bg-[#EAF3EE] text-[#2B6A4C]">Obligatoire (Environnement)</span>`
              : `<button type="button" data-toggle-target="disable-2fa-box" class="min-h-[40px] px-4 py-2 rounded-full border border-[#F5C2C0] bg-[#FDECEC] text-[#B3261E] text-xs font-semibold hover:bg-[#B3261E] hover:text-white cursor-pointer transition">
            Désactiver 2FA
          </button>`
            : hasPendingSecret && params.qrSvg
              ? `<span class="px-3 py-1 rounded-full text-xs font-bold bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]">Configuration en attente</span>`
              : `<form method="post" action="/backoffice/profil/" class="m-0">
            <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
            <input type="hidden" name="action" value="setup_2fa">
            <button type="submit" class="min-h-[42px] px-5 py-2 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold cursor-pointer transition">
              Configurer la 2FA
            </button>
          </form>`
        }
      </div>

      ${
        params.rawUser.is_2fa_enabled && !params.requireAdmin2fa
          ? `<form id="disable-2fa-box" method="post" action="/backoffice/profil/" class="hidden p-4 rounded-xl bg-[#FDECEC] border border-[#F5C2C0] space-y-3 max-w-md">
        <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
        <input type="hidden" name="action" value="disable_2fa">
        <div>
          <label for="disable-pwd" class="block text-xs font-semibold text-[#B3261E] mb-1">Mot de passe actuel</label>
          <input id="disable-pwd" name="current_password" type="password" required class="input input-bordered border-[#F5C2C0] bg-white input-sm w-full min-h-[40px]">
        </div>
        <div>
          <label for="disable-totp" class="block text-xs font-semibold text-[#B3261E] mb-1">Code TOTP actuel à 6 chiffres</label>
          <input id="disable-totp" name="totp_code" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="000000" class="input input-bordered border-[#F5C2C0] bg-white input-sm w-36 text-center tabular-nums min-h-[40px]">
        </div>
        <button type="submit" class="min-h-[40px] px-4 py-2 rounded-full bg-[#B3261E] hover:bg-[#8E1B14] text-white text-xs font-bold cursor-pointer transition">
          Confirmer la désactivation
        </button>
      </form>`
          : ""
      }

      ${
        !params.rawUser.is_2fa_enabled && hasPendingSecret && params.qrSvg
          ? `<div id="setup-2fa-box" class="p-4 rounded-xl bg-[#F6F1E7] border border-[#E2DACB] flex flex-col sm:flex-row items-center gap-6">
        <div class="w-40 h-40 rounded-xl border border-[#E2DACB] bg-white p-2 flex items-center justify-center shrink-0 [&>svg]:w-full [&>svg]:h-full">
          ${params.qrSvg}
        </div>
        <form method="post" action="/backoffice/profil/" class="space-y-3 flex-1 w-full">
          <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
          <input type="hidden" name="action" value="enable_2fa">
          <div class="text-xs text-[#1C2833]">
            1. Scannez ce QR code SVG avec <strong>Google Authenticator</strong> ou saisissez la clé :
            <span class="font-bold text-[#14324A] tabular-nums break-all">${escapeHtml(params.rawUser.totp_secret)}</span>
          </div>
          <div class="text-xs text-[#1C2833]">2. Saisissez le code à 6 chiffres affiché pour activer :</div>
          <div class="flex flex-wrap gap-2 max-w-xs">
            <input
              type="text"
              name="code"
              inputmode="numeric"
              pattern="[0-9]{6}"
              maxlength="6"
              required
              placeholder="000000"
              class="input input-bordered border-[#E2DACB] bg-white input-sm tabular-nums tracking-widest text-center w-36 min-h-[42px] font-bold text-[#14324A]"
            >
            <button type="submit" class="min-h-[42px] px-4 py-1.5 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold cursor-pointer transition">
              Activer
            </button>
          </div>
        </form>
      </div>`
          : ""
      }
    </div>
  </div>

  <!-- Card 4: Session Zone (POST _csrf) -->
  <div class="rounded-2xl border border-[#E2DACB] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
    <div>
      <div class="text-sm font-bold text-[#14324A]">Session active</div>
      <div class="text-xs text-[#56626E]">Fermez toujours votre session administrateur sur un poste partagé.</div>
    </div>
    <form method="post" action="/backoffice/logout/" class="m-0">
      <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
      <button type="submit" class="min-h-[42px] px-5 py-2 rounded-full border border-[#F5C2C0] bg-[#FDECEC] text-xs font-bold text-[#B3261E] hover:bg-[#B3261E] hover:text-white transition cursor-pointer flex items-center gap-2">
        ${lucideIcon("log-out", 15, "w-4 h-4")}
        <span>Se déconnecter</span>
      </button>
    </form>
  </div>
</div>`;
}

// ---------------------------------------------------------------------------
// 8. Email Preview View (Back-Office preview with FR | EN selector)
// ---------------------------------------------------------------------------
export function renderEmailPreviewView(params: {
  siteConfig: SiteConfigRecord;
  siteBaseUrl: string;
  cspNonce?: string;
}): string {
  const cleanBase = params.siteBaseUrl.replace(/\/+$/, "");

  const buildEmail = (lang: "fr" | "en") =>
    renderConfirmationEmailHtml({
      lang,
      recipient_name: "Jean-Marc Ndongo",
      order_ref: "AJIR-DEMO2027",
      category_name: "Pass Grand Public",
      ticket_code: "AJ-G-94F2A1",
      ticket_count: 1,
      total_amount_formatted: "10 000 FCFA",
      download_url: `${cleanBase}/billets/commande/AJIR-DEMO2027/`,
      qr_url: `${cleanBase}/billets/pass/AJ-G-94F2A1/?sig=DEMO2027SIGN`,
      event_title: EVENT_META.title,
      event_date: `${EVENT_META.date} · ${EVENT_META.hours} (${EVENT_META.duration})`,
      event_venue: EVENT_META.venueDetail,
      support_email: params.siteConfig.support_email || EVENT_META.defaultSupportEmail,
      support_phone: params.siteConfig.support_phone || EVENT_META.defaultSupportPhone,
    });

  const emailFr = buildEmail("fr");
  const emailEn = buildEmail("en");

  return `<div class="max-w-4xl mx-auto space-y-5">
  <div class="bg-white rounded-2xl border border-[#E2DACB] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 shadow-xs">
    <div>
      <div class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Communication Participants</div>
      <h1 class="text-xl font-display font-bold text-[#14324A] mt-0.5">
        Aperçu du Modèle d'E-mail &amp; E-billet AJIR 2027
      </h1>
      <p class="text-xs text-[#56626E] mt-1">
        Données fictives de démonstration : Jean-Marc Ndongo · AJIR-DEMO2027 · AJ-G-94F2A1 · 10 000 FCFA
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-2.5">
      <div class="inline-flex rounded-full bg-[#F6F1E7] border border-[#E2DACB] p-1" role="tablist" aria-label="Sélecteur de langue e-mail">
        <button
          type="button"
          id="btn-email-lang-fr"
          class="min-h-[36px] px-4 py-1.5 rounded-full text-xs font-bold bg-[#B8862B] text-[#0E2436] cursor-pointer transition"
        >
          FR
        </button>
        <button
          type="button"
          id="btn-email-lang-en"
          class="min-h-[36px] px-4 py-1.5 rounded-full text-xs font-semibold text-[#14324A] hover:bg-white cursor-pointer transition"
        >
          EN
        </button>
      </div>
      <a
        href="/billets/apercu-email/?lang=fr"
        target="_blank"
        rel="noopener"
        class="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-full border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] text-xs font-semibold text-[#14324A] transition"
      >
        ${lucideIcon("external-link", 14, "w-3.5 h-3.5")}
        <span>Vue plein écran</span>
      </a>
    </div>
  </div>

  <div class="bg-white rounded-2xl border border-[#E2DACB] overflow-hidden shadow-xs">
    <iframe
      id="ajir-email-preview-fr"
      title="Aperçu e-mail de confirmation AJIR Cameroun (FR)"
      srcdoc="${escapeHtml(emailFr)}"
      class="w-full min-h-[820px] border-0 bg-[#F6F1E7]"
    ></iframe>
    <iframe
      id="ajir-email-preview-en"
      title="Aperçu e-mail de confirmation AJIR Cameroun (EN)"
      srcdoc="${escapeHtml(emailEn)}"
      class="w-full min-h-[820px] border-0 bg-[#F6F1E7] hidden"
    ></iframe>
  </div>
</div>

<script${params.cspNonce ? ` nonce="${escapeHtml(params.cspNonce)}"` : ""}>
  (function () {
    var btnFr = document.getElementById("btn-email-lang-fr");
    var btnEn = document.getElementById("btn-email-lang-en");
    var frameFr = document.getElementById("ajir-email-preview-fr");
    var frameEn = document.getElementById("ajir-email-preview-en");
    if (!btnFr || !btnEn || !frameFr || !frameEn) return;

    function selectLang(lang) {
      var isEn = lang === "en";
      frameFr.classList.toggle("hidden", isEn);
      frameEn.classList.toggle("hidden", !isEn);
      if (isEn) {
        btnEn.className = "min-h-[36px] px-4 py-1.5 rounded-full text-xs font-bold bg-[#B8862B] text-[#0E2436] cursor-pointer transition";
        btnFr.className = "min-h-[36px] px-4 py-1.5 rounded-full text-xs font-semibold text-[#14324A] hover:bg-white cursor-pointer transition";
      } else {
        btnFr.className = "min-h-[36px] px-4 py-1.5 rounded-full text-xs font-bold bg-[#B8862B] text-[#0E2436] cursor-pointer transition";
        btnEn.className = "min-h-[36px] px-4 py-1.5 rounded-full text-xs font-semibold text-[#14324A] hover:bg-white cursor-pointer transition";
      }
    }

    btnFr.addEventListener("click", function () { selectLang("fr"); });
    btnEn.addEventListener("click", function () { selectLang("en"); });
  })();
</script>`;
}
