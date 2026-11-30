-- 017: professions under headings (SPEC §9.25 B, v2.15).
--
--  * profession_groups — the headings ("IT & Software", "Medical & Healthcare", …),
--    admin-editable like any master. A heading is never stored on a profile; it
--    only groups the professions (and lets filters pick a whole heading).
--  * professions.group_id — the heading a profession sits under.
--  * The owner's list (new content/professions, 2026-11-30) replaces the old 15
--    flat professions. Existing profiles move to the closest new profession
--    (owner's choice): Software Engineer → Software Developer / Engineer, …
--
-- deploy/update.sh re-runs every migration on each deploy, and admins rename /
-- add headings and professions from the app afterwards. So the seeding and the
-- move run ONCE — only while profession_groups is still empty — and a re-run never
-- brings back a heading or profession an admin renamed or switched off.
-- Same lists as db/schema.sql (fresh installs).

CREATE TABLE IF NOT EXISTS profession_groups (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

ALTER TABLE professions ADD COLUMN IF NOT EXISTS group_id INT REFERENCES profession_groups(id);
CREATE INDEX IF NOT EXISTS idx_professions_group ON professions(group_id);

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
