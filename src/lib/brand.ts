/**
 * Official AJIR Cameroun Charte Graphique v1.0 brand components:
 * - Vectorized SVG logos (zero <text>, pure <path>)
 * - Rising sun symbol & concentric arcs (max 3 arcs)
 * - Section headers (gold kicker + blue title + 14mm gold rule)
 * - Grade badges (never color-only, explicit grade text)
 * - Lucide stroke icons (2px stroke, rounded caps/joins)
 */
import { escapeHtml } from "./format";

export type BrandGrade =
  | 1
  | 2
  | 3
  | 4
  | "EVEIL"
  | "BATISSEUR"
  | "INVESTISSEUR"
  | "LEADER";

export type LucideIconName =
  | "ticket"
  | "calendar"
  | "map-pin"
  | "clock"
  | "users"
  | "shield-check"
  | "check"
  | "check-circle"
  | "x"
  | "x-circle"
  | "alert-triangle"
  | "info"
  | "search"
  | "download"
  | "mail"
  | "phone"
  | "arrow-right"
  | "arrow-left"
  | "qr-code"
  | "scan"
  | "lock"
  | "unlock"
  | "settings"
  | "bar-chart-3"
  | "file-spreadsheet"
  | "file-text"
  | "bell"
  | "log-out"
  | "user"
  | "menu"
  | "chevron-down"
  | "chevron-right"
  | "sparkles"
  | "send"
  | "refresh-cw"
  | "printer"
  | "credit-card"
  | "building-2"
  | "graduation-cap"
  | "award"
  | "external-link"
  | "eye"
  | "plus"
  | "trash-2"
  | "wifi"
  | "wifi-off";

/**
 * Official AJIR wordmark + rising sun in pure <path> SVG (Lora Bold serif geometry).
 * Minimum screen height per Charte Graphique: 24px (below 24px, use ajirSymbolSvg).
 */
export function ajirLogoSvg(
  variant: "primary" | "reversed" = "primary",
  heightPx = 32
): string {
  const height = Math.max(24, Math.round(heightPx));
  const width = Math.round((height * 176) / 48);
  const textColor = variant === "reversed" ? "#FFFFFF" : "#14324A";
  const sunColor = variant === "reversed" ? "#E3C58A" : "#B8862B";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 176 48" width="${width}" height="${height}" role="img" aria-label="AJIR">
  <!-- Lettre A -->
  <path fill="${textColor}" d="M22.2 8.0 L27.6 8.0 L39.2 38.0 C39.7 39.2 40.5 39.7 42.2 39.9 L42.2 41.6 L29.4 41.6 L29.4 39.9 C31.7 39.7 32.3 39.0 31.8 37.5 L29.5 30.8 L18.3 30.8 L15.9 37.4 C15.3 39.0 16.2 39.7 18.6 39.9 L18.6 41.6 L8.0 41.6 L8.0 39.9 C9.8 39.6 10.6 39.0 11.3 37.3 L22.2 8.0 Z M23.8 15.2 L19.4 27.6 L28.4 27.6 L23.8 15.2 Z"/>
  <!-- Lettre J -->
  <path fill="${textColor}" d="M47.6 8.0 L62.4 8.0 L62.4 9.7 C59.8 10.0 59.0 10.6 59.0 12.6 L59.0 31.8 C59.0 38.6 55.2 42.6 48.8 42.6 C44.5 42.6 41.8 40.5 41.8 37.8 C41.8 35.8 43.3 34.4 45.2 34.4 C46.8 34.4 48.0 35.5 48.3 37.4 C48.5 38.7 49.0 39.4 50.1 39.4 C51.9 39.4 52.8 37.8 52.8 33.4 L52.8 12.6 C52.8 10.6 51.9 10.0 47.6 9.7 Z"/>
  <!-- Lettre I -->
  <path fill="${textColor}" d="M68.2 8.0 L83.4 8.0 L83.4 9.7 C80.2 10.0 79.3 10.6 79.3 12.6 L79.3 37.0 C79.3 39.0 80.2 39.6 83.4 39.9 L83.4 41.6 L68.2 41.6 L68.2 39.9 C71.4 39.6 72.3 39.0 72.3 37.0 L72.3 12.6 C72.3 10.6 71.4 10.0 68.2 9.7 Z"/>
  <!-- Lettre R -->
  <path fill="${textColor}" d="M89.2 8.0 L105.4 8.0 C113.4 8.0 118.2 11.4 118.2 17.2 C118.2 21.8 115.2 25.0 110.2 26.2 L117.6 37.5 C118.6 39.0 119.5 39.6 121.4 39.9 L121.4 41.6 L112.2 41.6 L103.5 27.1 L99.4 27.1 L99.4 37.0 C99.4 39.0 100.3 39.6 103.2 39.9 L103.2 41.6 L89.2 41.6 L89.2 39.9 C91.8 39.6 92.6 39.0 92.6 37.0 L92.6 12.6 C92.6 10.6 91.8 10.0 89.2 9.7 Z M99.4 10.9 L99.4 24.3 L104.2 24.3 C108.9 24.3 111.4 21.8 111.4 17.5 C111.4 13.0 108.8 10.9 104.0 10.9 Z"/>
  <!-- Soleil levant AJIR -->
  <path fill="${sunColor}" d="M128.0 41.6 A16.0 16.0 0 0 1 160.0 41.6 Z"/>
</svg>`;
}

/**
 * Official AJIR Symbol (dark navy rounded square, white vectorized A, gold rising sun on horizon).
 */
export function ajirSymbolSvg(sizePx = 32): string {
  const size = Math.max(16, Math.round(sizePx));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="Symbole AJIR">
  <rect x="2" y="2" width="60" height="60" rx="12" fill="#0E2436"/>
  <path fill="#FFFFFF" d="M30.1 13.5 L34.4 13.5 L45.6 43.4 C46.1 44.7 46.8 45.2 48.4 45.4 L48.4 47.0 L36.6 47.0 L36.6 45.4 C38.7 45.2 39.4 44.6 38.9 43.1 L36.5 36.2 L25.6 36.2 L23.2 42.9 C22.6 44.6 23.4 45.2 25.8 45.4 L25.8 47.0 L16.2 47.0 L16.2 45.4 C18.0 45.1 18.8 44.5 19.4 42.9 L30.1 13.5 Z M31.1 20.4 L26.6 33.4 L35.5 33.4 L31.1 20.4 Z"/>
  <path fill="#B8862B" d="M22.5 48.5 A9.5 9.5 0 0 1 41.5 48.5 Z"/>
  <path fill="none" stroke="#B8862B" stroke-width="2.2" stroke-linecap="round" d="M11 49.2 L53 49.2"/>
</svg>`;
}

/**
 * Decorative rising-sun concentric arcs motif (strictly <= 3 arcs, for dark covers/banners only).
 */
export function ajirSunArcsSvg(className = "ajir-sun-arcs"): string {
  return `<svg class="${escapeHtml(className)}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" fill="none" aria-hidden="true">
  <circle cx="460" cy="460" r="180" stroke="#B8862B" stroke-opacity="0.45" stroke-width="1.5"/>
  <circle cx="460" cy="460" r="250" stroke="#E3C58A" stroke-opacity="0.28" stroke-width="1.2"/>
  <circle cx="460" cy="460" r="320" stroke="#B8862B" stroke-opacity="0.16" stroke-width="1"/>
  <line x1="120" y1="460" x2="580" y2="460" stroke="#B8862B" stroke-opacity="0.35" stroke-width="1.5"/>
  <path d="M405 460 A55 55 0 0 1 515 460 Z" fill="#E3C58A" fill-opacity="0.18"/>
</svg>`;
}

/**
 * Charte signature section header: gold kicker, blue title (white on dark), 14mm (~52px) gold rule.
 */
export function sectionHeaderHtml(kicker: string, title: string, dark = false): string {
  const cls = dark ? "ajir-section-header ajir-section-header--dark" : "ajir-section-header";
  return `<header class="${cls}">
  <p class="ajir-kicker">${escapeHtml(kicker)}</p>
  <h2 class="ajir-section-title">${escapeHtml(title)}</h2>
  <span class="ajir-gold-rule" aria-hidden="true"></span>
</header>`;
}

const GRADE_CONFIG: Record<
  "1" | "2" | "3" | "4",
  { label: string; className: string }
> = {
  "1": { label: "GRADE 1 · ÉVEIL", className: "ajir-grade ajir-grade--1" },
  "2": { label: "GRADE 2 · BÂTISSEUR", className: "ajir-grade ajir-grade--2" },
  "3": { label: "GRADE 3 · INVESTISSEUR", className: "ajir-grade ajir-grade--3" },
  "4": { label: "GRADE 4 · LEADER", className: "ajir-grade ajir-grade--4" },
};

export function gradeBadgeHtml(grade: BrandGrade): string {
  const mapKey: Record<BrandGrade, "1" | "2" | "3" | "4"> = {
    1: "1",
    2: "2",
    3: "3",
    4: "4",
    EVEIL: "1",
    BATISSEUR: "2",
    INVESTISSEUR: "3",
    LEADER: "4",
  };
  const cfg = GRADE_CONFIG[mapKey[grade]];
  return `<span class="${cfg.className}">${escapeHtml(cfg.label)}</span>`;
}

const LUCIDE_PATHS: Record<LucideIconName, string> = {
  ticket:
    '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
  calendar:
    '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  "map-pin":
    '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  users:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  "shield-check":
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1Z"/><path d="m9 12 2 2 4-4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  "check-circle":
    '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  "x-circle":
    '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  "alert-triangle":
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  download:
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  phone:
    '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92Z"/>',
  "arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  "arrow-left": '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  "qr-code":
    '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  unlock:
    '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  settings:
    '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  "bar-chart-3": '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  "file-spreadsheet":
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M8 13h2"/><path d="M14 13h2"/><path d="M8 17h2"/><path d="M14 17h2"/>',
  "file-text":
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  "log-out":
    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  menu: '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
  "chevron-down": '<path d="m6 9 6 6 6-6"/>',
  "chevron-right": '<path d="m9 18 6-6-6-6"/>',
  sparkles:
    '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  "refresh-cw":
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  printer:
    '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect width="12" height="8" x="6" y="14"/>',
  "credit-card":
    '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/>',
  "building-2":
    '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
  "graduation-cap":
    '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  award:
    '<path d="m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"/><circle cx="12" cy="8" r="6"/>',
  "external-link":
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  "trash-2":
    '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
  "wifi-off":
    '<path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/>',
};

export function lucideIcon(name: LucideIconName, sizePx = 18, className = ""): string {
  const paths = LUCIDE_PATHS[name] ?? LUCIDE_PATHS.info;
  const cls = className ? ` class="${escapeHtml(className)}"` : "";
  return `<svg${cls} xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}
