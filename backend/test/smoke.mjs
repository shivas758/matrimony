/**
 * End-to-end smoke test for the Wedbook (matrimony agents) API — the backend of
 * Wedbook Agent (code name Mediator) and Wedbook Matrimony (code name Gandharva).
 *
 *   node test/smoke.mjs                    # against http://localhost:3000
 *   BASE=https://your-domain node test/smoke.mjs
 *
 * Asserts every business rule in CLAUDE.md and SPEC §3 / §9 against a running
 * API (steps 28–36 cover the Gandharva customer side: OTP, clients, browse
 * scope, interests, agent change, the registration form, the new profile
 * fields and the admin customer screens; steps 42–46 cover SPEC §9.18: agent
 * codes, customer IDs, the privacy toggles, the community audience and the
 * four-step registration form; step 47 SPEC §9.23; step 48 SPEC §9.24 customer passwords and
 * OTP password resets). The API must run with AGENT_PROFILE_UPLOADS=true (most steps add
 * profiles as agents, which production refuses since v2.14).
 * Safe to re-run: it creates its own agents/customers/profiles with random
 * phones and tolerates rows left by earlier runs. Needs the mock OTP provider
 * (OTP_PROVIDER=mock with OTP_MOCK_ECHO on, the default) — or set OTP_CODE to
 * the code a real provider would send.
 *
 * The credential endpoints are limited to 50 calls per 15 min per client
 * address. The API trusts one proxy hop (Caddy), so every step here tags its
 * requests with a fresh X-Forwarded-For address: the limiter counts each step
 * on its own and one run never bleeds into the next. Behind Caddy the header
 * is ignored (Caddy appends the real address), which is why production is
 * never smoke-tested.
 */

const BASE = (process.env.BASE || 'http://localhost:3000').replace(/\/+$/, '');
const ADMIN_PHONE = process.env.ADMIN_PHONE || '9999999999';
const ADMIN_PASS = process.env.ADMIN_PASS || 'ChangeMe@123';
// Fallback when the send response carries no mock_code (OTP_MOCK_ECHO=false).
const OTP_CODE = process.env.OTP_CODE || '123456';

let pass = 0;
const failures = [];

// Per-step client address (see the header). 10.x.y.z, unique per run and step.
const RUN_OCTET = 1 + Math.floor(Math.random() * 254);
let stepNo = 0;
let clientIp = `10.${RUN_OCTET}.0.1`;
const forwardedFor = () => ({ 'X-Forwarded-For': clientIp });

const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const bold = (s) => `\x1b[1m${s}\x1b[0m`;

function check(label, expected, actual) {
  const same = JSON.stringify(expected) === JSON.stringify(actual);
  if (same) {
    pass++;
    console.log(`  ${green('PASS')} ${label}`);
  } else {
    failures.push(label);
    console.log(`  ${red('FAIL')} ${label}`);
    console.log(`       expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertTrue(label, cond, detail) {
  check(label, true, Boolean(cond));
  if (!cond && detail) console.log(`       ${detail}`);
}

function step(title) {
  // A fresh client address per step keeps the auth limiter out of the way.
  stepNo++;
  clientIp = `10.${RUN_OCTET}.${Math.floor(stepNo / 250)}.${(stepNo % 250) + 1}`;
  console.log(`\n${bold(title)}`);
}

/** JSON request helper -> { status, body }. */
async function api(method, path, token, body) {
  const headers = forwardedFor();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

/** Multipart helper for profile create / photo upload. */
async function apiForm(method, path, token, fields, files = []) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null) form.append(k, String(v));
  for (const f of files) form.append('photos', new Blob([f.buffer], { type: f.type || 'image/jpeg' }), f.name);
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...forwardedFor(), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: form,
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

/** Raw binary/HTML fetch -> { status, headers, buffer, text }. */
async function raw(url, { method = 'GET', token, json, form } = {}) {
  const headers = forwardedFor();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method,
    headers,
    body: form ?? (json === undefined ? undefined : JSON.stringify(json)),
  });
  const buffer = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, buffer, text: buffer.toString('utf8') };
}

// ---------------------------------------------------------------- OTP helpers (SPEC §9.1)

/** The code the mock provider echoed, or the configured fallback. */
const codeFrom = (send) => send.body?.mock_code || OTP_CODE;

/** Agent signup proof: /auth/otp/send + /auth/otp/verify -> {send, verify, token}. */
async function agentOtpToken(phone) {
  const send = await api('POST', '/api/auth/otp/send', null, { phone });
  const verify = await api('POST', '/api/auth/otp/verify', null, { phone, code: codeFrom(send) });
  return { send, verify, token: verify.body?.verification_token };
}

/** Full agent signup (send → verify → signup) -> the /auth/signup response. */
async function signupAgent(fields) {
  const { token } = await agentOtpToken(fields.phone);
  return api('POST', '/api/auth/signup', null, { ...fields, phone_verification_token: token });
}

/** Customer OTP round trip -> the /customer/auth/otp/verify response (login or {new, verification_token}). */
async function customerOtp(phone) {
  const send = await api('POST', '/api/customer/auth/otp/send', null, { phone });
  const verify = await api('POST', '/api/customer/auth/otp/verify', null, { phone, code: codeFrom(send) });
  return { send, verify };
}

/** Full Gandharva signup (send → verify → signup) -> the /customer/auth/signup response. */
async function signupCustomer({ full_name, phone, agent_phone }) {
  const { verify } = await customerOtp(phone);
  return api('POST', '/api/customer/auth/signup', null, {
    full_name, phone, agent_phone, phone_verification_token: verify.body?.verification_token,
  });
}

/**
 * A phone-sized JPEG (960 × 1280, like a stored phone photo) when sharp is around (it is a
 * backend dependency); the tiny one otherwise. Taller than 1080 px on purpose: the watermark
 * pipeline resizes to 1080 and once broke on anything bigger (SPEC §9.17 fix).
 */
async function samplePhoto(label = 'Smoke') {
  try {
    const { default: sharp } = await import('sharp');
    const svg = `<svg width="960" height="1280" xmlns="http://www.w3.org/2000/svg">
      <rect width="960" height="1280" fill="#c9b8a8"/><circle cx="480" cy="480" r="220" fill="#f0e2d6"/>
      <text x="480" y="1080" font-family="DejaVu Sans, Arial, sans-serif" font-size="64" text-anchor="middle" fill="#4a1a29">${label}</text>
    </svg>`;
    return await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer();
  } catch {
    return TINY_JPEG;
  }
}

/** Unique-ish Indian mobile number per run. */
const phones = new Set();
function randomPhone(prefix) {
  let p;
  do {
    p = prefix + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  } while (phones.has(p));
  phones.add(p);
  return p;
}

/** Smallest valid JPEG we can synthesise without extra deps: a 2x2 red pixel. */
const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a' +
    'HBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAACAAIBAREA/8QAHwAAAQUBAQEB' +
    'AQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1Fh' +
    'ByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZ' +
    'WmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXG' +
    'x8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn+v//Z',
  'base64',
);

async function main() {
  console.log(bold(`Wedbook API smoke test → ${BASE}\n`));

  // ---------------------------------------------------------------- health
  step('0. Health');
  const health = await api('GET', '/api/health');
  check('health 200', 200, health.status);
  check('health ok:true', true, health.body?.ok);
  if (health.status !== 200) {
    console.log(red('\nAPI is not reachable — start it first.'));
    process.exit(1);
  }

  // ---------------------------------------------------------------- masters
  step('1. Masters (public — the signup screen needs communities)');
  const masters = await api('GET', '/api/masters');
  check('masters 200', 200, masters.status);
  const m = masters.body;
  check('27 nakshatrams seeded', 27, m.nakshatrams.length);
  check('12 zodiac signs seeded', 12, m.zodiac_signs.length);
  assertTrue('religions seeded', (m.religions?.length ?? 0) >= 5);
  assertTrue('languages seeded', (m.languages?.length ?? 0) >= 10);
  assertTrue('food habits seeded', (m.food_habits?.length ?? 0) >= 5);
  assertTrue('at least 2 communities seeded', m.communities.length >= 2);
  const COMM_A = m.communities[0].id;
  const COMM_B = m.communities[1].id;
  const EDU = m.educations[0].id;
  const PROF = m.professions[0].id;
  const MSTAT = m.marital_statuses[0].id;
  const ZOD = m.zodiac_signs[0].id;
  const NAK = m.nakshatrams[0].id;

  // ---------------------------------------------------------------- admin
  step('2. Admin login');
  const adminLogin = await api('POST', '/api/auth/login', null, { phone: ADMIN_PHONE, password: ADMIN_PASS });
  if (adminLogin.status === 429) {
    console.log(red('\nRate limited (429). The auth limiter allows 50 attempts per 15 minutes.'));
    console.log(red('Wait a few minutes and re-run, or restart the API to reset the counter.'));
    process.exit(1);
  }
  check('admin login 200', 200, adminLogin.status);
  const ADMIN = adminLogin.body?.token;
  check('role is admin', 'admin', adminLogin.body?.agent?.role);
  if (!ADMIN) {
    console.log(red(`\nAdmin login failed (${adminLogin.status}) — cannot continue.`));
    console.log(red(`Check ADMIN_PHONE / ADMIN_PASS. Response: ${JSON.stringify(adminLogin.body)}`));
    process.exit(1);
  }

  // ---------------------------------------------------------------- rule 2
  step('3. Signup creates an ACTIVE agent who is NOT approved yet (rule 2, SPEC §9.23 A) — after the OTP round trip (SPEC §9.1)');
  const aPhone = randomPhone('9');
  const signupA = await signupAgent({
    full_name: 'Agent A',
    phone: aPhone,
    password: 'secret123',
    agency_name: 'A Bureau',
    community_ids: [COMM_A],
  });
  check('signup 201', 201, signupA.status);
  check('new agent is active (no admin step)', 'active', signupA.body?.agent?.status);
  check('… but not approved yet', false, signupA.body?.agent?.approved);
  check('… with 0 live clients of 10', '0/10', `${signupA.body?.agent?.live_clients}/${signupA.body?.agent?.approval_clients}`);
  check('… and 10 free gift codes', 10, signupA.body?.agent?.gift_codes?.unused);
  const A = signupA.body?.token;
  check('a not-approved agent CAN list profiles (own work only)', 200, (await api('GET', '/api/profiles', A)).status);
  check('/auth/me 200', 200, (await api('GET', '/api/auth/me', A)).status);

  step('4. Admin approves agent A by hand (SPEC §9.23 A)');
  const unapprovedList = await api('GET', '/api/admin/agents?approved=false', ADMIN);
  const aRow = unapprovedList.body?.agents?.find((x) => x.phone === aPhone);
  assertTrue('agent A appears in the not-approved list', Boolean(aRow));
  if (!aRow) {
    console.log(red('\nCannot continue without the new agent. Is the admin list route working?'));
    process.exit(1);
  }
  check('row says not approved, 10 unused codes', 'false|10', `${aRow.approved}|${aRow.gift_codes_unused}`);
  const approvedA = await api('POST', `/api/admin/agents/${aRow.id}/approve`, ADMIN);
  check('approve 200', 200, approvedA.status);
  check('agent now approved', true, approvedA.body?.agent?.approved);
  check('approving twice 409 already_approved', 'already_approved', (await api('POST', `/api/admin/agents/${aRow.id}/approve`, ADMIN)).body?.error);
  check('/auth/me says approved', true, (await api('GET', '/api/auth/me', A)).body?.agent?.approved);
  check('agent A can list profiles', 200, (await api('GET', '/api/profiles', A)).status);

  // ---------------------------------------------------------------- other agents
  step('5. Agent B in a DIFFERENT community, agent C in the same one');
  const bPhone = randomPhone('8');
  const signupB = await signupAgent({
    full_name: 'Agent B', phone: bPhone, password: 'secret123', agency_name: 'B Bureau', community_ids: [COMM_B],
  });
  const B = signupB.body?.token;
  const B_ID = signupB.body?.agent?.id;
  check('approve B', 200, (await api('POST', `/api/admin/agents/${B_ID}/approve`, ADMIN)).status);

  const cPhone = randomPhone('7');
  const signupC = await signupAgent({
    full_name: 'Agent C', phone: cPhone, password: 'secret123', agency_name: 'C Bureau', community_ids: [COMM_A],
  });
  const C = signupC.body?.token;
  const C_ID = signupC.body?.agent?.id;
  check('approve C', 200, (await api('POST', `/api/admin/agents/${C_ID}/approve`, ADMIN)).status);

  // ---------------------------------------------------------------- upload
  step('6. Agent A uploads a profile with a photo');
  const created = await apiForm(
    'POST',
    '/api/profiles',
    A,
    {
      full_name: 'Priya Kumari', gender: 'bride', dob: '1998-04-12', height_cm: 160,
      community_id: COMM_A, education_id: EDU, profession_id: PROF, marital_status_id: MSTAT,
      zodiac_id: ZOD, nakshatram_id: NAK, city: 'Hyderabad', state: 'Telangana',
      income_text: '8 LPA', about: 'Friendly and family oriented.',
      family_details: 'Father is a retired teacher.',
      contact_name: 'Ramesh Kumar', contact_phone: '9876543210',
    },
    [{ buffer: TINY_JPEG, name: 'photo.jpg', type: 'image/jpeg' }],
  );
  check('create profile 201', 201, created.status);
  const P = created.body?.profile;
  assertTrue('profile has an id', Boolean(P?.id), JSON.stringify(created.body).slice(0, 300));
  const PID = P?.id;
  check('photo was stored and resized', 1, P?.photos?.length);
  check('uploader sees own contact_phone', '9876543210', P?.contact_phone);
  check('uploader contact_access = granted', 'granted', P?.contact_access);
  check('uploader can_edit', true, P?.can_edit);

  const photoRes = await fetch(`${BASE}${P.photos[0].url}`, { headers: { Authorization: `Bearer ${A}` } });
  check('authenticated photo fetch 200', 200, photoRes.status);
  check('photo served as JPEG', 'image/jpeg', photoRes.headers.get('content-type'));
  check('unauthenticated photo fetch 401', 401, (await fetch(`${BASE}${P.photos[0].url}`)).status);

  // ---------------------------------------------------------------- rule 1
  step('7. Community visibility (rule 1)');
  const bList = await api('GET', '/api/profiles', B);
  check('agent B (other community) does not see it', 0, bList.body.profiles.filter((x) => x.id === PID).length);
  check('agent B detail = 404', 404, (await api('GET', `/api/profiles/${PID}`, B)).status);
  const aList = await api('GET', '/api/profiles', A);
  check('agent A sees it', 1, aList.body.profiles.filter((x) => x.id === PID).length);
  const listed = aList.body.profiles.find((x) => x.id === PID);
  check('list response omits contact_phone', undefined, listed.contact_phone);
  check('list response omits contact_name', undefined, listed.contact_name);
  const adminList = await api('GET', '/api/profiles', ADMIN);
  check('admin sees all communities', 1, adminList.body.profiles.filter((x) => x.id === PID).length);

  // ---------------------------------------------------------------- rules 3 & 4
  step('8. Contact details are hidden in-app (rule 4)');
  const cView = await api('GET', `/api/profiles/${PID}`, C);
  check('agent C can see the profile', 200, cView.status);
  check('contact_phone is OMITTED, not blanked', false, 'contact_phone' in cView.body.profile);
  check('contact_name is OMITTED', false, 'contact_name' in cView.body.profile);
  check('contact_access = none', 'none', cView.body.profile.contact_access);
  check('uploader identity hidden from C', false, 'uploaded_by' in cView.body.profile);
  // Since 005 family details are on request too (SPEC §9.8).
  check('family_details is OMITTED for C (on request now)', false, 'family_details' in cView.body.profile);
  check('uploader still sees family_details', 'Father is a retired teacher.', P?.family_details);

  const req1 = await api('POST', `/api/profiles/${PID}/contact-request`, C, { note: 'Client interested' });
  check('contact request 201', 201, req1.status);
  const CR_ID = req1.body?.contact_request?.id;
  check('duplicate request 409', 409, (await api('POST', `/api/profiles/${PID}/contact-request`, C, {})).status);
  check('contact_access = pending', 'pending', (await api('GET', `/api/profiles/${PID}`, C)).body.profile.contact_access);
  check(
    'agent B cannot request an invisible profile',
    404,
    (await api('POST', `/api/profiles/${PID}/contact-request`, B, {})).status,
  );

  step('9. Uploader approves — 3-day window (SPEC §9.26)');
  const inbox = await api('GET', '/api/contact-requests?box=inbox', A);
  check('request is in A inbox', 1, inbox.body.contact_requests.filter((r) => r.id === CR_ID).length);
  check('inbox shows who is asking', 'Agent C', inbox.body.contact_requests.find((r) => r.id === CR_ID)?.requester?.full_name);
  const sent = await api('GET', '/api/contact-requests?box=sent', C);
  check('sent box hides the uploader identity', undefined, sent.body.contact_requests[0]?.requester);

  check('unrelated agent cannot approve', 403, (await api('POST', `/api/contact-requests/${CR_ID}/approve`, B)).status);
  const approved = await api('POST', `/api/contact-requests/${CR_ID}/approve`, A);
  check('approve 200', 200, approved.status);
  check('days_left is 3', 3, approved.body.contact_request.days_left);
  const cAfter = await api('GET', `/api/profiles/${PID}`, C);
  check('C now sees contact_phone', '9876543210', cAfter.body.profile.contact_phone);
  check('C now sees contact_name', 'Ramesh Kumar', cAfter.body.profile.contact_name);
  check('C now sees family_details', 'Father is a retired teacher.', cAfter.body.profile.family_details);
  check('contact_access = granted', 'granted', cAfter.body.profile.contact_access);
  assertTrue('contact_expires_at is set', Boolean(cAfter.body.profile.contact_expires_at));
  check('re-approving 409', 409, (await api('POST', `/api/contact-requests/${CR_ID}/approve`, A)).status);

  step('10. Revoke cuts access immediately');
  check('agent C cannot revoke their own grant', 403, (await api('POST', `/api/contact-requests/${CR_ID}/revoke`, C)).status);
  check('admin revoke 200', 200, (await api('POST', `/api/contact-requests/${CR_ID}/revoke`, ADMIN)).status);
  const cRevoked = await api('GET', `/api/profiles/${PID}`, C);
  check('contact_phone gone after revoke', false, 'contact_phone' in cRevoked.body.profile);
  check('contact_access back to none', 'none', cRevoked.body.profile.contact_access);
  check('app can tell it was revoked', 'revoked', cRevoked.body.profile.contact_request_status);

  // ---------------------------------------------------------------- rules 3, 5, 6
  step('11. Shares are masked and logged (rules 3, 5, 6)');
  const share = await api('POST', `/api/profiles/${PID}/share`, C, { method: 'whatsapp' });
  check('share 200', 200, share.status);
  const shareUrl = share.body.share_url;
  const tokenId = share.body.share_token_id;
  const waText = share.body.whatsapp_text || '';
  assertTrue('share text has no contact phone', !waText.includes('9876543210'), waText);
  assertTrue('share text has no contact name', !waText.includes('Ramesh Kumar'), waText);
  assertTrue('share text has no uploader identity', !waText.includes('Agent A') && !waText.includes('A Bureau'), waText);
  assertTrue('share text names the profile', waText.includes('Priya Kumari'), waText);

  const pubRes = await fetch(shareUrl);
  const html = await pubRes.text();
  check('public page 200 without auth', 200, pubRes.status);
  check('public page is noindex', 'noindex, nofollow', pubRes.headers.get('x-robots-tag'));
  assertTrue('public page has no contact phone', !html.includes('9876543210'));
  assertTrue('public page has no contact name', !html.includes('Ramesh Kumar'));
  assertTrue('public page has no uploader name', !html.includes('Agent A'));
  assertTrue('public page has no family details', !html.includes('retired teacher'));
  assertTrue('public page shows the profile', html.includes('Priya Kumari'));
  assertTrue('public page shows community/education', html.includes('Community') || html.includes('Education'));
  assertTrue('public page has the masked footer', html.includes('Contact your agent for details'));

  const photoIdMatch = html.match(/\/p\/[A-Za-z0-9_-]+\/photo\/(\d+)/);
  assertTrue('public page links a watermarked photo', Boolean(photoIdMatch));
  if (photoIdMatch) {
    const wmRes = await fetch(`${shareUrl}/photo/${photoIdMatch[1]}`);
    const wmBuf = Buffer.from(await wmRes.arrayBuffer());
    check('watermarked photo 200 without auth', 200, wmRes.status);
    assertTrue('watermarked photo is a JPEG', wmBuf[0] === 0xff && wmBuf[1] === 0xd8);
  }

  const dlRes = await fetch(`${BASE}/api/profiles/${PID}/share`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${C}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method: 'download' }),
  });
  const dlBuf = Buffer.from(await dlRes.arrayBuffer());
  check('download card 200', 200, dlRes.status);
  assertTrue(`download card is a JPEG (${dlBuf.length} bytes)`, dlBuf[0] === 0xff && dlBuf[1] === 0xd8);
  assertTrue('download card is not empty', dlBuf.length > 5000, `${dlBuf.length} bytes`);

  check('uploader deactivates the link', 200, (await api('POST', `/api/share-tokens/${tokenId}/deactivate`, A)).status);
  check('deactivated link is 404', 404, (await fetch(shareUrl)).status);

  const shareLogs = await api('GET', `/api/admin/logs/shares?profile_id=${PID}`, ADMIN);
  check('both shares were logged', 2, shareLogs.body.logs.length);
  check('log records the sharing agent', 'Agent C', shareLogs.body.logs[0].agent_name);

  // ---------------------------------------------------------------- shortlists
  step('12. Shortlists');
  const sl = await api('POST', `/api/profiles/${PID}/shortlist`, C, { client_label: "Ramesh's daughter" });
  check('shortlist 201', 201, sl.status);
  const groups = (await api('GET', '/api/shortlists', C)).body.groups;
  check('grouped by client label', "Ramesh's daughter", groups[0]?.client_label);
  check('group has 1 profile', 1, groups[0]?.profiles?.length);
  check('duplicate shortlist 409', 409, (await api('POST', `/api/profiles/${PID}/shortlist`, C, { client_label: "Ramesh's daughter" })).status);
  check('delete shortlist 200', 200, (await api('DELETE', `/api/shortlists/${sl.body.shortlist.id}`, C)).status);

  // ---------------------------------------------------------------- filters
  step('13. Filters');
  const has = async (qs, token = A) =>
    (await api('GET', `/api/profiles?${qs}`, token)).body.profiles.filter((x) => x.id === PID).length;
  check('gender=bride finds it', 1, await has('gender=bride'));
  check('gender=groom excludes it', 0, await has('gender=groom'));
  check('age 18-99 finds it', 1, await has('age_min=18&age_max=99'));
  check('age 90-99 excludes it', 0, await has('age_min=90&age_max=99'));
  check('name search finds it', 1, await has('q=Priya'));
  check('city search finds it', 1, await has('city=hyder'));
  check('wrong city excludes it', 0, await has('city=chennai'));
  check(`community_id=${COMM_A} finds it`, 1, await has(`community_id=${COMM_A}`));
  check(`education_id=${EDU} finds it`, 1, await has(`education_id=${EDU}`));
  check(`nakshatram_id=${NAK} finds it`, 1, await has(`nakshatram_id=${NAK}`));
  check('height 155-165 finds it', 1, await has('height_min=155&height_max=165'));
  check('bad age range 400', 400, (await api('GET', '/api/profiles?age_min=40&age_max=30', A)).status);

  // ---------------------------------------------------------------- edit rules
  step('14. Edit permissions and status visibility');
  check('non-uploader cannot edit', 403, (await api('PATCH', `/api/profiles/${PID}`, C, { status: 'engaged' })).status);
  check('uploader can edit', 200, (await api('PATCH', `/api/profiles/${PID}`, A, { status: 'engaged' })).status);
  check('non-active profile hidden from others', 0, await has('', C));
  check('uploader still sees own non-active upload', 1, await has('mine=true'));
  // A stale link to an engaged/married profile must stop working.
  const staleShare = await api('POST', `/api/profiles/${PID}/share`, A, { method: 'link' });
  check('link on a non-active profile 404s publicly', 404, (await fetch(staleShare.body.share_url)).status);
  await api('PATCH', `/api/profiles/${PID}`, A, { status: 'active' });
  check('the same link works again once active', 200, (await fetch(staleShare.body.share_url)).status);
  await api('PATCH', `/api/profiles/${PID}`, A, { status: 'engaged' });
  check('admin can edit anyone', 200, (await api('PATCH', `/api/profiles/${PID}`, ADMIN, { status: 'active' })).status);
  check('agent cannot upload into a foreign community', 403,
    (await apiForm('POST', '/api/profiles', A, {
      full_name: 'Wrong Community', gender: 'groom', dob: '1995-01-01', community_id: COMM_B,
    })).status);

  // ---------------------------------------------------------------- community requests
  step('15. Community change requests');
  const ccr = await api('POST', '/api/my/community-requests', C, { community_id: COMM_B });
  check('request 201', 201, ccr.status);
  check('duplicate request 409', 409, (await api('POST', '/api/my/community-requests', C, { community_id: COMM_B })).status);
  check('admin approves', 200, (await api('POST', `/api/admin/community-requests/${ccr.body.community_request.id}/approve`, ADMIN)).status);
  check('agent C now in 2 communities', 2, (await api('GET', '/api/my/communities', C)).body.communities.length);

  // ---------------------------------------------------------------- admin
  step('16. Admin-only routes and master editing');
  check('agent blocked from admin', 403, (await api('GET', '/api/admin/agents', C)).status);
  check('agent blocked from master CRUD', 403, (await api('POST', '/api/admin/masters/communities', C, { name: 'Nope' })).status);
  check('admin stats 200', 200, (await api('GET', '/api/admin/stats', ADMIN)).status);
  const newComm = `Test Community ${Date.now()}`;
  const addComm = await api('POST', '/api/admin/masters/communities', ADMIN, { name: newComm });
  check('admin adds a community', 201, addComm.status);
  check('duplicate community 409', 409, (await api('POST', '/api/admin/masters/communities', ADMIN, { name: newComm })).status);
  check('admin deactivates it', 200, (await api('PATCH', `/api/admin/masters/communities/${addComm.body.row.id}`, ADMIN, { active: false })).status);
  const mastersAfter = await api('GET', '/api/masters');
  check('deactivated community drops out of /masters', 0, mastersAfter.body.communities.filter((c) => c.id === addComm.body.row.id).length);
  check('unknown master table 400', 400, (await api('POST', '/api/admin/masters/agents', ADMIN, { name: 'x' })).status);

  // ---------------------------------------------------------------- notifications
  step('17. Notifications');
  await api('POST', `/api/profiles/${PID}/contact-request`, C, {});
  const notif = await api('GET', '/api/notifications', A);
  check('uploader has an inbox badge', 1, notif.body.counts.contact_requests_inbox);
  assertTrue('notification item describes the request', notif.body.items.some((i) => i.type === 'contact_request_received'));
  const adminNotif = await api('GET', '/api/notifications', ADMIN);
  assertTrue('admin badge counts pending work', adminNotif.body.badge >= 1);

  // ---------------------------------------------------------------- auth hardening
  step('18. Auth hardening');
  check('no token 401', 401, (await api('GET', '/api/profiles')).status);
  check('garbage token 401', 401, (await api('GET', '/api/profiles', 'garbage.token.here')).status);
  check('wrong password 401', 401, (await api('POST', '/api/auth/login', null, { phone: ADMIN_PHONE, password: 'wrong' })).status);
  check('bad signup 400', 400, (await api('POST', '/api/auth/signup', null, { full_name: 'X', phone: '123', password: 'a', community_ids: [] })).status);
  // A taken number is refused at the very first step (SPEC §9.1: 409 at /otp/send),
  // and no verification token can exist for it — so signup can never reach the row.
  const dupSend = await api('POST', '/api/auth/otp/send', null, { phone: aPhone });
  check('duplicate phone: OTP send 409', 409, dupSend.status);
  check('error code phone_taken', 'phone_taken', dupSend.body?.error);
  check('duplicate phone signup without proof 400 phone_not_verified', 'phone_not_verified',
    (await api('POST', '/api/auth/signup', null, {
      full_name: 'Dup', phone: aPhone, password: 'secret123', community_ids: [COMM_A],
    })).body?.error);
  // Regression: a number starting with "91" is NOT a country-code prefix.
  const p91 = '91' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  const s91 = await signupAgent({
    full_name: 'Ninety One', phone: p91, password: 'secret123', community_ids: [COMM_A],
  });
  check(`phone starting with 91 (${p91}) can sign up`, 201, s91.status);
  check('stored with all 10 digits intact', p91, s91.body?.agent?.phone);
  check('login with +91 prefix normalises to the same account', 200,
    (await api('POST', '/api/auth/login', null, { phone: `+91 ${p91}`, password: 'secret123' })).status);
  check('login with 0 prefix normalises too', 200,
    (await api('POST', '/api/auth/login', null, { phone: `0${p91}`, password: 'secret123' })).status);
  check('unknown share token 404', 404, (await fetch(`${BASE}/p/deadbeefdeadbeefdeadbeef`)).status);
  check('path traversal in share token 404', 404, (await fetch(`${BASE}/p/..%2F..%2Fetc%2Fpasswd`)).status);

  step('19. Change password');
  check('wrong current password 401', 401, (await api('POST', '/api/auth/change-password', C, { current_password: 'nope', new_password: 'newpass123' })).status);
  check('change password 200', 200, (await api('POST', '/api/auth/change-password', C, { current_password: 'secret123', new_password: 'newpass123' })).status);
  check('login with the new password', 200, (await api('POST', '/api/auth/login', null, { phone: cPhone, password: 'newpass123' })).status);

  // ---------------------------------------------------------------- subcastes
  step('20. Subcastes — typed on the form, scoped to the community');
  const subName = `Chowdary${Date.now() % 100000}`; // unique per run: the DB keeps subcastes between runs
  const withSub = await apiForm('POST', '/api/profiles', A, {
    full_name: 'Subcaste Test One', gender: 'groom', dob: '1994-06-01', community_id: COMM_A,
    subcaste_name: `  ${subName}  `,
  });
  check('profile with a typed subcaste 201', 201, withSub.status);
  check('subcaste created, trimmed and attached', subName, withSub.body?.profile?.subcaste?.name);
  const SUB_ID = withSub.body?.profile?.subcaste?.id;
  const SUB_PID = withSub.body?.profile?.id;
  const withSub2 = await apiForm('POST', '/api/profiles', A, {
    full_name: 'Subcaste Test Two', gender: 'bride', dob: '1996-06-01', community_id: COMM_A,
    subcaste_name: subName.toLowerCase(),
  });
  check('same name in a different case reuses the row (no duplicate)', SUB_ID, withSub2.body?.profile?.subcaste?.id);
  const mastersNow = await api('GET', '/api/masters');
  check('/masters lists the subcaste with its community_id', COMM_A,
    mastersNow.body.subcastes.find((s) => s.id === SUB_ID)?.community_id);
  check('filter subcaste_id finds both profiles', 2,
    (await api('GET', `/api/profiles?subcaste_id=${SUB_ID}&limit=100`, A)).body.profiles.filter((p) => p.subcaste?.id === SUB_ID).length);
  check('list rows carry subcaste', subName,
    (await api('GET', `/api/profiles?subcaste_id=${SUB_ID}`, A)).body.profiles[0]?.subcaste?.name);
  const mismatch = await apiForm('POST', '/api/profiles', ADMIN, {
    full_name: 'Mismatch', gender: 'groom', dob: '1994-06-01', community_id: COMM_B, subcaste_id: SUB_ID,
  });
  check('subcaste from another community is rejected', 400, mismatch.status);
  check('error code is subcaste_mismatch', 'subcaste_mismatch', mismatch.body?.error);
  const patched = await api('PATCH', `/api/profiles/${SUB_PID}`, A, { subcaste_name: 'Naidu' });
  check('PATCH with a typed subcaste 200', 200, patched.status);
  check('PATCH attached the new subcaste', 'Naidu', patched.body?.profile?.subcaste?.name);
  const cleared = await api('PATCH', `/api/profiles/${SUB_PID}`, A, { subcaste_id: null });
  check('PATCH subcaste_id:null clears it', null, cleared.body?.profile?.subcaste);
  const subShare = await api('POST', `/api/profiles/${withSub2.body.profile.id}/share`, A, { method: 'link' });
  assertTrue('share text carries the subcaste', (subShare.body.whatsapp_text || '').includes(subName));
  const subPage = await (await fetch(subShare.body.share_url)).text();
  assertTrue('public page shows the subcaste', subPage.includes(subName));
  const adminSub = await api('POST', '/api/admin/masters/subcastes', ADMIN, { name: `Admin Sub ${Date.now()}`, community_id: COMM_A });
  check('admin adds a subcaste via the master editor', 201, adminSub.status);
  check('admin subcaste without community_id 400', 400,
    (await api('POST', '/api/admin/masters/subcastes', ADMIN, { name: 'x' })).status);
  check('admin can deactivate a subcaste', 200,
    (await api('PATCH', `/api/admin/masters/subcastes/${adminSub.body.row.id}`, ADMIN, { active: false })).status);

  // ---------------------------------------------------------------- AI import
  step('21. AI import (POST /profiles/parse)');
  const aiStatus = await api('GET', '/api/profiles/parse/status', A);
  check('parse status 200', 200, aiStatus.status);
  const parseText = async (text) => {
    const form = new FormData();
    form.append('text', text);
    const res = await fetch(`${BASE}/api/profiles/parse`, { method: 'POST', headers: { Authorization: `Bearer ${A}` }, body: form });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  if (aiStatus.body?.enabled) {
    console.log(`  (ANTHROPIC_API_KEY is set — real extraction with ${aiStatus.body.model})`);
    const p = await parseText(
      'Bride: Priya Kumari, DOB 12-04-1998, Height 5\'3", Caste Kamma, Sub caste Chowdary, B.Tech, ' +
      'Software Engineer at TCS, Hyderabad, Telangana, 8 LPA. Star Rohini, Rasi Vrishabha. Contact: father Ramesh Kumar 98765 43210.',
    );
    check('parse 200', 200, p.status);
    check('extracted name', 'Priya Kumari', p.body?.draft?.full_name);
    check('extracted gender', 'bride', p.body?.draft?.gender);
    check('extracted dob normalised', '1998-04-12', p.body?.draft?.dob);
    check('height converted to cm', 160, p.body?.draft?.height_cm);
    check('phone normalised to 10 digits', '9876543210', p.body?.draft?.contact_phone);
    assertTrue('nakshatram mapped to a master id', Number.isInteger(p.body?.draft?.nakshatram_id));
    assertTrue('unknown community reported as unmatched, not guessed', p.body?.unmatched?.community === 'Kamma' || Number.isInteger(p.body?.draft?.community_id));
    const junk = await parseText('Invoice #4411 for 3 boxes of A4 paper. Total Rs 1,200. Thank you for your business.');
    check('non-bio-data is refused with 422', 422, junk.status);
    check('error code not_a_biodata', 'not_a_biodata', junk.body?.error);
  } else {
    check('parse reports disabled without a key', false, aiStatus.body?.enabled);
    const p = await parseText('anything');
    check('parse returns 503 without a key', 503, p.status);
    check('error code ai_not_configured', 'ai_not_configured', p.body?.error);
  }
  check('parse needs a file or text', 400, (await parseText('')).status);

  // ---------------------------------------------------------------- new fields
  step('22. Gothram, weight, complexion, NRI — work place / NRI place / native place / parents on request');
  const CPX = m.complexions?.[1]?.id;
  const USA = m.countries?.find((c) => c.name === 'United States')?.id;
  const UK = m.countries?.find((c) => c.name === 'United Kingdom')?.id;
  const INDIA = m.countries?.find((c) => c.name === 'India')?.id;
  assertTrue('complexions seeded (5+; step 22 adds one per run)', (m.complexions?.length ?? 0) >= 5);
  assertTrue('countries seeded (India, US, UK …)', Boolean(INDIA && USA && UK) && m.countries.length >= 20);

  const nriCreate = await apiForm('POST', '/api/profiles', A, {
    full_name: 'Nri Test Groom', gender: 'groom', dob: '1993-02-10', height_cm: 175, weight_kg: 72,
    community_id: COMM_A, complexion_id: CPX, gothram: 'Bharadwaja',
    education_id: EDU, education_details: 'CSE, JNTU Hyderabad 2015',
    profession_id: PROF, profession_details: 'Senior engineer at Acme Corp',
    work_place: 'San Jose', work_country_id: USA, is_nri: 'true', nri_country_id: USA, nri_place: 'California',
    city: 'Nalgonda', state: 'Telangana',
    father_name: 'Venkat Rao', father_phone: '9811111111', mother_name: 'Padma Rao', mother_phone: '9822222222',
    contact_name: 'Venkat Rao', contact_phone: '9811111111', income_text: '$150k',
  });
  check('create with new fields 201', 201, nriCreate.status);
  const NP = nriCreate.body?.profile;
  const NPID = NP?.id;
  check('gothram saved', 'Bharadwaja', NP?.gothram);
  check('weight saved', 72, NP?.weight_kg);
  check('complexion resolved to master', m.complexions[1].name, NP?.complexion?.name);
  check('is_nri true', true, NP?.is_nri);
  check('NRI country resolved', 'United States', NP?.nri_country?.name);
  check('NRI place saved (uploader sees it)', 'California', NP?.nri_place);
  check('work place saved (uploader sees it)', 'San Jose', NP?.work_place);
  check('work country resolved', 'United States', NP?.work_country?.name);
  check('education details saved', 'CSE, JNTU Hyderabad 2015', NP?.education_details);
  check('uploader sees native place', 'Nalgonda', NP?.city);
  check('uploader sees father phone', '9811111111', NP?.father_phone);

  const cNri = (await api('GET', `/api/profiles/${NPID}`, C)).body.profile;
  check('other agent: native city OMITTED', false, 'city' in cNri);
  check('other agent: native state OMITTED', false, 'state' in cNri);
  check('other agent: father_name OMITTED', false, 'father_name' in cNri);
  check('other agent: father_phone OMITTED', false, 'father_phone' in cNri);
  check('other agent: mother_phone OMITTED', false, 'mother_phone' in cNri);
  // Since 005 the exact work place and NRI place are on request too (SPEC §9.8).
  check('other agent: work_place OMITTED', false, 'work_place' in cNri);
  check('other agent: nri_place OMITTED', false, 'nri_place' in cNri);
  check('other agent still sees gothram', 'Bharadwaja', cNri.gothram);
  check('other agent still sees NRI country (public location)', 'United States', cNri.nri_country?.name);
  check('other agent still sees work country (public location)', 'United States', cNri.work_country?.name);
  const listRow = (await api('GET', `/api/profiles?q=Nri%20Test`, C)).body.profiles.find((x) => x.id === NPID);
  check('list row omits native city', false, 'city' in (listRow || {}));
  check('list row omits work place', false, 'work_place' in (listRow || {}));
  check('list row omits NRI place', false, 'nri_place' in (listRow || {}));
  check('list row carries work country', 'United States', listRow?.work_country?.name);
  check('list row carries NRI country', 'United States', listRow?.nri_country?.name);

  const hasN = async (qs, token = A) =>
    (await api('GET', `/api/profiles?${qs}`, token)).body.profiles.filter((x) => x.id === NPID).length;
  check('nri=true finds it', 1, await hasN('nri=true'));
  check('nri=false excludes it', 0, await hasN('nri=false'));
  check('country_id=US finds it', 1, await hasN(`country_id=${USA}`));
  check('country_id=UK excludes it', 0, await hasN(`country_id=${UK}`));
  check('country_id=US,UK (multi) finds it', 1, await hasN(`country_id=${USA},${UK}`));
  check(`complexion_id=${CPX} finds it`, 1, await hasN(`complexion_id=${CPX}`));
  check('place filter matches work place', 1, await hasN('city=san%20jose'));
  check('height 5\'8"-5\'10" (173-178 cm) finds it', 1, await hasN('height_min=173&height_max=178'));
  check('height 150-160 excludes it', 0, await hasN('height_min=150&height_max=160'));
  check('unknown country 400', 400, (await api('PATCH', `/api/profiles/${NPID}`, A, { nri_country_id: 999999 })).status);

  const nriShare = await api('POST', `/api/profiles/${NPID}/share`, C, { method: 'whatsapp' });
  const nriText = nriShare.body?.whatsapp_text || '';
  assertTrue('share text has gothram', nriText.includes('Bharadwaja'), nriText);
  assertTrue('share text has NO work place (on request)', !nriText.includes('San Jose'), nriText);
  assertTrue('share text has NO NRI place (on request)', !nriText.includes('California'), nriText);
  assertTrue('share text has height in feet-inches', /5' 9"/.test(nriText), nriText);
  assertTrue('share text has NRI country', nriText.includes('United States'), nriText);
  assertTrue('share text has NO native place', !nriText.includes('Nalgonda'), nriText);
  assertTrue('share text has NO parent name', !nriText.includes('Venkat Rao') && !nriText.includes('Padma'), nriText);
  assertTrue('share text has NO parent phone', !nriText.includes('9811111111') && !nriText.includes('9822222222'), nriText);
  const nriHtml = await (await fetch(nriShare.body.share_url)).text();
  assertTrue('public page shows gothram', nriHtml.includes('Bharadwaja'));
  assertTrue('public page shows weight', nriHtml.includes('72 kg'));
  assertTrue('public page shows complexion', nriHtml.includes(m.complexions[1].name));
  assertTrue('public page shows the NRI country', nriHtml.includes('United States'));
  assertTrue('public page has NO work place', !nriHtml.includes('San Jose'));
  assertTrue('public page has NO NRI place', !nriHtml.includes('California'));
  assertTrue('public page shows education details', nriHtml.includes('JNTU'));
  assertTrue('public page has NO native place', !nriHtml.includes('Nalgonda'));
  assertTrue('public page has NO parent details', !nriHtml.includes('Venkat Rao') && !nriHtml.includes('9822222222'));
  const nriCard = await fetch(`${BASE}/api/profiles/${NPID}/share`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${C}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method: 'download' }),
  });
  check('download card with the new rows 200', 200, nriCard.status);

  const nriReq = await api('POST', `/api/profiles/${NPID}/contact-request`, C, {});
  await api('POST', `/api/contact-requests/${nriReq.body.contact_request.id}/approve`, A);
  const cGranted = (await api('GET', `/api/profiles/${NPID}`, C)).body.profile;
  check('after approval: native place visible', 'Nalgonda', cGranted.city);
  check('after approval: father phone visible', '9811111111', cGranted.father_phone);
  check('after approval: mother name visible', 'Padma Rao', cGranted.mother_name);
  check('after approval: work place visible', 'San Jose', cGranted.work_place);
  check('after approval: NRI place visible', 'California', cGranted.nri_place);

  const unNri = await api('PATCH', `/api/profiles/${NPID}`, A, { is_nri: false });
  check('PATCH is_nri=false 200', 200, unNri.status);
  check('country cleared when no longer NRI', null, unNri.body.profile.nri_country);
  check('nri=true now excludes it', 0, await hasN('nri=true'));
  check('nri filter still finds by work place', 1, await hasN('city=san'));
  const addCountry = await api('POST', '/api/admin/masters/countries', ADMIN, { name: `Testland ${Date.now()}` });
  check('admin adds a country', 201, addCountry.status);
  check('admin adds a complexion', 201, (await api('POST', '/api/admin/masters/complexions', ADMIN, { name: `Tone ${Date.now()}` })).status);

  // ---------------------------------------------------------------- forgot password
  step('23. Forgot password → admin issues a temporary password → forced change');
  let cPass = 'newpass123'; // changed in step 19
  const forgot = await api('POST', '/api/auth/forgot-password', null, { phone: cPhone });
  check('forgot-password 200', 200, forgot.status);
  check('forgot-password twice is still 200 (no duplicate row)', 200, (await api('POST', '/api/auth/forgot-password', null, { phone: cPhone })).status);
  check('unknown number also 200 (no enumeration)', 200, (await api('POST', '/api/auth/forgot-password', null, { phone: '6000000000' })).status);
  check('bad number 400', 400, (await api('POST', '/api/auth/forgot-password', null, { phone: '12' })).status);
  check('agent blocked from the reset list', 403, (await api('GET', '/api/admin/password-resets', A)).status);
  const resets = await api('GET', '/api/admin/password-resets?status=pending', ADMIN);
  check('admin lists pending resets', 200, resets.status);
  const mine = resets.body.password_resets.filter((r) => r.agent_id === C_ID);
  check('exactly one pending request for C', 1, mine.length);
  check('request shows the agent phone', cPhone, mine[0]?.agent_phone);
  const RESET_ID = mine[0]?.id;
  const adminBadge = await api('GET', '/api/notifications', ADMIN);
  assertTrue('admin notified of the reset', adminBadge.body.counts.pending_password_resets >= 1);
  assertTrue('admin stats count it', (await api('GET', '/api/admin/stats', ADMIN)).body.stats.pending_password_resets >= 1);

  check('temporary password too short 400', 400, (await api('POST', `/api/admin/password-resets/${RESET_ID}/approve`, ADMIN, { temporary_password: '123' })).status);
  const approvedReset = await api('POST', `/api/admin/password-resets/${RESET_ID}/approve`, ADMIN, { temporary_password: 'temp123' });
  check('approve with temporary password 200', 200, approvedReset.status);
  check('agent flagged must_change_password', true, approvedReset.body.agent?.must_change_password);
  check('approving again 409', 409, (await api('POST', `/api/admin/password-resets/${RESET_ID}/approve`, ADMIN, { temporary_password: 'temp123' })).status);
  check('old password no longer works', 401, (await api('POST', '/api/auth/login', null, { phone: cPhone, password: cPass })).status);
  const tempLogin = await api('POST', '/api/auth/login', null, { phone: cPhone, password: 'temp123' });
  check('temporary password logs in', 200, tempLogin.status);
  check('login response says must_change_password', true, tempLogin.body?.agent?.must_change_password);
  const CT = tempLogin.body?.token;
  const gated = await api('GET', '/api/profiles', CT);
  check('data routes blocked until changed', 403, gated.status);
  check('error code password_change_required', 'password_change_required', gated.body?.error);
  check('/auth/me still works', 200, (await api('GET', '/api/auth/me', CT)).status);
  check('re-using the temporary password is refused', 400, (await api('POST', '/api/auth/change-password', CT, { current_password: 'temp123', new_password: 'temp123' })).status);
  cPass = 'fresh12345';
  check('agent sets a new password', 200, (await api('POST', '/api/auth/change-password', CT, { current_password: 'temp123', new_password: cPass })).status);
  check('data routes open again', 200, (await api('GET', '/api/profiles', CT)).status);
  check('flag cleared on /auth/me', false, (await api('GET', '/api/auth/me', CT)).body?.agent?.must_change_password);

  await api('POST', '/api/auth/forgot-password', null, { phone: aPhone });
  const aReset = (await api('GET', '/api/admin/password-resets?status=pending', ADMIN)).body.password_resets.find((r) => r.agent_phone === aPhone);
  assertTrue('A has a pending reset', Boolean(aReset));
  check('admin rejects a reset', 200, (await api('POST', `/api/admin/password-resets/${aReset?.id}/reject`, ADMIN)).status);
  check('rejected agent keeps the old password', 200, (await api('POST', '/api/auth/login', null, { phone: aPhone, password: 'secret123' })).status);
  check('admin cannot reset own password this way', 400, (await api('POST', `/api/admin/agents/${adminLogin.body.agent.id}/reset-password`, ADMIN, { temporary_password: 'temp456' })).status);
  const direct = await api('POST', `/api/admin/agents/${C_ID}/reset-password`, ADMIN, { temporary_password: 'temp456' });
  check('admin resets an agent directly (no request)', 200, direct.status);
  check('direct reset also forces a change', true, direct.body.agent?.must_change_password);
  const CT2 = (await api('POST', '/api/auth/login', null, { phone: cPhone, password: 'temp456' })).body?.token;
  check('leaves the agent gated', 403, (await api('GET', '/api/profiles', CT2)).status);
  check('agent recovers by changing it', 200, (await api('POST', '/api/auth/change-password', CT2, { current_password: 'temp456', new_password: 'final12345' })).status);

  // ---------------------------------------------------------------- birth details + DOB
  step('24. Birth time / birth place, and the DOB shown beside the age');
  const bp = await apiForm('POST', '/api/profiles', A, {
    full_name: 'Birth Details Bride', gender: 'bride', dob: '1997-08-21', height_cm: 158,
    community_id: COMM_A, nakshatram_id: NAK, zodiac_id: ZOD,
    birth_time: '22:40', birth_place: 'Guntur',
    city: 'Nalgonda', state: 'Telangana', contact_phone: '9811111111',
  });
  check('create with birth details 201', 201, bp.status);
  const BP = bp.body?.profile;
  const BPID = BP?.id;
  check('birth_time stored as HH:MM', '22:40', BP?.birth_time);
  check('birth_place stored', 'Guntur', BP?.birth_place);
  check('bad birth time 400', 400, (await api('PATCH', `/api/profiles/${BPID}`, A, { birth_time: '25:99' })).status);
  check('PATCH birth_time 200', 200, (await api('PATCH', `/api/profiles/${BPID}`, A, { birth_time: '04:05' })).status);
  check('empty birth_time clears it', null, (await api('PATCH', `/api/profiles/${BPID}`, A, { birth_time: '' })).body.profile?.birth_time);
  await api('PATCH', `/api/profiles/${BPID}`, A, { birth_time: '22:40' });
  const bpList = (await api('GET', '/api/profiles?q=Birth%20Details', C)).body.profiles.find((x) => x.id === BPID);
  check('list row carries birth_time', '22:40', bpList?.birth_time);
  // Birth place joined the on-request set in 005 (SPEC §9.8).
  check('list row omits birth_place', false, 'birth_place' in (bpList || {}));
  const bpOther = (await api('GET', `/api/profiles/${BPID}`, C)).body.profile;
  check('other agent: birth_place OMITTED', false, 'birth_place' in bpOther);
  check('other agent still sees birth_time', '22:40', bpOther.birth_time);
  const bpShare = await api('POST', `/api/profiles/${BPID}/share`, C, { method: 'whatsapp' });
  const bpText = bpShare.body?.whatsapp_text || '';
  assertTrue('share text shows the DOB beside the age', /\d+ yrs \(21 Aug 1997\)/.test(bpText), bpText);
  assertTrue('share text has NO birth place', !bpText.includes('Guntur'), bpText);
  const bpHtml = await (await fetch(bpShare.body.share_url)).text();
  assertTrue('public page shows the DOB beside the age', bpHtml.includes('years (21 Aug 1997)'));
  assertTrue('public page shows birth time in 12h form', bpHtml.includes('10:40 PM'));
  assertTrue('public page has NO birth place', !bpHtml.includes('Guntur'));
  assertTrue('public page still has NO native place', !bpHtml.includes('Nalgonda'));
  const bpCard = await fetch(`${BASE}/api/profiles/${BPID}/share`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${C}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method: 'download' }),
  });
  check('download card renders with the birth rows 200', 200, bpCard.status);

  // ---------------------------------------------------------------- hold workflow
  step('25. Hold: any agent asks, uploader/admin approves, the holder keeps seeing it');
  const hp = await apiForm('POST', '/api/profiles', A, {
    full_name: 'Hold Test Groom', gender: 'groom', dob: '1994-05-05', community_id: COMM_A,
  });
  check('hold test profile created', 201, hp.status);
  const HPID = hp.body?.profile?.id;
  const seen = async (token) => (await api('GET', `/api/profiles/${HPID}`, token)).status;
  check('C sees the active profile', 200, await seen(C));

  const hreq = await api('POST', `/api/profiles/${HPID}/hold-request`, C, { note: 'Client is in talks' });
  check('C asks for a hold 201', 201, hreq.status);
  const HR = hreq.body?.hold_request;
  check('request is pending', 'pending', HR?.status);
  check('sent row never carries the uploader', false, 'uploaded_by' in (HR || {}) || 'requester' in (HR || {}));
  check('duplicate hold request 409', 409, (await api('POST', `/api/profiles/${HPID}/hold-request`, C, {})).status);
  check('B (other community) cannot request a hold', 404, (await api('POST', `/api/profiles/${HPID}/hold-request`, B, {})).status);
  check('profile still active while pending', 'active', (await api('GET', `/api/profiles/${HPID}`, A)).body.profile.status);
  check('detail shows my pending hold', 'pending', (await api('GET', `/api/profiles/${HPID}`, C)).body.profile.hold_request_status);
  check('uploader sees the pending count', 1, (await api('GET', `/api/profiles/${HPID}`, A)).body.profile.pending_hold_requests);
  check('requester cannot approve their own hold', 403, (await api('POST', `/api/hold-requests/${HR.id}/approve`, C)).status);
  const aHoldInbox = (await api('GET', '/api/hold-requests?box=inbox', A)).body.hold_requests;
  assertTrue('uploader inbox lists it with the requester', aHoldInbox.some((r) => r.id === HR.id && r.requester?.full_name));
  const cHoldSent = (await api('GET', '/api/hold-requests?box=sent', C)).body.hold_requests;
  assertTrue('sent box lists it without a requester block', cHoldSent.some((r) => r.id === HR.id && !r.requester));
  const aNotif = (await api('GET', '/api/notifications', A)).body;
  check('uploader notifications count the hold', 1, aNotif.counts?.hold_requests_inbox);
  assertTrue('badge includes hold requests', aNotif.badge >= 1);
  assertTrue('notification item for the hold', aNotif.items.some((i) => i.type === 'hold_request_received' && i.id === HR.id));

  check('uploader approves 200', 200, (await api('POST', `/api/hold-requests/${HR.id}/approve`, A)).status);
  check('profile now on_hold', 'on_hold', (await api('GET', `/api/profiles/${HPID}`, A)).body.profile.status);
  check('holder C still sees it', 200, await seen(C));
  check('holder sees hold_request_status approved', 'approved', (await api('GET', `/api/profiles/${HPID}`, C)).body.profile.hold_request_status);
  const dPhone = randomPhone('7');
  const signupD = await signupAgent({
    full_name: 'Agent D', phone: dPhone, password: 'secret123', agency_name: 'D Bureau', community_ids: [COMM_A],
  });
  await api('POST', `/api/admin/agents/${signupD.body?.agent?.id}/approve`, ADMIN);
  const D = signupD.body?.token;
  const D_ID = signupD.body?.agent?.id;
  check('another agent in the community cannot see the held profile', 404, await seen(D));
  check('held profile absent from that agent\'s list', 0, (await api('GET', '/api/profiles?q=Hold%20Test', D)).body.profiles.length);
  check('uploader sees who holds it', C_ID, (await api('GET', `/api/profiles/${HPID}`, A)).body.profile.held_by?.id);
  check('admin sees who holds it', C_ID, (await api('GET', `/api/profiles/${HPID}`, ADMIN)).body.profile.held_by?.id);
  check('holder does NOT get held_by', false, 'held_by' in (await api('GET', `/api/profiles/${HPID}`, C)).body.profile);
  const heldShare = await api('POST', `/api/profiles/${HPID}/share`, C, { method: 'link' });
  check('public link 404s while on hold', 404, (await fetch(heldShare.body.share_url)).status);
  check('outsider cannot release', 403, (await api('POST', `/api/hold-requests/${HR.id}/release`, D)).status);
  check('holder releases 200', 200, (await api('POST', `/api/hold-requests/${HR.id}/release`, C)).status);
  check('profile active again', 'active', (await api('GET', `/api/profiles/${HPID}`, A)).body.profile.status);
  check('the other agent sees it again', 200, await seen(D));
  check('release twice 409', 409, (await api('POST', `/api/hold-requests/${HR.id}/release`, C)).status);

  const own = await api('POST', `/api/profiles/${HPID}/hold-request`, A, {});
  check('uploader\'s own hold is approved at once', 'approved', own.body?.hold_request?.status);
  check('profile on_hold again', 'on_hold', (await api('GET', `/api/profiles/${HPID}`, A)).body.profile.status);
  check('hold on a held profile 409', 409, (await api('POST', `/api/profiles/${HPID}/hold-request`, ADMIN, {})).status);
  await api('PATCH', `/api/profiles/${HPID}`, A, { status: 'active' });
  const ownAfter = (await api('GET', '/api/hold-requests?box=sent', A)).body.hold_requests.find((r) => r.id === own.body.hold_request.id);
  check('PATCH back to active releases the hold', 'released', ownAfter?.status);

  const r2 = await api('POST', `/api/profiles/${HPID}/hold-request`, C, {});
  check('admin rejects 200', 200, (await api('POST', `/api/hold-requests/${r2.body.hold_request.id}/reject`, ADMIN)).status);
  check('profile stays active after a rejection', 'active', (await api('GET', `/api/profiles/${HPID}`, A)).body.profile.status);
  const r3 = await api('POST', `/api/profiles/${HPID}/hold-request`, C, {});
  check('requester cancels 200', 200, (await api('POST', `/api/hold-requests/${r3.body.hold_request.id}/cancel`, C)).status);
  check('cancel twice 409', 409, (await api('POST', `/api/hold-requests/${r3.body.hold_request.id}/cancel`, C)).status);
  const r4 = await api('POST', `/api/profiles/${HPID}/hold-request`, C, {});
  const r5 = await api('POST', `/api/profiles/${HPID}/hold-request`, D, {});
  await api('POST', `/api/hold-requests/${r4.body.hold_request.id}/approve`, A);
  const r5After = (await api('GET', '/api/hold-requests?box=sent', D)).body.hold_requests.find((r) => r.id === r5.body.hold_request.id);
  check('approving one hold turns the other pending one down', 'rejected', r5After?.status);
  await api('POST', `/api/hold-requests/${r4.body.hold_request.id}/release`, A);

  await api('PATCH', `/api/profiles/${HPID}`, A, { status: 'on_hold' });
  const viaPatch = (await api('GET', '/api/hold-requests?box=sent&status=approved', A)).body.hold_requests.filter((r) => r.profile_id === HPID);
  check('PATCH to on_hold logs an approved hold by the uploader', 1, viaPatch.length);
  check('on_hold list filter works for the uploader', 1, (await api('GET', `/api/profiles?mine=true&status=on_hold&q=Hold%20Test`, A)).body.profiles.length);
  const holdStats = (await api('GET', '/api/admin/stats', ADMIN)).body.stats;
  assertTrue('admin stats count holds', typeof holdStats.pending_hold_requests === 'number' && holdStats.on_hold_profiles >= 1);
  await api('PATCH', `/api/profiles/${HPID}`, A, { status: 'active' });

  // ---------------------------------------------------------------- delete
  step('26. Delete: uploader or admin only');
  check('other agent cannot delete', 403, (await api('DELETE', `/api/profiles/${HPID}`, C)).status);
  check('uploader gets can_delete', true, (await api('GET', `/api/profiles/${HPID}`, A)).body.profile.can_delete);
  check('other agent gets can_delete false', false, (await api('GET', `/api/profiles/${HPID}`, C)).body.profile.can_delete);
  check('uploader deletes 200', 200, (await api('DELETE', `/api/profiles/${HPID}`, A)).status);
  check('deleted profile 404', 404, (await api('GET', `/api/profiles/${HPID}`, A)).status);
  check('admin deletes another agent\'s profile', 200, (await api('DELETE', `/api/profiles/${BPID}`, ADMIN)).status);
  check('deleting again 404', 404, (await api('DELETE', `/api/profiles/${BPID}`, ADMIN)).status);
  check('its share link is gone too', 404, (await fetch(bpShare.body.share_url)).status);


  // ---------------------------------------------------------------- Mediator fields + PDF share
  step('27. Religion, mother tongue, known languages, food habit, siblings — and the PDF share');
  const REL = m.religions[0].id;
  const LANG = m.languages.slice(0, 3).map((l) => l.id);
  const FOOD = m.food_habits[0].id;
  const mf = await apiForm(
    'POST',
    '/api/profiles',
    A,
    {
      full_name: 'Mediator Fields Bride', gender: 'bride', dob: '1996-03-03', height_cm: 158, community_id: COMM_A,
      religion_id: REL, mother_tongue_id: LANG[0], known_language_ids: LANG.join(','), food_habit_id: FOOD,
      has_siblings: 'true', siblings_count: 2,
      siblings_details: 'One elder brother (married, Pune), one younger sister.',
      city: 'Nalgonda', state: 'Telangana', contact_phone: '9811111111', about: 'Calm and cheerful.',
    },
    [{ buffer: TINY_JPEG, name: 'photo.jpg', type: 'image/jpeg' }],
  );
  check('create with the new fields 201', 201, mf.status);
  const MF = mf.body?.profile;
  const MFID = MF?.id;
  check('religion resolved', m.religions[0].name, MF?.religion?.name);
  check('mother tongue resolved', m.languages[0].name, MF?.mother_tongue?.name);
  check('known languages saved (3)', 3, MF?.known_languages?.length);
  check('food habit resolved', m.food_habits[0].name, MF?.food_habit?.name);
  check('has_siblings true', true, MF?.has_siblings);
  check('siblings_count 2', 2, MF?.siblings_count);
  assertTrue('siblings_details saved', (MF?.siblings_details || '').includes('elder brother'));

  const mfList = (
    await api('GET', `/api/profiles?religion_id=${REL}&language_id=${LANG[1]}&food_habit_id=${FOOD}`, C)
  ).body.profiles;
  assertTrue('list filters by religion + language + food habit', mfList.some((x) => x.id === MFID));
  const mfRow = mfList.find((x) => x.id === MFID);
  check('list row carries known languages', 3, mfRow?.known_languages?.length);
  // Siblings joined the on-request set in 005 (SPEC §9.8).
  check('list row omits has_siblings', false, 'has_siblings' in (mfRow || {}));
  check('list row omits siblings_count', false, 'siblings_count' in (mfRow || {}));
  const mfOther = (await api('GET', `/api/profiles/${MFID}`, C)).body.profile;
  check('other agent: has_siblings OMITTED', false, 'has_siblings' in mfOther);
  check('other agent: siblings_details OMITTED', false, 'siblings_details' in mfOther);
  check('other agent: family_details OMITTED', false, 'family_details' in mfOther);
  check('other agent still sees food habit', m.food_habits[0].name, mfOther.food_habit?.name);
  check('unknown language 400', 400, (await api('PATCH', `/api/profiles/${MFID}`, A, { known_language_ids: [999999] })).status);
  const mfClear = await api('PATCH', `/api/profiles/${MFID}`, A, { known_language_ids: [] });
  check('PATCH clears known languages', 0, mfClear.body.profile?.known_languages?.length);
  const mfNone = await api('PATCH', `/api/profiles/${MFID}`, A, { has_siblings: false });
  check('no siblings -> count 0', 0, mfNone.body.profile?.siblings_count);
  check('no siblings -> details null', null, mfNone.body.profile?.siblings_details);
  const mfUnset = await api('PATCH', `/api/profiles/${MFID}`, A, { has_siblings: null });
  check('siblings not recorded -> null', null, mfUnset.body.profile?.has_siblings);
  await api('PATCH', `/api/profiles/${MFID}`, A, {
    has_siblings: true, siblings_count: 2,
    siblings_details: 'One elder brother (married, Pune), one younger sister.', known_language_ids: LANG,
  });

  const mfShare = await api('POST', `/api/profiles/${MFID}/share`, C, { method: 'whatsapp' });
  check('share 200', 200, mfShare.status);
  assertTrue('share text mentions religion', (mfShare.body.whatsapp_text || '').includes(m.religions[0].name));
  const mfHtml = await (await fetch(mfShare.body.share_url)).text();
  assertTrue('public page shows religion', mfHtml.includes(m.religions[0].name));
  assertTrue('public page shows mother tongue', mfHtml.includes('Mother tongue'));
  assertTrue('public page shows languages known', mfHtml.includes('Languages known'));
  assertTrue('public page has NO siblings row at all', !/Siblings<\/dt>/.test(mfHtml));
  assertTrue('public page has NO siblings details', !mfHtml.includes('elder brother'));
  assertTrue('share text has NO siblings details', !(mfShare.body.whatsapp_text || '').includes('elder brother'));
  assertTrue('public page still has NO native place', !mfHtml.includes('Nalgonda'));
  assertTrue('public page is branded Wedbook', mfHtml.includes('<div class="name">Wedbook</div>'));
  assertTrue('public page has an og:image for WhatsApp previews', mfHtml.includes('og:image'));

  const pdfRes = await fetch(`${BASE}/api/profiles/${MFID}/share`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${C}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method: 'pdf' }),
  });
  const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
  check('PDF share 200', 200, pdfRes.status);
  check('PDF content type', 'application/pdf', pdfRes.headers.get('content-type'));
  assertTrue(`PDF starts with %PDF (${pdfBuf.length} bytes)`, pdfBuf.subarray(0, 4).toString() === '%PDF');
  assertTrue('PDF is not empty', pdfBuf.length > 10000, `${pdfBuf.length} bytes`);
  assertTrue(
    'PDF filename is set',
    /filename=".*\.pdf"/.test(pdfRes.headers.get('content-disposition') || ''),
  );
  check('unknown share method 400', 400, (await api('POST', `/api/profiles/${MFID}/share`, C, { method: 'fax' })).status);
  const mfLogs = (await api('GET', `/api/admin/logs/shares?profile_id=${MFID}`, ADMIN)).body.logs;
  assertTrue('pdf share was logged', mfLogs.some((l) => l.method === 'pdf'));
  check('agent outside the community cannot fetch a PDF (404)', 404, (await api('POST', `/api/profiles/${MFID}/share`, B, { method: 'pdf' })).status);

  // ================================================================ SPEC §9 — Gandharva
  // ---------------------------------------------------------------- OTP hardening
  step('28. OTP hardening (SPEC §9.1): cooldown, wrong / consumed codes, proof of the number');
  const xPhone = randomPhone('9');
  const xSend = await api('POST', '/api/auth/otp/send', null, { phone: xPhone });
  check('otp send 200', 200, xSend.status);
  check('send response says sent', true, xSend.body?.sent);
  check('send response carries expires_in 300', 300, xSend.body?.expires_in);
  check('send response carries retry_after 30', 30, xSend.body?.retry_after);
  if (xSend.body?.mock) {
    assertTrue('mock provider echoes a 6-digit mock_code', /^\d{6}$/.test(String(xSend.body?.mock_code ?? OTP_CODE)));
  } else {
    console.log('  (real OTP provider — using OTP_CODE for the verifications)');
  }
  const xCode = codeFrom(xSend);
  const wrongCode = xCode === '000000' ? '999999' : '000000';
  const cooldown = await api('POST', '/api/auth/otp/send', null, { phone: xPhone });
  check('resend within 30 s is 429', 429, cooldown.status);
  check('error code otp_cooldown', 'otp_cooldown', cooldown.body?.error);
  const wrong = await api('POST', '/api/auth/otp/verify', null, { phone: xPhone, code: wrongCode });
  check('wrong code 400', 400, wrong.status);
  check('error code invalid_otp', 'invalid_otp', wrong.body?.error);
  check('non-numeric code is a validation error', 400, (await api('POST', '/api/auth/otp/verify', null, { phone: xPhone, code: 'abc' })).status);
  const noProof = await api('POST', '/api/auth/signup', null, {
    full_name: 'Agent X', phone: xPhone, password: 'secret123', agency_name: 'X Bureau', community_ids: [COMM_A],
  });
  check('signup without a verification token 400', 400, noProof.status);
  check('error code phone_not_verified', 'phone_not_verified', noProof.body?.error);
  check('garbage token is phone_not_verified too', 'phone_not_verified', (await api('POST', '/api/auth/signup', null, {
    full_name: 'Agent X', phone: xPhone, password: 'secret123', community_ids: [COMM_A], phone_verification_token: 'nope.nope.nope',
  })).body?.error);
  const xVerify = await api('POST', '/api/auth/otp/verify', null, { phone: xPhone, code: xCode });
  check('right code 200', 200, xVerify.status);
  const X_TOKEN = xVerify.body?.verification_token;
  assertTrue('verify returns a verification_token', typeof X_TOKEN === 'string' && X_TOKEN.split('.').length === 3);
  const consumed = await api('POST', '/api/auth/otp/verify', null, { phone: xPhone, code: xCode });
  check('a code verifies once — second use 410', 410, consumed.status);
  check('error code otp_expired', 'otp_expired', consumed.body?.error);
  const otherPhone = await api('POST', '/api/auth/signup', null, {
    full_name: 'Agent Y', phone: randomPhone('8'), password: 'secret123', community_ids: [COMM_A], phone_verification_token: X_TOKEN,
  });
  check('token for another number is refused', 400, otherPhone.status);
  check('error code phone_not_verified', 'phone_not_verified', otherPhone.body?.error);
  const signupX = await api('POST', '/api/auth/signup', null, {
    full_name: 'Agent X', phone: xPhone, password: 'secret123', agency_name: 'X Bureau', community_ids: [COMM_A], phone_verification_token: X_TOKEN,
  });
  check('signup with the proof 201', 201, signupX.status);
  check('agent X is active at once (rule 2, SPEC §9.23 A)', 'active', signupX.body?.agent?.status);
  const X_ID = signupX.body?.agent?.id;
  // Suspended: the "inactive agent" fixture below (signups are never pending any more).
  check('admin suspends X', 'suspended', (await api('POST', `/api/admin/agents/${X_ID}/suspend`, ADMIN)).body?.agent?.status);
  check('same proof again 409 phone_taken', 409, (await api('POST', '/api/auth/signup', null, {
    full_name: 'Agent X', phone: xPhone, password: 'secret123', community_ids: [COMM_A], phone_verification_token: X_TOKEN,
  })).status);
  check('otp send for a number that is now an agent 409', 409, (await api('POST', '/api/auth/otp/send', null, { phone: xPhone })).status);
  check('otp send with a bad number 400', 400, (await api('POST', '/api/auth/otp/send', null, { phone: '12' })).status);

  // Customer side: any number may ask for a code (no enumeration); verify says login vs new.
  const kPhone = randomPhone('6');
  const kSend = await api('POST', '/api/customer/auth/otp/send', null, { phone: kPhone });
  check('customer otp send 200 for an unknown number', 200, kSend.status);
  const kCode = codeFrom(kSend);
  check('customer wrong code 400', 400, (await api('POST', '/api/customer/auth/otp/verify', null, { phone: kPhone, code: xCode === kCode ? wrongCode : '000000' })).status);
  const kVerify = await api('POST', '/api/customer/auth/otp/verify', null, { phone: kPhone, code: kCode });
  check('customer verify 200', 200, kVerify.status);
  check('unknown number → new: true', true, kVerify.body?.new);
  const K_TOKEN = kVerify.body?.verification_token;
  assertTrue('… with a verification_token', typeof K_TOKEN === 'string');
  check('customer verify twice 410', 410, (await api('POST', '/api/customer/auth/otp/verify', null, { phone: kPhone, code: kCode })).status);
  const kNoProof = await api('POST', '/api/customer/auth/signup', null, { full_name: 'Kiran Customer', phone: kPhone, agent_phone: cPhone });
  check('customer signup without proof 400', 400, kNoProof.status);
  check('error code phone_not_verified', 'phone_not_verified', kNoProof.body?.error);
  check('agent-purpose token is not customer proof', 'phone_not_verified', (await api('POST', '/api/customer/auth/signup', null, {
    full_name: 'Kiran Customer', phone: kPhone, agent_phone: cPhone, phone_verification_token: X_TOKEN,
  })).body?.error);
  const noAgent = await api('POST', '/api/customer/auth/signup', null, {
    full_name: 'Kiran Customer', phone: kPhone, agent_phone: '6000000001', phone_verification_token: K_TOKEN,
  });
  check('unknown agent phone 404', 404, noAgent.status);
  check('error code agent_not_found', 'agent_not_found', noAgent.body?.error);
  const pendingAgent = await api('POST', '/api/customer/auth/signup', null, {
    full_name: 'Kiran Customer', phone: kPhone, agent_phone: xPhone, phone_verification_token: K_TOKEN,
  });
  check('pending agent 400', 400, pendingAgent.status);
  check('error code agent_not_active', 'agent_not_active', pendingAgent.body?.error);

  // ---------------------------------------------------------------- customer signup + pending gating
  step('29. Customer signup is PENDING until the agent approves (SPEC §9.2 / §9.3-A / §9.9)');
  const signupK = await api('POST', '/api/customer/auth/signup', null, {
    full_name: 'Kiran Customer', phone: kPhone, agent_phone: `+91 ${cPhone}`, phone_verification_token: K_TOKEN,
  });
  check('customer signup 201', 201, signupK.status);
  const K1 = signupK.body?.token;
  const K1_ID = signupK.body?.customer?.id;
  check('new customer is pending', 'pending', signupK.body?.customer?.status);
  check('source is app', 'app', signupK.body?.customer?.source);
  check('attached to agent C', C_ID, signupK.body?.customer?.agent?.id);
  check('me carries the agent as a directory card (phone)', cPhone, signupK.body?.customer?.agent?.phone);
  check("me carries the agent's communities (C is in 2)", 2, signupK.body?.customer?.agent?.communities?.length);
  check('no profile yet', false, signupK.body?.customer?.has_profile);
  check('no pending agent change', null, signupK.body?.customer?.pending_agent_change);
  check('same number again 409 phone_taken', 409, (await api('POST', '/api/customer/auth/signup', null, {
    full_name: 'Kiran Customer', phone: kPhone, agent_phone: cPhone, phone_verification_token: K_TOKEN,
  })).status);
  if (!K1) {
    console.log(red('\nCannot continue without a customer token.'));
    process.exit(1);
  }

  // Two audiences, one JWT secret: the typ claim keeps them apart (SPEC §9.2).
  const kOnAgent = await api('GET', '/api/profiles', K1);
  check('customer token on an agent route 401', 401, kOnAgent.status);
  check('error code invalid_token', 'invalid_token', kOnAgent.body?.error);
  check('customer token on /clients 401', 401, (await api('GET', '/api/clients', K1)).status);
  check('customer token on /auth/me 401', 401, (await api('GET', '/api/auth/me', K1)).status);
  const cOnCustomer = await api('GET', '/api/customer/auth/me', C);
  check('agent token on a customer route 401', 401, cOnCustomer.status);
  check('error code invalid_token', 'invalid_token', cOnCustomer.body?.error);
  check('agent token on /customer/profiles 401', 401, (await api('GET', '/api/customer/profiles', C)).status);
  check('no token on a customer route 401', 401, (await api('GET', '/api/customer/profile')).status);

  const kMe = await api('GET', '/api/customer/auth/me', K1);
  check('pending customer CAN read /customer/auth/me (waiting screen)', 200, kMe.status);
  check('me says pending', 'pending', kMe.body?.customer?.status);
  // v2.2 (SPEC §9.12): a pending customer browses in GUEST mode — locked cards only.
  const kBrowse = await api('GET', '/api/customer/profiles', K1);
  check('pending customer browses as a guest 200', 200, kBrowse.status);
  check('browse says access guest', 'guest', kBrowse.body?.access);
  check('guest rows are locked', true, kBrowse.body?.profiles?.every((x) => x.locked === true));
  check('guest rows carry no name', true, kBrowse.body?.profiles?.every((x) => !('full_name' in x)));
  check('pending customer cannot open a profile', 'unlock_required', (await api('GET', `/api/customer/profiles/${PID}`, K1)).body?.error);
  check('pending customer cannot list interests', 403, (await api('GET', '/api/customer/interests', K1)).status);
  check('pending customer CAN see the agent directory (guest mode)', 200, (await api('GET', '/api/customer/agents', K1)).status);
  check('pending customer cannot ask to change agent', 403, (await api('POST', '/api/customer/agent-change', K1, { to_agent_id: B_ID })).status);
  check('pending customer cannot mark interest', 403, (await api('POST', `/api/customer/profiles/${PID}/interest`, K1, {})).status);
  const noProfile = await api('GET', '/api/customer/profile', K1);
  check('own profile before creating it 404', 404, noProfile.status);
  check('error code no_profile', 'no_profile', noProfile.body?.error);

  // The profile can be filled in while waiting; it is stored HIDDEN and `status` is ignored.
  const kCreate = await apiForm('POST', '/api/customer/profile', K1, {
    full_name: 'Kiran Customer', gender: 'groom', dob: '1995-09-09', height_cm: 172, community_id: COMM_A,
    education_id: EDU, profession_id: PROF, status: 'active', about: 'Software engineer, likes trekking.',
    city: 'Nalgonda', state: 'Telangana', father_name: 'Krishna Rao', father_phone: '9833333333',
    contact_name: 'Krishna Rao', contact_phone: '9833333333', work_place: 'Hyderabad',
    has_siblings: 'true', siblings_count: 1, elder_sisters: 1, family_details: 'Father runs a shop.',
  }, [{ buffer: TINY_JPEG, name: 'me.jpg', type: 'image/jpeg' }]);
  check('pending customer creates their profile 201', 201, kCreate.status);
  const KP = kCreate.body?.profile;
  const K1PID = KP?.id;
  check('profile stored hidden while pending', 'hidden', KP?.status);
  check('profile is mine', true, KP?.is_mine);
  check('profile flagged as a customer profile', true, KP?.is_customer_profile);
  check('owner sees the on-request block (native place)', 'Nalgonda', KP?.city);
  check('owner sees father phone', '9833333333', KP?.father_phone);
  check('owner sees siblings', 1, KP?.elder_sisters);
  check('owner contact_access granted', 'granted', KP?.contact_access);
  check('photo stored', 1, KP?.photos?.length);
  assertTrue('photo url points at the customer photo route', String(KP?.photos?.[0]?.url || '').startsWith('/api/customer/photos/'));
  check('uploader identity never sent to a customer', false, 'uploaded_by' in (KP || {}));
  const kAgain = await apiForm('POST', '/api/customer/profile', K1, { full_name: 'Dup', gender: 'groom', dob: '1995-09-09', community_id: COMM_A });
  check('second profile 409', 409, kAgain.status);
  check('error code profile_exists', 'profile_exists', kAgain.body?.error);
  check('GET own profile 200', 200, (await api('GET', '/api/customer/profile', K1)).status);
  const kPatch = await api('PATCH', '/api/customer/profile', K1, { status: 'active', about: 'Updated while pending.' });
  check('PATCH own profile 200', 200, kPatch.status);
  check('PATCH ignores status (still hidden)', 'hidden', kPatch.body?.profile?.status);
  check('PATCH applied the other field', 'Updated while pending.', kPatch.body?.profile?.about);
  check('empty PATCH 400', 400, (await api('PATCH', '/api/customer/profile', K1, { status: 'active' })).status);
  const ownPhoto = await raw(`${BASE}${KP.photos[0].url}`, { token: K1 });
  check('own photo streams while pending', 200, ownPhoto.status);
  check('own photo is a JPEG', 'image/jpeg', ownPhoto.headers.get('content-type'));
  const kMore = await apiForm('POST', '/api/customer/profile/photos', K1, {}, [{ buffer: TINY_JPEG, name: 'two.jpg', type: 'image/jpeg' }]);
  check('add a photo 201', 201, kMore.status);
  const K1_PHOTO2 = kMore.body?.photos?.[0]?.id;
  check('make it primary 200', 200, (await api('POST', `/api/customer/photos/${K1_PHOTO2}/primary`, K1)).status);
  check('delete it 200', 200, (await api('DELETE', `/api/customer/photos/${K1_PHOTO2}`, K1)).status);
  check('cannot delete another profile\'s photo', 403, (await api('DELETE', `/api/customer/photos/${P.photos[0].id}`, K1)).status);
  check('guest gets the primary photo of an active profile', 200, (await raw(`${BASE}/api/customer/photos/${P.photos[0].id}`, { token: K1 })).status);
  check('me now has a profile', true, (await api('GET', '/api/customer/auth/me', K1)).body?.customer?.has_profile);
  check('the new profile is unpaid', 'payment_pending', (await api('GET', '/api/customer/profile', K1)).body?.profile?.visibility);
  // Pay the ₹150 fee (mock) while pending — it stays hidden until approval (SPEC §9.12).
  const kOrder = await api('POST', `/api/customer/my-profiles/${K1PID}/payment`, K1);
  check('checkout 201', 201, kOrder.status);
  const kPaid = await api('POST', `/api/customer/payments/${kOrder.body?.payment?.id}/confirm`, K1, {});
  check('mock payment confirmed', 'paid', kPaid.body?.payment?.status);
  check('paid while pending → awaiting approval', 'awaiting_approval', kPaid.body?.profile?.visibility);
  check('… and still hidden', 'hidden', kPaid.body?.profile?.status);

  // The hidden profile belongs to the customer's agent (uploaded_by = C) and stays invisible to others.
  const cSeesK = await api('GET', `/api/profiles/${K1PID}`, C);
  check('agent C sees the hidden profile under their uploads', 200, cSeesK.status);
  check('uploaded_by is the agent', C_ID, cSeesK.body?.profile?.uploaded_by);
  check('agent sees which customer owns it', K1_ID, cSeesK.body?.profile?.customer_id);
  check('hidden customer profile invisible to agent A', 404, (await api('GET', `/api/profiles/${K1PID}`, A)).status);
  check('C lists it under mine + hidden', 1, (await api('GET', `/api/profiles?mine=true&status=hidden&q=Kiran%20Customer`, C)).body?.profiles?.filter((x) => x.id === K1PID).length);

  // ---------------------------------------------------------------- agent: Clients
  step('30. Clients (SPEC §9.5): own clients only, approve flips the hidden profile, registration link');
  const cClients = await api('GET', '/api/clients', C);
  check('clients list 200', 200, cClients.status);
  const kRow = cClients.body?.clients?.find((x) => x.id === K1_ID);
  assertTrue('K1 appears in C\'s clients', Boolean(kRow));
  check('client row is pending', 'pending', kRow?.status);
  check('client row source app', 'app', kRow?.source);
  check('client row phone (own agent sees it)', kPhone, kRow?.phone);
  check('client row embeds the profile summary', K1PID, kRow?.profile?.id);
  check('embedded profile is hidden', 'hidden', kRow?.profile?.status);
  check('has_profile true', true, kRow?.has_profile);
  check('interests_count 0', 0, kRow?.interests_count);
  check('no pending agent change', null, kRow?.pending_agent_change);
  check('agent rows do not carry `agent` (admin only)', false, 'agent' in (kRow || {}));
  check('status filter finds it', 1, (await api('GET', '/api/clients?status=pending', C)).body?.clients?.filter((x) => x.id === K1_ID).length);
  check('q filter by phone finds it', 1, (await api('GET', `/api/clients?q=${kPhone}`, C)).body?.clients?.filter((x) => x.id === K1_ID).length);
  check('another agent does not list it', 0, (await api('GET', '/api/clients', A)).body?.clients?.filter((x) => x.id === K1_ID).length);
  const aDetail = await api('GET', `/api/clients/${K1_ID}`, A);
  check('another agent cannot open it', 403, aDetail.status);
  check('error code not_your_client', 'not_your_client', aDetail.body?.error);
  check('another agent cannot approve it', 403, (await api('POST', `/api/clients/${K1_ID}/approve`, A)).status);
  check('unknown client 404', 404, (await api('GET', '/api/clients/999999999', C)).status);
  const cDetail = await api('GET', `/api/clients/${K1_ID}`, C);
  check('own client detail 200', 200, cDetail.status);
  check('detail embeds interests[]', 0, cDetail.body?.client?.interests?.length);
  check('detail embeds agent_change_requests[]', 0, cDetail.body?.client?.agent_change_requests?.length);
  const cNotif = (await api('GET', '/api/notifications', C)).body;
  assertTrue('agent is notified of the pending client', cNotif?.counts?.pending_clients >= 1);
  assertTrue('notification item client_pending', cNotif?.items?.some((i) => i.type === 'client_pending' && i.customer_id === K1_ID));
  assertTrue('badge includes pending clients', cNotif?.badge >= 1);

  const approved1 = await api('POST', `/api/clients/${K1_ID}/approve`, C);
  check('approve 200', 200, approved1.status);
  check('client now active', 'active', approved1.body?.client?.status);
  assertTrue('approved_at stamped', Boolean(approved1.body?.client?.approved_at));
  check('the hidden profile went active with them', 'active', approved1.body?.client?.profile?.status);
  check('approve twice 409', 409, (await api('POST', `/api/clients/${K1_ID}/approve`, C)).status);
  check('error code wrong_status', 'wrong_status', (await api('POST', `/api/clients/${K1_ID}/approve`, C)).body?.error);
  check('reject an active client 409', 409, (await api('POST', `/api/clients/${K1_ID}/reject`, C)).status);
  check('customer sees active on /me', 'active', (await api('GET', '/api/customer/auth/me', K1)).body?.customer?.status);
  check('customer\'s own profile reads active', 'active', (await api('GET', '/api/customer/profile', K1)).body?.profile?.status);
  const aSeesK = await api('GET', `/api/profiles/${K1PID}`, A);
  check('agent A (same community) now sees the profile', 200, aSeesK.status);
  check('… without uploader identity', false, 'uploaded_by' in (aSeesK.body?.profile || {}));
  check('… without the owning customer', false, 'customer_id' in (aSeesK.body?.profile || {}));
  check('… without the on-request block', false, 'father_phone' in (aSeesK.body?.profile || {}));
  check('… flagged as a customer profile', true, aSeesK.body?.profile?.is_customer_profile);
  check('suspend 200', 200, (await api('POST', `/api/clients/${K1_ID}/suspend`, C)).status);
  const kSuspended = await api('GET', '/api/customer/profiles', K1);
  check('suspended customer blocked', 403, kSuspended.status);
  check('error code account_suspended', 'account_suspended', kSuspended.body?.error);
  check('activate 200', 200, (await api('POST', `/api/clients/${K1_ID}/activate`, C)).status);
  check('activate an active client 409', 409, (await api('POST', `/api/clients/${K1_ID}/activate`, C)).status);

  // Reject path with a second app customer.
  const k2Phone = randomPhone('6');
  const signupK2 = await signupCustomer({ full_name: 'Reject Me', phone: k2Phone, agent_phone: cPhone });
  check('second customer signup 201', 201, signupK2.status);
  const K2 = signupK2.body?.token;
  const K2_ID = signupK2.body?.customer?.id;
  check('admin can open any client', 200, (await api('GET', `/api/clients/${K2_ID}`, ADMIN)).status);
  check('admin client rows carry the owning agent', C_ID, (await api('GET', `/api/clients/${K2_ID}`, ADMIN)).body?.client?.agent?.id);
  const rejected = await api('POST', `/api/clients/${K2_ID}/reject`, C);
  check('reject 200', 200, rejected.status);
  check('client now rejected', 'rejected', rejected.body?.client?.status);
  check('approve a rejected client (agent) 409', 409, (await api('POST', `/api/clients/${K2_ID}/approve`, C)).status);
  const k2Blocked = await api('GET', `/api/customer/profiles/${PID}`, K2);
  check('rejected customer cannot open profiles', 403, k2Blocked.status);
  check('error code unlock_required', 'unlock_required', k2Blocked.body?.error);
  check('rejected customer still reads /me', 'rejected', (await api('GET', '/api/customer/auth/me', K2)).body?.customer?.status);

  // Registration link (SPEC §9.3-B).
  const link1 = await api('GET', '/api/clients/registration-link', C);
  check('registration link 200', 200, link1.status);
  assertTrue('link looks like /r/<token>', /\/r\/[A-Za-z0-9_-]{8,64}$/.test(link1.body?.url || ''), link1.body?.url);
  assertTrue('whatsapp text carries the link and the agent', (link1.body?.whatsapp_text || '').includes(link1.body?.url) && (link1.body?.whatsapp_text || '').includes('Agent C'));
  check('same link on a second read', link1.body?.url, (await api('GET', '/api/clients/registration-link', C)).body?.url);
  check('the form is public', 200, (await raw(link1.body.url)).status);
  const link2 = await api('POST', '/api/clients/registration-link/rotate', C);
  check('rotate 200', 200, link2.status);
  assertTrue('rotate changes the link', link2.body?.url && link2.body.url !== link1.body?.url);
  check('old link 404s', 404, (await raw(link1.body.url)).status);
  check('new link works', 200, (await raw(link2.body.url)).status);
  const REG_URL = link2.body?.url;
  const OLD_REG_URL = link1.body?.url;

  // ---------------------------------------------------------------- customer browse scope
  step('31. Customer browse (SPEC §9.9): opposite gender, agent\'s communities, never self, never on-request');
  // K1 is a groom in community A, attached to C (communities A + B after step 15).
  let COMM_X = m.communities[2]?.id;
  if (!COMM_X) {
    const addX = await api('POST', '/api/admin/masters/communities', ADMIN, { name: `Scope Community ${Date.now()}` });
    COMM_X = addX.body?.row?.id;
  }
  assertTrue('a third community exists for the out-of-scope fixture', Boolean(COMM_X));
  const scopePhoto = await samplePhoto('Scope');
  const scopeBride = await apiForm('POST', '/api/profiles', B, {
    full_name: 'Scope Test Bride', gender: 'bride', dob: '1997-01-15', height_cm: 160, community_id: COMM_B,
    city: 'Ongole', state: 'Andhra Pradesh', father_name: 'Bride Father', contact_phone: '9844444444',
    work_place: 'Vijayawada', family_details: 'Two brothers, both married.', has_siblings: 'true', siblings_count: 2,
  }, [{ buffer: scopePhoto, name: 'scope.jpg', type: 'image/jpeg' }]);
  check('B uploads a bride in community B', 201, scopeBride.status);
  const SBID = scopeBride.body?.profile?.id;
  const SB_PHOTO = scopeBride.body?.profile?.photos?.[0]?.id;
  const scopeGroom = await apiForm('POST', '/api/profiles', A, {
    full_name: 'Scope Test Groom', gender: 'groom', dob: '1993-01-15', community_id: COMM_A,
  });
  check('A uploads a groom in community A', 201, scopeGroom.status);
  const SGID = scopeGroom.body?.profile?.id;
  const outside = await apiForm('POST', '/api/profiles', ADMIN, {
    full_name: 'Scope Outside Bride', gender: 'bride', dob: '1998-01-15', community_id: COMM_X,
  }, [{ buffer: TINY_JPEG, name: 'o.jpg', type: 'image/jpeg' }]);
  check('admin uploads a bride outside C\'s communities', 201, outside.status);
  const OBID = outside.body?.profile?.id;
  const OB_PHOTO = outside.body?.profile?.photos?.[0]?.id;

  const browse = await api('GET', '/api/customer/profiles?limit=100', K1);
  check('browse 200', 200, browse.status);
  check('gender defaults to the opposite of my profile (bride)', 'bride', browse.body?.gender);
  assertTrue('every row is a bride', (browse.body?.profiles || []).every((x) => x.gender === 'bride'));
  assertTrue('every row is active', (browse.body?.profiles || []).every((x) => x.status === 'active'));
  // …unless the profile's family widened its audience (SPEC §9.18 E) — rows left by
  // steps 44 / 45 of an earlier run on the same database. The admin view tells which.
  let inScope = true;
  for (const x of (browse.body?.profiles || []).filter((r) => ![COMM_A, COMM_B].includes(r.community?.id))) {
    const full = (await api('GET', `/api/profiles/${x.id}`, ADMIN)).body?.profile;
    if (![COMM_A, COMM_B].includes(full?.community?.id) && !full?.audience_all && !full?.audience_communities?.length) inScope = false;
  }
  assertTrue('every row is in one of the agent\'s communities (or shown to them by its own audience)', inScope);
  const seesInBrowse = async (qs, id, token = K1) =>
    ((await api('GET', `/api/customer/profiles?${qs}`, token)).body?.profiles || []).filter((x) => x.id === id).length;
  check('sees Priya (community A, uploaded by A)', 1, await seesInBrowse('q=Priya%20Kumari&limit=100', PID));
  check('sees the bride in community B (agent C is in B too)', 1, await seesInBrowse('q=Scope%20Test%20Bride', SBID));
  check('bride outside the agent\'s communities is NOT listed', 0, await seesInBrowse('q=Scope%20Outside', OBID));
  check('grooms are not listed by default', 0, await seesInBrowse('q=Scope%20Test%20Groom', SGID));
  // SPEC §9.27 F: with a profile of my own only the other gender — asking for grooms changes nothing.
  check('gender=groom is ignored once I have a profile', 0, await seesInBrowse('gender=groom&q=Scope%20Test%20Groom', SGID));
  const lockedPage = (await api('GET', '/api/customer/profiles?gender=groom', K1)).body;
  check('… the page says brides, locked', 'bride,true', `${lockedPage?.gender},${lockedPage?.gender_locked}`);
  check('own profile is never listed', 0, await seesInBrowse('gender=groom&q=Kiran%20Customer', K1PID));
  check('community filter narrows within scope', 0, await seesInBrowse(`community_id=${COMM_A}&q=Scope%20Test%20Bride`, SBID));
  // `mine` / `status` are not customer filters (SPEC §9.9): they are ignored, never honoured.
  check('mine=true is ignored (own profile still absent)', 0, await seesInBrowse('mine=true&gender=groom&q=Kiran%20Customer', K1PID));
  const kRowP = (await api('GET', `/api/customer/profiles?q=Priya%20Kumari&limit=100`, K1)).body.profiles.find((x) => x.id === PID);
  for (const key of ['city', 'state', 'work_place', 'birth_place', 'father_name', 'contact_phone', 'family_details', 'has_siblings', 'siblings_count', 'uploaded_by', 'customer_id']) {
    check(`browse row omits ${key}`, false, key in (kRowP || {}));
  }
  check('browse row carries interest_status null', null, kRowP?.interest_status);
  check('browse row carries is_interested false', false, kRowP?.is_interested);
  check('browse row is_mine false', false, kRowP?.is_mine);
  assertTrue('browse row photo urls use the customer photo route', String(kRowP?.primary_photo_url || '').startsWith('/api/customer/photos/'));

  const kDetail = await api('GET', `/api/customer/profiles/${PID}`, K1);
  check('customer detail 200', 200, kDetail.status);
  check('detail contact_access none', 'none', kDetail.body?.profile?.contact_access);
  check('detail interest null', null, kDetail.body?.profile?.interest);
  for (const key of ['city', 'contact_phone', 'father_phone', 'work_place', 'family_details', 'siblings_details', 'property_share', 'uploaded_by', 'customer_id']) {
    check(`customer detail omits ${key}`, false, key in (kDetail.body?.profile || {}));
  }
  check('detail still shows public horoscope (birth_time)', true, 'birth_time' in (kDetail.body?.profile || {}));
  check('out-of-scope profile detail 404', 404, (await api('GET', `/api/customer/profiles/${OBID}`, K1)).status);
  await api('PATCH', `/api/profiles/${SGID}`, A, { status: 'hidden' });
  check('hidden profile detail 404 for a customer', 404, (await api('GET', `/api/customer/profiles/${SGID}`, K1)).status);
  check('hidden profile absent from the customer list', 0, await seesInBrowse('gender=groom&q=Scope%20Test%20Groom', SGID));
  check('status=hidden is ignored (still absent)', 0, await seesInBrowse('status=hidden&gender=groom&q=Scope%20Test%20Groom', SGID));
  await api('PATCH', `/api/profiles/${SGID}`, A, { status: 'active' });
  const kOwnDetail = await api('GET', `/api/customer/profiles/${K1PID}`, K1);
  check('own profile through the browse route 200', 200, kOwnDetail.status);
  check('own profile carries the on-request block', 'Nalgonda', kOwnDetail.body?.profile?.city);
  check('own profile is_mine', true, kOwnDetail.body?.profile?.is_mine);

  // Other people's photos are WATERMARKED for customers; the agent's copy is not.
  const plain = await raw(`${BASE}/api/photos/${SB_PHOTO}`, { token: B });
  const marked = await raw(`${BASE}/api/customer/photos/${SB_PHOTO}`, { token: K1 });
  check('customer fetches another profile\'s photo 200', 200, marked.status);
  check('… as a JPEG', 'image/jpeg', marked.headers.get('content-type'));
  assertTrue('… and it is a JPEG', marked.buffer[0] === 0xff && marked.buffer[1] === 0xd8);
  assertTrue('… watermarked (differs from the agent\'s plain copy)', plain.status === 200 && !plain.buffer.equals(marked.buffer),
    `plain ${plain.buffer.length} bytes vs customer ${marked.buffer.length} bytes`);
  check('photo of an out-of-scope profile 404', 404, (await raw(`${BASE}/api/customer/photos/${OB_PHOTO}`, { token: K1 })).status);
  check('unknown photo 404', 404, (await raw(`${BASE}/api/customer/photos/999999999`, { token: K1 })).status);

  // ---------------------------------------------------------------- interests
  step('32. Interests (SPEC §9.4): mark → both agents see each other → accept unlocks for 3 days → revoke / decline / withdraw');
  const A_ID = aRow.id;
  // K1's profile is in community A. B (community B only) cannot see it yet…
  check('B cannot see the customer\'s profile before any interest', 404, (await api('GET', `/api/profiles/${K1PID}`, B)).status);
  const mark = await api('POST', `/api/customer/profiles/${PID}/interest`, K1, { note: 'Likes the profile' });
  check('mark interest 201', 201, mark.status);
  const INT = mark.body?.interest;
  const INT_ID = INT?.id;
  check('interest is pending', 'pending', INT?.status);
  check('interest carries the note', 'Likes the profile', INT?.note);
  check('interest embeds the profile summary', PID, INT?.profile?.id);
  check('days_left null while pending', null, INT?.days_left);
  check('customer rows never carry agents (customer_agent)', false, 'customer_agent' in (INT || {}));
  check('customer rows never carry agents (target_agent)', false, 'target_agent' in (INT || {}));
  const dupInt = await api('POST', `/api/customer/profiles/${PID}/interest`, K1, {});
  check('duplicate interest 409', 409, dupInt.status);
  check('error code already_pending', 'already_pending', dupInt.body?.error);
  const ownInt = await api('POST', `/api/customer/profiles/${K1PID}/interest`, K1, {});
  check('interest in own profile 400', 400, ownInt.status);
  check('error code own_profile', 'own_profile', ownInt.body?.error);
  check('interest in an out-of-scope profile 404', 404, (await api('POST', `/api/customer/profiles/${OBID}/interest`, K1, {})).status);
  const rowAfterMark = (await api('GET', `/api/customer/profiles?q=Priya%20Kumari&limit=100`, K1)).body.profiles.find((x) => x.id === PID);
  check('browse row interest_status pending', 'pending', rowAfterMark?.interest_status);
  check('browse row is_interested true', true, rowAfterMark?.is_interested);
  check('detail interest.status pending', 'pending', (await api('GET', `/api/customer/profiles/${PID}`, K1)).body?.profile?.interest?.status);
  const kInterests = await api('GET', '/api/customer/interests', K1);
  check('my interests 200', 200, kInterests.status);
  check('my interests lists it with the profile name', 'Priya Kumari', kInterests.body?.interests?.find((i) => i.id === INT_ID)?.profile?.full_name);

  // The uploader (A) sees it under `received` with the customer's agent; the
  // customer's agent (C) under `clients` with the uploader — the one place
  // uploader identity crosses agents (SPEC §9.4).
  const aReceived = await api('GET', '/api/interests?box=received', A);
  check('received box 200', 200, aReceived.status);
  check('box echoed', 'received', aReceived.body?.box);
  const aInt = aReceived.body?.interests?.find((i) => i.id === INT_ID);
  assertTrue('uploader sees the interest in received', Boolean(aInt));
  check('uploader sees the customer\'s name', 'Kiran Customer', aInt?.customer?.full_name);
  check('uploader does NOT get the customer\'s phone', false, 'phone' in (aInt?.customer || {}));
  check('uploader gets customer_agent (C)', C_ID, aInt?.customer_agent?.id);
  check('… with C\'s phone', cPhone, aInt?.customer_agent?.phone);
  check('… with C\'s agency', 'C Bureau', aInt?.customer_agent?.agency_name);
  check('uploader does NOT get target_agent (that is themselves)', false, 'target_agent' in (aInt || {}));
  check('uploader sees the customer\'s profile summary', K1PID, aInt?.customer_profile?.id);
  check('uploader sees the target profile summary', PID, aInt?.profile?.id);
  check('uploader can_decide', true, aInt?.can_decide);
  const cClientsBox = await api('GET', '/api/interests?box=clients', C);
  const cInt = cClientsBox.body?.interests?.find((i) => i.id === INT_ID);
  assertTrue('customer\'s agent sees it in clients', Boolean(cInt));
  check('customer\'s agent gets the customer phone', kPhone, cInt?.customer?.phone);
  check('customer\'s agent gets target_agent (A)', A_ID, cInt?.target_agent?.id);
  check('… with A\'s phone', aPhone, cInt?.target_agent?.phone);
  check('customer\'s agent does NOT get customer_agent', false, 'customer_agent' in (cInt || {}));
  check('customer\'s agent cannot decide', false, cInt?.can_decide);
  check('C\'s received box does not have it', 0, (await api('GET', '/api/interests?box=received', C)).body?.interests?.filter((i) => i.id === INT_ID).length);
  check('unrelated agent B sees nothing', 0, (await api('GET', '/api/interests?box=received', B)).body?.interests?.filter((i) => i.id === INT_ID).length);
  check('unrelated agent D sees nothing in clients', 0, (await api('GET', '/api/interests?box=clients', D)).body?.interests?.filter((i) => i.id === INT_ID).length);
  const adminInt = (await api('GET', '/api/interests?box=received', ADMIN)).body?.interests?.find((i) => i.id === INT_ID);
  assertTrue('admin sees it with both agents', Boolean(adminInt?.customer_agent && adminInt?.target_agent));
  check('status filter pending', 1, (await api('GET', '/api/interests?box=received&status=pending', A)).body?.interests?.filter((i) => i.id === INT_ID).length);
  const cClientDetail = await api('GET', `/api/clients/${K1_ID}`, C);
  check('client detail embeds the interest', 1, cClientDetail.body?.client?.interests?.filter((i) => i.id === INT_ID).length);
  check('client detail interest carries target_agent', A_ID, cClientDetail.body?.client?.interests?.find((i) => i.id === INT_ID)?.target_agent?.id);
  check('client row interests_count 1', 1, cClientDetail.body?.client?.interests_count);
  const aNotifInt = (await api('GET', '/api/notifications', A)).body;
  assertTrue('uploader notified: counts.interests_inbox', aNotifInt?.counts?.interests_inbox >= 1);
  assertTrue('notification item interest_received', aNotifInt?.items?.some((i) => i.type === 'interest_received' && i.id === INT_ID));
  assertTrue('badge includes interests', aNotifInt?.badge >= 1);

  // Only the target profile's uploader (or an admin) decides.
  const cAccept = await api('POST', `/api/interests/${INT_ID}/accept`, C);
  check('customer\'s own agent cannot accept', 403, cAccept.status);
  check('error code not_your_profile', 'not_your_profile', cAccept.body?.error);
  check('unrelated agent cannot accept', 403, (await api('POST', `/api/interests/${INT_ID}/accept`, B)).status);
  check('unknown interest 404', 404, (await api('POST', '/api/interests/999999999/accept', A)).status);
  // C has a PENDING contact request on Priya from step 17 — acceptance must approve it (rule 5).
  check('C\'s contact request on Priya is still pending', 'pending', (await api('GET', `/api/profiles/${PID}`, C)).body?.profile?.contact_access);
  const accepted = await api('POST', `/api/interests/${INT_ID}/accept`, A);
  check('uploader accepts 200', 200, accepted.status);
  check('interest accepted', 'accepted', accepted.body?.interest?.status);
  check('days_left 3', 3, accepted.body?.interest?.days_left);
  assertTrue('access_expires_at set', Boolean(accepted.body?.interest?.access_expires_at));
  check('accept twice 409 wrong_status', 'wrong_status', (await api('POST', `/api/interests/${INT_ID}/accept`, A)).body?.error);
  const kUnlocked = (await api('GET', `/api/customer/profiles/${PID}`, K1)).body?.profile;
  check('customer now has contact_access granted', 'granted', kUnlocked?.contact_access);
  check('customer sees interest.days_left 3', 3, kUnlocked?.interest?.days_left);
  check('customer sees interest.status accepted', 'accepted', kUnlocked?.interest?.status);
  check('customer sees contact_phone', '9876543210', kUnlocked?.contact_phone);
  check('customer sees the native place', 'Hyderabad', kUnlocked?.city);
  check('customer sees family_details', 'Father is a retired teacher.', kUnlocked?.family_details);
  check('customer still never sees uploaded_by', false, 'uploaded_by' in (kUnlocked || {}));
  check('browse row interest_status accepted', 'accepted', (await api('GET', `/api/customer/profiles?q=Priya%20Kumari&limit=100`, K1)).body.profiles.find((x) => x.id === PID)?.interest_status);
  check('my interests row days_left 3', 3, (await api('GET', '/api/customer/interests', K1)).body?.interests?.find((i) => i.id === INT_ID)?.days_left);
  // The "ending soon" reminder is for the last day, not for a fresh approval (SPEC §9.26).
  check('no ending-soon reminder right after the approval', false, Boolean((await api('GET', '/api/customer/notifications', K1)).body?.items?.some((n) => n.type === 'interest_expiring')));
  const reMark = await api('POST', `/api/customer/profiles/${PID}/interest`, K1, {});
  check('re-marking while accepted 409', 409, reMark.status);
  check('error code already_accepted', 'already_accepted', reMark.body?.error);
  // Auto-grant to the customer's agent: the pending request became approved.
  const cGrantedP = (await api('GET', `/api/profiles/${PID}`, C)).body?.profile;
  check('customer\'s agent contact_access granted via the interest', 'granted', cGrantedP?.contact_access);
  check('… is_mine false (not the uploader)', false, cGrantedP?.is_mine);
  check('… request status approved', 'approved', cGrantedP?.contact_request_status);
  check('… on-request block visible to the agent', 'Hyderabad', cGrantedP?.city);
  const cSentRow = (await api('GET', '/api/contact-requests?box=sent', C)).body?.contact_requests?.find((r) => r.profile_id === PID && r.status === 'approved');
  assertTrue('C\'s sent box shows the approved row', Boolean(cSentRow));
  assertTrue('… noted "via interest #id"', (cSentRow?.note || '').includes(`via interest #${INT_ID}`), cSentRow?.note);
  check('… days_left 3', 3, cSentRow?.days_left);
  check('A\'s inbox has no pending request left for Priya', 0, (await api('GET', '/api/contact-requests?box=inbox&status=pending', A)).body?.contact_requests?.filter((r) => r.profile_id === PID).length);
  const cNotifDecided = (await api('GET', '/api/notifications', C)).body;
  assertTrue('customer\'s agent notified: interest_decided', cNotifDecided?.items?.some((i) => i.type === 'interest_decided' && i.id === INT_ID));
  check('accepted filter (live only) lists it', 1, (await api('GET', '/api/interests?box=received&status=accepted', A)).body?.interests?.filter((i) => i.id === INT_ID).length);

  // Revoke ends the customer's access now (SPEC §9.4). The agent's contact row
  // is a separate log entry and is revoked through /contact-requests as usual.
  check('customer\'s agent cannot revoke', 403, (await api('POST', `/api/interests/${INT_ID}/revoke`, C)).status);
  const revoked = await api('POST', `/api/interests/${INT_ID}/revoke`, A);
  check('uploader revokes 200', 200, revoked.status);
  check('interest revoked', 'revoked', revoked.body?.interest?.status);
  check('revoke twice 409', 409, (await api('POST', `/api/interests/${INT_ID}/revoke`, A)).status);
  const kRevoked = (await api('GET', `/api/customer/profiles/${PID}`, K1)).body?.profile;
  check('customer access back to none', 'none', kRevoked?.contact_access);
  check('customer no longer sees contact_phone', false, 'contact_phone' in (kRevoked || {}));
  check('customer sees interest.status revoked', 'revoked', kRevoked?.interest?.status);
  check('browse row is_interested false after revoke', false, (await api('GET', `/api/customer/profiles?q=Priya%20Kumari&limit=100`, K1)).body.profiles.find((x) => x.id === PID)?.is_interested);
  check('revoked filter lists it for the uploader', 1, (await api('GET', '/api/interests?box=received&status=revoked', A)).body?.interests?.filter((i) => i.id === INT_ID).length);
  check('revoked reads the same for the customer\'s agent', 'revoked', (await api('GET', '/api/interests?box=clients', C)).body?.interests?.find((i) => i.id === INT_ID)?.status);

  // Re-expressing reuses the row (UNIQUE customer+profile) and goes back to pending; decline; re-express; withdraw.
  const again = await api('POST', `/api/customer/profiles/${PID}/interest`, K1, { note: 'Second try' });
  check('re-express after revoke 201', 201, again.status);
  check('same interest row is reused', INT_ID, again.body?.interest?.id);
  check('back to pending', 'pending', again.body?.interest?.status);
  check('revoke a pending one 409', 409, (await api('POST', `/api/interests/${INT_ID}/revoke`, A)).status);
  const declined = await api('POST', `/api/interests/${INT_ID}/decline`, A);
  check('uploader declines 200', 200, declined.status);
  check('interest declined', 'declined', declined.body?.interest?.status);
  check('decline twice 409', 409, (await api('POST', `/api/interests/${INT_ID}/decline`, A)).status);
  const kDeclined = (await api('GET', `/api/customer/profiles?q=Priya%20Kumari&limit=100`, K1)).body.profiles.find((x) => x.id === PID);
  check('browse row interest_status declined', 'declined', kDeclined?.interest_status);
  check('browse row is_interested false', false, kDeclined?.is_interested);
  check('re-express after decline 201 (agents may have talked since)', 201, (await api('POST', `/api/customer/profiles/${PID}/interest`, K1, {})).status);
  check('a rejected customer cannot touch interests (403)', 403, (await api('POST', `/api/customer/interests/${INT_ID}/withdraw`, K2)).status);
  check('withdrawing an unknown interest 404', 404, (await api('POST', '/api/customer/interests/999999999/withdraw', K1)).status);
  const withdrawn = await api('POST', `/api/customer/interests/${INT_ID}/withdraw`, K1);
  check('customer withdraws 200', 200, withdrawn.status);
  check('interest withdrawn', 'withdrawn', withdrawn.body?.interest?.status);
  const withdrawTwice = await api('POST', `/api/customer/interests/${INT_ID}/withdraw`, K1);
  check('withdraw twice 409', 409, withdrawTwice.status);
  check('error code wrong_status', 'wrong_status', withdrawTwice.body?.error);
  check('uploader cannot accept a withdrawn interest', 409, (await api('POST', `/api/interests/${INT_ID}/accept`, A)).status);
  check('withdrawn filter lists it', 1, (await api('GET', '/api/interests?box=received&status=withdrawn', A)).body?.interests?.filter((i) => i.id === INT_ID).length);
  check('uploader inbox count back to 0 for this one', 0, (await api('GET', '/api/notifications', A)).body?.counts?.interests_inbox);

  // Second interest, on B's bride: B is outside community A, so K1's profile
  // becomes visible to B only while the interest is pending/accepted (§9.4);
  // C has no request on it, so acceptance INSERTS the approved contact row.
  const mark2 = await api('POST', `/api/customer/profiles/${SBID}/interest`, K1, {});
  check('interest in B\'s bride 201', 201, mark2.status);
  const INT2_ID = mark2.body?.interest?.id;
  const bSeesK = await api('GET', `/api/profiles/${K1PID}`, B);
  check('B can now see the interested customer\'s profile', 200, bSeesK.status);
  check('… without the on-request block (normal contact rules)', false, 'father_phone' in (bSeesK.body?.profile || {}));
  check('… and without uploader identity', false, 'uploaded_by' in (bSeesK.body?.profile || {}));
  check('B lists it too', 1, (await api('GET', '/api/profiles?q=Kiran%20Customer', B)).body?.profiles?.filter((x) => x.id === K1PID).length);
  check('D (community A, no interest involved) sees it through the normal community rule', 200, (await api('GET', `/api/profiles/${K1PID}`, D)).status);
  check('C has no contact access on B\'s bride yet', 'none', (await api('GET', `/api/profiles/${SBID}`, C)).body?.profile?.contact_access);
  check('A (not the uploader) cannot accept', 403, (await api('POST', `/api/interests/${INT2_ID}/accept`, A)).status);
  const accepted2 = await api('POST', `/api/interests/${INT2_ID}/accept`, B);
  check('B accepts 200', 200, accepted2.status);
  check('B\'s row carries customer_agent C', C_ID, accepted2.body?.interest?.customer_agent?.id);
  const kUnlocked2 = (await api('GET', `/api/customer/profiles/${SBID}`, K1)).body?.profile;
  check('customer unlocked: native place', 'Ongole', kUnlocked2?.city);
  check('customer unlocked: siblings count', 2, kUnlocked2?.siblings_count);
  check('customer unlocked: days_left 3', 3, kUnlocked2?.interest?.days_left);
  const cGranted2 = (await api('GET', `/api/profiles/${SBID}`, C)).body?.profile;
  check('customer\'s agent auto-granted on B\'s bride', 'granted', cGranted2?.contact_access);
  check('… is_mine false', false, cGranted2?.is_mine);
  check('… sees the contact phone', '9844444444', cGranted2?.contact_phone);
  const cSent2 = (await api('GET', '/api/contact-requests?box=sent&status=approved', C)).body?.contact_requests?.find((r) => r.profile_id === SBID);
  assertTrue('an approved contact_requests row was inserted for C', Boolean(cSent2));
  assertTrue('… noted via interest', (cSent2?.note || '').includes(`via interest #${INT2_ID}`), cSent2?.note);
  check('… days_left 3', 3, cSent2?.days_left);
  const contactLog = (await api('GET', `/api/admin/logs/contacts?profile_id=${SBID}`, ADMIN)).body?.logs?.find((l) => l.requester_id === C_ID);
  assertTrue('the acceptance is in the admin contact log (rule 5)', Boolean(contactLog));
  check('… decided by the accepting agent', 'Agent B', contactLog?.decided_by_name);
  check('B\'s inbox lists the auto-approved row with the requester', 'Agent C',
    (await api('GET', '/api/contact-requests?box=inbox&status=approved', B)).body?.contact_requests?.find((r) => r.profile_id === SBID)?.requester?.full_name);
  check('accepting again while live 409', 409, (await api('POST', `/api/interests/${INT2_ID}/accept`, B)).status);
  check('B revokes 200', 200, (await api('POST', `/api/interests/${INT2_ID}/revoke`, B)).status);
  check('customer access ended', 'none', (await api('GET', `/api/customer/profiles/${SBID}`, K1)).body?.profile?.contact_access);
  check('B loses sight of the customer\'s profile once the interest is over', 404, (await api('GET', `/api/profiles/${K1PID}`, B)).status);
  check('admin can decide any interest: re-express then admin accepts', 201, (await api('POST', `/api/customer/profiles/${SBID}/interest`, K1, {})).status);
  const adminAccept = await api('POST', `/api/interests/${INT2_ID}/accept`, ADMIN);
  check('admin accept 200', 200, adminAccept.status);
  check('admin decline of an accepted one 409', 409, (await api('POST', `/api/interests/${INT2_ID}/decline`, ADMIN)).status);
  check('admin revoke 200', 200, (await api('POST', `/api/interests/${INT2_ID}/revoke`, ADMIN)).status);
  // Leave one pending interest (on A's bride MFID) for the admin stats in step 36.
  const mark3 = await api('POST', `/api/customer/profiles/${MFID}/interest`, K1, { note: 'For the stats' });
  check('a third interest stays pending', 'pending', mark3.body?.interest?.status);
  const INT3_ID = mark3.body?.interest?.id;

  // ---------------------------------------------------------------- agent change
  step('33. Changing agent (SPEC §9.6): directory, request, the CURRENT agent decides, admin reassign');
  const myCity = await api('PATCH', '/api/my/account', A, { city: 'Vijayawada' });
  check('agent sets their directory city 200', 200, myCity.status);
  check('city echoed', 'Vijayawada', myCity.body?.agent?.city);
  check('empty account PATCH 400', 400, (await api('PATCH', '/api/my/account', A, {})).status);
  const dir = await api('GET', '/api/customer/agents', K1);
  check('directory 200', 200, dir.status);
  const dirIds = (dir.body?.agents || []).map((a) => a.id);
  check('current agent listed first', C_ID, dir.body?.agents?.[0]?.id);
  check('… flagged is_current', true, dir.body?.agents?.[0]?.is_current);
  assertTrue('directory lists the active agents A, B, D', [A_ID, B_ID, D_ID].every((id) => dirIds.includes(id)));
  check('pending agent X is not listed', false, dirIds.includes(X_ID));
  const dirA = dir.body?.agents?.find((a) => a.id === A_ID);
  check('directory card has agency', 'A Bureau', dirA?.agency_name);
  check('directory card has phone', aPhone, dirA?.phone);
  check('directory card has city', 'Vijayawada', dirA?.city);
  check('directory card has communities', COMM_A, dirA?.communities?.[0]?.id);
  check('directory card is_current false for others', false, dirA?.is_current);
  check('q filter finds A', true, ((await api('GET', '/api/customer/agents?q=Agent%20A', K1)).body?.agents || []).some((a) => a.id === A_ID));
  const byComm = ((await api('GET', `/api/customer/agents?community_id=${COMM_B}`, K1)).body?.agents || []).map((a) => a.id);
  assertTrue('community filter keeps B and C, drops A', byComm.includes(B_ID) && byComm.includes(C_ID) && !byComm.includes(A_ID));
  const byCity = ((await api('GET', '/api/customer/agents?city=vijay', K1)).body?.agents || []).map((a) => a.id);
  assertTrue('city filter finds A only (of ours)', byCity.includes(A_ID) && !byCity.includes(B_ID));

  const sameAgent = await api('POST', '/api/customer/agent-change', K1, { to_agent_id: C_ID });
  check('asking for the current agent 400', 400, sameAgent.status);
  check('error code same_agent', 'same_agent', sameAgent.body?.error);
  check('unknown agent 404', 404, (await api('POST', '/api/customer/agent-change', K1, { to_agent_id: 999999999 })).status);
  check('pending agent 400 agent_not_active', 'agent_not_active', (await api('POST', '/api/customer/agent-change', K1, { to_agent_id: X_ID })).body?.error);
  const change1 = await api('POST', '/api/customer/agent-change', K1, { to_agent_id: A_ID, note: 'Moving closer to home' });
  check('request 201', 201, change1.status);
  const CH1 = change1.body?.agent_change_request;
  check('request pending', 'pending', CH1?.status);
  check('from_agent is C', C_ID, CH1?.from_agent?.id);
  check('to_agent is A', A_ID, CH1?.to_agent?.id);
  check('customer view has no customer block', false, 'customer' in (CH1 || {}));
  check('second request 409 already_pending', 'already_pending', (await api('POST', '/api/customer/agent-change', K1, { to_agent_id: B_ID })).body?.error);
  check('my requests list it', 1, (await api('GET', '/api/customer/agent-change', K1)).body?.agent_change_requests?.filter((r) => r.id === CH1.id).length);
  check('me shows the pending change', A_ID, (await api('GET', '/api/customer/auth/me', K1)).body?.customer?.pending_agent_change?.to_agent?.id);
  check('client row shows the pending change', A_ID, (await api('GET', `/api/clients/${K1_ID}`, C)).body?.client?.pending_agent_change?.to_agent?.id);
  check('client detail embeds it', 1, (await api('GET', `/api/clients/${K1_ID}`, C)).body?.client?.agent_change_requests?.length);
  const cOut = (await api('GET', '/api/agent-change-requests?box=outgoing', C)).body;
  const cOutRow = cOut?.agent_change_requests?.find((r) => r.id === CH1.id);
  assertTrue('current agent sees it in outgoing', Boolean(cOutRow));
  check('… box outgoing', 'outgoing', cOutRow?.box);
  check('… can_decide', true, cOutRow?.can_decide);
  check('… with the customer phone', kPhone, cOutRow?.customer?.phone);
  check('… with the customer profile summary', K1PID, cOutRow?.customer_profile?.id);
  const aIn = (await api('GET', '/api/agent-change-requests?box=incoming', A)).body?.agent_change_requests?.find((r) => r.id === CH1.id);
  assertTrue('new agent sees it in incoming', Boolean(aIn));
  check('… box incoming', 'incoming', aIn?.box);
  check('… read-only', false, aIn?.can_decide);
  check('… without the customer phone yet', false, 'phone' in (aIn?.customer || {}));
  check('A\'s outgoing is empty of it', 0, (await api('GET', '/api/agent-change-requests?box=outgoing', A)).body?.agent_change_requests?.filter((r) => r.id === CH1.id).length);
  check('B sees nothing', 0, (await api('GET', '/api/agent-change-requests?box=incoming', B)).body?.agent_change_requests?.filter((r) => r.id === CH1.id).length);
  const aApprove = await api('POST', `/api/agent-change-requests/${CH1.id}/approve`, A);
  check('the NEW agent cannot approve', 403, aApprove.status);
  check('error code not_your_client', 'not_your_client', aApprove.body?.error);
  check('an unrelated agent cannot reject', 403, (await api('POST', `/api/agent-change-requests/${CH1.id}/reject`, B)).status);
  const cNotifChange = (await api('GET', '/api/notifications', C)).body;
  assertTrue('current agent notified: counts.agent_change_inbox', cNotifChange?.counts?.agent_change_inbox >= 1);
  assertTrue('notification item agent_change_requested', cNotifChange?.items?.some((i) => i.type === 'agent_change_requested' && i.id === CH1.id));

  // Cancel, then reject, then approve.
  check('customer cancels 200', 200, (await api('POST', `/api/customer/agent-change/${CH1.id}/cancel`, K1)).status);
  check('cancel twice 409', 409, (await api('POST', `/api/customer/agent-change/${CH1.id}/cancel`, K1)).status);
  check('approving a cancelled request 409', 409, (await api('POST', `/api/agent-change-requests/${CH1.id}/approve`, C)).status);
  const change2 = await api('POST', '/api/customer/agent-change', K1, { to_agent_id: A_ID });
  check('new request after cancel 201', 201, change2.status);
  const rejectedCh = await api('POST', `/api/agent-change-requests/${change2.body.agent_change_request.id}/reject`, C);
  check('current agent rejects 200', 200, rejectedCh.status);
  check('request rejected', 'rejected', rejectedCh.body?.agent_change_request?.status);
  check('customer still with C', C_ID, (await api('GET', '/api/customer/auth/me', K1)).body?.customer?.agent?.id);
  check('customer sees it rejected', 'rejected', (await api('GET', '/api/customer/agent-change', K1)).body?.agent_change_requests?.[0]?.status);
  const change3 = await api('POST', '/api/customer/agent-change', K1, { to_agent_id: A_ID });
  const CH3_ID = change3.body?.agent_change_request?.id;
  const approvedCh = await api('POST', `/api/agent-change-requests/${CH3_ID}/approve`, C);
  check('current agent approves 200', 200, approvedCh.status);
  check('request approved', 'approved', approvedCh.body?.agent_change_request?.status);
  check('approve twice 409', 409, (await api('POST', `/api/agent-change-requests/${CH3_ID}/approve`, C)).status);
  const kMoved = (await api('GET', '/api/customer/auth/me', K1)).body?.customer;
  check('customer now attached to A', A_ID, kMoved?.agent?.id);
  check('no pending change left', null, kMoved?.pending_agent_change);
  const aOwns = (await api('GET', `/api/profiles/${K1PID}`, A)).body?.profile;
  check('profile uploaded_by moved to A', A_ID, aOwns?.uploaded_by);
  check('A can edit it now', true, aOwns?.can_edit);
  check('C no longer owns it', false, (await api('GET', `/api/profiles/${K1PID}`, C)).body?.profile?.can_edit);
  check('A lists the customer under Clients (active)', 'active', (await api('GET', '/api/clients', A)).body?.clients?.find((x) => x.id === K1_ID)?.status);
  check('C no longer lists the customer', 0, (await api('GET', '/api/clients', C)).body?.clients?.filter((x) => x.id === K1_ID).length);
  check('C cannot open the client any more', 403, (await api('GET', `/api/clients/${K1_ID}`, C)).status);
  assertTrue('new agent notified: agent_change_decided', ((await api('GET', '/api/notifications', A)).body?.items || []).some((i) => i.type === 'agent_change_decided' && i.id === CH3_ID));
  check('incoming row now carries the customer phone for A', kPhone, (await api('GET', '/api/agent-change-requests?box=incoming', A)).body?.agent_change_requests?.find((r) => r.id === CH3_ID)?.customer?.phone);
  // Browse scope follows the new agent: A is only in community A.
  check('bride in community B no longer visible to the customer', 0, await seesInBrowse('q=Scope%20Test%20Bride', SBID));
  check('Priya (community A) still visible', 1, await seesInBrowse('q=Priya%20Kumari&limit=100', PID));
  check('me lists A\'s communities (1)', 1, kMoved?.agent?.communities?.length);

  // Admin reassign (SPEC §9.5) — back to C; a pending request gets cancelled on the way.
  const change4 = await api('POST', '/api/customer/agent-change', K1, { to_agent_id: D_ID });
  check('customer asks for D meanwhile 201', 201, change4.status);
  check('agent cannot use the admin reassign', 403, (await api('PUT', `/api/admin/customers/${K1_ID}/agent`, A, { agent_id: C_ID })).status);
  check('reassign to the same agent 400 same_agent', 'same_agent', (await api('PUT', `/api/admin/customers/${K1_ID}/agent`, ADMIN, { agent_id: A_ID })).body?.error);
  check('reassign to a pending agent 400 agent_not_active', 'agent_not_active', (await api('PUT', `/api/admin/customers/${K1_ID}/agent`, ADMIN, { agent_id: X_ID })).body?.error);
  check('reassign to an unknown agent 404', 404, (await api('PUT', `/api/admin/customers/${K1_ID}/agent`, ADMIN, { agent_id: 999999999 })).status);
  const reassigned = await api('PUT', `/api/admin/customers/${K1_ID}/agent`, ADMIN, { agent_id: C_ID });
  check('admin reassign 200', 200, reassigned.status);
  check('admin row carries the new agent', C_ID, reassigned.body?.customer?.agent?.id);
  check('pending request was cancelled by the reassign', null, reassigned.body?.customer?.pending_agent_change);
  check('customer sees the cancelled request', 'cancelled', (await api('GET', '/api/customer/agent-change', K1)).body?.agent_change_requests?.find((r) => r.id === change4.body.agent_change_request.id)?.status);
  check('customer back with C', C_ID, (await api('GET', '/api/customer/auth/me', K1)).body?.customer?.agent?.id);
  check('profile uploaded_by back to C', C_ID, (await api('GET', `/api/profiles/${K1PID}`, C)).body?.profile?.uploaded_by);

  // ---------------------------------------------------------------- registration form
  step('34. Registration form /r/:token (SPEC §9.3-B): public HTML, one transaction, OTP login afterwards');
  const formPage = await raw(REG_URL);
  check('GET form 200', 200, formPage.status);
  assertTrue('form is HTML', (formPage.headers.get('content-type') || '').includes('text/html'));
  check('form is noindex', 'noindex, nofollow', formPage.headers.get('x-robots-tag'));
  assertTrue('form names the agent', formPage.text.includes('Agent C') && formPage.text.includes('C Bureau'));
  assertTrue('form is branded Wedbook Matrimony', formPage.text.includes('Wedbook Matrimony') && !formPage.text.includes('MILI'));
  for (const field of ['phone', 'full_name', 'gender', 'community_id', 'edu_graduation', 'edu_graduation_country', 'elder_sisters', 'property_share', 'photos', 'work_country_id', 'occupation_type_id']) {
    assertTrue(`form has the ${field} field`, formPage.text.includes(`name="${field}"`));
  }
  assertTrue('form embeds the community list', formPage.text.includes(m.communities[0].name));
  check('bad token 404', 404, (await raw(`${BASE}/r/deadbeefdeadbeefdeadbeef`)).status);
  check('rotated (old) token 404', 404, (await raw(OLD_REG_URL)).status);
  check('path traversal 404', 404, (await raw(`${BASE}/r/..%2F..%2Fetc%2Fpasswd`)).status);

  const fPhone = randomPhone('7');
  const OCC = m.occupation_types?.[0]?.id;
  const formSubName = `FormSub${Date.now() % 100000}`;
  const formFields = {
    phone: `0${fPhone}`, full_name: 'Form Bride', gender: 'bride', dob: '1996-05-20', marital_status_id: MSTAT,
    birth_time: '06:15', birth_place: 'Tenali', birth_state: 'Andhra Pradesh', birth_country_id: INDIA, nationality_id: INDIA,
    community_id: COMM_A, subcaste_name: formSubName, gothram: 'Kaundinya', city: 'Tenali', state: 'Andhra Pradesh',
    height_ft: 5, height_in: 4, weight_kg: 54,
    edu_10th: 'SSC Board', edu_10th_country: INDIA, edu_graduation: 'B.Tech CSE', edu_graduation_country: USA,
    education_id: EDU, occupation_type_id: OCC, profession_id: PROF, income_text: '9 LPA', other_income: 'Rent 1 LPA',
    work_place: 'Guntur', work_country_id: INDIA,
    father_name: 'Form Father', father_occupation: 'Farmer', father_phone: '9855555555', mother_name: 'Form Mother',
    contact_name: 'Form Father', contact_phone: '9855555555',
    elder_sisters: 1, younger_brothers: 2, family_details: 'Joint family in Tenali.',
    property_share: 'One third', property_details: 'Farm land, 2 acres', about: 'Loves music.',
  };
  const buildForm = (fields, photos = 2) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null) form.append(k, String(v));
    for (let i = 0; i < photos; i++) form.append('photos', new Blob([TINY_JPEG], { type: 'image/jpeg' }), `p${i}.jpg`);
    return form;
  };
  const submitted = await raw(REG_URL, { method: 'POST', form: buildForm(formFields) });
  check('POST form 200 (thank-you page)', 200, submitted.status);
  assertTrue('thank-you page names the person and the agent', submitted.text.includes('Thank you, Form Bride') && submitted.text.includes('Agent C'));
  assertTrue('thank-you page shows the login number', submitted.text.includes(fPhone));
  const fClient = (await api('GET', `/api/clients?q=${fPhone}`, C)).body?.clients?.find((x) => x.phone === fPhone);
  assertTrue('the customer exists under agent C', Boolean(fClient));
  const F_ID = fClient?.id;
  check('form customer is pending', 'pending', fClient?.status);
  check('form customer source form', 'form', fClient?.source);
  check('phone not verified yet', null, fClient?.phone_verified_at);
  check('profile created with it', 'Form Bride', fClient?.profile?.full_name);
  check('profile is hidden', 'hidden', fClient?.profile?.status);
  const FPID = fClient?.profile?.id;
  const fProfile = (await api('GET', `/api/profiles/${FPID}`, C)).body?.profile;
  check('uploaded_by is the agent', C_ID, fProfile?.uploaded_by);
  check('customer_id set', F_ID, fProfile?.customer_id);
  check('feet + inches → 163 cm', 163, fProfile?.height_cm);
  check('2 photos stored', 2, fProfile?.photos?.length);
  check('subcaste created from the form', formSubName, fProfile?.subcaste?.name);
  check('nationality India', 'India', fProfile?.nationality?.name);
  check('work country India', 'India', fProfile?.work_country?.name);
  check('occupation type saved', m.occupation_types?.[0]?.name, fProfile?.occupation_type?.name);
  check('other income saved', 'Rent 1 LPA', fProfile?.other_income);
  check('education levels saved (2)', 2, fProfile?.education_levels?.length);
  check('levels ordered 10th first', '10th', fProfile?.education_levels?.[0]?.level);
  check('10th details', 'SSC Board', fProfile?.education_levels?.[0]?.details);
  check('graduation country United States', 'United States', fProfile?.education_levels?.[1]?.country?.name);
  check('siblings: has_siblings true', true, fProfile?.has_siblings);
  check('siblings: count = sum of the four boxes (3)', 3, fProfile?.siblings_count);
  check('siblings: elder_sisters 1', 1, fProfile?.elder_sisters);
  check('siblings: younger_brothers 2', 2, fProfile?.younger_brothers);
  check('siblings: elder_brothers 0', 0, fProfile?.elder_brothers);
  check('property share saved', 'One third', fProfile?.property_share);
  check('property details saved', 'Farm land, 2 acres', fProfile?.property_details);
  check('birth state saved', 'Andhra Pradesh', fProfile?.birth_state);
  check('birth country India', 'India', fProfile?.birth_country?.name);
  check('father occupation saved', 'Farmer', fProfile?.father_occupation);
  check('birth time saved', '06:15', fProfile?.birth_time);
  check('hidden form profile invisible to other agents', 404, (await api('GET', `/api/profiles/${FPID}`, A)).status);

  const dupForm = await raw(REG_URL, { method: 'POST', form: buildForm(formFields, 0) });
  check('same number again 409 page', 409, dupForm.status);
  assertTrue('409 page says already registered', dupForm.text.includes('already registered'));
  const badForm = await raw(REG_URL, { method: 'POST', form: buildForm({ ...formFields, phone: randomPhone('6'), full_name: '', dob: '2020-01-01' }, 0) });
  check('validation error re-renders the form 400', 400, badForm.status);
  assertTrue('… with an error banner', badForm.text.includes('Please check these details'));
  assertTrue('… naming the fields', badForm.text.includes('Full name') && badForm.text.includes('Date of birth'));
  assertTrue('… keeping what was typed', badForm.text.includes('value="Kaundinya"'));
  check('POST on the old token 404', 404, (await raw(OLD_REG_URL, { method: 'POST', form: buildForm({ ...formFields, phone: randomPhone('6') }, 0) })).status);
  check('nothing was created by the failed submissions', 1, (await api('GET', `/api/clients?q=Form%20Bride`, C)).body?.clients?.filter((x) => x.full_name === 'Form Bride' && x.phone === fPhone).length);

  // The form customer's first Gandharva login: OTP verifies the number.
  const fLogin = await customerOtp(fPhone);
  check('form customer OTP login 200', 200, fLogin.verify.status);
  check('… is a login, not a new signup', undefined, fLogin.verify.body?.new);
  const F1 = fLogin.verify.body?.token;
  assertTrue('… returns a customer token', Boolean(F1));
  check('… customer pending', 'pending', fLogin.verify.body?.customer?.status);
  check('… source form', 'form', fLogin.verify.body?.customer?.source);
  assertTrue('… phone_verified_at now set', Boolean(fLogin.verify.body?.customer?.phone_verified_at));
  check('… has_profile true', true, fLogin.verify.body?.customer?.has_profile);
  const fOwn = await api('GET', '/api/customer/profile', F1);
  check('form customer sees their own (hidden) profile', 200, fOwn.status);
  check('… hidden', 'hidden', fOwn.body?.profile?.status);
  check('… with the on-request block', 'Form Father', fOwn.body?.profile?.father_name);
  check('… browses only as a guest', 'guest', (await api('GET', '/api/customer/profiles', F1)).body?.access);
  check('… the form profile is unpaid', 'payment_pending', fOwn.body?.profile?.visibility);
  const fOrder = await api('POST', `/api/customer/my-profiles/${fOwn.body?.profile?.id}/payment`, F1);
  check('… pays the fee in the app', 'paid', (await api('POST', `/api/customer/payments/${fOrder.body?.payment?.id}/confirm`, F1, {})).body?.payment?.status);

  // ---------------------------------------------------------------- new profile fields
  step('35. Registration-form fields (SPEC §9.7): education levels, occupation type, nationality, work country');
  assertTrue('occupation types seeded', (m.occupation_types?.length ?? 0) >= 5);
  const OCC2 = m.occupation_types?.[1]?.id;
  const ff = await apiForm('POST', '/api/profiles', A, {
    full_name: 'Fields Test Bride', gender: 'bride', dob: '1992-11-11', height_cm: 165, community_id: COMM_A,
    nationality_id: INDIA, work_country_id: USA, occupation_type_id: OCC2, other_income: 'Rental 2 LPA',
    birth_state: 'Telangana', birth_country_id: INDIA, father_occupation: 'Farmer', mother_occupation: 'Homemaker',
    education_levels: JSON.stringify([{ level: 'graduation', details: 'B.Tech', country_id: USA }, { level: '10th', details: 'SSC' }]),
    has_siblings: 'true', siblings_count: 1, elder_brothers: 1, property_share: 'Half', property_details: 'House in Warangal',
    contact_phone: '9866666666', about: 'Engineer abroad.',
  }, [{ buffer: TINY_JPEG, name: 'f.jpg', type: 'image/jpeg' }]);
  check('create with the new fields 201', 201, ff.status);
  const FF = ff.body?.profile;
  const FFID = FF?.id;
  check('nationality resolved', 'India', FF?.nationality?.name);
  check('work country resolved', 'United States', FF?.work_country?.name);
  check('occupation type resolved', m.occupation_types?.[1]?.name, FF?.occupation_type?.name);
  check('other income saved', 'Rental 2 LPA', FF?.other_income);
  check('education levels saved (2)', 2, FF?.education_levels?.length);
  check('levels come back in level order (10th first)', '10th', FF?.education_levels?.[0]?.level);
  check('graduation carries its country', 'United States', FF?.education_levels?.[1]?.country?.name);
  check('level without a country reads null', null, FF?.education_levels?.[0]?.country);
  check('birth state (uploader)', 'Telangana', FF?.birth_state);
  check('birth country (uploader)', 'India', FF?.birth_country?.name);
  check('father occupation (uploader)', 'Farmer', FF?.father_occupation);
  check('elder brothers (uploader)', 1, FF?.elder_brothers);
  check('property share (uploader)', 'Half', FF?.property_share);
  const ffRow = (await api('GET', '/api/profiles?q=Fields%20Test', C)).body?.profiles?.find((x) => x.id === FFID);
  check('list row carries nationality', 'India', ffRow?.nationality?.name);
  check('list row carries work_country', 'United States', ffRow?.work_country?.name);
  check('list row carries occupation_type', m.occupation_types?.[1]?.name, ffRow?.occupation_type?.name);
  check('list row carries other_income', 'Rental 2 LPA', ffRow?.other_income);
  check('list row carries education_levels', 2, ffRow?.education_levels?.length);
  for (const key of ['birth_state', 'birth_country', 'father_occupation', 'mother_occupation', 'elder_brothers', 'property_share', 'property_details']) {
    check(`list row omits ${key}`, false, key in (ffRow || {}));
  }
  const ffOther = (await api('GET', `/api/profiles/${FFID}`, C)).body?.profile;
  for (const key of ['birth_state', 'birth_country', 'father_occupation', 'property_share', 'property_details', 'elder_brothers']) {
    check(`other agent detail omits ${key}`, false, key in (ffOther || {}));
  }
  check('other agent detail keeps education_levels', 2, ffOther?.education_levels?.length);
  const hasF = async (qs) => (await api('GET', `/api/profiles?${qs}`, A)).body.profiles.filter((x) => x.id === FFID).length;
  check('occupation_type_id filter finds it', 1, await hasF(`occupation_type_id=${OCC2}&q=Fields`));
  check('other occupation type excludes it', 0, await hasF(`occupation_type_id=${OCC}&q=Fields`));
  check('work_country_id=US finds it', 1, await hasF(`work_country_id=${USA}&q=Fields`));
  check('work_country_id=UK excludes it', 0, await hasF(`work_country_id=${UK}&q=Fields`));
  check('unknown occupation type 400', 400, (await api('PATCH', `/api/profiles/${FFID}`, A, { occupation_type_id: 999999 })).status);
  check('unknown nationality 400', 400, (await api('PATCH', `/api/profiles/${FFID}`, A, { nationality_id: 999999 })).status);
  check('unknown work country 400', 400, (await api('PATCH', `/api/profiles/${FFID}`, A, { work_country_id: 999999 })).status);
  const replaced = await api('PATCH', `/api/profiles/${FFID}`, A, { education_levels: [{ level: 'post_graduation', details: 'M.Tech' }] });
  check('PATCH education_levels replaces the set', 1, replaced.body?.profile?.education_levels?.length);
  check('… with the new level', 'post_graduation', replaced.body?.profile?.education_levels?.[0]?.level);
  const dupLevel = await api('PATCH', `/api/profiles/${FFID}`, A, { education_levels: [{ level: '10th' }, { level: '10th' }] });
  check('duplicate level 400', 400, dupLevel.status);
  check('error code validation_failed', 'validation_failed', dupLevel.body?.error);
  check('unknown level 400', 400, (await api('PATCH', `/api/profiles/${FFID}`, A, { education_levels: [{ level: 'phd' }] })).status);
  check('unknown level country 400 invalid_reference', 'invalid_reference', (await api('PATCH', `/api/profiles/${FFID}`, A, { education_levels: [{ level: '10th', country_id: 999999 }] })).body?.error);
  check('PATCH education_levels: [] clears', 0, (await api('PATCH', `/api/profiles/${FFID}`, A, { education_levels: [] })).body?.profile?.education_levels?.length);
  await api('PATCH', `/api/profiles/${FFID}`, A, { education_levels: [{ level: 'graduation', details: 'B.Tech', country_id: USA }] });
  check('PATCH other_income null clears', null, (await api('PATCH', `/api/profiles/${FFID}`, A, { other_income: '' })).body?.profile?.other_income);
  await api('PATCH', `/api/profiles/${FFID}`, A, { other_income: 'Rental 2 LPA' });

  const ffShare = await api('POST', `/api/profiles/${FFID}/share`, C, { method: 'whatsapp' });
  const ffText = ffShare.body?.whatsapp_text || '';
  assertTrue('share text says "Works in United States"', ffText.includes('Works in United States'), ffText);
  assertTrue('share text has NO father occupation / property', !ffText.includes('Farmer') && !ffText.includes('Half'), ffText);
  const ffHtml = (await raw(ffShare.body.share_url)).text;
  assertTrue('public page has "Works in" + the country', /Works in<\/dt><dd>United States/.test(ffHtml));
  assertTrue('public page shows nationality', /Nationality<\/dt><dd>India/.test(ffHtml));
  assertTrue('public page shows qualifications by level', ffHtml.includes('Qualifications') && ffHtml.includes('B.Tech') && ffHtml.includes('(United States)'));
  assertTrue('public page shows the occupation type', ffHtml.includes(m.occupation_types[1].name));
  assertTrue('public page shows other income', ffHtml.includes('Rental 2 LPA'));
  assertTrue('public page has NO birth state / parents\' occupations / property', !ffHtml.includes('Telangana') && !ffHtml.includes('Farmer') && !ffHtml.includes('Homemaker') && !ffHtml.includes('Warangal'));
  assertTrue('public page has NO siblings', !/Siblings<\/dt>/.test(ffHtml));
  const ffCard = await raw(`${BASE}/api/profiles/${FFID}/share`, { method: 'POST', token: C, json: { method: 'download' } });
  check('download card renders 200', 200, ffCard.status);
  const ffPdf = await raw(`${BASE}/api/profiles/${FFID}/share`, { method: 'POST', token: C, json: { method: 'pdf' } });
  check('PDF renders 200', 200, ffPdf.status);
  assertTrue('PDF starts with %PDF', ffPdf.buffer.subarray(0, 4).toString() === '%PDF');
  const ffCustomerRow = (await api('GET', '/api/customer/profiles?q=Fields%20Test', K1)).body?.profiles?.find((x) => x.id === FFID);
  check('customer browse row carries work_country', 'United States', ffCustomerRow?.work_country?.name);
  check('customer browse row carries occupation_type', m.occupation_types?.[1]?.name, ffCustomerRow?.occupation_type?.name);
  check('customer browse row omits father_occupation', false, 'father_occupation' in (ffCustomerRow || {}));

  // ---------------------------------------------------------------- admin customers + stats
  step('36. Admin customers and stats (SPEC §9.5)');
  check('agent blocked from admin customers', 403, (await api('GET', '/api/admin/customers', C)).status);
  check('agent blocked from admin customer actions', 403, (await api('POST', `/api/admin/customers/${K2_ID}/activate`, C)).status);
  const adminCustomers = await api('GET', '/api/admin/customers', ADMIN);
  check('admin customers 200', 200, adminCustomers.status);
  const adminK1 = adminCustomers.body?.customers?.find((x) => x.id === K1_ID);
  check('rows carry the owning agent', C_ID, adminK1?.agent?.id);
  check('… with the agent name', 'Agent C', adminK1?.agent?.full_name);
  check('… and the customer phone', kPhone, adminK1?.phone);
  check('status filter rejected finds K2', 1, (await api('GET', '/api/admin/customers?status=rejected', ADMIN)).body?.customers?.filter((x) => x.id === K2_ID).length);
  check('status filter pending finds the form customer', 1, (await api('GET', '/api/admin/customers?status=pending', ADMIN)).body?.customers?.filter((x) => x.id === F_ID).length);
  check('q filter by phone', 1, (await api('GET', `/api/admin/customers?q=${kPhone}`, ADMIN)).body?.customers?.length);
  const statsBefore = (await api('GET', '/api/admin/stats', ADMIN)).body?.stats;
  for (const key of ['pending_customers', 'active_customers', 'pending_interests', 'pending_agent_changes']) {
    assertTrue(`stats has ${key}`, typeof statsBefore?.[key] === 'number');
  }
  assertTrue('stats count the pending form customer', statsBefore?.pending_customers >= 1);
  assertTrue('stats count the active customer', statsBefore?.active_customers >= 1);
  assertTrue('stats count the pending interest', statsBefore?.pending_interests >= 1);
  const adminActivate = await api('POST', `/api/admin/customers/${K2_ID}/activate`, ADMIN);
  check('admin re-activates a rejected customer 200', 200, adminActivate.status);
  check('… now active', 'active', adminActivate.body?.customer?.status);
  assertTrue('… approved_at stamped', Boolean(adminActivate.body?.customer?.approved_at));
  check('… active without a paid profile browses as a guest', 'guest', (await api('GET', '/api/customer/profiles', K2)).body?.access);
  check('… gender param works for guests', 200, (await api('GET', '/api/customer/profiles?gender=bride', K2)).status);
  check('admin suspend 200', 200, (await api('POST', `/api/admin/customers/${K2_ID}/suspend`, ADMIN)).status);
  check('admin reject a suspended one 409', 409, (await api('POST', `/api/admin/customers/${K2_ID}/reject`, ADMIN)).status);
  check('admin activate again 200', 200, (await api('POST', `/api/admin/customers/${K2_ID}/activate`, ADMIN)).status);
  check('admin approves the form customer 200', 200, (await api('POST', `/api/admin/customers/${F_ID}/activate`, ADMIN)).status);
  check('form profile went active with the approval', 'active', (await api('GET', '/api/customer/profile', F1)).body?.profile?.status);
  check('form profile now visible to agent A', 200, (await api('GET', `/api/profiles/${FPID}`, A)).status);
  check('admin activate an active customer 409', 409, (await api('POST', `/api/admin/customers/${F_ID}/activate`, ADMIN)).status);
  check('unknown customer 404', 404, (await api('POST', '/api/admin/customers/999999999/activate', ADMIN)).status);
  const statsAfter = (await api('GET', '/api/admin/stats', ADMIN)).body?.stats;
  assertTrue('active_customers grew by 2', statsAfter?.active_customers === statsBefore?.active_customers + 2);
  assertTrue('pending_customers dropped by 1', statsAfter?.pending_customers === statsBefore?.pending_customers - 1);
  check('admin declines the leftover interest (stats tidy)', 200, (await api('POST', `/api/interests/${INT3_ID}/decline`, ADMIN)).status);

  // ---------------------------------------------------------------- 37. review fixes
  step('37. Review fixes: shortlist rows, suspended customers, revoke cascade, bad input');
  const PROTECTED_KEYS = [
    'city', 'state', 'birth_place', 'birth_state', 'birth_country', 'work_place', 'nri_place',
    'father_name', 'father_occupation', 'father_phone', 'mother_name', 'mother_occupation', 'mother_phone',
    'contact_name', 'contact_phone', 'has_siblings', 'siblings_count', 'siblings_details',
    'elder_sisters', 'younger_sisters', 'elder_brothers', 'younger_brothers',
    'family_details', 'property_share', 'property_details',
  ];
  const hasProtected = (obj) => PROTECTED_KEYS.some((k) => obj && Object.prototype.hasOwnProperty.call(obj, k));

  // (a) shortlist rows carry the public location only — never the native place.
  const slReview = await api('POST', `/api/profiles/${PID}/shortlist`, C, { client_label: 'review fix' });
  check('shortlist P for the review check 201', 201, slReview.status);
  const slGroups = (await api('GET', '/api/shortlists', C)).body?.groups ?? [];
  const slRow = slGroups.flatMap((g) => g.profiles ?? []).find((e) => e.profile_id === PID);
  assertTrue('shortlist row found', Boolean(slRow));
  check('shortlist row has no protected keys', false, hasProtected(slRow));
  assertTrue('shortlist row carries work_country / nri_country keys', slRow && 'work_country' in slRow && 'nri_country' in slRow);
  check('delete the review shortlist 200', 200, (await api('DELETE', `/api/shortlists/${slReview.body?.shortlist?.id}`, C)).status);

  // (b) a fresh agent E + customer M under E, so the revoke cascade is observed on a clean pair.
  const ePhone = randomPhone('7');
  const signupE = await signupAgent({
    full_name: 'Agent E', phone: ePhone, password: 'secret123', agency_name: 'E Bureau', community_ids: [COMM_A],
  });
  check('agent E signup 201', 201, signupE.status);
  const E = signupE.body?.token;
  check('admin approves E', 200, (await api('POST', `/api/admin/agents/${signupE.body?.agent?.id}/approve`, ADMIN)).status);
  const mPhone = randomPhone('6');
  const signupM = await signupCustomer({ full_name: 'Meena Customer', phone: mPhone, agent_phone: ePhone });
  check('customer M signup 201', 201, signupM.status);
  const M = signupM.body?.token;
  const M_ID = signupM.body?.customer?.id;
  check('E approves M', 200, (await api('POST', `/api/clients/${M_ID}/approve`, E)).status);
  const mProfile = await apiForm('POST', '/api/customer/profile', M, {
    // A groom: interests come from a profile of the other gender (SPEC §9.12).
    full_name: 'Mohan Customer', gender: 'groom', dob: '1995-04-12', community_id: COMM_A, height_cm: 172,
  });
  check('M creates her profile 201', 201, mProfile.status);
  check('… hidden until paid (SPEC §9.12)', 'hidden', mProfile.body?.profile?.status);
  const mOrder = await api('POST', `/api/customer/my-profiles/${mProfile.body?.profile?.id}/payment`, M);
  const mPaid = await api('POST', `/api/customer/payments/${mOrder.body?.payment?.id}/confirm`, M, {});
  check('… live as soon as it is paid (M is approved)', 'active', mPaid.body?.profile?.status);
  check('… M now has full access', 'full', mPaid.body?.customer?.access);

  // (c) suspended customers cannot touch their profile; the waiting screen still works.
  check('E suspends M', 200, (await api('POST', `/api/clients/${M_ID}/suspend`, E)).status);
  check('suspended: me still 200', 200, (await api('GET', '/api/customer/auth/me', M)).status);
  check('suspended: PATCH profile 403', 403, (await api('PATCH', '/api/customer/profile', M, { about: 'x' })).status);
  check('… with account_suspended', 'account_suspended', (await api('PATCH', '/api/customer/profile', M, { about: 'x' })).body?.error);
  check('suspended: add photos 403', 403, (await apiForm('POST', '/api/customer/profile/photos', M, {}, [{ buffer: TINY_JPEG, name: 'p.jpg' }])).status);
  check('E re-activates M', 200, (await api('POST', `/api/clients/${M_ID}/activate`, E)).status);
  check('active again: PATCH profile 200', 200, (await api('PATCH', '/api/customer/profile', M, { about: 'Back again' })).status);

  // (d) revoking an accepted interest also ends the auto-granted contact access of the customer's agent.
  const mInterest = await api('POST', `/api/customer/profiles/${PID}/interest`, M, { note: 'review' });
  check('M marks interest in P 201', 201, mInterest.status);
  const M_INT = mInterest.body?.interest?.id;
  check('E has no contact access yet', 'none', (await api('GET', `/api/profiles/${PID}`, E)).body?.profile?.contact_access);
  check('A accepts', 200, (await api('POST', `/api/interests/${M_INT}/accept`, A)).status);
  check('E now has contact access on P (auto-grant)', 'granted', (await api('GET', `/api/profiles/${PID}`, E)).body?.profile?.contact_access);
  check('M sees the on-request fields', true, hasProtected((await api('GET', `/api/customer/profiles/${PID}`, M)).body?.profile));
  check('A revokes', 200, (await api('POST', `/api/interests/${M_INT}/revoke`, A)).status);
  const eAfter = (await api('GET', `/api/profiles/${PID}`, E)).body?.profile;
  check('E lost contact access with the revoke', 'none', eAfter?.contact_access);
  check('… the auto-granted request reads revoked', 'revoked', eAfter?.contact_request_status);
  check('M no longer sees the on-request fields', false, hasProtected((await api('GET', `/api/customer/profiles/${PID}`, M)).body?.profile));

  // (e) bad input answers 400, never 500.
  check('non-integer page → 400', 400, (await api('GET', '/api/profiles?page=abc', A)).status);
  check('fractional limit → 400', 400, (await api('GET', '/api/customer/profiles?limit=1.5', M)).status);
  check('huge page → 400', 400, (await api('GET', '/api/profiles?page=99999999999999999999', A)).status);
  const wrongField = new FormData();
  wrongField.append('photo', new Blob([TINY_JPEG], { type: 'image/jpeg' }), 'p.jpg');
  const wrongFieldRes = await raw(`${BASE}/api/customer/profile/photos`, { method: 'POST', token: M, form: wrongField });
  check('photo under the wrong field name → 400', 400, wrongFieldRes.status);
  assertTrue('… unexpected_file', wrongFieldRes.text.includes('unexpected_file'));
  const garbage = await apiForm('POST', '/api/customer/profile/photos', M, {}, [{ buffer: Buffer.from('not a jpeg at all'), name: 'x.jpg' }]);
  check('undecodable photo → 400', 400, garbage.status);
  check('… unreadable_image', 'unreadable_image', garbage.body?.error);
  check('M still has no photos after the failed uploads', 0, (await api('GET', '/api/customer/profile', M)).body?.profile?.photos?.length);

  // (f) the registration form itself is never rate-limited (only submissions are).
  for (let i = 0; i < 3; i++) check(`registration form GET #${i + 1} 200`, 200, (await raw(REG_URL)).status);

  // ---------------------------------------------------------------- v2.2 guest mode + fee
  step('38. Guest mode, the ₹150 fee and one profile per customer (SPEC §9.12 / §9.17)');
  const gPhone = randomPhone('7');
  const gSignup = await signupCustomer({ full_name: 'Guest User', phone: gPhone });
  check('signup without an agent 201', 201, gSignup.status);
  const G = gSignup.body?.token;
  const G_ID = gSignup.body?.customer?.id;
  check('starts as a guest', 'guest', gSignup.body?.customer?.status);
  check('no agent yet', null, gSignup.body?.customer?.agent);
  check('access guest', 'guest', gSignup.body?.customer?.access);
  check('unlock checklist all open', JSON.stringify({ agent_linked: false, profile_registered: false, paid: false, approved: false }), JSON.stringify(gSignup.body?.customer?.unlock));
  check('fee is ₹150', 150, gSignup.body?.customer?.profile_fee_inr);
  check('one profile per customer', 1, gSignup.body?.customer?.max_profiles);
  check('payment provider mock', 'mock', gSignup.body?.customer?.payment_provider);
  check('no profiles yet', 0, gSignup.body?.customer?.profiles?.length);

  // Guest browsing: every community, cut-down cards, no name.
  const gBrowse = await api('GET', '/api/customer/profiles?limit=100&gender=bride&community_id=' + COMM_A, G);
  check('guest browse 200', 200, gBrowse.status);
  check('… access guest', 'guest', gBrowse.body?.access);
  const gRow = gBrowse.body?.profiles?.find((x) => x.id === PID);
  assertTrue('guest sees P', Boolean(gRow));
  check('guest card carries only photo, age, job, caste, package',
    'age,community,gender,id,income_text,locked,occupation_type,primary_photo_url,profession,subcaste',
    Object.keys(gRow || {}).sort().join(','));
  check('… the package', '8 LPA', gRow?.income_text);
  check('… locked', true, gRow?.locked);
  const gOther = await api('GET', `/api/customer/profiles?limit=100&community_id=${COMM_B}&gender=bride`, G);
  assertTrue("guest sees other communities too (B's bride)", gOther.body?.profiles?.some((x) => x.id === SBID));
  check('no default gender for a guest', null, (await api('GET', '/api/customer/profiles', G)).body?.gender);
  check('… and not locked (no profile yet)', false, (await api('GET', '/api/customer/profiles?gender=groom', G)).body?.gender_locked);
  check('… the Bride / Groom choice still works', 'groom', (await api('GET', '/api/customer/profiles?gender=groom', G)).body?.gender);
  const gSearch = await api('GET', '/api/customer/profiles?q=Priya%20Kumari&limit=100', G);
  assertTrue('name search is ignored for guests (no name probing)', (gSearch.body?.total ?? 0) > 1);
  const gDetail = await api('GET', `/api/customer/profiles/${PID}`, G);
  check('guest cannot open a profile 403', 403, gDetail.status);
  check('… unlock_required', 'unlock_required', gDetail.body?.error);
  check('guest cannot mark interest', 'unlock_required', (await api('POST', `/api/customer/profiles/${PID}/interest`, G, {})).body?.error);
  check('guest cannot list interests', 403, (await api('GET', '/api/customer/interests', G)).status);
  check('guest cannot ask for an agent change', 403, (await api('POST', '/api/customer/agent-change', G, { to_agent_id: A_ID })).status);

  // Photos: a guest gets only the primary photo, watermarked.
  const twoPhotos = await apiForm('POST', '/api/profiles', A, {
    full_name: 'Two Photo Bride', gender: 'bride', dob: '1997-07-07', community_id: COMM_A, income_text: '6 LPA',
  }, [{ buffer: await samplePhoto('One'), name: '1.jpg', type: 'image/jpeg' }, { buffer: await samplePhoto('Two'), name: '2.jpg', type: 'image/jpeg' }]);
  check('A uploads a bride with two photos', 201, twoPhotos.status);
  const TP = twoPhotos.body?.profile;
  const tpPrimary = await raw(`${BASE}/api/customer/photos/${TP.photos[0].id}`, { token: G });
  check('guest gets the primary photo', 200, tpPrimary.status);
  check('… as a JPEG', 'image/jpeg', tpPrimary.headers.get('content-type'));
  check('guest cannot load the second photo', 403, (await raw(`${BASE}/api/customer/photos/${TP.photos[1].id}`, { token: G })).status);

  // SPEC §9.23 C: the whole profile first, the agent at publish time.
  const gNoAgent = await apiForm('POST', '/api/customer/my-profiles', G, { full_name: 'Too Early', gender: 'groom', dob: '1994-01-01', community_id: COMM_A, status: 'active' });
  check('a guest registers a profile before choosing an agent 201', 201, gNoAgent.status);
  check('… hidden', 'hidden', gNoAgent.body?.profile?.status);
  check('… no ID without an agent', null, gNoAgent.body?.profile?.profile_code);
  check('… payment_pending', 'payment_pending', gNoAgent.body?.profile?.visibility);
  check('a guest edits it 200', 'Draft', (await api('PATCH', `/api/customer/my-profiles/${gNoAgent.body?.profile?.id}`, G, { about: 'Draft' })).body?.profile?.about);
  const draftLock = (await api('GET', '/api/customer/profiles?gender=groom', G)).body;
  check('an unpaid groom draft already locks browsing to brides (SPEC §9.27 F)', 'bride,true', `${draftLock?.gender},${draftLock?.gender_locked}`);
  check('paying needs an agent first 403', 'agent_required', (await api('POST', `/api/customer/my-profiles/${gNoAgent.body?.profile?.id}/payment`, G)).body?.error);
  check('… nobody\'s upload: agents cannot open it', 404, (await api('GET', `/api/profiles/${gNoAgent.body?.profile?.id}`, C)).status);
  check('… admins see it (hidden, no uploader)', null, (await api('GET', `/api/profiles/${gNoAgent.body?.profile?.id}`, ADMIN)).body?.profile?.uploaded_by);
  check('delete the draft 200', 200, (await api('DELETE', `/api/customer/my-profiles/${gNoAgent.body?.profile?.id}`, G)).status);
  check('… unlocked again without a profile', false, (await api('GET', '/api/customer/profiles', G)).body?.gender_locked);

  // Directory is open to guests; linking an agent.
  const gDir = await api('GET', '/api/customer/agents', G);
  check('guest sees the agent directory', 200, gDir.status);
  check('… nobody is current yet', false, gDir.body?.agents?.some((x) => x.is_current));
  check('unknown agent number 404', 404, (await api('POST', '/api/customer/agent', G, { agent_phone: randomPhone('9') })).status);
  check('empty body 400', 400, (await api('POST', '/api/customer/agent', G, {})).status);
  check('an account without communities (the admin) cannot take customers', 'agent_has_no_communities', (await api('POST', '/api/customer/agent', G, { agent_phone: ADMIN_PHONE })).body?.error);
  check('… and is not in the directory', false, gDir.body?.agents?.some((x) => x.phone === ADMIN_PHONE));
  const gLinkA = await api('POST', '/api/customer/agent', G, { agent_id: A_ID });
  check('link agent A by id 200', 200, gLinkA.status);
  check('… now pending', 'pending', gLinkA.body?.customer?.status);
  check('… with A', A_ID, gLinkA.body?.customer?.agent?.id);
  check('same agent again 400', 400, (await api('POST', '/api/customer/agent', G, { agent_id: A_ID })).status);
  const gLink = await api('POST', '/api/customer/agent', G, { agent_phone: cPhone });
  check('a pending customer may switch to C by phone', C_ID, gLink.body?.customer?.agent?.id);
  check('… unlock.agent_linked', true, gLink.body?.customer?.unlock?.agent_linked);
  check('C is current in the directory', C_ID, (await api('GET', '/api/customer/agents', G)).body?.agents?.find((x) => x.is_current)?.id);
  check('A no longer lists G', 0, (await api('GET', '/api/clients', A)).body?.clients?.filter((x) => x.id === G_ID).length);

  // One profile per customer (SPEC §9.17); always hidden until paid.
  const tmp = await apiForm('POST', '/api/customer/my-profiles', G, { full_name: 'Short Lived', gender: 'bride', dob: '1996-03-03', community_id: COMM_A });
  check('first profile 201', 201, tmp.status);
  const second = await apiForm('POST', '/api/customer/my-profiles', G, { full_name: 'One Too Many', gender: 'groom', dob: '1996-03-03', community_id: COMM_A });
  check('second profile 409', 409, second.status);
  check('… profile_limit', 'profile_limit', second.body?.error);
  check('delete an unpaid profile 200', 200, (await api('DELETE', `/api/customer/my-profiles/${tmp.body?.profile?.id}`, G)).status);
  const gp1 = await apiForm('POST', '/api/customer/my-profiles', G, {
    full_name: 'Guest Son', gender: 'groom', dob: '1994-02-02', community_id: COMM_A, income_text: '12 LPA', status: 'active',
  }, [{ buffer: TINY_JPEG, name: 's.jpg', type: 'image/jpeg' }]);
  check('the freed slot takes a new profile 201', 201, gp1.status);
  const GP1 = gp1.body?.profile?.id;
  check('… hidden (status ignored)', 'hidden', gp1.body?.profile?.status);
  check('… payment_pending', 'payment_pending', gp1.body?.profile?.visibility);
  check('… unpaid', false, gp1.body?.profile?.paid);
  check('… owned by C', C_ID, (await api('GET', `/api/profiles/${GP1}`, C)).body?.profile?.uploaded_by);
  check('another customer cannot open my profile', 404, (await api('GET', `/api/customer/my-profiles/${GP1}`, K1)).status);
  const gList = await api('GET', '/api/customer/my-profiles', G);
  check('my-profiles lists 1', 1, gList.body?.profiles?.length);
  check('… it is the new one', GP1, gList.body?.profiles?.[0]?.id);
  check('… max_profiles 1', 1, gList.body?.max_profiles);
  check('… with the fee', 150, gList.body?.profile_fee_inr);
  check('PATCH it 200', 'Edited', (await api('PATCH', `/api/customer/my-profiles/${GP1}`, G, { about: 'Edited' })).body?.profile?.about);
  check('v1.0 GET /customer/profile is it', GP1, (await api('GET', '/api/customer/profile', G)).body?.profile?.id);
  check('agent cannot put an unpaid profile live', 409, (await api('PATCH', `/api/profiles/${GP1}`, C, { status: 'active' })).status);
  check('… payment_required', 'payment_required', (await api('PATCH', `/api/profiles/${GP1}`, C, { status: 'active' })).body?.error);
  check('agent cannot share / download an unpaid profile', 'payment_required', (await api('POST', `/api/profiles/${GP1}/share`, C, { method: 'download' })).body?.error);
  const cRowG = (await api('GET', `/api/clients/${G_ID}`, C)).body?.client;
  check('client row lists the profile', 1, cRowG?.profiles?.length);
  check('… not paid', 0, cRowG?.profiles?.filter((x) => x.paid).length);
  check('… `profile` is the same one', GP1, cRowG?.profile?.id);

  // The fee (mock): a failed attempt, then a success.
  const order1 = await api('POST', `/api/customer/my-profiles/${GP1}/payment`, G);
  check('checkout 201', 201, order1.status);
  check('… ₹150', 150, order1.body?.payment?.amount_inr);
  check('… 15000 paise', 15000, order1.body?.payment?.amount_paise);
  check('… INR', 'INR', order1.body?.payment?.currency);
  check('… mock provider', 'mock', order1.body?.payment?.provider);
  assertTrue('… mock order id', String(order1.body?.payment?.order_id || '').startsWith('mock_'));
  check("someone else cannot confirm my payment", 404, (await api('POST', `/api/customer/payments/${order1.body?.payment?.id}/confirm`, K1, {})).status);
  check('checkout for someone else\'s profile 404', 404, (await api('POST', `/api/customer/my-profiles/${GP1}/payment`, K1)).status);
  const failed = await api('POST', `/api/customer/payments/${order1.body?.payment?.id}/confirm`, G, { outcome: 'failure' });
  check('simulated failure 200', 200, failed.status);
  check('… payment failed', 'failed', failed.body?.payment?.status);
  check('… profile still unpaid', false, failed.body?.profile?.paid);
  check('a failed payment cannot be confirmed later', 409, (await api('POST', `/api/customer/payments/${order1.body?.payment?.id}/confirm`, G, {})).status);
  const order2 = await api('POST', `/api/customer/my-profiles/${GP1}/payment`, G);
  const paid1 = await api('POST', `/api/customer/payments/${order2.body?.payment?.id}/confirm`, G, {});
  check('payment succeeds', 'paid', paid1.body?.payment?.status);
  check('… profile paid', true, paid1.body?.profile?.paid);
  check('… awaiting the agent', 'awaiting_approval', paid1.body?.profile?.visibility);
  check('… still hidden', 'hidden', paid1.body?.profile?.status);
  check('… still guest access (not approved)', 'guest', paid1.body?.customer?.access);
  check('… checklist: paid, not approved', 'true,true,true,false', ['agent_linked', 'profile_registered', 'paid', 'approved'].map((k) => paid1.body?.customer?.unlock?.[k]).join(','));
  check('confirm again is idempotent', 'paid', (await api('POST', `/api/customer/payments/${order2.body?.payment?.id}/confirm`, G, {})).body?.payment?.status);
  check('second checkout for a paid profile 409', 409, (await api('POST', `/api/customer/my-profiles/${GP1}/payment`, G)).status);
  check('a paid profile cannot be deleted', 409, (await api('DELETE', `/api/customer/my-profiles/${GP1}`, G)).status);
  check('the hidden paid profile is invisible to A', 404, (await api('GET', `/api/profiles/${GP1}`, A)).status);
  check('C sees it paid on the client row', true, (await api('GET', `/api/clients/${G_ID}`, C)).body?.client?.profiles?.find((x) => x.id === GP1)?.paid);

  // Approval: paid profiles go live, unpaid ones stay hidden.
  check('C approves G', 200, (await api('POST', `/api/clients/${G_ID}/approve`, C)).status);
  const gMe = (await api('GET', '/api/customer/auth/me', G)).body?.customer;
  check('G has full access now', 'full', gMe?.access);
  check('paid profile live', 'live', gMe?.profiles?.find((x) => x.id === GP1)?.visibility);
  check('A (same community) sees the paid profile now', 200, (await api('GET', `/api/profiles/${GP1}`, A)).status);
  // A second family (GB, a bride): approved first, paid later.
  const gb = await signupCustomer({ full_name: 'Bride Family', phone: randomPhone('7'), agent_phone: cPhone });
  const GB = gb.body?.token;
  const GB_ID = gb.body?.customer?.id;
  const gbp = await apiForm('POST', '/api/customer/my-profiles', GB, { full_name: 'Guest Daughter', gender: 'bride', dob: '1996-03-03', community_id: COMM_A });
  check('GB registers a bride 201', 201, gbp.status);
  const GBP = gbp.body?.profile?.id;
  check('C approves GB', 200, (await api('POST', `/api/clients/${GB_ID}/approve`, C)).status);
  const gbMe = (await api('GET', '/api/customer/auth/me', GB)).body?.customer;
  check('approved but unpaid: still waiting for payment', 'payment_pending', gbMe?.profiles?.[0]?.visibility);
  check('… and still guest access', 'guest', gbMe?.access);
  check('A cannot see the unpaid one', 404, (await api('GET', `/api/profiles/${GBP}`, A)).status);
  const o3 = await api('POST', `/api/customer/my-profiles/${GBP}/payment`, GB);
  check('paying after approval puts it live at once', 'live', (await api('POST', `/api/customer/payments/${o3.body?.payment?.id}/confirm`, GB, {})).body?.profile?.visibility);

  // Full browsing: agent's communities, names, default gender from the oldest paid profile (a groom).
  const gFull = await api('GET', '/api/customer/profiles?limit=100', G);
  check('full browse 200', 200, gFull.status);
  check('… access full', 'full', gFull.body?.access);
  check('… defaults to brides', 'bride', gFull.body?.gender);
  check('… rows are not locked and carry names', true, gFull.body?.profiles?.length > 0 && gFull.body.profiles.every((x) => !x.locked && typeof x.full_name === 'string'));
  check('… never my own profile', 0, gFull.body?.profiles?.filter((x) => x.id === GP1).length);
  check('full access: the second photo loads', 200, (await raw(`${BASE}/api/customer/photos/${TP.photos[1].id}`, { token: G })).status);
  check('full access: detail 200', 200, (await api('GET', `/api/customer/profiles/${PID}`, G)).status);

  // Interests on behalf of my profile.
  const gInt = await api('POST', `/api/customer/profiles/${PID}/interest`, G, {});
  check('interest defaults to my live groom', 201, gInt.status);
  check('… from_profile is the groom', GP1, gInt.body?.interest?.from_profile?.id);
  const aSees = (await api('GET', '/api/interests?box=received', A)).body?.interests?.find((x) => x.id === gInt.body?.interest?.id);
  check("uploader sees which of G's profiles is interested", GP1, aSees?.customer_profile?.id);
  check('a bride cannot be interested in a bride', 'no_matching_profile', (await api('POST', `/api/customer/profiles/${TP.id}/interest`, GB, {})).body?.error);
  check("someone else's profile as from_profile_id", 'invalid_from_profile', (await api('POST', `/api/customer/profiles/${TP.id}/interest`, G, { from_profile_id: GBP })).body?.error);
  const chosen = await api('POST', `/api/customer/profiles/${TP.id}/interest`, G, { from_profile_id: GP1 });
  check('explicit from_profile_id 201', 201, chosen.status);
  check('… recorded', GP1, chosen.body?.interest?.from_profile?.id);
  check('my interests list both', 2, (await api('GET', '/api/customer/interests', G)).body?.interests?.filter((x) => [PID, TP.id].includes(x.profile?.id)).length);

  // Admin: guests are listed; giving a guest an agent makes them pending.
  const g2 = await signupCustomer({ full_name: 'Second Guest', phone: randomPhone('7') });
  const G2_ID = g2.body?.customer?.id;
  const adminGuests = await api('GET', '/api/admin/customers?status=guest', ADMIN);
  check('admin lists guests', 1, adminGuests.body?.customers?.filter((x) => x.id === G2_ID).length);
  check('… with no agent', null, adminGuests.body?.customers?.find((x) => x.id === G2_ID)?.agent_id);
  check('… agent is null (not an empty object)', null, adminGuests.body?.customers?.find((x) => x.id === G2_ID)?.agent);
  check('admin cannot activate a guest', 409, (await api('POST', `/api/admin/customers/${G2_ID}/activate`, ADMIN)).status);
  const g2Reassigned = await api('PUT', `/api/admin/customers/${G2_ID}/agent`, ADMIN, { agent_id: C_ID });
  check('admin gives the guest an agent', 200, g2Reassigned.status);
  check('… now pending', 'pending', g2Reassigned.body?.customer?.status);
  const stats22 = (await api('GET', '/api/admin/stats', ADMIN)).body?.stats;
  assertTrue('stats count paid registrations', (stats22?.paid_registrations ?? 0) >= 2);
  assertTrue('stats carry guest_customers', typeof stats22?.guest_customers === 'number');
  check('v1.0 signup with agent_phone still starts pending', 'pending', (await signupCustomer({ full_name: 'Old App', phone: randomPhone('7'), agent_phone: cPhone })).body?.customer?.status);

  // ---------------------------------------------------------------- v2.3
  step('39. Guest filters, delete requests for paid profiles, cash payments (SPEC §9.13)');
  const G2 = g2.body?.token;
  const g2Place = await api('GET', '/api/customer/profiles?city=Hyderabad&limit=100', G2);
  check('guest place filter 200', 200, g2Place.status);
  check('… still guest cards', 'guest', g2Place.body?.access);
  assertTrue('… the place filter applies (fewer rows than unfiltered)', (g2Place.body?.total ?? 0) < ((await api('GET', '/api/customer/profiles?limit=1', G2)).body?.total ?? 0));
  assertTrue('… P (native place Hyderabad) matches', g2Place.body?.profiles?.some((x) => x.id === PID));
  check('… without revealing the place', false, g2Place.body?.profiles?.some((x) => 'city' in x || 'work_place' in x));

  // Cash payment recorded by the agent (a third family, GC: approved, unpaid).
  const gc = await signupCustomer({ full_name: 'Cash Family', phone: randomPhone('7'), agent_phone: cPhone });
  const GC = gc.body?.token;
  const GC_ID = gc.body?.customer?.id;
  const GCP = (await apiForm('POST', '/api/customer/my-profiles', GC, { full_name: 'Cash Child', gender: 'groom', dob: '1995-05-05', community_id: COMM_A })).body?.profile?.id;
  check('C approves GC', 200, (await api('POST', `/api/clients/${GC_ID}/approve`, C)).status);
  check('another agent cannot mark it paid', 403, (await api('POST', `/api/clients/${GC_ID}/profiles/${GCP}/mark-paid`, A, {})).status);
  check("a profile of someone else's client 404", 404, (await api('POST', `/api/clients/${GC_ID}/profiles/${PID}/mark-paid`, C, {})).status);
  const cash = await api('POST', `/api/clients/${GC_ID}/profiles/${GCP}/mark-paid`, C, { note: 'Cash at office' });
  check('C marks it paid in cash 200', 200, cash.status);
  check('… client row shows it paid', true, cash.body?.client?.profiles?.find((x) => x.id === GCP)?.paid);
  check('… live at once (GC is active)', 'live', (await api('GET', `/api/customer/my-profiles/${GCP}`, GC)).body?.profile?.visibility);
  check('mark paid twice 409', 409, (await api('POST', `/api/clients/${GC_ID}/profiles/${GCP}/mark-paid`, C, {})).status);

  // Deleting a paid profile needs the agent (GB's bride, paid in the app).
  check('customer cannot delete a paid profile directly', 'approval_required', (await api('DELETE', `/api/customer/my-profiles/${GBP}`, GB)).body?.error);
  const dr1 = await api('POST', `/api/customer/my-profiles/${GBP}/delete-request`, GB, { reason: 'Married elsewhere' });
  check('delete request 201', 201, dr1.status);
  check('… pending', 'pending', dr1.body?.delete_request?.status);
  check('second request 409', 409, (await api('POST', `/api/customer/my-profiles/${GBP}/delete-request`, GB, {})).status);
  check('me.profiles carries delete_request_id', dr1.body?.delete_request?.id, (await api('GET', '/api/customer/auth/me', GB)).body?.customer?.profiles?.find((x) => x.id === GBP)?.delete_request_id);
  check('own view shows the pending request', dr1.body?.delete_request?.id, (await api('GET', `/api/customer/my-profiles/${GBP}`, GB)).body?.profile?.delete_request?.id);
  const cN = (await api('GET', '/api/notifications', C)).body;
  assertTrue('C is notified', cN?.items?.some((i) => i.type === 'profile_delete_requested' && i.id === dr1.body?.delete_request?.id));
  assertTrue('… counted in delete_requests_inbox', (cN?.counts?.delete_requests_inbox ?? 0) >= 1);
  check('client row flags the profile', dr1.body?.delete_request?.id, (await api('GET', `/api/clients/${GB_ID}`, C)).body?.client?.profiles?.find((x) => x.id === GBP)?.delete_request_id);
  check('client detail lists it', 1, (await api('GET', `/api/clients/${GB_ID}`, C)).body?.client?.delete_requests?.filter((x) => x.id === dr1.body?.delete_request?.id).length);
  const cList = await api('GET', '/api/clients/delete-requests', C);
  check('C lists it', 1, cList.body?.delete_requests?.filter((x) => x.id === dr1.body?.delete_request?.id).length);
  check('… with the reason', 'Married elsewhere', cList.body?.delete_requests?.find((x) => x.id === dr1.body?.delete_request?.id)?.reason);
  check('A does not list it', 0, (await api('GET', '/api/clients/delete-requests', A)).body?.delete_requests?.filter((x) => x.id === dr1.body?.delete_request?.id).length);
  check('A cannot approve it', 403, (await api('POST', `/api/clients/delete-requests/${dr1.body?.delete_request?.id}/approve`, A)).status);
  check('C rejects 200', 'rejected', (await api('POST', `/api/clients/delete-requests/${dr1.body?.delete_request?.id}/reject`, C)).body?.delete_request?.status);
  check('profile still there', 200, (await api('GET', `/api/customer/my-profiles/${GBP}`, GB)).status);
  const dr2 = await api('POST', `/api/customer/my-profiles/${GBP}/delete-request`, GB, {});
  check('customer cancels a new request', 'cancelled', (await api('POST', `/api/customer/delete-requests/${dr2.body?.delete_request?.id}/cancel`, GB)).body?.delete_request?.status);
  const dr3 = await api('POST', `/api/customer/my-profiles/${GBP}/delete-request`, GB, {});
  const approvedDel = await api('POST', `/api/clients/delete-requests/${dr3.body?.delete_request?.id}/approve`, ADMIN);
  check('admin can approve 200', 200, approvedDel.status);
  check('… approved', 'approved', approvedDel.body?.delete_request?.status);
  check('… profile name kept', 'Guest Daughter', approvedDel.body?.delete_request?.profile_name);
  check('… profile gone', 404, (await api('GET', `/api/customer/my-profiles/${GBP}`, GB)).status);
  check('… gone for agents too', 404, (await api('GET', `/api/profiles/${GBP}`, C)).status);
  check('approve again 409', 409, (await api('POST', `/api/clients/delete-requests/${dr3.body?.delete_request?.id}/approve`, C)).status);
  const unpaidNew = await apiForm('POST', '/api/customer/my-profiles', GB, { full_name: 'Unpaid New', gender: 'bride', dob: '1996-03-03', community_id: COMM_A });
  check('the deletion frees the slot: a new profile 201', 201, unpaidNew.status);
  check('delete request on an unpaid profile → 400 not_paid', 'not_paid', (await api('POST', `/api/customer/my-profiles/${unpaidNew.body?.profile?.id}/delete-request`, GB, {})).body?.error);

  // ---------------------------------------------------------------- v2.5
  step('40. Customer notifications (SPEC §9.15)');
  check('agent token refused', 401, (await api('GET', '/api/customer/notifications', C)).status);
  const gNotif = await api('GET', '/api/customer/notifications', GB);
  check('customer notifications 200', 200, gNotif.status);
  const gItems = gNotif.body?.items ?? [];
  const hasNotif = (type, pred = () => true) => gItems.some((i) => i.type === type && pred(i));
  assertTrue('account_approved', hasNotif('account_approved'));
  assertTrue('payment_due for the unpaid profile', hasNotif('payment_due', (i) => i.my_profile_id === unpaidNew.body?.profile?.id && i.group === 'action'));
  check('action_count = action items', gItems.filter((i) => i.group === 'action').length, gNotif.body?.action_count);
  const gcItems = (await api('GET', '/api/customer/notifications', GC)).body?.items ?? [];
  assertTrue('payment_received for the cash payment (says cash)', gcItems.some((i) => i.type === 'payment_received' && i.my_profile_id === GCP && /cash/.test(i.body)));
  check('waived payments are not listed', false, gcItems.some((i) => i.type === 'payment_received' && i.body.startsWith('₹0')));
  assertTrue('delete_request_approved', hasNotif('delete_request_approved', (i) => /Guest Daughter/.test(i.body)));
  assertTrue('delete_request_rejected', hasNotif('delete_request_rejected'));
  check('action items come first', true, gItems.findIndex((i) => i.group === 'update') >= gNotif.body?.action_count);
  check('never names another profile\'s uploader (Agent A)', false, JSON.stringify(gItems).includes('Agent A'));
  // An accepted interest shows up (and would warn before it ends).
  const gAccepted = await api('POST', `/api/interests/${gInt.body?.interest?.id}/accept`, A);
  check('A accepts G\'s interest', 200, gAccepted.status);
  const gNotif2 = (await api('GET', '/api/customer/notifications', G)).body;
  assertTrue('interest_accepted with the profile', gNotif2?.items?.some((i) => i.type === 'interest_accepted' && i.profile_id === PID));
  assertTrue('account_approved for G too', gNotif2?.items?.some((i) => i.type === 'account_approved'));
  // A guest gets an empty but valid feed.
  const g3Cust = await signupCustomer({ full_name: 'Quiet Guest', phone: randomPhone('7') });
  const g3Notif = await api('GET', '/api/customer/notifications', g3Cust.body?.token);
  check('guest feed 200', 200, g3Notif.status);
  check('… nothing yet', 0, g3Notif.body?.items?.length);
  check('… action_count 0', 0, g3Notif.body?.action_count);
  // A rejected customer is told.
  const rjCust = await signupCustomer({ full_name: 'Rejected Later', phone: randomPhone('7'), agent_phone: cPhone });
  await api('POST', `/api/clients/${rjCust.body?.customer?.id}/reject`, C);
  assertTrue('account_rejected', (await api('GET', '/api/customer/notifications', rjCust.body?.token)).body?.items?.some((i) => i.type === 'account_rejected'));

  // ---------------------------------------------------------------- v2.6 push
  step('41. Push notifications (SPEC §9.16) — needs PUSH_PROVIDER=log on the API');
  const pcfg = await api('GET', '/api/push/config?app=mediator');
  check('push config is public 200', 200, pcfg.status);
  if (!pcfg.body?.enabled) {
    console.log('  (push is off on this API — start it with PUSH_PROVIDER=log to run this step)');
  } else {
    check('… gandharva config too', true, (await api('GET', '/api/push/config?app=gandharva')).body?.enabled);
    check('bad app 400', 400, (await api('GET', '/api/push/config?app=other')).status);
    const cTok = `smoke-c-${Date.now()}-token`;
    const gTok = `smoke-g-${Date.now()}-token`;
    check('register needs auth', 401, (await api('POST', '/api/push/devices', null, { token: cTok })).status);
    check('customer token refused on the agent route', 401, (await api('POST', '/api/push/devices', G, { token: gTok })).status);
    check('agent C registers 201', 201, (await api('POST', '/api/push/devices', C, { token: cTok })).status);
    check('customer GB registers 201', 201, (await api('POST', '/api/customer/push/devices', GB, { token: gTok })).status);
    check('re-register is idempotent', 201, (await api('POST', '/api/push/devices', C, { token: cTok })).status);
    check('short token 400', 400, (await api('POST', '/api/push/devices', C, { token: 'x' })).status);
    const outFor = async (tok) => (await api('GET', '/api/admin/push/outbox', ADMIN)).body?.pushes?.filter((p) => p.token === tok) ?? [];
    await new Promise((r) => setTimeout(r, 1100));
    check('first pass 200', 200, (await api('POST', '/api/admin/push/run', ADMIN)).status);
    check('no backlog pushed to a new device (C)', 0, (await outFor(cTok)).length);
    check('no backlog pushed to a new device (GB)', 0, (await outFor(gTok)).length);
    // New events after registration.
    const pushCust = await signupCustomer({ full_name: 'Push Client', phone: randomPhone('7'), agent_phone: cPhone });
    check('a new client for C', 201, pushCust.status);
    check('cash payment recorded for GB', 200, (await api('POST', `/api/clients/${GB_ID}/profiles/${unpaidNew.body?.profile?.id}/mark-paid`, C, {})).status);
    await new Promise((r) => setTimeout(r, 1100));
    const pass2 = await api('POST', '/api/admin/push/run', ADMIN);
    assertTrue('second pass sent something', (pass2.body?.sent ?? 0) >= 2, JSON.stringify(pass2.body));
    const cPushes = await outFor(cTok);
    const cp = cPushes.find((p) => p.data?.type === 'client_pending');
    assertTrue('C got a client_pending push', Boolean(cp));
    check('… with the customer id as a string', String(pushCust.body?.customer?.id), cp?.data?.customer_id);
    check('… for the mediator app', 'mediator', cp?.data?.app);
    const gp = (await outFor(gTok)).find((p) => p.data?.type === 'payment_received');
    assertTrue('GB got a payment_received push', Boolean(gp));
    check('… naming the profile', true, /Unpaid New/.test(gp?.body ?? ''));
    check('payment_due is never pushed', 0, (await outFor(gTok)).filter((p) => p.data?.type === 'payment_due').length);
    await api('POST', '/api/admin/push/run', ADMIN);
    check('no duplicates on the next pass', cPushes.length, (await outFor(cTok)).length);
    check('remove device 200', 200, (await api('POST', '/api/push/devices/remove', C, { token: cTok })).status);
    await signupCustomer({ full_name: 'After Logout', phone: randomPhone('7'), agent_phone: cPhone });
    await new Promise((r) => setTimeout(r, 1100));
    await api('POST', '/api/admin/push/run', ADMIN);
    check('nothing pushed after logout', cPushes.length, (await outFor(cTok)).length);
    check('customer removes theirs 200', 200, (await api('POST', '/api/customer/push/devices/remove', GB, { token: gTok })).status);
    check('push run is admin-only', 403, (await api('POST', '/api/admin/push/run', C)).status);
  }

  // ================================================================ SPEC §9.18 — Wedbook
  step('42. Agent codes (SPEC §9.18 B): STATE + NUMBER + LETTER, per state, chosen once, searchable');
  const { agentCodeFor, profileCodeFor } = await import('../src/lib/codes.js');
  check('1st agent of a state → KA1A', 'KA1A', agentCodeFor('KA', 1));
  check('2nd → KA1B', 'KA1B', agentCodeFor('KA', 2));
  check('26th → KA1Z', 'KA1Z', agentCodeFor('KA', 26));
  check('27th → KA2A', 'KA2A', agentCodeFor('KA', 27));
  check('last single-letter code → KA999Z', 'KA999Z', agentCodeFor('KA', 999 * 26));
  check('then two letters → KA1AA', 'KA1AA', agentCodeFor('KA', 999 * 26 + 1));
  check('… KA1AB', 'KA1AB', agentCodeFor('KA', 999 * 26 + 2));
  check('… KA1ZZ', 'KA1ZZ', agentCodeFor('KA', 999 * 26 + 676));
  check('… KA2AA', 'KA2AA', agentCodeFor('KA', 999 * 26 + 677));
  check('… KA999ZZ', 'KA999ZZ', agentCodeFor('KA', 999 * 26 + 999 * 676));
  check('then three letters → KA1AAA', 'KA1AAA', agentCodeFor('KA', 999 * 26 + 999 * 676 + 1));
  check('every state counts on its own → AP1A', 'AP1A', agentCodeFor('AP', 1));
  check('1st profile of an agent → GN-KA1A-A001', 'GN-KA1A-A001', profileCodeFor('KA1A', 1));
  check('999th → A999', 'GN-KA1A-A999', profileCodeFor('KA1A', 999));
  check('1000th → B001', 'GN-KA1A-B001', profileCodeFor('KA1A', 1000));
  check('25974th → Z999', 'GN-KA999ZZ-Z999', profileCodeFor('KA999ZZ', 26 * 999));
  check('then two letters → AA001', 'GN-KA1A-AA001', profileCodeFor('KA1A', 26 * 999 + 1));

  const stateOf = (code) => m.states?.find((s) => s.code === code)?.id;
  check('states master: Karnataka first', 'KA', m.states?.[0]?.code);
  check('… the bureau’s six states lead the list', 'KA,AP,TS,TN,KL,MH', m.states?.slice(0, 6).map((s) => s.code).join(','));
  check('… Telangana is TS', 'Telangana', m.states?.find((s) => s.code === 'TS')?.name);
  assertTrue('… every state and union territory', (m.states?.length ?? 0) >= 36);
  check('masters carry the 22 privacy toggles', 22, m.privacy_fields?.length);
  check('… and what is always shown', 'Main photo,Age,Gender', m.privacy_always_visible?.join(','));
  check('… each with a key, a label and a section', 0, m.privacy_fields?.filter((f) => !f.key || !f.label || !['personal', 'professional', 'horoscope'].includes(f.section)).length);

  const SK = stateOf('SK');
  const TN = stateOf('TN');
  /** The sequence number a code has in its state (brute force — codes are short). */
  const seqOf = (prefix, code) => {
    for (let n = 1; n < 800000; n++) if (agentCodeFor(prefix, n) === code) return n;
    return -1;
  };
  const w1Phone = randomPhone('9');
  const w1 = await signupAgent({ full_name: 'Wed One', phone: w1Phone, password: 'secret123', agency_name: 'One Bureau', community_ids: [COMM_A], state_id: SK });
  check('signup with a state 201', 201, w1.status);
  const W1 = w1.body?.token;
  const W1_ID = w1.body?.agent?.id;
  const W1_CODE = w1.body?.agent?.agent_code;
  assertTrue('a new agent already has a code of their state', /^SK\d{1,3}[A-Z]+$/.test(W1_CODE || ''), `got ${W1_CODE}`);
  check('… and the state on the agent object', 'Sikkim', w1.body?.agent?.state?.name);
  const w2Phone = randomPhone('9');
  const w2 = await signupAgent({ full_name: 'Wed Two', phone: w2Phone, password: 'secret123', agency_name: 'Two Bureau', community_ids: [COMM_A], state_id: SK });
  const W2 = w2.body?.token;
  const W2_ID = w2.body?.agent?.id;
  check('the next agent of the same state gets the next code', agentCodeFor('SK', seqOf('SK', W1_CODE) + 1), w2.body?.agent?.agent_code);
  const w3Phone = randomPhone('8');
  const w3 = await signupAgent({ full_name: 'Wed Three', phone: w3Phone, password: 'secret123', agency_name: 'Three Bureau', community_ids: [COMM_B], state_id: TN });
  const W3 = w3.body?.token;
  const W3_ID = w3.body?.agent?.id;
  assertTrue('another state numbers on its own', /^TN\d{1,3}[A-Z]+$/.test(w3.body?.agent?.agent_code || ''), `got ${w3.body?.agent?.agent_code}`);
  const badState = await signupAgent({ full_name: 'No Such State', phone: randomPhone('9'), password: 'secret123', community_ids: [COMM_A], state_id: 999999 });
  check('unknown state 400', 400, badState.status);
  check('… invalid_state', 'invalid_state', badState.body?.error);
  for (const id of [W1_ID, W2_ID, W3_ID]) await api('POST', `/api/admin/agents/${id}/approve`, ADMIN);
  check('login returns the code', W1_CODE, (await api('POST', '/api/auth/login', null, { phone: w1Phone, password: 'secret123' })).body?.agent?.agent_code);
  check('/auth/me returns the code', W1_CODE, (await api('GET', '/api/auth/me', W1)).body?.agent?.agent_code);
  const w1Again = await api('POST', '/api/my/state', W1, { state_id: TN });
  check('a code can never be changed 409', 409, w1Again.status);
  check('… state_already_set', 'state_already_set', w1Again.body?.error);
  check('… the agent keeps code and state', `${W1_CODE}|SK`, await api('GET', '/api/auth/me', W1).then((r) => `${r.body?.agent?.agent_code}|${r.body?.agent?.state?.code}`));
  check('/my/account keeps returning them', W1_CODE, (await api('PATCH', '/api/my/account', W1, { city: 'Gangtok' })).body?.agent?.agent_code);

  // Agents registered before v2.8 (A signed up without a state) choose once.
  const aMe = await api('GET', '/api/auth/me', A);
  check('an agent from before v2.8 has no code', null, aMe.body?.agent?.agent_code);
  check('… and no state', null, aMe.body?.agent?.state);
  const aBefore = await api('GET', '/api/profiles?mine=true&sort=oldest&limit=100', A);
  check('… nor do their profiles have IDs yet', 0, aBefore.body?.profiles?.filter((x) => x.profile_code).length);
  check('state_id is required', 400, (await api('POST', '/api/my/state', A, {})).status);
  check('unknown state', 'invalid_state', (await api('POST', '/api/my/state', A, { state_id: 999999 })).body?.error);
  const aState = await api('POST', '/api/my/state', A, { state_id: stateOf('KA') });
  check('A chooses Karnataka 200', 200, aState.status);
  const A_CODE = aState.body?.agent?.agent_code;
  assertTrue('… and gets a KA code', /^KA\d{1,3}[A-Z]+$/.test(A_CODE || ''), `got ${A_CODE}`);
  check('… state Karnataka', 'Karnataka', aState.body?.agent?.state?.name);
  check('choosing again 409', 409, (await api('POST', '/api/my/state', A, { state_id: stateOf('AP') })).status);
  const aMine = await api('GET', '/api/profiles?mine=true&sort=oldest&limit=100', A);
  const aTotal = aMine.body?.total;
  const aIdPattern = new RegExp(`^GN-${A_CODE}-[A-Z]\\d{3}$`);
  assertTrue('A has uploads to number', aTotal > 0 && aTotal <= 100, `total ${aTotal}`);
  check('every existing upload of A got an ID', aMine.body?.profiles?.length, aMine.body?.profiles?.filter((x) => aIdPattern.test(x.profile_code || '')).length);
  check('… oldest first, starting at A001', `GN-${A_CODE}-A001`, aMine.body?.profiles?.[0]?.profile_code);
  check('… in upload order', aMine.body?.profiles?.map((_, i) => profileCodeFor(A_CODE, i + 1)).join(','), aMine.body?.profiles?.map((x) => x.profile_code).join(','));
  const idOne = await apiForm('POST', '/api/profiles', A, { full_name: 'Id Bride One', gender: 'bride', dob: '1997-01-01', community_id: COMM_A });
  check('a new upload gets the next ID', profileCodeFor(A_CODE, aTotal + 1), idOne.body?.profile?.profile_code);
  check('delete it', 200, (await api('DELETE', `/api/profiles/${idOne.body?.profile?.id}`, A)).status);
  const idTwo = await apiForm('POST', '/api/profiles', A, { full_name: 'Id Bride Two', gender: 'bride', dob: '1997-01-02', community_id: COMM_A });
  check("a deleted profile's ID is never reused", profileCodeFor(A_CODE, aTotal + 2), idTwo.body?.profile?.profile_code);
  const IDP = idTwo.body?.profile;
  const IDP_CODE = IDP?.profile_code;

  // The ID carries the agent's code → owner side only (uploader, admin).
  check('the uploader reads the ID on the detail', IDP_CODE, (await api('GET', `/api/profiles/${IDP.id}`, A)).body?.profile?.profile_code);
  check('an admin reads it too', IDP_CODE, (await api('GET', `/api/profiles/${IDP.id}`, ADMIN)).body?.profile?.profile_code);
  const idAsW2 = await api('GET', `/api/profiles/${IDP.id}`, W2);
  check('another agent can open the profile', 200, idAsW2.status);
  check('… but never gets its ID', false, 'profile_code' in (idAsW2.body?.profile ?? {}));
  assertTrue('… nor the agent code anywhere in the payload', !JSON.stringify(idAsW2.body).includes(A_CODE));
  const idRowsW2 = await api('GET', '/api/profiles?limit=100&q=Id%20Bride', W2);
  assertTrue('… the list finds it by name', idRowsW2.body?.profiles?.some((x) => x.id === IDP.id));
  check('… without an ID on any row', 0, idRowsW2.body?.profiles?.filter((x) => 'profile_code' in x).length);
  check('search by ID finds it for the uploader', IDP.id, (await api('GET', `/api/profiles?q=${IDP_CODE}`, A)).body?.profiles?.[0]?.id);
  check('… typed in lower case, without the GN', IDP.id, (await api('GET', `/api/profiles?q=${IDP_CODE.slice(3).toLowerCase()}`, A)).body?.profiles?.[0]?.id);
  check('… and for an admin', IDP.id, (await api('GET', `/api/profiles?q=${IDP_CODE}`, ADMIN)).body?.profiles?.[0]?.id);
  check('… but not for another agent', 0, (await api('GET', `/api/profiles?q=${IDP_CODE}`, W2)).body?.total);
  const idShare = await api('POST', `/api/profiles/${IDP.id}/share`, A, { method: 'link' });
  assertTrue('the share text never carries the ID', idShare.status === 200 && !idShare.body?.whatsapp_text?.includes('GN-'));
  const idPage = await raw(idShare.body?.share_url);
  assertTrue('… nor does the public page', idPage.status === 200 && !idPage.text.includes('GN-') && !idPage.text.includes(A_CODE));

  const byCode = (await api('GET', `/api/admin/agents?q=${A_CODE}`, ADMIN)).body?.agents?.find((x) => x.id === A_ID);
  assertTrue('admin finds an agent by code', Boolean(byCode));
  check('… the row carries the code', A_CODE, byCode?.agent_code);
  check('… and the state', 'KA', byCode?.state?.code);
  const stateName = `Test State ${Date.now() % 1000000}`;
  check('a state needs a 2-letter code', 400, (await api('POST', '/api/admin/masters/states', ADMIN, { name: stateName, code: 'TOOLONG' })).status);
  check('an existing code is refused', 409, (await api('POST', '/api/admin/masters/states', ADMIN, { name: stateName, code: 'ka' })).status);
  const kaRow = (await api('GET', '/api/masters?include_inactive=true', ADMIN)).body?.states?.find((s) => s.code === 'KA');
  check("a state's code cannot be edited", 400, (await api('PATCH', `/api/admin/masters/states/${kaRow?.id}`, ADMIN, { code: 'KX' })).status);
  check('… its sort order can', 1, (await api('PATCH', `/api/admin/masters/states/${kaRow?.id}`, ADMIN, { sort_order: 1 })).body?.row?.sort_order);

  // ---------------------------------------------------------------- customer IDs
  step('43. Customer IDs (SPEC §9.18 C): from the agent, permanent, owner side only; link an agent by code');
  const cg = await signupCustomer({ full_name: 'Code Guest', phone: randomPhone('7') });
  const CG = cg.body?.token;
  const CG_ID = cg.body?.customer?.id;
  check('a guest has no ID', null, cg.body?.customer?.customer_code);
  const dirRow = (await api('GET', `/api/customer/agents?q=${W1_CODE}`, CG)).body?.agents?.find((x) => x.id === W1_ID);
  assertTrue('the directory finds an agent by code', Boolean(dirRow));
  check('… and shows the code', W1_CODE, dirRow?.agent_code);
  check('a malformed agent code 400', 400, (await api('POST', '/api/customer/agent', CG, { agent_code: 'not a code' })).status);
  check('an unknown agent code 404', 'agent_not_found', (await api('POST', '/api/customer/agent', CG, { agent_code: 'ZZ999ZZZ' })).body?.error);
  const linkByCode = await api('POST', '/api/customer/agent', CG, { agent_code: ` ${W1_CODE.toLowerCase()} ` });
  check('link an agent by code (any case) 200', 200, linkByCode.status);
  check('… pending with that agent', W1_ID, linkByCode.body?.customer?.agent?.id);
  check('… whose card shows the code', W1_CODE, linkByCode.body?.customer?.agent?.agent_code);
  const cgProfile = await apiForm('POST', '/api/customer/my-profiles', CG, { full_name: 'Code Groom', gender: 'groom', dob: '1994-04-04', community_id: COMM_A });
  check('register a profile 201', 201, cgProfile.status);
  const CG_PID = cgProfile.body?.profile?.id;
  const CG_CODE = cgProfile.body?.profile?.profile_code;
  check("the ID comes from the agent — W1's first", `GN-${W1_CODE}-A001`, CG_CODE);
  const cgMe = await api('GET', '/api/customer/auth/me', CG);
  check('me.customer_code', CG_CODE, cgMe.body?.customer?.customer_code);
  check('me.profiles[].profile_code', CG_CODE, cgMe.body?.customer?.profiles?.[0]?.profile_code);
  const w1Client = (await api('GET', `/api/clients?q=${CG_CODE}`, W1)).body?.clients?.find((x) => x.id === CG_ID);
  assertTrue('the agent finds the client by ID', Boolean(w1Client));
  check('… client row customer_code', CG_CODE, w1Client?.customer_code);
  check('… and on the profile summary', CG_CODE, w1Client?.profile?.profile_code);
  check('… and in profiles[]', CG_CODE, w1Client?.profiles?.[0]?.profile_code);
  check('another agent does not find it by ID', 0, (await api('GET', `/api/clients?q=${CG_CODE}`, W2)).body?.clients?.length);
  check('admin customers search by ID', CG_ID, (await api('GET', `/api/admin/customers?q=${CG_CODE}`, ADMIN)).body?.customers?.[0]?.id);
  check('cash payment', 200, (await api('POST', `/api/clients/${CG_ID}/profiles/${CG_PID}/mark-paid`, W1, {})).status);
  check('approve', 200, (await api('POST', `/api/clients/${CG_ID}/approve`, W1)).status);
  const moved = await api('PUT', `/api/admin/customers/${CG_ID}/agent`, ADMIN, { agent_id: W2_ID });
  check('admin moves the customer to another agent', W2_ID, moved.body?.customer?.agent_id);
  check('… the ID does not change', CG_CODE, moved.body?.customer?.customer_code);
  check('… the new agent reads it as the owner', CG_CODE, (await api('GET', `/api/profiles/${CG_PID}`, W2)).body?.profile?.profile_code);
  const asOld = await api('GET', `/api/profiles/${CG_PID}`, W1);
  check('… the old agent still sees the (live) profile', 200, asOld.status);
  check('… but no longer its ID', false, 'profile_code' in (asOld.body?.profile ?? {}));
  check("… and the new agent's own numbering is untouched", `GN-${w2.body?.agent?.agent_code}-A001`,
    (await apiForm('POST', '/api/profiles', W2, { full_name: 'W2 First Upload', gender: 'groom', dob: '1993-09-09', community_id: COMM_A })).body?.profile?.profile_code);

  // A profile whose agent has no code yet waits; it gets its ID when the agent chooses a state.
  const ng = await signupCustomer({ full_name: 'No Code Yet', phone: randomPhone('7'), agent_phone: cPhone });
  const ngProfile = await apiForm('POST', '/api/customer/my-profiles', ng.body?.token, { full_name: 'No Code Bride', gender: 'bride', dob: '1996-06-06', community_id: COMM_A });
  check('a profile under an agent without a code 201', 201, ngProfile.status);
  check('… has no ID yet', null, ngProfile.body?.profile?.profile_code);
  const cState = await api('POST', '/api/my/state', C, { state_id: stateOf('TS') });
  const C_CODE = cState.body?.agent?.agent_code;
  assertTrue('C chooses Telangana → a TS code', /^TS\d{1,3}[A-Z]+$/.test(C_CODE || ''), `got ${C_CODE}`);
  const ngAfter = await api('GET', `/api/customer/my-profiles/${ngProfile.body?.profile?.id}`, ng.body?.token);
  assertTrue('… and the waiting profile gets its ID', new RegExp(`^GN-${C_CODE}-[A-Z]\\d{3}$`).test(ngAfter.body?.profile?.profile_code || ''), `got ${ngAfter.body?.profile?.profile_code}`);

  /** A customer of the agent behind `agentPhone`, approved, with a paid profile → full access. */
  const fullCustomer = async ({ name, agentPhone, agentToken, profile }) => {
    const su = await signupCustomer({ full_name: name, phone: randomPhone('7'), agent_phone: agentPhone });
    const token = su.body?.token;
    const id = su.body?.customer?.id;
    const created = await apiForm('POST', '/api/customer/my-profiles', token, profile);
    await api('POST', `/api/clients/${id}/profiles/${created.body?.profile?.id}/mark-paid`, agentToken, {});
    await api('POST', `/api/clients/${id}/approve`, agentToken);
    return { token, id, profile: created.body?.profile };
  };

  // ---------------------------------------------------------------- privacy toggles
  step('44. Privacy toggles (SPEC §9.18 D): a switched-off detail is on request — in lists, filters, shares, photos, names');
  const HIDE = ['name', 'dob', 'community', 'education', 'income', 'star_rasi', 'photos'];
  const secretP = await apiForm('POST', '/api/profiles', W1, {
    full_name: 'Secret Lakshmi', gender: 'bride', dob: '1997-08-09', height_cm: 162, community_id: COMM_A,
    subcaste_name: `HideSub${Date.now() % 100000}`, education_id: EDU, profession_id: PROF, zodiac_id: ZOD, nakshatram_id: NAK,
    income_text: '77 LPA', about: 'Likes painting.', hidden_fields: JSON.stringify(HIDE),
  }, [{ buffer: await samplePhoto('Main'), name: '1.jpg', type: 'image/jpeg' }, { buffer: await samplePhoto('Second'), name: '2.jpg', type: 'image/jpeg' }]);
  check('create with hidden_fields 201', 201, secretP.status);
  const HP = secretP.body?.profile;
  const SECRET_ID = HP?.id;
  const NEUTRAL = `Profile ${SECRET_ID}`;
  check('the uploader still reads the name', 'Secret Lakshmi', HP?.full_name);
  check('… nothing is masked for them', 0, HP?.masked_fields?.length);
  check('… and gets the setting back (a hidden community hides the subcaste too)', [...HIDE, 'subcaste'].sort().join(','), [...(HP?.hidden_fields ?? [])].sort().join(','));
  check('… both photos', 2, HP?.photos?.length);
  const badKey = await api('PATCH', `/api/profiles/${SECRET_ID}`, W1, { hidden_fields: ['name', 'salary'] });
  check('an unknown toggle is refused 400', 400, badKey.status);
  check('… validation_failed', 'validation_failed', badKey.body?.error);
  check('only the uploader may change the toggles', 403, (await api('PATCH', `/api/profiles/${SECRET_ID}`, W2, { hidden_fields: [] })).status);

  const hv = (await api('GET', `/api/profiles/${SECRET_ID}`, W2)).body?.profile;
  check('another agent reads a neutral name', NEUTRAL, hv?.full_name);
  check('… masked_fields, in toggle order', 'name,dob,community,subcaste,photos,education,income,star_rasi', hv?.masked_fields?.join(','));
  check('… gender always shown', 'bride', hv?.gender);
  assertTrue('… age always shown', Number.isInteger(hv?.age) && hv.age >= 28);
  check('… no date of birth', null, hv?.dob);
  check('… no community', null, hv?.community);
  check('… no subcaste', null, hv?.subcaste);
  check('… no education', null, hv?.education);
  check('… no income', null, hv?.income_text);
  check('… no star', null, hv?.nakshatram);
  check('… no rasi', null, hv?.zodiac);
  check('… what was not switched off stays: height', 162, hv?.height_cm);
  check('… profession', PROF, hv?.profession?.id);
  check('… about', 'Likes painting.', hv?.about);
  check('… only the main photo', 1, hv?.photos?.length);
  check('… which is the first one', HP?.photos?.[0]?.id, hv?.photos?.[0]?.id);
  check("… not the family's setting", false, 'hidden_fields' in (hv ?? {}));
  check('… not the audience', false, 'audience_all' in (hv ?? {}));
  check('the main photo is served', 200, (await raw(`${BASE}${HP.photos[0].url}`, { token: W2 })).status);
  check('the hidden second photo is not', 404, (await raw(`${BASE}${HP.photos[1].url}`, { token: W2 })).status);
  check('… but the uploader gets it', 200, (await raw(`${BASE}${HP.photos[1].url}`, { token: W1 })).status);
  const rowFor = async (token) => (await api('GET', '/api/profiles?limit=100&gender=bride', token)).body?.profiles?.find((x) => x.id === SECRET_ID);
  const hRow = await rowFor(W2);
  check('list rows are masked the same way', NEUTRAL, hRow?.full_name);
  check('… row community', null, hRow?.community);
  check('… row photo count', 1, hRow?.photos?.length);
  check('… the uploader’s own row is in full', 'Secret Lakshmi', (await rowFor(W1))?.full_name);

  const finds = async (token, qs) => Boolean((await api('GET', `/api/profiles?limit=100&${qs}`, token)).body?.profiles?.some((x) => x.id === SECRET_ID));
  check('a community filter does not match a hidden community', false, await finds(W2, `community_id=${COMM_A}`));
  check('… nor an education filter', false, await finds(W2, `education_id=${EDU}`));
  check('… nor a star filter', false, await finds(W2, `nakshatram_id=${NAK}`));
  check('… nor the name search', false, await finds(W2, 'q=Secret%20Lakshmi'));
  check('a filter on a shown detail still matches', true, await finds(W2, `profession_id=${PROF}`));
  check('… so does height', true, await finds(W2, 'height_min=160&height_max=165'));
  check('age and gender always match', true, await finds(W2, 'gender=bride&age_min=20&age_max=40'));
  check('sorting by name still lists it', true, await finds(W2, 'gender=bride&sort=name&age_min=20&age_max=40'));
  check('the uploader still finds it by community', true, await finds(W1, `community_id=${COMM_A}`));
  check('… and by name', true, await finds(W1, 'q=Secret%20Lakshmi'));
  check('an admin sees through every toggle', true, await finds(ADMIN, `community_id=${COMM_A}&q=Secret%20Lakshmi`));

  // What leaves the app is always masked — also when the uploader shares it.
  const hShare = await api('POST', `/api/profiles/${SECRET_ID}/share`, W1, { method: 'link' });
  check('the uploader shares it 200', 200, hShare.status);
  assertTrue('the WhatsApp text has the neutral name, never the real one', hShare.body?.whatsapp_text?.includes(NEUTRAL) && !hShare.body?.whatsapp_text?.includes('Lakshmi'));
  assertTrue('… and no hidden community', !hShare.body?.summary?.includes(m.communities[0].name));
  const hPage = await raw(hShare.body?.share_url);
  check('public page 200', 200, hPage.status);
  assertTrue('… without the hidden name', hPage.text.includes(NEUTRAL) && !hPage.text.includes('Lakshmi'));
  assertTrue('… without the hidden income', !hPage.text.includes('77 LPA'));
  assertTrue('… without the hidden community', !hPage.text.includes(m.communities[0].name));
  assertTrue('… without the hidden date of birth', !hPage.text.includes('9 Aug 1997'));
  assertTrue('… with the details that are shown', hPage.text.includes('Likes painting.') && hPage.text.includes(m.professions[0].name));
  check('… and one photo only', 1, (hPage.text.match(/class="pic"/g) || []).length);
  check('the public photo route serves the main photo', 200, (await raw(`${hShare.body?.share_url}/photo/${HP.photos[0].id}`)).status);
  check('… and refuses the hidden one', 404, (await raw(`${hShare.body?.share_url}/photo/${HP.photos[1].id}`)).status);
  assertTrue('the public page is branded Wedbook', hPage.text.includes('Wedbook') && !hPage.text.includes('Mediator'));
  const hPdf = await raw(`${BASE}/api/profiles/${SECRET_ID}/share`, { method: 'POST', token: W1, json: { method: 'pdf' } });
  check('PDF share 200', 200, hPdf.status);
  assertTrue('… named after the neutral label', (hPdf.headers.get('content-disposition') || '').includes(`profile-${SECRET_ID}`));
  const hCard = await raw(`${BASE}/api/profiles/${SECRET_ID}/share`, { method: 'POST', token: W2, json: { method: 'download' } });
  check('photo card by another agent 200', 200, hCard.status);
  assertTrue('… named after the neutral label too', (hCard.headers.get('content-disposition') || '').includes(`profile-${SECRET_ID}`));

  // An approved contact request lifts the toggles; revoking puts them back.
  const hReq = await api('POST', `/api/profiles/${SECRET_ID}/contact-request`, W2, {});
  check('contact request 201', 201, hReq.status);
  const HREQ = hReq.body?.contact_request?.id;
  check('… the sent row keeps the name neutral', NEUTRAL, hReq.body?.contact_request?.profile_name);
  check('… and says so', true, hReq.body?.contact_request?.profile_name_hidden);
  check('… no community either', null, hReq.body?.contact_request?.profile_community);
  const hInbox = (await api('GET', '/api/contact-requests?box=inbox', W1)).body?.contact_requests?.find((x) => x.id === HREQ);
  check("the uploader's inbox shows the real name", 'Secret Lakshmi', hInbox?.profile_name);
  check('… not flagged', false, hInbox?.profile_name_hidden);
  check('shortlist it', 201, (await api('POST', `/api/profiles/${SECRET_ID}/shortlist`, W2, { client_label: 'Hidden test' })).status);
  const hiddenSlRow = async () => (await api('GET', '/api/shortlists', W2)).body?.groups?.flatMap((g) => g.profiles)?.find((x) => x.profile_id === SECRET_ID);
  const slHidden = await hiddenSlRow();
  check('shortlist row: neutral name', NEUTRAL, slHidden?.full_name);
  check('… flagged', true, slHidden?.name_hidden);
  check('… no community', null, slHidden?.community);
  check('hold request row: neutral name', NEUTRAL, (await api('POST', `/api/profiles/${SECRET_ID}/hold-request`, W2, {})).body?.hold_request?.profile_name);
  check('approve the contact request', 200, (await api('POST', `/api/contact-requests/${HREQ}/approve`, W1)).status);
  const hGranted = (await api('GET', `/api/profiles/${SECRET_ID}`, W2)).body?.profile;
  check('an approved request reveals the name', 'Secret Lakshmi', hGranted?.full_name);
  check('… nothing masked', 0, hGranted?.masked_fields?.length);
  check('… the community', COMM_A, hGranted?.community?.id);
  check('… the income', '77 LPA', hGranted?.income_text);
  check('… both photos', 2, hGranted?.photos?.length);
  check('… and the second photo is served', 200, (await raw(`${BASE}${HP.photos[1].url}`, { token: W2 })).status);
  check('… still no ID for a non-owner', false, 'profile_code' in (hGranted ?? {}));
  check('the list row is unmasked too', 'Secret Lakshmi', (await rowFor(W2))?.full_name);
  check('the sent box shows the real name while approved', 'Secret Lakshmi', (await api('GET', '/api/contact-requests?box=sent', W2)).body?.contact_requests?.find((x) => x.id === HREQ)?.profile_name);
  check('the shortlist row too', 'Secret Lakshmi', (await hiddenSlRow())?.full_name);
  check('the hold row too', 'Secret Lakshmi', (await api('GET', '/api/hold-requests?box=sent', W2)).body?.hold_requests?.find((x) => x.profile_id === SECRET_ID)?.profile_name);
  const decided = (items) => items?.filter((i) => i.type === 'contact_request_decided' && i.id === HREQ) ?? [];
  assertTrue('the notification names it while approved', decided((await api('GET', '/api/notifications', W2)).body?.items).some((i) => i.body.includes('Secret Lakshmi')));
  check('…but shares by that agent stay masked', true, (await api('POST', `/api/profiles/${SECRET_ID}/share`, W2, { method: 'whatsapp' })).body?.summary?.includes(NEUTRAL));
  check('revoke', 200, (await api('POST', `/api/contact-requests/${HREQ}/revoke`, W1)).status);
  check('revoked → the neutral name again', NEUTRAL, (await api('GET', `/api/profiles/${SECRET_ID}`, W2)).body?.profile?.full_name);
  check('… on the row', NEUTRAL, (await rowFor(W2))?.full_name);
  check('… the second photo is refused again', 404, (await raw(`${BASE}${HP.photos[1].url}`, { token: W2 })).status);
  assertTrue('… and in the notification', decided((await api('GET', '/api/notifications', W2)).body?.items).every((i) => i.body.includes(NEUTRAL) && !i.body.includes('Lakshmi')));

  // Customers: masked while browsing, revealed by an accepted interest.
  const cv = await fullCustomer({ name: 'Viewer Groom', agentPhone: w2Phone, agentToken: W2, profile: { full_name: 'Viewer Groom', gender: 'groom', dob: '1993-03-03', community_id: COMM_A } });
  check('a viewer customer with full access', 'full', (await api('GET', '/api/customer/auth/me', cv.token)).body?.customer?.access);
  const cRowFor = async () => (await api('GET', '/api/customer/profiles?limit=100', cv.token)).body?.profiles?.find((x) => x.id === SECRET_ID);
  const cRow = await cRowFor();
  check('a customer browsing reads the neutral name', NEUTRAL, cRow?.full_name);
  check('… the row says what is withheld', true, cRow?.masked_fields?.includes('community'));
  check('… one photo', 1, cRow?.photos?.length);
  check('… never an ID', false, 'profile_code' in (cRow ?? {}));
  const cDet = (await api('GET', `/api/customer/profiles/${SECRET_ID}`, cv.token)).body?.profile;
  check('the detail is masked too', `${NEUTRAL}|null|null`, `${cDet?.full_name}|${cDet?.income_text}|${cDet?.community}`);
  check('the customer photo route refuses the hidden photo', 404, (await raw(`${BASE}/api/customer/photos/${HP.photos[1].id}`, { token: cv.token })).status);
  check('… and serves the main one', 200, (await raw(`${BASE}/api/customer/photos/${HP.photos[0].id}`, { token: cv.token })).status);
  check('name search does not find it', false, (await api('GET', '/api/customer/profiles?q=Secret%20Lakshmi&limit=100', cv.token)).body?.profiles?.some((x) => x.id === SECRET_ID));
  check('a community filter does not match it', false, (await api('GET', `/api/customer/profiles?limit=100&community_id=${COMM_A}`, cv.token)).body?.profiles?.some((x) => x.id === SECRET_ID));
  const cvInt = await api('POST', `/api/customer/profiles/${SECRET_ID}/interest`, cv.token, {});
  check('interest 201', 201, cvInt.status);
  const HINT = cvInt.body?.interest?.id;
  check('… my interest row keeps the name neutral', NEUTRAL, cvInt.body?.interest?.profile?.full_name);
  check('… and flags it', true, cvInt.body?.interest?.profile?.name_hidden);
  check('… my own profile on it is in full, with my ID', cv.profile?.profile_code, cvInt.body?.interest?.from_profile?.profile_code);
  check('decline', 200, (await api('POST', `/api/interests/${HINT}/decline`, W1)).status);
  const cNotes = (await api('GET', '/api/customer/notifications', cv.token)).body?.items;
  assertTrue('a declined interest is announced with the neutral name', cNotes?.some((i) => i.type === 'interest_declined' && i.body.includes(NEUTRAL)));
  assertTrue('… never the real one', !JSON.stringify(cNotes ?? []).includes('Lakshmi'));
  check('interested again', HINT, (await api('POST', `/api/customer/profiles/${SECRET_ID}/interest`, cv.token, {})).body?.interest?.id);
  check('accept', 200, (await api('POST', `/api/interests/${HINT}/accept`, W1)).status);
  const cOpen = (await api('GET', `/api/customer/profiles/${SECRET_ID}`, cv.token)).body?.profile;
  check('an accepted interest reveals the name', 'Secret Lakshmi', cOpen?.full_name);
  check('… the income', '77 LPA', cOpen?.income_text);
  check('… both photos', 2, cOpen?.photos?.length);
  check('… nothing masked', 0, cOpen?.masked_fields?.length);
  check('… never the ID', false, 'profile_code' in (cOpen ?? {}));
  check('… the second photo is served (watermarked)', 200, (await raw(`${BASE}/api/customer/photos/${HP.photos[1].id}`, { token: cv.token })).status);
  check('the browse row is unmasked while accepted', 'Secret Lakshmi', (await cRowFor())?.full_name);
  check('my interest row shows the name now', 'Secret Lakshmi', (await api('GET', '/api/customer/interests', cv.token)).body?.interests?.find((i) => i.id === HINT)?.profile?.full_name);
  assertTrue('the acceptance is announced with the name', (await api('GET', '/api/customer/notifications', cv.token)).body?.items?.some((i) => i.type === 'interest_accepted' && i.body.includes('Secret Lakshmi')));

  // The customer sets their own toggles; the other side's agent then reads them masked.
  const cvPatch = await api('PATCH', `/api/customer/my-profiles/${cv.profile?.id}`, cv.token, { hidden_fields: ['name'], audience_all: true });
  check('a customer sets their own toggles 200', 200, cvPatch.status);
  check('… the own view lists them', 'name', cvPatch.body?.profile?.hidden_fields?.join(','));
  check('… still shows the real name', 'Viewer Groom', cvPatch.body?.profile?.full_name);
  check('… nothing masked for the owner', 0, cvPatch.body?.profile?.masked_fields?.length);
  check('… audience_all', true, cvPatch.body?.profile?.audience_all);
  check('a customer cannot use an unknown toggle', 400, (await api('PATCH', `/api/customer/my-profiles/${cv.profile?.id}`, cv.token, { hidden_fields: ['phone'] })).status);
  const recv = (await api('GET', '/api/interests?box=received', W1)).body?.interests?.find((i) => i.id === HINT);
  check("the uploader reads the interested customer's neutral name", `Profile ${cv.profile?.id}`, recv?.customer?.full_name);
  check('… flagged on the profile summary', true, recv?.customer_profile?.name_hidden);
  check('… without that profile’s ID', false, 'profile_code' in (recv?.customer_profile ?? {}));
  check('… while reading the ID of their own upload', HP?.profile_code, recv?.profile?.profile_code);
  check("… and the other agent's code", w2.body?.agent?.agent_code, recv?.customer_agent?.agent_code);
  const mineInt = (await api('GET', '/api/interests?box=clients', W2)).body?.interests?.find((i) => i.id === HINT);
  check("the customer's own agent reads the real name", 'Viewer Groom', mineInt?.customer?.full_name);
  check("… and their client's ID", cv.profile?.profile_code, mineInt?.customer_profile?.profile_code);
  check('… the target in full while accepted', 'Secret Lakshmi', mineInt?.profile?.full_name);
  check('… but never its ID', false, 'profile_code' in (mineInt?.profile ?? {}));
  check("… and the uploader's code", W1_CODE, mineInt?.target_agent?.agent_code);

  // Guest cards drop what is hidden.
  const gg = await signupCustomer({ full_name: 'Card Guest', phone: randomPhone('7') });
  const gCard = (await api('GET', '/api/customer/profiles?limit=100&gender=bride', gg.body?.token)).body?.profiles?.find((x) => x.id === SECRET_ID);
  assertTrue('a guest still sees the card', Boolean(gCard));
  check('… without the hidden community', null, gCard?.community);
  check('… without the hidden package', null, gCard?.income_text);
  check('… with the job that was not hidden', PROF, gCard?.profession?.id);

  const shownAgain = await api('PATCH', `/api/profiles/${SECRET_ID}`, W1, { hidden_fields: [] });
  check('switch everything back on', 0, shownAgain.body?.profile?.hidden_fields?.length);
  check('… and everyone reads the name again', 'Secret Lakshmi', (await api('GET', `/api/profiles/${SECRET_ID}`, W2)).body?.profile?.full_name);
  check('… and finds it by community', true, await finds(W2, `community_id=${COMM_A}`));

  // ---------------------------------------------------------------- community audience
  step('45. Community audience (SPEC §9.18 E): the own community, plus the ones the family chose — or all');
  const ap = await apiForm('POST', '/api/profiles', W1, { full_name: 'Audience Bride', gender: 'bride', dob: '1996-02-02', community_id: COMM_A });
  const APID = ap.body?.profile?.id;
  check('default: own community only', '0|false', `${ap.body?.profile?.audience_communities?.length}|${ap.body?.profile?.audience_all}`);
  check('an agent of another community does not see it', 404, (await api('GET', `/api/profiles/${APID}`, W3)).status);
  check('an agent of the same community does', 200, (await api('GET', `/api/profiles/${APID}`, W2)).status);
  check('unknown community 400', 'invalid_reference', (await api('PATCH', `/api/profiles/${APID}`, W1, { audience_community_ids: [999999] })).body?.error);
  const widened = await api('PATCH', `/api/profiles/${APID}`, W1, { audience_community_ids: [COMM_A, COMM_B] });
  check('widen to community B 200', 200, widened.status);
  check('… the own community is implicit, not stored', String(COMM_B), widened.body?.profile?.audience_communities?.map((c) => c.id).join(','));
  const apAsW3 = await api('GET', `/api/profiles/${APID}`, W3);
  check("now the other community's agent sees it", 200, apAsW3.status);
  check('… without the audience setting', false, 'audience_communities' in (apAsW3.body?.profile ?? {}));
  assertTrue('… and in their list', (await api('GET', '/api/profiles?limit=100', W3)).body?.profiles?.some((x) => x.id === APID));
  const cb = await fullCustomer({ name: 'B Groom', agentPhone: w3Phone, agentToken: W3, profile: { full_name: 'B Groom', gender: 'groom', dob: '1992-02-02', community_id: COMM_B } });
  check('a customer of community B sees it', 200, (await api('GET', `/api/customer/profiles/${APID}`, cb.token)).status);
  assertTrue('… in browse', (await api('GET', '/api/customer/profiles?limit=100', cb.token)).body?.profiles?.some((x) => x.id === APID));
  check('narrow again', 0, (await api('PATCH', `/api/profiles/${APID}`, W1, { audience_community_ids: [] })).body?.profile?.audience_communities?.length);
  check('… the other agent loses it', 404, (await api('GET', `/api/profiles/${APID}`, W3)).status);
  check('… and so does the customer', 404, (await api('GET', `/api/customer/profiles/${APID}`, cb.token)).status);
  check('all communities', true, (await api('PATCH', `/api/profiles/${APID}`, W1, { audience_all: true })).body?.profile?.audience_all);
  check('… the other agent sees it', 200, (await api('GET', `/api/profiles/${APID}`, W3)).status);
  check('… and the customer', 200, (await api('GET', `/api/customer/profiles/${APID}`, cb.token)).status);
  const ap2 = await apiForm('POST', '/api/profiles', W1, {
    full_name: 'Audience Two', gender: 'bride', dob: '1996-02-03', community_id: COMM_A,
    audience_community_ids: JSON.stringify([COMM_B]), audience_all: 'false',
  });
  check('audience on create (a JSON string in multipart)', String(COMM_B), ap2.body?.profile?.audience_communities?.map((c) => c.id).join(','));
  check('… visible to the other community', 200, (await api('GET', `/api/profiles/${ap2.body?.profile?.id}`, W3)).status);
  check('"no caste preference": hide the community, show to all', 200, (await api('PATCH', `/api/profiles/${ap2.body?.profile?.id}`, W1, { hidden_fields: ['community'], audience_all: true, audience_community_ids: [] })).status);
  const ncp = (await api('GET', `/api/profiles/${ap2.body?.profile?.id}`, W3)).body?.profile;
  check('… shown to everyone, community withheld', 'Audience Two|null', `${ncp?.full_name}|${ncp?.community}`);
  check("the customer who chose All communities (step 44) is seen by the other community's agent", 200, (await api('GET', `/api/profiles/${cv.profile?.id}`, W3)).status);
  check('moving a profile into a community in its audience keeps the list clean', '', await api('PATCH', `/api/profiles/${APID}`, ADMIN, { audience_all: false, audience_community_ids: [COMM_B] })
    .then(() => api('PATCH', `/api/profiles/${APID}`, ADMIN, { community_id: COMM_B }))
    .then((r) => r.body?.profile?.audience_communities?.map((c) => c.id).join(',')));
  const COMM_C = m.communities[2]?.id;
  if (COMM_C) {
    // The audience is matched against the customer's OWN community, not their agent's.
    const third = await apiForm('POST', '/api/profiles', ADMIN, { full_name: 'Third Community Bride', gender: 'bride', dob: '1995-05-05', community_id: COMM_C, audience_community_ids: String(COMM_B) });
    check('a profile of a third community shown to B', 201, third.status);
    const ownB = await fullCustomer({ name: 'Own B Groom', agentPhone: w2Phone, agentToken: W2, profile: { full_name: 'Own B Groom', gender: 'groom', dob: '1991-01-01', community_id: COMM_B } });
    check("a customer whose own community is in the audience sees it (their agent's communities are not)", 200, (await api('GET', `/api/customer/profiles/${third.body?.profile?.id}`, ownB.token)).status);
    check('… a customer of another community under the same agent does not', 404, (await api('GET', `/api/customer/profiles/${third.body?.profile?.id}`, cv.token)).status);
  }

  // ---------------------------------------------------------------- four-step form + names
  step('46. The four-step registration form and the Wedbook names (SPEC §9.18 A / F)');
  const regLink = await api('GET', '/api/clients/registration-link', W1);
  assertTrue('the WhatsApp text names the customers’ app', regLink.body?.whatsapp_text?.includes('Wedbook Matrimony') && !regLink.body?.whatsapp_text?.includes('MILI'));
  const wf = await raw(regLink.body?.url);
  check('form 200', 200, wf.status);
  assertTrue('branded Wedbook Matrimony', wf.text.includes('Wedbook Matrimony') && !wf.text.includes('MILI') && !wf.text.includes('Mediator'));
  check('four steps', 4, (wf.text.match(/<section class="step">/g) || []).length);
  for (const [i, title] of ['Personal details', 'Professional details', 'Horoscope', 'Family &amp; contact'].entries()) {
    assertTrue(`step ${i + 1} is "${title.replace('&amp;', '&')}"`, wf.text.includes(`Step ${i + 1} of 4</small>${title}`));
  }
  const at = (name) => wf.text.indexOf(`name="${name}"`);
  assertTrue('fields sit in their step: personal → professional → horoscope → family',
    at('phone') > 0 && at('phone') < at('full_name') && at('full_name') < at('photos') && at('photos') < at('edu_10th') &&
    at('edu_10th') < at('work_place') && at('work_place') < at('nakshatram_id') && at('nakshatram_id') < at('birth_place') &&
    at('birth_place') < at('father_name') && at('father_name') < at('contact_phone'));
  for (const field of ['nakshatram_id', 'zodiac_id', 'gothram', 'birth_time']) assertTrue(`the Horoscope step has ${field}`, at(field) > at('work_place') && at(field) < at('father_name'));
  assertTrue('one submit button, Back / Next for the stepper', wf.text.includes('Submit registration') && wf.text.includes('class="btn next"') && wf.text.includes('class="btn ghost back"'));
  const wfPhone = randomPhone('7');
  const wfPost = await raw(regLink.body?.url, { method: 'POST', form: buildForm({ phone: wfPhone, full_name: 'Step Bride', gender: 'bride', dob: '1997-07-17', community_id: COMM_A, nakshatram_id: NAK, zodiac_id: ZOD, father_name: 'Step Father' }, 0) });
  check('submit 200', 200, wfPost.status);
  assertTrue('the thank-you page names the app', wfPost.text.includes('Wedbook Matrimony') && !wfPost.text.includes('MILI'));
  const wfClient = (await api('GET', `/api/clients?q=${wfPhone}`, W1)).body?.clients?.[0];
  assertTrue("a form registration gets its ID from the agent", new RegExp(`^GN-${W1_CODE}-[A-Z]\\d{3}$`).test(wfClient?.customer_code || ''), `got ${wfClient?.customer_code}`);
  const wfProfile = (await api('GET', `/api/profiles/${wfClient?.profile?.id}`, W1)).body?.profile;
  check('the star from the Horoscope step is saved', NAK, wfProfile?.nakshatram?.id);
  check('… and the rasi', ZOD, wfProfile?.zodiac?.id);
  check('… and the family step', 'Step Father', wfProfile?.father_name);
  check('everything is shown until someone switches it off', 0, wfProfile?.hidden_fields?.length);
  const shortNameForm = await raw(regLink.body?.url, { method: 'POST', form: buildForm({ phone: randomPhone('7'), full_name: 'X', gender: 'bride', dob: '1997-07-17', community_id: COMM_A }, 0) });
  check('a bad submission re-renders the form 400', 400, shortNameForm.status);
  assertTrue('… still as four steps, with the error on top', shortNameForm.text.includes('Please check these details') && (shortNameForm.text.match(/<section class="step">/g) || []).length === 4);
  const newClientNote = (await api('GET', '/api/notifications', W1)).body?.items?.find((i) => i.type === 'client_pending' && i.customer_id === CG_ID);
  assertTrue('notifications name the Wedbook Matrimony app', (await api('GET', '/api/notifications', W2)).body?.items?.concat(newClientNote ?? []).every((i) => !/MILI|Mediator|Gandharva/.test(`${i.title} ${i.body}`)));

  // ---------------------------------------------------------------- SPEC §9.23
  {
  step('47. Gift codes, approved agents at 10 live clients, publish last, recommendations, preview (SPEC §9.23)');
  // A brand-new agent N: active at once, not approved, ten free codes.
  const nPhone = randomPhone('9');
  const signupN = await signupAgent({
    full_name: 'Nanda Newcomer', phone: nPhone, password: 'secret123', agency_name: 'N Bureau', community_ids: [COMM_A], state_id: SK,
  });
  check('agent N signup 201', 201, signupN.status);
  const N = signupN.body?.token;
  const N_ID = signupN.body?.agent?.id;
  const N_CODE = signupN.body?.agent?.agent_code;
  check('N is active, not approved', 'active|false', `${signupN.body?.agent?.status}|${signupN.body?.agent?.approved}`);
  check('N can set their city', 200, (await api('PATCH', '/api/my/account', N, { city: 'Mysuru' })).status);
  const nCodes = await api('GET', '/api/my/gift-codes', N);
  check('gift codes 200', 200, nCodes.status);
  check('… 10 unused of 10', '10|0|10', `${nCodes.body?.unused}|${nCodes.body?.used}|${nCodes.body?.total}`);
  assertTrue('… codes look like WB-XXXXXX (no 0/O/1/I)', nCodes.body?.gift_codes?.every((g) => /^WB-[2-9A-HJ-NP-Z]{6}$/.test(g.code)));
  assertTrue('… the share text names the code and the agent code', nCodes.body?.gift_codes?.[0]?.share_text?.includes(nCodes.body?.gift_codes?.[0]?.code) && nCodes.body?.gift_codes?.[0]?.share_text?.includes(N_CODE));
  const giftQueue = (nCodes.body?.gift_codes ?? []).map((g) => g.code);
  check('/auth/me agrees', 10, (await api('GET', '/api/auth/me', N)).body?.agent?.gift_codes?.unused);

  // Not approved: only own work. A's new bride is visible to C (approved), not to N.
  const elsewhere = await apiForm('POST', '/api/profiles', A, {
    full_name: 'Elsewhere Bride', gender: 'bride', dob: '1997-05-05', community_id: COMM_A, status: 'active',
  }, [{ buffer: TINY_JPEG, name: 'e.jpg', type: 'image/jpeg' }]);
  const EB = elsewhere.body?.profile?.id;
  check('A uploads a bride in community A 201', 201, elsewhere.status);
  check('approved C sees it', 200, (await api('GET', `/api/profiles/${EB}`, C)).status);
  check('not-approved N does not', 404, (await api('GET', `/api/profiles/${EB}`, N)).status);
  check('… nor in the list', 0, (await api('GET', '/api/profiles?q=Elsewhere', N)).body?.profiles?.length);
  check('… nor its photo', 404, (await raw(`${BASE}/api/photos/${elsewhere.body?.profile?.photos?.[0]?.id}`, { token: N })).status);
  check('… nor a contact request', 404, (await api('POST', `/api/profiles/${EB}/contact-request`, N, {})).status);
  const nOwn = await apiForm('POST', '/api/profiles', N, { full_name: 'N Own Groom', gender: 'groom', dob: '1993-03-03', community_id: COMM_A, status: 'active' });
  check('N uploads their own 201', 201, nOwn.status);
  check('… and sees it', 1, (await api('GET', '/api/profiles?mine=true', N)).body?.profiles?.length);

  // A guest fills in everything first (with a native place), then looks for an agent.
  const g1Phone = randomPhone('6');
  const g1 = await signupCustomer({ full_name: 'Gift One', phone: g1Phone });
  const G1 = g1.body?.token;
  check('guest G1 201', 'guest', g1.body?.customer?.status);
  check('no profile → no recommendations', 0, (await api('GET', '/api/customer/agents/recommended', G1)).body?.agents?.length);
  const g1p = await apiForm('POST', '/api/customer/my-profiles', G1, {
    full_name: 'Gift One Groom', gender: 'groom', dob: '1993-09-09', community_id: COMM_A, city: 'Mysuru', state: 'Karnataka', father_name: 'Gift Father',
  }, [{ buffer: TINY_JPEG, name: 'g.jpg', type: 'image/jpeg' }]);
  check('a guest registers the whole profile 201', 201, g1p.status);
  const G1P = g1p.body?.profile?.id;
  const rec1 = await api('GET', '/api/customer/agents/recommended', G1);
  check('recommended 200', 200, rec1.status);
  check('… based on my community', COMM_A, rec1.body?.based_on?.community?.id);
  check('… and my native place', 'Mysuru|Karnataka', `${rec1.body?.based_on?.city}|${rec1.body?.based_on?.state}`);
  assertTrue('… only agents serving my community', rec1.body?.agents?.length > 0 && rec1.body.agents.every((a) => a.communities.some((c) => c.id === COMM_A)));
  assertTrue('… each with live_clients and a match', rec1.body?.agents?.every((a) => typeof a.live_clients === 'number' && ['city', 'state', 'community'].includes(a.match)));
  check('… never a not-approved agent', false, rec1.body?.agents?.some((a) => a.id === N_ID));
  check('the directory skips N too', false, (await api('GET', '/api/customer/agents', G1)).body?.agents?.some((a) => a.id === N_ID));
  assertTrue('directory rows carry live_clients', (await api('GET', '/api/customer/agents', G1)).body?.agents?.every((a) => typeof a.live_clients === 'number'));

  // Preview: before / after an accepted interest.
  check('hide my name 200', 200, (await api('PATCH', `/api/customer/my-profiles/${G1P}`, G1, { hidden_fields: ['name'] })).status);
  const pvBefore = (await api('GET', `/api/customer/my-profiles/${G1P}/preview`, G1)).body?.profile;
  check('preview (before) masks the name', `Profile ${G1P}`, pvBefore?.full_name);
  check('… lists it as masked', true, pvBefore?.masked_fields?.includes('name'));
  check('… no on-request fields', false, 'father_name' in (pvBefore ?? {}));
  check('… no ID, not mine, flagged preview', 'false|false|true', `${'profile_code' in (pvBefore ?? {})}|${pvBefore?.is_mine}|${pvBefore?.preview}`);
  check('… contact_access none', 'none', pvBefore?.contact_access);
  const pvAfter = (await api('GET', `/api/customer/my-profiles/${G1P}/preview?as=after`, G1)).body?.profile;
  check('preview (after) shows the name', 'Gift One Groom', pvAfter?.full_name);
  check('… and the on-request fields', 'Gift Father|Mysuru', `${pvAfter?.father_name}|${pvAfter?.city}`);
  check('… as an accepted interest', 'granted|accepted', `${pvAfter?.contact_access}|${pvAfter?.interest?.status}`);
  check('… still no ID', false, 'profile_code' in (pvAfter ?? {}));
  check('bad preview mode 400', 400, (await api('GET', `/api/customer/my-profiles/${G1P}/preview?as=sideways`, G1)).status);
  check('someone else\'s profile 404', 404, (await api('GET', `/api/customer/my-profiles/${G1P}/preview`, K1)).status);
  check('show my name again', 200, (await api('PATCH', `/api/customer/my-profiles/${G1P}`, G1, { hidden_fields: [] })).status);

  // Redeem N's code: linked to N, approved, live, free.
  check('a wrong code 404', 'gift_code_not_found', (await api('POST', `/api/customer/my-profiles/${G1P}/gift-code`, G1, { code: 'WB-222222' })).body?.error);
  check('garbage 404', 'gift_code_not_found', (await api('POST', `/api/customer/my-profiles/${G1P}/gift-code`, G1, { code: 'hello' })).body?.error);
  check('no code 400', 400, (await api('POST', `/api/customer/my-profiles/${G1P}/gift-code`, G1, {})).status);
  const code1 = giftQueue.shift();
  const typed = code1.slice(3).toLowerCase().split('').join(' '); // "k 7 m 2 q x": case, spaces, no prefix
  const red1 = await api('POST', `/api/customer/my-profiles/${G1P}/gift-code`, G1, { code: typed });
  check('redeem 200 (any case, spaces, no prefix)', 200, red1.status);
  check('… linked to N', N_ID, red1.body?.customer?.agent?.id);
  check('… approved at once', 'active', red1.body?.customer?.status);
  check('… full access', 'full', red1.body?.customer?.access);
  check('… live', 'live|active', `${red1.body?.profile?.visibility}|${red1.body?.profile?.status}`);
  check('… paid by gift code', 'true|gift', `${red1.body?.profile?.paid}|${red1.body?.profile?.paid_via}`);
  assertTrue('… the ID comes from N', new RegExp(`^GN-${N_CODE}-[A-Z]\\d{3}$`).test(red1.body?.profile?.profile_code || ''), `got ${red1.body?.profile?.profile_code}`);
  check('… N\'s directory card shows 1 client', 1, red1.body?.customer?.agent?.live_clients);
  check('a paid profile needs no code 409', 'already_paid', (await api('POST', `/api/customer/my-profiles/${G1P}/gift-code`, G1, { code: code1 })).body?.error);
  const nAfter1 = await api('GET', '/api/my/gift-codes', N);
  check('N: 9 unused, 1 used', '9|1', `${nAfter1.body?.unused}|${nAfter1.body?.used}`);
  const usedRow = nAfter1.body?.gift_codes?.find((g) => g.code === code1);
  check('… the used one names the customer', 'used|Gift One', `${usedRow?.status}|${usedRow?.customer?.full_name}`);
  check('N\'s client list has G1 active', 'active', (await api('GET', '/api/clients', N)).body?.clients?.find((c) => c.phone === g1Phone)?.status);
  check('… the client row says gift', 'gift', (await api('GET', '/api/clients', N)).body?.clients?.find((c) => c.phone === g1Phone)?.profiles?.[0]?.paid_via);
  check('N: 1 live client, still not approved', '1|false', await api('GET', '/api/auth/me', N).then((r) => `${r.body?.agent?.live_clients}|${r.body?.agent?.approved}`));
  assertTrue('N is told the code was used', (await api('GET', '/api/notifications', N)).body?.items?.some((i) => i.type === 'gift_code_used' && i.body.includes(code1)));
  const g1Notes = (await api('GET', '/api/customer/notifications', G1)).body?.items;
  assertTrue('G1 sees "Gift code applied", never ₹0', g1Notes?.some((i) => i.title === 'Gift code applied') && !JSON.stringify(g1Notes).includes('₹0'));

  // A not-approved agent follows their own clients' interests.
  check('G1 is interested in A\'s bride', 201, (await api('POST', `/api/customer/profiles/${EB}/interest`, G1, {})).status);
  check('… now N may open that profile', 200, (await api('GET', `/api/profiles/${EB}`, N)).status);
  check('… and A sees G1\'s profile (who is asking)', 200, (await api('GET', `/api/profiles/${G1P}`, A)).status);

  // An active customer of another agent cannot use N's code; their own agent applies one.
  const h2Phone = randomPhone('7');
  const h2 = await signupCustomer({ full_name: 'Hari Two', phone: h2Phone, agent_phone: cPhone });
  const H2 = h2.body?.token;
  const H2_ID = h2.body?.customer?.id;
  check('C approves H2', 200, (await api('POST', `/api/clients/${H2_ID}/approve`, C)).status);
  const h2p = await apiForm('POST', '/api/customer/my-profiles', H2, { full_name: 'Hari Two Bride', gender: 'bride', dob: '1998-08-08', community_id: COMM_A });
  const H2P = h2p.body?.profile?.id;
  check('another agent\'s code 409', 'gift_code_other_agent', (await api('POST', `/api/customer/my-profiles/${H2P}/gift-code`, H2, { code: giftQueue[0] })).body?.error);
  check('a code that is not C\'s 404', 'gift_code_not_found', (await api('POST', `/api/clients/${H2_ID}/profiles/${H2P}/gift-code`, C, { code: giftQueue[0] })).body?.error);
  check('B cannot touch C\'s client', 403, (await api('POST', `/api/clients/${H2_ID}/profiles/${H2P}/gift-code`, B, {})).status);
  const cGift = await api('POST', `/api/clients/${H2_ID}/profiles/${H2P}/gift-code`, C, {});
  check('C applies one of their codes 200', 200, cGift.status);
  check('… the profile is paid by gift', 'gift', cGift.body?.client?.profiles?.[0]?.paid_via);
  check('… and live', 'live', cGift.body?.client?.profiles?.[0]?.visibility);
  check('… twice 409 already_paid', 'already_paid', (await api('POST', `/api/clients/${H2_ID}/profiles/${H2P}/gift-code`, C, {})).body?.error);
  check('C has 9 left', 9, (await api('GET', '/api/my/gift-codes', C)).body?.unused);

  // A pending customer of B switches to N by redeeming N's code.
  const h3Phone = randomPhone('8');
  const h3 = await signupCustomer({ full_name: 'Hema Three', phone: h3Phone, agent_phone: bPhone });
  const H3 = h3.body?.token;
  check('H3 pending with B', 'pending', h3.body?.customer?.status);
  const h3p = await apiForm('POST', '/api/customer/my-profiles', H3, { full_name: 'Hema Three Bride', gender: 'bride', dob: '1998-01-01', community_id: COMM_A });
  check('a used code 409', 'gift_code_used', (await api('POST', `/api/customer/my-profiles/${h3p.body?.profile?.id}/gift-code`, H3, { code: code1 })).body?.error);
  check('… and H3 stays with B', bPhone, (await api('GET', '/api/customer/auth/me', H3)).body?.customer?.agent?.phone);
  const red3 = await api('POST', `/api/customer/my-profiles/${h3p.body?.profile?.id}/gift-code`, H3, { code: giftQueue.shift() });
  check('a pending customer moves to the code\'s agent', `${N_ID}|active`, `${red3.body?.customer?.agent?.id}|${red3.body?.customer?.status}`);
  check('B no longer lists H3', 0, (await api('GET', `/api/clients?q=${h3Phone}`, B)).body?.clients?.length);

  // Eight more families → N's ten → approved automatically.
  let lastRedeem = null;
  for (let i = 0; i < 8; i++) {
    const ph = randomPhone('6');
    const cu = await signupCustomer({ full_name: `Batch ${i}`, phone: ph });
    const pr = await apiForm('POST', '/api/customer/my-profiles', cu.body?.token, { full_name: `Batch Bride ${i}`, gender: 'bride', dob: '1998-02-02', community_id: COMM_A });
    lastRedeem = await api('POST', `/api/customer/my-profiles/${pr.body?.profile?.id}/gift-code`, cu.body?.token, { code: giftQueue.shift() });
    if (i === 6) check('9 live clients: not approved yet', '9|false', await api('GET', '/api/auth/me', N).then((r) => `${r.body?.agent?.live_clients}|${r.body?.agent?.approved}`));
  }
  check('the tenth redeem 200', 200, lastRedeem?.status);
  const nMe = (await api('GET', '/api/auth/me', N)).body?.agent;
  check('10 live clients → approved automatically', '10|true', `${nMe?.live_clients}|${nMe?.approved}`);
  assertTrue('… stamped now', nMe?.approved_at && Date.now() - Date.parse(nMe.approved_at) < 120000);
  check('… all ten codes used', '0|10', `${nMe?.gift_codes?.unused}|${nMe?.gift_codes?.used}`);
  check('N now sees A\'s bride', 200, (await api('GET', `/api/profiles/${EB}`, N)).status);
  assertTrue('… and in the list', (await api('GET', '/api/profiles?q=Elsewhere', N)).body?.profiles?.some((p) => p.id === EB));
  assertTrue('N is told', (await api('GET', '/api/notifications', N)).body?.items?.some((i) => i.type === 'agent_approved'));
  const dirN = (await api('GET', '/api/customer/agents', G1)).body?.agents?.find((a) => a.id === N_ID);
  check('N is in the directory with 10 clients', 10, dirN?.live_clients);
  const g2 = await signupCustomer({ full_name: 'Gift Two', phone: randomPhone('6') });
  await apiForm('POST', '/api/customer/my-profiles', g2.body?.token, { full_name: 'Gift Two Groom', gender: 'groom', dob: '1992-02-02', community_id: COMM_A, city: ' mysuru ', state: 'Karnataka' });
  const rec2 = (await api('GET', '/api/customer/agents/recommended', g2.body?.token)).body?.agents;
  check('recommended: N as a same-city match', 'city', rec2?.find((a) => a.id === N_ID)?.match);
  const firstOther = rec2?.findIndex((a) => a.match !== 'city') ?? -1;
  assertTrue('… same city first, then state, then the rest', rec2?.every((a, i) => i === 0 || ['city', 'state', 'community'].indexOf(rec2[i - 1].match) <= ['city', 'state', 'community'].indexOf(a.match)) && (firstOther === -1 || rec2.findIndex((a) => a.id === N_ID) < firstOther));
  const admRow = (await api('GET', `/api/admin/agents?q=${nPhone}`, ADMIN)).body?.agents?.[0];
  check('admin row: approved, 10 clients, 0 codes left', 'true|10|0', `${admRow?.approved}|${admRow?.live_clients}|${admRow?.gift_codes_unused}`);
  check('?approved=true lists N', true, (await api('GET', '/api/admin/agents?approved=true', ADMIN)).body?.agents?.some((a) => a.id === N_ID));
  check('?approved=false does not', false, (await api('GET', '/api/admin/agents?approved=false', ADMIN)).body?.agents?.some((a) => a.id === N_ID));
  assertTrue('stats count not-approved agents', typeof (await api('GET', '/api/admin/stats', ADMIN)).body?.stats?.unapproved_agents === 'number');
  check('already approved 409', 'already_approved', (await api('POST', `/api/admin/agents/${N_ID}/approve`, ADMIN)).body?.error);

  // Once approved, always approved; out of codes → the admin adds more.
  check('N hides one client profile', 200, (await api('PATCH', `/api/profiles/${G1P}`, N, { status: 'hidden' })).status);
  check('… 9 live, still approved', '9|true', await api('GET', '/api/auth/me', N).then((r) => `${r.body?.agent?.live_clients}|${r.body?.agent?.approved}`));
  const h11 = await signupCustomer({ full_name: 'Late Client', phone: randomPhone('7'), agent_phone: nPhone });
  const H11_ID = h11.body?.customer?.id;
  const h11p = await apiForm('POST', '/api/customer/my-profiles', h11.body?.token, { full_name: 'Late Bride', gender: 'bride', dob: '1999-09-09', community_id: COMM_A });
  check('no codes left 409', 'no_gift_codes', (await api('POST', `/api/clients/${H11_ID}/profiles/${h11p.body?.profile?.id}/gift-code`, N, {})).body?.error);
  check('only admins add codes', 403, (await api('POST', `/api/admin/agents/${N_ID}/gift-codes`, N, { count: 5 })).status);
  check('count 0 400', 400, (await api('POST', `/api/admin/agents/${N_ID}/gift-codes`, ADMIN, { count: 0 })).status);
  const more = await api('POST', `/api/admin/agents/${N_ID}/gift-codes`, ADMIN, { count: 5 });
  check('admin adds 5 → 201', '201|5', `${more.status}|${more.body?.gift_codes?.unused}`);
  check('N applies one for the pending client', 'live', (await api('POST', `/api/clients/${H11_ID}/profiles/${h11p.body?.profile?.id}/gift-code`, N, {})).body?.client?.profiles?.[0]?.visibility);

  // Wrong codes are rate-limited per customer.
  const z = await signupCustomer({ full_name: 'Guessing Guest', phone: randomPhone('6') });
  const zp = await apiForm('POST', '/api/customer/my-profiles', z.body?.token, { full_name: 'Guess Groom', gender: 'groom', dob: '1990-01-01', community_id: COMM_A });
  for (let i = 0; i < 10; i++) await api('POST', `/api/customer/my-profiles/${zp.body?.profile?.id}/gift-code`, z.body?.token, { code: 'WB-ZZZZZZ' });
  check('the 11th wrong code 429', 'too_many_attempts', (await api('POST', `/api/customer/my-profiles/${zp.body?.profile?.id}/gift-code`, z.body?.token, { code: 'WB-ZZZZZZ' })).body?.error);

  }
  {
    step('48. Customer passwords, OTP password reset for customers and agents (SPEC §9.24 C / D)');
    const otherCode = (send) => (codeFrom(send) === '000000' ? '111111' : '000000');

    // ---- create account: OTP once (purpose signup), then a password
    const cPhone = randomPhone('8');
    const sSend = await api('POST', '/api/customer/auth/otp/send', null, { phone: cPhone, purpose: 'signup' });
    check('signup OTP send 200', 200, sSend.status);
    check('an unknown purpose 400', 400, (await api('POST', '/api/customer/auth/otp/send', null, { phone: cPhone, purpose: 'hack' })).status);
    const sVer = await api('POST', '/api/customer/auth/otp/verify', null, { phone: cPhone, code: codeFrom(sSend), purpose: 'signup' });
    assertTrue('signup verify → a verification token, no session', sVer.body?.verification_token && !sVer.body?.token);
    const signupBody = { full_name: 'Pass Word', phone: cPhone, phone_verification_token: sVer.body?.verification_token, accepted_terms: true };
    check('a 5-character password 400', 400, (await api('POST', '/api/customer/auth/signup', null, { ...signupBody, password: '12345' })).status);
    const sUp = await api('POST', '/api/customer/auth/signup', null, { ...signupBody, password: 'secret12' });
    check('signup with a password 201', 201, sUp.status);
    check('… has_password', true, sUp.body?.customer?.has_password);
    const C_ID = sUp.body?.customer?.id;
    check('signup OTP for a registered number 409 before any SMS', 'phone_taken', (await api('POST', '/api/customer/auth/otp/send', null, { phone: cPhone, purpose: 'signup' })).body?.error);
    check('… and its verify 409 too', 'phone_taken', (await api('POST', '/api/customer/auth/otp/verify', null, { phone: cPhone, code: '123456', purpose: 'signup' })).body?.error);

    // ---- log in with mobile + password
    const li = await api('POST', '/api/customer/auth/login', null, { phone: `+91 ${cPhone}`, password: 'secret12' });
    check('login with the password 200 (+91 accepted)', 200, li.status);
    check('… the same customer, has_password', `${C_ID}|true`, `${li.body?.customer?.id}|${li.body?.customer?.has_password}`);
    const CT = li.body?.token;
    check('… the token opens /me', C_ID, (await api('GET', '/api/customer/auth/me', CT)).body?.customer?.id);
    check('… but not agent routes', 401, (await api('GET', '/api/profiles', CT)).status);
    check('a wrong password 401', 'bad_credentials', (await api('POST', '/api/customer/auth/login', null, { phone: cPhone, password: 'nope123' })).body?.error);
    check('an unknown number 401 (same answer)', 'bad_credentials', (await api('POST', '/api/customer/auth/login', null, { phone: randomPhone('8'), password: 'secret12' })).body?.error);
    check('no password 400', 400, (await api('POST', '/api/customer/auth/login', null, { phone: cPhone })).status);
    check('an agent password does not open a customer account', 401, (await api('POST', '/api/customer/auth/login', null, { phone: ADMIN_PHONE, password: ADMIN_PASS })).status);

    step('48b. Customer change password and Forgot password? by OTP (SPEC §9.24 C)');
    // ---- change password (More → Change password)
    check('change password needs a customer token', 401, (await api('POST', '/api/customer/auth/change-password', null, { current_password: 'secret12', new_password: 'newpass1' })).status);
    check('… an agent token is refused', 401, (await api('POST', '/api/customer/auth/change-password', ADMIN, { current_password: 'secret12', new_password: 'newpass1' })).status);
    check('a wrong current password 401', 'bad_credentials', (await api('POST', '/api/customer/auth/change-password', CT, { current_password: 'wrong12', new_password: 'newpass1' })).body?.error);
    check('… no current password 400', 400, (await api('POST', '/api/customer/auth/change-password', CT, { new_password: 'newpass1' })).status);
    check('… a too-short new one 400', 400, (await api('POST', '/api/customer/auth/change-password', CT, { current_password: 'secret12', new_password: 'abc' })).status);
    check('change password 200', true, (await api('POST', '/api/customer/auth/change-password', CT, { current_password: 'secret12', new_password: 'newpass1' })).body?.ok);
    check('the old password stops working', 401, (await api('POST', '/api/customer/auth/login', null, { phone: cPhone, password: 'secret12' })).status);
    check('the new one works', 200, (await api('POST', '/api/customer/auth/login', null, { phone: cPhone, password: 'newpass1' })).status);

    // ---- forgot password: OTP (purpose reset) → new password → logged in
    check('reset OTP for an unknown number 404 before any SMS', 'account_not_found', (await api('POST', '/api/customer/auth/otp/send', null, { phone: randomPhone('8'), purpose: 'reset' })).body?.error);
    check('… its verify 404 too', 'account_not_found', (await api('POST', '/api/customer/auth/otp/verify', null, { phone: randomPhone('8'), code: '123456', purpose: 'reset' })).body?.error);
    const rSend = await api('POST', '/api/customer/auth/otp/send', null, { phone: cPhone, purpose: 'reset' });
    check('reset OTP send 200', 200, rSend.status);
    check('a second code within 30 s 429', 'otp_cooldown', (await api('POST', '/api/customer/auth/otp/send', null, { phone: cPhone, purpose: 'reset' })).body?.error);
    check('a signup token cannot reset a password', 'phone_not_verified', (await api('POST', '/api/customer/auth/reset-password', null, { phone: cPhone, phone_verification_token: sVer.body?.verification_token, new_password: 'hacked1' })).body?.error);
    check('a reset code is not a signup code', 'phone_taken', (await api('POST', '/api/customer/auth/otp/verify', null, { phone: cPhone, code: codeFrom(rSend), purpose: 'signup' })).body?.error);
    check('a wrong reset code 400', 'invalid_otp', (await api('POST', '/api/customer/auth/otp/verify', null, { phone: cPhone, code: otherCode(rSend), purpose: 'reset' })).body?.error);
    const rVer = await api('POST', '/api/customer/auth/otp/verify', null, { phone: cPhone, code: codeFrom(rSend), purpose: 'reset' });
    assertTrue('reset verify → a verification token, no session', rVer.body?.verification_token && !rVer.body?.token);
    check('… the code is single-use', 'otp_expired', (await api('POST', '/api/customer/auth/otp/verify', null, { phone: cPhone, code: codeFrom(rSend), purpose: 'reset' })).body?.error);
    check('… the token is for that number only', 'phone_not_verified', (await api('POST', '/api/customer/auth/reset-password', null, { phone: randomPhone('8'), phone_verification_token: rVer.body?.verification_token, new_password: 'resetpw1' })).body?.error);
    check('… not for agents', 'phone_not_verified', (await api('POST', '/api/auth/reset-password', null, { phone: cPhone, phone_verification_token: rVer.body?.verification_token, new_password: 'resetpw1' })).body?.error);
    check('… a too-short new password 400', 400, (await api('POST', '/api/customer/auth/reset-password', null, { phone: cPhone, phone_verification_token: rVer.body?.verification_token, new_password: '123' })).status);
    const rSet = await api('POST', '/api/customer/auth/reset-password', null, { phone: cPhone, phone_verification_token: rVer.body?.verification_token, new_password: 'resetpw1' });
    check('reset-password 200, logged in as that customer', `200|${C_ID}`, `${rSet.status}|${rSet.body?.customer?.id}`);
    check('… the session works', 200, (await api('GET', '/api/customer/auth/me', rSet.body?.token)).status);
    check('… the new password works', 200, (await api('POST', '/api/customer/auth/login', null, { phone: cPhone, password: 'resetpw1' })).status);
    check('… the previous one does not', 401, (await api('POST', '/api/customer/auth/login', null, { phone: cPhone, password: 'newpass1' })).status);

    step('48c. Accounts without a password; agents’ Forgot password? by OTP (SPEC §9.24 C / D)');
    // ---- an account without a password (web form, apps before 3.5.0)
    const old = await signupCustomer({ full_name: 'Old App', phone: randomPhone('9') });
    check('an old-app signup has no password', '201|false', `${old.status}|${old.body?.customer?.has_password}`);
    const oldPhone = old.body?.customer?.phone;
    check('its login 409 password_not_set', 'password_not_set', (await api('POST', '/api/customer/auth/login', null, { phone: oldPhone, password: 'anything' })).body?.error);
    check('it may set one without a current password', true, (await api('POST', '/api/customer/auth/change-password', old.body?.token, { new_password: 'first12' })).body?.ok);
    check('… then has_password', true, (await api('GET', '/api/customer/auth/me', old.body?.token)).body?.customer?.has_password);
    check('… and logs in with it', 200, (await api('POST', '/api/customer/auth/login', null, { phone: oldPhone, password: 'first12' })).status);
    // (The OTP login of apps before 3.5.0 — no purpose — is what customerOtp() does in steps 28+.)

    // ---- agents: Forgot password? by OTP (purpose reset)
    const raPhone = randomPhone('9');
    const ra = await signupAgent({ full_name: 'Reset Agent', phone: raPhone, password: 'agentpw1', community_ids: [COMM_A], accepted_terms: true });
    check('agent signed up', 201, ra.status);
    check('agent reset OTP for an unknown number 404', 'account_not_found', (await api('POST', '/api/auth/otp/send', null, { phone: randomPhone('9'), purpose: 'reset' })).body?.error);
    check('… the signup OTP still refuses a registered number', 'phone_taken', (await api('POST', '/api/auth/otp/send', null, { phone: raPhone })).body?.error);
    check('the old admin request is still filed', true, (await api('POST', '/api/auth/forgot-password', null, { phone: raPhone })).body?.ok);
    const pendingReq = (await api('GET', '/api/admin/password-resets?status=pending', ADMIN)).body?.password_resets?.find((r) => r.agent_phone === raPhone);
    assertTrue('… the admin sees it pending', pendingReq);
    const aSend = await api('POST', '/api/auth/otp/send', null, { phone: raPhone, purpose: 'reset' });
    check('agent reset OTP send 200', 200, aSend.status);
    check('a wrong code 400', 'invalid_otp', (await api('POST', '/api/auth/otp/verify', null, { phone: raPhone, code: otherCode(aSend), purpose: 'reset' })).body?.error);
    const aVer = await api('POST', '/api/auth/otp/verify', null, { phone: raPhone, code: codeFrom(aSend), purpose: 'reset' });
    assertTrue('agent reset verify → a verification token', aVer.body?.verification_token);
    check('… not usable for a customer reset', 'phone_not_verified', (await api('POST', '/api/customer/auth/reset-password', null, { phone: raPhone, phone_verification_token: aVer.body?.verification_token, new_password: 'agentpw2' })).body?.error);
    check('… nor for an agent signup', 'phone_not_verified', (await api('POST', '/api/auth/signup', null, { full_name: 'Dup', phone: raPhone, password: 'agentpw2', community_ids: [COMM_A], phone_verification_token: aVer.body?.verification_token })).body?.error);
    const aSet = await api('POST', '/api/auth/reset-password', null, { phone: raPhone, phone_verification_token: aVer.body?.verification_token, new_password: 'agentpw2' });
    check('agent reset-password 200, logged in as that agent', `200|${ra.body?.agent?.id}`, `${aSet.status}|${aSet.body?.agent?.id}`);
    check('… must_change_password false', false, aSet.body?.agent?.must_change_password);
    check('… the session works', 200, (await api('GET', '/api/auth/me', aSet.body?.token)).status);
    check('… the new password logs in', 200, (await api('POST', '/api/auth/login', null, { phone: raPhone, password: 'agentpw2' })).status);
    check('… the old one does not', 401, (await api('POST', '/api/auth/login', null, { phone: raPhone, password: 'agentpw1' })).status);
    check('… the pending admin request is closed', 'approved', (await api('GET', '/api/admin/password-resets', ADMIN)).body?.password_resets?.find((r) => r.id === pendingReq?.id)?.status);
    check('a temporary password still forces a change after an OTP reset', true, await (async () => {
      await api('POST', `/api/admin/agents/${ra.body?.agent?.id}/reset-password`, ADMIN, { temporary_password: 'temp1234' });
      const t = await api('POST', '/api/auth/login', null, { phone: raPhone, password: 'temp1234' });
      return t.body?.agent?.must_change_password === true;
    })());
  }
  // ---------------------------------------------------------------- professions under headings
  step('49. Professions under headings (SPEC §9.25 B): masters, label, heading filter, admin, web form');
  {
    const ms = (await api('GET', '/api/masters')).body;
    const groups = ms.profession_groups ?? [];
    assertTrue('masters have profession_groups (≥ 12 headings)', groups.length >= 12, `got ${groups.length}`);
    check('… IT & Software first', 'IT & Software', groups[0]?.name);
    assertTrue('… Not Working / Others among them', groups.some((g) => g.name === 'Not Working / Others'));
    const groupIds = new Set(groups.map((g) => g.id));
    check('every profession sits under a listed heading', 0, ms.professions.filter((p) => !groupIds.has(p.group_id)).length);
    const order = groups.map((g) => g.id);
    assertTrue('professions come heading by heading', ms.professions.every((p, i, a) => i === 0 || order.indexOf(a[i - 1].group_id) <= order.indexOf(p.group_id)));
    const nameOf = Object.fromEntries(groups.map((g) => [g.id, g.name]));
    const profRow = ms.professions.find((p) => p.id === PROF);
    const PROF_GROUP = profRow?.group_id;
    const label = `${nameOf[PROF_GROUP]} › ${profRow?.name}`;
    const otherGroup = groups.find((g) => g.id !== PROF_GROUP && ms.professions.some((p) => p.group_id === g.id));
    const otherProf = ms.professions.find((p) => p.group_id === otherGroup?.id);

    // The profile's profession carries its heading and the label.
    const pv = (await api('GET', `/api/profiles/${SECRET_ID}`, W2)).body?.profile;
    check('profile.profession.name is the profession alone', profRow?.name, pv?.profession?.name);
    check('… group is the heading', `${PROF_GROUP}|${nameOf[PROF_GROUP]}`, `${pv?.profession?.group?.id}|${pv?.profession?.group?.name}`);
    check('… label = "Heading › Profession"', label, pv?.profession?.label);

    // Filters: a heading = every profession under it; with profession_id = any of.
    check('a heading filter finds it', true, await finds(W2, `profession_group_id=${PROF_GROUP}`));
    check('… another heading does not', false, await finds(W2, `profession_group_id=${otherGroup?.id}`));
    check('… a profession of another heading does not', false, await finds(W2, `profession_id=${otherProf?.id}`));
    check('heading OR profession: its heading + another profession', true, await finds(W2, `profession_id=${otherProf?.id}&profession_group_id=${PROF_GROUP}`));
    check('… its profession + another heading', true, await finds(W2, `profession_id=${PROF}&profession_group_id=${otherGroup?.id}`));
    check('a junk heading id is ignored, like every id filter', 200, (await api('GET', '/api/profiles?profession_group_id=abc', W2)).status);

    // The heading is part of the profession detail (SPEC §9.18 D).
    const withJob = [...HIDE, 'profession'];
    check('the family hides the profession', 200, (await api('PATCH', `/api/profiles/${SECRET_ID}`, W1, { hidden_fields: withJob })).status);
    check('… then a heading filter no longer matches for others', false, await finds(W2, `profession_group_id=${PROF_GROUP}`));
    // (W2 holds an approved contact request from step 44, so it may read it; a share never does.)
    const hiddenShare = await api('POST', `/api/profiles/${SECRET_ID}/share`, W1, { method: 'link' });
    assertTrue('… nor does a share print it', hiddenShare.status === 200 && !hiddenShare.body?.summary?.includes(profRow?.name), hiddenShare.body?.summary);
    check('… the uploader still finds it by heading', true, await finds(W1, `profession_group_id=${PROF_GROUP}`));
    check('… restored', 200, (await api('PATCH', `/api/profiles/${SECRET_ID}`, W1, { hidden_fields: HIDE })).status);

    // Shares, the public page and the guest card print the label.
    const sh = await api('POST', `/api/profiles/${SECRET_ID}/share`, W1, { method: 'link' });
    assertTrue('the share summary has "Heading › Profession"', sh.body?.summary?.includes(label), sh.body?.summary);
    const pg = await raw(sh.body?.share_url);
    assertTrue('… so does the public page', pg.text.includes(`${nameOf[PROF_GROUP].replace(/&/g, '&amp;')} › ${profRow?.name}`));

    // Admin: headings are a master; a profession needs one and can move.
    const gName = `Test Heading ${Date.now() % 100000}`;
    const g1 = await api('POST', '/api/admin/masters/profession_groups', ADMIN, { name: gName });
    check('admin adds a heading 201', 201, g1.status);
    check('… a duplicate heading 409', 409, (await api('POST', '/api/admin/masters/profession_groups', ADMIN, { name: gName })).status);
    check('… renamed', `${gName} B`, (await api('PATCH', `/api/admin/masters/profession_groups/${g1.body?.row?.id}`, ADMIN, { name: `${gName} B` })).body?.row?.name);
    const pName = `Test Profession ${Date.now() % 100000}`;
    const noGroup = await api('POST', '/api/admin/masters/professions', ADMIN, { name: pName });
    check('a profession without a heading 400', 400, noGroup.status);
    check('… a profession under an unknown heading 400', 400, (await api('POST', '/api/admin/masters/professions', ADMIN, { name: pName, group_id: 999999 })).status);
    const p1 = await api('POST', '/api/admin/masters/professions', ADMIN, { name: pName, group_id: g1.body?.row?.id });
    check('a profession under the new heading 201', `201|${g1.body?.row?.id}`, `${p1.status}|${p1.body?.row?.group_id}`);
    check('… moved to another heading', PROF_GROUP, (await api('PATCH', `/api/admin/masters/professions/${p1.body?.row?.id}`, ADMIN, { group_id: PROF_GROUP })).body?.row?.group_id);
    check('… not to an unknown one', 400, (await api('PATCH', `/api/admin/masters/professions/${p1.body?.row?.id}`, ADMIN, { group_id: 999999 })).status);
    check('… back under the test heading', g1.body?.row?.id, (await api('PATCH', `/api/admin/masters/professions/${p1.body?.row?.id}`, ADMIN, { group_id: g1.body?.row?.id })).body?.row?.group_id);
    const listed = async (token, qs = '') => (await api('GET', `/api/masters${qs}`, token)).body?.professions?.some((p) => p.id === p1.body?.row?.id);
    check('it is offered', true, await listed(null));
    check('switching the heading off hides its professions', 200, (await api('PATCH', `/api/admin/masters/profession_groups/${g1.body?.row?.id}`, ADMIN, { active: false })).status);
    check('… from the pickers', false, await listed(null));
    check('… but the admin editor still lists it', true, await listed(ADMIN, '?include_inactive=true'));
    check('an agent cannot add headings', 403, (await api('POST', '/api/admin/masters/profession_groups', W2, { name: 'Nope' })).status);

    // The registration web form groups them, headings as labels.
    const regForm = await raw((await api('GET', '/api/clients/registration-link', W1)).body?.url);
    assertTrue('the web form lists professions in <optgroup>s', regForm.text.includes(`<optgroup label="${nameOf[groups[0].id].replace(/&/g, '&amp;')}">`));
  }

  // ---------------------------------------------------------------- summary
  const total = pass + failures.length;
  console.log(`\n${bold(`====== ${pass}/${total} passed ======`)}`);
  if (failures.length) {
    console.log(red(`\n${failures.length} failing:`));
    for (const f of failures) console.log(red(`  - ${f}`));
    process.exit(1);
  }
  console.log(green('All business rules verified.\n'));
}

main().catch((e) => {
  console.error(red(`\nSmoke test crashed: ${e.stack || e.message}`));
  process.exit(1);
});
