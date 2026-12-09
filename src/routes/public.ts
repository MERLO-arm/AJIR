/**
 * Public HTTP routes for AJIR Cameroun 2027:
 * - GET / & POST / (homepage, newsletter & Pôle 5 / contact intake)
 * - GET /prelancement & POST /prelancement (waitlist)
 * - GET /cgv & GET /mentions-legales
 * - GET /health & GET /healthz (D1 SELECT 1 probe)
 * - POST /api/ai-assistant (Groq proxy with 8s timeout + deterministic French fallback)
 */
import { Hono } from "hono";
import {
  AJIR_AI_SYSTEM_PROMPT,
  AJIR_GRADES,
  AJIR_LEVERS,
  ENTERPRISE_TIERS,
  EVENT_META,
  SCHEDULE_ITEMS,
  SPEAKERS,
} from "../data/event";
import { getClientIp, rateLimit, setFlash } from "../lib/auth";
import { randomHex } from "../lib/crypto";
import { getPublicCategoriesAvailability, getSiteConfig, logAudit } from "../lib/db";
import { formatFcfa, normalizeCmPhone, sanitizeForbiddenWords } from "../lib/format";
import {
  ALLOWED_AGE_BRACKETS,
  ALLOWED_ENGAGEMENT_TYPES,
  ALLOWED_GRADES,
  ALLOWED_LEVERS,
  ALLOWED_POLES,
  ALLOWED_PROFILE_TYPES,
  ALLOWED_RESIDENCE_ZONES,
  normalizeSafeHttpUrl,
} from "../lib/membership";
import type {
  AppContext,
  AppEnv,
  AppVariables,
  MembershipAgeBracket,
  MembershipApplicationRecord,
  MembershipEngagementType,
  MembershipGradeCode,
  MembershipProfileType,
  MembershipResidenceZone,
  PublicCategoryAvailability,
  SiteConfigRecord,
} from "../types";
import { renderHomePage, renderLegalPage, renderPrelaunchPage } from "../views/home";
import { renderMinimalLayout, renderPublicLayout } from "../views/layout";
import {
  renderMembershipConfirmationPage,
  renderMembershipFormPage,
  type MembershipFormValues,
} from "../views/membership";

export const publicRoutes = new Hono<{
  Bindings: AppEnv;
  Variables: AppVariables;
}>();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMOJI_STRIP_REGEX =
  /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|[\u200D\uFE0F\u20E3]/gu;

const PUBLIC_ASSETS_HEAD = "";
const PUBLIC_AI_SCRIPTS = "";

async function resolveSiteConfig(c: AppContext): Promise<SiteConfigRecord> {
  return c.get("siteConfig") ?? (await getSiteConfig(c.env.DB));
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

function isValidEmail(email: string): boolean {
  return email.length > 3 && email.length <= 254 && EMAIL_REGEX.test(email);
}

async function verifyTurnstileIfConfigured(
  c: AppContext,
  tokenRaw: unknown
): Promise<boolean> {
  const secret = (c.env.TURNSTILE_SECRET_KEY || "").trim();
  if (!secret) return true;

  const token = typeof tokenRaw === "string" ? tokenRaw.trim() : "";
  if (!token) return false;

  try {
    const body = new URLSearchParams({
      secret,
      response: token,
      remoteip: getClientIp(c),
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { success?: boolean };
      return data.success === true;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

async function upsertLaunchSubscriber(
  db: D1Database,
  email: string,
  nowMs: number
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO launch_subscribers (email, created_at)
       VALUES (?, ?)
       ON CONFLICT(email) DO UPDATE SET created_at = excluded.created_at`
    )
    .bind(email, nowMs)
    .run();
}

function cleanAiReply(raw: string): string {
  const withoutEmojis = raw
    .replace(EMOJI_STRIP_REGEX, "")
    .replace(/Stop waiting\.?\s*ACT\.?/gi, EVENT_META.signatureFr)
    .replace(/Stop waiting\.?/gi, EVENT_META.signatureFr);
  const sanitized = sanitizeForbiddenWords(withoutEmojis);
  return sanitized
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && arr[idx - 1].length > 0))
    .join("\n")
    .trim();
}

function buildLiveSystemPrompt(
  categories: PublicCategoryAvailability[],
  siteConfig: SiteConfigRecord
): string {
  const statusText = siteConfig.lists_frozen
    ? `Listes gelées depuis le ${EVENT_META.freezeDate}`
    : siteConfig.sales_open
      ? "Billetterie publique ouverte"
      : "Billetterie publique temporairement suspendue";

  const availabilityLines = categories.map((cat) => {
    const state = siteConfig.lists_frozen
      ? "Listes gelées"
      : !siteConfig.sales_open
        ? "Ventes suspendues"
        : cat.available && !cat.sold_out
          ? "Places disponibles"
          : "Complet";
    return `- ${cat.name} (${cat.code}) : ${formatFcfa(cat.price_xaf)} — Statut : ${state}`;
  });

  return `${AJIR_AI_SYSTEM_PROMPT}

ÉTAT ACTUEL EN DIRECT (ne jamais révéler de nombre exact de places restantes ni de montant encaissé) :
- Statut général : ${statusText}
${availabilityLines.join("\n")}
- Contact support : ${siteConfig.support_email} · ${siteConfig.support_phone}`;
}

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function formatPublicCategoryLine(
  cat: PublicCategoryAvailability,
  siteConfig: SiteConfigRecord
): string {
  const status = siteConfig.lists_frozen
    ? "listes gelées"
    : !siteConfig.sales_open
      ? "ventes suspendues"
      : cat.available && !cat.sold_out
        ? "places disponibles"
        : "complet";
  return `${cat.name} (${formatFcfa(cat.price_xaf)}, ${status})`;
}

function deterministicAiReply(
  question: string,
  categories: PublicCategoryAvailability[],
  siteConfig: SiteConfigRecord
): string {
  const q = normalizeQuery(question);

  // Strict confidentiality guard on seat counts & revenue
  if (
    /\b(combien|restant|reste|quota|chiffre d[' ]affaires|encaisse|recette|revenu|montant total)\b/.test(
      q
    )
  ) {
    const summary = categories
      .filter((c) => c.is_public)
      .map((c) => formatPublicCategoryLine(c, siteConfig))
      .join(" ; ");
    return `La capacité maximale de la conférence est strictement fixée à ${EVENT_META.maxCapacity} participants. Par confidentialité, le décompte exact des places restantes et les montants encaissés ne sont pas communiqués publiquement.\nÉtat actuel des Pass publics : ${
      summary || "consultez la section Billetterie sur la page d'accueil"
    }.`;
  }

  if (
    /\b(75|15|10|orphelinat|caisse|comite|affectation|transparence|repartition|utilisation)\b/.test(
      q
    )
  ) {
    return `La conférence inaugurale est financée par le Bureau international, les sponsors et les partenaires. Les recettes nettes de la billetterie ne paient pas la location de la salle : elles sont affectées à ${EVENT_META.allocation.caissePct} % à la Caisse AJIR Cameroun, ${EVENT_META.allocation.comitePct} % à la prime du comité d'organisation et ${EVENT_META.allocation.orphelinatPct} % aux dons à l'orphelinat, sans aucune promesse de rendement individuel.`;
  }

  if (/\b(entreprise|package|sponsor|200|400|800|pole 5|mecenat|cadre)\b/.test(q)) {
    const tiers = ENTERPRISE_TIERS.map(
      (t) => `${t.name} (${formatFcfa(t.price_xaf)})`
    ).join(", ");
    return `Les Packages Entreprises sont proposés en trois paliers par convention écrite avec le Pôle 5 : ${tiers}. Chaque formule inclut 1 cadre dirigeant accrédité, un badge nominatif et des contreparties de visibilité. Utilisez le formulaire de contact en bas de page en choisissant « Package Entreprise / Sponsoring ».`;
  }

  if (/\b(non payant|invitation|vip|media|presse|protocole)\b/.test(q)) {
    return `74 accès non payants sont dédiés sur invitation et validation du comité d'organisation aux invités institutionnels, intervenants, partenaires, ambassadeurs et 6 représentants médias accrédités. Ils ne sont pas disponibles à l'achat public. Pour une demande presse ou institutionnelle, contactez-nous via le formulaire ou à ${siteConfig.support_email}.`;
  }

  if (
    /\b(tarif|prix|billet|pass|cout|acheter|reserver|paiement|cinetpay|mtn|orange|visa|promo|etoo|miss|cud)\b/.test(
      q
    )
  ) {
    const publicLines = categories
      .filter((c) => c.is_public)
      .map((c) => formatPublicCategoryLine(c, siteConfig))
      .join(" ; ");
    return `Voici les tarifs publics actuels : ${
      publicLines || "Pass Université (5 000 FCFA) et Pass Grand Public (10 000 FCFA)"
    }.\nLa réservation bloque votre place pendant ${
      EVENT_META.reservationMinutes
    } minutes le temps de régler via CinetPay (MTN Mobile Money, Orange Money, Visa/Mastercard), avec saisie possible d'un code promotionnel actif (ETOO, MISS, CUD). Votre e-billet PDF avec code QR vérifiable est disponible dès validation sur /billets/acheter/.`;
  }

  if (/\b(intervenant|speaker|invite|yao|etoo|eto|simo|enonchong|ivaha|mbassa|blanche|ngako|nbienou)\b/.test(q)) {
    const names = SPEAKERS.map((s) => `${s.name} (${s.tag})`).join(", ");
    return `La tribune réunit Michael Yao (Fondateur d'AJIR International) ainsi que des personnalités invitées et pressenties : ${names}. La mention « Prévisionnel · Sollicité » indique en toute transparence les sollicitations protocolaires en cours pour le ${EVENT_META.date}.`;
  }

  if (/\b(programme|horaire|heure|duree|quand|deroule|matin|apres|panel|keynote|pause)\b/.test(q)) {
    const first = SCHEDULE_ITEMS[0];
    const keynote = SCHEDULE_ITEMS[2];
    const panel = SCHEDULE_ITEMS[3];
    const closing = SCHEDULE_ITEMS[SCHEDULE_ITEMS.length - 1];
    return `La conférence dure ${EVENT_META.duration} le samedi ${EVENT_META.date} (${EVENT_META.hours}) au ${EVENT_META.venueDetail}.\nTemps forts : ${first.time} accueil et contrôle QR en 5 files ; ${keynote.time} conférence d'ouverture avec Michael Yao ; ${panel.time} Grand Panel (Capital, Savoir, Réseau) ; présentation des 6 leviers, retours de terrain et pitch (présentation structurée d'un projet), questions-réponses jusqu'à ${closing.time}.`;
  }

  if (/\b(krystal|douala|lieu|salle|hiali|adresse|ou|tenue|venir|apporter)\b/.test(q)) {
    return `L'événement se tient le samedi ${EVENT_META.date} (${EVENT_META.hours}) au ${EVENT_META.venueDetail}, à ${EVENT_META.city}.\nUne tenue professionnelle soignée est recommandée. Pensez à présenter votre e-billet PDF avec code QR (sur smartphone ou imprimé) et votre carte d'étudiant si vous détenez un Pass Université. Gel des listes fixé au ${EVENT_META.freezeDate}.`;
  }

  if (/\b(rejoindre|adhesion|adherer|devenir membre|integrer|benevole|club universitaire)\b/.test(q)) {
    return `Pour rejoindre le mouvement AJIR Cameroun (membre adhérent, bénévole en pôle opérationnel, club universitaire ou mentor — distinct de la billetterie conférence), remplissez le formulaire officiel d'adhésion sur /rejoindre/ (ou /adhesion/).\nLe parcours membre s'articule en 4 grades (Éveil, Bâtisseur, Investisseur, Leader) autour des 3 piliers Capital, Savoir et Réseau. ${EVENT_META.signatureFr}`;
  }

  if (/\b(grade|eveil|batisseur|investisseur|leader|levier|pilier|sgi|mission|ajir|qui)\b/.test(q)) {
    const levers = AJIR_LEVERS.map((l) => l.name).join(", ");
    const grades = AJIR_GRADES.map((g) => g.name).join(", ");
    return `AJIR Cameroun (${EVENT_META.fullName}) accompagne les jeunes de 18 à 40 ans selon le principe « ${EVENT_META.principle} ».\nLes 3 piliers (Capital, Savoir, Réseau) s'appuient sur 6 leviers (${levers}) et 4 grades membres (${grades}), incluant la compréhension des Sociétés de Gestion et d'Intermédiation (SGI — intermédiaires financiers agréés). ${EVENT_META.signatureFr}`;
  }

  if (/\b(retrouver|telecharger|pdf|perdu|email|mail|contact|aide|support)\b/.test(q)) {
    return `Pour télécharger à nouveau votre e-billet PDF, rendez-vous sur /billets/retrouver/ avec votre référence de commande et votre adresse e-mail.\nPour toute question d'organisation ou de partenariat, écrivez à ${siteConfig.support_email} ou utilisez le formulaire en bas de la page d'accueil.`;
  }

  const publicSummary = categories
    .filter((c) => c.is_public)
    .map((c) => `${c.name} (${formatFcfa(c.price_xaf)})`)
    .join(" et ");

  return `La ${EVENT_META.title} a lieu le ${EVENT_META.date} (${EVENT_META.hours}) au ${EVENT_META.venueDetail}, pour un maximum strict de ${EVENT_META.maxCapacity} participants.\nBilletterie publique : ${
    publicSummary || "Pass Université 5 000 FCFA et Pass Grand Public 10 000 FCFA"
  } via CinetPay sur /billets/acheter/. Vous pouvez me demander des précisions sur le programme, les intervenants, les Packages Entreprises ou la transparence 75 / 15 / 10. ${EVENT_META.signatureFr}`;
}

async function queryGroqAssistant(
  c: AppContext,
  message: string,
  history: Array<{ role: "user" | "assistant"; content: string }>,
  categories: PublicCategoryAvailability[],
  siteConfig: SiteConfigRecord
): Promise<string | null> {
  const apiKey = (c.env.GROQ_API_KEY || "").trim();
  if (!apiKey) return null;

  const model = (c.env.GROQ_MODEL || "").trim() || "openai/gpt-oss-120b";
  const systemPrompt = buildLiveSystemPrompt(categories, siteConfig);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        max_tokens: 350,
        messages: [
          { role: "system", content: systemPrompt },
          ...history,
          { role: "user", content: message },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      return null;
    }
    return content;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// ---------------------------------------------------------------------------
// GET / — Public homepage
// ---------------------------------------------------------------------------
publicRoutes.get("/", async (c) => {
  const [siteConfig, categories] = await Promise.all([
    resolveSiteConfig(c),
    getPublicCategoriesAvailability(c.env.DB),
  ]);
  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  const html = renderHomePage({
    categories,
    siteConfig,
    csrfToken,
    flash,
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY,
  });

  return c.html(html);
});

// ---------------------------------------------------------------------------
// POST / — Newsletter & Contact form handler
// ---------------------------------------------------------------------------
publicRoutes.post("/", async (c) => {
  const rl = await rateLimit(c, "contact", 10, 60);
  if (!rl.allowed) {
    await setFlash(
      c,
      "error",
      "Trop de demandes envoyées en peu de temps. Merci de patienter une minute avant de réessayer."
    );
    return c.redirect("/", 303);
  }

  let body: Record<string, string | File>;
  try {
    body = await c.req.parseBody();
  } catch {
    await setFlash(c, "error", "Format de formulaire invalide.");
    return c.redirect("/", 303);
  }

  // Honeypot anti-bot field
  const honeypot = typeof body.website === "string" ? body.website.trim() : "";
  if (honeypot) {
    await setFlash(c, "success", "Merci, votre demande a bien été prise en compte.");
    return c.redirect("/", 303);
  }

  const turnstileOk = await verifyTurnstileIfConfigured(c, body["cf-turnstile-response"]);
  if (!turnstileOk) {
    await setFlash(
      c,
      "error",
      "La vérification de sécurité anti-robot a échoué. Veuillez réessayer."
    );
    return c.redirect("/", 303);
  }

  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    await setFlash(c, "error", "Veuillez saisir une adresse e-mail valide.");
    return c.redirect("/", 303);
  }

  const firstName = typeof body.first_name === "string" ? body.first_name.trim() : "";
  const lastName = typeof body.last_name === "string" ? body.last_name.trim() : "";
  const fallbackName =
    typeof body.name === "string"
      ? body.name.trim()
      : typeof body.nom === "string"
        ? body.nom.trim()
        : "";
  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim() || fallbackName;

  const formType =
    typeof body.form_type === "string" ? body.form_type.trim().toLowerCase() : "";
  const rawSubject = typeof body.subject === "string" ? body.subject.trim() : "";
  const rawTopicField = typeof body.topic === "string" ? body.topic.trim() : "";
  const allowedTopics = new Set(["NEWSLETTER", "ENTREPRISE", "UNIVERSITE", "MEDIA", "AUTRE"]);

  let topic: string;
  if (formType === "newsletter") {
    topic = "NEWSLETTER";
  } else {
    const candidate = (rawTopicField || rawSubject).toUpperCase();
    if (allowedTopics.has(candidate)) {
      topic = candidate;
    } else if (rawSubject) {
      const normSubj = normalizeQuery(rawSubject);
      if (/\b(entreprise|package|sponsor|corporate|200|400|800|pole 5)\b/.test(normSubj)) {
        topic = "ENTREPRISE";
      } else if (/\b(universit|etudiant|club|ecole)\b/.test(normSubj)) {
        topic = "UNIVERSITE";
      } else if (/\b(media|presse|protocole|partenariat)\b/.test(normSubj)) {
        topic = "MEDIA";
      } else {
        topic = "AUTRE";
      }
    } else {
      topic = formType === "contact" ? "AUTRE" : "NEWSLETTER";
    }
  }

  const organization =
    typeof body.organization === "string" ? body.organization.trim().slice(0, 120) : "";
  const message =
    typeof body.message === "string" ? body.message.trim().slice(0, 1000) : "";

  const kind: "NEWSLETTER" | "CONTACT" =
    formType === "newsletter"
      ? "NEWSLETTER"
      : formType === "contact"
        ? "CONTACT"
        : topic === "NEWSLETTER" && message.length === 0
          ? "NEWSLETTER"
          : "CONTACT";

  if (kind === "CONTACT" && !fullName && !message) {
    await setFlash(
      c,
      "error",
      "Veuillez renseigner votre nom et votre message pour toute prise de contact."
    );
    return c.redirect("/", 303);
  }

  const nowMs = Date.now();
  await upsertLaunchSubscriber(c.env.DB, email, nowMs);
  await logAudit(c.env.DB, {
    actorId: null,
    action: "PUBLIC_CONTACT_INQUIRY",
    targetType: "launch_subscriber",
    targetId: email,
    details: {
      kind,
      topic,
      subject: rawSubject.slice(0, 160),
      name: fullName.slice(0, 120),
      organization,
      message: message.slice(0, 500),
    },
    ipAddress: getClientIp(c),
    nowMs,
  });

  if (kind === "NEWSLETTER") {
    await setFlash(
      c,
      "success",
      "Inscription confirmée. Vous serez informé des actualités et ouvertures d'AJIR Cameroun 2027."
    );
  } else {
    await setFlash(
      c,
      "success",
      "Merci, votre message a bien été transmis au comité d'organisation AJIR Cameroun."
    );
  }
  return c.redirect("/", 303);
});

// ---------------------------------------------------------------------------
// GET /prelancement & POST /prelancement — Pre-launch waitlist
// ---------------------------------------------------------------------------
async function handlePrelaunchGet(c: AppContext) {
  const siteConfig = await resolveSiteConfig(c);
  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  const content = renderPrelaunchPage({
    siteConfig,
    csrfToken,
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY,
  });

  const html = renderMinimalLayout({
    title: `Liste d'attente — ${EVENT_META.title}`,
    description: `Inscrivez-vous à la liste d'attente officielle pour la ${EVENT_META.title} du ${EVENT_META.date} à Douala.`,
    content,
    csrfToken,
    flash,
    extraHead: PUBLIC_ASSETS_HEAD,
    darkSurface: false,
  });

  return c.html(html);
}

async function handlePrelaunchPost(c: AppContext) {
  const redirectPath = new URL(c.req.url).pathname || "/prelancement";
  const rl = await rateLimit(c, "prelaunch", 10, 60);
  if (!rl.allowed) {
    await setFlash(
      c,
      "error",
      "Trop de tentatives. Merci de patienter une minute avant de réessayer."
    );
    return c.redirect(redirectPath, 303);
  }

  let body: Record<string, string | File>;
  try {
    body = await c.req.parseBody();
  } catch {
    await setFlash(c, "error", "Format de formulaire invalide.");
    return c.redirect(redirectPath, 303);
  }

  const honeypot = typeof body.website === "string" ? body.website.trim() : "";
  if (honeypot) {
    await setFlash(
      c,
      "success",
      "Votre inscription sur la liste d'attente a bien été enregistrée."
    );
    return c.redirect(redirectPath, 303);
  }

  const turnstileOk = await verifyTurnstileIfConfigured(c, body["cf-turnstile-response"]);
  if (!turnstileOk) {
    await setFlash(
      c,
      "error",
      "La vérification anti-robot a échoué. Veuillez réessayer."
    );
    return c.redirect(redirectPath, 303);
  }

  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    await setFlash(c, "error", "Veuillez saisir une adresse e-mail valide.");
    return c.redirect(redirectPath, 303);
  }

  const firstName = typeof body.first_name === "string" ? body.first_name.trim() : "";
  const lastName = typeof body.last_name === "string" ? body.last_name.trim() : "";
  const fallbackName =
    typeof body.name === "string"
      ? body.name.trim()
      : typeof body.nom === "string"
        ? body.nom.trim()
        : "";
  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim() || fallbackName;

  if ((body.first_name !== undefined || body.last_name !== undefined) && !fullName) {
    await setFlash(c, "error", "Veuillez renseigner votre prénom et votre nom.");
    return c.redirect(redirectPath, 303);
  }

  const rawCategory =
    typeof body.preferred_category === "string"
      ? body.preferred_category.trim().toUpperCase()
      : "GRAND_PUBLIC";
  const allowedCategories = new Set([
    "UNIVERSITE",
    "GRAND_PUBLIC",
    "ENTREPRISE_CADRE",
    "PARTENAIRE_MEDIA",
  ]);
  const preferredCategory = allowedCategories.has(rawCategory)
    ? rawCategory
    : "GRAND_PUBLIC";

  const nowMs = Date.now();
  await upsertLaunchSubscriber(c.env.DB, email, nowMs);
  await logAudit(c.env.DB, {
    actorId: null,
    action: "PUBLIC_CONTACT_INQUIRY",
    targetType: "launch_subscriber",
    targetId: email,
    details: {
      kind: "PRELAUNCH",
      name: fullName.slice(0, 120),
      preferred_category: preferredCategory,
    },
    ipAddress: getClientIp(c),
    nowMs,
  });

  await setFlash(
    c,
    "success",
    "Votre inscription sur la liste d'attente officielle d'AJIR Cameroun 2027 est confirmée."
  );
  return c.redirect(redirectPath, 303);
}

publicRoutes.get("/prelancement", handlePrelaunchGet);
publicRoutes.get("/prelancement/", handlePrelaunchGet);
publicRoutes.post("/prelancement", handlePrelaunchPost);
publicRoutes.post("/prelancement/", handlePrelaunchPost);

// ---------------------------------------------------------------------------
// GET/POST /rejoindre & /adhesion — Shareable AJIR Movement Membership Form
// ---------------------------------------------------------------------------
function firstBodyStr(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw)) {
    const first = raw.find((item) => typeof item === "string");
    return typeof first === "string" ? first.trim() : "";
  }
  return "";
}

function allBodyStrings(raw: unknown): string[] {
  if (typeof raw === "string") {
    const t = raw.trim();
    return t ? [t] : [];
  }
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === "string")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

async function handleMembershipGet(c: AppContext) {
  const siteConfig = await resolveSiteConfig(c);
  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  const content = renderMembershipFormPage({
    csrfToken,
    siteConfig,
    siteBaseUrl: c.env.SITE_BASE_URL,
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY,
  });

  const html = renderMinimalLayout({
    title: `Rejoindre AJIR Cameroun — Formulaire officiel d'adhésion`,
    description: `Formulaire officiel d'adhésion au mouvement AJIR Cameroun (${EVENT_META.fullName}). Membres, bénévoles, clubs universitaires et mentors.`,
    content,
    csrfToken,
    flash,
    extraHead: PUBLIC_ASSETS_HEAD,
    darkSurface: false,
  });

  return c.html(html);
}

async function handleMembershipPost(c: AppContext) {
  const siteConfig = await resolveSiteConfig(c);
  const csrfToken = c.get("csrfToken") ?? "";

  const renderFormError = (
    errors: string[],
    values: Partial<MembershipFormValues>,
    statusCode: 400 | 429 = 400
  ) => {
    const content = renderMembershipFormPage({
      csrfToken,
      siteConfig,
      siteBaseUrl: c.env.SITE_BASE_URL,
      turnstileSiteKey: c.env.TURNSTILE_SITE_KEY,
      values,
      errors,
    });
    const html = renderMinimalLayout({
      title: `Rejoindre AJIR Cameroun — Formulaire officiel d'adhésion`,
      description: `Formulaire officiel d'adhésion au mouvement AJIR Cameroun (${EVENT_META.fullName}).`,
      content,
      csrfToken,
      extraHead: PUBLIC_ASSETS_HEAD,
      darkSurface: false,
    });
    return c.html(html, statusCode);
  };

  const rl = await rateLimit(c, "membership_join", 10, 60);
  if (!rl.allowed) {
    return renderFormError(
      ["Trop de candidatures envoyées en peu de temps. Merci de patienter une minute avant de réessayer."],
      {},
      429
    );
  }

  let body: Record<string, string | File | (string | File)[]>;
  try {
    body = await c.req.parseBody({ all: true });
  } catch {
    return renderFormError(["Format de formulaire invalide."], {}, 400);
  }

  // Honeypot anti-bot field: silent success without persisting to D1
  const honeypot = firstBodyStr(body.website);
  if (honeypot) {
    await setFlash(
      c,
      "success",
      "Merci, votre demande d'adhésion à AJIR Cameroun a bien été transmise."
    );
    return c.redirect("/rejoindre/", 303);
  }

  const firstName = firstBodyStr(body.first_name).slice(0, 80);
  const lastName = firstBodyStr(body.last_name).slice(0, 80);
  const email = normalizeEmail(firstBodyStr(body.email));
  const rawPhone = firstBodyStr(body.phone).slice(0, 32);
  const normalizedPhone = normalizeCmPhone(rawPhone);
  const rawAge = firstBodyStr(body.age_bracket);
  const rawZone = firstBodyStr(body.residence_zone).toUpperCase();
  const cityCountry = firstBodyStr(body.city_country).slice(0, 120);
  const rawProfile = firstBodyStr(body.profile_type).toUpperCase();
  const organizationSector = firstBodyStr(body.organization_sector).slice(0, 160);
  const rawLinkedin = firstBodyStr(body.linkedin_url).slice(0, 250);
  const rawEngagement = firstBodyStr(body.engagement_type).toUpperCase();
  const rawGrade = firstBodyStr(body.desired_grade).toUpperCase();
  const rawInterests = allBodyStrings(body.interests).filter((x) => ALLOWED_LEVERS.has(x));
  const rawPole = firstBodyStr(body.preferred_pole);
  const preferredPole = ALLOWED_POLES.has(rawPole) ? rawPole : "";
  const motivation = firstBodyStr(body.motivation).slice(0, 1500);
  const referralSource = firstBodyStr(body.referral_source).slice(0, 120);
  const acceptedCharter = ["1", "on", "true", "yes"].includes(
    firstBodyStr(body.accepted_charter).toLowerCase()
  );

  const formValues: MembershipFormValues = {
    first_name: firstName,
    last_name: lastName,
    email,
    phone: rawPhone,
    age_bracket: (ALLOWED_AGE_BRACKETS.has(rawAge) ? rawAge : "25-30") as MembershipAgeBracket,
    residence_zone: (ALLOWED_RESIDENCE_ZONES.has(rawZone)
      ? rawZone
      : "CAMEROUN") as MembershipResidenceZone,
    city_country: cityCountry,
    profile_type: (ALLOWED_PROFILE_TYPES.has(rawProfile)
      ? rawProfile
      : "JEUNE_ACTIF") as MembershipProfileType,
    organization_sector: organizationSector,
    linkedin_url: rawLinkedin,
    engagement_type: (ALLOWED_ENGAGEMENT_TYPES.has(rawEngagement)
      ? rawEngagement
      : "MEMBRE_ADHERENT") as MembershipEngagementType,
    desired_grade: (ALLOWED_GRADES.has(rawGrade) ? rawGrade : "EVEIL") as MembershipGradeCode,
    interests: rawInterests,
    preferred_pole: preferredPole,
    motivation,
    referral_source: referralSource,
    accepted_charter: acceptedCharter,
  };

  const turnstileOk = await verifyTurnstileIfConfigured(
    c,
    firstBodyStr(body["cf-turnstile-response"])
  );
  if (!turnstileOk) {
    return renderFormError(
      ["La vérification de sécurité anti-robot a échoué. Veuillez réessayer."],
      formValues,
      400
    );
  }

  const errors: string[] = [];
  if (firstName.length < 2) errors.push("Veuillez renseigner votre prénom (au moins 2 caractères).");
  if (lastName.length < 2) errors.push("Veuillez renseigner votre nom (au moins 2 caractères).");
  if (!isValidEmail(email)) errors.push("Veuillez saisir une adresse e-mail valide.");
  const phoneDigits = normalizedPhone.replace(/\D/g, "");
  if (phoneDigits.length < 8) {
    errors.push("Veuillez renseigner un numéro de téléphone / WhatsApp valide.");
  }
  if (!ALLOWED_AGE_BRACKETS.has(rawAge)) {
    errors.push("Veuillez sélectionner une tranche d'âge valide.");
  }
  if (!ALLOWED_RESIDENCE_ZONES.has(rawZone)) {
    errors.push("Veuillez indiquer votre zone de résidence (Cameroun ou Diaspora).");
  }
  if (cityCountry.length < 2) {
    errors.push("Veuillez préciser votre ville et pays de résidence.");
  }
  if (!ALLOWED_PROFILE_TYPES.has(rawProfile)) {
    errors.push("Veuillez sélectionner votre situation actuelle.");
  }
  if (!ALLOWED_ENGAGEMENT_TYPES.has(rawEngagement)) {
    errors.push("Veuillez choisir votre mode d'engagement au sein d'AJIR.");
  }
  if (!ALLOWED_GRADES.has(rawGrade)) {
    errors.push("Veuillez sélectionner le grade membre souhaité.");
  }

  let safeLinkedin = "";
  if (rawLinkedin) {
    const parsedUrl = normalizeSafeHttpUrl(rawLinkedin);
    if (parsedUrl === null) {
      errors.push("Le lien LinkedIn ou site web saisi n'est pas une adresse web valide.");
    } else {
      safeLinkedin = parsedUrl;
    }
  }

  if (motivation.length < 20) {
    errors.push(
      "Veuillez détailler brièvement votre motivation pour rejoindre AJIR (au moins 20 caractères)."
    );
  }
  if (!acceptedCharter) {
    errors.push(
      "Vous devez adhérer aux valeurs et au principe fondateur d'AJIR Cameroun pour soumettre votre candidature."
    );
  }

  if (errors.length > 0) {
    return renderFormError(errors, formValues, 400);
  }

  const nowMs = Date.now();
  const interestsJson = JSON.stringify(rawInterests);
  let inserted: MembershipApplicationRecord | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    const reference = `AJIR-ADH-${randomHex(4).toUpperCase()}`;
    try {
      const res = await c.env.DB.prepare(
        `INSERT INTO membership_applications (
          reference, first_name, last_name, email, phone,
          age_bracket, residence_zone, city_country, profile_type,
          organization_sector, linkedin_url, engagement_type, desired_grade,
          interests_json, preferred_pole, motivation, referral_source,
          accepted_charter, status, admin_notes, reviewed_by_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'NEW', '', NULL, ?, ?)`
      )
        .bind(
          reference,
          firstName,
          lastName,
          email,
          normalizedPhone,
          formValues.age_bracket,
          formValues.residence_zone,
          cityCountry,
          formValues.profile_type,
          organizationSector,
          safeLinkedin,
          formValues.engagement_type,
          formValues.desired_grade,
          interestsJson,
          preferredPole,
          motivation,
          referralSource,
          nowMs,
          nowMs
        )
        .run();

      const id = Number(res.meta?.last_row_id ?? 0);
      inserted = {
        id,
        reference,
        first_name: firstName,
        last_name: lastName,
        email,
        phone: normalizedPhone,
        age_bracket: formValues.age_bracket,
        residence_zone: formValues.residence_zone,
        city_country: cityCountry,
        profile_type: formValues.profile_type,
        organization_sector: organizationSector,
        linkedin_url: safeLinkedin,
        engagement_type: formValues.engagement_type,
        desired_grade: formValues.desired_grade,
        interests_json: interestsJson,
        preferred_pole: preferredPole,
        motivation,
        referral_source: referralSource,
        accepted_charter: 1,
        status: "NEW",
        admin_notes: "",
        reviewed_by_id: null,
        created_at: nowMs,
        updated_at: nowMs,
      };
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("UNIQUE") || attempt === 2) {
        throw err;
      }
    }
  }

  if (!inserted) {
    return renderFormError(
      ["Une erreur temporaire s'est produite lors de l'enregistrement. Veuillez réessayer."],
      formValues,
      400
    );
  }

  await logAudit(c.env.DB, {
    actorId: null,
    action: "MEMBERSHIP_APPLICATION_SUBMITTED",
    targetType: "membership_application",
    targetId: inserted.reference,
    details: {
      engagement_type: inserted.engagement_type,
      desired_grade: inserted.desired_grade,
      residence_zone: inserted.residence_zone,
      profile_type: inserted.profile_type,
    },
    ipAddress: getClientIp(c),
    nowMs,
  });

  const confirmContent = renderMembershipConfirmationPage({
    application: inserted,
    siteConfig,
    siteBaseUrl: c.env.SITE_BASE_URL,
  });

  const confirmHtml = renderMinimalLayout({
    title: `Candidature enregistrée (${inserted.reference}) — AJIR Cameroun`,
    description: `Confirmation de votre candidature d'adhésion au mouvement AJIR Cameroun.`,
    content: confirmContent,
    csrfToken,
    extraHead: PUBLIC_ASSETS_HEAD,
    darkSurface: false,
  });

  return c.html(confirmHtml, 200);
}

publicRoutes.get("/rejoindre", handleMembershipGet);
publicRoutes.get("/rejoindre/", handleMembershipGet);
publicRoutes.post("/rejoindre", handleMembershipPost);
publicRoutes.post("/rejoindre/", handleMembershipPost);

publicRoutes.get("/adhesion", handleMembershipGet);
publicRoutes.get("/adhesion/", handleMembershipGet);
publicRoutes.post("/adhesion", handleMembershipPost);
publicRoutes.post("/adhesion/", handleMembershipPost);

// ---------------------------------------------------------------------------
// GET /cgv & GET /mentions-legales
// ---------------------------------------------------------------------------
async function renderLegalRoute(c: AppContext, page: "cgv" | "mentions-legales") {
  const siteConfig = await resolveSiteConfig(c);
  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  const content = renderLegalPage({ page, siteConfig });
  const title =
    page === "cgv"
      ? `Conditions Générales de Vente — ${EVENT_META.brandName}`
      : `Mentions légales — ${EVENT_META.brandName}`;

  const html = renderPublicLayout({
    title,
    description: `${title} · ${EVENT_META.title} (${EVENT_META.date}).`,
    content,
    csrfToken,
    flash,
    siteConfig,
    extraHead: PUBLIC_ASSETS_HEAD,
    extraScripts: PUBLIC_AI_SCRIPTS,
    showAiAssistant: true,
  });

  return c.html(html);
}

publicRoutes.get("/cgv", (c) => renderLegalRoute(c, "cgv"));
publicRoutes.get("/cgv/", (c) => renderLegalRoute(c, "cgv"));
publicRoutes.get("/mentions-legales", (c) => renderLegalRoute(c, "mentions-legales"));
publicRoutes.get("/mentions-legales/", (c) => renderLegalRoute(c, "mentions-legales"));

// ---------------------------------------------------------------------------
// GET /health & GET /healthz
// ---------------------------------------------------------------------------
async function handleHealth(c: AppContext) {
  try {
    const row = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    if (row && Number(row.ok) === 1) {
      return c.json({ ok: true, db: "ok" }, 200);
    }
    return c.json({ ok: false, db: "error" }, 503);
  } catch {
    return c.json({ ok: false, db: "error" }, 503);
  }
}

publicRoutes.get("/health", handleHealth);
publicRoutes.get("/health/", handleHealth);
publicRoutes.get("/healthz", handleHealth);
publicRoutes.get("/healthz/", handleHealth);

interface AiActionCard {
  context: string;
  title: string;
  subtitle: string;
  cta_label: string;
  cta_url: string;
}

function detectActionCard(query: string, pagePath: string): AiActionCard {
  const q = normalizeQuery(query);
  const onCheckout = pagePath.toLowerCase().includes("/billets/acheter");

  if (
    /^(salut|bonjour|bonsoir|hello|coucou|hey|bjr|slt|aide|help)\b/.test(q) &&
    q.split(/\s+/).length <= 5
  ) {
    if (onCheckout) {
      return {
        context: "ASSISTANT DE RÉSERVATION · EN DIRECT",
        title: "Besoin d'aide pour remplir ce formulaire ?",
        subtitle: "Choisissez votre Pass (5 000 ou 10 000 FCFA), vos coordonnées puis validez via CinetPay",
        cta_label: "Programme 6h",
        cta_url: "/#schedule",
      };
    }
    return {
      context: "CONSEILLER IA · AJIR CAMEROUN",
      title: "Choisir mon Pass ou découvrir le programme",
      subtitle: "Pass Université (5 000 FCFA) · Pass Grand Public (10 000 FCFA) · Packages B2B",
      cta_label: "Voir les Pass",
      cta_url: "/billets/acheter/",
    };
  }

  if (/\b(entreprise|b2b|package|corporate|sponsor|partenaire|200k|400k|800k|200 000|400 000|800 000|convention)\b/.test(q)) {
    return {
      context: "OFFRE ENTREPRISE · B2B",
      title: "Packages Entreprises (200k / 400k / 800k FCFA)",
      subtitle: "1 cadre dirigeant invité accrédité et visibilité officielle sur convention",
      cta_label: "Souscrire B2B",
      cta_url: "/#contact",
    };
  }

  if (/\b(etudiant|universit|campus|5 000|5000|promo|etoo|miss|cud|ecole|fac)\b/.test(q)) {
    return {
      context: "BILLETTERIE · ÉTUDIANT",
      title: "Pass Université — 5 000 FCFA",
      subtitle: "Accès complet 6h · E-billet PDF + QR vérifiable · Codes promo",
      cta_label: "Choisir ce Pass",
      cta_url: "/billets/acheter/?category=UNIVERSITE",
    };
  }

  if (/\b(intervenant|speaker|paneliste|invite|michael|yao|simo|philippe|rebecca|enonchong|muriel|diane|steven|mbassa|ivaha)\b/.test(q)) {
    return {
      context: "PERSONNALITÉS & INTERVENANTS · 2027",
      title: "Découvrir les 9 Intervenants & Invités",
      subtitle: "Michael Yao, Samuel Eto'o, Philippe Simo, Rebecca Enonchong, Muriel Blanche...",
      cta_label: "Intervenants",
      cta_url: "/#speakers",
    };
  }

  if (/\b(programme|planning|horaire|heure|keynote|panel|deroulement|6h|agenda|chronogramme|quand)\b/.test(q)) {
    return {
      context: "CONDUCTEUR OFFICIEL · 6 HEURES",
      title: "Programme du 27 Février 2027 (09h00 – 15h00)",
      subtitle: "Conférence d'ouverture Michael Yao, Grand Panel, 6 Leviers AJIR",
      cta_label: "Programme",
      cta_url: "/#schedule",
    };
  }

  if (/\b(lieu|krystal|salle|hiali|douala|adresse|acces|tenue|ou|localisation|carte|map)\b/.test(q)) {
    return {
      context: "LIEU & ACCÈS · DOUALA",
      title: "Krystal Palace, Douala — Salle Hiali",
      subtitle: "Accueil QR en 5 files dédiées, espace agape & mobilité Easy Ride",
      cta_label: "Voir le lieu",
      cta_url: "/#venue",
    };
  }

  if (/\b(perdu|retrouver|telecharger|pdf|qr|recu|mon billet|deja paye)\b/.test(q)) {
    return {
      context: "SUPPORT BILLETTERIE · PDF",
      title: "Retrouver mon E-Billet Nominatif",
      subtitle: "Téléchargez immédiatement votre billet PDF signé par référence et e-mail",
      cta_label: "Mon billet",
      cta_url: "/billets/retrouver/",
    };
  }

  if (/\b(billet|pass|tarif|prix|acheter|reserver|inscription|paiement|momo|orange|visa|cinetpay|combien|cout|payer)\b/.test(q)) {
    return {
      context: "BILLETTERIE OFFICIELLE · CINETPAY",
      title: "Pass Grand Public — 10 000 FCFA",
      subtitle: "Paiement MTN MoMo, Orange Money et Visa / Mastercard",
      cta_label: "Réserver",
      cta_url: "/billets/acheter/?category=GRAND_PUBLIC",
    };
  }

  if (/\b(contact|telephone|email|mail|joindre|equipe|pole|organisateur)\b/.test(q)) {
    return {
      context: "CONTACT & COORDINATION · 7 PÔLES",
      title: "Contacter l'équipe AJIR Cameroun",
      subtitle: "Réponse rapide pour vos questions billetterie, presse ou partenariat B2B",
      cta_label: "Nous écrire",
      cta_url: "/#contact",
    };
  }

  if (/\b(ajir|mission|objectif|pilier|levier|formation|mentorat|caisse|orphelinat|75|transparence)\b/.test(q)) {
    return {
      context: "VISION & 6 LEVIERS · AJIR CAMEROUN",
      title: "Découvrir la mission AJIR & les 6 Leviers",
      subtitle: "Capital, Savoir, Réseau · Se former avant d'investir",
      cta_label: "Découvrir",
      cta_url: "/#about",
    };
  }

  return {
    context: "CONFÉRENCE INAUGURALE · 27 FÉV. 2027",
    title: "Réserver votre Pass AJIR Cameroun",
    subtitle: "Pass Université (5 000 FCFA) · Pass Grand Public (10 000 FCFA)",
    cta_label: "Billetterie",
    cta_url: "/billets/acheter/",
  };
}

// ---------------------------------------------------------------------------
// POST /api/ai-assistant — Conversational advisor endpoint
// ---------------------------------------------------------------------------
async function handleAiAssistant(c: AppContext) {
  const rl = await rateLimit(c, "ai", 12, 60);
  if (!rl.allowed) {
    return c.json(
      {
        ok: false,
        error: "Trop de requêtes. Merci de patienter une minute avant de poser une nouvelle question.",
      },
      429
    );
  }

  let payload: {
    mode?: unknown;
    text?: unknown;
    message?: unknown;
    page_path?: unknown;
    history?: unknown;
  } | null = null;
  try {
    payload = (await c.req.json()) as {
      mode?: unknown;
      text?: unknown;
      message?: unknown;
      page_path?: unknown;
      history?: unknown;
    };
  } catch {
    return c.json({ ok: false, error: "Corps JSON invalide." }, 400);
  }

  const mode = typeof payload?.mode === "string" ? payload.mode.trim().toLowerCase() : "chat";

  if (mode === "improve") {
    const rawText = typeof payload?.text === "string" ? payload.text.trim().slice(0, 300) : "";
    if (!rawText) {
      return c.json({ ok: false, error: "Texte vide." }, 400);
    }
    const cleanText = cleanAiReply(rawText);
    const normalized =
      cleanText.charAt(0).toUpperCase() +
      cleanText.slice(1) +
      (/[?!.]$/.test(cleanText) ? "" : " ?");
    return c.json({ ok: true, improved_text: normalized }, 200);
  }

  const rawMessage = typeof payload?.message === "string" ? payload.message.trim() : "";
  if (!rawMessage) {
    return c.json({ ok: false, error: "Veuillez saisir une question." }, 400);
  }
  if (rawMessage.length > 600) {
    return c.json(
      { ok: false, error: "Votre question ne doit pas dépasser 600 caractères." },
      400
    );
  }

  const pagePath = typeof payload?.page_path === "string" ? payload.page_path.trim().slice(0, 200) : "";

  const safeHistory: Array<{ role: "user" | "assistant"; content: string }> = [];
  if (Array.isArray(payload?.history)) {
    for (const item of payload.history.slice(-6)) {
      if (!item || typeof item !== "object") continue;
      const role = (item as { role?: unknown }).role;
      const content = (item as { content?: unknown }).content;
      if (
        (role === "user" || role === "assistant") &&
        typeof content === "string" &&
        content.trim().length > 0
      ) {
        safeHistory.push({
          role,
          content: content.trim().slice(0, 600),
        });
      }
    }
  }

  const [siteConfig, categories] = await Promise.all([
    resolveSiteConfig(c),
    getPublicCategoriesAvailability(c.env.DB),
  ]);

  const groqReply = await queryGroqAssistant(
    c,
    rawMessage,
    safeHistory,
    categories,
    siteConfig
  );

  const rawReply = groqReply ?? deterministicAiReply(rawMessage, categories, siteConfig);
  const reply = cleanAiReply(rawReply);
  const action_card = detectActionCard(rawMessage, pagePath);

  return c.json(
    {
      ok: true,
      reply,
      source: groqReply ? "groq" : "fallback",
      action_card,
    },
    200
  );
}

publicRoutes.post("/api/ai-assistant", handleAiAssistant);
publicRoutes.post("/api/ai-assistant/", handleAiAssistant);
