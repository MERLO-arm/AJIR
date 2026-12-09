/**
 * Domain constants, validation helpers, and UTF-8 BOM CSV exporter
 * for AJIR Cameroun Membership Applications (/rejoindre/ & /backoffice/adhesions/).
 */
import { AJIR_LEVERS, POLES } from "../data/event";
import { sanitizeSpreadsheetCell } from "./excel";
import { formatDoualaDateTime } from "./format";
import type {
  MembershipAgeBracket,
  MembershipApplicationRecord,
  MembershipEngagementType,
  MembershipGradeCode,
  MembershipProfileType,
  MembershipResidenceZone,
  MembershipStatus,
} from "../types";

const encoder = new TextEncoder();

export const MEMBERSHIP_AGE_BRACKETS: ReadonlyArray<{
  value: MembershipAgeBracket;
  label: string;
}> = [
  { value: "18-24", label: "18 – 24 ans" },
  { value: "25-30", label: "25 – 30 ans" },
  { value: "31-35", label: "31 – 35 ans" },
  { value: "36-40", label: "36 – 40 ans" },
  { value: "40+", label: "Plus de 40 ans (Mentor / Dirigeant)" },
];

export const MEMBERSHIP_RESIDENCE_LABELS: Record<MembershipResidenceZone, string> = {
  CAMEROUN: "Cameroun",
  DIASPORA: "Diaspora",
};

export const MEMBERSHIP_PROFILE_LABELS: Record<MembershipProfileType, string> = {
  ETUDIANT: "Étudiant(e)",
  JEUNE_ACTIF: "Jeune actif / Salarié",
  ENTREPRENEUR: "Entrepreneur / Porteur de projet",
  INVESTISSEUR: "Investisseur / Dirigeant",
  MENTOR_EXPERT: "Mentor / Cadre expert",
};

export const MEMBERSHIP_ENGAGEMENT_OPTIONS: ReadonlyArray<{
  value: MembershipEngagementType;
  label: string;
  desc: string;
}> = [
  {
    value: "MEMBRE_ADHERENT",
    label: "Membre adhérent AJIR",
    desc: "Intégrer l'Alliance, accéder aux formations, au réseau et au parcours de progression en 4 grades.",
  },
  {
    value: "BENEVOLE_POLE",
    label: "Bénévole — Pôle opérationnel",
    desc: "S'engager concrètement au sein d'un des 7 pôles AJIR Cameroun pour porter les actions sur le terrain.",
  },
  {
    value: "CLUB_UNIVERSITAIRE",
    label: "Club universitaire AJIR",
    desc: "Rejoindre ou lancer une antenne étudiante AJIR au sein de votre université ou grande école.",
  },
  {
    value: "MENTOR_INTERVENANT",
    label: "Mentor / Formateur",
    desc: "Partager votre expertise, accompagner des jeunes porteurs de projets et renforcer la transmission.",
  },
];

export const MEMBERSHIP_ENGAGEMENT_LABELS: Record<MembershipEngagementType, string> = {
  MEMBRE_ADHERENT: "Membre adhérent AJIR",
  BENEVOLE_POLE: "Bénévole — Pôle opérationnel",
  CLUB_UNIVERSITAIRE: "Club universitaire AJIR",
  MENTOR_INTERVENANT: "Mentor / Formateur",
};

export const MEMBERSHIP_GRADE_LABELS: Record<MembershipGradeCode, string> = {
  EVEIL: "Grade 1 · Éveil",
  BATISSEUR: "Grade 2 · Bâtisseur",
  INVESTISSEUR: "Grade 3 · Investisseur",
  LEADER: "Grade 4 · Leader",
};

export const MEMBERSHIP_STATUS_LABELS: Record<MembershipStatus, string> = {
  NEW: "Nouvelle",
  REVIEWING: "En examen",
  APPROVED: "Acceptée",
  REJECTED: "Non retenue",
};

export const MEMBERSHIP_REFERRAL_OPTIONS: ReadonlyArray<string> = [
  "Recommandation d'un membre AJIR",
  "Université ou Club étudiant",
  "Réseaux sociaux (WhatsApp, LinkedIn, Instagram, TikTok)",
  "Conférence ou Média (TV, Radio, Presse)",
  "Réseau professionnel ou Diaspora",
  "Autre",
];

export const ALLOWED_AGE_BRACKETS = new Set<string>(
  MEMBERSHIP_AGE_BRACKETS.map((x) => x.value)
);
export const ALLOWED_RESIDENCE_ZONES = new Set<string>(["CAMEROUN", "DIASPORA"]);
export const ALLOWED_PROFILE_TYPES = new Set<string>(Object.keys(MEMBERSHIP_PROFILE_LABELS));
export const ALLOWED_ENGAGEMENT_TYPES = new Set<string>(Object.keys(MEMBERSHIP_ENGAGEMENT_LABELS));
export const ALLOWED_GRADES = new Set<string>(Object.keys(MEMBERSHIP_GRADE_LABELS));
export const ALLOWED_STATUSES = new Set<string>(Object.keys(MEMBERSHIP_STATUS_LABELS));
export const ALLOWED_LEVERS = new Set<string>(AJIR_LEVERS.map((l) => l.name));
export const ALLOWED_POLES = new Set<string>(POLES.map((p) => `${p.num} — ${p.name}`));

export function parseInterestsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .slice(0, 10);
  } catch {
    return [];
  }
}

export function normalizeSafeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes(".")) {
      return null;
    }
    return parsed.toString().slice(0, 250);
  } catch {
    return null;
  }
}

function escapeCsvField(value: string | number | boolean | null | undefined): string {
  const safe = sanitizeSpreadsheetCell(value);
  if (safe.includes(";") || safe.includes('"') || safe.includes("\n") || safe.includes("\r")) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportCsvMemberships(rows: MembershipApplicationRecord[]): Uint8Array {
  const headers = [
    "Référence",
    "Statut",
    "Prénom",
    "Nom",
    "E-mail",
    "Téléphone / WhatsApp",
    "Tranche d'âge",
    "Zone",
    "Ville & Pays",
    "Profil",
    "Organisation / Secteur",
    "LinkedIn / Site",
    "Engagement souhaité",
    "Grade visé",
    "Leviers d'intérêt",
    "Pôle souhaité",
    "Motivation",
    "Source",
    "Notes comité",
    "Traité par",
    "Date soumission (Douala)",
  ];

  const lines: string[] = [headers.map((h) => escapeCsvField(h)).join(";")];

  for (const r of rows) {
    const interests = parseInterestsJson(r.interests_json).join(", ");
    const line: Array<string | number | null | undefined> = [
      r.reference,
      MEMBERSHIP_STATUS_LABELS[r.status] ?? r.status,
      r.first_name,
      r.last_name,
      r.email,
      r.phone,
      r.age_bracket,
      MEMBERSHIP_RESIDENCE_LABELS[r.residence_zone] ?? r.residence_zone,
      r.city_country,
      MEMBERSHIP_PROFILE_LABELS[r.profile_type] ?? r.profile_type,
      r.organization_sector,
      r.linkedin_url,
      MEMBERSHIP_ENGAGEMENT_LABELS[r.engagement_type] ?? r.engagement_type,
      MEMBERSHIP_GRADE_LABELS[r.desired_grade] ?? r.desired_grade,
      interests,
      r.preferred_pole,
      r.motivation,
      r.referral_source,
      r.admin_notes,
      r.reviewed_by_username ?? "",
      formatDoualaDateTime(r.created_at),
    ];
    lines.push(line.map((cell) => escapeCsvField(cell)).join(";"));
  }

  return encoder.encode(`\uFEFF${lines.join("\r\n")}\r\n`);
}
