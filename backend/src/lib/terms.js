// The Terms & Conditions of Wedbook (SPEC §9.25 D) — ONE text for both places
// it appears:
//   * the website's /terms page (routes/site.js), filled with the business
//     details from .env (SITE_*), and
//   * Wedbook-Terms-and-Conditions.pdf (docs/pdf/build-terms.mjs), where details
//     the owner has not given yet print as marked blanks.
// No config import here, so the PDF build runs without a .env.

export const TERMS_UPDATED = '18 December 2026';

const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

/**
 * The terms as HTML (h2 / h3 / p / ul). Every value in `v` is HTML that is
 * already escaped — a real value, a fallback phrase, or a blank marker.
 * @param {object} v
 * @param {string} v.business       who runs Wedbook (legal / trade name)
 * @param {string} [v.address]      registered address ('' = not given: the clause is left out)
 * @param {string} [v.email]        contact email ('' = left out)
 * @param {string} [v.phone]        contact phone ('' = left out)
 * @param {string} [v.grievance]    grievance officer's name ('' = left out)
 * @param {string} v.courts         where disputes go ("the courts at Bengaluru")
 * @param {number} v.fee            profile registration fee (INR)
 * @param {number} v.communityFee   one-time fee per extra community (INR)
 * @param {number} v.freeCommunities communities an agent gets free
 * @param {number} v.approvalClients live clients that make an agent approved
 * @param {number} v.giftCodes      free gift codes per agent
 * @param {number} v.accessDays     days an approval opens the on-request details
 * @param {string} [v.gateway]      payment gateway name ("PhonePe", SPEC §9.27); '' = direct UPI (§9.20)
 * @param {string} v.link           (path) → link HTML for the site's own pages
 */
export function termsHtml(v) {
  const L = v.link;
  const li = (label, value) => (value ? `<li><b>${label}:</b> ${value}</li>` : '');
  return `
<h2>1. About these terms</h2>
<p>Wedbook is operated by <b>${v.business}</b>${v.address ? `, ${v.address}` : ''} ("<b>we</b>", "<b>us</b>", "<b>our</b>"). These terms
apply to the <b>Wedbook Matrimony</b> app (for families), the <b>Wedbook Agent</b> app (for marriage bureau agents),
our website and the pages the apps create (shared profile links and registration forms) — together, the
"<b>Service</b>".</p>
<p>You accept these terms when you create an account (both apps ask you to tick a box) and whenever you use the
Service. If you do not agree, please do not use it. Our ${L('/privacy', 'Privacy Policy')},
${L('/pricing', 'Pricing')} and ${L('/refunds', 'Refund &amp; Cancellation Policy')} form part of these terms.</p>

<h2>2. Words we use</h2>
<ul>
  <li><b>Family</b> or <b>member</b> — a person who uses Wedbook Matrimony to find a life partner, for themselves or
  for a son, daughter or relative with their consent.</li>
  <li><b>Agent</b> — an independent marriage bureau or matchmaker who uses Wedbook Agent. Agents are not our
  employees or representatives.</li>
  <li><b>Admin</b> — a member of our team who runs the Service.</li>
  <li><b>Profile</b> — the matrimony details and photos of one person looking for a partner.</li>
  <li><b>Live profile</b> — a profile whose registration fee is paid (or covered by a gift code) and whose agent
  has approved the family; only live profiles are shown to others.</li>
  <li><b>On-request details</b> — contact phone numbers, parents' names, occupations and phone numbers, the contact
  person, native place, birth place, exact work place or place abroad, brothers and sisters, family details and
  property.</li>
  <li><b>Agent code</b> and <b>Profile ID</b> — the permanent codes we give every agent (for example KA1A) and
  every profile (for example GN-KA1A-A001).</li>
</ul>

<h2>3. What Wedbook is — and is not</h2>
<p>Wedbook is a technology platform that lets families find matrimony profiles through marriage bureau agents
known to them. We provide the apps, show profiles to the right people and record approvals; we do not arrange
marriages ourselves, we are not a dating service, and we are not a party to any proposal, meeting or marriage
between members.</p>
<p>Agents run their own businesses. Any fee an agent charges a family for the agent's own services, and any
agreement between them, is a matter between the agent and the family.</p>

<h2>4. Who may use the Service</h2>
<ul>
  <li>You must be at least 18 years old and able to enter into a binding contract under Indian law.</li>
  <li>A profile may only be created for a person of legal marriageable age under Indian law (21 for men, 18 for
  women) who is legally free to marry, by that person or by a parent, guardian or relative with their
  knowledge and consent.</li>
  <li>Agents must be genuine marriage bureaus or matchmakers acting lawfully.</li>
  <li>You may not use the Service if we have suspended or closed your account before, or if the law forbids it.</li>
</ul>

<h2>5. Your account</h2>
<h3>Families (Wedbook Matrimony)</h3>
<ul>
  <li>You create your account with your mobile number, which we verify with a one-time code sent by SMS, and a
  password. You then log in with your mobile number and password. If you forget the password, you can reset it
  with a new code sent to the same number.</li>
  <li>One mobile number is one account, and one account holds one profile.</li>
  <li>Until you choose an agent and publish, you are a <b>guest</b>: you may look at cards showing a photo, age,
  job, community and package, and fill in your own profile.</li>
</ul>
<h3>Agents (Wedbook Agent)</h3>
<ul>
  <li>You sign up with your name, your mobile number (verified by a one-time code), a password, your State, up to
  ${v.freeCommunities} communities and, if you have one, your bureau's name. Choosing your State gives you a
  permanent agent code.</li>
  <li>You can work from the first day, but until you have <b>${v.approvalClients} live clients</b> you see only your
  own clients and their profiles, and you are not listed to families. At ${v.approvalClients} live clients you
  become <b>approved</b> automatically (an admin may also approve you earlier). Approval does not lapse, but your
  account can still be suspended under section 14.</li>
</ul>
<h3>For everyone</h3>
<ul>
  <li>Keep your password and your phone safe and do not share one-time codes with anyone — our team will never
  ask for them. You are responsible for what is done with your account. Tell us at once if you think someone
  else has used it.</li>
  <li>An admin may set a temporary password for an agent on request; it must be changed at the next login.</li>
</ul>

<h2>6. Profiles and photos</h2>
<ul>
  <li>Everything in a profile must be true, current and not misleading — including age, marital status, education,
  job, income, community and horoscope details. Photos must be recent, of the person concerned, and yours to use
  (or used with the consent of the person who owns them).</li>
  <li>A profile can be entered in the Wedbook Matrimony app or through your agent's registration form. Your agent
  may correct or complete it for you, and is responsible for the changes they make.</li>
  <li>You keep ownership of your content. You allow us, for as long as the profile exists, to store it, show it to
  the people allowed to see it under section 7, resize and watermark photos, and create the masked shares
  described in section 7.</li>
  <li>A profile is shown to others only while it is live. An unpaid profile can be deleted by the family at any
  time; a paid profile is deleted only with the approval of its agent or an admin.</li>
  <li>The profile ID never changes, also when the family moves to another agent.</li>
</ul>

<h2>7. Who sees what</h2>
<ul>
  <li><b>Always shown</b> on a live profile: the main photo (watermarked), age and gender.</li>
  <li><b>Your choice:</b> families can switch off any other detail — name, date of birth, community, education,
  job, income, horoscope, extra photos and more. A switched-off detail is treated like an on-request detail.</li>
  <li><b>Communities:</b> a profile is always shown to its own community; the family may also show it to other
  chosen communities, or to all.</li>
  <li><b>On-request details</b> are shown to another family only after that family's interest has been accepted,
  and to another agent only after their contact request has been approved — by the profile's agent or an admin —
  and only for <b>${v.accessDays} days</b>. The approver or an admin may end this access earlier.</li>
  <li><b>Agents</b> see the profiles shown to their communities (once approved). <b>Admins</b> can see all
  profiles to run the Service.</li>
  <li><b>Shares:</b> agents may share a profile as a link, a PDF or an image. Shares never contain on-request or
  switched-off details, the profile ID or who uploaded the profile, and their photos are watermarked. Share links
  can be switched off.</li>
  <li>Families never see which agent uploaded another family's profile. When an interest is accepted, the two
  agents involved see each other's name, agency, phone number and agent code so that they can talk.</li>
  <li>Once details have been shown to someone, we cannot control what that person does with them outside the
  Service. Section 9 says what every user must and must not do with them.</li>
</ul>

<h2>8. Interests and contact requests</h2>
<ul>
  <li>A family with a live profile can send an interest to another live profile. The other family's agent (or an
  admin) accepts or declines it. When it is accepted, both families can see each other's on-request details for ${v.accessDays}
  days.</li>
  <li>An agent can send a contact request for a profile; its agent or an admin approves or declines it.</li>
  <li>The Service has no chat. Calls, messages and meetings after an interest is accepted happen outside the
  Service and at your own discretion.</li>
</ul>

<h2>9. Objectionable content and misuse — not allowed</h2>
<p>You must use other members' details only to consider a marriage proposal for the person you represent. You
must not:</p>
<ul>
  <li>post anything that is nude, sexual or sexually suggestive; hateful, discriminatory or abusive towards any
  person or group (including by caste, religion, gender or origin); threatening, harassing or bullying; violent or
  illegal;</li>
  <li>create a fake profile, impersonate anyone, or use another person's photos or details without consent;</li>
  <li>create or keep a profile for anyone below the legal marriageable age or not free to marry;</li>
  <li>ask members for money, run scams, advertise, or send spam;</li>
  <li>copy, collect, export, sell or publish profiles or contact details, use them for any other purpose, or keep
  using on-request details after access has ended;</li>
  <li>share profiles outside the app's own masked sharing, or pass on on-request details to anyone who is not
  part of the proposal;</li>
  <li>enter a false or someone else's payment reference, or try to avoid a fee;</li>
  <li>break, probe or overload the Service, use bots or scrapers, or reverse-engineer the apps;</li>
  <li>share or sell your account, or use another person's account.</li>
</ul>

<h2>10. Additional terms for agents</h2>
<ul>
  <li>You must have the family's consent before you register them, enter or change their profile, accept
  interests or approve contact requests for them, and you must handle their details lawfully and confidentially.</li>
  <li>You approve new families, profiles and requests honestly and within a reasonable time, and you take
  reasonable care that the families you register are genuine.</li>
  <li>You may share a profile only through the app's masked sharing, and only for matchmaking.</li>
  <li>Every agent receives ${v.giftCodes} free gift codes once (admins may grant more). A family who enters one
  when publishing is linked to you and their profile goes live without the registration fee. Gift codes have no
  cash value and may be withdrawn if misused.</li>
  <li>Your first ${v.freeCommunities} communities are free; each further community costs
  <b>${rupees(v.communityFee)}</b> once and is added after an admin has verified the payment. Admins may change an
  agent's communities.</li>
  <li>A family may move to another agent with the approval of their current agent or an admin; the profile and its
  profile ID move with them.</li>
</ul>

<h2>11. Fees and payments</h2>
<ul>
  <li><b>Profile registration fee:</b> ${rupees(v.fee)} per profile, once. There is no subscription. Installing the
  apps and looking around as a guest are free.</li>
  <li><b>Extra communities for agents:</b> ${rupees(v.communityFee)} per community, once, beyond the first
  ${v.freeCommunities}.</li>
  ${v.gateway
    ? `<li><b>How you pay:</b> in the app, on the secure payment page of our payment gateway ${v.gateway}, by UPI,
  debit / credit card or net banking. The payment is confirmed as soon as ${v.gateway} confirms it to us; an
  extra community is then added to the agent's account at once. We never see your UPI PIN, card or bank
  details.</li>
  <li>Your agent may instead record a registration fee you paid them in cash.</li>`
    : `<li><b>How you pay:</b> in the app, by UPI to the UPI ID the app shows, after which you enter the 12-digit UPI
  reference number (UTR). An admin checks the payment against our account — usually within a few hours on
  working days — and only then is it confirmed. A UTR can be used for one payment only. If we cannot find the
  payment, we tell you why and you may submit the correct reference.</li>
  <li>Your agent may instead record a registration fee you paid them in cash.</li>
  <li>In app versions installed from Google Play, payments are made only in the ways Google Play allows; where
  none is available yet, the app says so and your agent can help.</li>`}
  <li>Prices are in Indian Rupees. We may change prices for the future; a change never affects a payment already
  made.</li>
  <li>Refunds follow our ${L('/refunds', 'Refund &amp; Cancellation Policy')}. In short: a fee is refunded in
  full if you cancel before the profile is approved and goes live, a duplicate payment is always refunded, and the
  fee for an extra community is refunded if the community is not added.</li>
</ul>

<h2>12. Reporting and blocking</h2>
<ul>
  <li>Use <b>Report profile</b> on any profile to tell us about fake, offensive or illegal content. Our admins
  review reports promptly — we aim to act within 24 hours — and may dismiss a report, hide the profile, or suspend
  the account.</li>
  <li>Use <b>Block</b> to stop seeing a profile. Between families a block works both ways: neither family sees the
  other. You can unblock from the app's settings.</li>
  <li>We may report illegal content and the accounts involved to the authorities.</li>
</ul>

<h2>13. Notifications and messages</h2>
<p>We tell you about approvals, interests, requests and payments inside the apps (and, where switched on, by
phone notifications). We send SMS only for one-time codes. We do not email you.</p>

<h2>14. Suspension and closing an account</h2>
<ul>
  <li>We may hide a profile, suspend or close an account, or refuse service, without notice where we reasonably
  believe these terms or the law have been broken, or to protect members. A suspended account cannot open
  profiles or send interests. No refund is due for a profile removed because of a breach.</li>
  <li>You can stop using the Service at any time and ask us to delete your account through the
  ${L('/delete-account', 'Delete account')} page (also linked in both apps). We confirm the request with you and
  complete it within 7 days. Payment records are kept for as long as the law requires. An agent's account is
  closed once their clients have moved to another agent or been deleted.</li>
</ul>

<h2>15. Your personal data</h2>
<p>We handle personal data as our ${L('/privacy', 'Privacy Policy')} explains, in line with the Digital Personal
Data Protection Act, 2023. You may ask us to access, correct or erase your data, and to withdraw consent, by
contacting us or the Grievance Officer below.</p>

<h2>16. Our name and the apps</h2>
<p>Wedbook™, the Wedbook logos and the apps belong to us. We give you a personal, non-exclusive,
non-transferable right to use the apps for the Service. You may not copy, modify or resell them.</p>

<h2>17. Services of others</h2>
<p>The Service uses other companies' services — SMS delivery, ${v.gateway ? `payment processing (${v.gateway}), ` : ''}UPI and banks, Google Play, hosting and phone
notifications. Their own terms also apply to your use of them, and we are not responsible for their outages.</p>

<h2>18. No guarantee</h2>
<ul>
  <li>We do not guarantee a match, a proposal or a marriage.</li>
  <li>We do not verify every statement in a profile, and agents are independent. Please make your own enquiries
  — about identity, family, education, job, income and health — before any commitment, and meet for the first
  time in a public place or with family.</li>
  <li>The Service is provided "as is" and "as available". We work to keep it running and secure but cannot promise
  it will always be available or free of errors.</li>
</ul>

<h2>19. Limits of our liability</h2>
<p>To the extent the law allows, we are not liable for the conduct of members or agents, for what happens
outside the Service, or for indirect or consequential loss. Our total liability for any claim is limited to the
fees you paid us in the 12 months before the claim.</p>

<h2>20. Indemnity</h2>
<p>You agree to compensate us for any loss, claim or penalty caused by your breach of these terms, your content,
or your misuse of other members' details.</p>

<h2>21. Changes to these terms</h2>
<p>We may update these terms; the date at the top shows the latest version. If a change is significant we will
tell you in the apps. Using the Service after a change means you accept the updated terms.</p>

<h2>22. Law and disputes</h2>
<p>These terms are governed by the laws of India. Please contact us or the Grievance Officer first — most problems
are solved quickly. Otherwise ${v.courts} have exclusive jurisdiction.</p>

<h2>23. Grievance Officer and contact</h2>
<p>Under the Information Technology (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021 and the
Digital Personal Data Protection Act, 2023, complaints about content, accounts or personal data can be sent to
our Grievance Officer:</p>
<ul class="plain">
  ${li('Grievance Officer', v.grievance)}
  <li><b>Business:</b> ${v.business}</li>
  ${li('Email', v.email)}
  ${li('Phone', v.phone)}
  ${li('Address', v.address)}
  <li><b>Contact page:</b> ${L('/contact', 'Contact us')}</li>
</ul>
<p>We acknowledge complaints within 24 hours and resolve them within 15 days. For questions about your own
profile, your agent can usually help first — their name and number are in the app.</p>`;
}
