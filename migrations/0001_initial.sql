-- AJIR Cameroun 2027 — Initial D1 / SQLite Schema & Integrity Triggers
-- All timestamps are INTEGER (Unix epoch milliseconds UTC).

-- 1. Users (3 active governed admins max + check-in operators)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'CHECKIN_OPERATOR'
    CHECK (role IN ('TECH_ADMIN', 'FINANCE_ADMIN', 'CHECKIN_OPERATOR')),
  is_superuser INTEGER NOT NULL DEFAULT 0 CHECK (is_superuser IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  totp_secret TEXT NOT NULL DEFAULT '',
  is_2fa_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_2fa_enabled IN (0, 1)),
  last_totp_step INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_role_active ON users(role, is_active);

-- 2. Admin / Operator Sessions (server-side D1 sessions)
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  otp_verified INTEGER NOT NULL DEFAULT 0 CHECK (otp_verified IN (0, 1)),
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- 3. Singleton Site Configuration (id = 1)
CREATE TABLE IF NOT EXISTS site_configuration (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sales_open INTEGER NOT NULL DEFAULT 1 CHECK (sales_open IN (0, 1)),
  lists_frozen INTEGER NOT NULL DEFAULT 0 CHECK (lists_frozen IN (0, 1)),
  absorb_cinetpay_fees INTEGER NOT NULL DEFAULT 1 CHECK (absorb_cinetpay_fees IN (0, 1)),
  cinetpay_momo_fee_rate REAL NOT NULL DEFAULT 0.025
    CHECK (cinetpay_momo_fee_rate >= 0 AND cinetpay_momo_fee_rate <= 0.25),
  cinetpay_card_fee_rate REAL NOT NULL DEFAULT 0.035
    CHECK (cinetpay_card_fee_rate >= 0 AND cinetpay_card_fee_rate <= 0.25),
  support_email TEXT NOT NULL DEFAULT 'contact@ajir-cameroun.com',
  support_phone TEXT NOT NULL DEFAULT '+237 6XX XXX XXX',
  updated_at INTEGER NOT NULL
);

-- 4. Ticket Categories (strict sum of quotas <= 400)
CREATE TABLE IF NOT EXISTS ticket_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE
    CHECK (code IN ('UNIVERSITE', 'GRAND_PUBLIC', 'ENTREPRISE_CADRE', 'NON_PAYANT')),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_xaf INTEGER NOT NULL DEFAULT 0 CHECK (price_xaf >= 0),
  quota INTEGER NOT NULL CHECK (quota >= 0 AND quota <= 400),
  is_paid INTEGER NOT NULL DEFAULT 1 CHECK (is_paid IN (0, 1)),
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  requires_organization INTEGER NOT NULL DEFAULT 0 CHECK (requires_organization IN (0, 1)),
  display_order INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_ticket_categories_order ON ticket_categories(display_order);

-- 5. Promotional Codes (ETOO, MISS, CUD)
CREATE TABLE IF NOT EXISTS promo_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL DEFAULT 'PERCENT'
    CHECK (discount_type IN ('PERCENT', 'FIXED')),
  discount_value INTEGER NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  max_uses INTEGER NOT NULL DEFAULT 50 CHECK (max_uses >= 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  valid_from INTEGER,
  valid_until INTEGER,
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 6. Allowed Categories per Promo Code (empty = valid for all public paid categories)
CREATE TABLE IF NOT EXISTS promo_code_categories (
  promo_code_id INTEGER NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES ticket_categories(id) ON DELETE CASCADE,
  PRIMARY KEY (promo_code_id, category_id)
);

-- 7. Orders (15-minute reservation lock while PENDING)
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL UNIQUE,
  category_id INTEGER NOT NULL REFERENCES ticket_categories(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1 AND quantity <= 5),
  buyer_first_name TEXT NOT NULL,
  buyer_last_name TEXT NOT NULL,
  buyer_email TEXT NOT NULL,
  buyer_phone TEXT NOT NULL,
  buyer_organization TEXT NOT NULL DEFAULT '',
  special_needs TEXT NOT NULL DEFAULT '',
  attendees_json TEXT NOT NULL DEFAULT '[]',
  accepted_terms INTEGER NOT NULL DEFAULT 0 CHECK (accepted_terms IN (0, 1)),
  promo_code_id INTEGER REFERENCES promo_codes(id) ON DELETE SET NULL,
  gross_amount_xaf INTEGER NOT NULL DEFAULT 0 CHECK (gross_amount_xaf >= 0),
  discount_amount_xaf INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount_xaf >= 0),
  buyer_fee_xaf INTEGER NOT NULL DEFAULT 0 CHECK (buyer_fee_xaf >= 0),
  total_amount_xaf INTEGER NOT NULL DEFAULT 0 CHECK (total_amount_xaf >= 0),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'REFUNDED')),
  expires_at INTEGER NOT NULL,
  paid_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_status_expires ON orders(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_orders_cat_status_exp ON orders(category_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(buyer_email);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);

-- 8. Nominative E-Tickets (400-seat master registry)
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_uuid TEXT NOT NULL UNIQUE,
  ticket_code TEXT NOT NULL UNIQUE,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  seat_index INTEGER,
  category_id INTEGER NOT NULL REFERENCES ticket_categories(id) ON DELETE RESTRICT,
  sub_type TEXT NOT NULL DEFAULT 'STANDARD'
    CHECK (sub_type IN (
      'STANDARD',
      'ENTREPRISE_200K',
      'ENTREPRISE_400K',
      'ENTREPRISE_800K',
      'MEDIA',
      'VIP',
      'INFLUENCEUR',
      'INTERVENANT',
      'PARTENAIRE'
    )),
  holder_first_name TEXT NOT NULL,
  holder_last_name TEXT NOT NULL,
  holder_email TEXT NOT NULL DEFAULT '',
  holder_phone TEXT NOT NULL DEFAULT '',
  holder_organization TEXT NOT NULL DEFAULT '',
  special_needs TEXT NOT NULL DEFAULT '',
  package_amount_xaf INTEGER NOT NULL DEFAULT 0 CHECK (package_amount_xaf >= 0),
  accounting_stage TEXT NOT NULL DEFAULT 'N_A'
    CHECK (accounting_stage IN ('N_A', 'SIGNED', 'INVOICED', 'COLLECTED')),
  qr_signature TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'VALID'
    CHECK (status IN ('VALID', 'USED', 'CANCELLED')),
  scanned_at INTEGER,
  scanned_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (order_id IS NULL OR (seat_index IS NOT NULL AND seat_index >= 1)),
  UNIQUE (order_id, seat_index)
);

CREATE INDEX IF NOT EXISTS idx_tickets_cat_status ON tickets(category_id, status);
CREATE INDEX IF NOT EXISTS idx_tickets_status_subtype ON tickets(status, sub_type);
CREATE INDEX IF NOT EXISTS idx_tickets_holder_email ON tickets(holder_email);
CREATE INDEX IF NOT EXISTS idx_tickets_scanned_at ON tickets(scanned_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_created_at ON tickets(created_at DESC);

-- 9. Payment Transactions (CinetPay v1 Aurore / Sandbox)
CREATE TABLE IF NOT EXISTS payment_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL UNIQUE,
  cinetpay_payment_token TEXT NOT NULL DEFAULT '',
  cinetpay_transaction_id TEXT NOT NULL DEFAULT '',
  notify_token TEXT NOT NULL DEFAULT '',
  payment_url TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT 'UNKNOWN'
    CHECK (channel IN ('MOMO_MTN', 'ORANGE_MONEY', 'CARD', 'EXPRESS_UNION', 'UNKNOWN')),
  amount_xaf INTEGER NOT NULL CHECK (amount_xaf >= 0),
  estimated_cinetpay_fee_xaf INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cinetpay_fee_xaf >= 0),
  status TEXT NOT NULL DEFAULT 'INITIATED'
    CHECK (status IN ('INITIATED', 'ACCEPTED', 'REFUSED', 'CANCELLED')),
  is_sandbox INTEGER NOT NULL DEFAULT 1 CHECK (is_sandbox IN (0, 1)),
  raw_init_response TEXT NOT NULL DEFAULT '{}',
  raw_check_response TEXT NOT NULL DEFAULT '{}',
  verified_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tx_order_created ON payment_transactions(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tx_status_channel ON payment_transactions(status, channel);

-- 10. Immutable Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);

-- 11. Pre-launch Email Waitlist
CREATE TABLE IF NOT EXISTS launch_subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_launch_subscribers_created ON launch_subscribers(created_at DESC);

-- 12. Lightweight Key-Value Cache (OAuth tokens, ephemeral state)
CREATE TABLE IF NOT EXISTS kv_cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_kv_cache_expires ON kv_cache(expires_at);

-- 13. Sliding / Fixed-Window Rate Limits
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  reset_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);

-- =============================================================================
-- STRICT SQLITE TRIGGERS (Business Invariants & Anti-Overbooking Guarantees)
-- =============================================================================

-- Cap total category quotas at 400 on INSERT
CREATE TRIGGER IF NOT EXISTS trg_categories_quota_cap_ins
BEFORE INSERT ON ticket_categories
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'GLOBAL_QUOTA_CAP_EXCEEDED')
  WHERE COALESCE((SELECT SUM(quota) FROM ticket_categories), 0) + NEW.quota > 400;
END;

-- Cap total category quotas at 400 on UPDATE
CREATE TRIGGER IF NOT EXISTS trg_categories_quota_cap_upd
BEFORE UPDATE OF quota ON ticket_categories
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'GLOBAL_QUOTA_CAP_EXCEEDED')
  WHERE COALESCE((SELECT SUM(quota) FROM ticket_categories WHERE id != OLD.id), 0) + NEW.quota > 400;
END;

-- Anti-overbooking on PENDING order reservation (category quota + global 400 cap)
CREATE TRIGGER IF NOT EXISTS trg_orders_quota_check
BEFORE INSERT ON orders
FOR EACH ROW
WHEN NEW.status = 'PENDING'
BEGIN
  SELECT RAISE(ABORT, 'CATEGORY_QUOTA_EXCEEDED')
  WHERE (
    (SELECT COUNT(*) FROM tickets WHERE category_id = NEW.category_id AND status IN ('VALID', 'USED'))
    + COALESCE((SELECT SUM(quantity) FROM orders WHERE category_id = NEW.category_id AND status = 'PENDING' AND expires_at > NEW.created_at), 0)
    + NEW.quantity
  ) > COALESCE((SELECT quota FROM ticket_categories WHERE id = NEW.category_id), 0);

  SELECT RAISE(ABORT, 'GLOBAL_CAPACITY_EXCEEDED')
  WHERE (
    (SELECT COUNT(*) FROM tickets WHERE status IN ('VALID', 'USED'))
    + COALESCE((SELECT SUM(quantity) FROM orders WHERE status = 'PENDING' AND expires_at > NEW.created_at), 0)
    + NEW.quantity
  ) > 400;
END;

-- Anti-overbooking & compartment caps on active ticket INSERT
-- Note: fulfillPaidOrder marks order PAID before inserting tickets so seats are not double-counted.
CREATE TRIGGER IF NOT EXISTS trg_tickets_quota_check
BEFORE INSERT ON tickets
FOR EACH ROW
WHEN NEW.status IN ('VALID', 'USED')
BEGIN
  SELECT RAISE(ABORT, 'CATEGORY_QUOTA_EXCEEDED')
  WHERE (
    (SELECT COUNT(*) FROM tickets WHERE category_id = NEW.category_id AND status IN ('VALID', 'USED'))
    + COALESCE((SELECT SUM(quantity) FROM orders WHERE category_id = NEW.category_id AND status = 'PENDING' AND expires_at > NEW.created_at), 0)
    + 1
  ) > COALESCE((SELECT quota FROM ticket_categories WHERE id = NEW.category_id), 0);

  SELECT RAISE(ABORT, 'GLOBAL_CAPACITY_EXCEEDED')
  WHERE (
    (SELECT COUNT(*) FROM tickets WHERE status IN ('VALID', 'USED'))
    + COALESCE((SELECT SUM(quantity) FROM orders WHERE status = 'PENDING' AND expires_at > NEW.created_at), 0)
    + 1
  ) > 400;

  SELECT RAISE(ABORT, 'MEDIA_QUOTA_EXCEEDED')
  WHERE NEW.sub_type = 'MEDIA'
    AND (SELECT COUNT(*) FROM tickets WHERE sub_type = 'MEDIA' AND status IN ('VALID', 'USED')) + 1 > 6;

  SELECT RAISE(ABORT, 'ENTERPRISE_200K_QUOTA_EXCEEDED')
  WHERE NEW.sub_type = 'ENTREPRISE_200K'
    AND (SELECT COUNT(*) FROM tickets WHERE sub_type = 'ENTREPRISE_200K' AND status IN ('VALID', 'USED')) + 1 > 12;

  SELECT RAISE(ABORT, 'ENTERPRISE_400K_QUOTA_EXCEEDED')
  WHERE NEW.sub_type = 'ENTREPRISE_400K'
    AND (SELECT COUNT(*) FROM tickets WHERE sub_type = 'ENTREPRISE_400K' AND status IN ('VALID', 'USED')) + 1 > 9;

  SELECT RAISE(ABORT, 'ENTERPRISE_800K_QUOTA_EXCEEDED')
  WHERE NEW.sub_type = 'ENTREPRISE_800K'
    AND (SELECT COUNT(*) FROM tickets WHERE sub_type = 'ENTREPRISE_800K' AND status IN ('VALID', 'USED')) + 1 > 5;
END;

-- Enforce same invariants if a cancelled ticket is reactivated or changed in category/subtype
CREATE TRIGGER IF NOT EXISTS trg_tickets_quota_check_upd
BEFORE UPDATE OF status, sub_type, category_id ON tickets
FOR EACH ROW
WHEN NEW.status IN ('VALID', 'USED')
  AND (OLD.status = 'CANCELLED' OR OLD.category_id != NEW.category_id OR OLD.sub_type != NEW.sub_type)
BEGIN
  SELECT RAISE(ABORT, 'CATEGORY_QUOTA_EXCEEDED')
  WHERE (
    (SELECT COUNT(*) FROM tickets WHERE id != OLD.id AND category_id = NEW.category_id AND status IN ('VALID', 'USED'))
    + COALESCE((SELECT SUM(quantity) FROM orders WHERE category_id = NEW.category_id AND status = 'PENDING' AND expires_at > NEW.updated_at), 0)
    + 1
  ) > COALESCE((SELECT quota FROM ticket_categories WHERE id = NEW.category_id), 0);

  SELECT RAISE(ABORT, 'GLOBAL_CAPACITY_EXCEEDED')
  WHERE (
    (SELECT COUNT(*) FROM tickets WHERE id != OLD.id AND status IN ('VALID', 'USED'))
    + COALESCE((SELECT SUM(quantity) FROM orders WHERE status = 'PENDING' AND expires_at > NEW.updated_at), 0)
    + 1
  ) > 400;

  SELECT RAISE(ABORT, 'MEDIA_QUOTA_EXCEEDED')
  WHERE NEW.sub_type = 'MEDIA'
    AND (SELECT COUNT(*) FROM tickets WHERE id != OLD.id AND sub_type = 'MEDIA' AND status IN ('VALID', 'USED')) + 1 > 6;

  SELECT RAISE(ABORT, 'ENTERPRISE_200K_QUOTA_EXCEEDED')
  WHERE NEW.sub_type = 'ENTREPRISE_200K'
    AND (SELECT COUNT(*) FROM tickets WHERE id != OLD.id AND sub_type = 'ENTREPRISE_200K' AND status IN ('VALID', 'USED')) + 1 > 12;

  SELECT RAISE(ABORT, 'ENTERPRISE_400K_QUOTA_EXCEEDED')
  WHERE NEW.sub_type = 'ENTREPRISE_400K'
    AND (SELECT COUNT(*) FROM tickets WHERE id != OLD.id AND sub_type = 'ENTREPRISE_400K' AND status IN ('VALID', 'USED')) + 1 > 9;

  SELECT RAISE(ABORT, 'ENTERPRISE_800K_QUOTA_EXCEEDED')
  WHERE NEW.sub_type = 'ENTREPRISE_800K'
    AND (SELECT COUNT(*) FROM tickets WHERE id != OLD.id AND sub_type = 'ENTREPRISE_800K' AND status IN ('VALID', 'USED')) + 1 > 5;
END;

-- Refund promo code usage when a PENDING order expires or is cancelled
CREATE TRIGGER IF NOT EXISTS trg_orders_promo_refund
AFTER UPDATE OF status ON orders
FOR EACH ROW
WHEN OLD.status = 'PENDING'
  AND NEW.status IN ('EXPIRED', 'CANCELLED')
  AND OLD.promo_code_id IS NOT NULL
BEGIN
  UPDATE promo_codes
  SET used_count = MAX(0, used_count - 1),
      updated_at = NEW.updated_at
  WHERE id = OLD.promo_code_id;
END;

-- Prevent promo_codes.used_count from exceeding max_uses when max_uses > 0
CREATE TRIGGER IF NOT EXISTS trg_promo_codes_cap_upd
BEFORE UPDATE OF used_count ON promo_codes
FOR EACH ROW
WHEN NEW.max_uses > 0 AND NEW.used_count > OLD.used_count AND NEW.used_count > NEW.max_uses
BEGIN
  SELECT RAISE(ABORT, 'PROMO_QUOTA_EXCEEDED');
END;

-- Enforce max 3 active governed admins (TECH_ADMIN, FINANCE_ADMIN, or superuser)
CREATE TRIGGER IF NOT EXISTS trg_users_max_admins_ins
BEFORE INSERT ON users
FOR EACH ROW
WHEN NEW.is_active = 1 AND (NEW.role IN ('TECH_ADMIN', 'FINANCE_ADMIN') OR NEW.is_superuser = 1)
BEGIN
  SELECT RAISE(ABORT, 'MAX_ADMINS_EXCEEDED')
  WHERE (
    SELECT COUNT(*) FROM users
    WHERE is_active = 1 AND (role IN ('TECH_ADMIN', 'FINANCE_ADMIN') OR is_superuser = 1)
  ) >= 3;
END;

CREATE TRIGGER IF NOT EXISTS trg_users_max_admins_upd
BEFORE UPDATE OF is_active, role, is_superuser ON users
FOR EACH ROW
WHEN NEW.is_active = 1 AND (NEW.role IN ('TECH_ADMIN', 'FINANCE_ADMIN') OR NEW.is_superuser = 1)
BEGIN
  SELECT RAISE(ABORT, 'MAX_ADMINS_EXCEEDED')
  WHERE (
    SELECT COUNT(*) FROM users
    WHERE id != OLD.id AND is_active = 1 AND (role IN ('TECH_ADMIN', 'FINANCE_ADMIN') OR is_superuser = 1)
  ) >= 3;
END;
