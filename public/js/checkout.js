/* AJIR Cameroun 2027 — Interactive Checkout Funnel (Charte Graphique v1.0)
 * - Pass card selection + conditional University field (UNIVERSITE)
 * - Stepper quantity (- / +) for 1..5 tickets
 * - Collapsible promo code panel + live fetch GET /api/pricing/
 * - Dynamic multi-holder fields (tickets 2..5) when quantity > 1
 * - Live desktop & sticky mobile pricing summary updates
 * - Accessible inline client validation (vanilla JS only, zero emojis)
 */
(function () {
  "use strict";

  var form = document.getElementById("ajir-checkout-form");
  if (!form) return;

  var endpoint = form.getAttribute("data-pricing-endpoint") || "/api/pricing/";
  var categoryRadios = Array.prototype.slice.call(
    form.querySelectorAll('input[name="category_code"]')
  );

  var minusBtn = document.getElementById("qty-minus");
  var plusBtn = document.getElementById("qty-plus");
  var qtyDisplay = document.getElementById("qty-display");
  var quantityInput = document.getElementById("ajir-quantity");

  var togglePromoBtn = document.getElementById("toggle-promo-btn");
  var promoWrap = document.getElementById("promo-field-wrap");
  var promoInput = document.getElementById("ajir-promo-code");
  var applyPromoBtn = document.getElementById("ajir-apply-promo-btn");
  var promoFeedback = document.getElementById("ajir-promo-feedback");

  var toggleSpecialBtn = document.getElementById("toggle-special-needs-btn");
  var specialWrap = document.getElementById("special-needs-wrap");
  var specialInput = document.getElementById("special_needs");

  var uniWrap = document.getElementById("university-field-wrap");
  var buyerOrgInput = document.getElementById("buyer_organization");
  var buyerPhoneInput = document.getElementById("buyer_phone");
  var additionalWrap = document.getElementById("ajir-additional-attendees");

  var summaryPromoWrap = document.getElementById("ajir-summary-promo-wrap");
  var summaryDiscountRow = document.getElementById("ajir-summary-discount-row");
  var summaryDiscount = document.getElementById("ajir-summary-discount");
  var summaryFeeRow = document.getElementById("ajir-summary-fee-row");
  var summaryFee = document.getElementById("ajir-summary-fee");
  var summaryLabel = document.getElementById("ajir-summary-label");
  var checkoutTotalAmount = document.getElementById("checkout-total-amount");
  var mobileTotalAmount = document.getElementById("ajir-mobile-total");

  var termsCheckbox = document.getElementById("ajir-accepted-terms");
  var clientErrorBox = document.getElementById("ajir-checkout-client-error");
  var submitBtn = document.getElementById("ajir-checkout-submit");
  var submitLabel = document.getElementById("ajir-submit-label");
  var mobileSubmitBtn = document.getElementById("ajir-mobile-submit");
  var mobileSubmitLabel = document.getElementById("ajir-mobile-submit-label");

  var attendeeStore = {};
  var promoDebounceTimer = null;
  var pricingAbortController = null;
  var isSubmitting = false;

  var SELECTED_CLASSES = ["border-[#14324A]", "ring-4", "ring-[#14324A]/10", "bg-[#FAF7F0]"];
  var UNSELECTED_CLASSES = ["border-[#E2DACB]", "hover:border-[#B8862B]/60", "bg-white"];

  try {
    var rawInitial = additionalWrap
      ? additionalWrap.getAttribute("data-initial-attendees")
      : "";
    if (rawInitial) {
      var parsedInitial = JSON.parse(rawInitial);
      if (Array.isArray(parsedInitial)) {
        for (var i = 1; i < parsedInitial.length; i++) {
          var idx = i + 1;
          var item = parsedInitial[i] || {};
          attendeeStore[idx] = {
            first_name: item.first_name || "",
            last_name: item.last_name || "",
            email: item.email || "",
            phone: item.phone || "",
            organization: item.organization || "",
            special_needs: item.special_needs || "",
          };
        }
      }
    }
  } catch (_err) {
    // ignore malformed initial attribute
  }

  function formatFcfa(amount) {
    var num = typeof amount === "number" && isFinite(amount) ? Math.round(amount) : 0;
    var absStr = String(Math.abs(num)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return (num < 0 ? "-" + absStr : absStr) + " FCFA";
  }

  function normalizeCmPhone(value) {
    var raw = String(value || "").trim().replace(/[\s\-().]+/g, "");
    if (!raw) return "";
    if (raw.charAt(0) === "+") return raw;
    if (raw.slice(0, 2) === "00") return "+" + raw.slice(2);
    if (raw.slice(0, 3) === "237" && raw.length >= 12) return "+" + raw;
    if (raw.length === 9 && (raw.charAt(0) === "6" || raw.charAt(0) === "2")) {
      return "+237" + raw;
    }
    return raw;
  }

  function isValidPhone(value) {
    var normalized = normalizeCmPhone(value);
    return /^\+?[0-9]{8,15}$/.test(normalized);
  }

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || "").trim());
  }

  function getSelectedRadio() {
    for (var i = 0; i < categoryRadios.length; i++) {
      if (categoryRadios[i].checked) return categoryRadios[i];
    }
    for (var j = 0; j < categoryRadios.length; j++) {
      if (!categoryRadios[j].disabled) return categoryRadios[j];
    }
    return categoryRadios[0] || null;
  }

  function getSelectedQuantity() {
    if (!quantityInput) return 1;
    var q = parseInt(quantityInput.value || "1", 10);
    if (!isFinite(q) || q < 1) return 1;
    if (q > 5) return 5;
    return q;
  }

  function syncStepperButtons(qty) {
    if (minusBtn) {
      minusBtn.disabled = qty <= 1;
      minusBtn.style.opacity = qty <= 1 ? "0.45" : "1";
    }
    if (plusBtn) {
      plusBtn.disabled = qty >= 5;
      plusBtn.style.opacity = qty >= 5 ? "0.45" : "1";
    }
  }

  function syncCategoryCardStyles() {
    var selected = getSelectedRadio();
    for (var i = 0; i < categoryRadios.length; i++) {
      var radio = categoryRadios[i];
      var card = radio.closest(".pass-card");
      if (!card) continue;
      if (radio.checked) {
        UNSELECTED_CLASSES.forEach(function (cls) {
          card.classList.remove(cls);
        });
        SELECTED_CLASSES.forEach(function (cls) {
          card.classList.add(cls);
        });
      } else {
        SELECTED_CLASSES.forEach(function (cls) {
          card.classList.remove(cls);
        });
        UNSELECTED_CLASSES.forEach(function (cls) {
          card.classList.add(cls);
        });
      }
    }

    var requiresOrg = Boolean(
      selected && selected.getAttribute("data-requires-org") === "1"
    );
    if (uniWrap && buyerOrgInput) {
      uniWrap.classList.toggle("hidden", !requiresOrg);
      if (requiresOrg) {
        buyerOrgInput.setAttribute("required", "required");
      } else {
        buyerOrgInput.removeAttribute("required");
      }
    }

    if (additionalWrap) {
      var orgLabels = additionalWrap.querySelectorAll("[data-attendee-org-label]");
      for (var k = 0; k < orgLabels.length; k++) {
        orgLabels[k].textContent = requiresOrg
          ? "Université / Établissement (facultatif — sinon celui de l'acheteur)"
          : "Entreprise, école ou organisation (facultatif)";
      }
    }
  }

  function snapshotAttendeeInputs() {
    if (!additionalWrap) return;
    var fieldsets = additionalWrap.querySelectorAll("[data-attendee-index]");
    for (var i = 0; i < fieldsets.length; i++) {
      var fs = fieldsets[i];
      var idx = parseInt(fs.getAttribute("data-attendee-index") || "0", 10);
      if (!idx) continue;
      var fn = fs.querySelector('[name="attendee_first_name_' + idx + '"]');
      var ln = fs.querySelector('[name="attendee_last_name_' + idx + '"]');
      var em = fs.querySelector('[name="attendee_email_' + idx + '"]');
      var ph = fs.querySelector('[name="attendee_phone_' + idx + '"]');
      var org = fs.querySelector('[name="attendee_org_' + idx + '"]');
      var sn = fs.querySelector('[name="attendee_special_needs_' + idx + '"]');
      attendeeStore[idx] = {
        first_name: fn ? fn.value : "",
        last_name: ln ? ln.value : "",
        email: em ? em.value : "",
        phone: ph ? ph.value : "",
        organization: org ? org.value : "",
        special_needs: sn ? sn.value : "",
      };
    }
  }

  function createAttendeeInputField(opts) {
    var wrap = document.createElement("div");

    var label = document.createElement("label");
    label.className = "block text-xs font-semibold text-[#1C2833] mb-1.5";
    label.setAttribute("for", opts.id);
    if (opts.orgLabelIndex) {
      label.setAttribute("data-attendee-org-label", String(opts.orgLabelIndex));
    }
    label.textContent = opts.label;

    var input = document.createElement("input");
    input.id = opts.id;
    input.name = opts.name;
    input.type = opts.type || "text";
    input.className =
      "w-full min-h-[44px] rounded-xl border border-[#E2DACB] bg-white px-3.5 py-2.5 text-sm text-[#1C2833] placeholder:text-[#56626E]/60 focus:border-[#14324A] focus:outline-none transition";
    input.value = opts.value || "";
    if (opts.maxLength) input.maxLength = opts.maxLength;
    if (opts.placeholder) input.placeholder = opts.placeholder;
    if (opts.autocomplete) input.autocomplete = opts.autocomplete;
    if (opts.required) input.required = true;

    if (opts.type === "tel") {
      input.addEventListener("blur", function () {
        var norm = normalizeCmPhone(input.value);
        if (norm) input.value = norm;
      });
    }

    wrap.appendChild(label);
    wrap.appendChild(input);
    return wrap;
  }

  function renderAdditionalAttendees() {
    if (!additionalWrap) return;
    snapshotAttendeeInputs();

    var qty = getSelectedQuantity();
    additionalWrap.innerHTML = "";

    if (qty <= 1) {
      additionalWrap.setAttribute("hidden", "");
      return;
    }

    additionalWrap.removeAttribute("hidden");
    var selected = getSelectedRadio();
    var requiresOrg = Boolean(
      selected && selected.getAttribute("data-requires-org") === "1"
    );

    for (var idx = 2; idx <= qty; idx++) {
      var data = attendeeStore[idx] || {};
      var fs = document.createElement("fieldset");
      fs.className = "rounded-2xl bg-[#F6F1E7] border border-[#E2DACB] p-4 space-y-3";
      fs.setAttribute("data-attendee-index", String(idx));

      var legend = document.createElement("legend");
      legend.className = "font-display text-base font-bold text-[#14324A] px-1";
      legend.textContent = "Titulaire du billet " + idx;

      var note = document.createElement("p");
      note.className = "text-xs text-[#56626E] leading-relaxed";
      note.textContent =
        "Chaque billet nominatif porte le nom de son titulaire pour le contrôle d'accès le jour de la conférence.";

      var nameRow = document.createElement("div");
      nameRow.className = "grid grid-cols-1 sm:grid-cols-2 gap-3";

      nameRow.appendChild(
        createAttendeeInputField({
          id: "attendee_first_name_" + idx,
          name: "attendee_first_name_" + idx,
          label: "Prénom *",
          type: "text",
          value: data.first_name || "",
          required: true,
          maxLength: 80,
          autocomplete: "given-name",
        })
      );

      nameRow.appendChild(
        createAttendeeInputField({
          id: "attendee_last_name_" + idx,
          name: "attendee_last_name_" + idx,
          label: "Nom *",
          type: "text",
          value: data.last_name || "",
          required: true,
          maxLength: 80,
          autocomplete: "family-name",
        })
      );

      fs.appendChild(legend);
      fs.appendChild(note);
      fs.appendChild(nameRow);

      fs.appendChild(
        createAttendeeInputField({
          id: "attendee_email_" + idx,
          name: "attendee_email_" + idx,
          label: "Adresse e-mail (facultatif — par défaut celle de l'acheteur)",
          type: "email",
          value: data.email || "",
          required: false,
          maxLength: 120,
          placeholder: "exemple@domaine.com",
          autocomplete: "email",
        })
      );

      fs.appendChild(
        createAttendeeInputField({
          id: "attendee_phone_" + idx,
          name: "attendee_phone_" + idx,
          label: "Téléphone (facultatif — par défaut celui de l'acheteur)",
          type: "tel",
          value: data.phone || "",
          required: false,
          maxLength: 30,
          placeholder: "+237 6XX XXX XXX",
          autocomplete: "tel",
        })
      );

      fs.appendChild(
        createAttendeeInputField({
          id: "attendee_org_" + idx,
          name: "attendee_org_" + idx,
          label: requiresOrg
            ? "Université / Établissement (facultatif — sinon celui de l'acheteur)"
            : "Entreprise, école ou organisation (facultatif)",
          orgLabelIndex: idx,
          type: "text",
          value: data.organization || "",
          required: false,
          maxLength: 120,
          placeholder: requiresOrg ? "Ex : Université de Douala" : "Ex : Nom de structure",
        })
      );

      fs.appendChild(
        createAttendeeInputField({
          id: "attendee_special_needs_" + idx,
          name: "attendee_special_needs_" + idx,
          label:
            "Besoins particuliers : mobilité réduite ou régime alimentaire (facultatif)",
          type: "text",
          value: data.special_needs || "",
          required: false,
          maxLength: 300,
          placeholder: "Ex : Accès fauteuil roulant, régime spécifique",
        })
      );

      additionalWrap.appendChild(fs);
    }
  }

  function updateSummaryPromoBanner(promoText, promoValid, promoMessage) {
    if (!summaryPromoWrap) return;
    summaryPromoWrap.innerHTML = "";
    if (!promoText || !promoMessage) return;

    var banner = document.createElement("div");
    banner.className = promoValid
      ? "px-3.5 py-2 rounded-xl text-xs font-medium bg-[#EAF3EE] text-[#2B6A4C] border border-[#BBD6C6]"
      : "px-3.5 py-2 rounded-xl text-xs font-medium bg-[#FBF4E4] text-[#85601A] border border-[#E3C58A]";
    banner.textContent = promoMessage;
    summaryPromoWrap.appendChild(banner);
  }

  function setSubmitButtonsState(disabled, text) {
    if (submitBtn) submitBtn.disabled = disabled;
    if (submitLabel) submitLabel.textContent = text;
    if (mobileSubmitBtn) mobileSubmitBtn.disabled = disabled;
    if (mobileSubmitLabel) mobileSubmitLabel.textContent = text;
  }

  function applyPricingData(data) {
    if (!data || !data.ok) return;
    var selected = getSelectedRadio();
    var catName =
      (selected ? selected.getAttribute("data-name") : "") ||
      data.category_code ||
      "";
    var totalStr = formatFcfa(data.total_amount_xaf);

    if (summaryLabel) {
      summaryLabel.textContent =
        "Total" + (catName ? " (" + catName + " × " + String(data.quantity) + ")" : "");
    }

    if (checkoutTotalAmount) {
      checkoutTotalAmount.textContent = totalStr;
      checkoutTotalAmount.setAttribute("data-total", totalStr);
    }
    if (mobileTotalAmount) {
      mobileTotalAmount.textContent = totalStr;
    }

    if (summaryDiscountRow && summaryDiscount) {
      if (data.discount_amount_xaf > 0) {
        summaryDiscountRow.style.display = "flex";
        summaryDiscount.textContent = "-" + formatFcfa(data.discount_amount_xaf);
      } else {
        summaryDiscountRow.style.display = "none";
      }
    }

    if (summaryFeeRow && summaryFee) {
      if (data.buyer_fee_xaf > 0) {
        summaryFeeRow.style.display = "flex";
        summaryFee.textContent = formatFcfa(data.buyer_fee_xaf);
      } else {
        summaryFeeRow.style.display = "none";
      }
    }

    var promoText = (promoInput ? promoInput.value : "").trim();
    if (promoFeedback) {
      if (!promoText) {
        promoFeedback.textContent = "";
        promoFeedback.className = "text-xs min-h-[1rem] text-[#56626E]";
      } else if (data.promo_message) {
        promoFeedback.textContent = data.promo_message;
        promoFeedback.className = data.promo_valid
          ? "text-xs min-h-[1rem] text-[#2B6A4C] font-semibold"
          : "text-xs min-h-[1rem] text-[#85601A] font-semibold";
      }
    }
    updateSummaryPromoBanner(promoText, data.promo_valid, data.promo_message);

    if (data.sold_out) {
      setSubmitButtonsState(true, "Complet pour le moment");
    } else if (data.total_amount_xaf === 0) {
      setSubmitButtonsState(false, "Valider ma réservation gratuite");
    } else {
      setSubmitButtonsState(false, "Payer " + totalStr);
    }
  }

  function refreshPricing() {
    var selected = getSelectedRadio();
    if (!selected) return;
    var catCode = selected.value;
    var qty = getSelectedQuantity();
    var promo = promoInput ? promoInput.value.trim().toUpperCase() : "";

    var url =
      endpoint +
      "?category=" +
      encodeURIComponent(catCode) +
      "&quantity=" +
      encodeURIComponent(String(qty)) +
      "&promo=" +
      encodeURIComponent(promo);

    if (typeof AbortController !== "undefined") {
      if (pricingAbortController) {
        pricingAbortController.abort();
      }
      pricingAbortController = new AbortController();
    }

    var fetchOpts = {
      method: "GET",
      headers: { Accept: "application/json" },
    };
    if (pricingAbortController) {
      fetchOpts.signal = pricingAbortController.signal;
    }

    fetch(url, fetchOpts)
      .then(function (resp) {
        if (!resp.ok) return null;
        return resp.json();
      })
      .then(function (json) {
        if (json) applyPricingData(json);
      })
      .catch(function () {
        // Ignore aborted or offline transient fetches
      });
  }

  function updateQty(delta) {
    if (!quantityInput || !qtyDisplay) return;
    var current = getSelectedQuantity();
    var next = Math.max(1, Math.min(5, current + delta));
    syncStepperButtons(next);
    if (next !== current) {
      quantityInput.value = String(next);
      qtyDisplay.textContent = String(next);
      renderAdditionalAttendees();
      refreshPricing();
    }
  }

  function showClientError(message, focusEl) {
    if (!clientErrorBox) return;
    clientErrorBox.textContent = message;
    clientErrorBox.removeAttribute("hidden");
    if (focusEl && typeof focusEl.focus === "function") {
      focusEl.focus();
    }
    clientErrorBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function clearClientError() {
    if (!clientErrorBox) return;
    clientErrorBox.textContent = "";
    clientErrorBox.setAttribute("hidden", "");
  }

  for (var r = 0; r < categoryRadios.length; r++) {
    categoryRadios[r].addEventListener("change", function () {
      syncCategoryCardStyles();
      refreshPricing();
    });
  }

  if (minusBtn) {
    minusBtn.addEventListener("click", function () {
      updateQty(-1);
    });
  }
  if (plusBtn) {
    plusBtn.addEventListener("click", function () {
      updateQty(1);
    });
  }

  if (togglePromoBtn && promoWrap) {
    togglePromoBtn.addEventListener("click", function () {
      togglePromoBtn.classList.add("hidden");
      promoWrap.classList.remove("hidden");
      if (promoInput) promoInput.focus();
    });
  }

  if (toggleSpecialBtn && specialWrap) {
    toggleSpecialBtn.addEventListener("click", function () {
      toggleSpecialBtn.classList.add("hidden");
      specialWrap.classList.remove("hidden");
      if (specialInput) specialInput.focus();
    });
  }

  if (applyPromoBtn) {
    applyPromoBtn.addEventListener("click", function () {
      if (promoInput) {
        promoInput.value = promoInput.value.trim().toUpperCase();
      }
      refreshPricing();
    });
  }

  if (promoInput) {
    promoInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        promoInput.value = promoInput.value.trim().toUpperCase();
        refreshPricing();
      }
    });
    promoInput.addEventListener("input", function () {
      clearTimeout(promoDebounceTimer);
      promoDebounceTimer = setTimeout(refreshPricing, 350);
    });
  }

  if (buyerPhoneInput) {
    buyerPhoneInput.addEventListener("blur", function () {
      var norm = normalizeCmPhone(buyerPhoneInput.value);
      if (norm) buyerPhoneInput.value = norm;
    });
  }

  var existingPhones = form.querySelectorAll('input[name^="attendee_phone_"]');
  for (var p = 0; p < existingPhones.length; p++) {
    (function (el) {
      el.addEventListener("blur", function () {
        var norm = normalizeCmPhone(el.value);
        if (norm) el.value = norm;
      });
    })(existingPhones[p]);
  }

  form.addEventListener("submit", function (e) {
    if (isSubmitting) {
      e.preventDefault();
      return;
    }
    clearClientError();

    var selected = getSelectedRadio();
    if (!selected || selected.disabled || selected.getAttribute("data-available") !== "1") {
      e.preventDefault();
      showClientError("Veuillez sélectionner une catégorie de billet disponible.", selected);
      return;
    }

    var fullNameEl = document.getElementById("buyer_full_name");
    var emailEl = document.getElementById("buyer_email");
    var phoneEl = document.getElementById("buyer_phone");

    if (!fullNameEl || !fullNameEl.value.trim()) {
      e.preventDefault();
      showClientError("Veuillez renseigner votre nom complet.", fullNameEl);
      return;
    }
    if (!emailEl || !isValidEmail(emailEl.value)) {
      e.preventDefault();
      showClientError("Veuillez renseigner une adresse e-mail valide.", emailEl);
      return;
    }
    if (!phoneEl || !isValidPhone(phoneEl.value)) {
      e.preventDefault();
      showClientError(
        "Veuillez saisir un numéro de téléphone valide (ex. 6XX XX XX XX ou +237 6XX XX XX XX).",
        phoneEl
      );
      return;
    }
    phoneEl.value = normalizeCmPhone(phoneEl.value);

    var requiresOrg = selected.getAttribute("data-requires-org") === "1";
    if (requiresOrg && buyerOrgInput && !buyerOrgInput.value.trim()) {
      e.preventDefault();
      showClientError(
        "Veuillez indiquer votre université ou établissement pour le Pass Université.",
        buyerOrgInput
      );
      return;
    }

    var qty = getSelectedQuantity();
    for (var idx = 2; idx <= qty; idx++) {
      var aFn = form.querySelector('[name="attendee_first_name_' + idx + '"]');
      var aLn = form.querySelector('[name="attendee_last_name_' + idx + '"]');
      var aEm = form.querySelector('[name="attendee_email_' + idx + '"]');
      var aPh = form.querySelector('[name="attendee_phone_' + idx + '"]');

      if (!aFn || !aFn.value.trim()) {
        e.preventDefault();
        showClientError(
          "Veuillez renseigner le prénom du titulaire du billet " + idx + ".",
          aFn
        );
        return;
      }
      if (!aLn || !aLn.value.trim()) {
        e.preventDefault();
        showClientError(
          "Veuillez renseigner le nom du titulaire du billet " + idx + ".",
          aLn
        );
        return;
      }
      if (aEm && aEm.value.trim() && !isValidEmail(aEm.value)) {
        e.preventDefault();
        showClientError(
          "L'adresse e-mail du titulaire du billet " + idx + " est invalide.",
          aEm
        );
        return;
      }
      if (aPh && aPh.value.trim()) {
        if (!isValidPhone(aPh.value)) {
          e.preventDefault();
          showClientError(
            "Le numéro de téléphone du titulaire du billet " + idx + " est invalide.",
            aPh
          );
          return;
        }
        aPh.value = normalizeCmPhone(aPh.value);
      }
    }

    if (!termsCheckbox || !termsCheckbox.checked) {
      e.preventDefault();
      showClientError(
        "Veuillez accepter les Conditions Générales de Vente (CGV) pour continuer.",
        termsCheckbox
      );
      return;
    }

    isSubmitting = true;
    if (submitBtn) submitBtn.setAttribute("aria-busy", "true");
    if (mobileSubmitBtn) mobileSubmitBtn.setAttribute("aria-busy", "true");
    if (submitLabel) submitLabel.textContent = "Réservation en cours...";
    if (mobileSubmitLabel) mobileSubmitLabel.textContent = "Réservation en cours...";
  });

  // Initial state sync on load
  syncCategoryCardStyles();
  syncStepperButtons(getSelectedQuantity());
  if (getSelectedQuantity() > 1 && additionalWrap && additionalWrap.children.length === 0) {
    renderAdditionalAttendees();
  }
})();
