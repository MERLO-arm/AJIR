-- AJIR Cameroun — Candidatures d'adhésion au mouvement AJIR (distinct de la billetterie conférence)
-- All timestamps are INTEGER (Unix epoch milliseconds UTC).

CREATE TABLE IF NOT EXISTS membership_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  age_bracket TEXT NOT NULL
    CHECK (age_bracket IN ('18-24', '25-30', '31-35', '36-40', '40+')),
  residence_zone TEXT NOT NULL DEFAULT 'CAMEROUN'
    CHECK (residence_zone IN ('CAMEROUN', 'DIASPORA')),
  city_country TEXT NOT NULL,
  profile_type TEXT NOT NULL
    CHECK (profile_type IN ('ETUDIANT', 'JEUNE_ACTIF', 'ENTREPRENEUR', 'INVESTISSEUR', 'MENTOR_EXPERT')),
  organization_sector TEXT NOT NULL DEFAULT '',
  linkedin_url TEXT NOT NULL DEFAULT '',
  engagement_type TEXT NOT NULL
    CHECK (engagement_type IN ('MEMBRE_ADHERENT', 'BENEVOLE_POLE', 'CLUB_UNIVERSITAIRE', 'MENTOR_INTERVENANT')),
  desired_grade TEXT NOT NULL
    CHECK (desired_grade IN ('EVEIL', 'BATISSEUR', 'INVESTISSEUR', 'LEADER')),
  interests_json TEXT NOT NULL DEFAULT '[]',
  preferred_pole TEXT NOT NULL DEFAULT '',
  motivation TEXT NOT NULL,
  referral_source TEXT NOT NULL DEFAULT '',
  accepted_charter INTEGER NOT NULL DEFAULT 1 CHECK (accepted_charter IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'NEW'
    CHECK (status IN ('NEW', 'REVIEWING', 'APPROVED', 'REJECTED')),
  admin_notes TEXT NOT NULL DEFAULT '',
  reviewed_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_membership_status_created
  ON membership_applications(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_membership_email
  ON membership_applications(email);
CREATE INDEX IF NOT EXISTS idx_membership_created
  ON membership_applications(created_at DESC);
