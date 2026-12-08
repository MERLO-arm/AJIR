-- AJIR Cameroun 2027 — Initial Seed Data
-- Compartments: 127 + 173 + 26 + 74 = 400 seats
-- Promo codes: ETOO, MISS, CUD (inactive by default, 10%, max 30 uses)
-- Dev accounts: elizabeth (FINANCE_ADMIN), armel (TECH_ADMIN), accueil (CHECKIN_OPERATOR)

INSERT OR IGNORE INTO site_configuration (
  id,
  sales_open,
  lists_frozen,
  absorb_cinetpay_fees,
  cinetpay_momo_fee_rate,
  cinetpay_card_fee_rate,
  support_email,
  support_phone,
  updated_at
) VALUES (
  1,
  1,
  0,
  1,
  0.025,
  0.035,
  'contact@ajir-cameroun.com',
  '+237 6XX XXX XXX',
  CAST(strftime('%s', 'now') AS INTEGER) * 1000
);

INSERT OR IGNORE INTO ticket_categories (
  code, name, description, price_xaf, quota, is_paid, is_public, requires_organization, display_order
) VALUES
  (
    'UNIVERSITE',
    'Pass Université (Étudiant)',
    'Tarif préférentiel réservé aux étudiants et jeunes universitaires (présentation de la carte étudiante recommandée le jour J).',
    5000,
    127,
    1,
    1,
    1,
    1
  ),
  (
    'GRAND_PUBLIC',
    'Pass Grand Public',
    'Accès complet à la conférence inaugurale de 6 heures au Krystal Palace, Douala (ateliers, conférences et réseautage).',
    10000,
    173,
    1,
    1,
    0,
    2
  ),
  (
    'ENTREPRISE_CADRE',
    'Package Entreprise (Cadre invité)',
    'Un cadre invité par entreprise partenaire (paliers 200 000 / 400 000 / 800 000 FCFA).',
    0,
    26,
    0,
    0,
    1,
    3
  ),
  (
    'NON_PAYANT',
    'Accès Non Payant (VIP / Médias / Partenaires)',
    '74 accès protocolaires incluant 6 invités médias, personnalités, ambassadeurs et intervenants.',
    0,
    74,
    0,
    0,
    0,
    4
  );

INSERT OR IGNORE INTO promo_codes (
  code, description, discount_type, discount_value, max_uses, used_count, valid_from, valid_until, is_active, created_at, updated_at
) VALUES
  (
    'ETOO',
    'Code promotionnel partenaire ETOO (à configurer et activer après validation)',
    'PERCENT',
    10,
    30,
    0,
    NULL,
    NULL,
    0,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  ),
  (
    'MISS',
    'Code promotionnel ambassadeur MISS (à configurer et activer après validation)',
    'PERCENT',
    10,
    30,
    0,
    NULL,
    NULL,
    0,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  ),
  (
    'CUD',
    'Code promotionnel institutionnel CUD (à configurer et activer après validation)',
    'PERCENT',
    10,
    30,
    0,
    NULL,
    NULL,
    0,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  );

-- PBKDF2-SHA256 (100 000 iterations, 16-byte random salt) hashes for dev accounts:
-- elizabeth -> AjirFinance2027!
-- armel     -> AjirTech2027!
-- accueil   -> AjirScan2027!
INSERT OR IGNORE INTO users (
  username, password_hash, first_name, last_name, email, phone, role, is_superuser, is_active, totp_secret, is_2fa_enabled, created_at, updated_at
) VALUES
  (
    'elizabeth',
    'pbkdf2_sha256$100000$a9bad8930d52d5d4ac541a1eb3710c32$b7e3e924fb6866f353ce751f405304101b760d926ffbeaee3180058ae5d5dd21',
    'Élizabeth',
    'Bineli',
    'finance@ajir-cameroun.com',
    '',
    'FINANCE_ADMIN',
    0,
    1,
    '',
    0,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  ),
  (
    'armel',
    'pbkdf2_sha256$100000$aa6a45f4dd714fa9446309061ad4fedf$c014aaffbb1a5fc7b12bb3f8bb9de22a244f92168f7b663b76836818194fe8dd',
    'Armel',
    'Pôle Technique',
    'tech@ajir-cameroun.com',
    '',
    'TECH_ADMIN',
    0,
    1,
    '',
    0,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  ),
  (
    'accueil',
    'pbkdf2_sha256$100000$43b348bfb12cf050a1296f874d0cb446$418056d4b46bab289568201e6a28a76fc18aa2f5d9740c35a032dd859a3f84c1',
    'Équipe',
    'Accueil',
    'accueil@ajir-cameroun.com',
    '',
    'CHECKIN_OPERATOR',
    0,
    1,
    '',
    0,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    CAST(strftime('%s', 'now') AS INTEGER) * 1000
  );
