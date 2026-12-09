/**
 * Responsive 600px table-based confirmation email template for AJIR Cameroun 2027.
 * 1:1 port of platform/templates/emails/ticket_confirmation.html styled strictly
 * with AJIR Charte Graphique v1.0 (#0E2436, #14324A, #B8862B, #E3C58A, #F6F1E7)
 * and Lora + Source Sans 3 typography.
 *
 * Strictly unilingual per `data.lang`, zero emojis, Lora + Source Sans 3.
 */
import { EVENT_META } from "../data/event";
import { escapeHtml } from "../lib/format";
import type { EmailTemplateData } from "../types";

function sanitizeEmailHref(url: string): string {
  const trimmed = (url || "").trim();
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  return "#";
}

function resolveBrandAssetUrl(downloadUrlRaw: string, assetPath: string): string {
  const trimmed = (downloadUrlRaw || "").trim();
  if (trimmed.startsWith("https://")) {
    try {
      return `${new URL(trimmed).origin}${assetPath}`;
    } catch {
      return assetPath;
    }
  }
  return assetPath;
}

export function renderConfirmationEmailHtml(data: EmailTemplateData): string {
  const lang: "fr" | "en" = data.lang === "en" ? "en" : "fr";
  const isEn = lang === "en";

  const recipientName = escapeHtml(data.recipient_name || "Participant");
  const orderRef = escapeHtml(data.order_ref);
  const categoryName = escapeHtml(data.category_name);
  const ticketCode = escapeHtml(data.ticket_code);
  const ticketCount = Number.isFinite(data.ticket_count) && data.ticket_count > 0 ? Math.round(data.ticket_count) : 1;
  const totalAmount = escapeHtml(data.total_amount_formatted);
  const eventDate = escapeHtml(data.event_date || `${EVENT_META.date} · ${EVENT_META.hours}`);
  const eventVenue = escapeHtml(data.event_venue || EVENT_META.venueDetail);
  const supportEmail = escapeHtml(data.support_email || EVENT_META.defaultSupportEmail);
  const supportPhone = escapeHtml(data.support_phone || EVENT_META.defaultSupportPhone);
  const downloadUrl = escapeHtml(sanitizeEmailHref(data.download_url));
  const rawQrHref = (data.qr_url || "").trim();
  const qrUrl = rawQrHref ? escapeHtml(sanitizeEmailHref(rawQrHref)) : "";
  const heroImageUrl = escapeHtml(resolveBrandAssetUrl(data.download_url, "/img/email-hero-ajir-opt.jpg"));
  const brandLogoUrl = escapeHtml(resolveBrandAssetUrl(data.download_url, "/img/brand/ajir-logo-dark.png"));

  const sansStack = "'Source Sans 3', 'Segoe UI', Helvetica, Arial, sans-serif";
  const serifStack = "'Lora', Georgia, 'Times New Roman', serif";

  const frTabTopBorder = !isEn ? "#B8862B" : "#18354D";
  const frTabColor = !isEn ? "#E3C58A" : "#CBD5E1";
  const enTabTopBorder = isEn ? "#B8862B" : "#18354D";
  const enTabColor = isEn ? "#E3C58A" : "#CBD5E1";

  const docTitle = isEn
    ? "AJIR Cameroon Conference 2027 · Registration &amp; e-Ticket"
    : "AJIR Cameroun Conférence 2027 · Inscription &amp; e-Billet";

  const preheader = isEn
    ? "Thank you for registering for the AJIR Cameroon 2027 Inaugural Conference! Download your official e-ticket for February 27, 2027 at Krystal Palace Douala."
    : "Merci pour votre inscription à la Conférence Inaugurale AJIR Cameroun 2027 ! Téléchargez votre e-billet officiel pour le 27 février 2027 au Krystal Palace Douala.";

  const headerTitle = isEn ? "Cameroon Conference 2027" : "Cameroun Conférence 2027";
  const headerSubtitle = isEn
    ? "Official Accreditation &amp; e-Ticket Confirmation"
    : "Confirmation d'accréditation &amp; e-Billet officiel";

  const bodyBlock = isEn
    ? `
              <!-- ==================== ENGLISH VERSION ==================== -->
              <p style="margin: 0 0 16px 0; color: #FFFFFF; font-size: 15px; font-family: ${sansStack};">
                Hello ${recipientName},
              </p>

              <p style="margin: 0 0 18px 0; color: #E7ECF2; font-family: ${sansStack};">
                Thank you for your registration and your enthusiasm to attend the <strong style="color: #FFFFFF;">AJIR Cameroon 2027 Inaugural Conference</strong>!
              </p>

              <p style="margin: 0 0 24px 0; color: #E7ECF2; font-family: ${sansStack};">
                To get well prepared, two important steps should be followed:
              </p>

              <p style="color: #E3C58A; font-size: 16px; font-weight: 700; margin: 0 0 10px 0; font-family: ${serifStack};">
                1. Download and save your official e-Ticket
              </p>

              <p style="margin: 0 0 24px 0; color: #E7ECF2; font-size: 14px; line-height: 1.5; font-family: ${sansStack};">
                Please download your official A6 name badge to confirm your exclusive seat at the AJIR Cameroon 2027 Inaugural Conference:
              </p>

              <!-- PRIMARY CTA BUTTON -->
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="margin: 10px auto 26px auto;">
                <tr>
                  <td align="center" style="background-color: #B8862B; border-radius: 6px;">
                    <a href="${downloadUrl}" target="_blank" rel="noopener noreferrer" class="ajir-btn" style="display: inline-block; padding: 14px 44px; color: #0E2436; font-size: 15.5px; font-weight: 700; text-decoration: none; font-family: ${sansStack}; letter-spacing: 0.3px;">
                      Download my e-Ticket
                    </a>
                  </td>
                </tr>
              </table>

              <!-- IMPORTANT NOTICE -->
              <p style="font-size: 14px; line-height: 1.6; margin: 0 0 28px 0; font-family: ${sansStack};">
                <strong style="color: #FFFFFF;">Important: </strong>
                <span style="color: #E3C58A; font-weight: 700;">
                  All participants must present their official badge (printed or on smartphone) along with a valid ID card (National ID, Passport, or Student ID) on Saturday, February 27, 2027 starting at 08:00 AM to enter Salle Hiali at Krystal Palace Douala.
                </span>
              </p>

              <p style="color: #E3C58A; font-size: 16px; font-weight: 700; margin: 0 0 10px 0; font-family: ${serifStack};">
                2. Attend the inaugural conference
              </p>

              <p style="margin: 0 0 16px 0; color: #E7ECF2; font-size: 14px; line-height: 1.5; font-family: ${sansStack};">
                Join us for an intensive 6-hour landmark gathering dedicated to strategic investments, entrepreneurship, and African economic renaissance with business leaders.
              </p>

              <!-- PRACTICAL INFO BLOCK -->
              <div style="background-color: #14324A; border: 1px solid #E3C58A; border-radius: 6px; padding: 14px 18px; margin: 0 0 26px 0;">
                <p style="margin: 0; color: #E7ECF2; font-size: 13.5px; line-height: 1.8; font-family: ${sansStack};">
                  &bull; <strong style="color: #FFFFFF;">Date:</strong> ${eventDate}<br />
                  &bull; <strong style="color: #FFFFFF;">Venue:</strong> ${eventVenue}<br />
                  &bull; <strong style="color: #FFFFFF;">Schedule:</strong> Check-in from 08:00 AM &middot; Plenary session starts at 09:00 AM (6 hours)<br />
                  &bull; <strong style="color: #FFFFFF;">Pass Holder:</strong> ${recipientName}<br />
                  &bull; <strong style="color: #FFFFFF;">Registered Pass:</strong> ${categoryName} &times; ${ticketCount} (Ref: <span style="font-variant-numeric: tabular-nums;">${orderRef}</span>)<br />
                  &bull; <strong style="color: #FFFFFF;">Amount Paid:</strong> <span style="font-variant-numeric: tabular-nums;">${totalAmount}</span><br />
                  &bull; <strong style="color: #FFFFFF;">Unique Ticket Code:</strong> <span style="color: #E3C58A; font-weight: 700; font-variant-numeric: tabular-nums;">${ticketCode}</span>
                </p>
              </div>

              ${
                qrUrl
                  ? `<!-- SECONDARY BUTTON -->
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="margin: 0 auto 30px auto;">
                <tr>
                  <td align="center" style="border: 2px solid #E3C58A; border-radius: 6px;">
                    <a href="${qrUrl}" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 11px 28px; color: #FFFFFF; font-size: 13.5px; font-weight: 700; text-decoration: none; font-family: ${sansStack};">
                      Verify my Pass Online &amp; Schedule
                    </a>
                  </td>
                </tr>
              </table>`
                  : ""
              }

              <!-- CLOSING -->
              <p style="color: #E7ECF2; font-size: 14px; margin: 0 0 32px 0; line-height: 1.6; font-family: ${sansStack};">
                We look forward to welcoming you among the 400 leaders and investors driving the African Renaissance,<br /><br />
                <strong style="color: #FFFFFF;">AJIR Cameroon 2027 Organizing Committee</strong><br />
                <span style="color: #E3C58A; font-family: ${serifStack}; font-weight: 700;">AJIR — Act. Invest. Rise</span>
              </p>`
    : `
              <!-- ==================== FRENCH VERSION ==================== -->
              <p style="margin: 0 0 16px 0; color: #FFFFFF; font-size: 15px; font-family: ${sansStack};">
                Bonjour ${recipientName},
              </p>

              <p style="margin: 0 0 18px 0; color: #E7ECF2; font-family: ${sansStack};">
                Merci pour votre inscription et votre enthousiasme à participer à la <strong style="color: #FFFFFF;">Conférence Inaugurale AJIR Cameroun 2027</strong> !
              </p>

              <p style="margin: 0 0 24px 0; color: #E7ECF2; font-family: ${sansStack};">
                Pour bien vous préparer, deux étapes importantes sont à suivre :
              </p>

              <p style="color: #E3C58A; font-size: 16px; font-weight: 700; margin: 0 0 10px 0; font-family: ${serifStack};">
                1. Téléchargez et conservez votre e-Billet
              </p>

              <p style="margin: 0 0 24px 0; color: #E7ECF2; font-size: 14px; line-height: 1.5; font-family: ${sansStack};">
                Veuillez télécharger votre badge officiel nominatif A6 afin de confirmer votre participation à la Conférence Inaugurale AJIR Cameroun 2027 :
              </p>

              <!-- PRIMARY CTA BUTTON -->
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="margin: 10px auto 26px auto;">
                <tr>
                  <td align="center" style="background-color: #B8862B; border-radius: 6px;">
                    <a href="${downloadUrl}" target="_blank" rel="noopener noreferrer" class="ajir-btn" style="display: inline-block; padding: 14px 44px; color: #0E2436; font-size: 15.5px; font-weight: 700; text-decoration: none; font-family: ${sansStack}; letter-spacing: 0.3px;">
                      Télécharger mon e-Billet
                    </a>
                  </td>
                </tr>
              </table>

              <!-- IMPORTANT NOTICE -->
              <p style="font-size: 14px; line-height: 1.6; margin: 0 0 28px 0; font-family: ${sansStack};">
                <strong style="color: #FFFFFF;">Important : </strong>
                <span style="color: #E3C58A; font-weight: 700;">
                  Tous les participants doivent obligatoirement être munis de leur badge officiel (imprimé ou sur smartphone) et d'une pièce d'identité en cours de validité (CNI, Passeport ou Carte d'étudiant) le 27 février 2027 dès 08h00 pour accéder à la salle Hiali du Krystal Palace Douala.
                </span>
              </p>

              <p style="color: #E3C58A; font-size: 16px; font-weight: 700; margin: 0 0 10px 0; font-family: ${serifStack};">
                2. Participez à la conférence inaugurale
              </p>

              <p style="margin: 0 0 16px 0; color: #E7ECF2; font-size: 14px; line-height: 1.5; font-family: ${sansStack};">
                Nous vous donnons rendez-vous pour une journée de 6 heures d'échanges stratégiques, de formation à l'investissement responsable et de réseautage de haut niveau au Krystal Palace Douala.
              </p>

              <!-- PRACTICAL INFO BLOCK -->
              <div style="background-color: #14324A; border: 1px solid #E3C58A; border-radius: 6px; padding: 14px 18px; margin: 0 0 26px 0;">
                <p style="margin: 0; color: #E7ECF2; font-size: 13.5px; line-height: 1.8; font-family: ${sansStack};">
                  &bull; <strong style="color: #FFFFFF;">Date :</strong> ${eventDate}<br />
                  &bull; <strong style="color: #FFFFFF;">Lieu :</strong> ${eventVenue}<br />
                  &bull; <strong style="color: #FFFFFF;">Horaires :</strong> Accueil dès 08h00 &middot; Début plénière : 09h00 (durée 6h)<br />
                  &bull; <strong style="color: #FFFFFF;">Titulaire :</strong> ${recipientName}<br />
                  &bull; <strong style="color: #FFFFFF;">Pass souscrit :</strong> ${categoryName} &times; ${ticketCount} (Réf : <span style="font-variant-numeric: tabular-nums;">${orderRef}</span>)<br />
                  &bull; <strong style="color: #FFFFFF;">Montant réglé :</strong> <span style="font-variant-numeric: tabular-nums;">${totalAmount}</span><br />
                  &bull; <strong style="color: #FFFFFF;">Code Billet Unique :</strong> <span style="color: #E3C58A; font-weight: 700; font-variant-numeric: tabular-nums;">${ticketCode}</span>
                </p>
              </div>

              ${
                qrUrl
                  ? `<!-- SECONDARY BUTTON -->
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="margin: 0 auto 30px auto;">
                <tr>
                  <td align="center" style="border: 2px solid #E3C58A; border-radius: 6px;">
                    <a href="${qrUrl}" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 11px 28px; color: #FFFFFF; font-size: 13.5px; font-weight: 700; text-decoration: none; font-family: ${sansStack};">
                      Vérifier mon Pass en ligne &amp; Programme
                    </a>
                  </td>
                </tr>
              </table>`
                  : ""
              }

              <!-- CLOSING -->
              <p style="color: #E7ECF2; font-size: 14px; margin: 0 0 32px 0; line-height: 1.6; font-family: ${sansStack};">
                Au plaisir de vous accueillir parmi les 400 leaders et investisseurs de la renaissance africaine,<br /><br />
                <strong style="color: #FFFFFF;">L'équipe d'organisation AJIR Cameroun 2027</strong><br />
                <span style="color: #E3C58A; font-family: ${serifStack}; font-weight: 700;">${escapeHtml(EVENT_META.signatureFr)}</span>
              </p>`;

  const footerText = isEn
    ? `AJIR Cameroon &middot; Alliance of Young Investors for the African Renaissance<br />
                Under the institutional patronage of Douala City Council (CUD)<br />
                Official Host: Krystal Palace Douala &middot; Cameroon &middot; Contact: ${supportEmail} &middot; ${supportPhone}<br />
                This is an official accredited notice containing your personal conference pass.`
    : `AJIR Cameroun &middot; Alliance des Jeunes Investisseurs pour la Renaissance<br />
                Sous le patronage institutionnel de la Communauté Urbaine de Douala (CUD)<br />
                Hôte officiel : Krystal Palace Douala &middot; Cameroun &middot; Contact : ${supportEmail} &middot; ${supportPhone}<br />
                Cet e-mail est nominatif et contient votre titre d'accès officiel pour la conférence.`;

  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="${lang}">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="format-detection" content="telephone=no" />
  <meta name="x-apple-disable-message-reformatting" content="yes" />
  <title>${docTitle}</title>
  <!--[if mso]>
  <style type="text/css">
    body, table, td, a, span, p { font-family: Arial, Helvetica, sans-serif !important; }
    h1, h2 { font-family: Georgia, 'Times New Roman', serif !important; }
  </style>
  <![endif]-->
  <style type="text/css">
    body {
      margin: 0;
      padding: 0;
      background-color: #F6F1E7;
      font-family: ${sansStack};
      -webkit-text-size-adjust: 100%;
      -ms-text-size-adjust: 100%;
    }
    table {
      border-collapse: collapse;
      mso-table-lspace: 0pt;
      mso-table-rspace: 0pt;
    }
    @media only screen and (max-width: 600px) {
      .ajir-main-table {
        width: 100% !important;
        max-width: 100% !important;
      }
      .ajir-content-pad {
        padding-left: 20px !important;
        padding-right: 20px !important;
      }
      .ajir-btn {
        width: 100% !important;
        box-sizing: border-box !important;
        text-align: center !important;
      }
    }
  </style>
</head>
<body style="margin: 0; padding: 0; background-color: #F6F1E7; font-family: ${sansStack}; color: #FFFFFF;">

  <!-- HIDDEN PREHEADER FOR EMAIL CLIENTS -->
  <div style="display: none; font-size: 1px; color: #F6F1E7; line-height: 1px; max-height: 0px; max-width: 0px; opacity: 0; overflow: hidden;">
    ${preheader}
  </div>

  <!-- WRAPPER (Sable Background) -->
  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #F6F1E7; width: 100%;">
    <tr>
      <td align="center" style="padding: 30px 10px 50px 10px;">

        <!-- TABS CONTAINER (FR | EN sticking out above the 600px container) -->
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" class="ajir-main-table" style="max-width: 600px; margin: 0 auto;">
          <tr>
            <td align="left" style="padding: 0 0 0 10px;">
              <table role="presentation" border="0" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" style="background-color: #0E2436; border-top-left-radius: 6px; border-top-right-radius: 6px; padding: 7px 16px 8px 16px; border-top: 2px solid ${frTabTopBorder}; border-left: 1px solid #18354D; border-right: 1px solid #18354D;">
                    <a href="?lang=fr" style="text-decoration: none; color: ${frTabColor}; font-weight: 700; font-size: 14px; font-family: ${sansStack}; letter-spacing: 0.5px;">FR</a>
                  </td>
                  <td width="3"></td>
                  <td align="center" style="background-color: #0E2436; border-top-left-radius: 6px; border-top-right-radius: 6px; padding: 7px 16px 8px 16px; border-top: 2px solid ${enTabTopBorder}; border-left: 1px solid #18354D; border-right: 1px solid #18354D;">
                    <a href="?lang=en" style="text-decoration: none; color: ${enTabColor}; font-weight: 700; font-size: 14px; font-family: ${sansStack}; letter-spacing: 0.5px;">EN</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>

        <!-- MAIN 600PX CONTAINER (#0E2436) -->
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" class="ajir-main-table" style="max-width: 600px; background-color: #0E2436; margin: 0 auto; border-radius: 0 6px 6px 6px; box-shadow: 0 8px 30px rgba(14,36,54,0.18);">

          <!-- HEADER TITLE -->
          <tr>
            <td align="center" style="padding: 32px 20px 8px 20px;">
              <img src="${brandLogoUrl}" alt="AJIR Cameroun" height="48" style="display: block; height: 48px; width: auto; margin: 0 auto 10px auto; border: 0;" />
              <h1 style="color: #FFFFFF; font-size: 24px; font-weight: 700; margin: 0; font-family: ${serifStack}; letter-spacing: -0.3px;">
                <span style="color: #E3C58A;">AJIR</span> ${headerTitle}
              </h1>
            </td>
          </tr>

          <!-- SUBTITLE -->
          <tr>
            <td align="center" style="padding: 0 20px 25px 20px;">
              <h2 style="color: #E7ECF2; font-size: 15px; font-weight: 700; margin: 0; font-family: ${sansStack}; letter-spacing: 0.2px;">
                ${headerSubtitle}
              </h2>
            </td>
          </tr>

          <!-- HERO GRAPHIC -->
          <tr>
            <td align="center" style="padding: 0 20px 25px 20px;">
              <img src="${heroImageUrl}" alt="AJIR Cameroun 2027" width="520" style="display: block; max-width: 100%; height: auto; margin: 0 auto; border: 0; border-radius: 6px; background-color: #0E2436;" />
            </td>
          </tr>

          <!-- BODY CONTENT -->
          <tr>
            <td align="left" class="ajir-content-pad" style="padding: 0 40px 30px 40px; font-family: ${sansStack}; font-size: 14.5px; line-height: 1.6; color: #E7ECF2;">
              ${bodyBlock}

              <!-- FOOTER SEPARATOR -->
              <hr style="border: none; border-top: 1px solid #18354D; margin: 0 0 20px 0;" />

              <!-- FOOTER TEXT -->
              <p style="color: #CBD5E1; font-size: 11px; line-height: 1.5; margin: 0; text-align: center; font-family: ${sansStack};">
                ${footerText}
              </p>
            </td>
          </tr>

        </table>
        <!-- END MAIN 600PX CONTAINER -->

      </td>
    </tr>
  </table>

</body>
</html>`;
}
