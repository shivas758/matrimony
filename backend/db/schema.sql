-- Matrimony Agents App — PostgreSQL 16 schema
-- Applied automatically on first container start (mounted into docker-entrypoint-initdb.d)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ===== Master tables =====
CREATE TABLE communities (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- Profession headings ("IT & Software", …) — SPEC §9.25 B. Admin-editable;
-- only professions are stored on profiles. (Also in db/migrations/017_*.sql.)
CREATE TABLE profession_groups (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE professions (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  group_id INT REFERENCES profession_groups(id),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);
CREATE INDEX idx_professions_group ON professions(group_id);

CREATE TABLE educations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE marital_statuses (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE zodiac_signs (
  id SERIAL PRIMARY KEY,
  english_name TEXT NOT NULL UNIQUE,
  indian_name TEXT NOT NULL UNIQUE,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE nakshatrams (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- Skin complexion (Indian matrimony convention). Also in db/migrations/002_*.sql.
CREATE TABLE complexions (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- Countries an NRI profile can live in. Admin extends the list from the app.
CREATE TABLE countries (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- Religion. Also in db/migrations/004_*.sql.
CREATE TABLE religions (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- Languages: one list serves both mother tongue and known languages.
CREATE TABLE languages (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- Food habit (Vegetarian, Non-Vegetarian, Eggetarian, ...).
CREATE TABLE food_habits (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- Occupation type (Private job, Government job, Business, ...). Also in db/migrations/005_*.sql.
CREATE TABLE occupation_types (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- Subcastes belong to exactly one community. Agents create them by typing on
-- the profile form (find-or-create, case-insensitive); admins manage them from
-- the master editor. Not seeded. (Also in db/migrations/001_subcastes.sql.)
CREATE TABLE subcastes (
  id SERIAL PRIMARY KEY,
  community_id INT NOT NULL REFERENCES communities(id),
  name TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (community_id, name)
);
CREATE UNIQUE INDEX uq_subcastes_community_lower_name ON subcastes (community_id, lower(name));

-- Indian states / union territories with the 2-letter code that starts an
-- agent code (SPEC §9.18 B). Also in db/migrations/010_*.sql.
CREATE TABLE states (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z]{2}$'),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- ===== Agents =====
CREATE TABLE agents (
  id SERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  agency_name TEXT,
  role TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('agent','admin')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended')),
  -- Set when an admin hands out a temporary password; every data route is
  -- blocked (403 password_change_required) until the agent picks a new one.
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  city TEXT,                   -- shown in the customer-facing agent directory (SPEC §9)
  -- Per-agent public registration link: /r/:token (SPEC §9.3).
  registration_token TEXT UNIQUE DEFAULT encode(gen_random_bytes(12), 'hex'),
  -- Agent code (SPEC §9.18 B): STATE + NUMBER + LETTER(S) — KA1A, KA1B … Chosen
  -- state and code are permanent; NULL until the agent picks a state.
  state_id INT REFERENCES states(id),
  agent_code TEXT,
  -- Sequence for this agent's profile IDs (GN-KA1A-A001 …); only counts up.
  profile_seq INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_agents_agent_code ON agents(agent_code) WHERE agent_code IS NOT NULL;

-- Per-state sequence for agent codes. Only counts up, so a code is never
-- reused — also not after an agent is deleted.
CREATE TABLE agent_code_counters (
  state_id INT PRIMARY KEY REFERENCES states(id),
  last_seq INT NOT NULL DEFAULT 0
);

-- ===== Customers (Gandharva app accounts, SPEC §9) =====
-- A customer signs up as a 'guest' (phone + OTP, no agent), links one agent
-- and is 'pending' until that agent approves (SPEC §9.12). Login is phone +
-- OTP (no password). One profile per customer (profiles.customer_id; SPEC §9.17).
CREATE TABLE customers (
  id SERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  agent_id INT REFERENCES agents(id),        -- NULL only while guest
  status TEXT NOT NULL DEFAULT 'pending'
    CONSTRAINT customers_status_check CHECK (status IN ('guest','pending','active','rejected','suspended')),
  source TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app','form')),
  phone_verified_at TIMESTAMPTZ,
  approved_by INT REFERENCES agents(id),
  approved_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT customers_agent_required CHECK (status = 'guest' OR agent_id IS NOT NULL)
);
CREATE INDEX idx_customers_agent_status ON customers(agent_id, status);

-- One-time codes for agent signup and customer login (SPEC §9.1).
CREATE TABLE otp_codes (
  id SERIAL PRIMARY KEY,
  phone TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('agent_signup','customer_login')),
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_otp_codes_phone ON otp_codes(phone, purpose, created_at DESC);

-- "Forgot password" (SPEC §4 Auth). The agent asks from the login screen; an
-- admin sees the name + phone, verifies out of band, and sets a temporary
-- password (POST /admin/password-resets/:id/approve).
CREATE TABLE password_reset_requests (
  id SERIAL PRIMARY KEY,
  agent_id INT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by INT REFERENCES agents(id),
  decided_at TIMESTAMPTZ
);
CREATE INDEX idx_password_reset_requests_agent ON password_reset_requests(agent_id, status);

CREATE TABLE agent_communities (
  agent_id INT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  community_id INT NOT NULL REFERENCES communities(id),
  PRIMARY KEY (agent_id, community_id)
);

CREATE TABLE community_change_requests (
  id SERIAL PRIMARY KEY,
  agent_id INT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  community_id INT NOT NULL REFERENCES communities(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by INT REFERENCES agents(id),
  decided_at TIMESTAMPTZ,
  -- >0: a community beyond the free three — needs its UPI payment (SPEC §9.20 C)
  fee_paise INT NOT NULL DEFAULT 0 CHECK (fee_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===== Profiles =====
CREATE TABLE profiles (
  id SERIAL PRIMARY KEY,
  -- NULL only for a customer's profile before they link an agent (SPEC §9.23 C).
  uploaded_by INT REFERENCES agents(id),
  full_name TEXT NOT NULL,
  gender TEXT NOT NULL CHECK (gender IN ('bride','groom')),
  dob DATE NOT NULL,
  height_cm INT,
  marital_status_id INT REFERENCES marital_statuses(id),
  community_id INT NOT NULL REFERENCES communities(id),
  subcaste_id INT REFERENCES subcastes(id),  -- must belong to community_id (API-enforced)
  gothram TEXT,
  education_id INT REFERENCES educations(id),
  education_details TEXT,      -- free text, e.g. "B.Tech CSE, JNTU 2018"
  profession_id INT REFERENCES professions(id),
  profession_details TEXT,     -- free text, e.g. "Senior developer at TCS"
  work_place TEXT,             -- PROTECTED since 005: the exact work place is "on request"
  work_country_id INT REFERENCES countries(id),   -- public coarse location (with nri_country)
  occupation_type_id INT REFERENCES occupation_types(id),
  income_text TEXT,
  other_income TEXT,
  nationality_id INT REFERENCES countries(id),
  weight_kg INT,
  complexion_id INT REFERENCES complexions(id),
  is_nri BOOLEAN NOT NULL DEFAULT FALSE,
  nri_country_id INT REFERENCES countries(id),
  nri_place TEXT,              -- city / area abroad, only when is_nri
  zodiac_id INT REFERENCES zodiac_signs(id),
  nakshatram_id INT REFERENCES nakshatrams(id),
  birth_time TIME,             -- horoscope: time of birth (public, like star/rasi)
  birth_place TEXT,            -- PROTECTED since 005 (with birth_state / birth_country_id)
  birth_state TEXT,
  birth_country_id INT REFERENCES countries(id),
  religion_id INT REFERENCES religions(id),
  mother_tongue_id INT REFERENCES languages(id),
  food_habit_id INT REFERENCES food_habits(id),
  about TEXT,
  -- PROTECTED FIELDS ("on request", SPEC §3.2): never in list APIs, shares,
  -- downloads, or public pages. Shown in-app only to the uploader, admins, an
  -- approved contact request, or (Gandharva) a customer whose interest was accepted.
  has_siblings BOOLEAN,        -- NULL = not recorded, FALSE = none, TRUE = see below
  siblings_count INT CHECK (siblings_count IS NULL OR (siblings_count >= 0 AND siblings_count <= 20)),
  siblings_details TEXT,
  elder_sisters INT CHECK (elder_sisters IS NULL OR (elder_sisters >= 0 AND elder_sisters <= 20)),
  younger_sisters INT CHECK (younger_sisters IS NULL OR (younger_sisters >= 0 AND younger_sisters <= 20)),
  elder_brothers INT CHECK (elder_brothers IS NULL OR (elder_brothers >= 0 AND elder_brothers <= 20)),
  younger_brothers INT CHECK (younger_brothers IS NULL OR (younger_brothers >= 0 AND younger_brothers <= 20)),
  family_details TEXT,
  property_share TEXT,
  property_details TEXT,
  city TEXT,                   -- native place (city / town / village)
  state TEXT,                  -- native place (state)
  father_name TEXT,
  father_occupation TEXT,
  father_phone TEXT,
  mother_name TEXT,
  mother_occupation TEXT,
  mother_phone TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  -- The Gandharva account this profile belongs to (one profile per customer).
  customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
  -- When the ₹150 registration fee for this customer profile was paid
  -- (SPEC §9.12). Unpaid customer profiles stay 'hidden'.
  paid_at TIMESTAMPTZ,
  -- Customer / profile ID (SPEC §9.18 C): GN-<agent code>-<letter><3 digits>,
  -- e.g. GN-KA1A-A001. Permanent; shown to the owner side only (it carries the
  -- agent's code). NULL until the profile's agent has a code.
  profile_code TEXT,
  -- Privacy toggles (SPEC §9.18 D): the details the family switched off —
  -- keys of PRIVACY_FIELDS in src/lib/privacy.js. They behave like the
  -- protected fields: shown only after approval.
  hidden_fields TEXT[] NOT NULL DEFAULT '{}',
  -- Community audience (SPEC §9.18 E): extra communities the profile is shown
  -- to. Its own community is always included and is not stored in the list.
  audience_all BOOLEAN NOT NULL DEFAULT FALSE,
  audience_community_ids INT[] NOT NULL DEFAULT '{}',
  -- 'on_hold' = talks in progress: hidden from other agents like engaged/married,
  -- except the agent whose hold request was approved (see hold_requests).
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','engaged','married','hidden','on_hold')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_profiles_community_status ON profiles(community_id, status);
CREATE INDEX idx_profiles_gender_dob ON profiles(gender, dob);
CREATE INDEX idx_profiles_subcaste ON profiles(subcaste_id);
CREATE INDEX idx_profiles_nri ON profiles(is_nri, nri_country_id);
CREATE INDEX idx_profiles_height ON profiles(height_cm);
CREATE INDEX idx_profiles_religion ON profiles(religion_id);
CREATE INDEX idx_profiles_mother_tongue ON profiles(mother_tongue_id);
CREATE INDEX idx_profiles_food_habit ON profiles(food_habit_id);
CREATE INDEX idx_profiles_customer ON profiles(customer_id) WHERE customer_id IS NOT NULL;
-- One profile per customer (SPEC §9.17, migration 009).
CREATE UNIQUE INDEX uq_profiles_one_per_customer ON profiles(customer_id) WHERE customer_id IS NOT NULL;
CREATE UNIQUE INDEX uq_profiles_profile_code ON profiles(profile_code) WHERE profile_code IS NOT NULL;
CREATE INDEX idx_profiles_audience ON profiles USING GIN (audience_community_ids);
CREATE INDEX idx_profiles_work_country ON profiles(work_country_id);
CREATE INDEX idx_profiles_occupation_type ON profiles(occupation_type_id);

-- Registration form: education by level, each with a country (SPEC §9).
CREATE TABLE profile_education_levels (
  profile_id INT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('below_10th','10th','intermediate','graduation','post_graduation')),
  details TEXT,
  country_id INT REFERENCES countries(id),
  PRIMARY KEY (profile_id, level)
);

-- Languages a person knows (M:N). Mother tongue is the single column above.
CREATE TABLE profile_languages (
  profile_id INT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  language_id INT NOT NULL REFERENCES languages(id),
  PRIMARY KEY (profile_id, language_id)
);

CREATE TABLE profile_photos (
  id SERIAL PRIMARY KEY,
  profile_id INT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INT NOT NULL DEFAULT 0
);

-- ===== Contact access workflow =====
CREATE TABLE contact_requests (
  id SERIAL PRIMARY KEY,
  profile_id INT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  requester_id INT NOT NULL REFERENCES agents(id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','revoked','expired')),
  note TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by INT REFERENCES agents(id),
  decided_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ  -- set to decided_at + CONTACT_ACCESS_DAYS on approval (3 days, SPEC §9.26)
);
CREATE INDEX idx_contact_requests_profile ON contact_requests(profile_id, requester_id, status);

-- ===== Hold workflow =====
-- Any agent may ask to put a profile on hold (their client is in talks). The
-- uploader or an admin approves/rejects; the uploader, an admin or the holder
-- releases it. Holds placed by the uploader/admin themselves are approved at
-- once. Rows are never deleted — they are the hold log (CLAUDE.md rule 5).
CREATE TABLE hold_requests (
  id SERIAL PRIMARY KEY,
  profile_id INT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  requester_id INT NOT NULL REFERENCES agents(id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','cancelled','released')),
  note TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by INT REFERENCES agents(id),
  decided_at TIMESTAMPTZ,
  released_by INT REFERENCES agents(id),
  released_at TIMESTAMPTZ
);
CREATE INDEX idx_hold_requests_profile ON hold_requests(profile_id, status);
CREATE INDEX idx_hold_requests_requester ON hold_requests(requester_id, status);

-- ===== Sharing =====
CREATE TABLE share_tokens (
  id SERIAL PRIMARY KEY,
  profile_id INT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(16), 'hex'),
  created_by INT NOT NULL REFERENCES agents(id),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE share_logs (
  id SERIAL PRIMARY KEY,
  profile_id INT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  agent_id INT NOT NULL REFERENCES agents(id),
  method TEXT NOT NULL CHECK (method IN ('whatsapp','download','link','pdf')),
  shared_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===== Shortlists =====
CREATE TABLE shortlists (
  id SERIAL PRIMARY KEY,
  agent_id INT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  profile_id INT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  client_label TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (agent_id, profile_id, client_label)
);

-- ===== Customer interests (SPEC §9.4) =====
-- A customer marks "interested"; the target profile's uploader (or an admin)
-- accepts or declines. Acceptance unlocks the on-request fields for the
-- customer for CONTACT_ACCESS_DAYS (access_expires_at) and auto-grants contact access to
-- the customer's agent (a contact_requests row, so the log stays complete).
CREATE TABLE customer_interests (
  id SERIAL PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  profile_id INT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','declined','withdrawn','revoked')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by INT REFERENCES agents(id),
  decided_at TIMESTAMPTZ,
  access_expires_at TIMESTAMPTZ,
  -- Which of the customer's profiles is interested (SPEC §9.12).
  from_profile_id INT REFERENCES profiles(id) ON DELETE SET NULL,
  UNIQUE (customer_id, profile_id)
);
CREATE INDEX idx_customer_interests_profile ON customer_interests(profile_id, status);
CREATE INDEX idx_customer_interests_from ON customer_interests(from_profile_id);

-- ===== Payments (SPEC §9.12) =====
-- One row per checkout attempt for the per-profile registration fee.
-- provider: 'mock' (default, nothing charged), 'razorpay', or 'waived'
-- (profiles grandfathered by migration 006).
CREATE TABLE payments (
  id SERIAL PRIMARY KEY,
  customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
  profile_id INT REFERENCES profiles(id) ON DELETE SET NULL,
  -- 'extra_community': an agent's fee for a community beyond the free three (SPEC §9.20 C)
  purpose TEXT NOT NULL DEFAULT 'profile_registration'
    CONSTRAINT payments_purpose_check CHECK (purpose IN ('profile_registration','extra_community')),
  amount_paise INT NOT NULL CHECK (amount_paise >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  -- 'upi': paid straight to the owner's UPI ID, verified by an admin (SPEC §9.20)
  -- 'phonepe': PhonePe Payment Gateway checkout page (SPEC §9.27)
  provider TEXT NOT NULL CONSTRAINT payments_provider_check CHECK (provider IN ('mock','razorpay','waived','cash','upi','gift','phonepe')),
  -- 'submitted': UPI payer entered the UTR, waiting for an admin (SPEC §9.20)
  -- 'refund_due': money that arrived for an already-paid / deleted profile (SPEC §9.19 B)
  status TEXT NOT NULL DEFAULT 'created'
    CONSTRAINT payments_status_check CHECK (status IN ('created','submitted','paid','failed','refund_due')),
  provider_order_id TEXT,
  provider_payment_id TEXT,
  recorded_by INT REFERENCES agents(id),     -- 'cash': the agent who took it (SPEC §9.13)
  note TEXT,
  -- extra_community payments belong to an agent and their request (SPEC §9.20 C)
  agent_id INT REFERENCES agents(id) ON DELETE SET NULL,
  community_request_id INT REFERENCES community_change_requests(id) ON DELETE SET NULL,
  -- 'upi': the payer's UPI reference and the admin's verification (SPEC §9.20)
  utr TEXT,
  submitted_at TIMESTAMPTZ,
  verified_by INT REFERENCES agents(id),
  verified_at TIMESTAMPTZ,
  reject_reason TEXT,
  -- 'phonepe' (SPEC §9.27): the checkout page the app opens and until when it can be paid;
  -- PhonePe's own order id (provider_order_id is OUR merchantOrderId); 'sandbox' = test
  -- keys, no real money moved, or 'production'
  checkout_url TEXT,
  checkout_expires_at TIMESTAMPTZ,
  gateway_order_id TEXT,
  provider_env TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ
);
CREATE INDEX idx_payments_customer ON payments(customer_id, created_at DESC);
CREATE UNIQUE INDEX uq_payments_profile_paid ON payments(profile_id)
  WHERE status = 'paid' AND purpose = 'profile_registration';
CREATE UNIQUE INDEX uq_payments_razorpay_order ON payments(provider_order_id)
  WHERE provider = 'razorpay';
CREATE UNIQUE INDEX uq_payments_phonepe_order ON payments(provider_order_id)
  WHERE provider = 'phonepe';
CREATE INDEX idx_payments_phonepe_open ON payments(created_at)
  WHERE provider = 'phonepe' AND status IN ('created','failed');
CREATE UNIQUE INDEX uq_payments_utr ON payments(utr)
  WHERE utr IS NOT NULL AND status IN ('submitted','paid');
CREATE INDEX idx_payments_status_submitted ON payments(submitted_at) WHERE status = 'submitted';
CREATE INDEX idx_payments_agent ON payments(agent_id) WHERE agent_id IS NOT NULL;

-- Account deletion requests from the public page /delete-account (SPEC §9.20 F, Google Play rule).
CREATE TABLE account_deletion_requests (
  id SERIAL PRIMARY KEY,
  app TEXT NOT NULL CHECK (app IN ('customer','agent')),
  phone TEXT NOT NULL,
  full_name TEXT,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','rejected')),
  handled_by INT REFERENCES agents(id) ON DELETE SET NULL,
  handled_at TIMESTAMPTZ,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_account_deletion_pending ON account_deletion_requests(created_at)
  WHERE status = 'pending';

-- ===== Deleting a paid customer profile (SPEC §9.13) =====
-- The customer asks; their agent (or an admin) approves, which deletes it.
CREATE TABLE profile_delete_requests (
  id SERIAL PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  profile_id INT REFERENCES profiles(id) ON DELETE SET NULL,
  profile_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','cancelled')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by INT REFERENCES agents(id),
  decided_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX uq_profile_delete_pending ON profile_delete_requests(profile_id)
  WHERE status = 'pending';
CREATE INDEX idx_profile_delete_requests_customer ON profile_delete_requests(customer_id, status);

-- ===== Push notification devices (SPEC §9.16) =====
CREATE TABLE push_devices (
  id SERIAL PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  app TEXT NOT NULL CHECK (app IN ('mediator','gandharva')),
  agent_id INT REFERENCES agents(id) ON DELETE CASCADE,
  customer_id INT REFERENCES customers(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cursor_at TIMESTAMPTZ NOT NULL DEFAULT now(),   -- feed items newer than this get pushed
  CONSTRAINT push_devices_one_owner CHECK ((agent_id IS NULL) <> (customer_id IS NULL))
);
CREATE INDEX idx_push_devices_agent ON push_devices(agent_id);
CREATE INDEX idx_push_devices_customer ON push_devices(customer_id);

-- ===== Agent change (SPEC §9.6) =====
-- The customer picks a new agent; the CURRENT agent (or an admin) approves,
-- which moves the customer and their profile to the new agent.
CREATE TABLE agent_change_requests (
  id SERIAL PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  from_agent_id INT NOT NULL REFERENCES agents(id),
  to_agent_id INT NOT NULL REFERENCES agents(id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','cancelled')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by INT REFERENCES agents(id),
  decided_at TIMESTAMPTZ
);
CREATE INDEX idx_agent_change_requests_customer ON agent_change_requests(customer_id, status);
CREATE INDEX idx_agent_change_requests_from ON agent_change_requests(from_agent_id, status);

-- =====================================================================
-- SEED DATA (starter lists; admin will expand from the app)
-- =====================================================================

INSERT INTO zodiac_signs (english_name, indian_name, sort_order) VALUES
 ('Aries','Mesha',1), ('Taurus','Vrishabha',2), ('Gemini','Mithuna',3),
 ('Cancer','Karka',4), ('Leo','Simha',5), ('Virgo','Kanya',6),
 ('Libra','Tula',7), ('Scorpio','Vrischika',8), ('Sagittarius','Dhanu',9),
 ('Capricorn','Makara',10), ('Aquarius','Kumbha',11), ('Pisces','Meena',12);

INSERT INTO nakshatrams (name, sort_order) VALUES
 ('Ashwini',1),('Bharani',2),('Krittika',3),('Rohini',4),('Mrigashira',5),
 ('Ardra',6),('Punarvasu',7),('Pushya',8),('Ashlesha',9),('Magha',10),
 ('Purva Phalguni',11),('Uttara Phalguni',12),('Hasta',13),('Chitra',14),
 ('Swati',15),('Vishakha',16),('Anuradha',17),('Jyeshtha',18),('Mula',19),
 ('Purva Ashadha',20),('Uttara Ashadha',21),('Shravana',22),('Dhanishta',23),
 ('Shatabhisha',24),('Purva Bhadrapada',25),('Uttara Bhadrapada',26),('Revati',27);

-- States / union territories (SPEC §9.18 B). The first six are the bureau's
-- home region; the rest follow alphabetically.
INSERT INTO states (name, code, sort_order) VALUES
 ('Karnataka','KA',1), ('Andhra Pradesh','AP',2), ('Telangana','TS',3), ('Tamil Nadu','TN',4),
 ('Kerala','KL',5), ('Maharashtra','MH',6),
 ('Andaman and Nicobar Islands','AN',10), ('Arunachal Pradesh','AR',11), ('Assam','AS',12),
 ('Bihar','BR',13), ('Chandigarh','CH',14), ('Chhattisgarh','CG',15),
 ('Dadra and Nagar Haveli and Daman and Diu','DD',16), ('Delhi','DL',17), ('Goa','GA',18),
 ('Gujarat','GJ',19), ('Haryana','HR',20), ('Himachal Pradesh','HP',21),
 ('Jammu and Kashmir','JK',22), ('Jharkhand','JH',23), ('Ladakh','LA',24), ('Lakshadweep','LD',25),
 ('Madhya Pradesh','MP',26), ('Manipur','MN',27), ('Meghalaya','ML',28), ('Mizoram','MZ',29),
 ('Nagaland','NL',30), ('Odisha','OD',31), ('Puducherry','PY',32), ('Punjab','PB',33),
 ('Rajasthan','RJ',34), ('Sikkim','SK',35), ('Tripura','TR',36), ('Uttar Pradesh','UP',37),
 ('Uttarakhand','UK',38), ('West Bengal','WB',39);

INSERT INTO marital_statuses (name, sort_order) VALUES
 ('Unmarried',1),('Widowed',2),('Divorced',3),('Awaiting Divorce',4),('Second Marriage',5);

INSERT INTO complexions (name, sort_order) VALUES
 ('Very Fair',1),('Fair',2),('Wheatish',3),('Wheatish Brown',4),('Dark',5);

INSERT INTO countries (name, sort_order) VALUES
 ('India',0),('United States',1),('United Kingdom',2),('Australia',3),('Canada',4),('Germany',5),
 ('France',6),('Russia',7),('United Arab Emirates',8),('Saudi Arabia',9),('Qatar',10),
 ('Kuwait',11),('Oman',12),('Bahrain',13),('Singapore',14),('Malaysia',15),
 ('New Zealand',16),('Ireland',17),('Netherlands',18),('Switzerland',19),('Sweden',20),
 ('Italy',21),('Japan',22),('South Africa',23),('Other',99);

INSERT INTO religions (name, sort_order) VALUES
 ('Hindu',1),('Muslim',2),('Christian',3),('Sikh',4),('Jain',5),('Buddhist',6),
 ('Parsi',7),('Jewish',8),('Other',99);

INSERT INTO languages (name, sort_order) VALUES
 ('Telugu',1),('Hindi',2),('English',3),('Tamil',4),('Kannada',5),('Malayalam',6),
 ('Marathi',7),('Gujarati',8),('Bengali',9),('Punjabi',10),('Urdu',11),('Odia',12),
 ('Konkani',13),('Tulu',14),('Rajasthani',15),('Bhojpuri',16),('Assamese',17),
 ('Sanskrit',18),('Other',99);

INSERT INTO food_habits (name, sort_order) VALUES
 ('Vegetarian',1),('Non-Vegetarian',2),('Eggetarian',3),('Fish only (Pescatarian)',4),
 ('Occasionally Non-Veg',5),('Jain',6),('Vegan',7);

INSERT INTO occupation_types (name, sort_order) VALUES
 ('Private job',1),('Government job',2),('Business',3),('Self-employed',4),
 ('Professional (Doctor / Lawyer / CA)',5),('Farmer / Agriculture',6),('Student',7),
 ('Not working',8),('Other',99);

INSERT INTO educations (name, sort_order) VALUES
 ('Below 10th',1),('10th',2),('Intermediate / 12th',3),('Diploma',4),('Graduate',5),
 ('Post Graduate',6),('B.Tech / B.E.',7),('M.Tech / M.E.',8),('MBBS',9),('MD / MS',10),
 ('BDS',11),('B.Pharm',12),('CA / CS / ICWA',13),('LLB / LLM',14),('MBA',15),('PhD',16);

-- Professions under headings (SPEC §9.25 B) — the same one-time block as
-- db/migrations/017_profession_groups.sql.
DO $$
DECLARE
  others_id INT;
BEGIN
  IF EXISTS (SELECT 1 FROM profession_groups) THEN
    RETURN; -- seeded before: leave the admins' edits alone
  END IF;

  INSERT INTO profession_groups (name, sort_order) VALUES
    ('IT & Software', 1),
    ('Medical & Healthcare', 2),
    ('Engineering & Core Sectors', 3),
    ('Finance, Banking & Accounting', 4),
    ('Government, Defense & Law', 5),
    ('Education & Research', 6),
    ('Business, Sales & Marketing', 7),
    ('Media, Arts & Entertainment', 8),
    ('Aviation, Hospitality & Travel', 9),
    ('Corporate, HR & Operations', 10),
    ('Agriculture, Trades & Others', 11),
    ('Not Working / Others', 12);

  -- The old 'Not Working' row becomes the new 'Not working' (same id, so its
  -- profiles stay put); 'Homemaker' and 'Other' are reused by name below.
  UPDATE professions SET name = 'Not working'
   WHERE name = 'Not Working' AND NOT EXISTS (SELECT 1 FROM professions WHERE name = 'Not working');

  INSERT INTO professions (name, group_id, sort_order, active)
  SELECT v.name, g.id, v.sort_order, TRUE
    FROM (VALUES
      ('IT & Software', 'Software Developer / Engineer', 1),
      ('IT & Software', 'Full Stack / Frontend / Backend Developer', 2),
      ('IT & Software', 'Data Scientist / Data Analyst', 3),
      ('IT & Software', 'AI / Machine Learning Engineer', 4),
      ('IT & Software', 'Cloud Architect / DevOps Engineer', 5),
      ('IT & Software', 'Cybersecurity Analyst', 6),
      ('IT & Software', 'UI / UX Designer', 7),
      ('IT & Software', 'Product Manager / Project Manager', 8),
      ('IT & Software', 'IT Consultant / System Administrator', 9),
      ('IT & Software', 'Database Administrator (DBA)', 10),
      ('IT & Software', 'Quality Assurance (QA) / Software Tester', 11),
      ('IT & Software', 'Network Engineer', 12),
      ('IT & Software', 'Web Designer / Developer', 13),

      ('Medical & Healthcare', 'Doctor / Physician', 1),
      ('Medical & Healthcare', 'Surgeon', 2),
      ('Medical & Healthcare', 'Dentist', 3),
      ('Medical & Healthcare', 'Pharmacist', 4),
      ('Medical & Healthcare', 'Nurse', 5),
      ('Medical & Healthcare', 'Physiotherapist', 6),
      ('Medical & Healthcare', 'Lab Technician / Radiographer', 7),
      ('Medical & Healthcare', 'Ayurveda / Homeopathy Doctor', 8),
      ('Medical & Healthcare', 'Veterinary Doctor', 9),
      ('Medical & Healthcare', 'Psychologist / Counsellor', 10),
      ('Medical & Healthcare', 'Hospital Administrator', 11),

      ('Engineering & Core Sectors', 'Civil Engineer', 1),
      ('Engineering & Core Sectors', 'Mechanical Engineer', 2),
      ('Engineering & Core Sectors', 'Electrical / Electronics Engineer', 3),
      ('Engineering & Core Sectors', 'Chemical Engineer', 4),
      ('Engineering & Core Sectors', 'Aerospace / Aeronautical Engineer', 5),
      ('Engineering & Core Sectors', 'Automobile Engineer', 6),
      ('Engineering & Core Sectors', 'Biotechnology / Biomedical Engineer', 7),
      ('Engineering & Core Sectors', 'Architect / Urban Planner', 8),
      ('Engineering & Core Sectors', 'Interior Designer', 9),
      ('Engineering & Core Sectors', 'Industrial / Production Engineer', 10),
      ('Engineering & Core Sectors', 'Marine Engineer', 11),
      ('Engineering & Core Sectors', 'Mining / Petroleum Engineer', 12),
      ('Engineering & Core Sectors', 'Other Engineer', 13),

      ('Finance, Banking & Accounting', 'Chartered Accountant (CA)', 1),
      ('Finance, Banking & Accounting', 'Company Secretary (CS)', 2),
      ('Finance, Banking & Accounting', 'Cost and Management Accountant (CMA)', 3),
      ('Finance, Banking & Accounting', 'Banker / Bank Officer / Clerk', 4),
      ('Finance, Banking & Accounting', 'Accountant / Auditor', 5),
      ('Finance, Banking & Accounting', 'Financial Analyst / Investment Banker', 6),
      ('Finance, Banking & Accounting', 'Insurance Advisor / Agent', 7),
      ('Finance, Banking & Accounting', 'Stock Broker / Trader', 8),
      ('Finance, Banking & Accounting', 'Tax Consultant', 9),

      ('Government, Defense & Law', 'IAS / IPS / IFS / IRS Officer', 1),
      ('Government, Defense & Law', 'State Government Officer (Group 1, 2, 3, 4)', 2),
      ('Government, Defense & Law', 'Police / Law Enforcement Officer', 3),
      ('Government, Defense & Law', 'Indian Army / Navy / Air Force Officer', 4),
      ('Government, Defense & Law', 'Paramilitary Forces (CRPF, BSF, CISF)', 5),
      ('Government, Defense & Law', 'Judge / Magistrate', 6),
      ('Government, Defense & Law', 'Lawyer / Advocate / Legal Advisor', 7),
      ('Government, Defense & Law', 'Public Prosecutor', 8),
      ('Government, Defense & Law', 'Railway Employee', 9),
      ('Government, Defense & Law', 'Postal Department Employee', 10),
      ('Government, Defense & Law', 'Other Government Employee', 11),

      ('Education & Research', 'Professor / Lecturer / Assistant Professor', 1),
      ('Education & Research', 'School Teacher (Primary / High School)', 2),
      ('Education & Research', 'Principal / Dean / Director', 3),
      ('Education & Research', 'Research Scholar / Scientist', 4),
      ('Education & Research', 'Academic Counselor', 5),
      ('Education & Research', 'Librarian', 6),
      ('Education & Research', 'Private Tutor / Coach', 7),

      ('Business, Sales & Marketing', 'Business Owner / Proprietor', 1),
      ('Business, Sales & Marketing', 'Startup Founder / Co-Founder', 2),
      ('Business, Sales & Marketing', 'CEO / CFO / COO / CTO / Managing Director', 3),
      ('Business, Sales & Marketing', 'Marketing Manager / Executive', 4),
      ('Business, Sales & Marketing', 'Digital Marketing Specialist / SEO Expert', 5),
      ('Business, Sales & Marketing', 'Sales Manager / Business Development Executive', 6),
      ('Business, Sales & Marketing', 'Retail Store Owner / Merchant', 7),
      ('Business, Sales & Marketing', 'Real Estate Developer / Broker', 8),
      ('Business, Sales & Marketing', 'Import / Export Trader', 9),
      ('Business, Sales & Marketing', 'Franchise Owner', 10),
      ('Business, Sales & Marketing', 'Distributor / Wholesaler', 11),

      ('Media, Arts & Entertainment', 'Journalist / News Reporter / Anchor', 1),
      ('Media, Arts & Entertainment', 'Actor / Model', 2),
      ('Media, Arts & Entertainment', 'Film Director / Producer / Editor', 3),
      ('Media, Arts & Entertainment', 'Photographer / Videographer', 4),
      ('Media, Arts & Entertainment', 'Graphic Designer / Animator / VFX Artist', 5),
      ('Media, Arts & Entertainment', 'Musician / Singer / Dancer', 6),
      ('Media, Arts & Entertainment', 'Content Writer / Blogger', 7),
      ('Media, Arts & Entertainment', 'Fashion Designer', 8),
      ('Media, Arts & Entertainment', 'YouTuber / Content Creator', 9),

      ('Aviation, Hospitality & Travel', 'Pilot / Co-Pilot', 1),
      ('Aviation, Hospitality & Travel', 'Flight Attendant / Cabin Crew', 2),
      ('Aviation, Hospitality & Travel', 'Aircraft Maintenance Engineer', 3),
      ('Aviation, Hospitality & Travel', 'Hotel Manager / Hospitality Executive', 4),
      ('Aviation, Hospitality & Travel', 'Chef / Culinary Artist', 5),
      ('Aviation, Hospitality & Travel', 'Travel Agent / Tour Operator', 6),
      ('Aviation, Hospitality & Travel', 'Restaurant / Cafe Owner', 7),

      ('Corporate, HR & Operations', 'HR Manager / Recruiter', 1),
      ('Corporate, HR & Operations', 'Operations Manager', 2),
      ('Corporate, HR & Operations', 'Supply Chain / Logistics Manager', 3),
      ('Corporate, HR & Operations', 'Customer Support / BPO / KPO Executive', 4),
      ('Corporate, HR & Operations', 'Administrative Officer / Executive Assistant', 5),
      ('Corporate, HR & Operations', 'Quality Control Inspector', 6),
      ('Corporate, HR & Operations', 'Private Company Employee', 7),

      ('Agriculture, Trades & Others', 'Farmer / Agriculturist', 1),
      ('Agriculture, Trades & Others', 'Dairy / Poultry Farm Owner', 2),
      ('Agriculture, Trades & Others', 'Horticulturist', 3),
      ('Agriculture, Trades & Others', 'Electrician / Plumber / Carpenter', 4),
      ('Agriculture, Trades & Others', 'Technician / Mechanic', 5),
      ('Agriculture, Trades & Others', 'Beautician / Makeup Artist', 6),
      ('Agriculture, Trades & Others', 'Fitness Trainer / Yoga Instructor', 7),
      ('Agriculture, Trades & Others', 'Sports Person / Athlete / Coach', 8),
      ('Agriculture, Trades & Others', 'Priest / Astrologer', 9),
      ('Agriculture, Trades & Others', 'Driver / Transport Operator', 10),

      ('Not Working / Others', 'Homemaker', 1),
      ('Not Working / Others', 'Student', 2),
      ('Not Working / Others', 'Not working', 3),
      ('Not Working / Others', 'Other', 4)
    ) AS v(group_name, name, sort_order)
    JOIN profession_groups g ON g.name = v.group_name
  ON CONFLICT (name) DO UPDATE
    SET group_id = EXCLUDED.group_id, sort_order = EXCLUDED.sort_order, active = TRUE;

  -- Existing profiles: old flat profession → closest new one (owner's choice).
  UPDATE profiles p
     SET profession_id = nw.id
    FROM (VALUES
      ('Software Engineer', 'Software Developer / Engineer'),
      ('Government Employee', 'Other Government Employee'),
      ('Private Employee', 'Private Company Employee'),
      ('Business', 'Business Owner / Proprietor'),
      ('Doctor', 'Doctor / Physician'),
      ('Teacher / Lecturer', 'School Teacher (Primary / High School)'),
      ('Engineer (Non-IT)', 'Other Engineer'),
      ('Lawyer', 'Lawyer / Advocate / Legal Advisor'),
      ('Chartered Accountant', 'Chartered Accountant (CA)'),
      ('Banker', 'Banker / Bank Officer / Clerk'),
      ('Agriculture', 'Farmer / Agriculturist'),
      ('Working Abroad', 'Other')
    ) AS m(old_name, new_name)
    JOIN professions od ON od.name = m.old_name AND od.group_id IS NULL
    JOIN professions nw ON nw.name = m.new_name
   WHERE p.profession_id = od.id;

  -- Old rows nobody uses any more go; any other ungrouped profession (one an
  -- admin added, still on a profile) is kept under "Not Working / Others" so it
  -- stays selectable — admins can move it to the right heading.
  DELETE FROM professions pr
   WHERE pr.group_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.profession_id = pr.id);
  SELECT id INTO others_id FROM profession_groups WHERE name = 'Not Working / Others';
  UPDATE professions
     SET group_id = others_id,
         sort_order = 100 + sort_order
   WHERE group_id IS NULL;
END $$;

-- Communities: placeholder starters; admin will add real ones from the app.
INSERT INTO communities (name, sort_order) VALUES
 ('Community A',1),('Community B',2),('Community C',3);

-- Default admin (phone: 9999999999, password: ChangeMe@123 — CHANGE IMMEDIATELY).
-- Hash below is bcrypt of 'ChangeMe@123' (cost 10). Regenerate if bcrypt version differs.
INSERT INTO agents (full_name, phone, password_hash, agency_name, role, status) VALUES
 ('Default Admin','9999999999','$2b$10$SYY1xOuL7fY1fxHrASEOQ.jTXDZq0XPt1V091ZUx/f6mcpjhbwWKm','HQ','admin','active');

-- ===== Store-review demo world (SPEC §9.21) =====
ALTER TABLE agents ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customers ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE profiles ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION profiles_inherit_demo() RETURNS trigger AS $$
BEGIN
  -- The uploader's flag, else (no agent yet, SPEC §9.23 C) the customer's.
  NEW.is_demo := COALESCE((SELECT a.is_demo FROM agents a WHERE a.id = NEW.uploaded_by),
                          (SELECT cu.is_demo FROM customers cu WHERE cu.id = NEW.customer_id),
                          FALSE);
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_profiles_demo ON profiles;
CREATE TRIGGER trg_profiles_demo BEFORE INSERT OR UPDATE OF uploaded_by ON profiles
  FOR EACH ROW EXECUTE FUNCTION profiles_inherit_demo();

CREATE OR REPLACE FUNCTION agents_propagate_demo() RETURNS trigger AS $$
BEGIN
  IF NEW.is_demo IS DISTINCT FROM OLD.is_demo THEN
    UPDATE profiles SET is_demo = NEW.is_demo WHERE uploaded_by = NEW.id;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_agents_demo ON agents;
CREATE TRIGGER trg_agents_demo AFTER UPDATE OF is_demo ON agents
  FOR EACH ROW EXECUTE FUNCTION agents_propagate_demo();

CREATE INDEX idx_profiles_demo ON profiles(id) WHERE is_demo;

-- ===== Report, block, terms consent (SPEC §9.22) =====
ALTER TABLE customers ADD COLUMN terms_accepted_at TIMESTAMPTZ;
ALTER TABLE agents ADD COLUMN terms_accepted_at TIMESTAMPTZ;

CREATE TABLE reports (
  id SERIAL PRIMARY KEY,
  reporter_agent_id INT REFERENCES agents(id) ON DELETE CASCADE,
  reporter_customer_id INT REFERENCES customers(id) ON DELETE CASCADE,
  profile_id INT REFERENCES profiles(id) ON DELETE SET NULL,
  profile_label TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN
    ('fake_profile','inappropriate_photo','offensive_content','scam_or_fraud','harassment','other')),
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  action TEXT CHECK (action IN ('profile_hidden','account_suspended')),
  handled_by INT REFERENCES agents(id) ON DELETE SET NULL,
  handled_at TIMESTAMPTZ,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT reports_one_reporter CHECK ((reporter_agent_id IS NULL) <> (reporter_customer_id IS NULL))
);
CREATE INDEX idx_reports_open ON reports(created_at) WHERE status = 'open';
CREATE INDEX idx_reports_profile ON reports(profile_id);

CREATE TABLE blocks (
  id SERIAL PRIMARY KEY,
  blocker_agent_id INT REFERENCES agents(id) ON DELETE CASCADE,
  blocker_customer_id INT REFERENCES customers(id) ON DELETE CASCADE,
  profile_id INT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  profile_label TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT blocks_one_blocker CHECK ((blocker_agent_id IS NULL) <> (blocker_customer_id IS NULL))
);
CREATE UNIQUE INDEX uq_blocks_agent ON blocks(blocker_agent_id, profile_id) WHERE blocker_agent_id IS NOT NULL;
CREATE UNIQUE INDEX uq_blocks_customer ON blocks(blocker_customer_id, profile_id) WHERE blocker_customer_id IS NOT NULL;
CREATE INDEX idx_blocks_profile ON blocks(profile_id);

-- ===== Gift codes, approved agents, profiles without an agent (SPEC §9.23) =====
-- approved_at: set at 10 live clients (or by an admin, approved_by); NULL = not approved yet.
ALTER TABLE agents ADD COLUMN approved_at TIMESTAMPTZ;
ALTER TABLE agents ADD COLUMN approved_by INT REFERENCES agents(id) ON DELETE SET NULL;
ALTER TABLE agents ADD COLUMN gift_codes_granted_at TIMESTAMPTZ;   -- the free ten were issued
UPDATE agents SET approved_at = now() WHERE role = 'admin';

ALTER TABLE profiles ADD CONSTRAINT profiles_owner_check
  CHECK (uploaded_by IS NOT NULL OR customer_id IS NOT NULL);

CREATE TABLE gift_codes (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,                       -- WB-K7M2QX
  agent_id INT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'unused' CHECK (status IN ('unused','used')),
  granted_by INT REFERENCES agents(id) ON DELETE SET NULL,   -- admin; NULL = the free ten
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at TIMESTAMPTZ,
  customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
  profile_id INT REFERENCES profiles(id) ON DELETE SET NULL,
  payment_id INT REFERENCES payments(id) ON DELETE SET NULL,
  customer_name TEXT,                              -- kept after the customer / profile is gone
  profile_name TEXT
);
CREATE INDEX idx_gift_codes_agent ON gift_codes(agent_id, status);

-- ===== Customer passwords, OTP password reset (SPEC §9.24) =====
-- Wedbook Matrimony logs in with mobile + password (bcrypt); NULL = not set yet (web-form
-- customers, apps before 3.5.0) — they set one through "Forgot password?" (OTP).
ALTER TABLE customers ADD COLUMN password_hash TEXT;
ALTER TABLE customers ADD COLUMN password_set_at TIMESTAMPTZ;
ALTER TABLE otp_codes DROP CONSTRAINT otp_codes_purpose_check;
ALTER TABLE otp_codes ADD CONSTRAINT otp_codes_purpose_check
  CHECK (purpose IN ('agent_signup','customer_login','agent_reset','customer_reset'));
