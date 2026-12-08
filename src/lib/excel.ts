/**
 * CSV (UTF-8 BOM, semicolon delimiter) and pure-TypeScript OOXML (.xlsx) workbook generator
 * using fflate.zipSync for AJIR Cameroun 2027 back-office exports.
 *
 * Security: All text cells are protected against spreadsheet formula injection
 * (=, +, -, @, \t, \r prefixes escaped with a leading single quote ').
 */
import { zipSync } from "fflate";
import { EVENT_META } from "../data/event";
import {
  ACCOUNTING_STAGE_LABELS,
  PAYMENT_CHANNEL_LABELS,
  SUBTYPE_LABELS,
  TICKET_STATUS_LABELS,
} from "./db";
import { formatDoualaDateTime } from "./format";
import { computeAllocation751510 } from "./pricing";
import type {
  CategoryStats,
  OrderStatus,
  PaymentChannel,
  TicketCategoryCode,
  TicketWithCategory,
} from "../types";

const encoder = new TextEncoder();

export interface FinanceOrderExportRow {
  reference: string;
  category_name: string;
  category_code: TicketCategoryCode;
  quantity: number;
  buyer_first_name: string;
  buyer_last_name: string;
  buyer_email: string;
  buyer_phone: string;
  buyer_organization: string;
  promo_code: string | null;
  gross_amount_xaf: number;
  discount_amount_xaf: number;
  buyer_fee_xaf: number;
  total_amount_xaf: number;
  status: OrderStatus;
  channel?: PaymentChannel | null;
  estimated_cinetpay_fee_xaf?: number | null;
  paid_at: number | null;
  created_at: number;
}

export interface ExcelWorkbookInput {
  tickets: TicketWithCategory[];
  orders?: FinanceOrderExportRow[];
  categories?: CategoryStats[];
  generatedAtMs?: number;
}

const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;
const XML_INVALID_CTRL_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Neutralize potential spreadsheet formula injection by prefixing "'" when a cell starts
 * with =, +, -, @, \t, or \r (or whitespace followed by =, +, -, @).
 */
export function sanitizeSpreadsheetCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  const raw = String(value).replace(XML_INVALID_CTRL_REGEX, "");
  if (!raw) return "";
  if (FORMULA_PREFIX_REGEX.test(raw) || /^[ ]+[=+\-@]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

function escapeCsvField(value: string | number | boolean | null | undefined): string {
  const safe = sanitizeSpreadsheetCell(value);
  if (safe.includes(";") || safe.includes('"') || safe.includes("\n") || safe.includes("\r")) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function escapeXml(text: string): string {
  return text
    .replace(XML_INVALID_CTRL_REGEX, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colIndexToName(index: number): string {
  let n = index;
  let name = "";
  while (n >= 0) {
    name = String.fromCharCode((n % 26) + 65) + name;
    n = Math.floor(n / 26) - 1;
  }
  return name;
}

export function exportCsvParticipants(tickets: TicketWithCategory[]): Uint8Array {
  const headers = [
    "Code billet",
    "Statut",
    "Catégorie",
    "Sous-type",
    "Prénom",
    "Nom",
    "E-mail",
    "Téléphone",
    "Organisation / Université",
    "Besoins particuliers",
    "Référence commande",
    "Montant package (FCFA)",
    "Stade comptable",
    "Date création (Douala)",
    "Date scan (Douala)",
    "Scanné par",
  ];

  const lines: string[] = [headers.map((h) => escapeCsvField(h)).join(";")];

  for (const t of tickets) {
    const row: Array<string | number | null | undefined> = [
      t.ticket_code,
      TICKET_STATUS_LABELS[t.status] ?? t.status,
      t.category_name,
      SUBTYPE_LABELS[t.sub_type] ?? t.sub_type,
      t.holder_first_name,
      t.holder_last_name,
      t.holder_email,
      t.holder_phone,
      t.holder_organization,
      t.special_needs,
      t.order_reference ?? "",
      t.package_amount_xaf > 0 ? t.package_amount_xaf : 0,
      ACCOUNTING_STAGE_LABELS[t.accounting_stage] ?? t.accounting_stage,
      formatDoualaDateTime(t.created_at),
      t.scanned_at ? formatDoualaDateTime(t.scanned_at) : "",
      t.scanned_by_username ?? "",
    ];
    lines.push(row.map((cell) => escapeCsvField(cell)).join(";"));
  }

  return encoder.encode(`\uFEFF${lines.join("\r\n")}\r\n`);
}

type SheetCell =
  | { type: "str"; value: string; style?: number }
  | { type: "num"; value: number; style?: number };

interface SheetRow {
  cells: SheetCell[];
  height?: number;
}

function strCell(value: string | null | undefined, style = 0): SheetCell {
  return { type: "str", value: sanitizeSpreadsheetCell(value ?? ""), style };
}

function numCell(value: number, style = 4): SheetCell {
  const clean = Number.isFinite(value) ? value : 0;
  return { type: "num", value: clean, style };
}

function buildWorksheetXml(rows: SheetRow[], colWidths: number[]): string {
  const colsXml = colWidths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${Math.max(8, w)}" customWidth="1"/>`
    )
    .join("");

  const rowsXml = rows
    .map((row, rowIdx) => {
      const rNum = rowIdx + 1;
      const htAttr = row.height ? ` ht="${row.height}" customHeight="1"` : "";
      const cellsXml = row.cells
        .map((cell, colIdx) => {
          const ref = `${colIndexToName(colIdx)}${rNum}`;
          const styleIdx = cell.style ?? (cell.type === "num" ? 4 : 0);
          if (cell.type === "num") {
            return `<c r="${ref}" s="${styleIdx}" t="n"><v>${cell.value}</v></c>`;
          }
          return `<c r="${ref}" s="${styleIdx}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${rNum}"${htAttr}>${cellsXml}</row>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="#,##0"/>
  </numFmts>
  <fonts count="5">
    <font><sz val="11"/><color rgb="FF1C2833"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="FF14324A"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF14324A"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF0E2436"/><name val="Calibri"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF14324A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF6F1E7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE3C58A"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFE2DACB"/></left>
      <right style="thin"><color rgb="FFE2DACB"/></right>
      <top style="thin"><color rgb="FFE2DACB"/></top>
      <bottom style="thin"><color rgb="FFE2DACB"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="8">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>
    <xf numFmtId="164" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

export function exportXlsxWorkbook(input: ExcelWorkbookInput): Uint8Array {
  const nowMs = input.generatedAtMs ?? Date.now();
  const tickets = input.tickets ?? [];
  const orders = input.orders ?? [];
  const categories = input.categories ?? [];

  const activeTickets = tickets.filter((t) => t.status !== "CANCELLED");
  const usedTickets = tickets.filter((t) => t.status === "USED");
  const cancelledTickets = tickets.filter((t) => t.status === "CANCELLED");

  const paidOrders = orders.filter((o) => o.status === "PAID");
  const grossOrdersXaf = paidOrders.reduce((acc, o) => acc + Math.max(0, o.total_amount_xaf), 0);
  const estFeesXaf = paidOrders.reduce(
    (acc, o) => acc + Math.max(0, o.estimated_cinetpay_fee_xaf ?? 0),
    0
  );
  const netPublicTicketingXaf = Math.max(0, grossOrdersXaf - estFeesXaf);

  const enterpriseTickets = activeTickets.filter((t) => t.category_code === "ENTREPRISE_CADRE");
  const enterpriseCollectedXaf = enterpriseTickets
    .filter((t) => t.accounting_stage === "COLLECTED")
    .reduce((acc, t) => acc + Math.max(0, t.package_amount_xaf), 0);
  const enterprisePipelineXaf = enterpriseTickets
    .filter((t) => t.accounting_stage === "SIGNED" || t.accounting_stage === "INVOICED")
    .reduce((acc, t) => acc + Math.max(0, t.package_amount_xaf), 0);

  const totalNetCollectedXaf = netPublicTicketingXaf + enterpriseCollectedXaf;
  const alloc = computeAllocation751510(totalNetCollectedXaf);

  // Sheet 1: Synthèse
  const syntheseRows: SheetRow[] = [
    {
      height: 26,
      cells: [
        strCell(`${EVENT_META.brandName} — Synthèse Opérationnelle & Financière`, 2),
        strCell("", 2),
        strCell("", 2),
        strCell("", 2),
        strCell("", 2),
      ],
    },
    {
      cells: [
        strCell(`${EVENT_META.title} · ${EVENT_META.date} · ${EVENT_META.venue}`, 0),
        strCell(`Généré le ${formatDoualaDateTime(nowMs)} (Africa/Douala)`, 0),
        strCell("", 0),
        strCell("", 0),
        strCell("", 0),
      ],
    },
    { cells: [] },
    {
      height: 22,
      cells: [
        strCell("Indicateur global", 1),
        strCell("Valeur", 1),
        strCell("Unité / Plafond", 1),
        strCell("Observation", 1),
      ],
    },
    {
      cells: [
        strCell("Places actives émises (Valides + Scannées)", 0),
        numCell(activeTickets.length, 4),
        strCell(`/ ${EVENT_META.maxCapacity} places`, 0),
        strCell("Plafond strict Salle Hiali", 0),
      ],
    },
    {
      cells: [
        strCell("Participants enregistrés présents (Jour J)", 0),
        numCell(usedTickets.length, 4),
        strCell(`/ ${activeTickets.length} actifs`, 0),
        strCell("Statut USED", 0),
      ],
    },
    {
      cells: [
        strCell("Billets annulés", 0),
        numCell(cancelledTickets.length, 4),
        strCell("billets", 0),
        strCell("Hors jauge 400", 0),
      ],
    },
    {
      cells: [
        strCell("Billetterie publique nette estimée (CinetPay)", 0),
        numCell(netPublicTicketingXaf, 4),
        strCell("FCFA", 0),
        strCell(`Brut ${grossOrdersXaf} - Frais est. ${estFeesXaf}`, 0),
      ],
    },
    {
      cells: [
        strCell("Packages Entreprises encaissés (COLLECTED)", 0),
        numCell(enterpriseCollectedXaf, 4),
        strCell("FCFA", 0),
        strCell(`En cours (SIGNED/INVOICED) : ${enterprisePipelineXaf} FCFA`, 0),
      ],
    },
    {
      cells: [
        strCell("Total net consolidé (Billetterie + Entreprises encaissées)", 6),
        numCell(totalNetCollectedXaf, 7),
        strCell("FCFA", 6),
        strCell("Base de répartition 75 / 15 / 10", 6),
      ],
    },
    { cells: [] },
    {
      height: 22,
      cells: [
        strCell("Répartition transparente (75 / 15 / 10)", 1),
        strCell("Montant (FCFA)", 1),
        strCell("Part", 1),
        strCell("Affectation officielle", 1),
      ],
    },
    {
      cells: [
        strCell("Caisse AJIR Cameroun", 3),
        numCell(alloc.caisse_xaf, 5),
        strCell("75 %", 3),
        strCell("Approvisionnement caisse opérationnelle", 3),
      ],
    },
    {
      cells: [
        strCell("Prime du comité d'organisation", 0),
        numCell(alloc.comite_xaf, 4),
        strCell("15 %", 0),
        strCell("Indemnités pôles et bénévoles", 0),
      ],
    },
    {
      cells: [
        strCell("Dons à l'orphelinat", 0),
        numCell(alloc.orphelinat_xaf, 4),
        strCell("10 %", 0),
        strCell("Action sociale solidaire AJIR", 0),
      ],
    },
  ];

  if (categories.length > 0) {
    syntheseRows.push({ cells: [] });
    syntheseRows.push({
      height: 22,
      cells: [
        strCell("Compartiment (Grille 400)", 1),
        strCell("Émis", 1),
        strCell("Réservés (15 min)", 1),
        strCell("Quota max", 1),
        strCell("Restant", 1),
      ],
    });
    for (const st of categories) {
      syntheseRows.push({
        cells: [
          strCell(`${st.category.name} (${st.category.code})`, 0),
          numCell(st.issued, 4),
          numCell(st.reserved, 4),
          numCell(st.category.quota, 4),
          numCell(st.remaining, 4),
        ],
      });
    }
  }

  // Sheet 2: Participants
  const participantHeaders = [
    "Code billet",
    "Statut",
    "Catégorie",
    "Sous-type",
    "Prénom",
    "Nom",
    "E-mail",
    "Téléphone",
    "Organisation / Université",
    "Besoins particuliers",
    "Réf. commande",
    "Package (FCFA)",
    "Stade comptable",
    "Créé le (Douala)",
    "Scanné le (Douala)",
    "Opérateur scan",
  ];

  const participantRows: SheetRow[] = [
    {
      height: 24,
      cells: participantHeaders.map((h) => strCell(h, 1)),
    },
    ...tickets.map((t) => ({
      cells: [
        strCell(t.ticket_code, 0),
        strCell(TICKET_STATUS_LABELS[t.status] ?? t.status, 0),
        strCell(t.category_name, 0),
        strCell(SUBTYPE_LABELS[t.sub_type] ?? t.sub_type, 0),
        strCell(t.holder_first_name, 0),
        strCell(t.holder_last_name, 0),
        strCell(t.holder_email, 0),
        strCell(t.holder_phone, 0),
        strCell(t.holder_organization, 0),
        strCell(t.special_needs, 0),
        strCell(t.order_reference ?? "", 0),
        numCell(t.package_amount_xaf > 0 ? t.package_amount_xaf : 0, 4),
        strCell(ACCOUNTING_STAGE_LABELS[t.accounting_stage] ?? t.accounting_stage, 0),
        strCell(formatDoualaDateTime(t.created_at), 0),
        strCell(t.scanned_at ? formatDoualaDateTime(t.scanned_at) : "", 0),
        strCell(t.scanned_by_username ?? "", 0),
      ],
    })),
  ];

  // Sheet 3: Finances
  const financeHeaders = [
    "Référence / Code",
    "Type flux",
    "Catégorie",
    "Qté",
    "Payeur / Entreprise",
    "E-mail",
    "Code promo",
    "Brut (FCFA)",
    "Remise (FCFA)",
    "Frais acheteur (FCFA)",
    "Total encaissé (FCFA)",
    "Canal paiement",
    "Frais CinetPay est. (FCFA)",
    "Net estimé (FCFA)",
    "Stade / Statut",
    "Date (Douala)",
  ];

  const financeRows: SheetRow[] = [
    {
      height: 24,
      cells: financeHeaders.map((h) => strCell(h, 1)),
    },
  ];

  for (const o of orders) {
    const chLabel = o.channel ? PAYMENT_CHANNEL_LABELS[o.channel] ?? o.channel : "CinetPay";
    const fee = o.status === "PAID" ? Math.max(0, o.estimated_cinetpay_fee_xaf ?? 0) : 0;
    const paidTotal = o.status === "PAID" ? Math.max(0, o.total_amount_xaf) : 0;
    const net = o.status === "PAID" ? Math.max(0, paidTotal - fee) : 0;
    financeRows.push({
      cells: [
        strCell(o.reference, 0),
        strCell("Commande publique", 0),
        strCell(o.category_name, 0),
        numCell(o.quantity, 4),
        strCell(
          `${o.buyer_first_name} ${o.buyer_last_name}`.trim() +
            (o.buyer_organization ? ` (${o.buyer_organization})` : ""),
          0
        ),
        strCell(o.buyer_email, 0),
        strCell(o.promo_code ?? "", 0),
        numCell(o.gross_amount_xaf, 4),
        numCell(o.discount_amount_xaf, 4),
        numCell(o.buyer_fee_xaf, 4),
        numCell(paidTotal, 4),
        strCell(chLabel, 0),
        numCell(fee, 4),
        numCell(net, 4),
        strCell(o.status, 0),
        strCell(formatDoualaDateTime(o.paid_at ?? o.created_at), 0),
      ],
    });
  }

  for (const t of enterpriseTickets) {
    const isCollected = t.accounting_stage === "COLLECTED";
    financeRows.push({
      cells: [
        strCell(t.ticket_code, 0),
        strCell("Package Entreprise", 0),
        strCell(SUBTYPE_LABELS[t.sub_type] ?? t.sub_type, 0),
        numCell(1, 4),
        strCell(
          t.holder_organization || `${t.holder_first_name} ${t.holder_last_name}`.trim(),
          0
        ),
        strCell(t.holder_email, 0),
        strCell("", 0),
        numCell(t.package_amount_xaf, 4),
        numCell(0, 4),
        numCell(0, 4),
        numCell(isCollected ? t.package_amount_xaf : 0, 4),
        strCell("Convention écrite Pôle 5", 0),
        numCell(0, 4),
        numCell(isCollected ? t.package_amount_xaf : 0, 4),
        strCell(ACCOUNTING_STAGE_LABELS[t.accounting_stage] ?? t.accounting_stage, 0),
        strCell(formatDoualaDateTime(t.created_at), 0),
      ],
    });
  }

  financeRows.push({
    cells: [
      strCell("TOTAL NET CONSOLIDÉ", 6),
      strCell("", 6),
      strCell("", 6),
      numCell(paidOrders.length + enterpriseTickets.length, 7),
      strCell("", 6),
      strCell("", 6),
      strCell("", 6),
      numCell(
        paidOrders.reduce((a, o) => a + o.gross_amount_xaf, 0) +
          enterpriseTickets.reduce((a, t) => a + t.package_amount_xaf, 0),
        7
      ),
      numCell(paidOrders.reduce((a, o) => a + o.discount_amount_xaf, 0), 7),
      numCell(paidOrders.reduce((a, o) => a + o.buyer_fee_xaf, 0), 7),
      numCell(grossOrdersXaf + enterpriseCollectedXaf, 7),
      strCell("", 6),
      numCell(estFeesXaf, 7),
      numCell(totalNetCollectedXaf, 7),
      strCell("75% / 15% / 10%", 6),
      strCell(formatDoualaDateTime(nowMs), 6),
    ],
  });

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14000"/></bookViews>
  <sheets>
    <sheet name="Synthèse" sheetId="1" r:id="rId1"/>
    <sheet name="Participants" sheetId="2" r:id="rId2"/>
    <sheet name="Finances" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const sheet1Xml = buildWorksheetXml(syntheseRows, [46, 20, 20, 42, 16]);
  const sheet2Xml = buildWorksheetXml(
    participantRows,
    [16, 16, 26, 26, 18, 18, 28, 16, 26, 28, 16, 16, 22, 20, 20, 16]
  );
  const sheet3Xml = buildWorksheetXml(
    financeRows,
    [18, 20, 26, 8, 28, 26, 14, 15, 14, 16, 18, 22, 18, 16, 18, 20]
  );

  return zipSync(
    {
      "[Content_Types].xml": encoder.encode(contentTypesXml),
      "_rels/.rels": encoder.encode(rootRelsXml),
      "xl/workbook.xml": encoder.encode(workbookXml),
      "xl/_rels/workbook.xml.rels": encoder.encode(workbookRelsXml),
      "xl/styles.xml": encoder.encode(buildStylesXml()),
      "xl/worksheets/sheet1.xml": encoder.encode(sheet1Xml),
      "xl/worksheets/sheet2.xml": encoder.encode(sheet2Xml),
      "xl/worksheets/sheet3.xml": encoder.encode(sheet3Xml),
    },
    { level: 6 }
  );
}
