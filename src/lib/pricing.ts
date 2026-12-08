/**
 * Pricing, promo validation, CinetPay fee calculation, and 75/15/10 revenue allocation.
 */
import type {
  AllocationBreakdown,
  PaymentChannel,
  PricingBreakdown,
  PromoCodeRecord,
  SiteConfigRecord,
  TicketCategoryRecord,
} from "../types";

export function validatePromoForCategory(
  promo: PromoCodeRecord,
  categoryId: number,
  allowedCategoryIds: number[],
  nowMs = Date.now()
): string | null {
  if (!promo.is_active) {
    return "Ce code promotionnel n'est pas actif.";
  }
  if (promo.valid_from !== null && nowMs < promo.valid_from) {
    return "Ce code promotionnel n'est pas encore ouvert.";
  }
  if (promo.valid_until !== null && nowMs > promo.valid_until) {
    return "Ce code promotionnel a expiré.";
  }
  if (promo.max_uses > 0 && promo.used_count >= promo.max_uses) {
    return "Le quota d'utilisation de ce code promotionnel est atteint.";
  }
  if (allowedCategoryIds.length > 0 && !allowedCategoryIds.includes(categoryId)) {
    return "Ce code promotionnel ne s'applique pas à cette catégorie de billet.";
  }
  return null;
}

export function calculateOrderPricing(params: {
  category: Pick<TicketCategoryRecord, "price_xaf">;
  quantity: number;
  promo?: PromoCodeRecord | null;
  config: Pick<SiteConfigRecord, "absorb_cinetpay_fees" | "cinetpay_momo_fee_rate">;
}): PricingBreakdown {
  const unitPrice = Math.max(0, Math.round(params.category.price_xaf));
  const quantity = Math.max(1, Math.min(10, Math.round(params.quantity)));
  const gross = unitPrice * quantity;

  let discount = 0;
  if (params.promo && gross > 0 && params.promo.discount_value > 0) {
    if (params.promo.discount_type === "PERCENT") {
      const pct = Math.min(100, Math.max(0, params.promo.discount_value));
      discount = Math.floor((gross * pct) / 100);
    } else {
      discount = Math.round(params.promo.discount_value);
    }
    discount = Math.min(gross, Math.max(0, discount));
  }

  const subtotal = Math.max(0, gross - discount);
  const absorbFees = Boolean(params.config.absorb_cinetpay_fees);
  const buyerFee =
    !absorbFees && subtotal > 0
      ? Math.round(subtotal * params.config.cinetpay_momo_fee_rate)
      : 0;
  const total = subtotal + buyerFee;

  return {
    unit_price_xaf: unitPrice,
    quantity,
    gross_amount_xaf: gross,
    discount_amount_xaf: discount,
    subtotal_xaf: subtotal,
    buyer_fee_xaf: buyerFee,
    total_amount_xaf: total,
    absorb_fees: absorbFees,
    promo_code: params.promo ? params.promo.code : null,
  };
}

/**
 * Transparent 75% / 15% / 10% allocation on net collected ticketing revenue:
 * - 75% Caisse AJIR Cameroun
 * - 15% Prime du comité d'organisation
 * - 10% Dons à l'orphelinat
 */
export function computeAllocation751510(netAmountXaf: number): AllocationBreakdown {
  const net = Math.max(0, Math.round(netAmountXaf));
  const caisse = Math.round(net * 0.75);
  const comite = Math.round(net * 0.15);
  const orphelinat = Math.max(0, net - caisse - comite);
  return {
    net_amount_xaf: net,
    caisse_xaf: caisse,
    comite_xaf: comite,
    orphelinat_xaf: orphelinat,
  };
}

export function inferPaymentChannel(rawMethod: string | null | undefined): PaymentChannel {
  const val = (rawMethod ?? "").toUpperCase();
  if (val.includes("MTN") || val.includes("MOMO")) return "MOMO_MTN";
  if (val.includes("OM") || val.includes("ORANGE")) return "ORANGE_MONEY";
  if (val.includes("VISA") || val.includes("MASTER") || val.includes("CARD")) return "CARD";
  if (val.includes("EU") || val.includes("EXPRESS")) return "EXPRESS_UNION";
  return "UNKNOWN";
}

export function computeEstimatedFee(
  amountXaf: number,
  channel: PaymentChannel,
  config: Pick<SiteConfigRecord, "cinetpay_momo_fee_rate" | "cinetpay_card_fee_rate">
): number {
  const rate = channel === "CARD" ? config.cinetpay_card_fee_rate : config.cinetpay_momo_fee_rate;
  return Math.max(0, Math.round(Math.max(0, amountXaf) * rate));
}
