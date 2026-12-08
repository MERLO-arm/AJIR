/**
 * AJIR Cameroun 2027 — Mobile-First Gate Check-in PWA Client
 * - Service Worker registration (/checkin/sw.js, scope /checkin/)
 * - IndexedDB persistence (ajir_checkin_db: tickets + queue) with transparent localStorage fallback
 * - Online verification (POST /checkin/verify + X-CSRF-Token from meta[name="csrf-token"]) + offline fallback
 * - Offline signature & payload verification for all 3 canonical formats:
 *   1) /billets/pass/<CODE>?sig=<SIG>
 *   2) AJIR27:<uuid>:<sig>
 *   3) Manual ticket code (AJ-U-...)
 * - Html5Qrcode camera scanner with 2.5s same-QR debounce & Web Audio API beeps
 * - Automatic background sync on `online` + explicit conflict_details & special_needs display
 * - Zero window.alert, zero unescaped innerHTML
 */
(function () {
  "use strict";

  var appEl = document.getElementById("ajir-checkin-app");
  if (!appEl) return;

  var metaCsrf = document.querySelector('meta[name="csrf-token"]');
  var csrfToken =
    (metaCsrf && metaCsrf.getAttribute("content")) ||
    appEl.getAttribute("data-csrf") ||
    "";
  var prefillCode = (appEl.getAttribute("data-prefill-code") || "").trim();
  var prefillSig = (appEl.getAttribute("data-prefill-sig") || "").trim();
  var checkedInCount = parseInt(appEl.getAttribute("data-initial-checked-in") || "0", 10) || 0;
  var totalActiveCount = parseInt(appEl.getAttribute("data-initial-total-active") || "0", 10) || 0;

  // DOM References
  var networkBadge = document.getElementById("checkin-network-badge");
  var bundleBtn = document.getElementById("checkin-bundle-btn");
  var syncBtn = document.getElementById("checkin-sync-btn");
  var syncBadgeCountEl = document.getElementById("checkin-sync-badge-count");
  var headerCounterEl = document.getElementById("checkin-header-counter");
  var liveCounterEl = document.getElementById("checkin-live-counter");
  var remainingCountEl = document.getElementById("checkin-remaining-count");
  var cacheCountEl = document.getElementById("checkin-cache-count");
  var queueCountEl = document.getElementById("checkin-queue-count");
  var progressPctEl = document.getElementById("checkin-progress-pct");
  var progressBarEl = document.getElementById("checkin-progress-bar");

  var syncStatusBox = document.getElementById("checkin-sync-status");
  var syncStatusText = document.getElementById("checkin-sync-status-text");
  var conflictListEl = document.getElementById("checkin-conflict-list");

  var resultBanner = document.getElementById("checkin-result-banner");
  var resultKicker = document.getElementById("checkin-result-kicker");
  var resultCode = document.getElementById("checkin-result-code");
  var resultTitle = document.getElementById("checkin-result-title");
  var resultMessage = document.getElementById("checkin-result-message");
  var resultMeta = document.getElementById("checkin-result-meta");
  var specialNeedsBox = document.getElementById("checkin-special-needs");
  var specialNeedsText = document.getElementById("checkin-special-needs-text");

  var cameraToggleBtn = document.getElementById("checkin-camera-toggle");
  var cameraToggleLabel = document.getElementById("checkin-camera-toggle-label");
  var cameraSelectWrap = document.getElementById("checkin-camera-select-wrap");
  var cameraSelect = document.getElementById("checkin-camera-select");
  var readerEl = document.getElementById("checkin-reader");
  var readerPlaceholder = document.getElementById("checkin-reader-placeholder");
  var cameraErrorBox = document.getElementById("checkin-camera-error");
  var cameraErrorText = document.getElementById("checkin-camera-error-text");

  var manualForm = document.getElementById("checkin-manual-form");
  var manualInput = document.getElementById("checkin-manual-input");
  var localSearchInput = document.getElementById("checkin-local-search");
  var localResultsEl = document.getElementById("checkin-local-results");
  var historyEl = document.getElementById("checkin-history");
  var historyCountEl = document.getElementById("checkin-history-count");

  // State
  var ticketsByCode = new Map();
  var ticketsByUuid = new Map();
  var queueByCode = new Map();
  var scanHistory = [];
  var isOnline = typeof navigator !== "undefined" ? navigator.onLine !== false : true;
  var isVerifying = false;
  var isSyncing = false;
  var isDownloadingBundle = false;

  // Camera state
  var html5QrCode = null;
  var isCameraRunning = false;
  var lastScanText = "";
  var lastScanTimeMs = 0;
  var SCAN_COOLDOWN_MS = 2500;

  // Audio state
  var audioCtx = null;

  // -------------------------------------------------------------------------
  // SVG Icon Helper (safe DOM APIs, zero innerHTML)
  // -------------------------------------------------------------------------
  function createSvgIcon(paths, size) {
    var svgNS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("xmlns", svgNS);
    svg.setAttribute("width", String(size || 14));
    svg.setAttribute("height", String(size || 14));
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    for (var i = 0; i < paths.length; i++) {
      var p = document.createElementNS(svgNS, "path");
      p.setAttribute("d", paths[i]);
      svg.appendChild(p);
    }
    return svg;
  }

  // -------------------------------------------------------------------------
  // Service Worker Registration
  // -------------------------------------------------------------------------
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("/checkin/sw.js", { scope: "/checkin/" })
      .catch(function () {
        // Silent in environments where SW is disabled
      });
  }

  // -------------------------------------------------------------------------
  // Persistent Storage: IndexedDB (ajir_checkin_db) + localStorage fallback
  // -------------------------------------------------------------------------
  var IDB_NAME = "ajir_checkin_db";
  var IDB_VERSION = 1;
  var LS_TICKETS_KEY = "ajir_checkin_tickets_v1";
  var LS_QUEUE_KEY = "ajir_checkin_queue_v1";

  var dbPromise = null;
  var useLocalStorageFallback = false;

  function readLsArray(key) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
      return [];
    }
  }

  function writeLsArray(key, arr) {
    try {
      window.localStorage.setItem(key, JSON.stringify(arr));
    } catch (_e) {
      // Ignore quota errors
    }
  }

  function openDb() {
    if (useLocalStorageFallback) {
      return Promise.reject(new Error("fallback"));
    }
    if (dbPromise) return dbPromise;
    if (typeof window.indexedDB === "undefined") {
      useLocalStorageFallback = true;
      return Promise.reject(new Error("no-idb"));
    }
    dbPromise = new Promise(function (resolve, reject) {
      try {
        var req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = function (event) {
          var db = event.target.result;
          if (!db.objectStoreNames.contains("tickets")) {
            db.createObjectStore("tickets", { keyPath: "ticket_code" });
          }
          if (!db.objectStoreNames.contains("queue")) {
            db.createObjectStore("queue", { keyPath: "ticket_code" });
          }
        };
        req.onsuccess = function (event) {
          resolve(event.target.result);
        };
        req.onerror = function () {
          useLocalStorageFallback = true;
          reject(req.error || new Error("idb-open-error"));
        };
      } catch (err) {
        useLocalStorageFallback = true;
        reject(err);
      }
    });
    return dbPromise;
  }

  function idbGetAll(storeName) {
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(storeName, "readonly");
          var store = tx.objectStore(storeName);
          var req = store.getAll();
          req.onsuccess = function () {
            resolve(Array.isArray(req.result) ? req.result : []);
          };
          req.onerror = function () {
            reject(req.error);
          };
        });
      })
      .catch(function () {
        useLocalStorageFallback = true;
        return readLsArray(storeName === "tickets" ? LS_TICKETS_KEY : LS_QUEUE_KEY);
      });
  }

  function idbReplaceAllTickets(tickets) {
    writeLsArray(LS_TICKETS_KEY, tickets);
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction("tickets", "readwrite");
          var store = tx.objectStore("tickets");
          store.clear();
          for (var i = 0; i < tickets.length; i++) {
            store.put(tickets[i]);
          }
          tx.oncomplete = function () {
            resolve();
          };
          tx.onerror = function () {
            reject(tx.error);
          };
        });
      })
      .catch(function () {
        useLocalStorageFallback = true;
      });
  }

  function idbPutItem(storeName, item) {
    if (storeName === "tickets") {
      writeLsArray(LS_TICKETS_KEY, Array.from(ticketsByCode.values()));
    } else {
      writeLsArray(LS_QUEUE_KEY, Array.from(queueByCode.values()));
    }
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(storeName, "readwrite");
          tx.objectStore(storeName).put(item);
          tx.oncomplete = function () {
            resolve();
          };
          tx.onerror = function () {
            reject(tx.error);
          };
        });
      })
      .catch(function () {
        useLocalStorageFallback = true;
      });
  }

  function idbClearQueue() {
    writeLsArray(LS_QUEUE_KEY, []);
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction("queue", "readwrite");
          tx.objectStore("queue").clear();
          tx.oncomplete = function () {
            resolve();
          };
          tx.onerror = function () {
            reject(tx.error);
          };
        });
      })
      .catch(function () {
        useLocalStorageFallback = true;
      });
  }

  // -------------------------------------------------------------------------
  // In-memory index helpers
  // -------------------------------------------------------------------------
  function extractUuidFromPayload(qrPayload) {
    if (!qrPayload || typeof qrPayload !== "string") return "";
    var parts = qrPayload.split(":");
    if (parts.length === 3 && parts[0].toUpperCase() === "AJIR27" && parts[1]) {
      return parts[1].trim().toLowerCase();
    }
    return "";
  }

  function indexTickets(list) {
    ticketsByCode.clear();
    ticketsByUuid.clear();
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!item || !item.ticket_code) continue;
      var codeKey = String(item.ticket_code).trim().toUpperCase();
      item.ticket_code = codeKey;
      // Preserve locally scanned status if still pending in offline queue
      if (queueByCode.has(codeKey)) {
        var queued = queueByCode.get(codeKey);
        item.status = "USED";
        item.scanned_at = queued.scanned_at || item.scanned_at || new Date().toISOString();
      }
      ticketsByCode.set(codeKey, item);
      var uuid = extractUuidFromPayload(item.qr_payload);
      if (uuid) {
        ticketsByUuid.set(uuid, item);
      }
    }
  }

  function indexQueue(list) {
    queueByCode.clear();
    for (var i = 0; i < list.length; i++) {
      var q = list[i];
      if (!q || !q.ticket_code) continue;
      var codeKey = String(q.ticket_code).trim().toUpperCase();
      queueByCode.set(codeKey, {
        ticket_code: codeKey,
        scanned_at: q.scanned_at || new Date().toISOString()
      });
    }
  }

  // -------------------------------------------------------------------------
  // Formatting & UI State Updates
  // -------------------------------------------------------------------------
  function normalizeText(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  }

  function formatDoualaTime(input) {
    if (!input) return "";
    var ms = typeof input === "number" ? input : Date.parse(String(input));
    if (!isFinite(ms)) return "";
    var d = new Date(ms + 3600000);
    var dd = String(d.getUTCDate()).padStart(2, "0");
    var mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    var hh = String(d.getUTCHours()).padStart(2, "0");
    var min = String(d.getUTCMinutes()).padStart(2, "0");
    var sec = String(d.getUTCSeconds()).padStart(2, "0");
    return dd + "/" + mm + " à " + hh + ":" + min + ":" + sec;
  }

  function updateNetworkBadge(online) {
    isOnline = online;
    if (!networkBadge) return;
    networkBadge.textContent = "";
    if (online) {
      networkBadge.className =
        "badge badge-sm font-bold bg-[#2B6A4C] text-white border-0 gap-1.5 px-2.5 py-2.5";
      networkBadge.appendChild(
        createSvgIcon(
          ["M12 20h.01", "M2 8.82a15 15 0 0 1 20 0", "M5 12.859a10 10 0 0 1 14 0", "M8.5 16.429a5 5 0 0 1 7 0"],
          14
        )
      );
      var spOn = document.createElement("span");
      spOn.textContent = "En ligne";
      networkBadge.appendChild(spOn);
    } else {
      networkBadge.className =
        "badge badge-sm font-bold bg-[#E3C58A] text-[#0E2436] border-0 gap-1.5 px-2.5 py-2.5";
      networkBadge.appendChild(
        createSvgIcon(
          ["M12 20h.01", "M8.5 16.429a5 5 0 0 1 7 0", "M5 12.859a10 10 0 0 1 5.17-2.69", "M2 8.82a15 15 0 0 1 4.17-2.65", "m2 2 20 20"],
          14
        )
      );
      var spOff = document.createElement("span");
      spOff.textContent = "Hors ligne";
      networkBadge.appendChild(spOff);
    }
  }

  function updateCountersUI() {
    var effectiveTotal = Math.max(totalActiveCount, checkedInCount);
    var remaining = Math.max(0, effectiveTotal - checkedInCount);
    var pct = effectiveTotal > 0 ? Math.min(100, Math.round((checkedInCount / effectiveTotal) * 100)) : 0;

    if (headerCounterEl) headerCounterEl.textContent = checkedInCount + " / " + effectiveTotal;
    if (liveCounterEl) liveCounterEl.textContent = checkedInCount + " / " + effectiveTotal;
    if (remainingCountEl) remainingCountEl.textContent = String(remaining);
    if (cacheCountEl) cacheCountEl.textContent = ticketsByCode.size + " billet(s)";
    if (queueCountEl) queueCountEl.textContent = queueByCode.size + " en attente";
    if (syncBadgeCountEl) syncBadgeCountEl.textContent = String(queueByCode.size);
    if (progressPctEl) progressPctEl.textContent = pct + "%";
    if (progressBarEl) progressBarEl.style.width = pct + "%";
  }

  function showSyncStatus(kind, message, conflictDetails) {
    if (!syncStatusBox || !syncStatusText) return;
    var baseCls = "rounded-xl p-3 text-xs font-semibold flex items-start gap-2 border ";
    if (kind === "success") {
      syncStatusBox.className = baseCls + "bg-[#EAF3EE] text-[#2B6A4C] border-[#BBD6C6]";
    } else if (kind === "warning") {
      syncStatusBox.className = baseCls + "bg-[#FBF4E4] text-[#85601A] border-[#E3C58A]";
    } else if (kind === "error") {
      syncStatusBox.className = baseCls + "bg-[#FDECEC] text-[#B3261E] border-[#F5C2C0]";
    } else {
      syncStatusBox.className = baseCls + "bg-[#F6F1E7] text-[#14324A] border-[#E2DACB]";
    }

    syncStatusText.textContent = message;
    syncStatusBox.removeAttribute("hidden");

    if (conflictListEl) {
      conflictListEl.textContent = "";
      if (Array.isArray(conflictDetails) && conflictDetails.length > 0) {
        for (var i = 0; i < conflictDetails.length; i++) {
          var item = conflictDetails[i];
          var li = document.createElement("li");
          var when = item.scanned_at ? formatDoualaTime(item.scanned_at) : "";
          li.textContent =
            "Conflit doublon : " +
            String(item.ticket_code || "") +
            (when ? " — déjà scanné le " + when : " — déjà scanné sur un autre poste");
          conflictListEl.appendChild(li);
        }
        conflictListEl.removeAttribute("hidden");
      } else {
        conflictListEl.setAttribute("hidden", "");
      }
    }
  }

  // -------------------------------------------------------------------------
  // Audio Feedback (Web Audio API)
  // -------------------------------------------------------------------------
  function playTone(freq, durationMs, type, delayMs) {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(function () {});
      }
      var startAt = audioCtx.currentTime + (delayMs || 0) / 1000;
      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freq, startAt);
      gain.gain.setValueAtTime(0.14, startAt);
      gain.gain.exponentialRampToValueAtTime(0.001, startAt + durationMs / 1000);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(startAt);
      osc.stop(startAt + durationMs / 1000);
    } catch (_err) {
      // Audio playback blocked or unavailable
    }
  }

  function playBeepForResult(result) {
    if (result === "VALID") {
      playTone(880, 95, "sine", 0);
      playTone(1175, 140, "sine", 110);
    } else if (result === "DUPLICATE") {
      playTone(320, 260, "triangle", 0);
    } else {
      playTone(220, 150, "sawtooth", 0);
      playTone(175, 220, "sawtooth", 170);
    }
  }

  // -------------------------------------------------------------------------
  // Canonical QR & Code Parsing + Offline Verification (3 Formats)
  // -------------------------------------------------------------------------
  function parseQrOrCode(rawPayload) {
    var raw = String(rawPayload || "").trim();
    if (!raw) return { kind: "empty" };

    if (raw.indexOf("/billets/pass/") !== -1) {
      try {
        var isAbs = raw.indexOf("http://") === 0 || raw.indexOf("https://") === 0;
        var parsed = new URL(raw, isAbs ? undefined : window.location.origin);
        var parts = parsed.pathname.split("/").filter(Boolean);
        var code = (parts[parts.length - 1] || "").trim().toUpperCase();
        var sig = (parsed.searchParams.get("sig") || "").trim().toUpperCase();
        if (!code || !sig) return { kind: "malformed" };
        return { kind: "url", ticketCode: code, sig: sig };
      } catch (_e) {
        return { kind: "malformed" };
      }
    }

    if (raw.toUpperCase().indexOf("AJIR27:") === 0) {
      var segs = raw.split(":");
      if (segs.length !== 3 || !segs[1].trim() || !segs[2].trim()) {
        return { kind: "malformed" };
      }
      return {
        kind: "compact",
        ticketUuid: segs[1].trim(),
        sig: segs[2].trim().toUpperCase()
      };
    }

    return { kind: "manual", ticketCode: raw.toUpperCase() };
  }

  function verifyLocally(rawPayload) {
    var parsed = parseQrOrCode(rawPayload);
    if (parsed.kind === "empty") {
      return Promise.resolve({
        result: "INVALID",
        title: "CODE VIDE",
        message: "Aucun code fourni."
      });
    }
    if (parsed.kind === "malformed") {
      return Promise.resolve({
        result: "INVALID",
        title: "BILLET INVALIDE",
        message: "Format de code QR non reconnu ou corrompu."
      });
    }

    if (ticketsByCode.size === 0) {
      return Promise.resolve({
        result: "INVALID",
        title: "BASE HORS-LIGNE VIDE",
        message: "Actualisez la base hors-ligne en ligne avant de contrôler sans réseau."
      });
    }

    var ticket = null;

    if (parsed.kind === "url") {
      ticket = ticketsByCode.get(parsed.ticketCode) || null;
      if (!ticket) {
        return Promise.resolve({
          result: "INVALID",
          title: "BILLET INTROUVABLE (HORS LIGNE)",
          message: "Aucun billet actif pour le code « " + parsed.ticketCode + " ».",
          ticket_code: parsed.ticketCode
        });
      }
      if (!ticket.qr_signature || ticket.qr_signature.toUpperCase() !== parsed.sig) {
        return Promise.resolve({
          result: "INVALID",
          title: "SIGNATURE INVALIDE",
          message: "Signature invalide : code QR falsifié ou altéré.",
          ticket_code: ticket.ticket_code
        });
      }
    } else if (parsed.kind === "compact") {
      ticket = ticketsByUuid.get(parsed.ticketUuid.toLowerCase()) || null;
      if (!ticket) {
        return Promise.resolve({
          result: "INVALID",
          title: "BILLET INTROUVABLE (HORS LIGNE)",
          message: "Ce code QR compact est absent de la base hors-ligne."
        });
      }
      if (!ticket.qr_signature || ticket.qr_signature.toUpperCase() !== parsed.sig) {
        return Promise.resolve({
          result: "INVALID",
          title: "SIGNATURE INVALIDE",
          message: "Signature invalide : code QR falsifié ou altéré.",
          ticket_code: ticket.ticket_code
        });
      }
    } else {
      ticket = ticketsByCode.get(parsed.ticketCode) || null;
      if (!ticket) {
        return Promise.resolve({
          result: "INVALID",
          title: "BILLET INTROUVABLE (HORS LIGNE)",
          message: "Aucun billet trouvé dans la base locale pour « " + parsed.ticketCode + " ».",
          ticket_code: parsed.ticketCode
        });
      }
    }

    if (ticket.status === "CANCELLED") {
      return Promise.resolve({
        result: "INVALID",
        title: "BILLET ANNULÉ",
        message: "Le billet " + ticket.ticket_code + " a été annulé.",
        ticket_code: ticket.ticket_code,
        holder_name: ticket.holder_name,
        category: ticket.category,
        organization: ticket.organization,
        special_needs: ticket.special_needs
      });
    }

    if (ticket.status === "USED") {
      var when = ticket.scanned_at ? formatDoualaTime(ticket.scanned_at) : "";
      return Promise.resolve({
        result: "DUPLICATE",
        title: "DÉJÀ SCANNÉ (DOUBLON)",
        message: when
          ? "Déjà validé le " + when + " (vérifié dans la base locale)."
          : "Ce billet a déjà été utilisé.",
        ticket_code: ticket.ticket_code,
        holder_name: ticket.holder_name,
        category: ticket.category,
        organization: ticket.organization,
        special_needs: ticket.special_needs
      });
    }

    // Valid locally: mark USED and enqueue for offline sync
    var nowIso = new Date().toISOString();
    ticket.status = "USED";
    ticket.scanned_at = nowIso;
    ticketsByCode.set(ticket.ticket_code, ticket);

    var queueEntry = {
      ticket_code: ticket.ticket_code,
      scanned_at: nowIso
    };
    queueByCode.set(ticket.ticket_code, queueEntry);

    checkedInCount += 1;
    updateCountersUI();

    return Promise.all([
      idbPutItem("tickets", ticket),
      idbPutItem("queue", queueEntry)
    ]).then(function () {
      return {
        result: "VALID",
        title: "ACCÈS AUTORISÉ — VALIDE (HORS LIGNE)",
        message: "Entrée validée localement. En attente de synchronisation réseau.",
        ticket_code: ticket.ticket_code,
        holder_name: ticket.holder_name,
        category: ticket.category,
        organization: ticket.organization,
        special_needs: ticket.special_needs,
        scanned_at: Date.now()
      };
    });
  }

  // -------------------------------------------------------------------------
  // Render Scan Result Banner + History + Local Search
  // -------------------------------------------------------------------------
  function renderScanResult(res, offlineMode) {
    if (!resultBanner) return;

    resultBanner.classList.remove(
      "bg-white",
      "text-[#1C2833]",
      "border-[#E2DACB]",
      "ajir-scan-banner--valid",
      "ajir-scan-banner--duplicate",
      "ajir-scan-banner--invalid"
    );

    var kickerLabel = "CONTRÔLE";
    var isDup = res.result === "DUPLICATE";
    if (res.result === "VALID") {
      resultBanner.classList.add("ajir-scan-banner--valid");
      kickerLabel = offlineMode ? "ACCÈS AUTORISÉ (MODE HORS-LIGNE)" : "ACCÈS AUTORISÉ";
    } else if (isDup) {
      resultBanner.classList.add("ajir-scan-banner--duplicate");
      kickerLabel = "DOUBLON DÉTECTÉ";
    } else {
      resultBanner.classList.add("ajir-scan-banner--invalid");
      kickerLabel = "ACCÈS REFUSÉ";
    }

    if (resultKicker) resultKicker.textContent = kickerLabel;
    if (resultCode) resultCode.textContent = res.ticket_code || "";
    if (resultTitle) resultTitle.textContent = res.title || "";
    if (resultMessage) resultMessage.textContent = res.message || "";

    if (resultMeta) {
      resultMeta.textContent = "";
      var metaParts = [];
      if (res.holder_name) metaParts.push(res.holder_name);
      if (res.category) metaParts.push(res.category);
      if (res.organization) metaParts.push(res.organization);

      if (metaParts.length > 0) {
        for (var i = 0; i < metaParts.length; i++) {
          var badge = document.createElement("span");
          badge.className = isDup
            ? "inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-[#0E2436] text-white"
            : "inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-white/95 text-[#0E2436]";
          badge.textContent = metaParts[i];
          resultMeta.appendChild(badge);
        }
        resultMeta.removeAttribute("hidden");
      } else {
        resultMeta.setAttribute("hidden", "");
      }
    }

    if (specialNeedsBox && specialNeedsText) {
      var needs = (res.special_needs || "").trim();
      if (needs) {
        specialNeedsText.textContent = needs;
        specialNeedsBox.removeAttribute("hidden");
      } else {
        specialNeedsText.textContent = "";
        specialNeedsBox.setAttribute("hidden", "");
      }
    }

    playBeepForResult(res.result);
    addHistoryEntry(res, offlineMode);
    if (localSearchInput && localSearchInput.value.trim()) {
      renderLocalSearchResults(localSearchInput.value);
    }
  }

  function addHistoryEntry(res, offlineMode) {
    scanHistory.unshift({
      result: res.result,
      ticket_code: res.ticket_code || "—",
      holder_name: res.holder_name || res.title || "",
      category: res.category || "",
      special_needs: (res.special_needs || "").trim(),
      offline: Boolean(offlineMode),
      time: formatDoualaTime(Date.now())
    });
    if (scanHistory.length > 30) {
      scanHistory.length = 30;
    }

    if (historyCountEl) {
      historyCountEl.textContent = scanHistory.length + " passage(s)";
    }
    if (!historyEl) return;

    historyEl.textContent = "";
    for (var i = 0; i < scanHistory.length; i++) {
      var entry = scanHistory[i];
      var row = document.createElement("div");
      row.className =
        "py-2.5 px-3 rounded-xl bg-[#FAF7F0] border border-[#EDE7DA] flex items-center justify-between gap-3";

      var left = document.createElement("div");
      left.className = "space-y-1 min-w-0";

      var topLine = document.createElement("div");
      topLine.className = "flex flex-wrap items-center gap-1.5";

      var statusBadge = document.createElement("span");
      statusBadge.className =
        entry.result === "VALID"
          ? "inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#EAF3EE] text-[#2B6A4C]"
          : entry.result === "DUPLICATE"
            ? "inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]"
            : "inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FDECEC] text-[#B3261E]";
      statusBadge.textContent =
        entry.result === "VALID" ? "VALIDE" : entry.result === "DUPLICATE" ? "DOUBLON" : "INVALIDE";

      var codeSpan = document.createElement("strong");
      codeSpan.className = "tabular-nums text-[#14324A] font-bold";
      codeSpan.textContent = entry.ticket_code;

      topLine.appendChild(statusBadge);
      topLine.appendChild(codeSpan);

      if (entry.offline) {
        var offBadge = document.createElement("span");
        offBadge.className =
          "inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#F6F1E7] border border-[#E2DACB] text-[#56626E]";
        offBadge.textContent = "Hors ligne";
        topLine.appendChild(offBadge);
      }

      if (entry.special_needs) {
        var needsBadge = document.createElement("span");
        needsBadge.className =
          "inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FBF4E4] border border-[#E3C58A] text-[#85601A]";
        needsBadge.textContent = "Besoin : " + entry.special_needs;
        topLine.appendChild(needsBadge);
      }

      var subLine = document.createElement("div");
      subLine.className = "text-xs text-[#56626E] truncate";
      subLine.textContent = entry.holder_name + (entry.category ? " · " + entry.category : "");

      left.appendChild(topLine);
      left.appendChild(subLine);

      var timeEl = document.createElement("span");
      timeEl.className = "text-[11px] text-[#56626E] tabular-nums shrink-0";
      timeEl.textContent = entry.time;

      row.appendChild(left);
      row.appendChild(timeEl);
      historyEl.appendChild(row);
    }
  }

  function renderLocalSearchResults(queryText) {
    if (!localResultsEl) return;
    localResultsEl.textContent = "";
    var q = normalizeText(queryText).trim();
    if (!q) return;

    if (ticketsByCode.size === 0) {
      var emptyMsg = document.createElement("p");
      emptyMsg.className = "text-xs text-[#56626E]";
      emptyMsg.textContent = "Base hors-ligne vide : cliquez sur « Charger les 400 billets hors-ligne ».";
      localResultsEl.appendChild(emptyMsg);
      return;
    }

    var matches = [];
    ticketsByCode.forEach(function (t) {
      if (matches.length >= 8) return;
      var haystack = normalizeText(
        t.ticket_code + " " + t.holder_name + " " + t.organization + " " + t.category
      );
      if (haystack.indexOf(q) !== -1) {
        matches.push(t);
      }
    });

    if (matches.length === 0) {
      var noRes = document.createElement("p");
      noRes.className = "text-xs text-[#56626E]";
      noRes.textContent = "Aucun billet correspondant dans la base locale.";
      localResultsEl.appendChild(noRes);
      return;
    }

    for (var i = 0; i < matches.length; i++) {
      (function (ticket) {
        var card = document.createElement("div");
        card.className =
          "p-3 rounded-xl bg-[#FAF7F0] border border-[#EDE7DA] flex items-center justify-between gap-3";

        var info = document.createElement("div");
        info.className = "space-y-1 min-w-0";

        var nameRow = document.createElement("div");
        nameRow.className = "flex flex-wrap items-center gap-1.5";

        var nameStrong = document.createElement("strong");
        nameStrong.className = "text-xs font-bold text-[#14324A]";
        nameStrong.textContent = ticket.holder_name || ticket.ticket_code;

        var stBadge = document.createElement("span");
        stBadge.className =
          ticket.status === "VALID"
            ? "inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#EAF3EE] text-[#2B6A4C]"
            : ticket.status === "USED"
              ? "inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]"
              : "inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FDECEC] text-[#B3261E]";
        stBadge.textContent = ticket.status === "VALID" ? "Valide" : ticket.status === "USED" ? "Présent" : "Annulé";

        nameRow.appendChild(nameStrong);
        nameRow.appendChild(stBadge);

        var metaLine = document.createElement("div");
        metaLine.className = "text-[11px] text-[#56626E] tabular-nums truncate";
        metaLine.textContent =
          ticket.ticket_code +
          " · " +
          ticket.category +
          (ticket.organization ? " · " + ticket.organization : "");

        info.appendChild(nameRow);
        info.appendChild(metaLine);

        if (ticket.special_needs) {
          var needsEl = document.createElement("div");
          needsEl.className = "text-[11px] font-semibold text-[#85601A]";
          needsEl.textContent = "Besoin : " + ticket.special_needs;
          info.appendChild(needsEl);
        }

        var actionBtn = document.createElement("button");
        actionBtn.type = "button";
        actionBtn.className =
          "inline-flex items-center justify-center rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] text-xs font-bold min-h-[44px] px-4 shrink-0 cursor-pointer transition";
        actionBtn.textContent = ticket.status === "VALID" ? "Valider" : "Contrôler";
        actionBtn.addEventListener("click", function () {
          verifyPayload(ticket.qr_url || ticket.ticket_code);
        });

        card.appendChild(info);
        card.appendChild(actionBtn);
        localResultsEl.appendChild(card);
      })(matches[i]);
    }
  }

  // -------------------------------------------------------------------------
  // Online Verification + Seamless Network Fallback
  // -------------------------------------------------------------------------
  function applyOnlineResultToLocalCache(data) {
    if (!data || !data.ticket_code) return;
    var codeKey = String(data.ticket_code).trim().toUpperCase();
    var existing = ticketsByCode.get(codeKey);
    if (data.result === "VALID") {
      if (existing) {
        if (existing.status === "VALID") {
          checkedInCount += 1;
        }
        existing.status = "USED";
        existing.scanned_at = data.scanned_at
          ? new Date(data.scanned_at).toISOString()
          : new Date().toISOString();
        ticketsByCode.set(codeKey, existing);
        idbPutItem("tickets", existing);
      } else {
        checkedInCount += 1;
      }
      totalActiveCount = Math.max(totalActiveCount, checkedInCount);
      updateCountersUI();
    } else if (data.result === "DUPLICATE" && existing && existing.status !== "USED") {
      existing.status = "USED";
      existing.scanned_at = data.scanned_at
        ? new Date(data.scanned_at).toISOString()
        : existing.scanned_at || new Date().toISOString();
      ticketsByCode.set(codeKey, existing);
      idbPutItem("tickets", existing);
    }
  }

  function verifyPayload(rawCode) {
    var payload = String(rawCode || "").trim();
    if (!payload) {
      renderScanResult(
        {
          result: "INVALID",
          title: "CODE VIDE",
          message: "Saisissez un code billet ou scannez un code QR."
        },
        !isOnline
      );
      return Promise.resolve();
    }
    if (isVerifying) return Promise.resolve();
    isVerifying = true;

    if (!navigator.onLine) {
      updateNetworkBadge(false);
      return verifyLocally(payload)
        .then(function (localRes) {
          renderScanResult(localRes, true);
        })
        .finally(function () {
          isVerifying = false;
        });
    }

    return fetch("/checkin/verify", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-CSRF-Token": csrfToken
      },
      body: JSON.stringify({ code: payload })
    })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) {
          return res
            .json()
            .catch(function () {
              return { error: "Session expirée ou jeton CSRF invalide. Rechargez la page." };
            })
            .then(function (errBody) {
              renderScanResult(
                {
                  result: "INVALID",
                  title: "SESSION OU SÉCURITÉ EXPIRÉE",
                  message:
                    (errBody && errBody.error) ||
                    "Veuillez recharger la page et vous reconnecter."
                },
                false
              );
              return null;
            });
        }
        if (!res.ok) {
          throw new Error("HTTP_" + res.status);
        }
        return res.json().then(function (data) {
          updateNetworkBadge(true);
          applyOnlineResultToLocalCache(data);
          renderScanResult(data, false);
          return data;
        });
      })
      .catch(function () {
        // Network failure: fallback transparently to local offline verification
        updateNetworkBadge(false);
        return verifyLocally(payload).then(function (localRes) {
          renderScanResult(localRes, true);
        });
      })
      .finally(function () {
        isVerifying = false;
      });
  }

  // -------------------------------------------------------------------------
  // Offline Bundle Download & Queue Synchronization
  // -------------------------------------------------------------------------
  function downloadOfflineBundle(silent) {
    if (isDownloadingBundle) return Promise.resolve();
    if (!navigator.onLine) {
      updateNetworkBadge(false);
      if (!silent) {
        showSyncStatus(
          "warning",
          "Impossible d'actualiser la base hors-ligne sans connexion Internet."
        );
      }
      return Promise.resolve();
    }

    isDownloadingBundle = true;
    if (bundleBtn) bundleBtn.disabled = true;

    var preparePromise =
      queueByCode.size > 0 ? syncOfflineQueue(true) : Promise.resolve();

    return preparePromise
      .then(function () {
        return fetch("/checkin/offline-bundle", {
          method: "GET",
          credentials: "same-origin",
          headers: { Accept: "application/json" }
        });
      })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) {
          throw new Error("AUTH_EXPIRED");
        }
        if (!res.ok) {
          throw new Error("BUNDLE_HTTP_" + res.status);
        }
        return res.json();
      })
      .then(function (data) {
        if (!data || !Array.isArray(data.tickets)) {
          throw new Error("INVALID_BUNDLE");
        }
        updateNetworkBadge(true);
        indexTickets(data.tickets);
        if (typeof data.checked_in === "number") checkedInCount = data.checked_in;
        if (typeof data.total_active === "number") totalActiveCount = data.total_active;
        return idbReplaceAllTickets(Array.from(ticketsByCode.values())).then(function () {
          updateCountersUI();
          if (!silent) {
            showSyncStatus(
              "success",
              "Base hors-ligne actualisée : " +
                ticketsByCode.size +
                " billet(s) actifs enregistrés sur cet appareil."
            );
          }
          if (localSearchInput && localSearchInput.value.trim()) {
            renderLocalSearchResults(localSearchInput.value);
          }
        });
      })
      .catch(function (err) {
        if (err && err.message === "AUTH_EXPIRED") {
          showSyncStatus(
            "error",
            "Session opérateur expirée. Rechargez la page pour vous reconnecter."
          );
          return;
        }
        if (!navigator.onLine) {
          updateNetworkBadge(false);
        }
        if (!silent) {
          showSyncStatus(
            "error",
            "Échec du téléchargement de la base hors-ligne. Vérifiez la connexion."
          );
        }
      })
      .finally(function () {
        isDownloadingBundle = false;
        if (bundleBtn) bundleBtn.disabled = false;
      });
  }

  function syncOfflineQueue(silent) {
    if (isSyncing) return Promise.resolve();
    if (queueByCode.size === 0) {
      if (!silent) {
        showSyncStatus("info", "Aucun scan hors-ligne en attente de synchronisation.");
      }
      return Promise.resolve();
    }
    if (!navigator.onLine) {
      updateNetworkBadge(false);
      if (!silent) {
        showSyncStatus(
          "warning",
          "Toujours hors ligne : " + queueByCode.size + " scan(s) en attente."
        );
      }
      return Promise.resolve();
    }

    isSyncing = true;
    if (syncBtn) syncBtn.disabled = true;

    var scans = Array.from(queueByCode.values());

    return fetch("/checkin/sync-offline", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-CSRF-Token": csrfToken
      },
      body: JSON.stringify({ scans: scans })
    })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) {
          throw new Error("AUTH_EXPIRED");
        }
        if (!res.ok) {
          throw new Error("SYNC_HTTP_" + res.status);
        }
        return res.json();
      })
      .then(function (data) {
        updateNetworkBadge(true);
        queueByCode.clear();
        return idbClearQueue().then(function () {
          if (typeof data.checked_in === "number") checkedInCount = data.checked_in;
          if (typeof data.total_active === "number") totalActiveCount = data.total_active;
          updateCountersUI();

          var conflicts = Number(data.conflicts || 0);
          var invalid = Number(data.invalid || 0);
          var synced = Number(data.synced || 0);
          var alertKind = conflicts > 0 || invalid > 0 ? "warning" : "success";

          showSyncStatus(
            alertKind,
            "Synchronisation terminée : " +
              synced +
              " validé(s), " +
              conflicts +
              " conflit(s)/doublon(s), " +
              invalid +
              " invalide(s).",
            data.conflict_details || []
          );
        });
      })
      .catch(function (err) {
        if (err && err.message === "AUTH_EXPIRED") {
          showSyncStatus(
            "error",
            "Session expirée pendant la synchronisation. Reconnectez-vous."
          );
          return;
        }
        if (!navigator.onLine) {
          updateNetworkBadge(false);
        }
        if (!silent) {
          showSyncStatus(
            "error",
            "Échec de la synchronisation réseau. Les scans restent sauvegardés localement."
          );
        }
      })
      .finally(function () {
        isSyncing = false;
        if (syncBtn) syncBtn.disabled = false;
      });
  }

  // -------------------------------------------------------------------------
  // Html5Qrcode Optical Scanner
  // -------------------------------------------------------------------------
  function setCameraBtnState(running) {
    if (!cameraToggleBtn) return;
    if (running) {
      cameraToggleBtn.classList.remove("bg-[#14324A]", "hover:bg-[#1D4463]");
      cameraToggleBtn.classList.add("bg-[#B3261E]", "hover:bg-[#8E1B14]");
      if (cameraToggleLabel) cameraToggleLabel.textContent = "Arrêter la caméra";
    } else {
      cameraToggleBtn.classList.remove("bg-[#B3261E]", "hover:bg-[#8E1B14]");
      cameraToggleBtn.classList.add("bg-[#14324A]", "hover:bg-[#1D4463]");
      if (cameraToggleLabel) cameraToggleLabel.textContent = "Démarrer la caméra";
    }
  }

  function showCameraError(msg) {
    if (!cameraErrorBox || !cameraErrorText) return;
    cameraErrorText.textContent = msg;
    cameraErrorBox.removeAttribute("hidden");
  }

  function hideCameraError() {
    if (!cameraErrorBox) return;
    cameraErrorBox.setAttribute("hidden", "");
  }

  function stopCamera() {
    if (!html5QrCode || !isCameraRunning) {
      isCameraRunning = false;
      setCameraBtnState(false);
      return Promise.resolve();
    }
    return html5QrCode
      .stop()
      .catch(function () {})
      .finally(function () {
        isCameraRunning = false;
        setCameraBtnState(false);
        if (readerPlaceholder && readerEl && !readerEl.contains(readerPlaceholder)) {
          readerEl.textContent = "";
          readerEl.appendChild(readerPlaceholder);
        }
      });
  }

  function startCamera(preferredCameraId) {
    hideCameraError();
    if (typeof window.Html5Qrcode === "undefined") {
      showCameraError(
        "Bibliothèque de scan optique introuvable. Utilisez la saisie manuelle ci-contre."
      );
      return;
    }

    if (!html5QrCode) {
      html5QrCode = new window.Html5Qrcode("checkin-reader");
    }

    var config = {
      fps: 10,
      qrbox: { width: 240, height: 240 },
      aspectRatio: 1.0
    };

    function onDecoded(decodedText) {
      var now = Date.now();
      if (decodedText === lastScanText && now - lastScanTimeMs < SCAN_COOLDOWN_MS) {
        return;
      }
      if (isVerifying) return;
      lastScanText = decodedText;
      lastScanTimeMs = now;
      verifyPayload(decodedText);
    }

    function beginWithTarget(cameraIdOrConstraints) {
      if (readerPlaceholder && readerPlaceholder.parentNode) {
        readerPlaceholder.parentNode.removeChild(readerPlaceholder);
      }
      return html5QrCode
        .start(cameraIdOrConstraints, config, onDecoded, function () {})
        .then(function () {
          isCameraRunning = true;
          setCameraBtnState(true);
        });
    }

    if (preferredCameraId) {
      beginWithTarget(preferredCameraId).catch(function (err) {
        showCameraError(
          "Impossible d'ouvrir la caméra sélectionnée (" +
            (err && err.message ? err.message : "accès refusé") +
            ")."
        );
      });
      return;
    }

    window.Html5Qrcode.getCameras()
      .then(function (cameras) {
        if (!cameras || cameras.length === 0) {
          throw new Error("Aucune caméra détectée sur cet appareil.");
        }
        var chosen = cameras[0];
        for (var i = 0; i < cameras.length; i++) {
          var lbl = String(cameras[i].label || "").toLowerCase();
          if (
            lbl.indexOf("back") !== -1 ||
            lbl.indexOf("rear") !== -1 ||
            lbl.indexOf("environment") !== -1 ||
            lbl.indexOf("arrière") !== -1
          ) {
            chosen = cameras[i];
            break;
          }
        }

        if (cameraSelect && cameraSelectWrap) {
          cameraSelect.textContent = "";
          for (var j = 0; j < cameras.length; j++) {
            var opt = document.createElement("option");
            opt.value = cameras[j].id;
            opt.textContent = cameras[j].label || "Caméra " + (j + 1);
            if (cameras[j].id === chosen.id) opt.selected = true;
            cameraSelect.appendChild(opt);
          }
          if (cameras.length > 1) {
            cameraSelectWrap.removeAttribute("hidden");
          } else {
            cameraSelectWrap.setAttribute("hidden", "");
          }
        }

        return beginWithTarget(chosen.id);
      })
      .catch(function (err) {
        isCameraRunning = false;
        setCameraBtnState(false);
        showCameraError(
          "Accès caméra indisponible : " +
            (err && err.message
              ? err.message
              : "vérifiez les autorisations navigateur ou utilisez la saisie manuelle.")
        );
      });
  }

  // -------------------------------------------------------------------------
  // Event Bindings & Bootstrap
  // -------------------------------------------------------------------------
  if (cameraToggleBtn) {
    cameraToggleBtn.addEventListener("click", function () {
      if (isCameraRunning) {
        stopCamera();
      } else {
        var selectedId =
          cameraSelect && cameraSelect.value ? cameraSelect.value : undefined;
        startCamera(selectedId);
      }
    });
  }

  if (cameraSelect) {
    cameraSelect.addEventListener("change", function () {
      if (isCameraRunning && cameraSelect.value) {
        stopCamera().then(function () {
          startCamera(cameraSelect.value);
        });
      }
    });
  }

  if (manualForm && manualInput) {
    manualForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var val = manualInput.value.trim();
      verifyPayload(val).then(function () {
        manualInput.select();
      });
    });
  }

  if (localSearchInput) {
    localSearchInput.addEventListener("input", function () {
      renderLocalSearchResults(localSearchInput.value);
    });
  }

  if (bundleBtn) {
    bundleBtn.addEventListener("click", function () {
      downloadOfflineBundle(false);
    });
  }

  if (syncBtn) {
    syncBtn.addEventListener("click", function () {
      syncOfflineQueue(false);
    });
  }

  window.addEventListener("online", function () {
    updateNetworkBadge(true);
    if (queueByCode.size > 0) {
      syncOfflineQueue(false);
    }
  });

  window.addEventListener("offline", function () {
    updateNetworkBadge(false);
  });

  // Initial prefill from ?code= & ?sig=
  if (prefillCode && manualInput) {
    manualInput.value = prefillSig
      ? window.location.origin +
        "/billets/pass/" +
        encodeURIComponent(prefillCode) +
        "/?sig=" +
        encodeURIComponent(prefillSig)
      : prefillCode;
  }

  updateNetworkBadge(isOnline);

  // Hydrate persistent store then auto-sync / warm offline bundle if online
  Promise.all([idbGetAll("queue"), idbGetAll("tickets")])
    .then(function (results) {
      indexQueue(results[0] || []);
      indexTickets(results[1] || []);
      updateCountersUI();

      if (navigator.onLine) {
        if (queueByCode.size > 0) {
          return syncOfflineQueue(false).then(function () {
            return downloadOfflineBundle(true);
          });
        }
        if (ticketsByCode.size === 0) {
          return downloadOfflineBundle(true);
        }
      }
      return undefined;
    })
    .catch(function () {
      updateCountersUI();
    });
})();
