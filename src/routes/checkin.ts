/**
 * Check-in PWA & Gate Access Control Hono routes for AJIR Cameroun 2027:
 * - Public PWA assets (NO requireCheckin, never redirect to login):
 *   GET /checkin/sw.js
 *   GET /checkin/manifest.webmanifest
 * - Protected gate operator routes (requireCheckin):
 *   GET /checkin & GET /checkin/scan
 *   POST /checkin/verify
 *   GET /checkin/offline-bundle
 *   POST /checkin/sync-offline
 */
import { Hono } from "hono";
import { getClientIp, getQrSecret, rateLimit, requireCheckin } from "../lib/auth";
import {
  logAudit,
  SUBTYPE_LABELS,
  syncOfflineScans,
  verifyAndConsumeScan,
} from "../lib/db";
import { CHECKIN_EXTRA_HEAD, renderCheckinPage } from "../views/checkin-views";
import { renderMinimalLayout } from "../views/layout";
import type {
  AppContext,
  AppEnv,
  AppVariables,
  OfflineScanInput,
  OfflineTicketItem,
  TicketCategoryCode,
  TicketStatus,
  TicketSubType,
} from "../types";

export const checkinRoutes = new Hono<{
  Bindings: AppEnv;
  Variables: AppVariables;
}>();

const SERVICE_WORKER_JS = `/* AJIR Cameroun 2027 — Service Worker Contrôle d'Accès Jour J */
const CACHE_NAME = "ajir-checkin-v4";
const PRECACHE_URLS = [
  "/checkin/",
  "/css/app.css",
  "/favicon.svg",
  "/favicon.ico",
  "/img/brand/ajir-icon.png",
  "/img/brand/ajir-logo-dark.png",
  "/js/html5-qrcode.min.js",
  "/js/checkin.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        PRECACHE_URLS.map(async (assetUrl) => {
          try {
            const res = await fetch(assetUrl, { credentials: "same-origin" });
            if (res && res.ok && !res.redirected) {
              await cache.put(assetUrl, res);
            }
          } catch (_err) {
            // Ignore transient precache failures
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("ajir-checkin-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") {
    return;
  }

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never cache offline-bundle, API mutations, or the service worker script itself
  if (
    url.pathname.startsWith("/checkin/offline-bundle") ||
    url.pathname.startsWith("/checkin/verify") ||
    url.pathname.startsWith("/checkin/sync-offline") ||
    url.pathname === "/checkin/sw.js"
  ) {
    return;
  }

  // Network-first with offline cache fallback for /checkin/ HTML shell
  if (
    url.pathname === "/checkin" ||
    url.pathname === "/checkin/" ||
    url.pathname === "/checkin/scan" ||
    url.pathname === "/checkin/scan/"
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const networkRes = await fetch(req);
          if (networkRes && networkRes.ok && networkRes.type === "basic" && !networkRes.redirected) {
            const finalPath = new URL(networkRes.url).pathname;
            if (finalPath.startsWith("/checkin")) {
              await cache.put("/checkin/", networkRes.clone());
              if (url.pathname !== "/checkin/") {
                await cache.put(req, networkRes.clone());
              }
            }
          }
          return networkRes;
        } catch (_err) {
          const cached =
            (await cache.match(req)) ||
            (await cache.match("/checkin/")) ||
            (await cache.match("/checkin"));
          if (cached) {
            return cached;
          }
          return new Response(
            "Hors ligne : reconnectez-vous une fois sur /checkin/ pour mettre en cache l'application.",
            {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" }
            }
          );
        }
      })()
    );
    return;
  }

  // Cache-first for static CSS / JS / SVG / brand assets
  if (
    url.pathname.startsWith("/css/") ||
    url.pathname.startsWith("/js/") ||
    url.pathname.startsWith("/img/brand/") ||
    url.pathname === "/favicon.svg" ||
    url.pathname === "/favicon.ico" ||
    url.pathname === "/checkin/manifest.webmanifest"
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(req);
        if (cached) {
          return cached;
        }
        const networkRes = await fetch(req);
        if (networkRes && networkRes.ok && networkRes.type === "basic" && !networkRes.redirected) {
          await cache.put(req, networkRes.clone());
        }
        return networkRes;
      })()
    );
  }
});
`;

const MANIFEST_JSON = JSON.stringify(
  {
    name: "AJIR Cameroun — Contrôle d'Accès",
    short_name: "AJIR Scan",
    description: "Contrôle d'accès QR hors-ligne Jour J — AJIR Cameroun 2027",
    start_url: "/checkin/",
    scope: "/checkin/",
    display: "standalone",
    background_color: "#F6F1E7",
    theme_color: "#0E2436",
    icons: [
      {
        src: "/img/brand/ajir-icon.png",
        sizes: "256x256",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/favicon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any maskable",
      },
    ],
  },
  null,
  2
);

async function getCheckinCounters(
  db: D1Database
): Promise<{ checked_in: number; total_active: number }> {
  const row = await db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'USED' THEN 1 ELSE 0 END), 0) AS checked_in,
         COALESCE(SUM(CASE WHEN status IN ('VALID', 'USED') THEN 1 ELSE 0 END), 0) AS total_active
       FROM tickets`
    )
    .first<{ checked_in: number | null; total_active: number | null }>();

  return {
    checked_in: Number(row?.checked_in ?? 0),
    total_active: Number(row?.total_active ?? 0),
  };
}

function resolveBaseUrl(c: AppContext): string {
  const configured = (c.env.SITE_BASE_URL || "").trim();
  if (configured) return configured.replace(/\/+$/, "");
  try {
    return new URL(c.req.url).origin.replace(/\/+$/, "");
  } catch {
    return "https://ajir-cameroun.com";
  }
}

// ---------------------------------------------------------------------------
// Public PWA endpoints (NO requireCheckin — never redirect to login)
// ---------------------------------------------------------------------------
function handleServiceWorker(c: AppContext) {
  return new Response(SERVICE_WORKER_JS, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Service-Worker-Allowed": "/checkin/",
      "Cache-Control": "no-cache, no-store, must-revalidate",
    },
  });
}

function handleManifest(c: AppContext) {
  return new Response(MANIFEST_JSON, {
    status: 200,
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}

checkinRoutes.get("/checkin/sw.js", handleServiceWorker);
checkinRoutes.get("/checkin/sw.js/", handleServiceWorker);
checkinRoutes.get("/checkin/manifest.webmanifest", handleManifest);
checkinRoutes.get("/checkin/manifest.webmanifest/", handleManifest);

// ---------------------------------------------------------------------------
// Protected Check-in Operator Routes (requireCheckin)
// ---------------------------------------------------------------------------
async function handleCheckinPage(c: AppContext) {
  const sess = c.get("adminSession")!;
  const counters = await getCheckinCounters(c.env.DB);
  const prefillCode = (c.req.query("code") ?? "").trim().slice(0, 64);
  const prefillSig = (c.req.query("sig") ?? "").trim().slice(0, 64);

  const csrfToken = c.get("csrfToken") ?? "";
  const flash = c.get("flash") ?? null;

  const content = renderCheckinPage({
    user: sess.user,
    csrfToken,
    initialCheckedIn: counters.checked_in,
    initialTotalActive: counters.total_active,
    prefillCode: prefillCode || undefined,
    prefillSig: prefillSig || undefined,
  });

  const html = renderMinimalLayout({
    title: "Contrôle d'Accès QR · AJIR Cameroun",
    content,
    csrfToken,
    cspNonce: c.get("cspNonce"),
    flash,
    extraHead: CHECKIN_EXTRA_HEAD,
    extraScripts:
      '<script src="/js/html5-qrcode.min.js"></script>\n<script src="/js/checkin.js" defer></script>',
  });

  return c.html(html);
}

async function handleCheckinVerify(c: AppContext) {
  const rl = await rateLimit(c, "checkin_verify", 120, 60);
  if (!rl.allowed) {
    return c.json(
      {
        result: "INVALID",
        title: "TROP DE REQUÊTES",
        message: "Limite de scan dépassée. Patientez quelques secondes.",
      },
      429
    );
  }

  const sess = c.get("adminSession")!;
  let rawCode = "";
  const ct = (c.req.header("Content-Type") || "").toLowerCase();

  if (ct.includes("application/json")) {
    try {
      const body = (await c.req.json()) as { code?: unknown } | null;
      if (body && typeof body.code === "string") {
        rawCode = body.code;
      }
    } catch {
      rawCode = "";
    }
  } else {
    try {
      const form = await c.req.formData();
      const val = form.get("code");
      if (typeof val === "string") {
        rawCode = val;
      }
    } catch {
      try {
        const body = (await c.req.json()) as { code?: unknown } | null;
        if (body && typeof body.code === "string") {
          rawCode = body.code;
        }
      } catch {
        rawCode = "";
      }
    }
  }

  const scanResult = await verifyAndConsumeScan(
    c.env.DB,
    rawCode,
    sess.user.id,
    getQrSecret(c.env)
  );

  await logAudit(c.env.DB, {
    actorId: sess.user.id,
    action: "SCAN_QR",
    targetType: "ticket",
    targetId: scanResult.ticket_code || rawCode.trim().slice(0, 80) || "empty",
    details: {
      result: scanResult.result,
      code: scanResult.ticket_code || rawCode.trim().slice(0, 160),
    },
    ipAddress: getClientIp(c),
  });

  return c.json(scanResult, 200, {
    "Cache-Control": "no-store",
  });
}

async function handleOfflineBundle(c: AppContext) {
  const cleanBase = resolveBaseUrl(c);
  const res = await c.env.DB.prepare(
    `SELECT
       t.ticket_uuid,
       t.ticket_code,
       t.sub_type,
       t.holder_first_name,
       t.holder_last_name,
       t.holder_organization,
       t.special_needs,
       t.qr_signature,
       t.status,
       t.scanned_at,
       c.code AS category_code,
       c.name AS category_name
     FROM tickets t
     JOIN ticket_categories c ON c.id = t.category_id
     WHERE t.status IN ('VALID', 'USED')
     ORDER BY t.id ASC`
  ).all<{
    ticket_uuid: string;
    ticket_code: string;
    sub_type: TicketSubType;
    holder_first_name: string;
    holder_last_name: string;
    holder_organization: string;
    special_needs: string;
    qr_signature: string;
    status: TicketStatus;
    scanned_at: number | null;
    category_code: TicketCategoryCode;
    category_name: string;
  }>();

  const rows = res.results ?? [];
  let checkedIn = 0;

  const tickets: OfflineTicketItem[] = rows.map((row) => {
    if (row.status === "USED") checkedIn += 1;
    const holderName = `${row.holder_first_name} ${row.holder_last_name}`.trim();
    const category =
      row.sub_type !== "STANDARD"
        ? (SUBTYPE_LABELS[row.sub_type] ?? row.category_name)
        : row.category_name;

    return {
      ticket_code: row.ticket_code,
      qr_signature: row.qr_signature,
      qr_payload: `AJIR27:${row.ticket_uuid}:${row.qr_signature}`,
      qr_url: `${cleanBase}/billets/pass/${row.ticket_code}/?sig=${row.qr_signature}`,
      holder_name: holderName,
      category,
      organization: row.holder_organization ?? "",
      special_needs: row.special_needs ?? "",
      status: row.status,
      scanned_at:
        row.scanned_at !== null && Number.isFinite(row.scanned_at)
          ? new Date(row.scanned_at).toISOString()
          : null,
    };
  });

  return c.json(
    {
      ok: true,
      generated_at: Date.now(),
      checked_in: checkedIn,
      total_active: tickets.length,
      tickets,
    },
    200,
    {
      "Cache-Control": "no-store",
    }
  );
}

async function handleSyncOffline(c: AppContext) {
  const sess = c.get("adminSession")!;
  let body: { scans?: unknown } | null = null;
  try {
    body = (await c.req.json()) as { scans?: unknown } | null;
  } catch {
    return c.json({ ok: false, error: "Corps JSON invalide." }, 400);
  }

  const rawScans = Array.isArray(body?.scans) ? body.scans : [];
  const scans: OfflineScanInput[] = [];
  for (const item of rawScans) {
    if (!item || typeof item !== "object") continue;
    const rec = item as { ticket_code?: unknown; scanned_at?: unknown };
    if (typeof rec.ticket_code !== "string") continue;
    const scannedAt =
      typeof rec.scanned_at === "string" || typeof rec.scanned_at === "number"
        ? rec.scanned_at
        : null;
    scans.push({
      ticket_code: rec.ticket_code,
      scanned_at: scannedAt,
    });
  }

  const syncResult = await syncOfflineScans(c.env.DB, scans, sess.user.id);

  await logAudit(c.env.DB, {
    actorId: sess.user.id,
    action: "SYNC_OFFLINE_SCANS",
    targetType: "tickets",
    targetId: scans.length,
    details: {
      total: scans.length,
      synced: syncResult.synced,
      conflicts: syncResult.conflicts,
      invalid: syncResult.invalid,
    },
    ipAddress: getClientIp(c),
  });

  const counters = await getCheckinCounters(c.env.DB);

  return c.json(
    {
      ok: true,
      ...syncResult,
      checked_in: counters.checked_in,
      total_active: counters.total_active,
    },
    200,
    {
      "Cache-Control": "no-store",
    }
  );
}

checkinRoutes.get("/checkin", requireCheckin, handleCheckinPage);
checkinRoutes.get("/checkin/", requireCheckin, handleCheckinPage);
checkinRoutes.get("/checkin/scan", requireCheckin, handleCheckinPage);
checkinRoutes.get("/checkin/scan/", requireCheckin, handleCheckinPage);

checkinRoutes.post("/checkin/verify", requireCheckin, handleCheckinVerify);
checkinRoutes.post("/checkin/verify/", requireCheckin, handleCheckinVerify);

checkinRoutes.get("/checkin/offline-bundle", requireCheckin, handleOfflineBundle);
checkinRoutes.get("/checkin/offline-bundle/", requireCheckin, handleOfflineBundle);

checkinRoutes.post("/checkin/sync-offline", requireCheckin, handleSyncOffline);
checkinRoutes.post("/checkin/sync-offline/", requireCheckin, handleSyncOffline);
