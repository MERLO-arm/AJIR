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

-- Les comptes administrateurs et opérateurs ne sont JAMAIS insérés via migrations seed.
-- Utilisez `node scripts/provision-user.mjs` pour provisionner les comptes avec mots de passe aléatoires.
