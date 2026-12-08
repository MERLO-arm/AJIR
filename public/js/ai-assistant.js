/**
 * AJIR Cameroun 2027 — Assistant conversationnel flottant (Portage 1:1 Vanilla JS)
 * Monte dans #ajir-ai-assistant-root, lit le jeton CSRF depuis meta[name="csrf-token"],
 * envoie POST /api/ai-assistant avec header X-CSRF-Token et { message, history },
 * affiche les réponses structurées, sans émoji ni boîte de dialogue native.
 */
(function () {
  "use strict";

  var SUGGESTIONS = [
    "Réserver un Pass Université ou Grand Public",
    "Programme des 6 heures au Krystal Palace",
    "Souscrire un Package Entreprise B2B",
    "Moyens de paiement (MoMo, OM, Visa)",
  ];

  var LUCIDE = {
    sparklesLight:
      '<svg class="w-3.5 h-3.5 text-[#E3C58A] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/></svg>',
    sparklesGold:
      '<svg class="w-3.5 h-3.5 text-[#85601A] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/></svg>',
    rotateCw:
      '<svg class="w-3.5 h-3.5 text-[#85601A] animate-spin shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>',
    chevronUp:
      '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>',
    chevronDown:
      '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    x:
      '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
    arrowRight:
      '<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
    arrowUp:
      '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>',
  };

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeUrl(url) {
    var val = String(url || "").trim();
    if (val.startsWith("/") || val.startsWith("#")) return val;
    return "/billets/acheter/";
  }

  function formatAssistantText(str) {
    var safe = escapeHtml(str);
    safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-[#14324A]">$1</strong>');
    safe = safe.replace(/\*([^*]+)\*/g, '<em class="italic">$1</em>');
    return safe;
  }

  function getCsrfToken() {
    var meta = document.querySelector('meta[name="csrf-token"]');
    if (meta && meta.content && meta.content.trim()) {
      return meta.content.trim();
    }
    var fallbackEl = document.getElementById("ajir-ai-csrf");
    if (fallbackEl) {
      var val = fallbackEl.value || fallbackEl.getAttribute("content") || fallbackEl.textContent || "";
      if (val && val.trim()) return val.trim();
    }
    return "";
  }

  function formatTime() {
    try {
      return new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    } catch (_err) {
      return "Maintenant";
    }
  }

  function mountAjirAiAssistant(root) {
    if (!root || root.dataset.mounted === "1") return;
    root.dataset.mounted = "1";

    var siteName = root.getAttribute("data-site-name") || "AJIR Cameroun";
    var apiEndpoint = root.getAttribute("data-api-endpoint") || "/api/ai-assistant";
    var primaryActionLabel = root.getAttribute("data-primary-action-label") || "Réserver mon Pass";
    var primaryActionUrl = sanitizeUrl(root.getAttribute("data-primary-action-url") || "/billets/acheter/");
    var initialMode = (root.getAttribute("data-initial-mode") || "dock").toLowerCase();

    var state = {
      isVisible: initialMode === "pill" ? true : window.scrollY > 260,
      isMinimized: initialMode === "pill",
      isHistoryOpen: false,
      showSuggestions: false,
      input: "",
      isLoading: false,
      isImproving: false,
      messages: [],
    };

    root.innerHTML =
      '<div id="ajirAiOuter" class="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 transition-all duration-500 ease-out opacity-0 translate-y-12 pointer-events-none">' +
        '<button type="button" id="ajirAiPillBtn" class="hidden rounded-full bg-[#0E2436]/95 backdrop-blur-md border border-[#B8862B]/60 text-xs font-medium text-white shadow-xl hover:scale-105 transition-all duration-300 px-4 py-2.5 inline-flex items-center gap-2 cursor-pointer">' +
          LUCIDE.sparklesLight +
          '<span>Poser une question à l\'IA ' + escapeHtml(siteName) + '</span>' +
        '</button>' +
        '<div id="ajirAiDockCard" class="w-[calc(100vw-28px)] sm:w-[540px] max-w-[560px] rounded-2xl bg-white/95 backdrop-blur-md border border-[#B8862B]/40 shadow-[0_16px_50px_rgba(14,36,54,0.22)] overflow-hidden">' +
          '<div class="bg-[#F6F1E7] border-b border-[#E2DACB] px-4 py-2.5 flex items-center justify-between gap-2">' +
            '<div class="flex items-center gap-2">' +
              '<img src="/img/brand/ajir-icon.png" alt="" width="20" height="20" class="w-5 h-5 rounded-md shrink-0" aria-hidden="true">' +
              '<span class="w-2 h-2 rounded-full bg-[#2B6A4C] animate-pulse shrink-0"></span>' +
              '<span class="text-xs sm:text-[13px] font-semibold text-[#14324A]">Que recherchez-vous précisément ?</span>' +
            '</div>' +
            '<div class="flex items-center gap-1">' +
              '<button type="button" id="ajirAiToggleHistoryBtn" title="Plier ou déplier la conversation" class="hidden w-7 h-7 rounded-lg hover:bg-[#E2DACB]/60 text-[#14324A] flex items-center justify-center transition cursor-pointer">' +
                LUCIDE.chevronUp +
              '</button>' +
              '<button type="button" id="ajirAiCloseDockBtn" title="Réduire l\'assistant" class="w-7 h-7 rounded-lg hover:bg-[#E2DACB]/60 text-[#56626E] hover:text-[#14324A] flex items-center justify-center transition cursor-pointer">' +
                LUCIDE.x +
              '</button>' +
            '</div>' +
          '</div>' +
          '<div id="ajirAiHistoryZone" role="log" aria-live="polite" class="hidden max-h-[300px] sm:max-h-[340px] overflow-y-auto p-3.5 space-y-3 bg-[#FAF7F0] border-b border-[#EDE7DA]"></div>' +
          '<div id="ajirAiSuggestionsDrawer" class="hidden bg-[#F6F1E7] px-3 py-2.5 border-b border-[#E2DACB]">' +
            '<div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">' +
              SUGGESTIONS.map(function (sug, i) {
                return (
                  '<button type="button" data-suggestion-idx="' + i + '" class="ajir-sug-btn rounded-lg border border-[#E2DACB] bg-white text-[#14324A] text-[11px] truncate px-2.5 py-1.5 text-left transition hover:bg-[#14324A] hover:text-white cursor-pointer">' +
                    escapeHtml(sug) +
                  '</button>'
                );
              }).join("") +
            '</div>' +
          '</div>' +
          '<form id="ajirAiForm" class="p-2 sm:p-2.5 flex items-center gap-1.5 sm:gap-2 bg-white">' +
            '<label for="ajirAiInput" class="sr-only">Votre question pour l\'assistant AJIR Cameroun</label>' +
            '<input type="text" id="ajirAiInput" maxlength="600" autocomplete="off" placeholder="Posez votre question (Pass, programme 6h, Krystal Palace, B2B...)" class="flex-1 min-w-0 bg-[#FAF7F0] border border-[#E2DACB] rounded-xl px-3 py-2 text-xs text-[#1C2833] placeholder:text-[#56626E] focus:border-[#B8862B] focus:bg-white focus:outline-none transition">' +
            '<button type="button" id="ajirAiImproveBtn" title="Afficher les questions rapides ou améliorer avec l\'IA" class="bg-[#F6F1E7] hover:bg-[#E2DACB]/70 border border-[#B8862B]/45 rounded-xl px-2.5 py-2 text-[11px] font-semibold text-[#14324A] inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer">' +
              '<span id="ajirAiImproveIcon">' + LUCIDE.sparklesGold + '</span>' +
              '<span class="hidden sm:inline">Améliorer avec l\'IA</span>' +
              '<span class="sm:hidden">IA</span>' +
            '</button>' +
            '<button type="submit" id="ajirAiSendBtn" disabled aria-label="Envoyer" class="w-8 h-8 rounded-full bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] flex items-center justify-center shrink-0 transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed">' +
              LUCIDE.arrowUp +
            '</button>' +
          '</form>' +
          '<div class="px-3 pb-2 flex items-center justify-between text-[10px] text-[#56626E] bg-white">' +
            '<span>Réponses générées par IA · ' + escapeHtml(siteName) + '</span>' +
            '<a href="' + escapeHtml(primaryActionUrl) + '" class="text-[#85601A] hover:underline font-semibold">' +
              escapeHtml(primaryActionLabel) +
            '</a>' +
          '</div>' +
        '</div>' +
      '</div>';

    var outerEl = root.querySelector("#ajirAiOuter");
    var pillBtn = root.querySelector("#ajirAiPillBtn");
    var dockCard = root.querySelector("#ajirAiDockCard");
    var toggleHistoryBtn = root.querySelector("#ajirAiToggleHistoryBtn");
    var closeDockBtn = root.querySelector("#ajirAiCloseDockBtn");
    var historyZone = root.querySelector("#ajirAiHistoryZone");
    var suggestionsDrawer = root.querySelector("#ajirAiSuggestionsDrawer");
    var formEl = root.querySelector("#ajirAiForm");
    var inputEl = root.querySelector("#ajirAiInput");
    var improveBtn = root.querySelector("#ajirAiImproveBtn");
    var improveIcon = root.querySelector("#ajirAiImproveIcon");
    var sendBtn = root.querySelector("#ajirAiSendBtn");

    function renderMessagesHtml() {
      var html = state.messages
        .map(function (msg) {
          if (msg.role === "user") {
            return (
              '<div class="flex flex-col items-end">' +
                '<div class="bg-[#14324A] text-white rounded-2xl rounded-br-xs px-3.5 py-2 text-xs max-w-[85%] shadow-2xs">' +
                  escapeHtml(msg.content) +
                '</div>' +
                '<span class="text-[9px] text-[#56626E] mt-1 px-1">' + escapeHtml(msg.time) + '</span>' +
              '</div>'
            );
          }
          if (msg.role === "error") {
            return (
              '<div class="flex flex-col items-start">' +
                '<div class="bg-[#FDECEC] text-[#B3261E] border border-[#F5C2C0] rounded-2xl rounded-bl-xs px-3.5 py-2 text-xs max-w-[92%] leading-relaxed shadow-2xs">' +
                  escapeHtml(msg.content) +
                '</div>' +
                '<span class="text-[9px] text-[#56626E] mt-1 px-1">' + escapeHtml(msg.time) + '</span>' +
              '</div>'
            );
          }

          var cardHtml = "";
          if (msg.action_card) {
            var ac = msg.action_card;
            cardHtml =
              '<div class="mt-2.5 bg-[#F6F1E7] border border-[#E3C58A] rounded-xl p-2.5 flex items-center justify-between gap-2.5">' +
                '<div class="min-w-0">' +
                  '<div class="text-[9px] uppercase tracking-wider text-[#85601A] font-bold">' +
                    escapeHtml(ac.context) +
                  '</div>' +
                  '<div class="text-[11px] font-bold text-[#14324A] leading-tight mt-0.5 truncate">' +
                    escapeHtml(ac.title) +
                  '</div>' +
                  '<div class="text-[10px] text-[#56626E] leading-snug mt-0.5">' +
                    escapeHtml(ac.subtitle) +
                  '</div>' +
                '</div>' +
                '<a href="' + escapeHtml(sanitizeUrl(ac.cta_url)) + '" class="bg-[#B8862B] hover:bg-[#9E7121] text-[#0E2436] uppercase text-[10px] font-bold px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1 shrink-0 transition">' +
                  '<span>' + escapeHtml(ac.cta_label) + '</span>' +
                  LUCIDE.arrowRight +
                '</a>' +
              '</div>';
          }

          return (
            '<div class="flex flex-col items-start">' +
              '<div class="bg-white text-[#1C2833] border border-[#E2DACB] rounded-2xl rounded-bl-xs px-3.5 py-2.5 text-xs max-w-[92%] whitespace-pre-line leading-relaxed shadow-2xs">' +
                '<div>' + formatAssistantText(msg.content) + '</div>' +
                cardHtml +
              '</div>' +
              '<span class="text-[9px] text-[#56626E] mt-1 px-1">' + escapeHtml(msg.time) + '</span>' +
            '</div>'
          );
        })
        .join("");

      if (state.isLoading) {
        html +=
          '<div class="flex items-start">' +
            '<div class="bg-white border border-[#E2DACB] rounded-2xl rounded-bl-xs px-3.5 py-2.5 inline-flex items-center gap-2 shadow-2xs">' +
              '<div class="flex items-center gap-1">' +
                '<span class="w-1.5 h-1.5 rounded-full bg-[#B8862B] animate-bounce"></span>' +
                '<span class="w-1.5 h-1.5 rounded-full bg-[#B8862B] animate-bounce" style="animation-delay:150ms"></span>' +
                '<span class="w-1.5 h-1.5 rounded-full bg-[#B8862B] animate-bounce" style="animation-delay:300ms"></span>' +
              '</div>' +
              '<span class="text-[11px] italic text-[#56626E]">Recherche en cours...</span>' +
            '</div>' +
          '</div>';
      }

      historyZone.innerHTML = html;
      historyZone.scrollTop = historyZone.scrollHeight;
    }

    function syncUI(rebuildMessages) {
      if (state.isVisible) {
        outerEl.classList.remove("opacity-0", "translate-y-12", "pointer-events-none");
        outerEl.classList.add("opacity-100", "translate-y-0");
      } else {
        outerEl.classList.add("opacity-0", "translate-y-12", "pointer-events-none");
        outerEl.classList.remove("opacity-100", "translate-y-0");
      }

      if (state.isMinimized) {
        pillBtn.classList.remove("hidden");
        pillBtn.style.display = "inline-flex";
        dockCard.classList.add("hidden");
        dockCard.style.display = "none";
      } else {
        pillBtn.classList.add("hidden");
        pillBtn.style.display = "none";
        dockCard.classList.remove("hidden");
        dockCard.style.display = "block";
      }

      if (state.messages.length >= 1) {
        toggleHistoryBtn.classList.remove("hidden");
        toggleHistoryBtn.style.display = "flex";
        toggleHistoryBtn.innerHTML = state.isHistoryOpen ? LUCIDE.chevronDown : LUCIDE.chevronUp;
      } else {
        toggleHistoryBtn.classList.add("hidden");
        toggleHistoryBtn.style.display = "none";
      }

      var showHistory = state.isHistoryOpen && (state.messages.length > 0 || state.isLoading);
      historyZone.classList.toggle("hidden", !showHistory);
      historyZone.style.display = showHistory ? "block" : "none";
      if (rebuildMessages && showHistory) {
        renderMessagesHtml();
      }

      suggestionsDrawer.classList.toggle("hidden", !state.showSuggestions);
      suggestionsDrawer.style.display = state.showSuggestions ? "block" : "none";

      improveIcon.innerHTML = state.isImproving ? LUCIDE.rotateCw : LUCIDE.sparklesGold;
      sendBtn.disabled = !state.input.trim() || state.isLoading;
    }

    async function sendQuestion(text) {
      var trimmed = String(text || "").trim();
      if (!trimmed || state.isLoading) return;
      if (trimmed.length > 600) {
        state.messages.push({
          id: Date.now(),
          role: "error",
          content: "Votre message dépasse la limite de 600 caractères. Merci de le raccourcir.",
          time: formatTime(),
        });
        state.isHistoryOpen = true;
        syncUI(true);
        return;
      }

      var priorHistory = state.messages
        .filter(function (m) {
          return m.role === "user" || m.role === "assistant";
        })
        .slice(-6)
        .map(function (m) {
          return { role: m.role, content: m.content };
        });

      state.messages.push({
        id: Date.now(),
        role: "user",
        content: trimmed,
        time: formatTime(),
      });
      state.input = "";
      inputEl.value = "";
      state.showSuggestions = false;
      state.isHistoryOpen = true;
      state.isLoading = true;
      syncUI(true);

      var csrfToken = getCsrfToken();
      var headers = {
        "Content-Type": "application/json",
        Accept: "application/json",
      };
      if (csrfToken) {
        headers["X-CSRF-Token"] = csrfToken;
      }

      try {
        var resp = await fetch(apiEndpoint, {
          method: "POST",
          credentials: "same-origin",
          headers: headers,
          body: JSON.stringify({
            mode: "chat",
            message: trimmed,
            page_path: window.location.pathname + window.location.search,
            history: priorHistory,
            _csrf: csrfToken,
          }),
        });
        var data = await resp.json().catch(function () {
          return { ok: false, error: "Réponse serveur invalide." };
        });

        if (!resp.ok || !data || !data.ok || !data.reply) {
          state.messages.push({
            id: Date.now() + 1,
            role: "error",
            content:
              (data && data.error) ||
              "Service momentanément indisponible. Merci de réessayer dans un instant.",
            time: formatTime(),
          });
        } else {
          state.messages.push({
            id: Date.now() + 1,
            role: "assistant",
            content: String(data.reply),
            action_card: data.action_card || null,
            time: formatTime(),
          });
        }
      } catch (_err) {
        state.messages.push({
          id: Date.now() + 1,
          role: "assistant",
          content:
            "La Conférence Inaugurale AJIR Cameroun se tient le samedi 27 février 2027 au Krystal Palace, Douala (09h00 – 15h00). Vous pouvez réserver votre Pass en ligne via CinetPay.",
          action_card: {
            context: "BILLETTERIE OFFICIELLE",
            title: "Réserver votre Pass AJIR Cameroun",
            subtitle: "Pass Université (5 000 FCFA) & Pass Grand Public (10 000 FCFA)",
            cta_label: "Réserver",
            cta_url: primaryActionUrl,
          },
          time: formatTime(),
        });
      } finally {
        state.isLoading = false;
        syncUI(true);
      }
    }

    if (initialMode !== "pill") {
      window.addEventListener(
        "scroll",
        function () {
          var nextVis = window.scrollY > 260;
          if (nextVis !== state.isVisible) {
            state.isVisible = nextVis;
            syncUI(false);
          }
        },
        { passive: true }
      );
    }

    pillBtn.addEventListener("click", function () {
      state.isMinimized = false;
      syncUI(false);
      setTimeout(function () {
        inputEl.focus();
      }, 50);
    });

    closeDockBtn.addEventListener("click", function () {
      state.isMinimized = true;
      state.showSuggestions = false;
      syncUI(false);
    });

    toggleHistoryBtn.addEventListener("click", function () {
      state.isHistoryOpen = !state.isHistoryOpen;
      syncUI(true);
    });

    inputEl.addEventListener("input", function (e) {
      state.input = e.target.value;
      if (state.input.trim() && state.showSuggestions) {
        state.showSuggestions = false;
      }
      syncUI(false);
    });

    formEl.addEventListener("submit", function (e) {
      e.preventDefault();
      sendQuestion(state.input);
    });

    improveBtn.addEventListener("click", async function () {
      var trimmed = state.input.trim();
      if (!trimmed) {
        state.showSuggestions = !state.showSuggestions;
        syncUI(false);
        return;
      }
      if (state.isImproving || state.isLoading) return;
      state.isImproving = true;
      syncUI(false);

      var csrfToken = getCsrfToken();
      var headers = {
        "Content-Type": "application/json",
        Accept: "application/json",
      };
      if (csrfToken) {
        headers["X-CSRF-Token"] = csrfToken;
      }

      try {
        var resp = await fetch(apiEndpoint, {
          method: "POST",
          credentials: "same-origin",
          headers: headers,
          body: JSON.stringify({
            mode: "improve",
            text: trimmed,
            _csrf: csrfToken,
          }),
        });
        var data = await resp.json();
        if (resp.ok && data && data.ok && data.improved_text) {
          state.input = String(data.improved_text);
          inputEl.value = state.input;
          inputEl.focus();
        }
      } catch (_err) {
        // Keep current input on error
      } finally {
        state.isImproving = false;
        syncUI(false);
      }
    });

    root.querySelectorAll(".ajir-sug-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var idx = Number(btn.getAttribute("data-suggestion-idx") || 0);
        sendQuestion(SUGGESTIONS[idx]);
      });
    });

    syncUI(false);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      var el = document.getElementById("ajir-ai-assistant-root");
      if (el) mountAjirAiAssistant(el);
    });
  } else {
    var el = document.getElementById("ajir-ai-assistant-root");
    if (el) mountAjirAiAssistant(el);
  }
})();
