/**
 * Mobile-first Check-in PWA view for AJIR Cameroun 2027 (/checkin/).
 * 1:1 layout parity with platform/templates/checkin/scanner.html, styled with AJIR Charte Graphique v1.0:
 * - Palette: #0E2436, #14324A, #B8862B, #85601A, #E3C58A, #2B6A4C, #B3261E, #F6F1E7, #E2DACB
 * - Typography: Lora (headings) + Source Sans 3 (body, tabular-nums)
 * - Viewport unrestricted (pinch-zoom enabled), touch targets >= 44px, zero emojis, zero window.alert
 * - High-contrast scan banners (#2B6A4C VALID, #E3C58A/#0E2436 DUPLICATE, #B3261E INVALID)
 * - Explicit special_needs & offline conflict_details support
 */
import { EVENT_META } from "../data/event";
import { canAccessBackoffice } from "../lib/auth";
import { lucideIcon } from "../lib/brand";
import { ROLE_LABELS } from "../lib/db";
import { escapeHtml } from "../lib/format";
import type { PublicUser } from "../types";

export const CHECKIN_EXTRA_HEAD = `<link rel="manifest" href="/checkin/manifest.webmanifest">
<meta name="theme-color" content="#0E2436">
<style>
  [hidden] {
    display: none !important;
  }
  #checkin-result-banner.ajir-scan-banner--valid {
    background-color: #2B6A4C !important;
    color: #FFFFFF !important;
    border-color: #2B6A4C !important;
  }
  #checkin-result-banner.ajir-scan-banner--duplicate {
    background-color: #E3C58A !important;
    color: #0E2436 !important;
    border: 2px solid #85601A !important;
  }
  #checkin-result-banner.ajir-scan-banner--invalid {
    background-color: #B3261E !important;
    color: #FFFFFF !important;
    border-color: #B3261E !important;
  }
  #checkin-result-banner.ajir-scan-banner--valid *,
  #checkin-result-banner.ajir-scan-banner--duplicate *,
  #checkin-result-banner.ajir-scan-banner--invalid * {
    color: inherit;
  }
  #checkin-result-banner.ajir-scan-banner--valid #checkin-special-needs,
  #checkin-result-banner.ajir-scan-banner--duplicate #checkin-special-needs,
  #checkin-result-banner.ajir-scan-banner--invalid #checkin-special-needs {
    background-color: #FFFFFF !important;
    color: #0E2436 !important;
    border: 2px solid #B8862B !important;
  }
  #checkin-result-banner.ajir-scan-banner--valid #checkin-special-needs *,
  #checkin-result-banner.ajir-scan-banner--duplicate #checkin-special-needs *,
  #checkin-result-banner.ajir-scan-banner--invalid #checkin-special-needs * {
    color: #0E2436 !important;
  }
</style>`;

export function renderCheckinPage(params: {
  user: PublicUser;
  csrfToken: string;
  initialCheckedIn: number;
  initialTotalActive: number;
  prefillCode?: string;
  prefillSig?: string;
}): string {
  const fullName =
    `${params.user.first_name} ${params.user.last_name}`.trim() || params.user.username;
  const showBackofficeLink = canAccessBackoffice(params.user);
  const remainingCount = Math.max(0, params.initialTotalActive - params.initialCheckedIn);
  const fillPct =
    params.initialTotalActive > 0
      ? Math.min(100, Math.round((params.initialCheckedIn / params.initialTotalActive) * 100))
      : 0;

  return `<div
  id="ajir-checkin-app"
  data-csrf="${escapeHtml(params.csrfToken)}"
  data-prefill-code="${escapeHtml(params.prefillCode ?? "")}"
  data-prefill-sig="${escapeHtml(params.prefillSig ?? "")}"
  data-initial-checked-in="${params.initialCheckedIn}"
  data-initial-total-active="${params.initialTotalActive}"
  class="min-h-screen bg-[#F6F1E7] text-[#1C2833] pb-10 flex flex-col"
>
  <!-- Top Header (#0E2436 bordé #B8862B) -->
  <header class="bg-[#0E2436] text-white border-b-4 border-[#B8862B] px-4 py-3 sticky top-0 z-30 shadow-sm">
    <div class="max-w-lg mx-auto flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3 min-w-0">
        <img src="/img/brand/ajir-logo-dark.png" alt="AJIR Cameroun" class="h-10 w-auto object-contain shrink-0">
        <div class="min-w-0">
          <div class="font-display font-bold text-sm sm:text-base tracking-wide text-white leading-tight uppercase">
            CONTRÔLE D'ACCÈS — JOUR J
          </div>
          <div class="text-xs text-[#E7ECF2] truncate mt-0.5">
            ${escapeHtml(fullName)} · ${escapeHtml(ROLE_LABELS[params.user.role] ?? params.user.role)} ·
            Entrées : <span id="checkin-header-counter" class="tabular-nums font-bold text-[#E3C58A]">${params.initialCheckedIn} / ${params.initialTotalActive}</span>
          </div>
        </div>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <span id="checkin-network-badge" class="badge badge-sm font-bold bg-[#2B6A4C] text-white border-0 gap-1.5 px-2.5 py-2.5">
          ${lucideIcon("wifi", 14, "w-3.5 h-3.5")}
          <span>En ligne</span>
        </span>
        ${
          showBackofficeLink
            ? `<a href="/backoffice/" class="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold transition">
          ${lucideIcon("bar-chart-3", 14, "w-3.5 h-3.5")}
          <span>Back-Office</span>
        </a>`
            : ""
        }
        <form method="post" action="/backoffice/logout/" class="m-0">
          <input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">
          <button type="submit" class="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-full border border-white/25 text-xs font-semibold text-[#E7ECF2] hover:bg-white/10 hover:text-white transition cursor-pointer">
            ${lucideIcon("log-out", 14, "w-3.5 h-3.5")}
            <span>Quitter</span>
          </button>
        </form>
      </div>
    </div>
  </header>

  <main class="max-w-lg mx-auto w-full px-4 pt-4 space-y-4">
    <!-- Bandeau Résultat Scan Haute Visibilité -->
    <section id="checkin-result-section" aria-live="assertive" aria-atomic="true">
      <div id="checkin-result-banner" class="rounded-2xl p-5 shadow-sm border border-[#E2DACB] bg-white text-[#1C2833] space-y-2 transition-all">
        <div class="flex items-center justify-between gap-2">
          <span id="checkin-result-kicker" class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Prêt pour le contrôle</span>
          <span id="checkin-result-code" class="text-xs font-bold tabular-nums text-[#14324A]"></span>
        </div>
        <h1 id="checkin-result-title" class="text-xl font-display font-bold leading-snug text-[#14324A]">
          En attente d'un scan QR ou d'un code billet
        </h1>
        <p id="checkin-result-message" class="text-sm leading-relaxed text-[#56626E]">
          Activez la caméra ci-dessous ou saisissez le code figurant sur le badge du participant (${escapeHtml(EVENT_META.venue)}).
        </p>
        <div id="checkin-result-meta" class="flex flex-wrap items-center gap-2 pt-1" hidden></div>
        <div id="checkin-special-needs" class="rounded-xl p-3 mt-2 bg-[#FBF4E4] border border-[#E3C58A] text-xs text-[#0E2436] leading-relaxed" hidden>
          <strong class="font-bold">Mention Besoins Particuliers / Protocole :</strong>
          <span id="checkin-special-needs-text"></span>
        </div>
      </div>
    </section>

    <!-- Caméra QR (html5-qrcode) -->
    <section class="card bg-white shadow-xs border border-[#E2DACB] rounded-2xl" aria-label="Lecteur caméra QR">
      <div class="card-body p-4 space-y-3">
        <div class="flex items-center justify-between gap-3">
          <div>
            <p class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Scanner optique</p>
            <h2 class="font-display font-bold text-base text-[#14324A]">Scanner QR Code</h2>
          </div>
          <button id="checkin-camera-toggle" type="button" class="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-full bg-[#14324A] hover:bg-[#1D4463] text-white text-xs font-bold transition cursor-pointer">
            ${lucideIcon("scan", 16, "w-4 h-4")}
            <span id="checkin-camera-toggle-label">Démarrer la caméra</span>
          </button>
        </div>

        <div id="checkin-camera-select-wrap" class="space-y-1" hidden>
          <label for="checkin-camera-select" class="block text-xs font-semibold text-[#14324A]">Objectif caméra</label>
          <select id="checkin-camera-select" class="select select-bordered border-[#E2DACB] bg-white w-full min-h-[44px] text-sm text-[#1C2833]"></select>
        </div>

        <div id="checkin-reader" class="w-full rounded-xl overflow-hidden bg-[#0E2436] text-[#E7ECF2] min-h-[210px] border border-[#E2DACB] flex items-center justify-center">
          <p id="checkin-reader-placeholder" class="text-xs text-[#CBD5E1] px-4 py-6 text-center">
            Appuyez sur « Démarrer la caméra » pour scanner les e-billets AJIR 2027.
          </p>
        </div>

        <div id="checkin-camera-error" class="rounded-xl p-3 bg-[#FBF4E4] border border-[#E3C58A] text-[#85601A] text-xs font-semibold flex items-start gap-2" hidden role="status">
          ${lucideIcon("alert-triangle", 16, "w-4 h-4 shrink-0 mt-0.5")}
          <div id="checkin-camera-error-text"></div>
        </div>
      </div>
    </section>

    <!-- Saisie manuelle (.join) + Recherche locale -->
    <section class="card bg-white shadow-xs border border-[#E2DACB] rounded-2xl" aria-label="Validation manuelle et recherche">
      <div class="card-body p-4 space-y-3">
        <div>
          <p class="text-[11px] font-bold uppercase tracking-wider text-[#85601A]">Contrôle manuel</p>
          <h2 class="font-display font-bold text-sm text-[#14324A]">Saisie manuelle (Code billet)</h2>
        </div>

        <form id="checkin-manual-form" class="join w-full">
          <input
            id="checkin-manual-input"
            name="code"
            type="text"
            autocomplete="off"
            autocapitalize="characters"
            placeholder="Ex : AJ-G-1A2B3C, URL Pass ou AJIR27:..."
            class="input input-bordered border-[#E2DACB] join-item w-full uppercase tabular-nums min-h-[44px] bg-[#FAF7F0] focus:bg-white focus:border-[#B8862B] text-sm text-[#1C2833]"
          >
          <button type="submit" class="btn join-item bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] border-[#B8862B] font-bold min-h-[44px] px-5">
            Vérifier
          </button>
        </form>

        <div class="pt-3 border-t border-[#EDE7DA] space-y-2">
          <label for="checkin-local-search" class="block text-xs font-semibold text-[#56626E]">
            Recherche rapide dans la base locale (nom, organisation ou code)
          </label>
          <input
            id="checkin-local-search"
            type="search"
            placeholder="Rechercher un nom, organisation ou code..."
            class="input input-bordered border-[#E2DACB] w-full min-h-[44px] bg-[#FAF7F0] focus:bg-white focus:border-[#B8862B] text-sm text-[#1C2833]"
          >
          <div id="checkin-local-results" class="space-y-2"></div>
        </div>
      </div>
    </section>

    <!-- Mode Secours Hors-Ligne (PWA) -->
    <section class="card bg-white shadow-xs border border-[#E2DACB] rounded-2xl" aria-label="Mode secours hors-ligne et synchronisation">
      <div class="card-body p-4 space-y-3 text-xs">
        <div class="flex items-center justify-between gap-2">
          <span class="font-display font-bold text-sm text-[#14324A]">Mode Secours Hors-Ligne (PWA)</span>
          <span id="checkin-cache-count" class="font-semibold text-[#56626E] tabular-nums">0 billet(s)</span>
        </div>

        <div class="grid grid-cols-3 gap-2 text-center">
          <div class="p-2.5 rounded-xl bg-[#FAF7F0] border border-[#EDE7DA]">
            <div class="text-[10px] font-bold uppercase tracking-wider text-[#56626E]">Présents</div>
            <div id="checkin-live-counter" class="text-sm font-bold text-[#14324A] tabular-nums mt-0.5">${params.initialCheckedIn} / ${params.initialTotalActive}</div>
          </div>
          <div class="p-2.5 rounded-xl bg-[#FAF7F0] border border-[#EDE7DA]">
            <div class="text-[10px] font-bold uppercase tracking-wider text-[#56626E]">Restants</div>
            <div id="checkin-remaining-count" class="text-sm font-bold text-[#14324A] tabular-nums mt-0.5">${remainingCount}</div>
          </div>
          <div class="p-2.5 rounded-xl bg-[#FBF4E4] border border-[#E3C58A]">
            <div class="text-[10px] font-bold uppercase tracking-wider text-[#85601A]">File locale</div>
            <div id="checkin-queue-count" class="text-sm font-bold text-[#85601A] tabular-nums mt-0.5">0 en attente</div>
          </div>
        </div>

        <div class="space-y-1">
          <div class="flex items-center justify-between text-[11px] text-[#56626E]">
            <span>Taux de présence enregistré</span>
            <span id="checkin-progress-pct" class="font-bold tabular-nums text-[#14324A]">${fillPct}%</span>
          </div>
          <div class="w-full h-2.5 rounded-full bg-[#EDE7DA] overflow-hidden">
            <div id="checkin-progress-bar" class="h-full rounded-full bg-[#2B6A4C] transition-all" style="width: ${fillPct}%;"></div>
          </div>
        </div>

        <div class="flex flex-wrap gap-2 pt-1">
          <button id="checkin-bundle-btn" type="button" class="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full border border-[#14324A] bg-white hover:bg-[#14324A] text-[#14324A] hover:text-white text-xs font-bold transition cursor-pointer">
            ${lucideIcon("download", 14, "w-3.5 h-3.5")}
            <span>Charger les 400 billets hors-ligne</span>
          </button>
          <button id="checkin-sync-btn" type="button" class="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold transition cursor-pointer">
            ${lucideIcon("refresh-cw", 14, "w-3.5 h-3.5")}
            <span>Synchroniser (<span id="checkin-sync-badge-count" class="tabular-nums">0</span>)</span>
          </button>
        </div>

        <div id="checkin-sync-status" class="rounded-xl p-3 text-xs font-semibold flex items-start gap-2 bg-[#F6F1E7] text-[#14324A] border border-[#E2DACB]" hidden role="status">
          ${lucideIcon("info", 16, "w-4 h-4 shrink-0 mt-0.5")}
          <div class="space-y-1 flex-1 min-w-0">
            <div id="checkin-sync-status-text"></div>
            <ul id="checkin-conflict-list" hidden class="list-disc pl-4 space-y-0.5 text-xs font-normal"></ul>
          </div>
        </div>
      </div>
    </section>

    <!-- Derniers scans -->
    <section class="card bg-white shadow-xs border border-[#E2DACB] rounded-2xl" aria-label="Historique des contrôles récents">
      <div class="card-body p-4 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-display font-bold text-[#14324A] text-sm">Derniers passages enregistrés</h2>
          <span id="checkin-history-count" class="text-xs text-[#56626E] tabular-nums">0 passage(s)</span>
        </div>
        <div id="checkin-history" class="space-y-2 text-xs">
          <p class="text-[#56626E]">Aucun passage enregistré pour le moment.</p>
        </div>
      </div>
    </section>
  </main>
</div>`;
}
