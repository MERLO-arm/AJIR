/**
 * Formatting, sanitization, and Cameroon timezone (Africa/Douala, UTC+1) helpers.
 * Strictly enforces AJIR Charte Graphique editorial rules (no narrow NBSP, no forbidden words).
 */

export const FORBIDDEN_WORDS_REGEX =
  /\b(garanti(?:e|s|es)?|rendements?\s+assur[eé]s?|devenez\s+riches?|opportunit[eé]s?\s+uniques?|agro[\s-]?business)\b/gi;

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Format an integer XAF amount using standard ASCII space (' ') as thousands separator.
 * Never uses U+202F narrow no-break space so HTML, emails, and PDFs remain consistent.
 */
export function formatFcfa(amount: number | null | undefined, withUnit = true): string {
  const num = typeof amount === "number" && Number.isFinite(amount) ? Math.round(amount) : 0;
  const absFormatted = Math.abs(num)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const signed = num < 0 ? `-${absFormatted}` : absFormatted;
  return withUnit ? `${signed} FCFA` : signed;
}

const DOUALA_OFFSET_MS = 60 * 60 * 1000; // Africa/Douala is permanently UTC+1 (no DST)

const MONTHS_SHORT_FR = [
  "janv.",
  "févr.",
  "mars",
  "avr.",
  "mai",
  "juin",
  "juil.",
  "août",
  "sept.",
  "oct.",
  "nov.",
  "déc.",
];

export function doualaDateKey(epochMs: number): string {
  const shifted = new Date(epochMs + DOUALA_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function doualaDayLabel(dateKey: string): string {
  const parts = dateKey.split("-");
  if (parts.length !== 3) return dateKey;
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const monthLabel = MONTHS_SHORT_FR[monthIdx] ?? parts[1];
  return `${day} ${monthLabel}`;
}

export function formatDoualaDateTime(
  epochMs: number | null | undefined,
  options?: { dateOnly?: boolean; timeOnly?: boolean; includeSeconds?: boolean }
): string {
  if (epochMs === null || epochMs === undefined || !Number.isFinite(epochMs)) {
    return "";
  }
  const shifted = new Date(epochMs + DOUALA_OFFSET_MS);
  const dd = String(shifted.getUTCDate()).padStart(2, "0");
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = shifted.getUTCFullYear();
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const min = String(shifted.getUTCMinutes()).padStart(2, "0");
  const sec = String(shifted.getUTCSeconds()).padStart(2, "0");

  if (options?.dateOnly) {
    return `${dd}/${mm}/${yyyy}`;
  }
  const timePart = options?.includeSeconds ? `${hh}:${min}:${sec}` : `${hh}:${min}`;
  if (options?.timeOnly) {
    return timePart;
  }
  return `${dd}/${mm}/${yyyy} à ${timePart}`;
}

export function getInitials(nameOrUsername: string | null | undefined): string {
  const cleaned = (nameOrUsername ?? "").trim();
  if (!cleaned) return "AJ";
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function normalizeCmPhone(phone: string | null | undefined): string {
  const raw = (phone ?? "").trim().replace(/[\s\-().]+/g, "");
  if (!raw) return "";
  if (raw.startsWith("+")) return raw;
  if (raw.startsWith("00")) return `+${raw.slice(2)}`;
  if (raw.startsWith("237") && raw.length >= 12) return `+${raw}`;
  if (raw.length === 9 && (raw[0] === "6" || raw[0] === "2")) {
    return `+237${raw}`;
  }
  return raw;
}

/**
 * Clean text before embedding into PDFs (normalizes NBSP/narrow NBSP, strips control chars).
 */
export function sanitizePdfText(text: string | null | undefined): string {
  if (!text) return "";
  return String(text)
    .replace(/[\u00A0\u202F\u2007\u2009]/g, " ")
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function findForbiddenWords(text: string | null | undefined): string[] {
  if (!text) return [];
  const matches = text.match(FORBIDDEN_WORDS_REGEX);
  return matches ? Array.from(new Set(matches.map((m) => m.trim()))) : [];
}

export function sanitizeForbiddenWords(text: string): string {
  if (!text) return "";
  return text.replace(FORBIDDEN_WORDS_REGEX, (match) => {
    const lower = match.toLowerCase();
    if (lower.includes("agro")) {
      return match[0] === "A" ? "Agriculture et transformation" : "agriculture et transformation";
    }
    if (lower.includes("opportunit")) {
      return match[0] === "O" ? "Rencontre dédiée" : "rencontre dédiée";
    }
    if (lower.includes("rendement")) {
      return match[0] === "R" ? "Méthode structurée" : "méthode structurée";
    }
    if (lower.includes("riche")) {
      return match[0] === "D" ? "Bâtissez votre projet" : "bâtissez votre projet";
    }
    return match[0] === "G" ? "Structuré" : "structuré";
  });
}
