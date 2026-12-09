/**
 * Shared HTML shell renderers ported 1:1 from platform/templates/base.html and
 * platform/templates/backoffice/base_backoffice.html using AJIR Charte Graphique v1.0
 * (Lora + Source Sans 3, #0E2436 / #14324A / #B8862B / #F6F1E7).
 *
 * Fixed contract exports:
 * - PublicLayoutOptions
 * - MinimalLayoutOptions
 * - BackofficeLayoutOptions
 * - renderPublicLayout
 * - renderMinimalLayout
 * - renderBackofficeLayout
 */
import { EVENT_META } from "../data/event";
import { lucideIcon } from "../lib/brand";
import { ROLE_LABELS } from "../lib/db";
import { escapeHtml, formatDoualaDateTime, getInitials } from "../lib/format";
import type {
  BackofficeNotification,
  FlashMessage,
  PublicUser,
  SiteConfigRecord,
} from "../types";

export interface PublicLayoutOptions {
  title: string;
  description?: string;
  content: string;
  csrfToken?: string;
  flash?: FlashMessage | null;
  siteConfig?: SiteConfigRecord;
  extraHead?: string;
  extraScripts?: string;
  activeNav?: string;
  showAiAssistant?: boolean;
  cspNonce?: string;
}

export interface MinimalLayoutOptions {
  title: string;
  description?: string;
  content: string;
  csrfToken?: string;
  flash?: FlashMessage | null;
  extraHead?: string;
  extraScripts?: string;
  bodyClass?: string;
  darkSurface?: boolean;
  cspNonce?: string;
}

export interface BackofficeLayoutOptions {
  title: string;
  activePage:
    | "dashboard"
    | "participants"
    | "memberships"
    | "offers"
    | "config"
    | "help_faq"
    | "profile";
  user: PublicUser;
  content: string;
  csrfToken?: string;
  flash?: FlashMessage | null;
  notifications?: BackofficeNotification[];
  searchQuery?: string;
  extraHead?: string;
  extraScripts?: string;
  cspNonce?: string;
}

const GOOGLE_FONTS_LINK =
  '<link rel="preconnect" href="https://fonts.googleapis.com">' +
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link href="https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,600;0,700;1,400&family=Source+Sans+3:wght@400;600;700&display=swap" rel="stylesheet">';

function renderFlashHtml(flash: FlashMessage | null | undefined): string {
  if (!flash || !flash.text) return "";
  const styleMap: Record<FlashMessage["kind"], string> = {
    success: "bg-[#EAF3EE] border-[#BBD6C6] text-[#2B6A4C]",
    error: "bg-[#FDECEC] border-[#F5C2C0] text-[#B3261E]",
    warning: "bg-[#FBF4E4] border-[#E3C58A] text-[#85601A]",
    info: "bg-[#F6F1E7] border-[#E2DACB] text-[#14324A]",
  };
  const iconMap: Record<
    FlashMessage["kind"],
    "check-circle" | "x-circle" | "alert-triangle" | "info"
  > = {
    success: "check-circle",
    error: "x-circle",
    warning: "alert-triangle",
    info: "info",
  };
  const role = flash.kind === "error" ? "alert" : "status";
  return `<div class="flex items-start gap-3 px-4 py-3 rounded-xl border text-sm font-medium shadow-xs ${styleMap[flash.kind]}" role="${role}">
  <span class="shrink-0 mt-0.5">${lucideIcon(iconMap[flash.kind], 18)}</span>
  <span>${escapeHtml(flash.text)}</span>
</div>`;
}

export function renderPublicLayout(options: PublicLayoutOptions): string {
  const supportEmail = options.siteConfig?.support_email || EVENT_META.defaultSupportEmail;
  const supportPhone = options.siteConfig?.support_phone || EVENT_META.defaultSupportPhone;
  const description =
    options.description ||
    "Conférence inaugurale AJIR Cameroun — 27 février 2027 au Krystal Palace, Douala. Billetterie officielle.";
  const flashHtml = renderFlashHtml(options.flash);
  const csrf = escapeHtml(options.csrfToken ?? "");
  const showAi = options.showAiAssistant !== false;

  const navItems = [
    { href: "/#intro", label: "Accueil", key: "intro" },
    { href: "/#about", label: "À propos", key: "about" },
    { href: "/#speakers", label: "Intervenants", key: "speakers" },
    { href: "/#schedule", label: "Programme", key: "schedule" },
    { href: "/#venue", label: "Lieu", key: "venue" },
    { href: "/#sponsors", label: "Partenaires", key: "sponsors" },
    { href: "/#faq", label: "FAQ", key: "faq" },
  ];

  const navHtml = navItems
    .map((item) => {
      const isMatch =
        options.activeNav === item.key ||
        (item.key === "sponsors" && options.activeNav === "partners");
      return `<a href="${item.href}" class="te-nav-link${isMatch ? " is-active" : ""}">${escapeHtml(
        item.label
      )}</a>`;
    })
    .join("");

  const mobileNavHtml = navItems
    .map(
      (item) =>
        `<a href="${item.href}" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5 transition">${escapeHtml(
          item.label
        )}</a>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="fr" data-theme="ajircam">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(options.title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta name="csrf-token" content="${csrf}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="icon" type="image/png" href="/img/brand/ajir-icon.png">
  <link rel="apple-touch-icon" href="/img/brand/ajir-icon.png">
  ${GOOGLE_FONTS_LINK}
  <link rel="stylesheet" href="/css/app.css">
  <script src="/js/htmx.min.js" defer></script>
  ${options.extraHead ?? ""}
</head>
<body class="min-h-screen flex flex-col bg-white text-[#1C2833] antialiased overflow-x-hidden selection:bg-[#B8862B]/20">
  <!-- Solid Deep-Navy Header for Subpages -->
  <header class="bg-[#0E2436] border-b border-white/10 sticky top-0 z-40 shadow-md relative">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 h-[72px] flex items-center justify-between gap-2 sm:gap-4 min-w-0">
      <!-- Brand Logo -->
      <a href="/" class="inline-flex flex-col items-start leading-none group shrink-0" aria-label="AJIR Cameroun — Accueil">
        <img src="/img/brand/ajir-logo-dark.png" alt="AJIR" class="h-6 sm:h-7 w-auto object-contain">
        <span class="mt-0.5 text-[9px] sm:text-[10px] font-raleway font-bold uppercase tracking-[0.22em] text-[#E3C58A] leading-none">
          CAMEROUN
        </span>
      </a>

      <!-- Center Navigation -->
      <nav class="hidden lg:flex items-center gap-6" aria-label="Navigation principale">
        ${navHtml}
      </nav>

      <!-- Right Action Buttons -->
      <div class="flex items-center gap-2 sm:gap-2.5 shrink-0">
        <a href="/billets/retrouver/" class="hidden sm:inline-flex whitespace-nowrap items-center text-xs font-semibold text-[#CBD5E1] hover:text-white transition px-2">
          Mon billet
        </a>
        <a href="/billets/acheter/" class="inline-flex whitespace-nowrap items-center gap-2 px-3.5 sm:px-5 py-1.5 sm:py-2 rounded-full bg-[#B8862B] hover:bg-[#9E7121] border-2 border-[#B8862B] hover:border-[#9E7121] text-[#0E2436] text-xs sm:text-sm font-raleway font-bold transition shadow-xs">
          Prendre un billet
        </a>
        <button
          type="button"
          id="ajir-mobile-menu-btn"
          class="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg bg-white/10 border border-white/30 text-white hover:border-[#E3C58A] cursor-pointer transition shrink-0"
          aria-label="Ouvrir le menu"
          aria-expanded="false"
          aria-controls="ajir-mobile-drawer"
        >
          ${lucideIcon("menu", 22)}
        </button>
      </div>
    </div>

    <div id="ajir-mobile-drawer" class="hidden lg:hidden absolute top-full left-0 right-0 bg-[#0E2436]/98 border-t border-white/10 shadow-2xl px-6 py-5 space-y-3 z-50">
      <nav class="grid grid-cols-2 gap-2.5 text-sm font-raleway font-semibold" aria-label="Navigation mobile">
        ${mobileNavHtml}
        <a href="/billets/retrouver/" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5 transition">Retrouver mon billet</a>
      </nav>
      <div class="pt-3 border-t border-white/10 flex items-center justify-between gap-3">
        <a href="/billets/acheter/" class="flex-1 text-center py-2.5 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-raleway font-bold text-sm transition">
          Prendre un billet
        </a>
      </div>
    </div>
  </header>

  <main class="flex-1">
    ${flashHtml ? `<div class="max-w-5xl mx-auto px-4 pt-4 space-y-2">${flashHtml}</div>` : ""}
    ${options.content}
  </main>

  <footer class="bg-[#091926] text-[#E7ECF2] text-sm">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 py-14 grid grid-cols-1 md:grid-cols-4 gap-10">
      <div class="space-y-4">
        <div class="inline-flex flex-col items-start leading-none">
          <img src="/img/brand/ajir-logo-dark.png" alt="AJIR" class="h-7 w-auto object-contain">
          <span class="mt-0.5 text-[10px] font-raleway font-bold tracking-[0.22em] text-[#E3C58A] uppercase leading-none">
            CAMEROUN
          </span>
        </div>
        <p class="text-[#CBD5E1] text-xs leading-relaxed">
          ${escapeHtml(EVENT_META.fullName)}. Conférence inaugurale du
          <strong class="text-white">${escapeHtml(EVENT_META.date)}</strong> au
          <strong class="text-white">${escapeHtml(EVENT_META.venue)}</strong>.
        </p>
        <p class="text-xs font-raleway font-bold tracking-wide text-[#E3C58A]">
          ${escapeHtml(EVENT_META.signatureFr)}
        </p>
      </div>

      <div>
        <h4 class="text-xs font-raleway font-bold uppercase tracking-wider text-white pb-3 mb-4 border-b-2 border-[#B8862B]">La Conférence</h4>
        <ul class="space-y-2.5 text-xs text-[#CBD5E1]">
          <li><a href="/#about" class="hover:text-[#E3C58A] transition">&rsaquo; À propos d'AJIR</a></li>
          <li><a href="/#speakers" class="hover:text-[#E3C58A] transition">&rsaquo; Intervenants prévisionnels</a></li>
          <li><a href="/#schedule" class="hover:text-[#E3C58A] transition">&rsaquo; Programme 6 heures</a></li>
          <li><a href="/#venue" class="hover:text-[#E3C58A] transition">&rsaquo; Krystal Palace, Douala</a></li>
          <li><a href="/#sponsors" class="hover:text-[#E3C58A] transition">&rsaquo; Partenaires &amp; Sponsors</a></li>
        </ul>
      </div>

      <div>
        <h4 class="text-xs font-raleway font-bold uppercase tracking-wider text-white pb-3 mb-4 border-b-2 border-[#B8862B]">Billetterie &amp; Légal</h4>
        <ul class="space-y-2.5 text-xs text-[#CBD5E1]">
          <li><a href="/billets/acheter/" class="hover:text-[#E3C58A] transition">&rsaquo; Réserver un Pass</a></li>
          <li><a href="/rejoindre/" class="hover:text-[#E3C58A] transition">&rsaquo; Rejoindre AJIR (Adhésion)</a></li>
          <li><a href="/billets/retrouver/" class="hover:text-[#E3C58A] transition">&rsaquo; Retrouver mon billet PDF</a></li>
          <li><a href="/prelancement/" class="hover:text-[#E3C58A] transition">&rsaquo; Compte à rebours pré-lancement</a></li>
          <li><a href="/cgv/" class="hover:text-[#E3C58A] transition">&rsaquo; Conditions Générales de Vente</a></li>
          <li><a href="/mentions-legales/" class="hover:text-[#E3C58A] transition">&rsaquo; Mentions légales</a></li>
        </ul>
      </div>

      <div>
        <h4 class="text-xs font-raleway font-bold uppercase tracking-wider text-white pb-3 mb-4 border-b-2 border-[#B8862B]">Contact &amp; Organisation</h4>
        <p class="text-xs text-[#CBD5E1] leading-relaxed mb-4">
          ${escapeHtml(EVENT_META.venueDetail)}<br>
          ${escapeHtml(EVENT_META.city)}<br>
          <strong class="text-white">Tél. :</strong> ${escapeHtml(supportPhone)}<br>
          <strong class="text-white">E-mail :</strong> ${escapeHtml(supportEmail)}
        </p>
        <a href="/backoffice/login/" class="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-[#B8862B] text-white hover:text-[#0E2436] text-xs font-semibold transition">
          ${lucideIcon("lock", 14)}
          <span>Espace Back-Office &amp; Scan QR</span>
        </a>
      </div>
    </div>
    <div class="bg-[#0E2436] border-t border-white/10 py-5 text-center text-xs text-[#CBD5E1] px-4">
      &copy; 2026–2027 <strong class="text-white">AJIR Cameroun</strong> — ${escapeHtml(
        EVENT_META.fullName
      )} · <span class="text-[#E3C58A] font-semibold">${escapeHtml(EVENT_META.signatureFr)}</span> · Tous droits réservés.
    </div>
  </footer>

  ${
    showAi
      ? `<div
    id="ajir-ai-assistant-root"
    data-site-name="AJIR Cameroun"
    data-api-endpoint="/api/ai-assistant"
    data-primary-action-label="Réserver mon Pass"
    data-primary-action-url="/billets/acheter/"
    data-initial-mode="pill"
  ></div>
  <script src="/js/ai-assistant.js" defer></script>`
      : ""
  }

  <script${options.cspNonce ? ` nonce="${escapeHtml(options.cspNonce)}"` : ""}>
    (function () {
      var btn = document.getElementById("ajir-mobile-menu-btn");
      var drawer = document.getElementById("ajir-mobile-drawer");
      if (!btn || !drawer) return;
      btn.addEventListener("click", function () {
        var isHidden = drawer.classList.contains("hidden");
        drawer.classList.toggle("hidden", !isHidden);
        btn.setAttribute("aria-expanded", isHidden ? "true" : "false");
      });
      drawer.querySelectorAll("a").forEach(function (a) {
        a.addEventListener("click", function () {
          drawer.classList.add("hidden");
          btn.setAttribute("aria-expanded", "false");
        });
      });
    })();
  </script>
  ${options.extraScripts ?? ""}
</body>
</html>`;
}

export function renderMinimalLayout(options: MinimalLayoutOptions): string {
  const flashHtml = renderFlashHtml(options.flash);
  const csrf = escapeHtml(options.csrfToken ?? "");
  const isDark = Boolean(options.darkSurface);
  const bodyCls = options.bodyClass
    ? escapeHtml(options.bodyClass)
    : isDark
      ? "min-h-screen flex flex-col bg-[#0E2436] text-white antialiased selection:bg-[#B8862B]/25"
      : "min-h-screen flex flex-col bg-[#FAF7F0] text-[#1C2833] antialiased selection:bg-[#B8862B]/20";

  const footerCls = isDark
    ? "border-t border-white/10 bg-[#091926] text-[#CBD5E1]"
    : "border-t border-[#E2DACB] bg-white text-[#56626E]";

  return `<!DOCTYPE html>
<html lang="fr" data-theme="ajircam">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(options.title)}</title>
  ${options.description ? `<meta name="description" content="${escapeHtml(options.description)}">` : ""}
  <meta name="csrf-token" content="${csrf}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="icon" type="image/png" href="/img/brand/ajir-icon.png">
  <link rel="apple-touch-icon" href="/img/brand/ajir-icon.png">
  ${GOOGLE_FONTS_LINK}
  <link rel="stylesheet" href="/css/app.css">
  ${options.extraHead ?? ""}
</head>
<body class="${bodyCls}">
  <main class="flex-1">
    ${flashHtml ? `<div class="max-w-4xl mx-auto px-4 pt-4 space-y-2">${flashHtml}</div>` : ""}
    ${options.content}
  </main>
  <footer class="${footerCls} py-4 text-center text-xs px-4">
    <span class="font-semibold">${escapeHtml(EVENT_META.brandName)}</span> ·
    <span>${escapeHtml(EVENT_META.date)}</span> ·
    <span class="font-raleway font-bold ${isDark ? "text-[#E3C58A]" : "text-[#85601A]"}">${escapeHtml(
      EVENT_META.signatureFr
    )}</span>
  </footer>
  ${options.extraScripts ?? ""}
</body>
</html>`;
}

export function renderBackofficeLayout(options: BackofficeLayoutOptions): string {
  const flashHtml = renderFlashHtml(options.flash);
  const csrf = escapeHtml(options.csrfToken ?? "");
  const notifications = options.notifications ?? [];
  const fullName =
    `${options.user.first_name} ${options.user.last_name}`.trim() || options.user.username;
  const initials = getInitials(fullName);
  const roleLabel = ROLE_LABELS[options.user.role] ?? options.user.role;

  const pilotageLinks: Array<{
    key: BackofficeLayoutOptions["activePage"];
    href: string;
    label: string;
    icon: Parameters<typeof lucideIcon>[0];
    badge?: string;
    badgeCls?: string;
  }> = [
    {
      key: "dashboard",
      href: "/backoffice/",
      label: "Supervision & Finance",
      icon: "bar-chart-3",
      badge: "LIVE",
      badgeCls: "bg-[#EAF3EE] text-[#2B6A4C]",
    },
    {
      key: "participants",
      href: "/backoffice/participants/",
      label: "Base 400 & Invitations",
      icon: "users",
      badge: "400",
      badgeCls: "bg-[#F6F1E7] border border-[#E2DACB] text-[#14324A]",
    },
    {
      key: "memberships",
      href: "/backoffice/adhesions/",
      label: "Adhésions AJIR",
      icon: "award",
      badge: "AJIR",
      badgeCls: "bg-[#FBF4E4] border border-[#E3C58A] text-[#85601A]",
    },
    {
      key: "offers",
      href: "/backoffice/offres/",
      label: "Grille & Packages",
      icon: "ticket",
    },
    {
      key: "config",
      href: "/backoffice/config/",
      label: "Tarifs, Promos & Audit",
      icon: "settings",
    },
    {
      key: "help_faq",
      href: "/backoffice/aide/",
      label: "Guide & FAQ",
      icon: "info",
    },
  ];

  const notifItemsHtml =
    notifications.length > 0
      ? notifications
          .map((n) => {
            const iconBoxCls =
              n.type === "success"
                ? "bg-[#EAF3EE] text-[#2B6A4C]"
                : n.type === "error"
                  ? "bg-[#FDECEC] text-[#B3261E]"
                  : "bg-[#F6F1E7] text-[#14324A]";
            const iconName: Parameters<typeof lucideIcon>[0] =
              n.type === "success"
                ? "check"
                : n.type === "error"
                  ? "x"
                  : "info";
            return `<a href="${escapeHtml(n.link)}" class="block px-4 py-3 hover:bg-[#FAF7F0] transition group">
  <div class="flex items-start gap-3">
    <div class="w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${iconBoxCls}">
      ${lucideIcon(iconName, 16)}
    </div>
    <div class="flex-1 min-w-0">
      <div class="flex items-center justify-between gap-1 mb-0.5">
        <p class="text-xs font-semibold text-[#14324A] truncate group-hover:text-[#85601A] transition">
          ${escapeHtml(n.title)}
        </p>
        <span class="text-[10px] text-[#56626E] shrink-0 whitespace-nowrap">
          ${escapeHtml(formatDoualaDateTime(n.time))}
        </span>
      </div>
      <p class="text-[12px] text-[#56626E] leading-snug line-clamp-2">
        ${escapeHtml(n.message)}
      </p>
    </div>
  </div>
</a>`;
          })
          .join("")
      : `<div class="px-4 py-8 text-center text-xs text-[#56626E]">
  Aucune nouvelle notification pour le moment.
</div>`;

  return `<!DOCTYPE html>
<html lang="fr" data-theme="ajircam">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(options.title)}</title>
  <meta name="csrf-token" content="${csrf}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="icon" type="image/png" href="/img/brand/ajir-icon.png">
  <link rel="apple-touch-icon" href="/img/brand/ajir-icon.png">
  ${GOOGLE_FONTS_LINK}
  <link rel="stylesheet" href="/css/app.css">
  <script src="/js/htmx.min.js" defer></script>
  ${options.activePage === "dashboard" ? '<script src="/js/apexcharts.min.js" defer></script>' : ""}
  ${options.extraHead ?? ""}
</head>
<body class="tailadmin-shell min-h-screen bg-[#FAF7F0] text-[#1C2833] antialiased selection:bg-[#B8862B]/20">
  <!-- Mobile Drawer Backdrop -->
  <div id="bo-sidebar-backdrop" class="hidden fixed inset-0 z-40 bg-[#0E2436]/60 backdrop-blur-xs lg:hidden"></div>

  <!-- Fixed 268px TailAdmin Sidebar (Desktop fixed, Mobile slide-in drawer) -->
  <aside
    id="bo-sidebar"
    aria-label="Menu Back-Office"
    class="fixed inset-y-0 left-0 z-50 w-[268px] -translate-x-full lg:translate-x-0 transition-transform duration-200 ease-out bg-white border-r border-[#E2DACB] flex flex-col justify-between overflow-y-auto"
  >
    <div>
      <!-- Brand Header -->
      <div class="h-[68px] px-5 flex items-center justify-between gap-2 border-b border-[#EDE7DA]">
        <a href="/backoffice/" class="inline-flex flex-col items-start leading-none min-w-0" aria-label="AJIR Cameroun — Back-Office">
          <img src="/img/brand/ajir-logo-light.png" alt="AJIR" class="h-6 w-auto object-contain">
          <span class="mt-0.5 text-[9.5px] font-brand font-bold tracking-[0.2em] text-[#85601A] uppercase leading-none truncate">
            CAMEROUN · 2027
          </span>
        </a>
        <button
          type="button"
          id="bo-sidebar-close-btn"
          class="lg:hidden w-8 h-8 rounded-lg text-[#56626E] hover:bg-[#F6F1E7] hover:text-[#14324A] flex items-center justify-center cursor-pointer transition"
          aria-label="Fermer le menu"
        >
          ${lucideIcon("x", 18)}
        </button>
      </div>

      <!-- Navigation Groups -->
      <div class="px-4 py-5 space-y-6">
        <div>
          <div class="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#56626E]">Pilotage</div>
          <nav class="space-y-1 text-[13.5px]" aria-label="Pilotage">
            ${pilotageLinks
              .map((link) => {
                const isActive = options.activePage === link.key;
                const linkCls = isActive
                  ? "bg-[#F6F1E7] text-[#85601A] font-semibold shadow-2xs"
                  : "text-[#1C2833] font-medium hover:bg-[#FAF7F0] hover:text-[#14324A]";
                const badgeHtml = link.badge
                  ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      link.badgeCls ?? "bg-[#F6F1E7] text-[#14324A]"
                    }">${escapeHtml(link.badge)}</span>`
                  : "";
                return `<a href="${link.href}" class="flex items-center justify-between px-3 py-2.5 rounded-xl transition ${linkCls}">
              <span class="flex items-center gap-3 min-w-0">
                ${lucideIcon(link.icon, 18, "shrink-0")}
                <span class="truncate">${escapeHtml(link.label)}</span>
              </span>
              ${badgeHtml}
            </a>`;
              })
              .join("")}
          </nav>
        </div>

        <div>
          <div class="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#56626E]">Opérations &amp; Exports</div>
          <nav class="space-y-1 text-[13.5px]" aria-label="Opérations et exports">
            <a href="/checkin/" class="flex items-center justify-between px-3 py-2.5 rounded-xl text-[#1C2833] font-medium hover:bg-[#FAF7F0] hover:text-[#14324A] transition">
              <span class="flex items-center gap-3">
                ${lucideIcon("qr-code", 18, "text-[#85601A] shrink-0")}
                <span>Scanner QR Jour J</span>
              </span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#EAF3EE] text-[#2B6A4C]">PWA</span>
            </a>
            <a href="/backoffice/exports/excel/" class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-[#1C2833] font-medium hover:bg-[#FAF7F0] hover:text-[#14324A] transition">
              ${lucideIcon("file-spreadsheet", 18, "text-[#56626E] shrink-0")}
              <span>Export Excel Finance</span>
            </a>
            <a href="/backoffice/exports/csv/" class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-[#1C2833] font-medium hover:bg-[#FAF7F0] hover:text-[#14324A] transition">
              ${lucideIcon("download", 18, "text-[#56626E] shrink-0")}
              <span>Export CSV Participants</span>
            </a>
            <a href="/backoffice/adhesions/export.csv" class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-[#1C2833] font-medium hover:bg-[#FAF7F0] hover:text-[#14324A] transition">
              ${lucideIcon("download", 18, "text-[#85601A] shrink-0")}
              <span>Export CSV Adhésions</span>
            </a>
            <a href="/rejoindre/" target="_blank" rel="noopener" class="flex items-center justify-between px-3 py-2.5 rounded-xl text-[#1C2833] font-medium hover:bg-[#FAF7F0] hover:text-[#14324A] transition">
              <span class="flex items-center gap-3">
                ${lucideIcon("external-link", 18, "text-[#85601A] shrink-0")}
                <span>Formulaire Adhésion</span>
              </span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FBF4E4] border border-[#E3C58A] text-[#85601A]">LIEN</span>
            </a>
            <a href="/backoffice/exports/secours-pdf/" class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-[#1C2833] font-medium hover:bg-[#FAF7F0] hover:text-[#14324A] transition">
              ${lucideIcon("file-text", 18, "text-[#56626E] shrink-0")}
              <span>Liste Secours PDF</span>
            </a>
            <a href="/backoffice/apercu-email/" target="_blank" rel="noopener" class="flex items-center justify-between px-3 py-2.5 rounded-xl text-[#1C2833] font-medium hover:bg-[#FAF7F0] hover:text-[#14324A] transition">
              <span class="flex items-center gap-3">
                ${lucideIcon("mail", 18, "text-[#85601A] shrink-0")}
                <span>Aperçu Email Billet</span>
              </span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F6F1E7] border border-[#E2DACB] text-[#14324A]">HTML</span>
            </a>
          </nav>
        </div>

        <div>
          <div class="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#56626E]">Compte</div>
          <nav class="space-y-1 text-[13.5px]" aria-label="Compte">
            <a href="/backoffice/profil/" class="flex items-center justify-between px-3 py-2.5 rounded-xl transition ${
              options.activePage === "profile"
                ? "bg-[#F6F1E7] text-[#85601A] font-semibold shadow-2xs"
                : "text-[#1C2833] font-medium hover:bg-[#FAF7F0] hover:text-[#14324A]"
            }">
              <span class="flex items-center gap-3">
                ${lucideIcon("user", 18, "shrink-0")}
                <span>Profil &amp; Sécurité 2FA</span>
              </span>
              ${
                options.user.is_2fa_enabled
                  ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#EAF3EE] text-[#2B6A4C]">ON</span>'
                  : ""
              }
            </a>
          </nav>
        </div>
      </div>
    </div>

    <!-- Bottom Deep-Navy Landing Theme Card -->
    <div class="p-4">
      <div class="rounded-2xl bg-gradient-to-br from-[#0E2436] to-[#14324A] text-white p-4 text-center space-y-2.5 shadow-sm">
        <div class="text-xs font-brand font-bold uppercase tracking-wider text-[#E3C58A]">Conférence AJIR 2027</div>
        <p class="text-[11px] text-[#E7ECF2]/90 leading-relaxed">
          ${escapeHtml(EVENT_META.date)} · ${escapeHtml(EVENT_META.venue)}<br>
          Gel des listes : ${escapeHtml(EVENT_META.freezeDate)}
        </p>
        <a href="/" class="block w-full py-2 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-brand font-bold transition shadow-xs">
          Voir la billetterie publique
        </a>
      </div>
    </div>
  </aside>

  <!-- Main Content Column -->
  <div class="lg:pl-[268px] min-h-screen flex flex-col min-w-0">
    <!-- Sticky 68px White Topbar -->
    <header class="h-[68px] bg-white/95 backdrop-blur-md border-b border-[#E2DACB] px-4 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-30">
      <div class="flex items-center gap-3 flex-1 min-w-0">
        <button
          type="button"
          id="bo-mobile-menu-btn"
          class="lg:hidden w-10 h-10 rounded-xl border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] text-[#14324A] flex items-center justify-center shrink-0 cursor-pointer transition"
          aria-label="Ouvrir le menu"
          aria-expanded="false"
          aria-controls="bo-sidebar"
        >
          ${lucideIcon("menu", 20)}
        </button>

        <!-- Global Search Input (Ctrl+K) -->
        <form action="/backoffice/participants/" method="get" class="flex-1 max-w-md min-w-0">
          <label for="bo-global-search" class="sr-only">Rechercher un participant, code billet ou e-mail</label>
          <div class="relative flex items-center">
            <span class="text-[#56626E] absolute left-3.5 pointer-events-none flex items-center">
              ${lucideIcon("search", 16)}
            </span>
            <input
              id="bo-global-search"
              type="search"
              name="q"
              value="${escapeHtml(options.searchQuery ?? "")}"
              placeholder="Rechercher un participant, code billet ou e-mail..."
              class="w-full h-10 pl-10 pr-14 rounded-xl bg-[#F6F1E7] border border-[#E2DACB] text-sm text-[#1C2833] placeholder-[#56626E] focus:bg-white focus:outline-none focus:border-[#B8862B] focus:ring-2 focus:ring-[#B8862B]/20 transition"
            >
            <span class="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md border border-[#E2DACB] bg-white text-[10px] font-semibold text-[#56626E] absolute right-2.5 pointer-events-none">Ctrl+K</span>
          </div>
        </form>
      </div>

      <!-- Right User Controls -->
      <div class="flex items-center gap-2.5 shrink-0">
        <a
          href="/backoffice/config/"
          title="Journal d'audit"
          class="hidden sm:flex relative w-10 h-10 rounded-full border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] items-center justify-center text-[#56626E] hover:text-[#14324A] transition"
        >
          ${lucideIcon("shield-check", 18)}
          <span class="w-2 h-2 rounded-full bg-[#B8862B] absolute top-2 right-2"></span>
        </a>

        <!-- Interactive Notification Bell Popover -->
        <div class="relative" id="notif-wrapper">
          <button
            id="notif-bell-btn"
            type="button"
            title="Centre de notifications"
            aria-expanded="false"
            aria-controls="notif-dropdown"
            class="relative w-10 h-10 rounded-full border border-[#E2DACB] bg-white hover:bg-[#F6F1E7] flex items-center justify-center text-[#56626E] hover:text-[#14324A] transition cursor-pointer focus:outline-none"
          >
            ${lucideIcon("bell", 18)}
            ${
              notifications.length > 0
                ? `<span id="notif-badge" class="w-4 h-4 rounded-full bg-[#B8862B] text-[#0E2436] text-[9px] font-bold absolute -top-1 -right-1 flex items-center justify-center border-2 border-white shadow-xs">
                  ${notifications.length}
                </span>`
                : ""
            }
          </button>

          <!-- Backdrop for notification popover on mobile/small screens -->
          <div id="notif-backdrop" class="hidden fixed inset-0 z-40"></div>

          <!-- Dropdown Popover Menu -->
          <div
            id="notif-dropdown"
            class="hidden absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-2xl shadow-xl border border-[#E2DACB] py-2 z-50 divide-y divide-[#EDE7DA]"
          >
            <div class="px-4 py-3 flex items-center justify-between">
              <div class="flex items-center gap-2">
                <span class="text-sm font-brand font-bold text-[#14324A]">Notifications</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F6F1E7] text-[#85601A]">
                  ${notifications.length} récentes
                </span>
              </div>
              <button type="button" id="notif-clear-btn" class="text-[11px] font-semibold text-[#56626E] hover:text-[#85601A] transition cursor-pointer">
                Marquer comme lu
              </button>
            </div>

            <div class="max-h-[380px] overflow-y-auto divide-y divide-[#EDE7DA]" id="notif-list">
              ${notifItemsHtml}
            </div>

            <div class="px-4 py-2.5 bg-[#FAF7F0] text-center">
              <a href="/backoffice/config/" class="text-xs font-semibold text-[#14324A] hover:text-[#85601A] transition inline-flex items-center gap-1.5">
                Voir tout le journal d'audit &amp; sécurité &rarr;
              </a>
            </div>
          </div>
        </div>

        <!-- User Role & Initials Pill -->
        <a href="/backoffice/profil/" class="flex items-center gap-2.5 pl-1 pr-2.5 py-1 rounded-full hover:bg-[#F6F1E7] transition">
          <span class="w-9 h-9 rounded-full bg-[#14324A] text-white font-bold text-xs flex items-center justify-center border-2 border-[#E3C58A] shrink-0">
            ${escapeHtml(initials)}
          </span>
          <div class="hidden sm:block text-left leading-tight">
            <div class="text-sm font-semibold text-[#14324A]">${escapeHtml(fullName)}</div>
            <div class="text-[11px] text-[#56626E]">${escapeHtml(roleLabel)}</div>
          </div>
        </a>

        <!-- Secure Logout POST Form with CSRF -->
        <form method="post" action="/backoffice/logout/" class="m-0">
          <input type="hidden" name="_csrf" value="${csrf}">
          <button
            type="submit"
            title="Déconnexion"
            class="inline-flex items-center justify-center h-8 rounded-full px-3.5 border border-[#E2DACB] bg-white hover:bg-[#FDECEC] hover:text-[#B3261E] hover:border-[#F5C2C0] text-[#56626E] text-xs font-semibold cursor-pointer transition"
          >
            Quitter
          </button>
        </form>
      </div>
    </header>

    <main class="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-6">
      ${flashHtml ? `<div class="space-y-2">${flashHtml}</div>` : ""}
      ${options.content}
    </main>
  </div>

  <script${options.cspNonce ? ` nonce="${escapeHtml(options.cspNonce)}"` : ""}>
    document.addEventListener('DOMContentLoaded', function () {
      // Declarative CSP-safe visibility toggles
      document.querySelectorAll('[data-toggle-target]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var targetId = btn.getAttribute('data-toggle-target');
          if (!targetId) return;
          var target = document.getElementById(targetId);
          if (target) target.classList.toggle('hidden');
        });
      });

      // Mobile sidebar drawer
      var sidebar = document.getElementById('bo-sidebar');
      var sidebarBackdrop = document.getElementById('bo-sidebar-backdrop');
      var openMenuBtn = document.getElementById('bo-mobile-menu-btn');
      var closeMenuBtn = document.getElementById('bo-sidebar-close-btn');

      function setSidebarOpen(open) {
        if (!sidebar || !sidebarBackdrop) return;
        if (open) {
          sidebar.classList.remove('-translate-x-full');
          sidebar.classList.add('translate-x-0');
          sidebarBackdrop.classList.remove('hidden');
          if (openMenuBtn) openMenuBtn.setAttribute('aria-expanded', 'true');
        } else {
          sidebar.classList.add('-translate-x-full');
          sidebar.classList.remove('translate-x-0');
          sidebarBackdrop.classList.add('hidden');
          if (openMenuBtn) openMenuBtn.setAttribute('aria-expanded', 'false');
        }
      }

      if (openMenuBtn) {
        openMenuBtn.addEventListener('click', function () { setSidebarOpen(true); });
      }
      if (closeMenuBtn) {
        closeMenuBtn.addEventListener('click', function () { setSidebarOpen(false); });
      }
      if (sidebarBackdrop) {
        sidebarBackdrop.addEventListener('click', function () { setSidebarOpen(false); });
      }

      // Ctrl+K / Cmd+K search focus
      var searchInput = document.getElementById('bo-global-search');
      document.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
          if (searchInput) {
            e.preventDefault();
            searchInput.focus();
            searchInput.select();
          }
        }
      });

      // Notification Bell Dropdown (null-safe even when 0 notifications)
      var bellBtn = document.getElementById('notif-bell-btn');
      var dropdown = document.getElementById('notif-dropdown');
      var notifBackdrop = document.getElementById('notif-backdrop');
      var badge = document.getElementById('notif-badge');
      var clearBtn = document.getElementById('notif-clear-btn');
      var wrapper = document.getElementById('notif-wrapper');

      function setNotifOpen(open) {
        if (!dropdown || !bellBtn) return;
        dropdown.classList.toggle('hidden', !open);
        if (notifBackdrop) notifBackdrop.classList.toggle('hidden', !open);
        bellBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      }

      if (bellBtn && dropdown) {
        bellBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          setNotifOpen(dropdown.classList.contains('hidden'));
        });

        if (clearBtn) {
          clearBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (badge) badge.style.display = 'none';
          });
        }

        if (notifBackdrop) {
          notifBackdrop.addEventListener('click', function () {
            setNotifOpen(false);
          });
        }

        document.addEventListener('click', function (e) {
          if (wrapper && !wrapper.contains(e.target)) {
            setNotifOpen(false);
          }
        });

        document.addEventListener('keydown', function (e) {
          if (e.key === 'Escape') {
            setNotifOpen(false);
            setSidebarOpen(false);
          }
        });
      }
    });
  </script>
  ${options.extraScripts ?? ""}
</body>
</html>`;
}
