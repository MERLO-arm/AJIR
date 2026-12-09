/**
 * HTML view renderers for the AJIR Cameroun 2027 ticketing & payment funnel:
 * - Public checkout (/billets/acheter/) — 1:1 port of platform checkout.html + price_summary.html
 * - Order confirmation & multi-ticket download (/billets/commande/:ref/)
 * - Public QR verification (/billets/pass/:code/) without leaking email or phone
 * - Ticket recovery (/billets/retrouver/)
 * - Email template preview (/billets/apercu-email/) with hardcoded demo data
 * - Local CinetPay sandbox simulator & payment error/neutral return views
 *
 * Strictly complies with AJIR Charte Graphique v1.0:
 * - Palette: #0E2436, #14324A (#1D4463 hover), #B8862B (#9E7121 hover, #0E2436 bold text),
 *   #85601A, #E3C58A, #F6F1E7 / #FAF7F0, #E2DACB / #EDE7DA, #1C2833, #56626E,
 *   #2B6A4C / #EAF3EE / #BBD6C6, #B3261E / #FDECEC / #F5C2C0, #FBF4E4
 * - Typography: Lora + Source Sans 3, tabular-nums
 * - Zero emojis, zero quota count leaks, >= 44px touch targets
 */
import { EVENT_META, PAYMENT_METHODS } from "../data/event";
import { lucideIcon } from "../lib/brand";
import { SUBTYPE_LABELS } from "../lib/db";
import { escapeHtml, formatDoualaDateTime, formatFcfa, getInitials } from "../lib/format";
import { renderMinimalLayout, renderPublicLayout } from "./layout";
import type {
  AttendeeInput,
  FlashMessage,
  OrderWithDetails,
  PricingBreakdown,
  PublicCategoryAvailability,
  SiteConfigRecord,
  TicketCategoryCode,
  TicketWithCategory,
} from "../types";

const CHECKOUT_EXTRA_HEAD = `<style>
  .ajir-checkout-header-inner { max-width: 520px; width: 100%; margin: 0 auto; padding: 0 20px; height: 64px; display: flex; align-items: center; justify-content: space-between; }
  .ajir-checkout-main { max-width: 480px; width: 100%; margin: 0 auto; padding: 36px 20px 110px; }
  .ajir-desktop-pay-btn { display: flex; width: 100%; align-items: center; justify-content: center; gap: 8px; padding: 15px 24px; min-height: 48px; border-radius: 14px; background: #B8862B; color: #0E2436; font-family: 'Lora', Georgia, serif; font-weight: 700; font-size: 16px; border: 0; box-shadow: 0 12px 28px rgba(184, 134, 43, 0.24); cursor: pointer; transition: background-color 0.2s ease, transform 0.15s ease; }
  .ajir-desktop-pay-btn:hover { background: #9E7121; }
  .ajir-desktop-pay-btn:active { transform: scale(0.99); }
  .ajir-desktop-pay-btn:disabled { opacity: 0.55; cursor: not-allowed; }
  .ajir-mobile-pay-bar { display: none; }
  @media (max-width: 639px) {
    .ajir-checkout-main { padding: 24px 16px 124px; }
    .ajir-desktop-pay-btn { display: none; }
    .ajir-mobile-pay-bar { display: block; position: fixed; bottom: 0; left: 0; right: 0; z-index: 50; background: rgba(255, 255, 255, 0.96); backdrop-filter: blur(10px); border-top: 1px solid #E2DACB; padding: 12px 16px; box-shadow: 0 -8px 24px rgba(14, 36, 54, 0.08); }
  }
</style>`;

export interface CheckoutFormValues {
  category_code: TicketCategoryCode;
  quantity: number;
  buyer_full_name?: string;
  buyer_first_name: string;
  buyer_last_name: string;
  buyer_email: string;
  buyer_phone: string;
  buyer_organization: string;
  special_needs: string;
  promo_code: string;
  accepted_terms: boolean;
  attendees: AttendeeInput[];
}

export interface CheckoutPageProps {
  categories: PublicCategoryAvailability[];
  initialValues: CheckoutFormValues;
  initialPricing: PricingBreakdown;
  promoValid?: boolean | null;
  promoMessage?: string;
  error?: string | null;
  pendingOrderHref?: string | null;
  pendingOrderRef?: string | null;
  siteConfig: SiteConfigRecord;
  csrfToken: string;
  cspNonce?: string;
  flash?: FlashMessage | null;
  turnstileSiteKey?: string;
}

function renderAttendeeFieldset(
  indexOneBased: number,
  values: AttendeeInput | undefined,
  requiresOrg: boolean
): string {
  const firstName = escapeHtml(values?.first_name ?? "");
  const lastName = escapeHtml(values?.last_name ?? "");
  const email = escapeHtml(values?.email ?? "");
  const phone = escapeHtml(values?.phone ?? "");
  const org = escapeHtml(values?.organization ?? "");
  const special = escapeHtml(values?.special_needs ?? "");

  return `<fieldset class="rounded-2xl bg-[#F6F1E7] border border-[#E2DACB] p-4 space-y-3" data-attendee-index="${indexOneBased}">
  <legend class="font-display text-base font-bold text-[#14324A] px-1">Titulaire du billet ${indexOneBased}</legend>
  <p class="text-xs text-[#56626E] leading-relaxed">Chaque billet nominatif porte le nom de son titulaire pour le contrôle d'accès le jour de la conférence.</p>

  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
    <div>
      <label class="block text-xs font-semibold text-[#1C2833] mb-1.5" for="attendee_first_name_${indexOneBased}">Prénom *</label>
      <input
        id="attendee_first_name_${indexOneBased}"
        name="attendee_first_name_${indexOneBased}"
        type="text"
        class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-3.5 py-2.5 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition"
        value="${firstName}"
        required
        maxlength="80"
        autocomplete="given-name"
      >
    </div>

    <div>
      <label class="block text-xs font-semibold text-[#1C2833] mb-1.5" for="attendee_last_name_${indexOneBased}">Nom *</label>
      <input
        id="attendee_last_name_${indexOneBased}"
        name="attendee_last_name_${indexOneBased}"
        type="text"
        class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-3.5 py-2.5 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition"
        value="${lastName}"
        required
        maxlength="80"
        autocomplete="family-name"
      >
    </div>
  </div>

  <div>
    <label class="block text-xs font-semibold text-[#1C2833] mb-1.5" for="attendee_email_${indexOneBased}">Adresse e-mail (facultatif — par défaut celle de l'acheteur)</label>
    <input
      id="attendee_email_${indexOneBased}"
      name="attendee_email_${indexOneBased}"
      type="email"
      class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-3.5 py-2.5 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition"
      value="${email}"
      maxlength="120"
      placeholder="exemple@domaine.com"
      autocomplete="email"
    >
  </div>

  <div>
    <label class="block text-xs font-semibold text-[#1C2833] mb-1.5" for="attendee_phone_${indexOneBased}">Téléphone (facultatif — par défaut celui de l'acheteur)</label>
    <input
      id="attendee_phone_${indexOneBased}"
      name="attendee_phone_${indexOneBased}"
      type="tel"
      class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-3.5 py-2.5 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition"
      value="${phone}"
      maxlength="30"
      placeholder="+237 6XX XXX XXX"
      autocomplete="tel"
    >
  </div>

  <div>
    <label class="block text-xs font-semibold text-[#1C2833] mb-1.5" for="attendee_org_${indexOneBased}" data-attendee-org-label="${indexOneBased}">${
      requiresOrg
        ? "Université / Établissement (facultatif — sinon celui de l'acheteur)"
        : "Entreprise, école ou organisation (facultatif)"
    }</label>
    <input
      id="attendee_org_${indexOneBased}"
      name="attendee_org_${indexOneBased}"
      type="text"
      class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-3.5 py-2.5 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition"
      value="${org}"
      maxlength="120"
      placeholder="${requiresOrg ? "Ex : Université de Douala" : "Ex : Nom de structure"}"
    >
  </div>

  <div>
    <label class="block text-xs font-semibold text-[#1C2833] mb-1.5" for="attendee_special_needs_${indexOneBased}">Besoins particuliers : mobilité réduite ou régime alimentaire (facultatif)</label>
    <input
      id="attendee_special_needs_${indexOneBased}"
      name="attendee_special_needs_${indexOneBased}"
      type="text"
      class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-3.5 py-2.5 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition"
      value="${special}"
      maxlength="300"
      placeholder="Ex : Accès fauteuil roulant, régime spécifique"
    >
  </div>
</fieldset>`;
}

export function renderCheckoutPage(props: CheckoutPageProps): string {
  const { categories, initialValues, initialPricing, siteConfig } = props;
  const salesOpen = Boolean(siteConfig.sales_open) && !Boolean(siteConfig.lists_frozen);
  const selectedCategory =
    categories.find((c) => c.code === initialValues.category_code) ?? categories[0];
  const requiresOrg = Boolean(selectedCategory?.requires_organization);
  const allSoldOut = categories.length === 0 || categories.every((c) => c.sold_out);
  const selectedSoldOut = allSoldOut || Boolean(selectedCategory?.sold_out);

  const buyerFullNameValue =
    (initialValues.buyer_full_name ?? "").trim() ||
    [initialValues.buyer_first_name, initialValues.buyer_last_name].filter(Boolean).join(" ").trim();

  const categoryCardsHtml = categories
    .map((cat) => {
      const checked = cat.code === selectedCategory?.code;
      const disabled = cat.sold_out;
      const statusBadge = cat.available
        ? '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#EAF3EE] text-[#2B6A4C] border border-[#BBD6C6]">Disponible</span>'
        : '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FDECEC] text-[#B3261E] border border-[#F5C2C0]">Complet</span>';

      const cardStateClass = checked
        ? "border-[#14324A] ring-4 ring-[#14324A]/10 bg-[#FAF7F0]"
        : "border-[#E2DACB] hover:border-[#B8862B]/60 bg-white";

      const subtitle =
        cat.code === "UNIVERSITE" ? "Carte d'étudiant requise" : "Conférence 6h & networking";

      return `<label data-pass-card="${escapeHtml(cat.code)}"
       data-requires-org="${cat.requires_organization ? "1" : "0"}"
       class="pass-card ${disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer"} rounded-2xl border-2 p-4 flex flex-col justify-between transition-all duration-150 ${cardStateClass}">
  <div class="flex items-start justify-between gap-2">
    <span class="font-display font-bold text-sm text-[#14324A] leading-snug">
      ${escapeHtml(cat.name)}
    </span>
    <input type="radio"
           name="category_code"
           value="${escapeHtml(cat.code)}"
           data-requires-org="${cat.requires_organization ? "1" : "0"}"
           data-available="${cat.available ? "1" : "0"}"
           data-price="${cat.price_xaf}"
           data-name="${escapeHtml(cat.name)}"
           class="mt-0.5 h-4 w-4 accent-[#14324A] shrink-0"
           ${checked ? "checked" : ""}
           ${disabled ? "disabled" : ""}>
  </div>
  <div class="mt-3 space-y-1.5">
    <div class="font-display text-xl font-bold text-[#14324A] tabular-nums">
      ${escapeHtml(formatFcfa(cat.price_xaf))}
    </div>
    <div class="flex items-center justify-between gap-2">
      <span class="text-[11px] text-[#56626E]">${subtitle}</span>
      ${statusBadge}
    </div>
  </div>
</label>`;
    })
    .join("");

  const additionalAttendeeHtml =
    initialValues.quantity > 1
      ? Array.from({ length: initialValues.quantity - 1 }, (_, idx) =>
          renderAttendeeFieldset(idx + 2, initialValues.attendees[idx + 1], requiresOrg)
        ).join("")
      : "";

  const paymentLogosHtml = PAYMENT_METHODS.map(
    (m) =>
      `<img src="${escapeHtml(m.logo)}" alt="${escapeHtml(m.name)}" class="h-7 w-auto object-contain rounded-md" loading="lazy">`
  ).join("");

  const errorBannerHtml = props.error
    ? `<div class="mb-6 rounded-2xl bg-[#FDECEC] border border-[#F5C2C0] px-4 py-3.5 text-sm text-[#B3261E] font-medium space-y-2.5" role="alert">
  <div>${escapeHtml(props.error)}</div>
  ${
    props.pendingOrderHref && props.pendingOrderRef
      ? `<div><a href="${escapeHtml(props.pendingOrderHref)}" style="text-decoration: none;" class="inline-flex items-center justify-center px-4 py-2 min-h-[40px] rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold transition">Finaliser la commande ${escapeHtml(
          props.pendingOrderRef
        )}</a></div>`
      : ""
  }
</div>`
    : "";

  const promoMsgHtml = props.promoMessage
    ? `<div class="px-3.5 py-2 rounded-xl text-xs font-medium ${
        props.promoValid
          ? "bg-[#EAF3EE] text-[#2B6A4C] border border-[#BBD6C6]"
          : "bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]"
      }">
  ${escapeHtml(props.promoMessage)}
</div>`
    : "";

  const isFreeTotal = initialPricing.total_amount_xaf === 0;
  const formattedTotal = formatFcfa(initialPricing.total_amount_xaf);
  const submitButtonText = selectedSoldOut
    ? "Complet pour le moment"
    : isFreeTotal
      ? "Valider ma réservation gratuite"
      : `Payer ${formattedTotal}`;
  const serializedInitialAttendees = JSON.stringify(initialValues.attendees ?? []);
  const supportEmail = siteConfig.support_email || EVENT_META.defaultSupportEmail;

  const mainBodyHtml = !salesOpen
    ? `<div class="rounded-2xl bg-[#FBF4E4] border border-[#E3C58A] p-5 text-sm text-[#85601A]">
  Les inscriptions en ligne sont actuellement fermées. Contactez <span class="font-semibold">${escapeHtml(supportEmail)}</span>.
</div>`
    : `${errorBannerHtml}
<form method="post" id="ajir-checkout-form" action="/billets/acheter/" data-pricing-endpoint="/api/pricing/" class="space-y-7" novalidate>
  <input type="hidden" name="_csrf" value="${escapeHtml(props.csrfToken)}">

  <!-- 1. Deux cartes de Pass -->
  <div>
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3" id="pass-cards-grid" role="radiogroup" aria-label="Catégorie de billet">
      ${categoryCardsHtml}
    </div>
  </div>

  <!-- 2. Quantité (− 1 +) & Lien discret "J'ai un code" -->
  <div class="space-y-3">
    <div class="flex items-center justify-between py-3 px-4 rounded-2xl bg-white border border-[#E2DACB]">
      <div>
        <div class="text-sm font-semibold text-[#1C2833]">Quantité</div>
        <div class="text-xs text-[#56626E]">Nombre de billets (max. 5)</div>
      </div>
      <div class="inline-flex items-center gap-3">
        <button type="button" id="qty-minus" aria-label="Diminuer"
                class="w-11 h-11 sm:w-9 sm:h-9 rounded-full border border-[#E2DACB] bg-[#F6F1E7] hover:bg-[#EDE7DA] text-[#14324A] font-bold text-lg flex items-center justify-center transition cursor-pointer">
          &minus;
        </button>
        <span id="qty-display" class="w-6 text-center font-display font-bold text-base text-[#14324A] tabular-nums">
          ${initialValues.quantity}
        </span>
        <input type="hidden" name="quantity" id="ajir-quantity" value="${initialValues.quantity}">
        <button type="button" id="qty-plus" aria-label="Augmenter"
                class="w-11 h-11 sm:w-9 sm:h-9 rounded-full border border-[#E2DACB] bg-[#F6F1E7] hover:bg-[#EDE7DA] text-[#14324A] font-bold text-lg flex items-center justify-center transition cursor-pointer">
          +
        </button>
      </div>
    </div>

    <!-- Discreet Promo Code Toggle -->
    <div>
      <button type="button" id="toggle-promo-btn"
              class="text-xs font-semibold text-[#56626E] hover:text-[#1C2833] underline underline-offset-4 transition cursor-pointer ${
                initialValues.promo_code ? "hidden" : ""
              }">
        J'ai un code
      </button>
      <div id="promo-field-wrap" class="${initialValues.promo_code ? "" : "hidden"} mt-2 space-y-1.5">
        <div class="flex items-center gap-2">
          <input type="text"
                 name="promo_code"
                 id="ajir-promo-code"
                 value="${escapeHtml(initialValues.promo_code)}"
                 maxlength="40"
                 placeholder="Saisissez votre code (ex : ETOO, MISS, CUD)"
                 autocomplete="off"
                 style="text-transform: uppercase;"
                 class="flex-1 min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-3.5 py-2.5 text-sm font-semibold tabular-nums tracking-wider text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition">
          <button type="button" id="ajir-apply-promo-btn"
                  class="min-h-[44px] px-4 rounded-xl bg-[#F6F1E7] hover:bg-[#EDE7DA] border border-[#E2DACB] text-xs font-bold text-[#14324A] transition cursor-pointer">
            Appliquer
          </button>
        </div>
        <p id="ajir-promo-feedback"
           aria-live="polite"
           class="text-xs min-h-[1rem] ${
             props.promoValid === true
               ? "text-[#2B6A4C] font-semibold"
               : props.promoValid === false
                 ? "text-[#85601A] font-semibold"
                 : "text-[#56626E]"
           }">${escapeHtml(props.promoMessage ?? "")}</p>
      </div>
    </div>
  </div>

  <!-- 3. Coordonnées : Nom complet, E-mail, Téléphone (+ Université conditionnel + Besoins discrets) -->
  <div class="space-y-4 pt-1">
    <div>
      <label for="buyer_full_name" class="block text-xs font-semibold text-[#1C2833] mb-1.5">
        Nom complet
      </label>
      <input type="text"
             id="buyer_full_name"
             name="buyer_full_name"
             required
             maxlength="160"
             autocomplete="name"
             value="${escapeHtml(buyerFullNameValue)}"
             placeholder="Ex : Jean Mbarga"
             class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-4 py-3 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition">
    </div>

    <div>
      <label for="buyer_email" class="block text-xs font-semibold text-[#1C2833] mb-1.5">
        Adresse e-mail
      </label>
      <input type="email"
             id="buyer_email"
             name="buyer_email"
             required
             maxlength="120"
             autocomplete="email"
             value="${escapeHtml(initialValues.buyer_email)}"
             placeholder="vous@exemple.com"
             class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-4 py-3 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition">
    </div>

    <div>
      <label for="buyer_phone" class="block text-xs font-semibold text-[#1C2833] mb-1.5">
        Téléphone (MTN / Orange)
      </label>
      <input type="tel"
             id="buyer_phone"
             name="buyer_phone"
             required
             maxlength="30"
             autocomplete="tel"
             value="${escapeHtml(initialValues.buyer_phone)}"
             placeholder="+237 6XX XXX XXX"
             class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-4 py-3 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition">
    </div>

    <!-- Conditional University field: shown ONLY when Pass Université is selected -->
    <div id="university-field-wrap" class="${requiresOrg ? "" : "hidden"}">
      <label for="buyer_organization" id="ajir-buyer-org-label" class="block text-xs font-semibold text-[#1C2833] mb-1.5">
        Université / Établissement
      </label>
      <input type="text"
             id="buyer_organization"
             name="buyer_organization"
             maxlength="120"
             autocomplete="organization"
             ${requiresOrg ? "required" : ""}
             value="${escapeHtml(initialValues.buyer_organization)}"
             placeholder="Ex : Université de Douala"
             class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-4 py-3 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition">
    </div>

    <!-- Discreet Special Needs field -->
    <div>
      <button type="button" id="toggle-special-needs-btn"
              class="text-xs font-semibold text-[#56626E] hover:text-[#1C2833] underline underline-offset-4 transition cursor-pointer ${
                initialValues.special_needs ? "hidden" : ""
              }">
        Besoins particuliers (accessibilité, régime)
      </button>
      <div id="special-needs-wrap" class="${initialValues.special_needs ? "" : "hidden"} mt-2">
        <label for="special_needs" class="block text-xs font-semibold text-[#1C2833] mb-1.5">
          Besoins particuliers (facultatif)
        </label>
        <input type="text"
               id="special_needs"
               name="special_needs"
               maxlength="300"
               value="${escapeHtml(initialValues.special_needs)}"
               placeholder="Ex : Accès fauteuil roulant, régime alimentaire"
               class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-4 py-3 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition">
      </div>
    </div>
  </div>

  <!-- Bloc multi-titulaires (billets 2 à 5) -->
  <div id="ajir-additional-attendees"
       class="space-y-4"
       data-initial-attendees="${escapeHtml(serializedInitialAttendees)}"
       ${initialValues.quantity > 1 ? "" : "hidden"}>
    ${additionalAttendeeHtml}
  </div>

  <!-- 4. CGV (courte) -->
  <label class="flex items-start gap-3 cursor-pointer pt-1 min-h-[44px]" for="ajir-accepted-terms">
    <input type="checkbox"
           id="ajir-accepted-terms"
           name="accepted_terms"
           value="1"
           required
           class="mt-0.5 h-4 w-4 rounded border-[#E2DACB] accent-[#14324A] shrink-0"
           ${initialValues.accepted_terms ? "checked" : ""}>
    <span class="text-xs text-[#56626E] leading-relaxed">
      J'accepte les <a href="/cgv/" target="_blank" rel="noopener" class="underline font-semibold text-[#85601A] hover:text-[#14324A]">Conditions Générales de Vente</a>.
    </span>
  </label>

  <div id="ajir-checkout-client-error"
       class="rounded-2xl bg-[#FDECEC] border border-[#F5C2C0] px-4 py-3 text-xs font-semibold text-[#B3261E]"
       role="alert"
       hidden></div>

  <!-- 5. Total + Bouton Payer (mis à jour dynamiquement via /api/pricing/) -->
  <div id="price-summary-box" class="pt-3 border-t border-[#E2DACB]" aria-live="polite">
    <div class="space-y-2">
      <div id="ajir-summary-promo-wrap">${promoMsgHtml}</div>

      <div id="ajir-summary-discount-row"
           class="flex items-baseline justify-between text-xs text-[#2B6A4C] font-semibold"
           style="${initialPricing.discount_amount_xaf > 0 ? "" : "display: none;"}">
        <span>Réduction code promo</span>
        <span id="ajir-summary-discount" class="tabular-nums">-${escapeHtml(
          formatFcfa(initialPricing.discount_amount_xaf)
        )}</span>
      </div>

      <div id="ajir-summary-fee-row"
           class="flex items-baseline justify-between text-xs text-[#56626E]"
           style="${initialPricing.buyer_fee_xaf > 0 ? "" : "display: none;"}">
        <span>Frais de paiement en ligne</span>
        <span id="ajir-summary-fee" class="tabular-nums">${escapeHtml(
          formatFcfa(initialPricing.buyer_fee_xaf)
        )}</span>
      </div>

      <div class="flex items-baseline justify-between pt-1">
        <span id="ajir-summary-label" class="text-sm text-[#56626E]">
          Total${selectedCategory ? ` (${escapeHtml(selectedCategory.name)} &times; ${initialPricing.quantity})` : ""}
        </span>
        <span id="checkout-total-amount"
              data-total="${escapeHtml(formattedTotal)}"
              class="font-display text-xl font-bold text-[#14324A] tracking-tight tabular-nums">
          ${escapeHtml(formattedTotal)}
        </span>
      </div>
    </div>

    ${
      props.turnstileSiteKey
        ? `<div class="cf-turnstile flex justify-center pt-3" data-sitekey="${escapeHtml(
            props.turnstileSiteKey
          )}"></div>
    <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`
        : ""
    }

    <!-- Desktop CTA Button (>= 640px) -->
    <button type="submit"
            id="ajir-checkout-submit"
            class="ajir-desktop-pay-btn mt-4"
            ${selectedSoldOut ? "disabled" : ""}>
      <span id="ajir-submit-label">${escapeHtml(submitButtonText)}</span>
    </button>

    <!-- Mobile Sticky Bottom Checkout Bar (< 640px) -->
    <div class="ajir-mobile-pay-bar">
      <div style="max-width:480px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <div style="line-height:1.2;">
          <div class="text-[11px] text-[#56626E] font-medium">Total à régler</div>
          <div id="ajir-mobile-total" class="font-display text-[17px] font-bold text-[#14324A] tabular-nums">${escapeHtml(
            formattedTotal
          )}</div>
        </div>
        <button type="submit"
                id="ajir-mobile-submit"
                class="flex-1 min-h-[44px] py-3 px-4 rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-display font-bold text-sm border-0 shadow-md cursor-pointer transition disabled:opacity-55 disabled:cursor-not-allowed"
                ${selectedSoldOut ? "disabled" : ""}>
          <span id="ajir-mobile-submit-label">${escapeHtml(submitButtonText)}</span>
        </button>
      </div>
    </div>
  </div>

  <!-- 6. Logos Paiement + Place réservée 15 min -->
  <div class="pt-2 space-y-3 text-center">
    <div class="flex flex-wrap items-center justify-center gap-4">
      ${paymentLogosHtml}
    </div>
    <p class="text-xs text-[#56626E]">
      Place réservée ${EVENT_META.reservationMinutes} minutes &middot; Paiement sécurisé CinetPay
    </p>
  </div>
</form>`;

  const content = `<!-- Minimal Distraction-Free Checkout Header: Logo + Retour only -->
<header class="bg-white/95 backdrop-blur-md border-b border-[#E2DACB] sticky top-0 z-40">
  <div class="ajir-checkout-header-inner">
    <a href="/" style="text-decoration: none;" class="inline-flex flex-col items-start justify-center leading-none min-h-[44px] group" aria-label="AJIR Cameroun — Accueil">
      <img src="/img/brand/ajir-logo-light.png" alt="AJIR" class="h-6 w-auto object-contain">
      <span class="mt-0.5 text-[9.5px] font-display font-bold tracking-[0.22em] text-[#85601A] uppercase leading-none">CAMEROUN</span>
    </a>
    <a href="/" style="text-decoration: none;" class="inline-flex items-center gap-1.5 min-h-[44px] px-2 text-xs font-semibold text-[#56626E] hover:text-[#1C2833] transition">
      <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/></svg>
      <span>Retour</span>
    </a>
  </div>
</header>

<!-- Single Centered 480px Column -->
<div class="ajir-checkout-main">
  <div class="mb-8">
    <h1 class="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-[#14324A]">
      Votre billet
    </h1>
    <p class="mt-1.5 text-sm text-[#56626E] leading-relaxed">
      Accès nominatif &middot; E-billet PDF &amp; QR Code envoyé immédiatement par e-mail.
    </p>
  </div>

  ${mainBodyHtml}
</div>`;

  return renderMinimalLayout({
    title: `Votre billet — ${EVENT_META.title}`,
    description:
      "Réservez votre Pass Université ou Pass Grand Public pour la conférence inaugurale AJIR Cameroun du 27 février 2027 au Krystal Palace, Douala.",
    content,
    csrfToken: props.csrfToken,
    flash: props.flash,
    bodyClass: "min-h-screen bg-[#FAF7F0] text-[#1C2833] antialiased selection:bg-[#B8862B]/20",
    extraHead: CHECKOUT_EXTRA_HEAD,
    extraScripts: '<script src="/js/checkout.js" defer></script>',
    cspNonce: props.cspNonce,
  });
}

export interface OrderStatusPageProps {
  order: OrderWithDetails;
  tickets: TicketWithCategory[];
  signedQuery: string;
  siteConfig: SiteConfigRecord;
  csrfToken: string;
  cspNonce?: string;
  flash?: FlashMessage | null;
}

export function renderOrderStatusPage(props: OrderStatusPageProps): string {
  const { order, tickets, signedQuery } = props;
  const isNotExpired = order.expires_at > Date.now();

  let bodyHtml = "";

  if (order.status === "PAID") {
    const pdfOrderUrl = `/billets/commande/${encodeURIComponent(order.reference)}/pdf${signedQuery}`;
    const ticketRowsHtml = tickets
      .map((t) => {
        const holder = `${t.holder_first_name} ${t.holder_last_name}`.trim();
        const initials = getInitials(holder);
        const singlePdfUrl = `/billets/billet/${encodeURIComponent(t.ticket_code)}/pdf${signedQuery}`;
        const verifyUrl = `/billets/pass/${encodeURIComponent(t.ticket_code)}/?sig=${encodeURIComponent(
          t.qr_signature
        )}`;

        return `<div class="py-3.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
  <div class="flex items-center gap-3">
    <div class="w-10 h-10 rounded-xl bg-[#14324A]/10 text-[#14324A] font-bold text-sm flex items-center justify-center shrink-0">
      ${escapeHtml(initials)}
    </div>
    <div>
      <div class="font-bold text-[#1C2833]">${escapeHtml(holder)}</div>
      <div class="text-xs text-[#56626E]">${escapeHtml(t.category_name)}${
        t.holder_organization ? ` &middot; ${escapeHtml(t.holder_organization)}` : ""
      }</div>
    </div>
  </div>
  <div class="flex flex-wrap items-center gap-2">
    <span class="inline-flex items-center px-3 py-1 rounded-full border border-[#E2DACB] bg-[#FAF7F0] text-[#14324A] text-xs font-bold tabular-nums">${escapeHtml(
      t.ticket_code
    )}</span>
    ${
      t.status !== "CANCELLED"
        ? `<a href="${escapeHtml(singlePdfUrl)}" style="text-decoration: none;" class="inline-flex items-center justify-center px-3 py-1.5 min-h-[36px] rounded-lg bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-bold transition">PDF</a>`
        : '<span class="inline-flex items-center px-2.5 py-1 rounded-full bg-[#FDECEC] text-[#B3261E] text-xs font-bold">Annulé</span>'
    }
    <a href="${escapeHtml(verifyUrl)}" style="text-decoration: none;" class="inline-flex items-center justify-center px-3 py-1.5 min-h-[36px] rounded-lg border border-[#E2DACB] hover:border-[#14324A] text-[#14324A] text-xs font-bold transition">Vérifier QR</a>
  </div>
</div>`;
      })
      .join("");

    bodyHtml = `<div class="bg-[#2B6A4C] text-white rounded-2xl p-6 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
  <div class="flex items-start gap-3">
    <div class="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center shrink-0">
      <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
    </div>
    <div>
      <h1 class="font-display font-bold text-xl text-white">Inscription confirmée !</h1>
      <p class="text-sm text-[#EAF3EE] mt-0.5">Commande <strong class="tabular-nums">${escapeHtml(
        order.reference
      )}</strong> validée. E-billet envoyé à <strong>${escapeHtml(order.buyer_email)}</strong>.</p>
    </div>
  </div>
  <a href="${escapeHtml(pdfOrderUrl)}" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-3 min-h-[44px] rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-bold text-sm shrink-0 transition">
    Télécharger le PDF
  </a>
</div>

<div class="bg-white rounded-2xl border border-[#E2DACB] shadow-[0_12px_32px_rgba(14,36,54,0.08)] overflow-hidden">
  <div class="bg-[#F6F1E7] px-6 py-4 border-b border-[#E2DACB] flex flex-wrap items-center justify-between gap-3">
    <div>
      <h2 class="font-display text-lg font-bold text-[#14324A]">Vos E-Billets Officiels (${tickets.length})</h2>
      <p class="text-xs text-[#56626E]">${escapeHtml(EVENT_META.title)} &middot; ${escapeHtml(
        EVENT_META.date
      )} &middot; ${escapeHtml(EVENT_META.venue)}</p>
    </div>
    <span class="inline-flex items-center px-3 py-1 rounded-full bg-[#EAF3EE] text-[#2B6A4C] border border-[#BBD6C6] text-xs font-bold tabular-nums">
      Payé &middot; ${escapeHtml(formatFcfa(order.total_amount_xaf))}
    </span>
  </div>
  <div class="divide-y divide-[#EDE7DA] p-6">
    ${ticketRowsHtml}
  </div>
</div>

<div class="rounded-2xl bg-[#F6F1E7] border border-[#E2DACB] p-5 text-xs text-[#56626E] leading-relaxed">
  <strong class="text-[#14324A]">Préparer votre venue le ${escapeHtml(EVENT_META.date)} :</strong>
  ${escapeHtml(EVENT_META.hours)} (${escapeHtml(EVENT_META.duration)}) &middot; ${escapeHtml(
    EVENT_META.venueDetail
  )}. Apportez votre billet QR (smartphone ou imprimé), une pièce d'identité${
    order.category_code === "UNIVERSITE" ? ", votre carte d'étudiant" : ""
  }, un carnet et un stylo.
</div>`;
  } else if (order.status === "PENDING" && isNotExpired) {
    bodyHtml = `<div class="bg-white rounded-2xl shadow-sm border-2 border-[#B8862B] p-6 space-y-4">
  <span class="inline-flex px-3 py-1 rounded-full text-xs font-bold bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]">PAIEMENT EN ATTENTE</span>
  <h1 class="font-display text-2xl font-bold text-[#14324A]">Commande <span class="tabular-nums">${escapeHtml(
    order.reference
  )}</span></h1>
  <p class="text-sm text-[#56626E]">
    Montant à régler : <strong class="text-[#1C2833] tabular-nums">${escapeHtml(
      formatFcfa(order.total_amount_xaf)
    )}</strong> (réservation active jusqu'au ${escapeHtml(
      formatDoualaDateTime(order.expires_at)
    )}). Si vous venez de valider sur votre téléphone, actualisez cette page.
  </p>
  <div class="flex flex-wrap gap-3">
    <a href="/payments/init/${encodeURIComponent(order.reference)}/" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-bold text-sm transition">
      Procéder / Reprendre le paiement
    </a>
    <a href="/billets/commande/${encodeURIComponent(order.reference)}/${signedQuery}" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl border border-[#E2DACB] hover:border-[#14324A] text-[#14324A] font-semibold text-sm transition">
      Actualiser le statut
    </a>
  </div>
</div>`;
  } else {
    const statusLabel =
      order.status === "EXPIRED"
        ? "EXPIRÉE"
        : order.status === "REFUNDED"
          ? "REMBOURSÉE"
          : "ANNULÉE";
    bodyHtml = `<div class="bg-white rounded-2xl shadow-sm border border-[#F5C2C0] p-6 space-y-3">
  <span class="inline-flex px-3 py-1 rounded-full text-xs font-bold bg-[#FDECEC] text-[#B3261E] border border-[#F5C2C0]">COMMANDE ${escapeHtml(
    statusLabel
  )}</span>
  <h1 class="font-display text-xl font-bold text-[#1C2833]">Réservation non finalisée (<span class="tabular-nums">${escapeHtml(
    order.reference
  )}</span>)</h1>
  <p class="text-sm text-[#56626E]">Les places temporairement bloquées ont été libérées.</p>
  <div class="pt-1">
    <a href="/billets/acheter/" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-bold text-sm transition">
      Nouvelle inscription
    </a>
  </div>
</div>`;
  }

  const content = `<div class="bg-[#F6F1E7] min-h-[75vh]">
  <div class="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
    ${bodyHtml}
  </div>
</div>`;

  return renderPublicLayout({
    title: `Confirmation ${order.reference} — AJIR Cameroun`,
    content,
    csrfToken: props.csrfToken,
    cspNonce: props.cspNonce,
    flash: props.flash,
    siteConfig: props.siteConfig,
    showAiAssistant: false,
  });
}

export interface RecoverTicketPageProps {
  referenceOrCode?: string;
  email?: string;
  error?: string | null;
  siteConfig: SiteConfigRecord;
  csrfToken: string;
  cspNonce?: string;
  flash?: FlashMessage | null;
}

export function renderRecoverTicketPage(props: RecoverTicketPageProps): string {
  const errorHtml = props.error
    ? `<div class="rounded-xl bg-[#FDECEC] border border-[#F5C2C0] px-4 py-3 text-sm text-[#B3261E] font-medium" role="alert">
  ${escapeHtml(props.error)}
</div>`
    : "";

  const supportEmail = props.siteConfig.support_email || EVENT_META.defaultSupportEmail;
  const supportPhone = props.siteConfig.support_phone || EVENT_META.defaultSupportPhone;

  const content = `<div class="bg-[#F6F1E7] min-h-[75vh]">
  <div class="max-w-xl mx-auto px-4 py-12">
    <div class="bg-white rounded-2xl border border-[#E2DACB] shadow-[0_12px_32px_rgba(14,36,54,0.08)] p-6 sm:p-8 space-y-5">
      <div>
        <div class="text-xs font-bold uppercase tracking-wider text-[#85601A]">Espace Participant</div>
        <h1 class="font-display text-2xl font-bold text-[#14324A] mt-1">Retrouver mon e-billet</h1>
        <p class="text-sm text-[#56626E] mt-1 leading-relaxed">
          Saisissez votre référence de commande (<span class="font-semibold text-[#14324A] tabular-nums">AJIR-XXXXXXXX</span>) ou code billet (<span class="font-semibold text-[#14324A] tabular-nums">AJ-U-XXXXXX</span>) ainsi que votre e-mail.
        </p>
      </div>

      ${errorHtml}

      <form method="post" action="/billets/retrouver/" class="space-y-4">
        <input type="hidden" name="_csrf" value="${escapeHtml(props.csrfToken)}">

        <div>
          <label for="reference_or_code" class="block text-xs font-bold uppercase tracking-wider text-[#56626E] mb-1.5">
            Référence ou Code Billet
          </label>
          <input
            id="reference_or_code"
            name="reference_or_code"
            type="text"
            required
            maxlength="40"
            value="${escapeHtml(props.referenceOrCode ?? "")}"
            style="text-transform: uppercase;"
            placeholder="AJIR-1234ABCD ou AJ-G-123456"
            autocomplete="off"
            class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-4 py-2.5 text-sm font-semibold tabular-nums tracking-wide text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition"
          >
        </div>

        <div>
          <label for="recover_email" class="block text-xs font-bold uppercase tracking-wider text-[#56626E] mb-1.5">
            Adresse e-mail
          </label>
          <input
            id="recover_email"
            name="email"
            type="email"
            required
            maxlength="120"
            value="${escapeHtml(props.email ?? "")}"
            placeholder="vous@exemple.com"
            autocomplete="email"
            class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-4 py-2.5 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition"
          >
        </div>

        <button type="submit" class="w-full min-h-[46px] rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-display font-bold text-sm transition cursor-pointer">
          Rechercher mon billet
        </button>
      </form>

      <div class="rounded-xl bg-[#F6F1E7] border border-[#E2DACB] p-4 text-xs text-[#56626E]">
        Besoin d'aide ? Support participants : <strong class="text-[#14324A]">${escapeHtml(
          supportEmail
        )}</strong> &middot; ${escapeHtml(supportPhone)}.
      </div>
    </div>
  </div>
</div>`;

  return renderPublicLayout({
    title: "Retrouver mon billet — AJIR Cameroun",
    content,
    csrfToken: props.csrfToken,
    cspNonce: props.cspNonce,
    flash: props.flash,
    siteConfig: props.siteConfig,
    showAiAssistant: false,
  });
}

export interface TicketVerifyPageProps {
  ticket: TicketWithCategory | null;
  signatureValid: boolean;
  canDownloadPdf: boolean;
  siteConfig: SiteConfigRecord;
  csrfToken: string;
  cspNonce?: string;
  flash?: FlashMessage | null;
}

export function renderTicketVerifyPage(props: TicketVerifyPageProps): string {
  const { ticket, signatureValid, canDownloadPdf } = props;

  let cardHtml = "";

  if (ticket && signatureValid) {
    const holderName = `${ticket.holder_first_name} ${ticket.holder_last_name}`.trim();
    const catLabel =
      ticket.sub_type !== "STANDARD" ? SUBTYPE_LABELS[ticket.sub_type] : ticket.category_name;

    let headerBadgeHtml = "";
    let statusBannerHtml = "";
    let statusValueHtml = "";

    if (ticket.status === "VALID") {
      headerBadgeHtml = `<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#2B6A4C]/30 border border-[#BBD6C6]/50 text-[#EAF3EE] text-xs font-bold shrink-0">
  <span class="w-2 h-2 rounded-full bg-[#BBD6C6] animate-pulse"></span>
  Authentique
</span>`;
      statusBannerHtml = `<div class="bg-[#EAF3EE] border-b border-[#BBD6C6] px-6 py-3 flex items-center gap-2 text-xs font-bold text-[#2B6A4C]" role="status">
  ${lucideIcon("shield-check", 16)}
  <span>Billet authentique et valide — Pass vérifié par signature numérique officielle.</span>
</div>`;
      statusValueHtml = '<div class="font-bold text-sm mt-0.5 text-[#2B6A4C]">Valide</div>';
    } else if (ticket.status === "USED") {
      const scanWhen = ticket.scanned_at
        ? formatDoualaDateTime(ticket.scanned_at, { includeSeconds: true })
        : "enregistré";
      headerBadgeHtml = `<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#B8862B]/25 border border-[#E3C58A]/50 text-[#E3C58A] text-xs font-bold shrink-0">
  Déjà scanné
</span>`;
      statusBannerHtml = `<div class="bg-[#FBF4E4] border-b border-[#E3C58A] px-6 py-3 flex items-center gap-2 text-xs font-bold text-[#85601A]" role="status">
  ${lucideIcon("alert-triangle", 16)}
  <span>Billet déjà utilisé — Contrôle d'entrée validé le ${escapeHtml(scanWhen)}.</span>
</div>`;
      statusValueHtml = `<div class="font-bold text-sm mt-0.5 text-[#85601A]">Utilisé (${escapeHtml(
        scanWhen
      )})</div>`;
    } else {
      headerBadgeHtml = `<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#B3261E]/30 border border-[#F5C2C0]/50 text-[#FDECEC] text-xs font-bold shrink-0">
  Annulé
</span>`;
      statusBannerHtml = `<div class="bg-[#FDECEC] border-b border-[#F5C2C0] px-6 py-3 flex items-center gap-2 text-xs font-bold text-[#B3261E]" role="alert">
  ${lucideIcon("x-circle", 16)}
  <span>Billet annulé — Ce titre d'accès n'autorise plus l'entrée en Salle Hiali.</span>
</div>`;
      statusValueHtml = '<div class="font-bold text-sm mt-0.5 text-[#B3261E]">Annulé</div>';
    }

    cardHtml = `<div class="bg-white rounded-3xl border border-[#E2DACB] shadow-[0_20px_50px_rgba(14,36,54,0.10)] overflow-hidden">
  <!-- Top navy header -->
  <div class="bg-[#0E2436] px-6 py-5 text-white flex items-center justify-between gap-3">
    <div>
      <div class="text-[10px] font-bold uppercase tracking-[0.2em] text-[#E3C58A]">AJIR Cameroun &middot; Pass Officiel Vérifié</div>
      <h1 class="font-display text-lg font-bold mt-0.5 text-white">${escapeHtml(EVENT_META.title)}</h1>
    </div>
    ${headerBadgeHtml}
  </div>

  ${statusBannerHtml}

  <div class="p-6 sm:p-8 space-y-5">
    <div class="text-center pb-5 border-b border-[#EDE7DA]">
      <div class="text-xs uppercase tracking-widest text-[#56626E] font-semibold">Titulaire du Pass</div>
      <div class="font-display text-2xl font-bold text-[#14324A] mt-1">${escapeHtml(
        holderName.toUpperCase()
      )}</div>
      ${
        ticket.holder_organization
          ? `<div class="text-sm font-medium text-[#56626E] mt-1">${escapeHtml(
              ticket.holder_organization
            )}</div>`
          : ""
      }
      <div class="inline-block mt-3 px-5 py-1.5 rounded-full bg-[#F6F1E7] border border-[#E2DACB] text-[#14324A] text-xs font-bold uppercase tracking-wider">
        ${escapeHtml(catLabel)}
      </div>
    </div>

    <div class="grid grid-cols-2 gap-3 text-xs">
      <div class="p-3.5 rounded-xl bg-[#F6F1E7] border border-[#E2DACB]">
        <div class="text-[#56626E] uppercase font-semibold text-[10px]">Code Badge</div>
        <div class="font-bold text-[#14324A] text-sm mt-0.5 tabular-nums">${escapeHtml(
          ticket.ticket_code
        )}</div>
      </div>
      <div class="p-3.5 rounded-xl bg-[#F6F1E7] border border-[#E2DACB]">
        <div class="text-[#56626E] uppercase font-semibold text-[10px]">Statut</div>
        ${statusValueHtml}
      </div>
      <div class="p-3.5 rounded-xl bg-[#F6F1E7] border border-[#E2DACB]">
        <div class="text-[#56626E] uppercase font-semibold text-[10px]">Date &amp; Horaire</div>
        <div class="font-bold text-[#14324A] mt-0.5">${escapeHtml(EVENT_META.date)} &middot; ${escapeHtml(
      EVENT_META.hours
    )}</div>
      </div>
      <div class="p-3.5 rounded-xl bg-[#F6F1E7] border border-[#E2DACB]">
        <div class="text-[#56626E] uppercase font-semibold text-[10px]">Lieu Officiel</div>
        <div class="font-bold text-[#14324A] mt-0.5">${escapeHtml(EVENT_META.venue)}</div>
      </div>
    </div>

    ${
      canDownloadPdf && ticket.status !== "CANCELLED"
        ? `<div class="pt-1">
      <a href="/billets/billet/${encodeURIComponent(ticket.ticket_code)}/pdf" style="text-decoration: none;" class="w-full inline-flex items-center justify-center gap-2 py-3 px-5 min-h-[44px] rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold transition">
        ${lucideIcon("download", 16)}
        <span>Télécharger mon billet (PDF)</span>
      </a>
    </div>`
        : ""
    }

    <div class="pt-2 flex flex-col sm:flex-row gap-3">
      <a href="/" style="text-decoration: none;" class="flex-1 text-center py-3 px-4 min-h-[44px] inline-flex items-center justify-center rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-bold transition">
        Découvrir AJIR Cameroun
      </a>
      <a href="/#schedule" style="text-decoration: none;" class="flex-1 text-center py-3 px-4 min-h-[44px] inline-flex items-center justify-center rounded-full border border-[#E2DACB] hover:border-[#14324A] text-[#14324A] text-xs font-bold transition">
        Programme des 6 heures
      </a>
    </div>
  </div>
</div>`;
  } else {
    cardHtml = `<div class="bg-white rounded-3xl border border-[#F5C2C0] shadow-lg p-8 text-center space-y-4">
  <div class="w-14 h-14 rounded-full bg-[#FDECEC] text-[#B3261E] mx-auto flex items-center justify-center">
    <svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/></svg>
  </div>
  <h1 class="font-display text-xl font-bold text-[#14324A]">Signature invalide ou billet introuvable</h1>
  <p class="text-sm text-[#56626E]">
    Ce code QR n'a pas pu être authentifié sur la plateforme officielle AJIR Cameroun.
  </p>
  <div class="pt-2 flex flex-wrap justify-center gap-3">
    <a href="/" style="text-decoration: none;" class="inline-flex items-center justify-center px-6 py-3 min-h-[44px] rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold transition">
      Retour au site officiel AJIR Cameroun
    </a>
    <a href="/billets/retrouver/" style="text-decoration: none;" class="inline-flex items-center justify-center px-6 py-3 min-h-[44px] rounded-full border border-[#E2DACB] hover:border-[#14324A] text-[#14324A] text-xs font-bold transition">
      Retrouver mon billet
    </a>
  </div>
</div>`;
  }

  const content = `<div class="min-h-[75vh] bg-[#F6F1E7] py-12 px-4 flex items-center justify-center">
  <div class="max-w-lg w-full">
    ${cardHtml}
  </div>
</div>`;

  return renderPublicLayout({
    title: `Vérification Pass Officiel — ${EVENT_META.title}`,
    content,
    csrfToken: props.csrfToken,
    cspNonce: props.cspNonce,
    flash: props.flash,
    siteConfig: props.siteConfig,
    showAiAssistant: false,
  });
}

export function renderEmailPreviewPage(params: {
  lang: "fr" | "en";
  emailHtml: string;
  csrfToken?: string;
}): string {
  const { lang, emailHtml } = params;
  const frActive = lang === "fr";
  const csrf = escapeHtml(params.csrfToken ?? "");

  return `<!DOCTYPE html>
<html lang="${lang}" data-theme="ajircam">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Aperçu e-mail de confirmation — AJIR Cameroun 2027</title>
  <meta name="csrf-token" content="${csrf}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="icon" type="image/png" href="/img/brand/ajir-icon.png">
  <link rel="apple-touch-icon" href="/img/brand/ajir-icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,600;0,700;1,400&family=Source+Sans+3:wght@400;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/app.css">
</head>
<body class="min-h-screen bg-[#F6F1E7] text-[#1C2833] antialiased">
  <div class="bg-white border-b border-[#E2DACB] px-4 py-3.5">
    <div class="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-3">
        <a href="/" class="inline-flex flex-col items-start justify-center leading-none min-h-[44px]" aria-label="Accueil AJIR">
          <img src="/img/brand/ajir-logo-light.png" alt="AJIR" class="h-5 w-auto object-contain">
          <span class="mt-0.5 text-[9px] font-display font-bold tracking-[0.22em] uppercase text-[#85601A] leading-none">CAMEROUN</span>
        </a>
        <div class="border-l border-[#E2DACB] pl-3">
          <div class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Aperçu e-mail</div>
          <div class="text-xs text-[#56626E] tabular-nums">Données fictives : Jean-Marc Ndongo &middot; AJIR-DEMO2027 &middot; AJ-G-94F2A1 &middot; Pass Grand Public &middot; 10 000 FCFA</div>
        </div>
      </div>

      <div class="flex items-center gap-2.5">
        <div class="inline-flex rounded-full p-1 bg-[#F6F1E7] border border-[#E2DACB]" role="tablist" aria-label="Langue de l'e-mail">
          <a href="/billets/apercu-email/?lang=fr" class="px-4 py-2 min-h-[38px] inline-flex items-center rounded-full text-xs font-bold transition ${
            frActive
              ? "bg-[#B8862B] text-[#0E2436]"
              : "text-[#14324A] hover:bg-[#EDE7DA]"
          }">Français</a>
          <a href="/billets/apercu-email/?lang=en" class="px-4 py-2 min-h-[38px] inline-flex items-center rounded-full text-xs font-bold transition ${
            !frActive
              ? "bg-[#B8862B] text-[#0E2436]"
              : "text-[#14324A] hover:bg-[#EDE7DA]"
          }">English</a>
        </div>
        <a href="/" class="px-4 py-2 min-h-[40px] inline-flex items-center rounded-full border border-[#E2DACB] hover:border-[#14324A] text-[#14324A] text-xs font-semibold transition">
          Retour au site
        </a>
      </div>
    </div>
  </div>

  <main class="max-w-5xl mx-auto px-4 py-6">
    <iframe
      title="Aperçu de l'e-mail de confirmation AJIR Cameroun 2027"
      srcdoc="${escapeHtml(emailHtml)}"
      class="w-full min-h-[820px] border border-[#E2DACB] rounded-2xl bg-white shadow-sm"
    ></iframe>
  </main>
</body>
</html>`;
}

export interface SimulatorPageProps {
  order: OrderWithDetails;
  siteConfig: SiteConfigRecord;
  csrfToken: string;
  cspNonce?: string;
  flash?: FlashMessage | null;
}

export function renderSimulatorPage(props: SimulatorPageProps): string {
  const { order } = props;
  const fullName = `${order.buyer_first_name} ${order.buyer_last_name}`.trim();

  const content = `<div class="max-w-lg mx-auto px-4 py-10">
  <div class="bg-white rounded-2xl shadow-lg border-2 border-[#B8862B] p-6 sm:p-8 space-y-5">
    <div class="flex items-center justify-between gap-2">
      <span class="inline-flex px-3 py-1 rounded-full text-xs font-bold bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]">
        MODE SANDBOX LOCAL CINETPAY
      </span>
      <span class="text-xs font-semibold text-[#56626E] tabular-nums">
        Exp. ${escapeHtml(formatDoualaDateTime(order.expires_at))}
      </span>
    </div>

    <h1 class="font-display text-xl font-bold text-[#14324A]">
      Guichet de test — <span class="tabular-nums">${escapeHtml(order.reference)}</span>
    </h1>

    <div class="p-4 rounded-xl bg-[#F6F1E7] border border-[#E2DACB] space-y-1.5 text-sm text-[#1C2833]">
      <div><strong>Participant :</strong> ${escapeHtml(fullName)}</div>
      <div><strong>Catégorie :</strong> ${escapeHtml(order.category_name)} (&times; <span class="tabular-nums">${
        order.quantity
      }</span>)</div>
      <div class="text-lg font-bold text-[#14324A] pt-1 tabular-nums">
        Montant : ${escapeHtml(formatFcfa(order.total_amount_xaf))}
      </div>
    </div>

    <form method="post" action="/payments/simulateur/${encodeURIComponent(order.reference)}/" class="space-y-4">
      <input type="hidden" name="_csrf" value="${escapeHtml(props.csrfToken)}">

      <div>
        <label for="simulator_channel" class="block text-sm font-semibold text-[#1C2833] mb-1.5">
          Canal de paiement simulé
        </label>
        <select id="simulator_channel" name="channel" class="w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-3.5 py-2.5 text-sm text-[#1C2833] focus:border-[#14324A] focus:outline-none">
          <option value="MOMO_MTN">MTN Mobile Money Cameroun (2,5 % frais)</option>
          <option value="ORANGE_MONEY">Orange Money Cameroun (2,5 % frais)</option>
          <option value="CARD">Carte Visa / Mastercard (3,5 % frais)</option>
          <option value="EXPRESS_UNION">Express Union Mobile</option>
        </select>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        <button type="submit" name="action" value="accept" class="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#2B6A4C] hover:bg-[#21543C] text-white font-bold text-sm transition cursor-pointer">
          Simuler Paiement Réussi
        </button>
        <button type="submit" name="action" value="decline" class="min-h-[46px] px-4 py-2.5 rounded-xl border border-[#B3261E] text-[#B3261E] hover:bg-[#FDECEC] font-bold text-sm transition cursor-pointer">
          Simuler Annulation
        </button>
      </div>
    </form>

    <p class="text-xs text-[#56626E] leading-relaxed">
      En production, cette page est remplacée par la redirection officielle vers le guichet sécurisé CinetPay.
    </p>

    <div class="pt-1 text-center">
      <a href="/billets/commande/${encodeURIComponent(order.reference)}/" style="text-decoration: none;" class="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14324A] hover:text-[#85601A] transition">
        &lsaquo; Revenir au récapitulatif de commande
      </a>
    </div>
  </div>
</div>`;

  return renderMinimalLayout({
    title: `Simulateur Sandbox CinetPay — ${order.reference}`,
    content,
    csrfToken: props.csrfToken,
    cspNonce: props.cspNonce,
    flash: props.flash,
    bodyClass: "min-h-screen bg-[#FAF7F0] text-[#1C2833] antialiased",
  });
}

export interface PaymentErrorViewProps {
  title: string;
  message: string;
  backHref?: string;
  backLabel?: string;
  secondaryHref?: string;
  secondaryLabel?: string;
  siteConfig?: SiteConfigRecord;
  csrfToken?: string;
  cspNonce?: string;
}

export function renderPaymentErrorView(props: PaymentErrorViewProps): string {
  const backHref = props.backHref ?? "/billets/acheter/";
  const backLabel = props.backLabel ?? "Recommencer une réservation";
  const supportEmail = props.siteConfig?.support_email || EVENT_META.defaultSupportEmail;
  const supportPhone = props.siteConfig?.support_phone || EVENT_META.defaultSupportPhone;

  const content = `<div class="max-w-lg mx-auto px-4 py-12 space-y-5">
  <div class="bg-white rounded-2xl shadow-sm border border-[#F5C2C0] p-6 sm:p-8 space-y-4">
    <h1 class="font-display text-xl font-bold text-[#B3261E]">${escapeHtml(props.title)}</h1>
    <p class="text-sm text-[#1C2833] leading-relaxed">${escapeHtml(props.message)}</p>
    <div class="flex flex-wrap gap-3 pt-1">
      <a href="${escapeHtml(backHref)}" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-bold text-sm transition">
        ${escapeHtml(backLabel)}
      </a>
      ${
        props.secondaryHref && props.secondaryLabel
          ? `<a href="${escapeHtml(props.secondaryHref)}" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl border border-[#E2DACB] hover:border-[#14324A] text-[#14324A] font-semibold text-sm transition">
        ${escapeHtml(props.secondaryLabel)}
      </a>`
          : `<a href="/" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl border border-[#E2DACB] hover:border-[#14324A] text-[#14324A] font-semibold text-sm transition">
        Accueil
      </a>`
      }
    </div>
  </div>

  <div class="rounded-xl bg-[#F6F1E7] border border-[#E2DACB] p-4 text-xs text-[#56626E]">
    Assistance billetterie : <strong class="text-[#14324A]">${escapeHtml(supportEmail)}</strong> &middot; ${escapeHtml(
      supportPhone
    )}
  </div>
</div>`;

  return renderMinimalLayout({
    title: `${props.title} — AJIR Cameroun 2027`,
    content,
    csrfToken: props.csrfToken,
    cspNonce: props.cspNonce,
    bodyClass: "min-h-screen bg-[#FAF7F0] text-[#1C2833] antialiased",
  });
}

export function renderPaymentReturnNeutralPage(params: {
  siteConfig: SiteConfigRecord;
  csrfToken?: string;
  cspNonce?: string;
}): string {
  const supportEmail = params.siteConfig.support_email || EVENT_META.defaultSupportEmail;
  const supportPhone = params.siteConfig.support_phone || EVENT_META.defaultSupportPhone;

  const content = `<div class="bg-[#F6F1E7] min-h-[75vh]">
  <div class="max-w-lg mx-auto px-4 py-12 space-y-5">
    <div>
      <p class="text-xs font-bold uppercase tracking-wider text-[#85601A]">Retour de paiement</p>
      <h1 class="font-display text-2xl font-bold text-[#14324A] mt-1">Vérifiez votre boîte e-mail</h1>
    </div>

    <div class="bg-white rounded-2xl border border-[#E2DACB] shadow-sm p-6 space-y-4">
      <div class="rounded-xl bg-[#FBF4E4] border border-[#E3C58A] px-4 py-3 text-sm font-bold text-[#85601A]">
        Accès protégé aux billets nominatifs
      </div>
      <p class="text-sm text-[#1C2833] leading-relaxed">
        Pour protéger vos données personnelles, le détail de votre commande et vos billets PDF ne s'affichent que dans le navigateur ayant initié la réservation ou via le lien personnel envoyé dans votre e-mail de confirmation.
      </p>
      <p class="text-xs text-[#56626E] leading-relaxed">
        Si votre paiement vient d'être validé, consultez votre boîte e-mail (y compris les courriers indésirables) ou utilisez l'outil ci-dessous avec votre référence et votre e-mail.
      </p>
      <div class="flex flex-wrap gap-3 pt-1">
        <a href="/billets/retrouver/" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-bold text-sm transition">
          Retrouver mon billet
        </a>
        <a href="/" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl border border-[#E2DACB] hover:border-[#14324A] text-[#14324A] font-semibold text-sm transition">
          Retour à l'accueil
        </a>
      </div>
    </div>

    <div class="rounded-xl bg-white border border-[#E2DACB] p-4 text-xs text-[#56626E]">
      Support organisation : <strong class="text-[#14324A]">${escapeHtml(supportEmail)}</strong> &middot; ${escapeHtml(
        supportPhone
      )}
    </div>
  </div>
</div>`;

  return renderPublicLayout({
    title: "Retour de paiement — AJIR Cameroun 2027",
    content,
    csrfToken: params.csrfToken,
    cspNonce: params.cspNonce,
    siteConfig: params.siteConfig,
    showAiAssistant: false,
  });
}

export function renderAccessDeniedPage(params: {
  title: string;
  message: string;
  siteConfig: SiteConfigRecord;
  csrfToken?: string;
  cspNonce?: string;
}): string {
  const content = `<div class="bg-[#F6F1E7] min-h-[75vh]">
  <div class="max-w-lg mx-auto px-4 py-12">
    <div class="bg-white rounded-2xl border border-[#F5C2C0] shadow-sm p-6 sm:p-8 space-y-4">
      <div class="rounded-xl bg-[#FDECEC] border border-[#F5C2C0] px-4 py-3 text-sm font-bold text-[#B3261E]" role="alert">
        ${escapeHtml(params.title)}
      </div>
      <p class="text-sm text-[#1C2833] leading-relaxed">${escapeHtml(params.message)}</p>
      <div class="flex flex-wrap gap-3 pt-1">
        <a href="/billets/retrouver/" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] font-bold text-sm transition">
          Retrouver mon billet
        </a>
        <a href="/" style="text-decoration: none;" class="inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl border border-[#E2DACB] hover:border-[#14324A] text-[#14324A] font-semibold text-sm transition">
          Retour à l'accueil
        </a>
      </div>
    </div>
  </div>
</div>`;

  return renderPublicLayout({
    title: `${params.title} — AJIR Cameroun 2027`,
    content,
    csrfToken: params.csrfToken,
    cspNonce: params.cspNonce,
    siteConfig: params.siteConfig,
    showAiAssistant: false,
  });
}
