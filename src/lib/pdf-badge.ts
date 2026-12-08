/**
 * Edge-safe PDF generator (Cloudflare Workers / workerd) for:
 * 1) Nominative A6 Recto/Verso e-tickets with vector QR code (zero canvas)
 * 2) A4 portrait Emergency Master List with strict 62 pt margins
 */
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";
import { EVENT_META } from "../data/event";
import { SUBTYPE_LABELS, TICKET_STATUS_LABELS } from "./db";
import { formatDoualaDateTime, sanitizePdfText } from "./format";
import type { TicketCategoryCode, TicketWithCategory } from "../types";

const A6_WIDTH = 297.64;
const A6_HEIGHT = 419.53;
const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const A4_MARGIN = 62;

const COLOR_NIGHT = rgb(14 / 255, 36 / 255, 54 / 255); // #0E2436
const COLOR_BLUE = rgb(20 / 255, 50 / 255, 74 / 255); // #14324A
const COLOR_GOLD = rgb(184 / 255, 134 / 255, 43 / 255); // #B8862B
const COLOR_GOLD_LIGHT = rgb(227 / 255, 197 / 255, 138 / 255); // #E3C58A
const COLOR_SAND = rgb(246 / 255, 241 / 255, 231 / 255); // #F6F1E7
const COLOR_SAND_BORDER = rgb(226 / 255, 218 / 255, 203 / 255); // #E2DACB
const COLOR_FOREST = rgb(43 / 255, 106 / 255, 76 / 255); // #2B6A4C
const COLOR_SLATE = rgb(74 / 255, 85 / 255, 104 / 255); // #4A5568
const COLOR_INK = rgb(30 / 255, 41 / 255, 59 / 255); // #1E293B
const COLOR_WHITE = rgb(1, 1, 1);

interface FontBundle {
  serifBold: PDFFont;
  serifRegular: PDFFont;
  sansRegular: PDFFont;
  sansSemiBold: PDFFont;
  isStandardFallback: boolean;
}

const FONT_URLS = {
  loraBold: "https://assets.local/fonts/Lora-Bold.ttf",
  loraRegular: "https://assets.local/fonts/Lora-Regular.ttf",
  sansRegular: "https://assets.local/fonts/SourceSans3-Regular.ttf",
  sansSemiBold: "https://assets.local/fonts/SourceSans3-SemiBold.ttf",
} as const;

async function fetchAssetBytes(assets: Fetcher, url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await assets.fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return buf.byteLength > 0 ? buf : null;
  } catch {
    return null;
  }
}

async function loadFonts(doc: PDFDocument, assets?: Fetcher): Promise<FontBundle> {
  if (assets) {
    try {
      const [loraBoldBytes, loraRegBytes, sansRegBytes, sansSemiBytes] = await Promise.all([
        fetchAssetBytes(assets, FONT_URLS.loraBold),
        fetchAssetBytes(assets, FONT_URLS.loraRegular),
        fetchAssetBytes(assets, FONT_URLS.sansRegular),
        fetchAssetBytes(assets, FONT_URLS.sansSemiBold),
      ]);

      if (loraBoldBytes && loraRegBytes && sansRegBytes && sansSemiBytes) {
        doc.registerFontkit(fontkit as unknown as Parameters<PDFDocument["registerFontkit"]>[0]);
        const [serifBold, serifRegular, sansRegular, sansSemiBold] = await Promise.all([
          doc.embedFont(loraBoldBytes, { subset: false }),
          doc.embedFont(loraRegBytes, { subset: false }),
          doc.embedFont(sansRegBytes, { subset: false }),
          doc.embedFont(sansSemiBytes, { subset: false }),
        ]);
        return {
          serifBold,
          serifRegular,
          sansRegular,
          sansSemiBold,
          isStandardFallback: false,
        };
      }
    } catch {
      // Fallback cleanly to StandardFonts below.
    }
  }

  const [serifBold, serifRegular, sansRegular, sansSemiBold] = await Promise.all([
    doc.embedFont(StandardFonts.TimesRomanBold),
    doc.embedFont(StandardFonts.TimesRoman),
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
  ]);
  return {
    serifBold,
    serifRegular,
    sansRegular,
    sansSemiBold,
    isStandardFallback: true,
  };
}

async function tryEmbedPng(
  doc: PDFDocument,
  assets: Fetcher | undefined,
  url: string
): Promise<PDFImage | null> {
  if (!assets) return null;
  const bytes = await fetchAssetBytes(assets, url);
  if (!bytes) return null;
  try {
    return await doc.embedPng(bytes);
  } catch {
    return null;
  }
}

function pdfSafe(text: string | null | undefined, fonts: FontBundle): string {
  const cleaned = sanitizePdfText(text)
    .replace(/\u0153/g, "oe")
    .replace(/\u0152/g, "OE")
    .replace(/\u20AC/g, "EUR")
    .replace(/\u2026/g, "...")
    .replace(/\u2022/g, "-")
    .replace(/\u2192/g, "->");

  if (!fonts.isStandardFallback) {
    return cleaned.replace(/[^\u0020-\uFFFF]/g, "");
  }
  // WinAnsi / Latin-1 safety net when StandardFonts fallback is active.
  return cleaned.replace(/[^\u0020-\u00FF]/g, "");
}

function wrapText(
  rawText: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
  fonts: FontBundle
): string[] {
  const text = pdfSafe(rawText, fonts);
  if (!text) return [];
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = "";
    }

    if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
      current = word;
    } else {
      // Split single oversized token safely
      let chunk = "";
      for (const ch of word) {
        if (font.widthOfTextAtSize(chunk + ch, fontSize) <= maxWidth) {
          chunk += ch;
        } else {
          if (chunk) lines.push(chunk);
          chunk = ch;
        }
      }
      current = chunk;
    }
  }

  if (current) lines.push(current);
  return lines;
}

function truncateLine(
  rawText: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
  fonts: FontBundle
): string {
  const text = pdfSafe(rawText, fonts);
  if (!text) return "";
  if (font.widthOfTextAtSize(text, fontSize) <= maxWidth) return text;
  const suffix = "...";
  let out = text;
  while (out.length > 1 && font.widthOfTextAtSize(`${out}${suffix}`, fontSize) > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}${suffix}`;
}

function drawCenteredText(
  page: PDFPage,
  rawText: string,
  centerX: number,
  y: number,
  font: PDFFont,
  fontSize: number,
  color: ReturnType<typeof rgb>,
  fonts: FontBundle
): void {
  const text = pdfSafe(rawText, fonts);
  if (!text) return;
  const w = font.widthOfTextAtSize(text, fontSize);
  page.drawText(text, {
    x: centerX - w / 2,
    y,
    size: fontSize,
    font,
    color,
  });
}

function drawVectorQrCode(
  page: PDFPage,
  qrUrl: string,
  cardX: number,
  cardY: number,
  cardSize: number
): void {
  page.drawRectangle({
    x: cardX,
    y: cardY,
    width: cardSize,
    height: cardSize,
    color: COLOR_WHITE,
    borderColor: COLOR_SAND_BORDER,
    borderWidth: 0.75,
  });

  const qr = QRCode.create(qrUrl, { errorCorrectionLevel: "M" });
  const count = qr.modules.size;
  const pad = Math.max(4, (cardSize - 76) / 2);
  const matrixSize = cardSize - 2 * pad;
  const moduleSize = matrixSize / count;
  const drawSize = moduleSize + 0.04;

  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.modules.get(row, col)) {
        page.drawRectangle({
          x: cardX + pad + col * moduleSize,
          y: cardY + pad + (count - 1 - row) * moduleSize,
          width: drawSize,
          height: drawSize,
          color: COLOR_NIGHT,
        });
      }
    }
  }
}

function getCategoryBadgeStyle(code: TicketCategoryCode): {
  bg: ReturnType<typeof rgb>;
  text: ReturnType<typeof rgb>;
  border?: ReturnType<typeof rgb>;
} {
  switch (code) {
    case "UNIVERSITE":
      return { bg: COLOR_BLUE, text: COLOR_WHITE };
    case "GRAND_PUBLIC":
      return { bg: COLOR_FOREST, text: COLOR_WHITE };
    case "ENTREPRISE_CADRE":
      return { bg: COLOR_NIGHT, text: COLOR_GOLD_LIGHT };
    case "NON_PAYANT":
      return { bg: COLOR_SAND, text: COLOR_BLUE, border: COLOR_SAND_BORDER };
  }
}

function drawTicketRecto(
  page: PDFPage,
  ticket: TicketWithCategory,
  siteBaseUrl: string,
  fonts: FontBundle,
  brandLogoDark: PDFImage | null
): void {
  const margin = 18;
  const contentWidth = A6_WIDTH - margin * 2;
  const headerHeight = 84;
  const headerBottomY = A6_HEIGHT - headerHeight;

  // Header band (#0E2436)
  page.drawRectangle({
    x: 0,
    y: headerBottomY,
    width: A6_WIDTH,
    height: headerHeight,
    color: COLOR_NIGHT,
  });

  // Up to 3 fine gold concentric arcs in top-right corner
  const arcCenterX = A6_WIDTH - 10;
  const arcCenterY = A6_HEIGHT - 10;
  for (const radius of [22, 38, 54]) {
    page.drawCircle({
      x: arcCenterX,
      y: arcCenterY,
      size: radius,
      borderColor: radius === 38 ? COLOR_GOLD : COLOR_GOLD_LIGHT,
      borderWidth: 0.65,
      borderOpacity: 0.38,
    });
  }

  // Mask body below header cleanly so arcs never bleed below the header
  page.drawRectangle({
    x: 0,
    y: 0,
    width: A6_WIDTH,
    height: headerBottomY,
    color: COLOR_WHITE,
  });

  // Gold dividing line under header
  page.drawRectangle({
    x: 0,
    y: headerBottomY,
    width: A6_WIDTH,
    height: 1.8,
    color: COLOR_GOLD,
  });

  // Official AJIR wordmark (embedded PNG when ASSETS available, vector fallback matching horizontal lockup)
  if (brandLogoDark) {
    const logoH = 18;
    const logoW = (brandLogoDark.width / brandLogoDark.height) * logoH;
    page.drawImage(brandLogoDark, {
      x: margin,
      y: A6_HEIGHT - 34,
      width: logoW,
      height: logoH,
    });
    page.drawText(pdfSafe("CAMEROUN", fonts), {
      x: margin + logoW + 6,
      y: A6_HEIGHT - 27,
      size: 7.5,
      font: fonts.sansSemiBold,
      color: COLOR_GOLD_LIGHT,
    });
  } else {
    page.drawText(pdfSafe("AJIR", fonts), {
      x: margin,
      y: A6_HEIGHT - 30,
      size: 17,
      font: fonts.serifBold,
      color: COLOR_WHITE,
    });
    const sunX = margin + 52;
    const sunY = A6_HEIGHT - 30;
    page.drawCircle({
      x: sunX,
      y: sunY,
      size: 6.5,
      color: COLOR_GOLD_LIGHT,
    });
    page.drawRectangle({
      x: sunX - 8,
      y: sunY - 8,
      width: 16,
      height: 8,
      color: COLOR_NIGHT,
    });
    page.drawText(pdfSafe("CAMEROUN", fonts), {
      x: margin + 64,
      y: A6_HEIGHT - 28,
      size: 7.5,
      font: fonts.sansSemiBold,
      color: COLOR_GOLD_LIGHT,
    });
  }

  page.drawText(pdfSafe("CONFERENCE INAUGURALE · 27 FEVRIER 2027", fonts), {
    x: margin,
    y: A6_HEIGHT - 53,
    size: 7.5,
    font: fonts.sansSemiBold,
    color: COLOR_GOLD_LIGHT,
  });
  page.drawText(pdfSafe(`${EVENT_META.hours} · ${EVENT_META.venueDetail}`, fonts), {
    x: margin,
    y: A6_HEIGHT - 67,
    size: 7.5,
    font: fonts.sansRegular,
    color: COLOR_WHITE,
  });

  // Category badge & ticket code row
  const badgeLabelRaw =
    ticket.sub_type !== "STANDARD" ? SUBTYPE_LABELS[ticket.sub_type] : ticket.category_name;
  const badgeText = truncateLine(badgeLabelRaw, fonts.sansSemiBold, 7.5, 145, fonts);
  const badgeWidth = fonts.sansSemiBold.widthOfTextAtSize(badgeText, 7.5) + 14;
  const badgeStyle = getCategoryBadgeStyle(ticket.category_code);

  page.drawRectangle({
    x: margin,
    y: 309,
    width: badgeWidth,
    height: 16,
    color: badgeStyle.bg,
    borderColor: badgeStyle.border,
    borderWidth: badgeStyle.border ? 0.75 : 0,
  });
  page.drawText(badgeText, {
    x: margin + 7,
    y: 314,
    size: 7.5,
    font: fonts.sansSemiBold,
    color: badgeStyle.text,
  });

  const codeText = pdfSafe(ticket.ticket_code, fonts);
  const codeWidth = fonts.sansSemiBold.widthOfTextAtSize(codeText, 10);
  page.drawText(codeText, {
    x: A6_WIDTH - margin - codeWidth,
    y: 313,
    size: 10,
    font: fonts.sansSemiBold,
    color: COLOR_BLUE,
  });

  // Holder identity
  page.drawText(pdfSafe("TITULAIRE DU BILLET", fonts), {
    x: margin,
    y: 292,
    size: 6.5,
    font: fonts.sansSemiBold,
    color: COLOR_GOLD,
  });

  const fullNameRaw = `${ticket.holder_first_name} ${ticket.holder_last_name}`.trim();
  const nameSize = fullNameRaw.length > 26 ? 11.5 : 13.5;
  const nameLines = wrapText(fullNameRaw, fonts.serifBold, nameSize, contentWidth, fonts).slice(0, 2);
  let cursorY = 276;
  for (const line of nameLines) {
    page.drawText(line, {
      x: margin,
      y: cursorY,
      size: nameSize,
      font: fonts.serifBold,
      color: COLOR_NIGHT,
    });
    cursorY -= 14;
  }

  if (ticket.holder_organization?.trim()) {
    const orgLine = truncateLine(ticket.holder_organization, fonts.sansRegular, 8.5, contentWidth, fonts);
    page.drawText(orgLine, {
      x: margin,
      y: cursorY + 1,
      size: 8.5,
      font: fonts.sansRegular,
      color: COLOR_SLATE,
    });
    cursorY -= 11;
  }

  // Short gold accent rule
  page.drawRectangle({
    x: margin,
    y: Math.min(cursorY + 3, 244),
    width: 34,
    height: 1.5,
    color: COLOR_GOLD,
  });

  // Sand details box (#F6F1E7, zero thick left border)
  const sandBoxTop = 236;
  const hasNeeds = Boolean(ticket.special_needs?.trim());
  const sandBoxHeight = hasNeeds ? 72 : 62;
  const sandBoxY = sandBoxTop - sandBoxHeight;

  page.drawRectangle({
    x: margin,
    y: sandBoxY,
    width: contentWidth,
    height: sandBoxHeight,
    color: COLOR_SAND,
    borderColor: COLOR_SAND_BORDER,
    borderWidth: 0.75,
  });

  page.drawText(pdfSafe("DATE ET HORAIRES", fonts), {
    x: margin + 10,
    y: sandBoxTop - 13,
    size: 6,
    font: fonts.sansSemiBold,
    color: COLOR_SLATE,
  });
  page.drawText(pdfSafe(`${EVENT_META.date} · ${EVENT_META.hours}`, fonts), {
    x: margin + 10,
    y: sandBoxTop - 23,
    size: 8,
    font: fonts.sansSemiBold,
    color: COLOR_NIGHT,
  });

  page.drawText(pdfSafe("LIEU", fonts), {
    x: margin + 10,
    y: sandBoxTop - 36,
    size: 6,
    font: fonts.sansSemiBold,
    color: COLOR_SLATE,
  });
  page.drawText(truncateLine(EVENT_META.venueDetail, fonts.sansSemiBold, 8, contentWidth - 20, fonts), {
    x: margin + 10,
    y: sandBoxTop - 46,
    size: 8,
    font: fonts.sansSemiBold,
    color: COLOR_NIGHT,
  });

  if (hasNeeds) {
    const needsText = truncateLine(
      `Besoins particuliers : ${ticket.special_needs}`,
      fonts.sansRegular,
      7,
      contentWidth - 20,
      fonts
    );
    page.drawText(needsText, {
      x: margin + 10,
      y: sandBoxY + 8,
      size: 7,
      font: fonts.sansRegular,
      color: COLOR_BLUE,
    });
  } else if (ticket.order_reference) {
    page.drawText(pdfSafe(`Commande : ${ticket.order_reference} · Entree unique nominative`, fonts), {
      x: margin + 10,
      y: sandBoxY + 7,
      size: 6.5,
      font: fonts.sansRegular,
      color: COLOR_SLATE,
    });
  }

  // Vector QR Code (>= 74 pt matrix inside 88 pt white card)
  const qrCardSize = 88;
  const qrCardX = (A6_WIDTH - qrCardSize) / 2;
  const qrCardY = 62;
  const cleanBase = siteBaseUrl.replace(/\/+$/, "");
  const qrUrl = `${cleanBase}/billets/pass/${ticket.ticket_code}/?sig=${ticket.qr_signature}`;
  drawVectorQrCode(page, qrUrl, qrCardX, qrCardY, qrCardSize);

  drawCenteredText(
    page,
    `Controle d'acces numerique · ${ticket.ticket_code}`,
    A6_WIDTH / 2,
    49,
    fonts.sansSemiBold,
    7.2,
    COLOR_BLUE,
    fonts
  );

  // Footer with single French signature
  page.drawRectangle({
    x: margin,
    y: 35,
    width: contentWidth,
    height: 0.6,
    color: COLOR_SAND_BORDER,
  });
  drawCenteredText(
    page,
    EVENT_META.signatureFr,
    A6_WIDTH / 2,
    20,
    fonts.serifBold,
    9,
    COLOR_NIGHT,
    fonts
  );
  drawCenteredText(
    page,
    "E-billet officiel · Presentez ce code QR a l'entree (Salle Hiali)",
    A6_WIDTH / 2,
    9,
    fonts.sansRegular,
    6.2,
    COLOR_SLATE,
    fonts
  );
}

function drawTicketVerso(
  page: PDFPage,
  ticket: TicketWithCategory,
  support: { email: string; phone: string },
  fonts: FontBundle,
  partnerLogos: { cud: PDFImage | null; krystal: PDFImage | null }
): void {
  const margin = 18;
  const contentWidth = A6_WIDTH - margin * 2;

  // Top bar
  page.drawRectangle({
    x: 0,
    y: A6_HEIGHT - 36,
    width: A6_WIDTH,
    height: 36,
    color: COLOR_BLUE,
  });
  page.drawRectangle({
    x: 0,
    y: A6_HEIGHT - 36,
    width: A6_WIDTH,
    height: 1.5,
    color: COLOR_GOLD,
  });

  page.drawText(pdfSafe("CONSIGNES D'ACCUEIL JOUR J", fonts), {
    x: margin,
    y: A6_HEIGHT - 22,
    size: 8.5,
    font: fonts.sansSemiBold,
    color: COLOR_GOLD_LIGHT,
  });
  const codeRight = pdfSafe(ticket.ticket_code, fonts);
  page.drawText(codeRight, {
    x: A6_WIDTH - margin - fonts.sansSemiBold.widthOfTextAtSize(codeRight, 7.5),
    y: A6_HEIGHT - 22,
    size: 7.5,
    font: fonts.sansSemiBold,
    color: COLOR_WHITE,
  });

  const guidelines = [
    "1. Accueil et ouverture des bornes a 08h30. Demarrage de la conference a 09h00 precises en Salle Hiali.",
    "2. Presentez ce billet (imprime ou sur ecran lumineux) a la file correspondant a votre categorie.",
    "3. Une piece d'identite officielle peut etre demandee. Carte d'etudiant requise pour le Pass Universite.",
    "4. Billet nominatif et a entree unique : une fois scanne, le code QR ne peut plus etre reutilise.",
    "5. Tenue professionnelle soignee attendue. Prevoyez un carnet et un stylo pour les ateliers.",
  ];

  let y = A6_HEIGHT - 56;
  for (const item of guidelines) {
    const lines = wrapText(item, fonts.sansRegular, 7.6, contentWidth, fonts);
    for (const line of lines) {
      page.drawText(line, {
        x: margin,
        y,
        size: 7.6,
        font: fonts.sansRegular,
        color: COLOR_INK,
      });
      y -= 10.5;
    }
    y -= 4;
  }

  // Partner logos box (#F6F1E7, uniform thin border)
  const partnerBoxY = 148;
  const partnerBoxH = 54;
  page.drawRectangle({
    x: margin,
    y: partnerBoxY,
    width: contentWidth,
    height: partnerBoxH,
    color: COLOR_SAND,
    borderColor: COLOR_SAND_BORDER,
    borderWidth: 0.75,
  });
  drawCenteredText(
    page,
    "APPUI INSTITUTIONNEL ET LIEU OFFICIEL",
    A6_WIDTH / 2,
    partnerBoxY + partnerBoxH - 12,
    fonts.sansSemiBold,
    6.2,
    COLOR_SLATE,
    fonts
  );

  const logoAreaY = partnerBoxY + 8;
  const maxLogoW = 92;
  const maxLogoH = 26;
  if (partnerLogos.cud || partnerLogos.krystal) {
    const drawScaled = (img: PDFImage, slotCenterX: number): void => {
      const dims = img.scale(1);
      const ratio = Math.min(maxLogoW / dims.width, maxLogoH / dims.height, 1);
      const w = dims.width * ratio;
      const h = dims.height * ratio;
      page.drawImage(img, {
        x: slotCenterX - w / 2,
        y: logoAreaY + (maxLogoH - h) / 2,
        width: w,
        height: h,
      });
    };

    if (partnerLogos.cud && partnerLogos.krystal) {
      drawScaled(partnerLogos.cud, margin + contentWidth * 0.28);
      drawScaled(partnerLogos.krystal, margin + contentWidth * 0.72);
    } else if (partnerLogos.cud) {
      drawScaled(partnerLogos.cud, A6_WIDTH / 2);
    } else if (partnerLogos.krystal) {
      drawScaled(partnerLogos.krystal, A6_WIDTH / 2);
    }
  } else {
    drawCenteredText(
      page,
      "Communaute Urbaine de Douala (CUD)  ·  Krystal Palace Douala",
      A6_WIDTH / 2,
      partnerBoxY + 18,
      fonts.sansSemiBold,
      7.4,
      COLOR_BLUE,
      fonts
    );
  }

  // Support block
  page.drawText(pdfSafe("ASSISTANCE PARTICIPANTS", fonts), {
    x: margin,
    y: 128,
    size: 6.5,
    font: fonts.sansSemiBold,
    color: COLOR_GOLD,
  });
  page.drawText(truncateLine(`E-mail : ${support.email}`, fonts.sansRegular, 7.8, contentWidth, fonts), {
    x: margin,
    y: 115,
    size: 7.8,
    font: fonts.sansRegular,
    color: COLOR_NIGHT,
  });
  page.drawText(truncateLine(`Telephone : ${support.phone}`, fonts.sansRegular, 7.8, contentWidth, fonts), {
    x: margin,
    y: 103,
    size: 7.8,
    font: fonts.sansRegular,
    color: COLOR_NIGHT,
  });

  // Founding principle box
  const principleBoxY = 44;
  const principleBoxH = 44;
  page.drawRectangle({
    x: margin,
    y: principleBoxY,
    width: contentWidth,
    height: principleBoxH,
    color: COLOR_SAND,
    borderColor: COLOR_SAND_BORDER,
    borderWidth: 0.75,
  });

  const principleLines = wrapText(
    EVENT_META.principle,
    fonts.serifRegular,
    7.4,
    contentWidth - 16,
    fonts
  ).slice(0, 3);
  let py = principleBoxY + principleBoxH - 14;
  for (const line of principleLines) {
    drawCenteredText(page, line, A6_WIDTH / 2, py, fonts.serifRegular, 7.4, COLOR_BLUE, fonts);
    py -= 10.5;
  }

  // Footer
  drawCenteredText(
    page,
    EVENT_META.signatureFr,
    A6_WIDTH / 2,
    18,
    fonts.serifBold,
    8.8,
    COLOR_NIGHT,
    fonts
  );
  drawCenteredText(
    page,
    "AJIR Cameroun · Page Verso",
    A6_WIDTH / 2,
    8,
    fonts.sansRegular,
    6.2,
    COLOR_SLATE,
    fonts
  );
}

export async function buildTicketsPdf(
  tickets: TicketWithCategory[],
  siteBaseUrl: string,
  support: { email: string; phone: string },
  assets?: Fetcher
): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDFDocument.create();
  doc.setTitle("E-billets AJIR Cameroun 2027");
  doc.setAuthor("AJIR Cameroun");

  const fonts = await loadFonts(doc, assets);
  const [cudLogo, krystalLogo, brandLogoDark] = await Promise.all([
    tryEmbedPng(doc, assets, "https://assets.local/img/partners/cud.png"),
    tryEmbedPng(doc, assets, "https://assets.local/img/partners/krystal-palace.png"),
    tryEmbedPng(doc, assets, "https://assets.local/img/brand/ajir-logo-dark.png"),
  ]);

  if (tickets.length === 0) {
    const emptyPage = doc.addPage([A6_WIDTH, A6_HEIGHT]);
    drawCenteredText(
      emptyPage,
      "Aucun billet disponible.",
      A6_WIDTH / 2,
      A6_HEIGHT / 2,
      fonts.sansRegular,
      10,
      COLOR_SLATE,
      fonts
    );
  } else {
    for (const ticket of tickets) {
      const recto = doc.addPage([A6_WIDTH, A6_HEIGHT]);
      drawTicketRecto(recto, ticket, siteBaseUrl, fonts, brandLogoDark);

      const verso = doc.addPage([A6_WIDTH, A6_HEIGHT]);
      drawTicketVerso(verso, ticket, support, fonts, {
        cud: cudLogo,
        krystal: krystalLogo,
      });
    }
  }

  const saved = await doc.save();
  return new Uint8Array(saved);
}

export async function buildEmergencyMasterListPdf(
  tickets: TicketWithCategory[],
  assets?: Fetcher
): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDFDocument.create();
  doc.setTitle("AJIR Cameroun — Liste de secours officielle (Base 400)");
  doc.setAuthor("AJIR Cameroun");

  const fonts = await loadFonts(doc, assets);
  const usableWidth = A4_WIDTH - A4_MARGIN * 2; // 471.28 pt
  const topY = A4_HEIGHT - A4_MARGIN; // 779.89 pt
  const bottomY = A4_MARGIN; // 62 pt

  const generatedLabel = formatDoualaDateTime(Date.now());
  const activeCount = tickets.filter((t) => t.status !== "CANCELLED").length;

  const colWidths = {
    num: 26,
    code: 72,
    holder: 128,
    categoryOrg: 118,
    statusNeeds: 79.28,
    checkin: 48,
  };

  const colX = {
    num: A4_MARGIN,
    code: A4_MARGIN + colWidths.num,
    holder: A4_MARGIN + colWidths.num + colWidths.code,
    categoryOrg: A4_MARGIN + colWidths.num + colWidths.code + colWidths.holder,
    statusNeeds:
      A4_MARGIN + colWidths.num + colWidths.code + colWidths.holder + colWidths.categoryOrg,
    checkin:
      A4_MARGIN +
      colWidths.num +
      colWidths.code +
      colWidths.holder +
      colWidths.categoryOrg +
      colWidths.statusNeeds,
  };

  const headerBlockHeight = 46;
  const tableHeaderHeight = 20;
  const rowHeight = 24;
  const footerReservedHeight = 22;

  const drawPageChrome = (page: PDFPage): number => {
    // Header block inside strict 62 pt margins
    page.drawRectangle({
      x: A4_MARGIN,
      y: topY - headerBlockHeight,
      width: usableWidth,
      height: headerBlockHeight,
      color: COLOR_BLUE,
    });
    page.drawRectangle({
      x: A4_MARGIN,
      y: topY - headerBlockHeight,
      width: usableWidth,
      height: 1.8,
      color: COLOR_GOLD,
    });

    page.drawText(pdfSafe("AJIR CAMEROUN — LISTE DE SECOURS OFFICIELLE (BASE 400)", fonts), {
      x: A4_MARGIN + 12,
      y: topY - 19,
      size: 10.5,
      font: fonts.serifBold,
      color: COLOR_WHITE,
    });

    page.drawText(
      pdfSafe(
        `Generee le ${generatedLabel} (Douala) · Actifs : ${activeCount} / ${tickets.length} billets`,
        fonts
      ),
      {
        x: A4_MARGIN + 12,
        y: topY - 35,
        size: 7.5,
        font: fonts.sansRegular,
        color: COLOR_GOLD_LIGHT,
      }
    );

    const tableHeaderY = topY - headerBlockHeight - 8 - tableHeaderHeight;
    page.drawRectangle({
      x: A4_MARGIN,
      y: tableHeaderY,
      width: usableWidth,
      height: tableHeaderHeight,
      color: COLOR_SAND,
      borderColor: COLOR_SAND_BORDER,
      borderWidth: 0.75,
    });

    const thTextY = tableHeaderY + 7;
    const headers: Array<[string, number]> = [
      ["#", colX.num + 5],
      ["Code", colX.code + 5],
      ["Titulaire", colX.holder + 5],
      ["Categorie / Organisation", colX.categoryOrg + 5],
      ["Statut / Besoins", colX.statusNeeds + 5],
      ["Emargement", colX.checkin + 4],
    ];
    for (const [label, xPos] of headers) {
      page.drawText(pdfSafe(label, fonts), {
        x: xPos,
        y: thTextY,
        size: 7.2,
        font: fonts.sansSemiBold,
        color: COLOR_NIGHT,
      });
    }

    return tableHeaderY;
  };

  const pages: PDFPage[] = [];
  let currentPage = doc.addPage([A4_WIDTH, A4_HEIGHT]);
  pages.push(currentPage);
  let cursorY = drawPageChrome(currentPage);

  if (tickets.length === 0) {
    currentPage.drawRectangle({
      x: A4_MARGIN,
      y: cursorY - 28,
      width: usableWidth,
      height: 28,
      color: COLOR_WHITE,
      borderColor: COLOR_SAND_BORDER,
      borderWidth: 0.6,
    });
    drawCenteredText(
      currentPage,
      "Aucun billet enregistre pour le moment.",
      A4_WIDTH / 2,
      cursorY - 17,
      fonts.sansRegular,
      8.5,
      COLOR_SLATE,
      fonts
    );
  } else {
    tickets.forEach((ticket, index) => {
      if (cursorY - rowHeight < bottomY + footerReservedHeight) {
        currentPage = doc.addPage([A4_WIDTH, A4_HEIGHT]);
        pages.push(currentPage);
        cursorY = drawPageChrome(currentPage);
      }

      const rowBottomY = cursorY - rowHeight;
      const isAlt = index % 2 === 1;
      currentPage.drawRectangle({
        x: A4_MARGIN,
        y: rowBottomY,
        width: usableWidth,
        height: rowHeight,
        color: isAlt ? COLOR_SAND : COLOR_WHITE,
        borderColor: COLOR_SAND_BORDER,
        borderWidth: 0.5,
      });

      const line1Y = cursorY - 10;
      const line2Y = cursorY - 19;

      // #
      currentPage.drawText(String(index + 1), {
        x: colX.num + 5,
        y: line1Y,
        size: 7.2,
        font: fonts.sansRegular,
        color: COLOR_SLATE,
      });

      // Code
      currentPage.drawText(truncateLine(ticket.ticket_code, fonts.sansSemiBold, 7.2, colWidths.code - 8, fonts), {
        x: colX.code + 5,
        y: line1Y,
        size: 7.2,
        font: fonts.sansSemiBold,
        color: COLOR_BLUE,
      });
      if (ticket.order_reference) {
        currentPage.drawText(
          truncateLine(ticket.order_reference, fonts.sansRegular, 6.2, colWidths.code - 8, fonts),
          {
            x: colX.code + 5,
            y: line2Y,
            size: 6.2,
            font: fonts.sansRegular,
            color: COLOR_SLATE,
          }
        );
      }

      // Titulaire
      const holderName = `${ticket.holder_first_name} ${ticket.holder_last_name}`.trim();
      currentPage.drawText(truncateLine(holderName, fonts.sansSemiBold, 7.4, colWidths.holder - 8, fonts), {
        x: colX.holder + 5,
        y: line1Y,
        size: 7.4,
        font: fonts.sansSemiBold,
        color: COLOR_NIGHT,
      });
      const contactLine = ticket.holder_phone || ticket.holder_email || "";
      if (contactLine) {
        currentPage.drawText(truncateLine(contactLine, fonts.sansRegular, 6.2, colWidths.holder - 8, fonts), {
          x: colX.holder + 5,
          y: line2Y,
          size: 6.2,
          font: fonts.sansRegular,
          color: COLOR_SLATE,
        });
      }

      // Categorie / Organisation
      const catLabel =
        ticket.sub_type !== "STANDARD" ? SUBTYPE_LABELS[ticket.sub_type] : ticket.category_name;
      currentPage.drawText(truncateLine(catLabel, fonts.sansSemiBold, 7, colWidths.categoryOrg - 8, fonts), {
        x: colX.categoryOrg + 5,
        y: line1Y,
        size: 7,
        font: fonts.sansSemiBold,
        color: COLOR_INK,
      });
      if (ticket.holder_organization?.trim()) {
        currentPage.drawText(
          truncateLine(ticket.holder_organization, fonts.sansRegular, 6.3, colWidths.categoryOrg - 8, fonts),
          {
            x: colX.categoryOrg + 5,
            y: line2Y,
            size: 6.3,
            font: fonts.sansRegular,
            color: COLOR_SLATE,
          }
        );
      }

      // Statut / Besoins
      const statusLabel = TICKET_STATUS_LABELS[ticket.status] || ticket.status;
      currentPage.drawText(
        truncateLine(statusLabel, fonts.sansSemiBold, 7, colWidths.statusNeeds - 8, fonts),
        {
          x: colX.statusNeeds + 5,
          y: line1Y,
          size: 7,
          font: fonts.sansSemiBold,
          color: ticket.status === "CANCELLED" ? COLOR_SLATE : COLOR_FOREST,
        }
      );
      if (ticket.special_needs?.trim()) {
        currentPage.drawText(
          truncateLine(ticket.special_needs, fonts.sansRegular, 6.2, colWidths.statusNeeds - 8, fonts),
          {
            x: colX.statusNeeds + 5,
            y: line2Y,
            size: 6.2,
            font: fonts.sansRegular,
            color: COLOR_BLUE,
          }
        );
      }

      // Emargement checkbox [ ]
      const boxSize = 10;
      const boxX = colX.checkin + (colWidths.checkin - boxSize) / 2;
      const boxY = rowBottomY + (rowHeight - boxSize) / 2;
      currentPage.drawRectangle({
        x: boxX,
        y: boxY,
        width: boxSize,
        height: boxSize,
        color: COLOR_WHITE,
        borderColor: COLOR_BLUE,
        borderWidth: 0.9,
      });

      cursorY = rowBottomY;
    });
  }

  // Stamp footer & Page X / Y strictly inside 62 pt margin
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    p.drawRectangle({
      x: A4_MARGIN,
      y: bottomY + 14,
      width: usableWidth,
      height: 0.6,
      color: COLOR_SAND_BORDER,
    });
    p.drawText(
      pdfSafe("AJIR Cameroun · Document officiel de secours Jour J · Krystal Palace, Douala", fonts),
      {
        x: A4_MARGIN,
        y: bottomY + 3,
        size: 6.8,
        font: fonts.sansRegular,
        color: COLOR_SLATE,
      }
    );
    const pageStr = `Page ${idx + 1} / ${totalPages}`;
    const pageW = fonts.sansSemiBold.widthOfTextAtSize(pageStr, 7.2);
    p.drawText(pageStr, {
      x: A4_MARGIN + usableWidth - pageW,
      y: bottomY + 3,
      size: 7.2,
      font: fonts.sansSemiBold,
      color: COLOR_NIGHT,
    });
  });

  const saved = await doc.save();
  return new Uint8Array(saved);
}
