// Builds the two owner PDFs (SPEC §9.25 D) at the project root:
//   Wedbook-Terms-and-Conditions.pdf  ← docs/pdf/terms.html, written here from
//                                       backend/src/lib/terms.js (the website's /terms text)
//   Wedbook-How-It-Works.pdf          ← docs/pdf/guide.html (hand-written)
//
//   node docs/pdf/build.mjs            (both)
//   node docs/pdf/build.mjs terms      (only one: terms | guide)
//
// The business details are in BUSINESS below; keep them the same as SITE_* in the
// server's .env (the website's pages). A missing one prints as a highlighted blank.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TERMS_UPDATED, termsHtml } from '../../backend/src/lib/terms.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

// null = not given yet → a highlighted blank in the PDF.
const BUSINESS = {
  name: '4 AM SOLUTIONS', // legal / trade name that runs Wedbook
  address: '1st floor, Sree Yerri Thatha Krupa, MV Nagar, 6th cross right side, Kappagal Road, Ballari - 583101, Karnataka', // registered address
  email: 'wedbookmatrimony@gmail.com', // contact email
  phone: '+91 8904301144', // contact phone
  grievanceOfficer: 'H Rajasekhara Reddy', // name of the Grievance Officer
  courtCity: 'Ballari', // city whose courts handle disputes
};
const FEES = { fee: 150, communityFee: 1000, freeCommunities: 3, approvalClients: 10, giftCodes: 10, accessDays: 3, gateway: 'PhonePe' };
const SITE = 'https://matrimony-backend.duckdns.org';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const blank = (label) => `<span class="blank">[${label}]</span>`;
const val = (v, label) => (v ? esc(v) : blank(label));
const missing = Object.entries({
  name: 'business name',
  address: 'registered address',
  email: 'contact email',
  grievanceOfficer: 'Grievance Officer',
  courtCity: 'city for disputes',
})
  .filter(([k]) => !BUSINESS[k])
  .map(([, label]) => label);

const body = termsHtml({
  business: val(BUSINESS.name, 'Business name'),
  address: val(BUSINESS.address, 'Registered address'),
  email: val(BUSINESS.email, 'Contact email'),
  phone: val(BUSINESS.phone, 'Contact phone'),
  grievance: val(BUSINESS.grievanceOfficer, 'Name of the Grievance Officer'),
  courts: `the courts at ${val(BUSINESS.courtCity, 'City')}`,
  ...FEES,
  link: (href, label) => `<a href="${SITE}${href}">${label}</a> (${SITE.replace('https://', '')}${href})`,
});

const fonts = '../../backend/src/assets/fonts';
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Wedbook — Terms &amp; Conditions</title>
<style>
  @font-face { font-family: 'Playfair Display'; src: url('${fonts}/PlayfairDisplay.ttf'); }
  @font-face { font-family: 'Poppins'; src: url('${fonts}/Poppins-Regular.ttf'); font-weight: 400; }
  @font-face { font-family: 'Poppins'; src: url('${fonts}/Poppins-SemiBold.ttf'); font-weight: 600; }
  @font-face { font-family: 'Poppins'; src: url('${fonts}/Poppins-Bold.ttf'); font-weight: 700; }
  @page { size: A4; margin: 16mm 16mm 18mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Poppins', sans-serif; font-size: 9.5pt; line-height: 1.46; color: #1C2430; margin: 0; }
  header { display: flex; align-items: center; gap: 14px; padding-bottom: 10px; border-bottom: 2.5px solid #C9962E; }
  header img { width: 46px; height: 46px; }
  header .t { margin-left: 6px; }
  h1 { font-family: 'Playfair Display', serif; font-weight: 600; font-size: 22pt; color: #043270; margin: 0; line-height: 1.1; }
  header small { color: #6B7280; font-size: 8.6pt; }
  h2 { font-family: 'Playfair Display', serif; font-weight: 600; font-size: 12.5pt; color: #540729; margin: 16px 0 4px;
       break-after: avoid; }
  h3 { font-size: 9.8pt; font-weight: 600; color: #043270; margin: 8px 0 2px; break-after: avoid; }
  p { margin: 4px 0 6px; }
  ul { margin: 2px 0 6px; padding-left: 18px; }
  li { margin: 2px 0; }
  ul.plain { list-style: none; padding-left: 0; }
  li, p { orphans: 3; widows: 3; }
  a { color: #043270; text-decoration: none; }
  b { font-weight: 600; }
  .blank { background: #FFF1B8; border-bottom: 1px dashed #B8860B; padding: 0 2px; font-weight: 600; color: #6B4E00; }
  .note { margin: 12px 0 4px; padding: 8px 12px; border-left: 3px solid #C9962E; background: #FBF6EA; font-size: 8.8pt; }
  .apps { color: #6B7280; font-size: 8.8pt; margin-top: 10px; }
  footer { margin-top: 12px; padding-top: 6px; break-inside: avoid; border-top: 1px solid #E5E0D5; color: #6B7280; font-size: 8pt; }
</style></head><body>
<header>
  <img src="../../app/assets/logo/logo.png" alt="">
  <img src="../../customer_app/assets/logo/logo.png" alt="">
  <div class="t"><h1>Terms &amp; Conditions</h1>
  <small>Wedbook Matrimony · Wedbook Agent · the Wedbook website — last updated ${TERMS_UPDATED}</small></div>
</header>
${missing.length ? `<div class="note"><b>Draft:</b> the highlighted blanks (${missing.join(', ')}) must be filled in
before these terms are published. The same text is on the website at ${SITE.replace('https://', '')}/terms.</div>` : ''}
${body}
<footer>© ${new Date().getFullYear()} ${val(BUSINESS.name, 'Business name')}. Wedbook™ and the Wedbook logos are trademarks of
${val(BUSINESS.name, 'Business name')}. These terms are also published at ${SITE.replace('https://', '')}/terms.</footer>
</body></html>`;

await writeFile(path.join(here, 'terms.html'), html, 'utf8');
console.log(`docs/pdf/terms.html written${missing.length ? ` (blanks: ${missing.join(', ')})` : ''}`);

const chrome = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((p) => existsSync(p));
if (!chrome) throw new Error('Chrome or Edge is needed to print the PDFs');

for (const [src, out] of [
  ['terms.html', 'Wedbook-Terms-and-Conditions.pdf'],
  ['guide.html', 'Wedbook-How-It-Works.pdf'],
]) {
  const only = process.argv[2];
  if (only && !src.startsWith(only)) continue;
  if (!existsSync(path.join(here, src))) {
    console.log(`skipped ${out}: docs/pdf/${src} is missing`);
    continue;
  }
  execFileSync(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--no-pdf-header-footer',
    '--allow-file-access-from-files',
    `--print-to-pdf=${path.join(root, out)}`,
    pathToFileURL(path.join(here, src)).href,
  ], { stdio: 'ignore' });
  console.log(`${out} written`);
}
