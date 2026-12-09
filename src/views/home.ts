/**
 * Public HTML views for AJIR Cameroun 2027:
 * - renderHomePage: 1:1 port of platform/templates/core/home.html styled strictly
 *   with AJIR Charte Graphique v1.0 (#0E2436 / #14324A / #B8862B / #F6F1E7, Lora + Source Sans 3).
 *   Zero remaining seat leaks (boolean availability only), zero forbidden words, zero emojis.
 * - renderPrelaunchPage: 1:1 port of platform/templates/core/coming_soon.html in AJIR colors.
 * - renderLegalPage: 1:1 port of platform/templates/core/cgv.html & mentions_legales.html in AJIR colors.
 */
import {
  AJIR_GRADES,
  AJIR_LEVERS,
  CORPORATE_PROSPECTS,
  ENTERPRISE_TIERS,
  EVENT_META,
  FAQS,
  INSTITUTIONAL_PARTNERS,
  PAYMENT_METHODS,
  POLES,
  SCHEDULE_ITEMS,
  SPEAKERS,
} from "../data/event";
import { lucideIcon } from "../lib/brand";
import { escapeHtml, formatFcfa } from "../lib/format";
import type {
  FlashMessage,
  PublicCategoryAvailability,
  SiteConfigRecord,
} from "../types";

export interface HomePageParams {
  categories: PublicCategoryAvailability[];
  siteConfig: SiteConfigRecord;
  csrfToken: string;
  flash?: FlashMessage | null;
  turnstileSiteKey?: string;
  formValues?: {
    firstName?: string;
    lastName?: string;
    email?: string;
    organization?: string;
    topic?: string;
    message?: string;
  };
}

export interface PrelaunchPageParams {
  siteConfig: SiteConfigRecord;
  csrfToken: string;
  turnstileSiteKey?: string;
  formValues?: {
    firstName?: string;
    lastName?: string;
    email?: string;
    preferredCategory?: string;
  };
}

export interface LegalPageParams {
  page: "cgv" | "mentions-legales";
  siteConfig: SiteConfigRecord;
}

const GOOGLE_FONTS_LINK =
  '<link rel="preconnect" href="https://fonts.googleapis.com">' +
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link href="https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,600;0,700;1,400&family=Source+Sans+3:wght@400;600;700&display=swap" rel="stylesheet">';

const PILLAR_DETAILS: ReadonlyArray<{
  num: string;
  title: string;
  summary: string;
  icon: Parameters<typeof lucideIcon>[0];
}> = [
  {
    num: "01",
    title: "Capital",
    summary:
      "Comprendre l'épargne structurée, les prêts d'honneur (prêts personnels sans intérêt fondés sur la confiance) et les Sociétés de Gestion et d'Intermédiation (SGI — intermédiaires financiers agréés) avec maîtrise des risques.",
    icon: "credit-card",
  },
  {
    num: "02",
    title: "Savoir & Compétences",
    summary:
      "Acquérir les méthodes de gestion financière, de structuration d'entreprise et de présentation de projet (pitch) avant d'engager des ressources personnelles ou collectives.",
    icon: "graduation-cap",
  },
  {
    num: "03",
    title: "Réseau",
    summary:
      "Connecter directement les jeunes de 18 à 40 ans (Cameroun et diaspora) avec les dirigeants d'entreprises, les incubateurs universitaires et les institutions publiques.",
    icon: "users",
  },
];

function getGradeBadgeClasses(grade: 1 | 2 | 3 | 4): { label: string; cls: string } {
  switch (grade) {
    case 1:
      return {
        label: "GRADE 1 · ÉVEIL",
        cls: "bg-[#F6F1E7] text-[#85601A] border border-[#E3C58A]",
      };
    case 2:
      return {
        label: "GRADE 2 · BÂTISSEUR",
        cls: "bg-[#14324A] text-white border border-[#14324A]",
      };
    case 3:
      return {
        label: "GRADE 3 · INVESTISSEUR",
        cls: "bg-[#2B6A4C] text-white border border-[#2B6A4C]",
      };
    case 4:
      return {
        label: "GRADE 4 · LEADER",
        cls: "bg-[#0E2436] text-[#E3C58A] border border-[#B8862B]",
      };
  }
}

function renderBooleanStatusBadge(
  cat: PublicCategoryAvailability | undefined,
  siteConfig: SiteConfigRecord
): string {
  if (siteConfig.lists_frozen) {
    return '<span class="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-bold bg-[#FBF4E4] border border-[#E3C58A] text-[#85601A]">Listes gelées</span>';
  }
  if (!siteConfig.sales_open) {
    return '<span class="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-bold bg-[#FBF4E4] border border-[#E3C58A] text-[#85601A]">Ventes suspendues</span>';
  }
  if (cat && cat.available && !cat.sold_out) {
    return `<span class="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-bold bg-[#EAF3EE] border border-[#BBD6C6] text-[#2B6A4C]">${lucideIcon("check", 13)}<span>Disponible</span></span>`;
  }
  return `<span class="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-bold bg-[#FDECEC] border border-[#F5C2C0] text-[#B3261E]">${lucideIcon("x", 13)}<span>Complet</span></span>`;
}

function renderHomeFlashHtml(flash: FlashMessage | null | undefined): string {
  if (!flash || !flash.text) return "";
  const clsMap: Record<FlashMessage["kind"], string> = {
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
  return `<div class="rounded-xl border px-5 py-4 text-sm font-semibold flex items-start gap-3 shadow-xs ${clsMap[flash.kind]}" role="${role}">
  <span class="shrink-0 mt-0.5">${lucideIcon(iconMap[flash.kind], 18)}</span>
  <span>${escapeHtml(flash.text)}</span>
</div>`;
}

export function renderHomePage(params: HomePageParams): string {
  const { categories, siteConfig, csrfToken, flash, turnstileSiteKey, formValues } = params;
  const csrf = escapeHtml(csrfToken);
  const supportEmail = siteConfig.support_email || EVENT_META.defaultSupportEmail;
  const supportPhone = siteConfig.support_phone || EVENT_META.defaultSupportPhone;
  const salesOpen = Boolean(siteConfig.sales_open) && !Boolean(siteConfig.lists_frozen);

  const univCat = categories.find((c) => c.code === "UNIVERSITE");
  const gpCat = categories.find((c) => c.code === "GRAND_PUBLIC");
  const univCanBuy = salesOpen && Boolean(univCat && univCat.available && !univCat.sold_out);
  const gpCanBuy = salesOpen && Boolean(gpCat && gpCat.available && !gpCat.sold_out);

  const flashBannerHtml = renderHomeFlashHtml(flash);
  const turnstileScriptHead = turnstileSiteKey
    ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>'
    : "";
  const turnstileWidget = turnstileSiteKey
    ? `<div class="cf-turnstile" data-sitekey="${escapeHtml(turnstileSiteKey)}"></div>`
    : "";

  const pillarsHtml = PILLAR_DETAILS.map(
    (p) => `<article class="bg-white rounded-xl border border-[#E2DACB] p-6 shadow-xs flex flex-col gap-3">
  <div class="flex items-center justify-between">
    <span class="inline-flex items-center justify-center px-3 py-1 rounded-full bg-[#F6F1E7] border border-[#E3C58A] text-xs font-bold text-[#85601A]">${escapeHtml(
      p.num
    )}</span>
    <span class="text-[#14324A]">${lucideIcon(p.icon, 20)}</span>
  </div>
  <h3 class="font-raleway font-bold text-lg text-[#14324A]">${escapeHtml(p.title)}</h3>
  <p class="text-sm text-[#56626E] leading-relaxed">${escapeHtml(p.summary)}</p>
</article>`
  ).join("");

  const leversCompactHtml = AJIR_LEVERS.map(
    (lv) => `<div class="bg-white rounded-lg border border-[#E2DACB] p-5 shadow-xs flex items-start gap-3.5">
  <span class="w-9 h-9 rounded-full bg-[#B8862B] text-[#0E2436] font-raleway font-extrabold text-xs flex items-center justify-center shrink-0">${escapeHtml(
    lv.num
  )}</span>
  <div>
    <h4 class="font-raleway font-bold text-base text-[#14324A]">${escapeHtml(lv.name)}</h4>
    <p class="text-xs sm:text-sm text-[#56626E] mt-1 leading-relaxed">${escapeHtml(lv.desc)}</p>
  </div>
</div>`
  ).join("");

  const gradesHtml = AJIR_GRADES.map((g) => {
    const badge = getGradeBadgeClasses(g.grade);
    return `<article class="bg-white rounded-xl border border-[#E2DACB] p-5 shadow-xs flex flex-col gap-3 h-full">
  <div>
    <span class="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-bold tracking-wider uppercase ${badge.cls}">
      ${escapeHtml(badge.label)}
    </span>
  </div>
  <h4 class="font-raleway font-bold text-base text-[#14324A]">${escapeHtml(g.title)}</h4>
  <p class="text-xs sm:text-sm text-[#56626E] leading-relaxed">${escapeHtml(g.summary)}</p>
</article>`;
  }).join("");

  const speakersHtml = SPEAKERS.map(
    (sp) => `<article class="te-speaker-card h-[340px] shadow-md group border border-[#E2DACB] bg-[#0E2436]">
  <img src="${escapeHtml(sp.photo)}" alt="${escapeHtml(
      sp.name
    )}" class="w-full h-full object-cover object-top transition duration-500 group-hover:scale-105" loading="lazy">
  <div class="absolute inset-0 bg-gradient-to-t from-[#0E2436]/85 via-[#0E2436]/15 to-transparent pointer-events-none"></div>
  <span class="absolute top-3.5 left-3.5 px-3 py-1 rounded-full bg-[#0E2436]/85 backdrop-blur-sm border border-white/20 text-[10px] font-raleway font-bold uppercase tracking-wider text-white shadow-sm">
    ${escapeHtml(sp.tag)}
  </span>
  <div class="te-speaker-details">
    <h3 class="font-raleway font-semibold text-lg text-white leading-snug">${escapeHtml(sp.name)}</h3>
    <p class="text-xs italic text-[#E7ECF2] mt-1">${escapeHtml(sp.role)}</p>
    <div class="mt-2.5 pt-2 border-t border-white/15 text-[11px] font-semibold text-[#E3C58A]">
      ${escapeHtml(sp.pillar)}
    </div>
  </div>
</article>`
  ).join("");

  const scheduleHtml = SCHEDULE_ITEMS.map(
    (item) => `<div class="schedule-row grid grid-cols-1 md:grid-cols-12 gap-4 py-5 px-4 hover:bg-white transition duration-200 items-start" data-period="${escapeHtml(
      item.period
    )}">
  <div class="md:col-span-3 flex md:flex-col items-center md:items-start gap-2 pt-1">
    <time class="font-raleway font-bold text-sm text-[#14324A]">${escapeHtml(item.time)}</time>
    <span class="px-2.5 py-0.5 rounded-full bg-[#FAF7F0] border border-[#E3C58A] text-[#85601A] text-[11px] font-bold">
      ${escapeHtml(item.duration)}
    </span>
  </div>
  <div class="md:col-span-9 flex items-start gap-4">
    ${
      item.avatar
        ? `<img src="${escapeHtml(item.avatar)}" alt="${escapeHtml(
            item.speaker
          )}" class="w-14 h-14 rounded-full object-cover object-top shrink-0 shadow-sm border-2 border-white" loading="lazy">`
        : `<div class="w-14 h-14 rounded-full bg-[#14324A] text-white flex flex-col items-center justify-center shrink-0 shadow-sm border-2 border-white">
            <span class="text-[10px] uppercase tracking-wider text-[#E3C58A] leading-none">Seq</span>
            <span class="font-raleway font-extrabold text-base leading-tight">${escapeHtml(item.step)}</span>
          </div>`
    }
    <div>
      <h4 class="font-raleway font-bold text-base sm:text-lg text-[#14324A] leading-snug">
        ${escapeHtml(item.title)}
      </h4>
      <div class="text-xs font-semibold text-[#85601A] mt-0.5">${escapeHtml(item.speaker)}</div>
      <p class="text-sm italic text-[#1C2833] mt-1.5 leading-relaxed">${escapeHtml(item.desc)}</p>
    </div>
  </div>
</div>`
  ).join("");

  const leversTabHtml = AJIR_LEVERS.map(
    (lv) => `<div class="bg-white rounded-lg border border-[#E2DACB] p-6 shadow-sm hover:border-[#B8862B] transition">
  <div class="w-10 h-10 rounded-full bg-[#B8862B] text-[#0E2436] font-raleway font-extrabold text-sm flex items-center justify-center mb-4">
    ${escapeHtml(lv.num)}
  </div>
  <h4 class="font-raleway font-bold text-lg text-[#14324A] mb-2">${escapeHtml(lv.name)}</h4>
  <p class="text-sm text-[#1C2833] leading-relaxed">${escapeHtml(lv.desc)}</p>
</div>`
  ).join("");

  const partnersHtml = INSTITUTIONAL_PARTNERS.map(
    (partner) => `<div class="te-sponsor-tile h-40 px-5 py-4 flex flex-col items-center justify-center text-center">
  <div class="te-sponsor-inner flex flex-col items-center justify-center">
    <div class="h-20 flex items-center justify-center">
      <img src="${escapeHtml(partner.logo)}" alt="${escapeHtml(
      partner.name
    )}" class="max-h-20 max-w-[165px] w-auto object-contain" loading="lazy">
    </div>
    <div class="text-[11px] font-raleway font-bold text-[#14324A] mt-2 leading-tight">${escapeHtml(
      partner.name
    )}</div>
    <div class="text-[10px] font-semibold text-[#85601A] mt-0.5">${escapeHtml(
      partner.category
    )}</div>
  </div>
</div>`
  ).join("");

  const prospectsHtml = CORPORATE_PROSPECTS.map(
    (corp) => `<div class="te-sponsor-tile h-28 px-4 flex items-center justify-center text-center">
  <div class="te-sponsor-inner">
    <div class="font-raleway font-bold text-sm text-[#14324A] leading-snug">${escapeHtml(
      corp.name
    )}</div>
    <div class="text-[11px] text-[#56626E] mt-1">${escapeHtml(corp.sector)}</div>
  </div>
</div>`
  ).join("");

  const paymentMethodsHtml = PAYMENT_METHODS.map(
    (pm) => `<span class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white border border-[#E2DACB] text-xs font-bold text-[#14324A]">
  <img src="${escapeHtml(pm.logo)}" alt="${escapeHtml(
      pm.name
    )}" class="h-4 w-auto object-contain" loading="lazy">
  <span>${escapeHtml(pm.name)}</span>
</span>`
  ).join("");

  const faqsHtml = FAQS.map((item, idx) => {
    const isFirst = idx === 0;
    return `<div class="faq-item py-5">
  <button type="button" class="faq-toggle w-full flex items-center justify-between gap-4 text-left cursor-pointer group" aria-expanded="${
    isFirst ? "true" : "false"
  }">
    <span class="faq-question font-raleway font-semibold text-base sm:text-[17px] transition ${
      isFirst ? "text-[#85601A]" : "text-[#14324A] group-hover:text-[#85601A]"
    }">
      ${escapeHtml(item.q)}
    </span>
    <span class="faq-icon shrink-0 w-7 h-7 rounded-full border flex items-center justify-center text-lg font-bold leading-none transition ${
      isFirst
        ? "bg-[#B8862B] text-[#0E2436] border-[#B8862B]"
        : "border-[#E2DACB] text-[#14324A]"
    }">
      ${isFirst ? "&minus;" : "+"}
    </span>
  </button>
  <div class="faq-answer mt-3 text-sm text-[#1C2833] leading-relaxed ${isFirst ? "" : "hidden"}">
    ${escapeHtml(item.a)}
  </div>
</div>`;
  }).join("");

  const polesHtml = POLES.map(
    (pole) => `<div class="rounded-lg bg-[#F6F1E7] border border-[#E2DACB] p-3.5">
  <div class="font-raleway font-bold text-[#85601A] uppercase tracking-wider text-[10px]">${escapeHtml(
    pole.num
  )}</div>
  <div class="font-raleway font-bold text-[#14324A] text-sm mt-0.5">${escapeHtml(pole.name)}</div>
  <div class="text-[#56626E] mt-1">${escapeHtml(pole.leads)}</div>
</div>`
  ).join("");

  const defaultContactName =
    [formValues?.firstName, formValues?.lastName].filter(Boolean).join(" ").trim() || "";
  const defaultSubject =
    formValues?.topic && formValues.topic !== "NEWSLETTER" ? formValues.topic : "";

  const statusAlertBanner = siteConfig.lists_frozen
    ? `<div class="mb-8 rounded-xl bg-[#FBF4E4] border border-[#E3C58A] px-5 py-4 text-sm text-[#85601A] flex items-start gap-3">
        <span class="shrink-0 mt-0.5">${lucideIcon("alert-triangle", 18)}</span>
        <span>Les listes officielles sont gelées depuis le jalon du ${escapeHtml(
          EVENT_META.freezeDate
        )}. Vous pouvez retrouver un billet déjà émis depuis <a href="/billets/retrouver/" class="font-bold underline text-[#14324A]">l'espace de téléchargement</a>.</span>
      </div>`
    : !siteConfig.sales_open
      ? `<div class="mb-8 rounded-xl bg-[#FBF4E4] border border-[#E3C58A] px-5 py-4 text-sm text-[#85601A] flex items-start gap-3">
          <span class="shrink-0 mt-0.5">${lucideIcon("info", 18)}</span>
          <span>La billetterie publique est temporairement suspendue. Rejoignez la <a href="/prelancement/" class="font-bold underline text-[#14324A]">liste d'attente officielle</a> pour être informé dès la réouverture.</span>
        </div>`
      : "";

  return `<!DOCTYPE html>
<html lang="fr" data-theme="ajircam">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Conférence Inaugurale AJIR Cameroun — 27 Février 2027 · Krystal Palace, Douala</title>
  <meta name="description" content="${escapeHtml(EVENT_META.fullName)} — Conférence inaugurale du ${escapeHtml(
    EVENT_META.date
  )} au ${escapeHtml(EVENT_META.venue)}. 400 participants, 6 heures, 26 entreprises.">
  <meta name="csrf-token" content="${csrf}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="icon" type="image/png" href="/img/brand/ajir-icon.png">
  <link rel="apple-touch-icon" href="/img/brand/ajir-icon.png">
  ${GOOGLE_FONTS_LINK}
  <link rel="stylesheet" href="/css/app.css">
  ${turnstileScriptHead}
</head>
<body class="bg-white text-[#1C2833] antialiased selection:bg-[#B8862B]/20">

  <!-- ==================== FIXED HEADER (Transparent -> #0E2436 on Scroll) ==================== -->
  <header id="teHeader" class="te-header flex items-center">
    <div class="max-w-7xl w-full mx-auto px-4 sm:px-6 flex items-center justify-between gap-4">
      <a href="#hero" class="flex items-center gap-2.5 shrink-0" aria-label="AJIR Cameroun — Accueil">
        <img src="/img/brand/ajir-icon.png" alt="" width="36" height="36" class="w-9 h-9 rounded-lg shadow-md shrink-0" aria-hidden="true">
        <span class="inline-flex items-center gap-2 whitespace-nowrap">
          <img src="/img/brand/ajir-logo-dark.png" alt="AJIR" class="h-6 sm:h-7 w-auto object-contain">
          <span class="font-raleway font-extrabold text-sm sm:text-base tracking-[0.14em] text-[#E3C58A] uppercase">CAMEROUN</span>
        </span>
      </a>

      <nav class="hidden xl:flex items-center gap-5" aria-label="Navigation principale">
        <a href="#hero" class="te-nav-link is-active" data-section="hero">Accueil</a>
        <a href="#about" class="te-nav-link" data-section="about">À propos</a>
        <a href="#speakers" class="te-nav-link" data-section="speakers">Intervenants</a>
        <a href="#schedule" class="te-nav-link" data-section="schedule">Programme</a>
        <a href="#venue" class="te-nav-link" data-section="venue">Lieu</a>
        <a href="#sponsors" class="te-nav-link" data-section="sponsors">Partenaires</a>
        <a href="#buy-tickets" class="te-nav-link" data-section="buy-tickets">Billetterie</a>
        <a href="#faq" class="te-nav-link" data-section="faq">FAQ</a>
        <a href="#contact" class="te-nav-link" data-section="contact">Contact</a>
      </nav>

      <div class="flex items-center gap-2.5 shrink-0">
        <a href="/billets/retrouver/" class="hidden 2xl:inline-flex whitespace-nowrap text-xs font-semibold text-[#E7ECF2] hover:text-white transition px-2">
          Mon billet
        </a>
        <a href="/billets/acheter/" class="inline-flex items-center whitespace-nowrap px-5 py-2 rounded-full bg-[#B8862B] hover:bg-[#9E7121] border-2 border-[#B8862B] hover:border-[#9E7121] text-[#0E2436] font-raleway font-bold text-xs sm:text-sm transition shadow-sm">
          Prendre un billet
        </a>
        <button type="button" id="mobileMenuBtn" class="xl:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-white/25 text-white hover:border-[#E3C58A] cursor-pointer transition" aria-label="Menu" aria-expanded="false" aria-controls="mobileMenu">
          ${lucideIcon("menu", 20)}
        </button>
      </div>
    </div>

    <div id="mobileMenu" class="hidden xl:hidden absolute top-full left-0 right-0 bg-[#0E2436]/98 border-t border-white/10 shadow-2xl px-6 py-5 space-y-3">
      <div class="grid grid-cols-2 gap-2.5 text-sm font-raleway font-semibold">
        <a href="#hero" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5">Accueil</a>
        <a href="#about" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5">À propos</a>
        <a href="#speakers" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5">Intervenants</a>
        <a href="#schedule" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5">Programme 6h</a>
        <a href="#venue" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5">Krystal Palace</a>
        <a href="#sponsors" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5">Partenaires</a>
        <a href="#buy-tickets" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5">Billetterie</a>
        <a href="#faq" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5">FAQ</a>
        <a href="#contact" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5">Contact</a>
        <a href="/billets/retrouver/" class="text-[#E7ECF2] hover:text-[#E3C58A] py-1.5">Retrouver mon billet</a>
      </div>
      <div class="pt-3 border-t border-white/10 flex items-center justify-between gap-3">
        <a href="/billets/acheter/" class="flex-1 text-center py-2.5 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-raleway font-bold text-sm transition">Prendre un billet</a>
      </div>
    </div>
  </header>

  ${
    flashBannerHtml
      ? `<div class="fixed top-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-2xl">${flashBannerHtml}</div>`
      : ""
  }

  <!-- ==================== HERO SECTION (#hero / #intro) ==================== -->
  <section id="hero" class="relative min-h-screen flex items-center justify-center text-center bg-cover bg-center bg-fixed" style="background-image: url('/img/conf-hero.jpg');">
    <span id="intro" class="sr-only">Accueil</span>
    <div class="absolute inset-0 bg-[#0E2436]/82"></div>
    <div class="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 pt-24 pb-16 flex flex-col items-center">
      <div class="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/10 border border-white/20 text-[11px] font-raleway font-bold uppercase tracking-[0.2em] text-[#E7ECF2] mb-6">
        <span class="w-2 h-2 rounded-full bg-[#B8862B]"></span>
        ${escapeHtml(EVENT_META.fullName)}
      </div>

      <h1 class="font-raleway font-semibold text-white uppercase tracking-tight leading-[1.15] text-4xl sm:text-5xl lg:text-[56px]">
        Conférence Inaugurale<br>
        <span class="text-[#E3C58A]">AJIR Cameroun</span> 2027
      </h1>

      <p class="mt-4 font-raleway font-bold text-base sm:text-xl text-[#E7ECF2]">
        Samedi ${escapeHtml(EVENT_META.date)} &nbsp;·&nbsp; ${escapeHtml(EVENT_META.hours)} &nbsp;·&nbsp; ${escapeHtml(
    EVENT_META.venue
  )}
      </p>
      <p class="mt-1 text-xs sm:text-sm uppercase tracking-[0.16em] text-[#E3C58A] font-semibold">
        6 Heures &nbsp;·&nbsp; ${EVENT_META.maxCapacity} Participants &nbsp;·&nbsp; ${escapeHtml(
    EVENT_META.signatureFr
  )}
      </p>
      <p class="mt-3 text-sm sm:text-base text-[#CBD5E1] italic max-w-2xl">
        « ${escapeHtml(EVENT_META.principle)} »
      </p>

      <div class="mt-8 mb-8">
        <button type="button" id="openManifestoBtn" class="te-play-btn" aria-label="Regarder la vidéo officielle AJIR Cameroun"></button>
        <div class="text-[11px] font-raleway font-semibold uppercase tracking-widest text-[#E3C58A] mt-2">
          Regarder la vidéo officielle AJIR
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-center gap-4">
        <a href="#schedule" class="px-8 py-3 rounded-full border-2 border-[#E3C58A] text-white hover:bg-[#B8862B] hover:border-[#B8862B] hover:text-[#0E2436] font-raleway font-semibold text-sm tracking-wide transition">
          Voir le programme (6h)
        </a>
        <a href="${salesOpen ? "/billets/acheter/" : "/prelancement/"}" class="px-8 py-3 rounded-full bg-[#B8862B] hover:bg-[#9E7121] border-2 border-[#B8862B] hover:border-[#9E7121] text-[#0E2436] font-raleway font-bold text-sm tracking-wide shadow-lg transition">
          ${salesOpen ? "Réserver ma place" : "Liste d'attente"}
        </a>
      </div>
    </div>
  </section>

  <!-- ==================== ABOUT STRIP + THÈSE, 3 PILIERS, 6 LEVIERS, 4 GRADES (#about) ==================== -->
  <section id="about" class="bg-white">
    <div class="relative bg-cover bg-center text-white py-16" style="background-image: url('/img/conf-hall.jpg');">
      <div class="absolute inset-0 bg-[#0E2436]/90"></div>
      <div class="relative z-10 max-w-7xl mx-auto px-4 sm:px-6">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div class="lg:col-span-6 space-y-3">
            <h2 class="font-raleway font-bold text-3xl text-white">À propos de la Conférence</h2>
            <p class="text-sm text-[#E7ECF2] leading-relaxed">
              L'<strong class="text-white">AJIR</strong> — <em>${escapeHtml(
                EVENT_META.fullName
              )}</em> — est une plateforme panafricaine à but non lucratif dédiée aux jeunes Africains de <strong>18 à 40 ans</strong> (continent et diaspora). Cette édition inaugurale installe AJIR au Cameroun autour de trois piliers — <strong class="text-white">Capital, Savoir &amp; Réseau</strong> — et d'un principe cardinal : <em class="text-[#E3C58A]">« ${escapeHtml(
                EVENT_META.principle
              )} »</em>
            </p>
            <div class="flex flex-wrap gap-2 pt-2 text-[11px] font-semibold text-[#E7ECF2]">
              <span class="px-3 py-1 rounded-full bg-white/10 border border-white/15">Intégrité</span>
              <span class="px-3 py-1 rounded-full bg-white/10 border border-white/15">Discipline</span>
              <span class="px-3 py-1 rounded-full bg-white/10 border border-white/15">Excellence</span>
              <span class="px-3 py-1 rounded-full bg-white/10 border border-white/15">Solidarité</span>
              <span class="px-3 py-1 rounded-full bg-white/10 border border-white/15">Transmission</span>
            </div>
          </div>

          <div class="lg:col-span-3 space-y-2">
            <h3 class="font-raleway font-bold text-lg uppercase tracking-wider text-[#E3C58A]">Où</h3>
            <p class="text-sm text-[#E7ECF2] leading-relaxed">
              <strong class="text-white">${escapeHtml(EVENT_META.venue)}</strong><br>
              Salle Hiali (capacité 500 places)<br>
              Salle banquet &amp; Espace Agape<br>
              ${escapeHtml(EVENT_META.city)}
            </p>
          </div>

          <div class="lg:col-span-3 space-y-2">
            <h3 class="font-raleway font-bold text-lg uppercase tracking-wider text-[#E3C58A]">Quand</h3>
            <p class="text-sm text-[#E7ECF2] leading-relaxed">
              <strong class="text-white">Samedi ${escapeHtml(EVENT_META.date)}</strong><br>
              ${escapeHtml(EVENT_META.hours)} (${escapeHtml(EVENT_META.duration)})<br>
              Ouverture ventes : 15 janv. 2027<br>
              Gel des listes : ${escapeHtml(EVENT_META.freezeDate)}
            </p>
          </div>
        </div>

        <div class="mt-10 pt-8 border-t border-white/15 grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
          <div>
            <div class="font-raleway font-extrabold text-3xl text-[#E3C58A]">${EVENT_META.maxCapacity}</div>
            <div class="text-xs uppercase tracking-wider text-[#CBD5E1] mt-1">Participants verrouillés</div>
          </div>
          <div>
            <div class="font-raleway font-extrabold text-3xl text-white">26</div>
            <div class="text-xs uppercase tracking-wider text-[#CBD5E1] mt-1">Entreprises &amp; Cadres B2B</div>
          </div>
          <div>
            <div class="font-raleway font-extrabold text-3xl text-white">6 Leviers</div>
            <div class="text-xs uppercase tracking-wider text-[#CBD5E1] mt-1">Formation · Réseau · Capital</div>
          </div>
          <div>
            <div class="font-raleway font-extrabold text-3xl text-white">1 000</div>
            <div class="text-xs uppercase tracking-wider text-[#CBD5E1] mt-1">Jeunes adhérents visés 2027</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Thèse, 3 Piliers, 6 Leviers & 4 Grades Membres (depuis src/data/event.ts) -->
    <div class="bg-[#FAF7F0] py-16 border-b border-[#E2DACB]">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 space-y-12">
        <!-- Thèse fondatrice -->
        <div class="bg-white rounded-2xl border border-[#E2DACB] p-7 sm:p-8 shadow-xs text-center max-w-4xl mx-auto">
          <div class="text-xs font-bold uppercase tracking-[0.16em] text-[#85601A]">Thèse &amp; Principe Fondateur</div>
          <p class="font-raleway italic font-semibold text-xl sm:text-2xl text-[#14324A] mt-2 leading-snug">
            « ${escapeHtml(EVENT_META.principle)} »
          </p>
          <p class="text-sm text-[#56626E] mt-3 max-w-2xl mx-auto leading-relaxed">
            AJIR Cameroun accompagne les ${escapeHtml(
              EVENT_META.targetAudience.toLowerCase()
            )} vers l'épargne disciplinée, la formation préalable et l'accès encadré aux réseaux économiques réels.
          </p>
        </div>

        <!-- 3 Piliers -->
        <div>
          <div class="text-center mb-6">
            <div class="text-xs font-bold uppercase tracking-[0.16em] text-[#85601A]">Socle stratégique</div>
            <h3 class="font-raleway font-bold text-2xl text-[#14324A] mt-1">Les 3 Piliers AJIR</h3>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
            ${pillarsHtml}
          </div>
        </div>

        <!-- 6 Leviers -->
        <div>
          <div class="text-center mb-6">
            <div class="text-xs font-bold uppercase tracking-[0.16em] text-[#85601A]">Déploiement opérationnel</div>
            <h3 class="font-raleway font-bold text-2xl text-[#14324A] mt-1">Les 6 Leviers d'Action</h3>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            ${leversCompactHtml}
          </div>
        </div>

        <!-- 4 Grades Membres -->
        <div>
          <div class="text-center mb-6">
            <div class="text-xs font-bold uppercase tracking-[0.16em] text-[#85601A]">Progression associative</div>
            <h3 class="font-raleway font-bold text-2xl text-[#14324A] mt-1">Parcours des 4 Grades Membres (distincts des billets d'entrée)</h3>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            ${gradesHtml}
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- ==================== SPEAKERS & VIP PREVIEW (#speakers — 3x3 Real Portraits) ==================== -->
  <section id="speakers" class="py-20 bg-white">
    <div class="max-w-7xl mx-auto px-4 sm:px-6">
      <div class="te-section-header">
        <h2 class="font-raleway font-bold text-3xl sm:text-[36px] uppercase text-[#14324A]">Intervenants &amp; Invités Prévisionnels</h2>
        <p class="text-[#56626E] text-base sm:text-lg mt-2">
          Bureau international, personnalités publiques, autorités et relais d'influence issus du dossier stratégique
        </p>
        <div class="mt-3">
          <span class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#F6F1E7] border border-[#E2DACB] text-xs font-semibold text-[#14324A]">
            <span class="w-2 h-2 rounded-full bg-[#B8862B]"></span>
            Maquette de présentation · Sollicitations en cours (confirmations officielles au jalon du 15 janv. 2027)
          </span>
        </div>
      </div>

      <div id="speakersGrid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-7">
        ${speakersHtml}
      </div>
    </div>
  </section>

  <!-- ==================== SCHEDULE (#schedule — 6 Heures) ==================== -->
  <section id="schedule" class="py-20 te-section-bg">
    <div class="max-w-5xl mx-auto px-4 sm:px-6">
      <div class="te-section-header">
        <h2 class="font-raleway font-bold text-3xl sm:text-[36px] uppercase text-[#14324A]">Programme de la Journée (6 Heures)</h2>
        <p class="text-[#56626E] text-base sm:text-lg mt-2">
          Conducteur officiel du Samedi ${escapeHtml(EVENT_META.date)} · ${escapeHtml(EVENT_META.venue)} (${escapeHtml(
    EVENT_META.hours
  )})
        </p>
      </div>

      <div class="flex flex-wrap items-center justify-center gap-3 mb-7" role="tablist">
        <button type="button" class="te-tab-btn is-active" data-tab="all">Journée complète (6h)</button>
        <button type="button" class="te-tab-btn" data-tab="matin">Matinée (09h00 – 12h10)</button>
        <button type="button" class="te-tab-btn" data-tab="apresmidi">Après-midi (12h10 – 15h00)</button>
        <button type="button" class="te-tab-btn" data-tab="levers">Les 6 Leviers AJIR</button>
      </div>

      <p class="text-center italic text-sm sm:text-base text-[#14324A]/85 max-w-3xl mx-auto mb-10">
        Conducteur consolidé de 360 minutes issu du plan de pilotage AJIR Cameroun. Tenue professionnelle soignée recommandée — pensez à apporter votre billet QR, votre carnet, votre stylo et votre téléphone.
      </p>

      <div id="scheduleList" class="divide-y divide-[#E2DACB] border-t border-b border-[#E2DACB]">
        ${scheduleHtml}
      </div>

      <div id="leversPanel" class="hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        ${leversTabHtml}
      </div>
    </div>
  </section>

  <!-- ==================== VENUE (#venue — Krystal Palace Douala) ==================== -->
  <section id="venue" class="py-20 bg-white">
    <div class="max-w-7xl mx-auto px-4 sm:px-6">
      <div class="te-section-header">
        <h2 class="font-raleway font-bold text-3xl sm:text-[36px] uppercase text-[#14324A]">Lieu de la Conférence</h2>
        <p class="text-[#56626E] text-base sm:text-lg mt-2">
          Krystal Palace, Douala — Salle Hiali, espace agape, protocole VIP et mobilité Easy Ride
        </p>
      </div>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 border-y border-[#E2DACB]">
      <div class="min-h-[340px] lg:min-h-[420px] bg-[#0E2436]">
        <iframe
          title="Carte Krystal Palace Douala"
          src="https://maps.google.com/maps?q=Krystal%20Palace%20Douala%20Cameroon&t=&z=15&ie=UTF8&iwloc=&output=embed"
          class="w-full h-full min-h-[340px] lg:min-h-[420px] border-0"
          loading="lazy"
          referrerpolicy="no-referrer-when-downgrade">
        </iframe>
      </div>
      <div class="relative min-h-[340px] lg:min-h-[420px] bg-cover bg-center flex items-center" style="background-image: url('/img/conf-summit.jpg');">
        <div class="absolute inset-0 bg-[#0E2436]/85"></div>
        <div class="relative z-10 p-8 sm:p-14 max-w-xl space-y-4 text-white">
          <span class="inline-block px-3 py-1 rounded-full bg-[#B8862B] text-[#0E2436] text-[11px] font-raleway font-bold uppercase tracking-wider">
            Douala · Cameroun
          </span>
          <h3 class="font-raleway font-bold text-3xl sm:text-4xl text-white">Krystal Palace, Douala</h3>
          <p class="text-sm sm:text-base text-[#E7ECF2] leading-relaxed">
            Établissement 5 étoiles de référence au cœur de Douala. La conférence inaugurale AJIR Cameroun investit la <strong>Salle Hiali (500 places)</strong> pour accueillir confortablement les <strong>400 participants accrédités</strong>, accompagnée d'une salle banquet, d'un espace agape et d'une zone interviews dédiée aux médias.
          </p>
          <ul class="space-y-2 text-xs sm:text-sm text-[#CBD5E1] pt-1">
            <li class="flex items-start gap-2"><span class="text-[#E3C58A] shrink-0 mt-0.5">${lucideIcon("check", 15)}</span><span>Accueil &amp; contrôle QR fluide par 30 bénévoles en 5 files dédiées</span></li>
            <li class="flex items-start gap-2"><span class="text-[#E3C58A] shrink-0 mt-0.5">${lucideIcon("check", 15)}</span><span>Décoration protocolaire : oriflammes, bannière officielle et espace photo</span></li>
            <li class="flex items-start gap-2"><span class="text-[#E3C58A] shrink-0 mt-0.5">${lucideIcon("check", 15)}</span><span>Hébergement officiel sur site &amp; navettes partenaires Easy Ride</span></li>
          </ul>
        </div>
      </div>
    </div>

    <div class="max-w-7xl mx-auto px-4 sm:px-6 pt-14">
      <div class="grid grid-cols-1 md:grid-cols-3 gap-7">
        <div class="bg-white rounded-lg border border-[#E2DACB] overflow-hidden shadow-sm group">
          <div class="h-52 overflow-hidden">
            <img src="/img/conf-hero.jpg" alt="Salle Hiali Krystal Palace" class="w-full h-full object-cover group-hover:scale-105 transition duration-500" loading="lazy">
          </div>
          <div class="p-6">
            <h3 class="font-raleway font-bold text-lg text-[#14324A] group-hover:text-[#85601A] transition">Salle Hiali &amp; Régie Scène</h3>
            <div class="text-xs font-semibold text-[#85601A] mt-1">Capacité 500 places · 400 accrédités</div>
            <p class="text-sm italic text-[#56626E] mt-2.5 leading-relaxed">
              Sonorisation, éclairage, projection HD, captation vidéo officielle et tests techniques complets effectués à J-1.
            </p>
          </div>
        </div>

        <div class="bg-white rounded-lg border border-[#E2DACB] overflow-hidden shadow-sm group">
          <div class="h-52 overflow-hidden">
            <img src="/img/conf-hall.jpg" alt="Espace Réseautage B2B et Agape" class="w-full h-full object-cover group-hover:scale-105 transition duration-500" loading="lazy">
          </div>
          <div class="p-6">
            <h3 class="font-raleway font-bold text-lg text-[#14324A] group-hover:text-[#85601A] transition">Espace Agape &amp; Réseautage B2B</h3>
            <div class="text-xs font-semibold text-[#85601A] mt-1">Traiteur Krystal · 26 Entreprises</div>
            <p class="text-sm italic text-[#56626E] mt-2.5 leading-relaxed">
              Pause conviviale, échanges ciblés entre jeunes talents et cadres dirigeants, espace photo officiel et zone interviews presse.
            </p>
          </div>
        </div>

        <div class="bg-white rounded-lg border border-[#E2DACB] overflow-hidden shadow-sm group">
          <div class="h-52 overflow-hidden">
            <img src="/img/conf-summit.jpg" alt="Protocole International et Navettes" class="w-full h-full object-cover group-hover:scale-105 transition duration-500" loading="lazy">
          </div>
          <div class="p-6">
            <h3 class="font-raleway font-bold text-lg text-[#14324A] group-hover:text-[#85601A] transition">Protocole &amp; Mobilité Easy Ride</h3>
            <div class="text-xs font-semibold text-[#85601A] mt-1">Accueil nominatif VIP · Séjour 3–4 jours</div>
            <p class="text-sm italic text-[#56626E] mt-2.5 leading-relaxed">
              Escorte protocolaire des invités internationaux, ambassadrice, panélistes et navettes dédiées avec Easy Ride.
            </p>
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- ==================== SPONSORS & PARTNERS (#sponsors / #partners) ==================== -->
  <section id="sponsors" class="py-20 te-section-bg">
    <span id="partners" class="sr-only">Partenaires</span>
    <div class="max-w-7xl mx-auto px-4 sm:px-6">
      <div class="te-section-header">
        <h2 class="font-raleway font-bold text-3xl sm:text-[36px] uppercase text-[#14324A]">Partenaires &amp; Sponsors Prévisionnels</h2>
        <p class="text-[#56626E] text-base sm:text-lg mt-2">
          Objectif : 6 partenaires, 6 sponsors et 26 entreprises ciblées · Vivier issu du dossier stratégique AJIR
        </p>
        <div class="mt-3">
          <span class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-white border border-[#E2DACB] text-xs font-semibold text-[#14324A]">
            <span class="w-2 h-2 rounded-full bg-[#B8862B]"></span>
            Cibles de prospection uniquement — aucun partenariat n'est annoncé comme confirmé sans accord écrit
          </span>
        </div>
      </div>

      <div class="mb-10">
        <h3 class="text-center font-raleway font-bold text-xs uppercase tracking-[0.2em] text-[#14324A] mb-4">
          Institutions, Médias &amp; Partenaires Techniques Ciblés
        </h3>
        <div class="grid grid-cols-2 md:grid-cols-4 border-t border-l border-[#E2DACB] shadow-xs">
          ${partnersHtml}
        </div>
      </div>

      <div>
        <h3 class="text-center font-raleway font-bold text-xs uppercase tracking-[0.2em] text-[#14324A] mb-4">
          Vivier Sponsors &amp; Entreprises Ciblées (26 Entreprises Visées)
        </h3>
        <div class="grid grid-cols-2 sm:grid-cols-4 border-t border-l border-[#E2DACB] shadow-xs">
          ${prospectsHtml}
        </div>
      </div>

      <div class="mt-10 text-center">
        <a href="#contact" data-preset-subject="Demande de Sponsoring / Package Entreprise" class="preset-contact-btn inline-flex items-center gap-2 px-8 py-3 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white font-raleway font-semibold text-sm transition shadow-md">
          Devenir Partenaire ou Sponsor Officiel
        </a>
      </div>
    </div>
  </section>

  <!-- ==================== BUY TICKETS (#buy-tickets / #tickets) ==================== -->
  <section id="buy-tickets" class="py-20 bg-white">
    <span id="tickets" class="sr-only">Billetterie</span>
    <div class="max-w-7xl mx-auto px-4 sm:px-6">
      <div class="te-section-header">
        <h2 class="font-raleway font-bold text-3xl sm:text-[36px] uppercase text-[#14324A]">Billetterie &amp; Packages</h2>
        <p class="text-[#56626E] text-base sm:text-lg mt-2">
          Capacité stricte de ${EVENT_META.maxCapacity} participants · Paiement sécurisé CinetPay (MTN MoMo, Orange Money, Visa/Mastercard)
        </p>
      </div>

      ${statusAlertBanner}

      <div class="grid grid-cols-1 lg:grid-cols-3 gap-8 items-stretch">
        <!-- Pass Université -->
        <div class="te-ticket-card bg-white rounded-lg border border-[#E2DACB] shadow-md p-8 flex flex-col justify-between">
          <div>
            <div class="text-center space-y-2">
              <div class="flex justify-center">
                ${renderBooleanStatusBadge(univCat, siteConfig)}
              </div>
              <h5 class="font-raleway font-bold text-xs uppercase tracking-[0.15em] text-[#56626E] pt-1">
                ${escapeHtml(univCat?.name ?? "Pass Université (Étudiant)")}
              </h5>
              <div class="font-raleway font-normal text-4xl sm:text-[44px] text-[#14324A] mt-2 leading-none">
                ${escapeHtml(formatFcfa(univCat?.price_xaf ?? 5000))}
              </div>
            </div>
            <hr class="my-6 border-[#EDE7DA]">
            <ul class="space-y-3 text-sm text-[#1C2833]">
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>Accès complet aux 6 heures de conférence</span></li>
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>E-billet PDF nominatif avec code QR vérifiable</span></li>
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>File d'accueil dédiée Université (Krystal Palace)</span></li>
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>Éligible aux codes promo (ETOO, MISS, CUD)</span></li>
              <li class="flex items-start gap-2.5 text-[#56626E] opacity-75"><span class="shrink-0 mt-0.5">${lucideIcon("x", 16)}</span><span>Placement VIP &amp; Protocole Entreprise</span></li>
              <li class="flex items-start gap-2.5 text-[#56626E] opacity-75"><span class="shrink-0 mt-0.5">${lucideIcon("x", 16)}</span><span>Visibilité logo entreprise sur supports</span></li>
            </ul>
          </div>
          <div class="pt-7 border-t border-[#EDE7DA] mt-7 text-center">
            <a href="${
              univCanBuy ? "/billets/acheter/?category=UNIVERSITE" : "/prelancement/"
            }" class="inline-block w-full py-3 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-raleway font-bold text-sm transition shadow-sm">
              ${univCanBuy ? "Réserver Pass Université" : "Rejoindre la liste d'attente"}
            </a>
          </div>
        </div>

        <!-- Pass Grand Public -->
        <div class="te-ticket-card bg-white rounded-lg border-2 border-[#B8862B] shadow-xl p-8 flex flex-col justify-between relative">
          <span class="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap px-4 py-1 rounded-full bg-[#B8862B] text-[#0E2436] text-[11px] font-raleway font-bold uppercase tracking-wider shadow-sm">
            Le plus choisi
          </span>
          <div>
            <div class="text-center space-y-2">
              <div class="flex justify-center">
                ${renderBooleanStatusBadge(gpCat, siteConfig)}
              </div>
              <h5 class="font-raleway font-bold text-xs uppercase tracking-[0.15em] text-[#85601A] pt-1">
                ${escapeHtml(gpCat?.name ?? "Pass Grand Public")}
              </h5>
              <div class="font-raleway font-normal text-4xl sm:text-[44px] text-[#14324A] mt-2 leading-none">
                ${escapeHtml(formatFcfa(gpCat?.price_xaf ?? 10000))}
              </div>
            </div>
            <hr class="my-6 border-[#EDE7DA]">
            <ul class="space-y-3 text-sm text-[#1C2833]">
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>Accès complet Plénière, Keynote &amp; Grand Panel</span></li>
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>Pause réseautage, agape &amp; espace photo officiel</span></li>
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>E-billet PDF immédiat + code QR sécurisé</span></li>
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>Accès direct aux 6 leviers &amp; parcours membre AJIR</span></li>
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>Paiement MTN MoMo, Orange Money ou Visa</span></li>
              <li class="flex items-start gap-2.5 text-[#56626E] opacity-75"><span class="shrink-0 mt-0.5">${lucideIcon("x", 16)}</span><span>Convention Sponsoring &amp; Visibilité Entreprise</span></li>
            </ul>
          </div>
          <div class="pt-7 border-t border-[#EDE7DA] mt-7 text-center">
            <a href="${
              gpCanBuy ? "/billets/acheter/?category=GRAND_PUBLIC" : "/prelancement/"
            }" class="inline-block w-full py-3 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-raleway font-bold text-sm transition shadow-md">
              ${gpCanBuy ? "Réserver Pass Grand Public" : "Rejoindre la liste d'attente"}
            </a>
          </div>
        </div>

        <!-- Packages Entreprises -->
        <div class="te-ticket-card bg-white rounded-lg border border-[#E2DACB] shadow-md p-8 flex flex-col justify-between">
          <div>
            <div class="text-center space-y-2">
              <div class="flex justify-center">
                <span class="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-bold bg-[#F6F1E7] border border-[#E2DACB] text-[#14324A]">Convention Pôle 5</span>
              </div>
              <h5 class="font-raleway font-bold text-xs uppercase tracking-[0.15em] text-[#56626E] pt-1">
                Packages Entreprises (B2B)
              </h5>
              <div class="font-raleway font-normal text-3xl sm:text-[38px] text-[#14324A] mt-2 leading-tight">
                200k – 800k <span class="text-base font-bold text-[#56626E]">FCFA</span>
              </div>
            </div>
            <hr class="my-6 border-[#EDE7DA]">
            <ul class="space-y-3 text-sm text-[#1C2833]">
              ${ENTERPRISE_TIERS.map(
                (t) =>
                  `<li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span><strong>${escapeHtml(
                    t.name
                  )}</strong> : ${escapeHtml(formatFcfa(t.price_xaf))}</span></li>`
              ).join("")}
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>1 cadre dirigeant invité accrédité par entreprise</span></li>
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>Convention écrite, visibilité logo &amp; B2B dédié</span></li>
              <li class="flex items-start gap-2.5"><span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("check", 16)}</span><span>Encaissement direct virement / chèque (Pôle 5)</span></li>
            </ul>
          </div>
          <div class="pt-7 border-t border-[#EDE7DA] mt-7 text-center">
            <a href="#contact" data-preset-subject="Souscription Package Entreprise (200k / 400k / 800k FCFA)" class="preset-contact-btn inline-block w-full py-3 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white font-raleway font-semibold text-sm transition shadow-sm">
              Souscrire un Package Entreprise
            </a>
          </div>
        </div>
      </div>

      <!-- 74 Accès Non Payants -->
      <div class="mt-8 rounded-xl bg-[#FAF7F0] border border-[#E2DACB] p-6 sm:p-7 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5">
        <div class="space-y-1.5 max-w-3xl">
          <div class="text-xs font-raleway font-bold uppercase tracking-widest text-[#85601A]">
            Accès Protocolaire (Non Payant)
          </div>
          <h3 class="font-raleway font-bold text-lg text-[#14324A]">
            74 Accès Non Payants réservés sur invitation et validation du comité
          </h3>
          <p class="text-sm text-[#56626E] leading-relaxed">
            Dans le cadre de la capacité stricte de ${EVENT_META.maxCapacity} participants, 74 accès non payants sont exclusivement attribués aux invités institutionnels, intervenants, partenaires officiels, ambassadeurs et 6 représentants médias accrédités. Ces accès ne sont pas ouverts à l'achat public.
          </p>
        </div>
        <a href="#contact" data-preset-subject="Demande d'accréditation Média / Protocole" class="preset-contact-btn shrink-0 px-5 py-2.5 rounded-full bg-white border border-[#E2DACB] hover:border-[#B8862B] text-xs font-semibold text-[#14324A] transition">
          Demande presse / protocole
        </a>
      </div>

      <!-- Transparence Financière 75 % / 15 % / 10 % -->
      <div class="mt-6 rounded-xl bg-[#F6F1E7] border border-[#E2DACB] p-6 sm:p-8 flex flex-col lg:flex-row items-center justify-between gap-6">
        <div class="space-y-1.5 text-center lg:text-left">
          <div class="text-xs font-raleway font-bold uppercase tracking-widest text-[#85601A]">
            Transparence financière AJIR Cameroun
          </div>
          <p class="text-sm text-[#14324A] max-w-2xl">
            La billetterie ne finance pas les dépenses de la conférence : ses recettes nettes sont réparties officiellement à
            <strong>${EVENT_META.allocation.caissePct} % Caisse AJIR</strong>, <strong>${EVENT_META.allocation.comitePct} % Prime du Comité</strong> et <strong>${EVENT_META.allocation.orphelinatPct} % Dons à l'orphelinat</strong>.
          </p>
        </div>
        <div class="flex flex-wrap items-center justify-center gap-2.5 shrink-0">
          ${paymentMethodsHtml}
          <a href="/billets/retrouver/" class="px-4 py-1.5 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-semibold transition">
            Déjà inscrit ? Retrouver mon billet &rarr;
          </a>
        </div>
      </div>
    </div>
  </section>

  <!-- ==================== FAQ SECTION (#faq) ==================== -->
  <section id="faq" class="py-20 te-section-bg">
    <div class="max-w-3xl mx-auto px-4 sm:px-6">
      <div class="te-section-header">
        <h2 class="font-raleway font-bold text-3xl sm:text-[36px] uppercase text-[#14324A]">Questions Fréquentes (F.A.Q)</h2>
        <p class="text-[#56626E] text-base sm:text-lg mt-2">
          Toutes les réponses pratiques sur les billets, le paiement, la tenue et les packages entreprises
        </p>
      </div>

      <div class="divide-y divide-[#E2DACB] border-t border-b border-[#E2DACB] bg-white rounded-xl px-6 sm:px-8 shadow-xs">
        ${faqsHtml}
      </div>
    </div>
  </section>

  <!-- ==================== NEWSLETTER (#subscribe) ==================== -->
  <section id="subscribe" class="relative py-20 bg-cover bg-center text-white" style="background-image: url('/img/conf-hall.jpg');">
    <div class="absolute inset-0 bg-[#0E2436]/85"></div>
    <div class="relative z-10 max-w-3xl mx-auto px-4 sm:px-6 text-center">
      <div class="te-section-header te-section-header-light">
        <h2 class="font-raleway font-bold text-3xl sm:text-[36px] uppercase text-white">Restez Informé</h2>
        <p class="text-[#E7ECF2] text-base mt-2">
          Inscrivez-vous pour recevoir les confirmations d'intervenants, les codes promo et les alertes d'ouverture avant le ${escapeHtml(
            EVENT_META.date
          )}.
        </p>
      </div>

      <form method="post" action="/" class="max-w-xl mx-auto flex flex-col sm:flex-row items-center justify-center gap-3">
        <input type="hidden" name="_csrf" value="${csrf}">
        <input type="hidden" name="form_type" value="newsletter">
        <input type="hidden" name="topic" value="NEWSLETTER">
        <div class="hidden" aria-hidden="true">
          <input type="text" name="website" value="" tabindex="-1" autocomplete="off">
        </div>
        <input type="email" name="email" required placeholder="Votre adresse e-mail" class="w-full sm:flex-1 h-12 px-6 rounded-full bg-white text-[#1C2833] placeholder:text-[#56626E] text-sm focus:outline-none focus:ring-2 focus:ring-[#B8862B]">
        <button type="submit" class="w-full sm:w-auto h-12 px-9 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-raleway font-bold text-sm transition cursor-pointer shadow-lg">
          M'inscrire
        </button>
      </form>
      ${turnstileWidget ? `<div class="mt-4 flex justify-center">${turnstileWidget}</div>` : ""}
    </div>
  </section>

  <!-- ==================== CONTACT & 7 PÔLES (#contact) ==================== -->
  <section id="contact" class="py-20 bg-white">
    <div class="max-w-6xl mx-auto px-4 sm:px-6">
      <div class="te-section-header">
        <h2 class="font-raleway font-bold text-3xl sm:text-[36px] uppercase text-[#14324A]">Contact &amp; Partenariats</h2>
        <p class="text-[#56626E] text-base sm:text-lg mt-2">
          Questions participants, souscription aux 26 Packages Entreprises, sponsoring ou accréditations médias
        </p>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 text-center mb-12 divide-y md:divide-y-0 md:divide-x divide-[#E2DACB]">
        <div class="py-5 px-6">
          <h3 class="font-raleway font-bold text-sm uppercase tracking-wider text-[#14324A] mb-2">Lieu de l'événement</h3>
          <p class="text-sm text-[#14324A]">Krystal Palace · Salle Hiali<br>${escapeHtml(EVENT_META.city)}</p>
        </div>
        <div class="py-5 px-6">
          <h3 class="font-raleway font-bold text-sm uppercase tracking-wider text-[#14324A] mb-2">Téléphone / WhatsApp</h3>
          <p class="text-sm"><a href="tel:${escapeHtml(supportPhone)}" class="text-[#85601A] hover:text-[#14324A] font-semibold transition">${escapeHtml(
    supportPhone
  )}</a></p>
          <p class="text-xs text-[#56626E] mt-1">Pôle Coordination &amp; Pôle 5 Entreprises</p>
        </div>
        <div class="py-5 px-6">
          <h3 class="font-raleway font-bold text-sm uppercase tracking-wider text-[#14324A] mb-2">E-mail Officiel</h3>
          <p class="text-sm"><a href="mailto:${escapeHtml(supportEmail)}" class="text-[#85601A] hover:text-[#14324A] font-semibold transition">${escapeHtml(
    supportEmail
  )}</a></p>
          <p class="text-xs text-[#56626E] mt-1">Réponse sous 24–48 h ouvrées</p>
        </div>
      </div>

      <div class="max-w-4xl mx-auto">
        ${flashBannerHtml ? `<div class="mb-6">${flashBannerHtml}</div>` : ""}

        <form method="post" action="/" class="space-y-4">
          <input type="hidden" name="_csrf" value="${csrf}">
          <input type="hidden" name="form_type" value="contact">
          <div class="hidden" aria-hidden="true">
            <input type="text" name="website" value="" tabindex="-1" autocomplete="off">
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <input type="text" name="name" required value="${escapeHtml(
              defaultContactName
            )}" placeholder="Votre nom complet / Entreprise" class="w-full h-11 px-4 rounded-md border border-[#E2DACB] text-sm text-[#1C2833] placeholder:text-[#56626E] focus:outline-none focus:border-[#B8862B]">
            <input type="email" name="email" required value="${escapeHtml(
              formValues?.email ?? ""
            )}" placeholder="Votre adresse e-mail" class="w-full h-11 px-4 rounded-md border border-[#E2DACB] text-sm text-[#1C2833] placeholder:text-[#56626E] focus:outline-none focus:border-[#B8862B]">
          </div>
          <input type="text" id="contactSubjectInput" name="subject" value="${escapeHtml(
            defaultSubject
          )}" placeholder="Objet (ex. Package Entreprise 400k, Sponsoring, Presse, Billetterie)" class="w-full h-11 px-4 rounded-md border border-[#E2DACB] text-sm text-[#1C2833] placeholder:text-[#56626E] focus:outline-none focus:border-[#B8862B]">
          <textarea name="message" rows="5" required placeholder="Votre message, votre organisation ou le palier souhaité..." class="w-full p-4 rounded-md border border-[#E2DACB] text-sm text-[#1C2833] placeholder:text-[#56626E] focus:outline-none focus:border-[#B8862B]">${escapeHtml(
            formValues?.message ?? ""
          )}</textarea>
          ${turnstileWidget}
          <div class="text-center pt-2">
            <button type="submit" class="px-10 py-3 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-raleway font-bold text-sm transition cursor-pointer shadow-md">
              Envoyer le message
            </button>
          </div>
        </form>
      </div>

      <div class="mt-16 pt-10 border-t border-[#E2DACB]">
        <div class="text-center mb-6">
          <div class="text-xs font-raleway font-bold uppercase tracking-[0.18em] text-[#85601A]">Organisation Officielle</div>
          <h3 class="font-raleway font-bold text-xl text-[#14324A] mt-1">Comité d'Organisation — 7 Pôles · 14 Chefs de Pôle · 30 Bénévoles</h3>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 text-xs">
          ${polesHtml}
          <div class="rounded-lg bg-[#0E2436] text-white p-3.5 flex flex-col justify-between">
            <div>
              <div class="font-raleway font-bold text-[#E3C58A] uppercase tracking-wider text-[10px]">Supervision</div>
              <div class="font-raleway font-bold text-sm mt-0.5">Espace Comité &amp; Scan QR</div>
            </div>
            <a href="/backoffice/login/" class="mt-2 inline-flex items-center text-xs font-semibold text-[#E7ECF2] hover:text-[#E3C58A] transition">
              Accéder au Back-Office &rarr;
            </a>
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- ==================== FOOTER (#footer) ==================== -->
  <footer id="footer" class="bg-[#091926] text-[#E7ECF2] text-sm">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 py-16 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">
      <div class="space-y-4">
        <div class="flex items-center gap-2.5">
          <img src="/img/brand/ajir-icon.png" alt="" width="32" height="32" class="w-8 h-8 rounded-lg shadow-sm shrink-0" aria-hidden="true">
          <img src="/img/brand/ajir-logo-dark.png" alt="AJIR" class="h-6 sm:h-7 w-auto object-contain">
          <span class="font-raleway font-extrabold text-sm tracking-[0.14em] text-[#E3C58A] uppercase">CAMEROUN</span>
        </div>
        <p class="text-xs text-[#CBD5E1] leading-relaxed">
          ${escapeHtml(EVENT_META.fullName)} — Plateforme panafricaine à but non lucratif.
        </p>
        <p class="text-xs font-raleway font-bold text-[#E3C58A]">
          ${escapeHtml(EVENT_META.signatureFr)}
        </p>
      </div>

      <div>
        <h4 class="text-xs font-raleway font-bold uppercase tracking-wider text-white pb-3 mb-4 border-b-2 border-[#B8862B]">La Conférence</h4>
        <ul class="space-y-2.5 text-xs text-[#CBD5E1]">
          <li><a href="#hero" class="hover:text-[#E3C58A] transition">&rsaquo; Accueil</a></li>
          <li><a href="#about" class="hover:text-[#E3C58A] transition">&rsaquo; Vision &amp; À propos</a></li>
          <li><a href="#speakers" class="hover:text-[#E3C58A] transition">&rsaquo; Intervenants prévisionnels</a></li>
          <li><a href="#schedule" class="hover:text-[#E3C58A] transition">&rsaquo; Programme de la journée (6h)</a></li>
          <li><a href="#venue" class="hover:text-[#E3C58A] transition">&rsaquo; Krystal Palace, Douala</a></li>
        </ul>
      </div>

      <div>
        <h4 class="text-xs font-raleway font-bold uppercase tracking-wider text-white pb-3 mb-4 border-b-2 border-[#B8862B]">Billetterie &amp; Accès</h4>
        <ul class="space-y-2.5 text-xs text-[#CBD5E1]">
          <li><a href="/billets/acheter/" class="hover:text-[#E3C58A] transition">&rsaquo; Réserver mon billet</a></li>
          <li><a href="/billets/retrouver/" class="hover:text-[#E3C58A] transition">&rsaquo; Retrouver mon billet PDF</a></li>
          <li><a href="/prelancement/" class="hover:text-[#E3C58A] transition">&rsaquo; Page Pré-lancement</a></li>
          <li><a href="/cgv/" class="hover:text-[#E3C58A] transition">&rsaquo; Conditions Générales de Vente</a></li>
          <li><a href="/mentions-legales/" class="hover:text-[#E3C58A] transition">&rsaquo; Mentions légales</a></li>
        </ul>
      </div>

      <div>
        <h4 class="text-xs font-raleway font-bold uppercase tracking-wider text-white pb-3 mb-4 border-b-2 border-[#B8862B]">Contact &amp; Réseaux</h4>
        <p class="text-xs text-[#CBD5E1] leading-relaxed mb-5">
          Krystal Palace, Douala<br>
          Littoral, Cameroun<br>
          <strong class="text-white">Tél. :</strong> ${escapeHtml(supportPhone)}<br>
          <strong class="text-white">E-mail :</strong> ${escapeHtml(supportEmail)}
        </p>
        <div class="flex items-center gap-2.5">
          <a href="#subscribe" title="Instagram AJIR Cameroun" class="w-9 h-9 rounded-full bg-[#18354D] hover:bg-[#B8862B] text-white hover:text-[#0E2436] flex items-center justify-center transition">
            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2c3.2 0 3.6 0 4.9.1 1.2.1 1.8.2 2.2.4.6.2 1 .5 1.4.9.4.4.7.8.9 1.4.2.4.4 1.1.4 2.2.1 1.3.1 1.6.1 4.8s0 3.6-.1 4.9c-.1 1.2-.2 1.8-.4 2.2-.2.6-.5 1-.9 1.4-.4.4-.8.7-1.4.9-.4.2-1.1.4-2.2.4-1.3.1-1.6.1-4.9.1s-3.6 0-4.9-.1c-1.2-.1-1.8-.2-2.2-.4-.6-.2-1-.5-1.4-.9-.4-.4-.7-.8-.9-1.4-.2-.4-.4-1.1-.4-2.2-.1-1.3-.1-1.6-.1-4.9s0-3.6.1-4.9c.1-1.2.2-1.8.4-2.2.2-.6.5-1 .9-1.4.4-.4.8-.7 1.4-.9.4-.2 1.1-.4 2.2-.4 1.3-.1 1.6-.1 4.9-.1zm0 3.6a6.2 6.2 0 100 12.4 6.2 6.2 0 000-12.4zm0 10.2a4 4 0 110-8 4 4 0 010 8zm6.4-11.8a1.4 1.4 0 100 2.9 1.4 1.4 0 000-2.9z"/></svg>
          </a>
          <a href="#subscribe" title="WhatsApp AJIR Cameroun" class="w-9 h-9 rounded-full bg-[#18354D] hover:bg-[#B8862B] text-white hover:text-[#0E2436] flex items-center justify-center transition">
            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91S17.5 2 12.04 2zm5.79 14.01c-.24.68-1.41 1.3-1.95 1.38-.5.07-1.14.1-1.84-.12-.43-.14-.98-.32-1.69-.63-2.97-1.28-4.91-4.29-5.06-4.49-.15-.2-1.21-1.61-1.21-3.07s.77-2.18 1.04-2.48c.27-.3.59-.37.79-.37h.57c.18 0 .43-.07.67.51.24.59.84 2.05.91 2.2.07.15.12.32.02.52-.1.2-.15.32-.3.5-.15.17-.31.39-.45.52-.15.15-.3.31-.13.61.17.3.77 1.27 1.65 2.06 1.13 1.01 2.09 1.32 2.39 1.47.3.15.47.12.64-.07.17-.2.74-.86.94-1.16.2-.3.4-.25.67-.15.27.1 1.73.82 2.03.97.3.15.49.22.57.35.07.12.07.72-.17 1.4z"/></svg>
          </a>
          <a href="#subscribe" title="TikTok AJIR Cameroun" class="w-9 h-9 rounded-full bg-[#18354D] hover:bg-[#B8862B] text-white hover:text-[#0E2436] flex items-center justify-center transition">
            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-5.2 1.74 2.89 2.89 0 012.31-4.64c.3 0 .59.04.88.13V9.4a6.33 6.33 0 00-1-.08A6.34 6.34 0 005 20.1a6.34 6.34 0 0010.86-4.43V8.76a8.16 8.16 0 004.77 1.52V6.83c-.36 0-.71-.05-1.04-.14z"/></svg>
          </a>
          <a href="/backoffice/login/" title="Back-Office AJIR" class="w-9 h-9 rounded-full bg-[#18354D] hover:bg-[#B8862B] text-white hover:text-[#0E2436] flex items-center justify-center transition">
            ${lucideIcon("lock", 16)}
          </a>
        </div>
      </div>
    </div>

    <div class="bg-[#0E2436] border-t border-white/10 py-6 text-center text-xs text-[#CBD5E1] px-4">
      &copy; 2026–2027 <strong class="text-white">AJIR Cameroun</strong> — ${escapeHtml(
        EVENT_META.fullName
      )} · ${escapeHtml(EVENT_META.venue)} · <span class="text-[#E3C58A] font-semibold">${escapeHtml(
    EVENT_META.signatureFr
  )}</span> · Tous droits réservés.
    </div>
  </footer>

  <!-- ==================== OFFICIAL VIDEO & MANIFESTO LIGHTBOX MODAL (#videoModal) ==================== -->
  <div id="videoModal" class="hidden fixed inset-0 z-50 bg-[#0E2436]/90 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
    <div class="bg-[#0E2436] border border-[#E3C58A]/35 rounded-2xl max-w-4xl w-full p-6 sm:p-8 text-white relative shadow-2xl my-auto">
      <button type="button" id="closeManifestoBtn" aria-label="Fermer" class="absolute top-4 right-4 z-10 w-9 h-9 rounded-full bg-white/10 hover:bg-[#B8862B] text-white hover:text-[#0E2436] flex items-center justify-center text-lg font-bold cursor-pointer transition">&times;</button>

      <div class="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
        <!-- Official Video Player (Square 1:1 MP4) -->
        <div class="md:col-span-6 flex flex-col items-center">
          <div class="w-full max-w-[368px] aspect-square rounded-xl overflow-hidden bg-[#091926] border border-[#E3C58A]/30 shadow-xl">
            <video
              id="manifestoVideoPlayer"
              src="/video/ajir-accueil.mp4"
              poster="/img/conf-hero.jpg"
              controls
              playsinline
              preload="metadata"
              class="w-full h-full object-contain bg-[#091926]"
            >
              Votre navigateur ne supporte pas la lecture vidéo HTML5.
              <a href="https://youtube.com/shorts/9uTyNg8zkf8" target="_blank" rel="noopener noreferrer" class="underline text-[#E3C58A]">Regarder sur YouTube</a>
            </video>
          </div>
          <a
            href="https://youtube.com/shorts/9uTyNg8zkf8"
            target="_blank"
            rel="noopener noreferrer"
            class="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#E3C58A] hover:text-white transition"
          >
            ${lucideIcon("external-link", 14)}
            <span>Ouvrir aussi sur YouTube Shorts</span>
          </a>
        </div>

        <!-- Manifesto Copy & CTA -->
        <div class="md:col-span-6 space-y-4">
          <div class="text-xs font-raleway font-bold uppercase tracking-[0.2em] text-[#E3C58A]">
            Vidéo Officielle · Édition Inaugurale
          </div>
          <h3 class="font-raleway font-bold text-2xl text-white leading-snug">
            De l'ambition à l'action — ${escapeHtml(EVENT_META.signatureFr)}
          </h3>
          <p class="text-sm text-[#E7ECF2] leading-relaxed">
            L'AJIR veut faire de la jeunesse africaine (18–40 ans) un véritable acteur de création de richesse : propriétaire d'entreprises, d'actifs et partie prenante des décisions économiques. Notre règle d'or : <strong class="text-white">Se former avant d'investir</strong>, dans la transparence et la maîtrise des risques.
          </p>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div class="rounded-lg bg-white/5 border border-white/10 p-3">
              <div class="font-raleway font-bold text-[#E3C58A] uppercase">Capital</div>
              <p class="text-[#CBD5E1] mt-1">Épargne et investissement responsable.</p>
            </div>
            <div class="rounded-lg bg-white/5 border border-white/10 p-3">
              <div class="font-raleway font-bold text-[#E3C58A] uppercase">Savoir</div>
              <p class="text-[#CBD5E1] mt-1">Gestion financière et accompagnement.</p>
            </div>
            <div class="rounded-lg bg-white/5 border border-white/10 p-3">
              <div class="font-raleway font-bold text-[#E3C58A] uppercase">Réseau</div>
              <p class="text-[#CBD5E1] mt-1">Entreprises, institutions et mentors.</p>
            </div>
          </div>
          <div class="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button type="button" id="closeManifestoBtn2" class="px-5 py-2.5 rounded-full border border-white/25 text-xs font-semibold text-white hover:border-[#E3C58A] cursor-pointer transition">Fermer</button>
            <a href="/billets/acheter/" class="px-6 py-2.5 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-xs font-raleway font-bold text-[#0E2436] transition">Réserver ma place</a>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- ==================== FLOATING AI ASSISTANT WIDGET ==================== -->
  <div
    id="ajir-ai-assistant-root"
    data-site-name="AJIR Cameroun"
    data-api-endpoint="/api/ai-assistant"
    data-primary-action-label="Réserver mon Pass"
    data-primary-action-url="/billets/acheter/"
    data-initial-mode="dock"
  ></div>

  <!-- ==================== FLOATING BACK-TO-TOP BUTTON ==================== -->
  <a href="#hero" id="backToTopBtn" class="fixed bottom-5 right-5 z-40 w-10 h-10 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] flex items-center justify-center shadow-lg opacity-0 pointer-events-none transition duration-300" aria-label="Haut de page">
    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 15l7-7 7 7"/></svg>
  </a>

  <script src="/js/ai-assistant.js" defer></script>
  <script>
    (function () {
      var header = document.getElementById('teHeader');
      var backBtn = document.getElementById('backToTopBtn');
      var navLinks = document.querySelectorAll('.te-nav-link');
      var sections = Array.from(navLinks).map(function (l) {
        return document.getElementById(l.dataset.section);
      }).filter(Boolean);

      function onScroll() {
        var y = window.scrollY;
        if (header && backBtn) {
          if (y > 80) {
            header.classList.add('te-header-scrolled');
            backBtn.classList.remove('opacity-0', 'pointer-events-none');
          } else {
            header.classList.remove('te-header-scrolled');
            backBtn.classList.add('opacity-0', 'pointer-events-none');
          }
        }
        var current = 'hero';
        for (var i = 0; i < sections.length; i++) {
          var sec = sections[i];
          if (y >= sec.offsetTop - 140) current = sec.id;
        }
        navLinks.forEach(function (l) {
          l.classList.toggle('is-active', l.dataset.section === current);
        });
      }
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();

      var mobBtn = document.getElementById('mobileMenuBtn');
      var mobMenu = document.getElementById('mobileMenu');
      if (mobBtn && mobMenu) {
        mobBtn.addEventListener('click', function () {
          var isHidden = mobMenu.classList.contains('hidden');
          mobMenu.classList.toggle('hidden', !isHidden);
          mobBtn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
        });
        mobMenu.querySelectorAll('a').forEach(function (a) {
          a.addEventListener('click', function () {
            mobMenu.classList.add('hidden');
            mobBtn.setAttribute('aria-expanded', 'false');
          });
        });
      }

      var tabBtns = document.querySelectorAll('.te-tab-btn');
      var scheduleList = document.getElementById('scheduleList');
      var leversPanel = document.getElementById('leversPanel');
      var rows = document.querySelectorAll('.schedule-row');
      tabBtns.forEach(function (btn) {
        btn.addEventListener('click', function () {
          tabBtns.forEach(function (b) { b.classList.remove('is-active'); });
          btn.classList.add('is-active');
          var tab = btn.dataset.tab;
          if (tab === 'levers') {
            if (scheduleList) scheduleList.classList.add('hidden');
            if (leversPanel) leversPanel.classList.remove('hidden');
          } else {
            if (leversPanel) leversPanel.classList.add('hidden');
            if (scheduleList) scheduleList.classList.remove('hidden');
            rows.forEach(function (r) {
              var show = tab === 'all' || r.dataset.period === tab;
              r.classList.toggle('hidden', !show);
            });
          }
        });
      });

      document.querySelectorAll('.faq-item').forEach(function (item) {
        var toggle = item.querySelector('.faq-toggle');
        var ans = item.querySelector('.faq-answer');
        var q = item.querySelector('.faq-question');
        var icon = item.querySelector('.faq-icon');
        if (!toggle || !ans || !q || !icon) return;
        toggle.addEventListener('click', function () {
          var opening = ans.classList.contains('hidden');
          document.querySelectorAll('.faq-item').forEach(function (other) {
            var oAns = other.querySelector('.faq-answer');
            var oQ = other.querySelector('.faq-question');
            var oIcon = other.querySelector('.faq-icon');
            var oToggle = other.querySelector('.faq-toggle');
            if (oAns) oAns.classList.add('hidden');
            if (oQ) {
              oQ.classList.remove('text-[#85601A]');
              oQ.classList.add('text-[#14324A]');
            }
            if (oIcon) {
              oIcon.textContent = '+';
              oIcon.classList.remove('bg-[#B8862B]', 'text-[#0E2436]', 'border-[#B8862B]');
              oIcon.classList.add('border-[#E2DACB]', 'text-[#14324A]');
            }
            if (oToggle) oToggle.setAttribute('aria-expanded', 'false');
          });
          if (opening) {
            ans.classList.remove('hidden');
            q.classList.remove('text-[#14324A]');
            q.classList.add('text-[#85601A]');
            icon.textContent = '\u2212';
            icon.classList.remove('border-[#E2DACB]', 'text-[#14324A]');
            icon.classList.add('bg-[#B8862B]', 'text-[#0E2436]', 'border-[#B8862B]');
            toggle.setAttribute('aria-expanded', 'true');
          }
        });
      });

      var videoModal = document.getElementById('videoModal');
      var videoPlayer = document.getElementById('manifestoVideoPlayer');
      var openM = document.getElementById('openManifestoBtn');
      var closeM1 = document.getElementById('closeManifestoBtn');
      var closeM2 = document.getElementById('closeManifestoBtn2');
      function closeVideoModal() {
        if (!videoModal) return;
        videoModal.classList.add('hidden');
        if (videoPlayer && typeof videoPlayer.pause === 'function') {
          videoPlayer.pause();
        }
      }
      if (videoModal && openM) {
        openM.addEventListener('click', function () {
          videoModal.classList.remove('hidden');
          if (videoPlayer && typeof videoPlayer.play === 'function') {
            var playPromise = videoPlayer.play();
            if (playPromise && typeof playPromise.catch === 'function') {
              playPromise.catch(function () {});
            }
          }
        });
        [closeM1, closeM2].forEach(function (b) {
          if (b) {
            b.addEventListener('click', closeVideoModal);
          }
        });
        videoModal.addEventListener('click', function (e) {
          if (e.target === videoModal) closeVideoModal();
        });
        document.addEventListener('keydown', function (e) {
          if (e.key === 'Escape' && !videoModal.classList.contains('hidden')) {
            closeVideoModal();
          }
        });
      }

      var subjectInput = document.getElementById('contactSubjectInput');
      document.querySelectorAll('.preset-contact-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (subjectInput && btn.dataset.presetSubject) {
            subjectInput.value = btn.dataset.presetSubject;
          }
        });
      });
    })();
  </script>
</body>
</html>`;
}

export function renderPrelaunchPage(params: PrelaunchPageParams): string {
  const { siteConfig, csrfToken, turnstileSiteKey, formValues } = params;
  const preferred = formValues?.preferredCategory || "GRAND_PUBLIC";
  const supportEmail = siteConfig.support_email || EVENT_META.defaultSupportEmail;

  const categoryOptions = [
    { value: "UNIVERSITE", label: "Pass Université (Étudiant)" },
    { value: "GRAND_PUBLIC", label: "Pass Grand Public" },
    { value: "ENTREPRISE_CADRE", label: "Package Entreprise / Cadre invité" },
    { value: "PARTENAIRE_MEDIA", label: "Partenaire / Média accrédité" },
  ]
    .map(
      (opt) =>
        `<option value="${opt.value}"${preferred === opt.value ? " selected" : ""}>${escapeHtml(
          opt.label
        )}</option>`
    )
    .join("");

  const turnstileHtml = turnstileSiteKey
    ? `<div class="cf-turnstile flex justify-center" data-sitekey="${escapeHtml(turnstileSiteKey)}"></div>
       <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`
    : "";

  return `
<div class="relative min-h-[calc(100vh-56px)] bg-white text-[#1C2833] flex flex-col items-center justify-center px-4 py-12 overflow-hidden">
  <!-- Subtle Corner Architectural Grid (TailAdmin Coming Soon layout in AJIR #14324A) -->
  <div
    class="pointer-events-none fixed top-0 right-0 w-96 h-72 opacity-80 [mask-image:radial-gradient(ellipse_at_top_right,black,transparent_75%)]"
    style="background-image: linear-gradient(to right, rgba(20, 50, 74, 0.05) 1px, transparent 1px), linear-gradient(to bottom, rgba(20, 50, 74, 0.05) 1px, transparent 1px); background-size: 44px 44px;"
  ></div>
  <div
    class="pointer-events-none fixed bottom-0 left-0 w-96 h-72 opacity-80 [mask-image:radial-gradient(ellipse_at_bottom_left,black,transparent_75%)]"
    style="background-image: linear-gradient(to right, rgba(20, 50, 74, 0.05) 1px, transparent 1px), linear-gradient(to bottom, rgba(20, 50, 74, 0.05) 1px, transparent 1px); background-size: 44px 44px;"
  ></div>

  <div class="relative z-10 w-full max-w-xl text-center space-y-6">
    <!-- Brand Mark -->
    <a href="/" class="inline-flex items-center gap-2.5" aria-label="AJIR Cameroun">
      <img src="/img/brand/ajir-icon.png" alt="" width="40" height="40" class="w-10 h-10 rounded-xl shadow-sm shrink-0" aria-hidden="true">
      <span class="inline-flex items-center gap-2">
        <img src="/img/brand/ajir-logo-light.png" alt="AJIR" class="h-6 sm:h-7 w-auto object-contain">
        <span class="font-raleway font-extrabold text-sm sm:text-base tracking-[0.14em] text-[#85601A] uppercase">CAMEROUN</span>
      </span>
    </a>

    <div class="space-y-3">
      <div class="text-xs font-bold uppercase tracking-[0.16em] text-[#85601A]">Liste d'attente officielle</div>
      <h1 class="font-raleway text-4xl sm:text-5xl font-extrabold tracking-tight text-[#14324A]">
        Ouverture imminente
      </h1>
      <p class="text-sm sm:text-base text-[#56626E] max-w-md mx-auto leading-relaxed">
        La billetterie officielle de la conférence inaugurale du <strong>${escapeHtml(
          EVENT_META.date
        )}</strong> (${escapeHtml(EVENT_META.venue)}) ouvre le <strong>15 janvier 2027</strong>. Laissez vos coordonnées pour être prévenu en priorité.
      </p>
    </div>

    <!-- Giant Countdown (DD : HH : MM : SS) -->
    <div class="py-3">
      <div class="font-raleway text-4xl sm:text-5xl font-extrabold tracking-tight text-[#14324A] tabular-nums">
        <span id="cs-d">--</span><span class="mx-1.5 text-[#B8862B]">:</span><span id="cs-h">--</span><span class="mx-1.5 text-[#B8862B]">:</span><span id="cs-m">--</span><span class="mx-1.5 text-[#B8862B]">:</span><span id="cs-s">--</span>
      </div>
      <div id="cs-label" class="text-sm font-medium text-[#56626E] mt-2">avant l'ouverture des ventes (${EVENT_META.maxCapacity} places limitées)</div>
    </div>

    <!-- Notify Me Form -->
    <div class="pt-2 space-y-4">
      <div class="text-xs font-medium text-[#56626E]">Ne manquez pas les premiers Pass Université et Grand Public</div>

      <form method="post" action="/prelancement" class="space-y-3 max-w-md mx-auto text-left">
        <input type="hidden" name="_csrf" value="${escapeHtml(csrfToken)}">
        <div class="hidden" aria-hidden="true">
          <input type="text" name="website" value="" tabindex="-1" autocomplete="off">
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            type="text"
            name="first_name"
            required
            maxlength="80"
            value="${escapeHtml(formValues?.firstName ?? "")}"
            placeholder="Prénom *"
            class="w-full h-11 px-4 rounded-xl border border-[#E2DACB] bg-white text-sm text-[#1C2833] placeholder-[#56626E] focus:outline-none focus:border-[#B8862B] focus:ring-2 focus:ring-[#B8862B]/20"
          >
          <input
            type="text"
            name="last_name"
            required
            maxlength="80"
            value="${escapeHtml(formValues?.lastName ?? "")}"
            placeholder="Nom *"
            class="w-full h-11 px-4 rounded-xl border border-[#E2DACB] bg-white text-sm text-[#1C2833] placeholder-[#56626E] focus:outline-none focus:border-[#B8862B] focus:ring-2 focus:ring-[#B8862B]/20"
          >
        </div>

        <select name="preferred_category" aria-label="Catégorie souhaitée" class="w-full h-11 px-4 rounded-xl border border-[#E2DACB] bg-white text-sm text-[#1C2833] focus:outline-none focus:border-[#B8862B] focus:ring-2 focus:ring-[#B8862B]/20">
          ${categoryOptions}
        </select>

        <div class="flex flex-col sm:flex-row items-center gap-2.5">
          <input
            type="email"
            name="email"
            required
            maxlength="200"
            value="${escapeHtml(formValues?.email ?? "")}"
            placeholder="Votre adresse e-mail *"
            class="w-full h-11 px-4 rounded-xl border border-[#E2DACB] bg-white text-sm text-[#1C2833] placeholder-[#56626E] focus:outline-none focus:border-[#B8862B] focus:ring-2 focus:ring-[#B8862B]/20"
          >
          <button type="submit" class="w-full sm:w-auto h-11 px-6 rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 shadow-xs cursor-pointer transition">
            ${lucideIcon("bell", 16)}
            <span>Me prévenir</span>
          </button>
        </div>

        ${turnstileHtml}
      </form>
    </div>

    <div class="pt-6 text-xs text-[#56626E] space-y-3">
      <div>Support : <a href="mailto:${escapeHtml(supportEmail)}" class="text-[#85601A] font-semibold hover:underline">${escapeHtml(
    supportEmail
  )}</a></div>
      <div>
        <a href="/" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-[#E2DACB] bg-[#FAF7F0] text-[#14324A] font-semibold hover:border-[#B8862B] transition">
          ${lucideIcon("arrow-left", 14)}
          <span>Retour à la présentation de la conférence</span>
        </a>
      </div>
    </div>
  </div>

  <script>
    (function () {
      var target = new Date("2027-01-15T09:00:00+01:00").getTime();
      function pad(n) { return String(n).padStart(2, "0"); }
      function tick() {
        var diff = Math.max(0, target - Date.now());
        var d = Math.floor(diff / 86400000);
        var h = Math.floor((diff % 86400000) / 3600000);
        var m = Math.floor((diff % 3600000) / 60000);
        var s = Math.floor((diff % 60000) / 1000);
        var dEl = document.getElementById("cs-d");
        var hEl = document.getElementById("cs-h");
        var mEl = document.getElementById("cs-m");
        var sEl = document.getElementById("cs-s");
        var lEl = document.getElementById("cs-label");
        if (dEl) dEl.textContent = pad(d);
        if (hEl) hEl.textContent = pad(h);
        if (mEl) mEl.textContent = pad(m);
        if (sEl) sEl.textContent = pad(s);
        if (lEl) lEl.textContent = d + " jours restants avant l'ouverture des ventes (15 janv. 2027)";
      }
      tick();
      setInterval(tick, 1000);
    })();
  </script>
</div>`;
}

export function renderLegalPage(params: LegalPageParams): string {
  const { page, siteConfig } = params;
  const supportEmail = siteConfig.support_email || EVENT_META.defaultSupportEmail;
  const supportPhone = siteConfig.support_phone || EVENT_META.defaultSupportPhone;

  if (page === "cgv") {
    return `
<div class="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
  <div>
    <a href="/" class="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-[#E2DACB] bg-[#FAF7F0] text-xs font-semibold text-[#14324A] hover:border-[#B8862B] transition">
      ${lucideIcon("arrow-left", 15)}
      <span>Retour à l'accueil</span>
    </a>
  </div>

  <article class="bg-white rounded-2xl shadow-sm border border-[#E2DACB] p-6 sm:p-10 space-y-6">
    <header class="border-b border-[#EDE7DA] pb-5 space-y-2">
      <div class="text-xs font-bold uppercase tracking-[0.16em] text-[#85601A]">Cadre contractuel</div>
      <h1 class="font-raleway text-2xl sm:text-3xl font-extrabold text-[#14324A]">Conditions Générales de Vente (CGV)</h1>
      <p class="text-sm text-[#56626E]">Conférence inaugurale ${escapeHtml(EVENT_META.brandName)} · ${escapeHtml(
        EVENT_META.date
      )} · ${escapeHtml(EVENT_META.venue)}</p>
    </header>

    <section class="space-y-2">
      <h2 class="font-raleway text-lg font-bold text-[#14324A]">1. Objet et capacité</h2>
      <p class="text-sm text-[#1C2833] leading-relaxed">
        La présente plateforme assure l'émission officielle et nominative des billets d'accès à la <strong>${escapeHtml(
          EVENT_META.title
        )}</strong> organisée par <strong>${escapeHtml(EVENT_META.brandName)}</strong> (${escapeHtml(
          EVENT_META.fullName
        )}), prévue le <strong>${escapeHtml(EVENT_META.date)}</strong> (${escapeHtml(
          EVENT_META.hours
        )}) au <strong>${escapeHtml(EVENT_META.venueDetail)}</strong>, dans la limite stricte de <strong>${
          EVENT_META.maxCapacity
        } participants</strong>.
      </p>
    </section>

    <section class="space-y-2">
      <h2 class="font-raleway text-lg font-bold text-[#14324A]">2. Catégories d'accès et tarification</h2>
      <p class="text-sm text-[#1C2833] leading-relaxed">Les tarifs applicables sont exprimés en Francs CFA (XAF) toutes taxes comprises :</p>
      <ul class="list-disc pl-5 space-y-1.5 text-sm text-[#1C2833]">
        <li><strong>Pass Université (Étudiant)</strong> : tarif préférentiel pour les étudiants ; présentation de la carte étudiante recommandée lors du contrôle d'accès.</li>
        <li><strong>Pass Grand Public</strong> : accès nominatif complet aux 6 heures de conférences, tables rondes et réseautage.</li>
        <li><strong>Packages Entreprises (200 000, 400 000 et 800 000 FCFA)</strong> : souscription par convention écrite avec le Pôle 5 (Sponsoring et Entreprises) et règlement sur facture auprès du Pôle Finance.</li>
        <li><strong>Accès protocolaires non payants</strong> : réservés exclusivement aux invités officiels, intervenants, partenaires et médias accrédités après validation du comité.</li>
      </ul>
    </section>

    <section class="space-y-2">
      <h2 class="font-raleway text-lg font-bold text-[#14324A]">3. Paiement et sécurité (CinetPay)</h2>
      <p class="text-sm text-[#1C2833] leading-relaxed">
        Toute commande créée bloque temporairement les places pendant <strong>${
          EVENT_META.reservationMinutes
        } minutes</strong> pour finaliser le paiement en ligne via l'agrégateur agréé <strong>CinetPay</strong> (MTN Mobile Money, Orange Money, Visa/Mastercard). Aucune donnée bancaire ou code secret Mobile Money n'est conservé par AJIR Cameroun. La commande n'est confirmée qu'après vérification serveur à serveur.
      </p>
    </section>

    <section class="space-y-2">
      <h2 class="font-raleway text-lg font-bold text-[#14324A]">4. Billet nominatif et contrôle d'accès</h2>
      <p class="text-sm text-[#1C2833] leading-relaxed">
        Chaque billet comporte un code QR unique signé numériquement et valable pour une seule entrée en Salle Hiali. Les listes officielles sont arrêtées au jalon du <strong>${escapeHtml(
          EVENT_META.freezeDate
        )}</strong>.
      </p>
    </section>

    <section class="space-y-2">
      <h2 class="font-raleway text-lg font-bold text-[#14324A]">5. Principe pédagogique, transparence et remboursement</h2>
      <p class="text-sm text-[#1C2833] leading-relaxed">
        La conférence respecte le principe fondateur : « ${escapeHtml(
          EVENT_META.principle
        )} ». Les recettes nettes de billetterie sont réparties à ${EVENT_META.allocation.caissePct} % Caisse AJIR Cameroun, ${
          EVENT_META.allocation.comitePct
        } % Comité d'organisation et ${
          EVENT_META.allocation.orphelinatPct
        } % Dons à l'orphelinat. Les billets confirmés sont nominatifs et non remboursables, sauf annulation officielle de l'événement ou erreur technique avérée de double facturation. Assistance : <a href="mailto:${escapeHtml(
          supportEmail
        )}" class="text-[#85601A] font-semibold underline">${escapeHtml(supportEmail)}</a> · ${escapeHtml(
          supportPhone
        )}.
      </p>
    </section>
  </article>
</div>`;
  }

  return `
<div class="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
  <div>
    <a href="/" class="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-[#E2DACB] bg-[#FAF7F0] text-xs font-semibold text-[#14324A] hover:border-[#B8862B] transition">
      ${lucideIcon("arrow-left", 15)}
      <span>Retour à l'accueil</span>
    </a>
  </div>

  <article class="bg-white rounded-2xl shadow-sm border border-[#E2DACB] p-6 sm:p-10 space-y-6">
    <header class="border-b border-[#EDE7DA] pb-5 space-y-2">
      <div class="text-xs font-bold uppercase tracking-[0.16em] text-[#85601A]">Informations légales</div>
      <h1 class="font-raleway text-2xl sm:text-3xl font-extrabold text-[#14324A]">Mentions Légales &amp; Protection des Données</h1>
    </header>

    <section class="space-y-2">
      <h2 class="font-raleway text-lg font-bold text-[#14324A]">1. Éditeur de la plateforme</h2>
      <p class="text-sm text-[#1C2833] leading-relaxed">
        <strong>Éditeur :</strong> ${escapeHtml(EVENT_META.brandName)} (${escapeHtml(
          EVENT_META.fullName
        )}) — Comité d'organisation de la Conférence inaugurale du <strong>${escapeHtml(
          EVENT_META.date
        )}</strong> (${escapeHtml(EVENT_META.venueDetail)}, ${escapeHtml(EVENT_META.city)}).
      </p>
      <p class="text-sm text-[#1C2833] leading-relaxed">
        <strong>Contact officiel :</strong> <a href="mailto:${escapeHtml(
          supportEmail
        )}" class="text-[#85601A] font-semibold underline">${escapeHtml(supportEmail)}</a> | ${escapeHtml(
          supportPhone
        )}
      </p>
    </section>

    <section class="space-y-2">
      <h2 class="font-raleway text-lg font-bold text-[#14324A]">2. Hébergement et sécurité technique</h2>
      <p class="text-sm text-[#1C2833] leading-relaxed">
        La plateforme est hébergée sur l'infrastructure sécurisée <strong>Cloudflare</strong> (Cloudflare Workers et base de données Cloudflare D1) avec chiffrement HTTPS de bout en bout. Les paiements en ligne sont traités par l'agrégateur agréé <strong>CinetPay</strong>.
      </p>
    </section>

    <section class="space-y-2">
      <h2 class="font-raleway text-lg font-bold text-[#14324A]">3. Finalité et protection des données collectées</h2>
      <p class="text-sm text-[#1C2833] leading-relaxed">
        Les données saisies lors de l'inscription (nom, prénom, e-mail, téléphone, établissement/organisation) et via les formulaires publics sont utilisées exclusivement pour l'émission des e-billets nominatifs, le suivi comptable, le contrôle d'accès le jour de l'événement et la communication liée à la conférence. Aucune donnée n'est cédée ou revendue à des tiers.
      </p>
    </section>

    <section class="space-y-2">
      <h2 class="font-raleway text-lg font-bold text-[#14324A]">4. Conservation &amp; exercice des droits</h2>
      <p class="text-sm text-[#1C2833] leading-relaxed">
        L'accès aux données est restreint aux responsables habilités d'AJIR Cameroun. Pour exercer vos droits d'accès ou de rectification, écrivez à <a href="mailto:${escapeHtml(
          supportEmail
        )}" class="text-[#85601A] font-semibold underline">${escapeHtml(
          supportEmail
        )}</a> ou consultez nos <a href="/cgv/" class="text-[#85601A] font-semibold underline">Conditions Générales de Vente</a>.
      </p>
    </section>
  </article>
</div>`;
}
