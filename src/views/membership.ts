/**
 * Public shareable AJIR Cameroun Membership Application form (/rejoindre/ & /adhesion/),
 * Confirmation view, and Back-Office Membership Management view (/backoffice/adhesions/).
 *
 * Strictly adheres to AJIR Charte Graphique v1.0:
 * - #0E2436 / #14324A navy, #B8862B gold CTA with #0E2436 bold text (never white text on gold)
 * - #85601A gold text on light surfaces, #E3C58A on dark surfaces, #FAF7F0 / #F6F1E7 sable backgrounds
 * - Official logo lockup (wordmark + small CAMEROUN bottom-left, NO square pictogram)
 * - Zero emojis, zero forbidden words, French signature only ("Arrête d'attendre. AJIR.")
 */
import { AJIR_GRADES, AJIR_LEVERS, EVENT_META, POLES } from "../data/event";
import { ajirSunArcsSvg, lucideIcon } from "../lib/brand";
import { escapeHtml, formatDoualaDateTime } from "../lib/format";
import {
  MEMBERSHIP_AGE_BRACKETS,
  MEMBERSHIP_ENGAGEMENT_LABELS,
  MEMBERSHIP_ENGAGEMENT_OPTIONS,
  MEMBERSHIP_GRADE_LABELS,
  MEMBERSHIP_PROFILE_LABELS,
  MEMBERSHIP_REFERRAL_OPTIONS,
  MEMBERSHIP_RESIDENCE_LABELS,
  MEMBERSHIP_STATUS_LABELS,
  parseInterestsJson,
} from "../lib/membership";
import type {
  MembershipAgeBracket,
  MembershipApplicationRecord,
  MembershipEngagementType,
  MembershipGradeCode,
  MembershipProfileType,
  MembershipResidenceZone,
  MembershipStatus,
  SiteConfigRecord,
} from "../types";

export interface MembershipFormValues {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  age_bracket: MembershipAgeBracket;
  residence_zone: MembershipResidenceZone;
  city_country: string;
  profile_type: MembershipProfileType;
  organization_sector: string;
  linkedin_url: string;
  engagement_type: MembershipEngagementType;
  desired_grade: MembershipGradeCode;
  interests: string[];
  preferred_pole: string;
  motivation: string;
  referral_source: string;
  accepted_charter: boolean;
}

export interface MembershipFormPageParams {
  csrfToken: string;
  cspNonce?: string;
  siteConfig: SiteConfigRecord;
  siteBaseUrl: string;
  turnstileSiteKey?: string;
  values?: Partial<MembershipFormValues>;
  errors?: string[];
}

export interface MembershipConfirmationParams {
  application: MembershipApplicationRecord;
  siteConfig: SiteConfigRecord;
  siteBaseUrl: string;
  cspNonce?: string;
}

export interface BackofficeMembershipsParams {
  applications: MembershipApplicationRecord[];
  counts: {
    total: number;
    newCount: number;
    reviewingCount: number;
    approvedCount: number;
    rejectedCount: number;
  };
  filters: {
    q: string;
    status: string;
    engagement: string;
    grade: string;
  };
  csrfToken: string;
  cspNonce?: string;
  shareUrl: string;
}

const DEFAULT_FORM_VALUES: MembershipFormValues = {
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  age_bracket: "25-30",
  residence_zone: "CAMEROUN",
  city_country: "",
  profile_type: "JEUNE_ACTIF",
  organization_sector: "",
  linkedin_url: "",
  engagement_type: "MEMBRE_ADHERENT",
  desired_grade: "EVEIL",
  interests: ["Formation", "Réseautage"],
  preferred_pole: "",
  motivation: "",
  referral_source: "",
  accepted_charter: false,
};

function normalizeBaseUrl(raw: string): string {
  return (raw || "https://ajir-cameroun.merlodassi36.workers.dev").replace(/\/+$/, "");
}

function renderStatusPill(status: MembershipStatus): string {
  const styles: Record<MembershipStatus, string> = {
    NEW: "bg-[#FBF4E4] border-[#E3C58A] text-[#85601A]",
    REVIEWING: "bg-[#F6F1E7] border-[#E2DACB] text-[#14324A]",
    APPROVED: "bg-[#EAF3EE] border-[#BBD6C6] text-[#2B6A4C]",
    REJECTED: "bg-[#FDECEC] border-[#F5C2C0] text-[#B3261E]",
  };
  return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${
    styles[status] ?? styles.NEW
  }">${escapeHtml(MEMBERSHIP_STATUS_LABELS[status] ?? status)}</span>`;
}

export function renderMembershipFormPage(params: MembershipFormPageParams): string {
  const v: MembershipFormValues = {
    ...DEFAULT_FORM_VALUES,
    ...(params.values ?? {}),
    interests: params.values?.interests ?? DEFAULT_FORM_VALUES.interests,
  };
  const errors = params.errors ?? [];
  const supportEmail = params.siteConfig.support_email || EVENT_META.defaultSupportEmail;
  const supportPhone = params.siteConfig.support_phone || EVENT_META.defaultSupportPhone;
  const shareUrl = `${normalizeBaseUrl(params.siteBaseUrl)}/rejoindre/`;

  const inputCls =
    "w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E2DACB] text-sm text-[#1C2833] placeholder:text-[#7B8794] focus:outline-none focus:border-[#B8862B] focus:ring-2 focus:ring-[#B8862B]/20 transition";
  const labelCls = "block text-xs font-bold uppercase tracking-wider text-[#14324A] mb-1.5";

  const errorsHtml =
    errors.length > 0
      ? `<div class="rounded-xl bg-[#FDECEC] border border-[#F5C2C0] p-4 text-sm text-[#B3261E] space-y-1.5" role="alert">
          <div class="flex items-center gap-2 font-bold">
            ${lucideIcon("alert-triangle", 17)}
            <span>Veuillez vérifier les champs suivants :</span>
          </div>
          <ul class="list-disc pl-6 space-y-1 text-xs sm:text-sm">
            ${errors.map((e) => `<li>${escapeHtml(e)}</li>`).join("")}
          </ul>
        </div>`
      : "";

  const ageOptionsHtml = MEMBERSHIP_AGE_BRACKETS.map(
    (item) =>
      `<option value="${item.value}"${v.age_bracket === item.value ? " selected" : ""}>${escapeHtml(
        item.label
      )}</option>`
  ).join("");

  const profileOptionsHtml = (
    Object.entries(MEMBERSHIP_PROFILE_LABELS) as Array<[MembershipProfileType, string]>
  )
    .map(
      ([val, label]) =>
        `<option value="${val}"${v.profile_type === val ? " selected" : ""}>${escapeHtml(
          label
        )}</option>`
    )
    .join("");

  const engagementCardsHtml = MEMBERSHIP_ENGAGEMENT_OPTIONS.map((opt) => {
    const checked = v.engagement_type === opt.value;
    return `<label class="relative flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition ${
      checked
        ? "border-[#B8862B] bg-[#FAF7F0] shadow-2xs"
        : "border-[#E2DACB] bg-white hover:border-[#B8862B]/60"
    }">
      <input
        type="radio"
        name="engagement_type"
        value="${opt.value}"
        ${checked ? "checked" : ""}
        required
        class="mt-1 accent-[#B8862B] w-4 h-4 shrink-0 cursor-pointer"
      >
      <span class="min-w-0">
        <span class="block text-sm font-bold text-[#14324A]">${escapeHtml(opt.label)}</span>
        <span class="block text-xs text-[#56626E] leading-relaxed mt-0.5">${escapeHtml(
          opt.desc
        )}</span>
      </span>
    </label>`;
  }).join("");

  const gradeCardsHtml = AJIR_GRADES.map((g) => {
    const checked = v.desired_grade === g.code;
    return `<label class="relative flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition ${
      checked
        ? "border-[#B8862B] bg-[#FAF7F0] shadow-2xs"
        : "border-[#E2DACB] bg-white hover:border-[#B8862B]/60"
    }">
      <input
        type="radio"
        name="desired_grade"
        value="${g.code}"
        ${checked ? "checked" : ""}
        required
        class="mt-1 accent-[#B8862B] w-4 h-4 shrink-0 cursor-pointer"
      >
      <span class="min-w-0">
        <span class="block text-xs font-bold uppercase tracking-wider text-[#85601A]">${escapeHtml(
          g.name
        )}</span>
        <span class="block text-sm font-bold text-[#14324A] mt-0.5">${escapeHtml(g.title)}</span>
        <span class="block text-xs text-[#56626E] leading-relaxed mt-1">${escapeHtml(
          g.summary
        )}</span>
      </span>
    </label>`;
  }).join("");

  const leversHtml = AJIR_LEVERS.map((lever) => {
    const checked = v.interests.includes(lever.name);
    return `<label class="flex items-start gap-2.5 p-3 rounded-xl border border-[#E2DACB] bg-white hover:border-[#B8862B]/60 cursor-pointer transition">
      <input
        type="checkbox"
        name="interests"
        value="${escapeHtml(lever.name)}"
        ${checked ? "checked" : ""}
        class="mt-0.5 accent-[#B8862B] w-4 h-4 shrink-0 cursor-pointer"
      >
      <span class="min-w-0">
        <span class="block text-xs font-bold text-[#14324A]">${escapeHtml(
          lever.num
        )} · ${escapeHtml(lever.name)}</span>
        <span class="block text-[11px] text-[#56626E] leading-snug mt-0.5">${escapeHtml(
          lever.desc
        )}</span>
      </span>
    </label>`;
  }).join("");

  const polesOptionsHtml = [
    `<option value=""${v.preferred_pole === "" ? " selected" : ""}>Aucun pôle spécifique — Orientation par le comité AJIR</option>`,
    ...POLES.map((p) => {
      const val = `${p.num} — ${p.name}`;
      return `<option value="${escapeHtml(val)}"${
        v.preferred_pole === val ? " selected" : ""
      }>${escapeHtml(val)}</option>`;
    }),
  ].join("");

  const referralOptionsHtml = [
    `<option value=""${v.referral_source === "" ? " selected" : ""}>Sélectionner une option</option>`,
    ...MEMBERSHIP_REFERRAL_OPTIONS.map(
      (opt) =>
        `<option value="${escapeHtml(opt)}"${
          v.referral_source === opt ? " selected" : ""
        }>${escapeHtml(opt)}</option>`
    ),
  ].join("");

  const turnstileHtml = params.turnstileSiteKey
    ? `<div class="cf-turnstile" data-sitekey="${escapeHtml(params.turnstileSiteKey)}"></div>
       <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`
    : "";

  return `
<div class="min-h-screen bg-[#FAF7F0] text-[#1C2833] pb-16">
  <!-- Institutional Navy Hero Banner (Shareable Form Header) -->
  <section class="relative bg-[#0E2436] text-white overflow-hidden border-b border-white/10">
    <div class="pointer-events-none absolute -right-24 -bottom-24 w-[420px] h-[420px] opacity-40">
      ${ajirSunArcsSvg("w-full h-full")}
    </div>
    <div class="relative z-10 max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-11">
      <div class="flex items-center justify-between gap-4 mb-7">
        <a href="/" class="inline-flex flex-col items-start leading-none" aria-label="AJIR Cameroun — Accueil">
          <img src="/img/brand/ajir-logo-dark.png" alt="AJIR" class="h-7 sm:h-8 w-auto object-contain">
          <span class="mt-0.5 text-[9.5px] sm:text-[10px] font-raleway font-bold tracking-[0.22em] text-[#E3C58A] uppercase leading-none">
            CAMEROUN
          </span>
        </a>
        <a href="/" class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-semibold text-[#E7ECF2] transition">
          ${lucideIcon("arrow-left", 14)}
          <span>Site officiel</span>
        </a>
      </div>

      <div class="space-y-3 max-w-2xl">
        <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-[#E3C58A]/35 text-[11px] font-bold uppercase tracking-[0.16em] text-[#E3C58A]">
          ${lucideIcon("award", 13)}
          <span>Formulaire officiel d'adhésion au mouvement AJIR</span>
        </div>
        <h1 class="font-raleway text-2xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
          Rejoindre l'Alliance AJIR Cameroun
        </h1>
        <p class="text-sm sm:text-base text-[#CBD5E1] leading-relaxed">
          ${escapeHtml(EVENT_META.fullName)}. Ce formulaire est dédié aux jeunes (18–40 ans), bénévoles, clubs universitaires et mentors souhaitant <strong class="text-white">devenir membres actifs d'AJIR Cameroun</strong> (${escapeHtml(EVENT_META.cap2027)}).
        </p>
      </div>

      <!-- Pillars strip -->
      <div class="mt-6 flex flex-wrap items-center gap-2 text-xs">
        <span class="px-3 py-1 rounded-full bg-[#14324A] border border-white/15 text-[#E3C58A] font-semibold">Pilier 1 · Capital</span>
        <span class="px-3 py-1 rounded-full bg-[#14324A] border border-white/15 text-[#E3C58A] font-semibold">Pilier 2 · Savoir</span>
        <span class="px-3 py-1 rounded-full bg-[#14324A] border border-white/15 text-[#E3C58A] font-semibold">Pilier 3 · Réseau</span>
        <span class="px-3 py-1 rounded-full bg-white/5 border border-white/15 text-[#CBD5E1]">Cameroun &amp; Diaspora</span>
      </div>
    </div>
  </section>

  <!-- Main Form Container -->
  <div class="max-w-3xl mx-auto px-4 sm:px-6 -mt-5 relative z-20 space-y-5">
    <!-- Explicit Distinction Notice (Membership vs Conference Ticket) -->
    <div class="rounded-2xl bg-white border border-[#E2DACB] shadow-xs px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div class="flex items-start gap-2.5 text-xs sm:text-sm text-[#14324A]">
        <span class="text-[#85601A] shrink-0 mt-0.5">${lucideIcon("info", 17)}</span>
        <span>
          <strong>Adhésion au mouvement AJIR</strong> (formulaire distinct de la billetterie). Pour réserver une place à la conférence inaugurale du ${escapeHtml(
            EVENT_META.date
          )}, utilisez la billetterie dédiée.
        </span>
      </div>
      <a href="/billets/acheter/" class="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F6F1E7] hover:bg-[#EDE7DA] border border-[#E2DACB] text-xs font-bold text-[#14324A] whitespace-nowrap shrink-0 transition">
        ${lucideIcon("ticket", 14)}
        <span>Billetterie conférence</span>
      </a>
    </div>

    ${errorsHtml}

    <form method="post" action="/rejoindre/" class="space-y-6" novalidate>
      <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
      <div class="hidden" aria-hidden="true">
        <label for="membership_website">Ne pas remplir</label>
        <input id="membership_website" type="text" name="website" value="" tabindex="-1" autocomplete="off">
      </div>

      <!-- STEP 1: Identity & Contact -->
      <div class="rounded-2xl bg-white border border-[#E2DACB] shadow-xs p-5 sm:p-7 space-y-5">
        <div class="border-b border-[#EDE7DA] pb-3.5">
          <div class="text-[11px] font-bold uppercase tracking-[0.16em] text-[#85601A]">Étape 1 sur 4</div>
          <h2 class="font-raleway text-lg sm:text-xl font-bold text-[#14324A] mt-0.5">
            Identité et coordonnées
          </h2>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label for="first_name" class="${labelCls}">Prénom <span class="text-[#B3261E]">*</span></label>
            <input id="first_name" name="first_name" type="text" required maxlength="80" autocomplete="given-name" placeholder="Ex. Aminata" value="${escapeHtml(
              v.first_name
            )}" class="${inputCls}">
          </div>
          <div>
            <label for="last_name" class="${labelCls}">Nom <span class="text-[#B3261E]">*</span></label>
            <input id="last_name" name="last_name" type="text" required maxlength="80" autocomplete="family-name" placeholder="Ex. Nkeng" value="${escapeHtml(
              v.last_name
            )}" class="${inputCls}">
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label for="email" class="${labelCls}">Adresse e-mail <span class="text-[#B3261E]">*</span></label>
            <input id="email" name="email" type="email" required maxlength="180" autocomplete="email" placeholder="prenom.nom@exemple.com" value="${escapeHtml(
              v.email
            )}" class="${inputCls}">
          </div>
          <div>
            <label for="phone" class="${labelCls}">Téléphone / WhatsApp <span class="text-[#B3261E]">*</span></label>
            <input id="phone" name="phone" type="tel" required maxlength="32" autocomplete="tel" placeholder="+237 6XX XXX XXX" value="${escapeHtml(
              v.phone
            )}" class="${inputCls}">
            <p class="text-[11px] text-[#56626E] mt-1">Numéro joignable sur WhatsApp pour le suivi de votre intégration.</p>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label for="age_bracket" class="${labelCls}">Tranche d'âge <span class="text-[#B3261E]">*</span></label>
            <select id="age_bracket" name="age_bracket" required class="${inputCls}">
              ${ageOptionsHtml}
            </select>
          </div>
          <div>
            <label for="residence_zone" class="${labelCls}">Zone de résidence <span class="text-[#B3261E]">*</span></label>
            <select id="residence_zone" name="residence_zone" required class="${inputCls}">
              <option value="CAMEROUN"${v.residence_zone === "CAMEROUN" ? " selected" : ""}>Cameroun</option>
              <option value="DIASPORA"${v.residence_zone === "DIASPORA" ? " selected" : ""}>Diaspora</option>
            </select>
          </div>
          <div>
            <label for="city_country" class="${labelCls}">Ville et pays <span class="text-[#B3261E]">*</span></label>
            <input id="city_country" name="city_country" type="text" required maxlength="120" placeholder="Ex. Douala, Cameroun" value="${escapeHtml(
              v.city_country
            )}" class="${inputCls}">
          </div>
        </div>
      </div>

      <!-- STEP 2: Profile & Background -->
      <div class="rounded-2xl bg-white border border-[#E2DACB] shadow-xs p-5 sm:p-7 space-y-5">
        <div class="border-b border-[#EDE7DA] pb-3.5">
          <div class="text-[11px] font-bold uppercase tracking-[0.16em] text-[#85601A]">Étape 2 sur 4</div>
          <h2 class="font-raleway text-lg sm:text-xl font-bold text-[#14324A] mt-0.5">
            Profil et activité actuelle
          </h2>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label for="profile_type" class="${labelCls}">Situation actuelle <span class="text-[#B3261E]">*</span></label>
            <select id="profile_type" name="profile_type" required class="${inputCls}">
              ${profileOptionsHtml}
            </select>
          </div>
          <div>
            <label for="organization_sector" class="${labelCls}">Université, entreprise ou secteur</label>
            <input id="organization_sector" name="organization_sector" type="text" maxlength="160" placeholder="Ex. ESSEC Douala / Finance / BTP / Numérique" value="${escapeHtml(
              v.organization_sector
            )}" class="${inputCls}">
          </div>
        </div>

        <div>
          <label for="linkedin_url" class="${labelCls}">Profil LinkedIn ou site professionnel (optionnel)</label>
          <input id="linkedin_url" name="linkedin_url" type="url" maxlength="250" placeholder="https://www.linkedin.com/in/votre-profil" value="${escapeHtml(
            v.linkedin_url
          )}" class="${inputCls}">
        </div>
      </div>

      <!-- STEP 3: Engagement & Member Grade -->
      <div class="rounded-2xl bg-white border border-[#E2DACB] shadow-xs p-5 sm:p-7 space-y-6">
        <div class="border-b border-[#EDE7DA] pb-3.5">
          <div class="text-[11px] font-bold uppercase tracking-[0.16em] text-[#85601A]">Étape 3 sur 4</div>
          <h2 class="font-raleway text-lg sm:text-xl font-bold text-[#14324A] mt-0.5">
            Votre engagement au sein d'AJIR
          </h2>
        </div>

        <div class="space-y-2.5">
          <span class="${labelCls}">Comment souhaitez-vous rejoindre AJIR ? <span class="text-[#B3261E]">*</span></span>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            ${engagementCardsHtml}
          </div>
        </div>

        <div class="space-y-2.5">
          <span class="${labelCls}">Grade membre souhaité dans le parcours AJIR <span class="text-[#B3261E]">*</span></span>
          <p class="text-xs text-[#56626E]">Le parcours membre AJIR s'articule en 4 grades progressifs selon votre niveau de maturité financière et entrepreneuriale.</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            ${gradeCardsHtml}
          </div>
        </div>

        <div class="space-y-2.5">
          <span class="${labelCls}">Leviers AJIR qui vous intéressent le plus</span>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            ${leversHtml}
          </div>
        </div>

        <div>
          <label for="preferred_pole" class="${labelCls}">Pôle opérationnel souhaité (si vous souhaitez contribuer activement)</label>
          <select id="preferred_pole" name="preferred_pole" class="${inputCls}">
            ${polesOptionsHtml}
          </select>
        </div>
      </div>

      <!-- STEP 4: Motivation & Charter -->
      <div class="rounded-2xl bg-white border border-[#E2DACB] shadow-xs p-5 sm:p-7 space-y-5">
        <div class="border-b border-[#EDE7DA] pb-3.5">
          <div class="text-[11px] font-bold uppercase tracking-[0.16em] text-[#85601A]">Étape 4 sur 4</div>
          <h2 class="font-raleway text-lg sm:text-xl font-bold text-[#14324A] mt-0.5">
            Motivation et adhésion à la charte
          </h2>
        </div>

        <div>
          <label for="motivation" class="${labelCls}">
            Pourquoi souhaitez-vous rejoindre AJIR Cameroun ? <span class="text-[#B3261E]">*</span>
          </label>
          <textarea
            id="motivation"
            name="motivation"
            rows="4"
            required
            minlength="20"
            maxlength="1500"
            placeholder="Présentez en quelques lignes vos objectifs, ce que vous souhaitez apprendre ou bâtir avec le réseau AJIR, et comment vous envisagez de contribuer..."
            class="${inputCls} resize-y min-h-[116px]"
          >${escapeHtml(v.motivation)}</textarea>
          <div class="flex items-center justify-between text-[11px] text-[#56626E] mt-1">
            <span>Minimum 20 caractères (1 500 max.).</span>
            <span id="motivation-counter" class="tabular-nums font-semibold">${v.motivation.length} / 1 500</span>
          </div>
        </div>

        <div>
          <label for="referral_source" class="${labelCls}">Comment avez-vous connu AJIR Cameroun ?</label>
          <select id="referral_source" name="referral_source" class="${inputCls}">
            ${referralOptionsHtml}
          </select>
        </div>

        <!-- Charter Commitment Box -->
        <div class="rounded-xl bg-[#F6F1E7] border border-[#E2DACB] p-4 space-y-3">
          <div class="text-xs font-bold uppercase tracking-wider text-[#14324A] flex items-center gap-2">
            ${lucideIcon("shield-check", 16, "text-[#85601A]")}
            <span>Charte éthique et valeurs AJIR</span>
          </div>
          <p class="text-xs text-[#1C2833] leading-relaxed">
            <strong>Valeurs :</strong> Intégrité, Discipline, Excellence, Solidarité, Transmission.<br>
            <strong>Principe fondateur :</strong> « ${escapeHtml(EVENT_META.principle)} »
          </p>
          <label class="flex items-start gap-2.5 cursor-pointer pt-1">
            <input
              type="checkbox"
              name="accepted_charter"
              value="1"
              ${v.accepted_charter ? "checked" : ""}
              required
              class="mt-0.5 accent-[#B8862B] w-4 h-4 shrink-0 cursor-pointer"
            >
            <span class="text-xs text-[#14324A] leading-relaxed font-semibold">
              J'adhère aux valeurs et au principe fondateur d'AJIR Cameroun et j'accepte d'être contacté(e) par le comité d'adhésion au sujet de ma candidature. <span class="text-[#B3261E]">*</span>
            </span>
          </label>
        </div>

        ${turnstileHtml}

        <div class="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <p class="text-xs text-[#56626E]">
            Besoin d'information ? <a href="mailto:${escapeHtml(supportEmail)}" class="text-[#85601A] font-semibold hover:underline">${escapeHtml(
              supportEmail
            )}</a> · ${escapeHtml(supportPhone)}
          </p>
          <button
            type="submit"
            class="inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-raleway font-bold text-sm shadow-sm cursor-pointer transition whitespace-nowrap"
          >
            ${lucideIcon("send", 16)}
            <span>Soumettre ma candidature d'adhésion</span>
          </button>
        </div>
      </div>
    </form>

    <!-- Shareable Link Helper -->
    <div class="rounded-2xl bg-white border border-[#E2DACB] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div class="text-xs text-[#56626E]">
        <strong class="text-[#14324A]">Partager ce formulaire :</strong> invitez un proche ou un collègue à rejoindre AJIR Cameroun via ce lien officiel.
      </div>
      <button
        type="button"
        id="copy-membership-link-btn"
        data-share-url="${escapeHtml(shareUrl)}"
        class="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-semibold cursor-pointer transition shrink-0"
      >
        ${lucideIcon("external-link", 14)}
        <span id="copy-membership-link-label">Copier le lien d'adhésion</span>
      </button>
    </div>
  </div>
</div>

<script${params.cspNonce ? ` nonce="${escapeHtml(params.cspNonce)}"` : ""}>
(function () {
  var textarea = document.getElementById("motivation");
  var counter = document.getElementById("motivation-counter");
  if (textarea && counter) {
    textarea.addEventListener("input", function () {
      counter.textContent = textarea.value.length + " / 1 500";
    });
  }

  document.querySelectorAll('input[type="radio"][name="engagement_type"], input[type="radio"][name="desired_grade"]').forEach(function (radio) {
    radio.addEventListener("change", function () {
      var group = document.querySelectorAll('input[type="radio"][name="' + radio.name + '"]');
      group.forEach(function (item) {
        var lbl = item.closest("label");
        if (!lbl) return;
        if (item.checked) {
          lbl.classList.add("border-[#B8862B]", "bg-[#FAF7F0]", "shadow-2xs");
          lbl.classList.remove("border-[#E2DACB]", "bg-white");
        } else {
          lbl.classList.remove("border-[#B8862B]", "bg-[#FAF7F0]", "shadow-2xs");
          lbl.classList.add("border-[#E2DACB]", "bg-white");
        }
      });
    });
  });

  var copyBtn = document.getElementById("copy-membership-link-btn");
  var copyLbl = document.getElementById("copy-membership-link-label");
  if (copyBtn && copyLbl) {
    copyBtn.addEventListener("click", function () {
      var url = copyBtn.getAttribute("data-share-url") || window.location.href;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () {
          copyLbl.textContent = "Lien copié";
          setTimeout(function () { copyLbl.textContent = "Copier le lien d'adhésion"; }, 2500);
        });
      }
    });
  }
})();
</script>
`;
}

export function renderMembershipConfirmationPage(params: MembershipConfirmationParams): string {
  const app = params.application;
  const interests = parseInterestsJson(app.interests_json);
  const supportEmail = params.siteConfig.support_email || EVENT_META.defaultSupportEmail;
  const shareUrl = `${normalizeBaseUrl(params.siteBaseUrl)}/rejoindre/`;

  return `
<div class="min-h-screen bg-[#FAF7F0] text-[#1C2833] py-10 sm:py-14 px-4 sm:px-6">
  <div class="max-w-2xl mx-auto space-y-6">
    <!-- Top Brand -->
    <div class="flex items-center justify-between">
      <a href="/" class="inline-flex flex-col items-start leading-none" aria-label="AJIR Cameroun">
        <img src="/img/brand/ajir-logo-light.png" alt="AJIR" class="h-7 w-auto object-contain">
        <span class="mt-0.5 text-[10px] font-raleway font-bold tracking-[0.22em] text-[#85601A] uppercase leading-none">
          CAMEROUN
        </span>
      </a>
      <a href="/" class="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14324A] hover:text-[#85601A] transition">
        ${lucideIcon("arrow-left", 14)}
        <span>Retour à l'accueil</span>
      </a>
    </div>

    <!-- Main Confirmation Card -->
    <div class="rounded-2xl bg-white border border-[#E2DACB] shadow-sm overflow-hidden">
      <div class="bg-[#0E2436] text-white px-6 sm:px-8 py-7 space-y-3">
        <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#2B6A4C]/30 border border-[#BBD6C6]/40 text-xs font-bold text-[#EAF3EE]">
          ${lucideIcon("check-circle", 15)}
          <span>Candidature d'adhésion enregistrée</span>
        </div>
        <h1 class="font-raleway text-2xl sm:text-3xl font-bold text-white">
          Merci ${escapeHtml(app.first_name)}, votre dossier est bien transmis.
        </h1>
        <p class="text-sm text-[#CBD5E1] leading-relaxed">
          Votre demande d'adhésion au mouvement <strong class="text-white">AJIR Cameroun</strong> a été enregistrée avec succès. Conservez précieusement votre numéro de dossier ci-dessous.
        </p>
        <div class="pt-1">
          <span class="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 border border-[#E3C58A]/45 font-mono text-sm font-bold text-[#E3C58A] tracking-wider">
            Référence : ${escapeHtml(app.reference)}
          </span>
        </div>
      </div>

      <div class="p-6 sm:p-8 space-y-6">
        <!-- Applicant Summary -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div class="p-3.5 rounded-xl bg-[#FAF7F0] border border-[#EDE7DA]">
            <div class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Candidat</div>
            <div class="font-bold text-[#14324A] mt-1">${escapeHtml(app.first_name)} ${escapeHtml(app.last_name)}</div>
            <div class="text-xs text-[#56626E] mt-0.5">${escapeHtml(app.email)} · ${escapeHtml(app.phone)}</div>
          </div>
          <div class="p-3.5 rounded-xl bg-[#FAF7F0] border border-[#EDE7DA]">
            <div class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Localisation &amp; Profil</div>
            <div class="font-bold text-[#14324A] mt-1">${escapeHtml(app.city_country)} (${escapeHtml(
              MEMBERSHIP_RESIDENCE_LABELS[app.residence_zone]
            )})</div>
            <div class="text-xs text-[#56626E] mt-0.5">${escapeHtml(
              MEMBERSHIP_PROFILE_LABELS[app.profile_type]
            )} · ${escapeHtml(app.age_bracket)} ans</div>
          </div>
          <div class="p-3.5 rounded-xl bg-[#FAF7F0] border border-[#EDE7DA]">
            <div class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Engagement choisi</div>
            <div class="font-bold text-[#14324A] mt-1">${escapeHtml(
              MEMBERSHIP_ENGAGEMENT_LABELS[app.engagement_type]
            )}</div>
            ${
              app.preferred_pole
                ? `<div class="text-xs text-[#56626E] mt-0.5">${escapeHtml(app.preferred_pole)}</div>`
                : ""
            }
          </div>
          <div class="p-3.5 rounded-xl bg-[#FAF7F0] border border-[#EDE7DA]">
            <div class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Grade membre visé</div>
            <div class="font-bold text-[#14324A] mt-1">${escapeHtml(
              MEMBERSHIP_GRADE_LABELS[app.desired_grade]
            )}</div>
            ${
              interests.length > 0
                ? `<div class="text-xs text-[#56626E] mt-0.5">${escapeHtml(interests.join(", "))}</div>`
                : ""
            }
          </div>
        </div>

        <!-- Next Steps -->
        <div class="rounded-xl bg-[#F6F1E7] border border-[#E2DACB] p-4 sm:p-5 space-y-2.5">
          <div class="text-xs font-bold uppercase tracking-wider text-[#14324A]">Prochaines étapes</div>
          <ol class="list-decimal pl-5 space-y-1.5 text-xs sm:text-sm text-[#1C2833] leading-relaxed">
            <li>Le comité d'adhésion AJIR Cameroun étudie votre dossier et votre souhait d'implication.</li>
            <li>Un membre de la coordination vous recontacte par WhatsApp ou e-mail pour votre entretien d'orientation et votre accueil au sein du parcours membre.</li>
            <li>Pour toute précision complémentaire, écrivez à <a href="mailto:${escapeHtml(
              supportEmail
            )}" class="font-semibold text-[#85601A] hover:underline">${escapeHtml(
    supportEmail
  )}</a> en rappelant la référence <strong>${escapeHtml(app.reference)}</strong>.</li>
          </ol>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#EDE7DA]">
          <div class="flex flex-wrap items-center gap-2.5">
            <a href="/" class="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white text-xs sm:text-sm font-raleway font-semibold transition">
              <span>Découvrir AJIR Cameroun</span>
            </a>
            <a href="/billets/acheter/" class="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs sm:text-sm font-raleway font-bold transition">
              ${lucideIcon("ticket", 15)}
              <span>Conférence inaugurale</span>
            </a>
          </div>
          <button
            type="button"
            id="copy-confirm-share-btn"
            data-share-url="${escapeHtml(shareUrl)}"
            class="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-[#E2DACB] bg-white hover:bg-[#FAF7F0] text-xs font-semibold text-[#14324A] cursor-pointer transition"
          >
            ${lucideIcon("external-link", 14)}
            <span id="copy-confirm-share-lbl">Partager le formulaire</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</div>

<script${params.cspNonce ? ` nonce="${escapeHtml(params.cspNonce)}"` : ""}>
(function () {
  var btn = document.getElementById("copy-confirm-share-btn");
  var lbl = document.getElementById("copy-confirm-share-lbl");
  if (!btn || !lbl) return;
  btn.addEventListener("click", function () {
    var url = btn.getAttribute("data-share-url") || (window.location.origin + "/rejoindre/");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        lbl.textContent = "Lien copié";
        setTimeout(function () { lbl.textContent = "Partager le formulaire"; }, 2500);
      });
    }
  });
})();
</script>
`;
}

export function renderBackofficeMembershipsView(params: BackofficeMembershipsParams): string {
  const { applications, counts, filters, csrfToken, shareUrl } = params;

  const statusOptions = [
    { val: "ALL", label: "Tous les statuts" },
    { val: "NEW", label: "Nouvelles" },
    { val: "REVIEWING", label: "En examen" },
    { val: "APPROVED", label: "Acceptées" },
    { val: "REJECTED", label: "Non retenues" },
  ]
    .map(
      (o) =>
        `<option value="${o.val}"${filters.status === o.val ? " selected" : ""}>${escapeHtml(
          o.label
        )}</option>`
    )
    .join("");

  const engagementOptions = [
    { val: "ALL", label: "Tous les engagements" },
    ...(Object.entries(MEMBERSHIP_ENGAGEMENT_LABELS) as Array<[MembershipEngagementType, string]>).map(
      ([val, label]) => ({ val, label })
    ),
  ]
    .map(
      (o) =>
        `<option value="${o.val}"${filters.engagement === o.val ? " selected" : ""}>${escapeHtml(
          o.label
        )}</option>`
    )
    .join("");

  const gradeOptions = [
    { val: "ALL", label: "Tous les grades" },
    ...(Object.entries(MEMBERSHIP_GRADE_LABELS) as Array<[MembershipGradeCode, string]>).map(
      ([val, label]) => ({ val, label })
    ),
  ]
    .map(
      (o) =>
        `<option value="${o.val}"${filters.grade === o.val ? " selected" : ""}>${escapeHtml(
          o.label
        )}</option>`
    )
    .join("");

  const cardsHtml =
    applications.length > 0
      ? applications
          .map((app) => {
            const interests = parseInterestsJson(app.interests_json);
            const statusSelectOptions = (
              ["NEW", "REVIEWING", "APPROVED", "REJECTED"] as MembershipStatus[]
            )
              .map(
                (st) =>
                  `<option value="${st}"${app.status === st ? " selected" : ""}>${escapeHtml(
                    MEMBERSHIP_STATUS_LABELS[st]
                  )}</option>`
              )
              .join("");

            return `<article class="rounded-2xl bg-white border border-[#E2DACB] p-5 shadow-2xs space-y-4">
  <div class="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
    <div class="space-y-1 min-w-0">
      <div class="flex flex-wrap items-center gap-2">
        <span class="font-mono text-xs font-bold text-[#85601A] bg-[#FBF4E4] border border-[#E3C58A] px-2.5 py-0.5 rounded-md">${escapeHtml(
          app.reference
        )}</span>
        ${renderStatusPill(app.status)}
        <span class="px-2.5 py-0.5 rounded-full bg-[#F6F1E7] border border-[#E2DACB] text-[11px] font-semibold text-[#14324A]">${escapeHtml(
          MEMBERSHIP_ENGAGEMENT_LABELS[app.engagement_type]
        )}</span>
        <span class="px-2.5 py-0.5 rounded-full bg-white border border-[#E2DACB] text-[11px] font-semibold text-[#56626E]">${escapeHtml(
          MEMBERSHIP_GRADE_LABELS[app.desired_grade]
        )}</span>
      </div>
      <h3 class="font-raleway text-lg font-bold text-[#14324A] pt-1">
        ${escapeHtml(app.first_name)} ${escapeHtml(app.last_name)}
      </h3>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#56626E]">
        <span><strong>E-mail :</strong> ${escapeHtml(app.email)}</span>
        <span><strong>WhatsApp :</strong> ${escapeHtml(app.phone)}</span>
        <span><strong>Âge :</strong> ${escapeHtml(app.age_bracket)} ans</span>
        <span><strong>Lieu :</strong> ${escapeHtml(app.city_country)} (${escapeHtml(
          MEMBERSHIP_RESIDENCE_LABELS[app.residence_zone]
        )})</span>
      </div>
    </div>
    <div class="text-xs text-[#56626E] shrink-0 lg:text-right">
      <div>Soumis le <strong class="text-[#14324A]">${escapeHtml(
        formatDoualaDateTime(app.created_at)
      )}</strong></div>
      ${
        app.reviewed_by_username
          ? `<div class="mt-0.5">Traité par <strong class="text-[#14324A]">${escapeHtml(
              app.reviewed_by_username
            )}</strong></div>`
          : ""
      }
    </div>
  </div>

  <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-[#FAF7F0] border border-[#EDE7DA] rounded-xl p-3.5">
    <div class="space-y-1">
      <div><strong class="text-[#14324A]">Profil :</strong> ${escapeHtml(
        MEMBERSHIP_PROFILE_LABELS[app.profile_type]
      )}${app.organization_sector ? ` — ${escapeHtml(app.organization_sector)}` : ""}</div>
      ${
        app.preferred_pole
          ? `<div><strong class="text-[#14324A]">Pôle souhaité :</strong> ${escapeHtml(
              app.preferred_pole
            )}</div>`
          : ""
      }
      ${
        interests.length > 0
          ? `<div><strong class="text-[#14324A]">Leviers :</strong> ${escapeHtml(
              interests.join(", ")
            )}</div>`
          : ""
      }
      ${
        app.referral_source
          ? `<div><strong class="text-[#14324A]">Source :</strong> ${escapeHtml(
              app.referral_source
            )}</div>`
          : ""
      }
      ${
        app.linkedin_url
          ? `<div><strong class="text-[#14324A]">Profil pro :</strong> <a href="${escapeHtml(
              app.linkedin_url
            )}" target="_blank" rel="noopener noreferrer" class="text-[#85601A] font-semibold hover:underline break-all">${escapeHtml(
              app.linkedin_url
            )}</a></div>`
          : ""
      }
    </div>
    <div>
      <div class="font-bold text-[#14324A] mb-1">Motivation du candidat</div>
      <p class="text-[#1C2833] leading-relaxed whitespace-pre-line">${escapeHtml(
        app.motivation
      )}</p>
    </div>
  </div>

  <form method="post" action="/backoffice/adhesions/" class="flex flex-col md:flex-row md:items-end gap-3 pt-2 border-t border-[#EDE7DA]">
    <input type="hidden" name="_csrf" value="${escapeHtml(csrfToken)}">
    <input type="hidden" name="application_id" value="${app.id}">
    <div class="w-full md:w-44">
      <label class="block text-[11px] font-bold uppercase tracking-wider text-[#56626E] mb-1">Statut</label>
      <select name="status" class="w-full px-3 py-2 rounded-xl border border-[#E2DACB] bg-white text-xs font-semibold text-[#14324A]">
        ${statusSelectOptions}
      </select>
    </div>
    <div class="flex-1">
      <label class="block text-[11px] font-bold uppercase tracking-wider text-[#56626E] mb-1">Note interne du comité</label>
      <input type="text" name="admin_notes" maxlength="500" placeholder="Ex. Entretien planifié jeudi / orienté Pôle 3..." value="${escapeHtml(
        app.admin_notes
      )}" class="w-full px-3 py-2 rounded-xl border border-[#E2DACB] bg-white text-xs text-[#1C2833]">
    </div>
    <button type="submit" class="px-5 py-2 rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-raleway font-bold cursor-pointer transition whitespace-nowrap">
      Enregistrer
    </button>
  </form>
</article>`;
          })
          .join("")
      : `<div class="rounded-2xl bg-white border border-[#E2DACB] p-10 text-center space-y-2">
          <div class="text-[#85601A] flex justify-center">${lucideIcon("award", 30)}</div>
          <h3 class="font-raleway text-lg font-bold text-[#14324A]">Aucune candidature ne correspond aux filtres</h3>
          <p class="text-xs sm:text-sm text-[#56626E]">Partagez le lien officiel <strong>${escapeHtml(
            shareUrl
          )}</strong> pour recevoir les demandes d'adhésion au mouvement AJIR Cameroun.</p>
        </div>`;

  return `
<div class="space-y-6">
  <!-- Header & Shareable Link Card -->
  <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
    <div>
      <div class="text-xs font-bold uppercase tracking-widest text-[#85601A]">Mouvement AJIR Cameroun</div>
      <h1 class="font-raleway text-2xl sm:text-3xl font-bold text-[#14324A] mt-0.5">
        Candidatures d'adhésion AJIR
      </h1>
      <p class="text-xs sm:text-sm text-[#56626E] mt-1">
        Suivi des demandes pour rejoindre l'Alliance AJIR (distinct de la billetterie conférence).
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-2.5">
      <button
        type="button"
        id="bo-copy-join-link"
        data-share-url="${escapeHtml(shareUrl)}"
        class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-raleway font-bold cursor-pointer transition shadow-2xs"
      >
        ${lucideIcon("external-link", 15)}
        <span id="bo-copy-join-lbl">Copier le lien à envoyer</span>
      </button>
      <a href="/rejoindre/" target="_blank" rel="noopener" class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-[#F6F1E7] border border-[#E2DACB] text-xs font-semibold text-[#14324A] transition">
        ${lucideIcon("eye", 15)}
        <span>Voir le formulaire</span>
      </a>
      <a href="/backoffice/adhesions/export.csv" class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-semibold transition">
        ${lucideIcon("download", 15)}
        <span>Export CSV</span>
      </a>
    </div>
  </div>

  <!-- Share URL Box -->
  <div class="rounded-2xl bg-[#0E2436] text-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
    <div class="min-w-0">
      <div class="text-[11px] font-bold uppercase tracking-wider text-[#E3C58A]">Lien officiel à envoyer aux futurs membres AJIR</div>
      <div class="font-mono text-xs sm:text-sm text-white break-all mt-1">${escapeHtml(
        shareUrl
      )}</div>
    </div>
    <span class="text-[11px] text-[#CBD5E1] shrink-0">Alias court : /adhesion/</span>
  </div>

  <!-- KPI Cards -->
  <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
    <div class="rounded-2xl bg-white border border-[#E2DACB] p-4 shadow-2xs">
      <div class="text-[11px] font-bold uppercase tracking-wider text-[#56626E]">Total dossiers</div>
      <div class="font-raleway text-2xl sm:text-3xl font-bold text-[#14324A] tabular-nums mt-1">${counts.total}</div>
    </div>
    <div class="rounded-2xl bg-white border border-[#E2DACB] p-4 shadow-2xs">
      <div class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Nouvelles</div>
      <div class="font-raleway text-2xl sm:text-3xl font-bold text-[#85601A] tabular-nums mt-1">${counts.newCount}</div>
    </div>
    <div class="rounded-2xl bg-white border border-[#E2DACB] p-4 shadow-2xs">
      <div class="text-[11px] font-bold uppercase tracking-wider text-[#14324A]">En examen</div>
      <div class="font-raleway text-2xl sm:text-3xl font-bold text-[#14324A] tabular-nums mt-1">${counts.reviewingCount}</div>
    </div>
    <div class="rounded-2xl bg-white border border-[#E2DACB] p-4 shadow-2xs">
      <div class="text-[11px] font-bold uppercase tracking-wider text-[#2B6A4C]">Acceptées</div>
      <div class="font-raleway text-2xl sm:text-3xl font-bold text-[#2B6A4C] tabular-nums mt-1">${counts.approvedCount}</div>
    </div>
  </div>

  <!-- Filters -->
  <form method="get" action="/backoffice/adhesions/" class="rounded-2xl bg-white border border-[#E2DACB] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
    <input
      type="search"
      name="q"
      value="${escapeHtml(filters.q)}"
      placeholder="Nom, e-mail, ville, référence..."
      class="px-3.5 py-2 rounded-xl border border-[#E2DACB] text-xs text-[#1C2833] bg-[#FAF7F0] focus:bg-white focus:outline-none focus:border-[#B8862B]"
    >
    <select name="status" class="px-3 py-2 rounded-xl border border-[#E2DACB] text-xs font-medium text-[#14324A] bg-white">
      ${statusOptions}
    </select>
    <select name="engagement" class="px-3 py-2 rounded-xl border border-[#E2DACB] text-xs font-medium text-[#14324A] bg-white">
      ${engagementOptions}
    </select>
    <select name="grade" class="px-3 py-2 rounded-xl border border-[#E2DACB] text-xs font-medium text-[#14324A] bg-white">
      ${gradeOptions}
    </select>
    <div class="flex items-center gap-2">
      <button type="submit" class="flex-1 px-4 py-2 rounded-xl bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-semibold cursor-pointer transition">
        Filtrer
      </button>
      <a href="/backoffice/adhesions/" class="px-3 py-2 rounded-xl border border-[#E2DACB] text-xs font-medium text-[#56626E] hover:text-[#14324A] transition">
        Réinit.
      </a>
    </div>
  </form>

  <!-- Applications List -->
  <div class="space-y-4">
    ${cardsHtml}
  </div>
</div>

<script${params.cspNonce ? ` nonce="${escapeHtml(params.cspNonce)}"` : ""}>
(function () {
  var btn = document.getElementById("bo-copy-join-link");
  var lbl = document.getElementById("bo-copy-join-lbl");
  if (!btn || !lbl) return;
  btn.addEventListener("click", function () {
    var url = btn.getAttribute("data-share-url") || "";
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        lbl.textContent = "Lien copié";
        setTimeout(function () { lbl.textContent = "Copier le lien à envoyer"; }, 2500);
      });
    }
  });
})();
</script>
`;
}
