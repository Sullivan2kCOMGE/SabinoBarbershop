CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  role TEXT NOT NULL DEFAULT 'barber',
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS admin_registration_requests (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
  duration_minutes INTEGER CHECK(duration_minutes IS NULL OR duration_minutes BETWEEN 5 AND 480),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS professionals (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  specialty TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS opening_hours (
  weekday INTEGER PRIMARY KEY CHECK(weekday BETWEEN 0 AND 6),
  is_open INTEGER NOT NULL CHECK(is_open IN (0,1)),
  open_minute INTEGER NOT NULL,
  close_minute INTEGER NOT NULL,
  CHECK(open_minute BETWEEN 0 AND 1439),
  CHECK(close_minute BETWEEN 1 AND 1440),
  CHECK(close_minute > open_minute)
);

CREATE TABLE IF NOT EXISTS time_blocks (
  id INTEGER PRIMARY KEY,
  professional_id INTEGER REFERENCES professionals(id) ON DELETE CASCADE,
  block_date TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES admins(id),
  created_at TEXT NOT NULL,
  CHECK(start_minute >= 0 AND start_minute < 1440),
  CHECK(end_minute > start_minute AND end_minute <= 1440)
);

CREATE INDEX IF NOT EXISTS idx_blocks_date ON time_blocks(block_date);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
  periodicity TEXT NOT NULL DEFAULT 'monthly',
  benefits TEXT NOT NULL DEFAULT '',
  included_service_ids TEXT NOT NULL DEFAULT '[]',
  usage_limit INTEGER CHECK(usage_limit IS NULL OR usage_limit > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memberships (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  start_date TEXT NOT NULL,
  end_date TEXT,
  status TEXT NOT NULL CHECK(status IN ('active','pending','paused','expired','cancelled')),
  uses_count INTEGER NOT NULL DEFAULT 0 CHECK(uses_count >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(end_date IS NULL OR end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_memberships_customer ON memberships(customer_id, status);

CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  professional_id INTEGER NOT NULL REFERENCES professionals(id) ON DELETE RESTRICT,
  membership_id INTEGER REFERENCES memberships(id) ON DELETE RESTRICT,
  appointment_date TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  service_name TEXT NOT NULL,
  service_price_cents INTEGER NOT NULL,
  service_duration_minutes INTEGER NOT NULL,
  booking_type TEXT NOT NULL DEFAULT 'service' CHECK(booking_type IN ('service','membership')),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('pending','confirmed','completed','cancelled','no_show')),
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'public' CHECK(source IN ('public','admin')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(start_minute >= 0 AND end_minute > start_minute AND end_minute <= 1440)
);

CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(appointment_date, professional_id, start_minute);
CREATE INDEX IF NOT EXISTS idx_appointments_customer ON appointments(customer_id, appointment_date);

CREATE TABLE IF NOT EXISTS appointment_manage_tokens (
  id INTEGER PRIMARY KEY,
  appointment_id INTEGER NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  cancelled_at TEXT
);

CREATE TABLE IF NOT EXISTS booking_holds (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  professional_id INTEGER NOT NULL REFERENCES professionals(id) ON DELETE CASCADE,
  appointment_date TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  CHECK(start_minute >= 0 AND end_minute > start_minute AND end_minute <= 1440)
);

CREATE INDEX IF NOT EXISTS idx_booking_holds_expiry ON booking_holds(expires_at);
CREATE INDEX IF NOT EXISTS idx_booking_holds_slot ON booking_holds(appointment_date, professional_id, start_minute);

CREATE TABLE IF NOT EXISTS drinks (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drink_deliveries (
  id INTEGER PRIMARY KEY,
  appointment_id INTEGER NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE RESTRICT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  drink_id INTEGER NOT NULL REFERENCES drinks(id) ON DELETE RESTRICT,
  delivered_by INTEGER NOT NULL REFERENCES admins(id),
  notes TEXT NOT NULL DEFAULT '',
  delivered_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS membership_payments (
  id INTEGER PRIMARY KEY,
  membership_id INTEGER NOT NULL REFERENCES memberships(id) ON DELETE RESTRICT,
  amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
  paid_on TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'manual',
  notes TEXT NOT NULL DEFAULT '',
  recorded_by INTEGER NOT NULL REFERENCES admins(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_activity_logs (
  id INTEGER PRIMARY KEY,
  admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_activity_logs(created_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_owner ON admins(role) WHERE role = 'owner' AND status = 'active';

CREATE TABLE forj_revision (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL CONSTRAINT forj_revision_conflict CHECK (version >= 0)
);
INSERT INTO forj_revision VALUES (1, 0);

INSERT INTO opening_hours VALUES
(0, 1, 540, 1200), (1, 1, 540, 1200), (2, 1, 540, 1200), (3, 1, 540, 1200),
(4, 1, 540, 1200), (5, 1, 540, 1200), (6, 1, 540, 1200);

INSERT INTO settings VALUES
  ('drink_rules', '{"configured":false,"eligibleServiceIds":[],"scope":"","maxPerCustomer":null,"notes":""}', datetime('now')),
  ('initial_seed_done', '1', datetime('now'));
