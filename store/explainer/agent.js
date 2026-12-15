// Wedbook Agent — a working day at a marriage bureau. One block per spoken
// sentence; `s.at('word')` is the moment that word is said.
import { E, Video, clamp, lerp } from './engine.js';
import { banner, highlight, intro, outro, pill, svg } from './common.js';

export const brand = {
  main: '#0a3d86',
  deep: '#021e4a',
  accent: '#c9962e',
  glowA: ['232,180,66', 0.58],
  glowB: ['28,92,190', 0.46],
};

const CODES = ['WB-K7M2QX', 'WB-R4T9HN', 'WB-P3V8LC', 'WB-D6X2WK', 'WB-H9B5ZT', 'WB-M2J7FG', 'WB-T8C4YR', 'WB-Q5N3VS', 'WB-A7L6ED', 'WB-X2G9UP'];

export function build({ narration, shots }) {
  const V = new Video({
    app: 'agent',
    narration,
    shots,
    brand,
    leads: { 1: 1.5, 2: 0.3, 11: 0.45 },
    tails: { 1: 0.4, 2: 0.9, 3: 0.7, 5: 0.8, 6: 1.2, 7: 1.0, 11: 3.2 },
  });
  const S = (i) => V.scene(i);
  const R = (n, k) => V.shotRect(n, k);
  const LEFT = { x: 520, y: 556, s: 0.82, ry: 8, rz: 0, g: 0 };
  const RIGHT = { x: 1410, y: 556, s: 0.82, ry: -9, rz: 0, g: 0 };
  let s;

  // 1 — the logo, then "Getting started is simple".
  s = S(1);
  intro(V, s.t0, s.at('Getting') - 0.2, 'Agent');
  V.text(s.at('the') - 0.1, s.at('Getting') - 0.25, [[['Made For', false], ['Marriage Bureaus', true]]], { x: 960, y: 750, size: 62, align: 'center', w: 1500 });
  banner(V, s.at('Getting') - 0.05, s.t1 - 0.2, [['Getting Started ', false], ['Is Simple:', true]]);

  // 2 — number, state, communities.
  s = S(2);
  const pick = s.at('pick') - 0.15;
  const phoneSeq = { seq: 'phone', n: 11, t0: s.at('up'), t1: s.at('choose') - 0.2 };
  V.screen(0, 'phone_000');
  V.screen(phoneSeq.t0, phoneSeq, { tr: 'cut', d: 0 });
  for (let i = 0; i < 10; i++) V.sound(phoneSeq.t0 + (i * (phoneSeq.t1 - phoneSeq.t0)) / 10, 'key');
  V.move(s.t0 - 0.15, { ...LEFT, g: 1 }, 1.0, E.out);
  V.text(s.t0 + 0.25, pick - 0.05, [['Sign Up In', false], ['Two Short Steps', true]], { under: true });
  V.screen(s.at('choose') - 0.1, 'state_before', { tr: 'push', d: 0.4 });
  V.pointer(s.at('number'), pick + 0.1, [1000, 900]).point(s.at('state') - 0.18, { phone: [250, 444] }, 0.7).click(s.at('state') - 0.1);
  V.screen(s.at('state') - 0.02, 'state_menu', { tr: 'fade', d: 0.16 });
  V.point(s.at('state') + 0.42, { phone: [130, 556] }, 0.34).click(s.at('state') + 0.48);
  V.screen(s.at('state') + 0.56, 'state_after', { tr: 'fade', d: 0.16 });
  V.move(pick - 0.1, { g: 0 }, 0.6);
  const taps = [0.3, 0.6, 0.9].map((k) => pick + 0.35 + (s.voEnd - pick - 0.35) * k);
  const chosen = (t) => `communities_00${taps.filter((x) => t >= x).length}`;
  V.screen(pick, chosen, { tr: 'push', d: 0.4 });
  taps.forEach((t) => V.sound(t, 'click'));
  V.text(pick + 0.1, s.t1 - 0.15, [['Pick Your', false], ['Communities', true]], { y: 190, under: true });
  const chips = [14, R('communities_000', 'Reddy')[1] - 2, 332, 108];
  const chipsTo = { x: 1390, y: 610, w: 770 };
  V.pop(pick + 0.25, s.t1 - 0.15, chosen, chips, chipsTo, { r: 18, inset: 10, bg: '#f7f5f0' });

  // 3 — the agent code.
  s = S(3);
  V.move(s.t0 - 0.25, RIGHT, 1.0);
  V.screen(s.t0 - 0.1, 'more', { tr: 'fade', d: 0.4 });
  V.text(s.at('own') - 0.15, s.t1 - 0.15, [['Your Own', false], ['Agent Code', true]], { x: 150, y: 210, under: true });
  const head = R('more', 'header');
  const headTo = { x: 570, y: 680, w: 840 };
  V.pop(s.at('agent') - 0.2, s.t1 - 0.15, 'more', head, headTo, { r: 22 });
  const chip = R('more', 'code');
  highlight(V, s.at('code') + 0.1, s.t1 - 0.15, head, headTo, [chip[0] - 9, chip[1] - 4, chip[2] + 18, chip[3] + 8], 2);
  V.sound(s.at('code') + 0.1, 'ding');

  // 4 — the registration link.
  s = S(4);
  V.move(s.t0 - 0.25, LEFT, 1.0);
  V.screen(s.t0 - 0.1, 'clients', { tr: 'fade', d: 0.4 });
  V.text(s.at('bring') - 0.1, s.at('Share') - 0.1, [['Bring In', false], ['Your Families', true]], { y: 430, under: true });
  V.pointer(s.at('families'), s.t1 - 0.6, [1000, 900]).point(s.at('Share') - 0.1, { phone: [288, 62] }, 0.75).click(s.at('Share'));
  V.screen(s.at('Share') + 0.12, 'link', { tr: 'sheet', d: 0.45, top: 331, light: true });
  V.text(s.at('Share') + 0.1, s.t1 - 0.15, [['Share Your Link', false], ['On WhatsApp', true]], { y: 130, under: true });
  V.pop(s.at('registration') - 0.1, s.t1 - 0.15, 'link', R('link', 'share'), { k: 1.3 }, { r: 16 });
  V.point(s.at('WhatsApp') - 0.12, { phone: [240, 606] }, 0.8).click(s.at('WhatsApp'));
  V.custom(
    s.at('WhatsApp') + 0.12,
    s.t1 - 0.15,
    `<div class="wa" style="transform:translate(-50%,-50%)">Namaste! This is <b>Ramesh Gowda</b> from Sri Sai Marriage Bureau. Please fill in this registration form so I can add your profile and start looking for matches:<br><span class="link">matrimony-backend.duckdns.org/r/…</span><div class="meta">9:41<b>✓✓</b></div></div>`,
    (box, now, p, q) => {
      const e = E.back(p);
      const [sx, sy] = V.project([180, 602], now);
      box.style.opacity = clamp(p * 2.5) * (1 - q);
      box.style.transform = `translate(${lerp(sx, 1390, e)}px, ${lerp(sy, 600, e) - q * 20}px) scale(${lerp(0.3, 1.08, e)})`;
      box.style.filter = q > 0 ? `blur(${q * 9}px)` : 'none';
    },
    { d: 0.6 },
  );
  V.sound(s.at('WhatsApp') + 0.15, 'pop');
  pill(V, s.at('fill') - 0.05, s.t1 - 0.15, 'check', 'The family fills it in', 1390, 880, { align: 'center' });

  // 5 — ten gift codes; a family that uses one is live, and a client, at once.
  s = S(5);
  V.move(s.t0 - 0.25, RIGHT, 1.0);
  V.screen(s.t0 - 0.1, 'gifts', { tr: 'fade', d: 0.4 });
  const used = s.at('uses') - 0.1;
  V.text(s.at('10') - 0.2, used - 0.1, [['Your Own', false], ['10 Gift Codes', true]], { x: 150, y: 130, under: true });
  const tick0 = s.at('10');
  const ticket = (c, style) => `<div class="pill" style="font-family:Consolas,monospace;${style}"><svg viewBox="0 0 24 24"><path d="M20 6h-2.2c.1-.3.2-.7.2-1a3 3 0 0 0-5.5-1.7L12 4l-.5-.7A3 3 0 0 0 6 5c0 .3.1.7.2 1H4a2 2 0 0 0-2 2v11c0 1.1.9 2 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2Zm-5-2a1 1 0 1 1 0 2 1 1 0 0 1 0-2ZM9 4a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm11 15H4v-2h16v2Zm0-5H4V8h5.1L7 10.8 8.6 12 12 7.4l3.4 4.6 1.6-1.2L14.9 8H20v6Z"/></svg>${c}</div>`;
  V.custom(
    tick0,
    used - 0.05,
    CODES.map((c) => ticket(c, 'position:absolute;left:0;top:0;width:392px;font-size:36px;padding:20px 30px')).join(''),
    (box, now, _, q) => {
      CODES.forEach((c, i) => {
        const p = clamp((now - tick0 - i * 0.07) / 0.55);
        const e = E.back(p);
        const [sx, sy] = V.project([90, 356], now);
        const x = 150 + (i % 2) * 430;
        const y = 400 + Math.floor(i / 2) * 112;
        const el = box.children[i];
        el.style.opacity = clamp(p * 4) * (1 - q);
        el.style.transform = `translate(${lerp(sx, x, e)}px, ${lerp(sy, y, e) + Math.sin(now * 1.4 + i) * 3 - q * 24}px) scale(${lerp(0.5, 1, e)})`;
        el.style.filter = q > 0 ? `blur(${q * 9}px)` : 'none';
      });
    },
    { layer: 'pop' },
  );
  CODES.forEach((_, i) => i % 2 || V.sound(tick0 + i * 0.07 + 0.1, 'tick'));
  V.screen(used - 0.4, { seq: 'gifts_scroll', n: 25, t0: used - 0.4, t1: used + 1.2, ease: E.inOut }, { tr: 'cut', d: 0 });
  V.text(used, s.t1 - 0.15, [['Families Go Live', false], ['At Once', true]], { x: 150, y: 130, under: true });
  V.custom(
    used + 0.1,
    s.t1 - 0.15,
    `<div style="transform:translate(0,-50%)">${ticket(CODES[0], 'font-size:54px;padding:30px 54px 30px 42px')}</div>`,
    (box, now, p, q) => {
      const e = E.back(p);
      box.style.opacity = clamp(p * 2) * (1 - q);
      box.style.transform = `translate(150px, ${lerp(540, 470, e) + Math.sin(now * 1.3) * 3 - q * 20}px) scale(${lerp(0.7, 1, e)})`;
      box.style.filter = q > 0 ? `blur(${q * 9}px)` : 'none';
    },
  );
  V.sound(used + 0.1, 'pop');
  V.pop(s.at('live') - 0.15, s.t1 - 0.15, 'clients_approved', [6, 214, 348, 132], { x: 570, y: 740, w: 840 }, { r: 18 });
  V.sound(s.at('live'), 'ding');
  pill(V, s.at('becomes') - 0.05, s.t1 - 0.15, 'check', 'Now your client', 150, 968);

  // 6 — approve a family with one tap.
  s = S(6);
  V.move(s.t0 - 0.25, LEFT, 1.0);
  const tap = s.at('one') + 0.05;
  V.screen(s.t0 - 0.1, 'clients', { tr: 'fade', d: 0.4 });
  V.text(s.at('new') - 0.1, s.t1 - 0.1, [['Approve Families', false], ['With One Tap', true]], { y: 190, under: true });
  const tile = [6, 208, 348, 212];
  const tileTo = { x: 1390, y: 690, w: 830 };
  V.pop(s.at('joins') - 0.15, tap + 0.16, 'clients', tile, tileTo, { r: 18 });
  const ap = R('clients', 'approve');
  const tk = tileTo.w / tile[2];
  V.pointer(s.at('check'), s.t1 - 0.25, [1800, 1030]).point(tap - 0.08, [tileTo.x + (ap[0] + 95 - 180) * tk, tileTo.y + (ap[1] + 26 - 314) * tk], 0.9).click(tap);
  V.screen(tap + 0.12, 'clients_approved', { tr: 'fade', d: 0.2 });
  V.pop(tap + 0.2, s.t1 - 0.1, 'clients_approved', [6, 214, 348, 132], { x: 1390, y: 650, w: 830 }, { r: 18, sound: false });
  V.sound(tap + 0.2, 'ding');

  // 7 — ten live clients open every profile.
  s = S(7);
  V.move(s.t0 - 0.25, RIGHT, 1.0);
  const unlock = s.at('every') - 0.1;
  // 3 … 9 clients, then the green tick of the tenth.
  const tenth = unlock - 0.75;
  const climb = [3, 4, 5, 6, 7, 8, 9].map((n, i) => [s.t0 + 0.3 + (i * (tenth - 0.2 - s.t0 - 0.3)) / 6, n]).concat([[tenth, 10]]);
  const counted = (t) => `progress_0${String(climb.reduce((n, [at, c]) => (t >= at ? c : n), 3)).padStart(2, '0')}`;
  V.screen(s.t0 - 0.1, counted, { tr: 'fade', d: 0.4 });
  V.text(s.at('Reach') - 0.1, unlock - 0.05, [['Reach', false], ['10 Live Clients', true]], { x: 150, y: 210, under: true });
  const card = { r: 20, inset: 14, bg: '#f7f5f0' };
  V.pop(s.t0 + 0.25, tenth + 0.05, counted, R('progress_003', 'status'), { x: 570, y: 660, w: 800 }, card);
  V.pop(tenth, unlock, 'progress_010', R('progress_010', 'status'), { x: 570, y: 660, w: 800 }, card);
  climb.slice(1, 7).forEach(([at]) => V.sound(at, 'tick'));
  V.sound(tenth, 'ding');
  V.screen(unlock, 'profiles', { tr: 'fade', d: 0.35 });
  V.sound(unlock, 'chime');
  V.text(unlock + 0.1, s.t1 - 0.1, [['Every Profile', false], ['In Your Communities', true]], { x: 150, y: 130, under: true });
  [
    [[12, 168, 161, 261], 290],
    [[187, 168, 161, 261], 590],
    [[12, 441, 161, 261], 890],
  ].forEach(([rect, x], i) => V.pop(unlock + 0.25 + i * 0.16, s.t1 - 0.1 + i * 0.03, 'profiles', rect, { x, y: 690, w: 275 }, { r: 16 }));
  V.screen(s.at('shown'), { seq: 'profiles_scroll', n: 37, t0: s.at('shown'), t1: s.t1, ease: E.inOut }, { tr: 'cut', d: 0 });

  // 8 — filters.
  s = S(8);
  V.move(s.t0 - 0.25, LEFT, 1.0);
  V.screen(s.t0 - 0.05, 'filters', { tr: 'sheet', d: 0.5, top: 104, light: true });
  V.text(s.at('Filter') - 0.1, s.t1 - 0.15, [['Find The Right Match', false], ['Faster', true]], { x: 1030, y: 80, size: 72, under: true });
  const col = 1370;
  V.pop(s.at('age') - 0.15, s.t1 - 0.15, 'filters', [14, 322, 332, 90], { x: col, y: 405, w: 600 }, { r: 14 });
  V.screen(s.at('age') + 0.35, { seq: 'filters_scroll', n: 25, t0: s.at('age') + 0.35, t1: s.at('education') + 0.05, ease: E.inOut }, { tr: 'cut', d: 0, light: true });
  V.pop(s.at('education') + 0.08, s.t1 - 0.15, 'filters_mid', [14, 328, 332, 150], { x: col, y: 640, w: 600 }, { r: 14 });
  V.pop(s.at('profession') - 0.05, s.t1 - 0.15, 'filters_mid', [14, 484, 332, 88], { x: col, y: 872, w: 600 }, { r: 14 });
  pill(V, s.at('star') - 0.05, s.t1 - 0.15, 'star', 'Star: Rohini, Magha', col, 1004, { align: 'center', style: 'font-size:30px;padding:13px 32px 13px 22px;' });

  // 9 — share, without contact details.
  s = S(9);
  const never = s.at('Phone') - 0.15;
  V.move(s.t0 - 0.25, RIGHT, 1.0);
  V.screen(s.t0 - 0.1, 'detail', { tr: 'fade', d: 0.4, light: true });
  V.text(s.at('Share') - 0.1, never - 0.05, [['Share Any Profile', false], ['On WhatsApp', true]], { x: 150, y: 130, under: true });
  V.pointer(s.t0 + 0.2, s.at('as'), [900, 1000]).point(s.at('profile') + 0.1, { phone: [170, 580] }, 0.85).click(s.at('profile') + 0.2);
  V.screen(s.at('profile') + 0.32, 'share', { tr: 'sheet', d: 0.45, top: 342, light: true });
  [
    ['link', [18, 474, 324, 98], 472],
    ['PDF', [18, 583, 324, 81], 692],
    ['photo', [18, 674, 324, 81], 892],
  ].forEach(([word, rect, y]) => V.pop(s.at(word) - 0.15, never, 'share', rect, { x: 530, y, w: 740 }, { r: 16 }));
  V.text(never + 0.05, s.t1 - 0.15, [['Contact Details Are', false], ['Never Included', true]], { x: 150, y: 190, under: true });
  [
    [never + 0.15, 'phone', 'Phone numbers', 500],
    [s.at('family') - 0.1, 'people', 'Family details', 640],
    [s.at('details') + 0.1, 'home', 'Native place', 780],
  ].forEach(([t, icon, label, y]) => {
    V.custom(
      t,
      s.t1 - 0.15,
      `<div class="card" style="transform:translate(0,-50%);width:720px;padding:26px 40px;display:flex;align-items:center;gap:26px;font-size:38px;font-weight:600;color:#1d1719">${svg(icon, `width:50px;height:50px;fill:${brand.accent}`)}<span style="flex:1">${label}</span><span style="display:flex;align-items:center;gap:10px;font-size:28px;color:#b3261e">${svg('lock', 'width:36px;height:36px;fill:#b3261e')}Hidden</span></div>`,
      (box, now, p, q) => {
        const e = E.back(p);
        box.style.opacity = clamp(p * 2) * (1 - q);
        box.style.transform = `translate(${150 - (1 - e) * 60}px, ${y + Math.sin(now * 1.2 + y) * 3 - q * 20}px)`;
        box.style.filter = p < 1 || q > 0 ? `blur(${(1 - E.out(p)) * 12 + q * 9}px)` : 'none';
      },
    );
    V.sound(t, 'tick');
  });

  // 10 — contact details, for 3 days.
  s = S(10);
  const ok = s.at('Once') - 0.05;
  V.move(s.t0 - 0.25, LEFT, 1.0);
  V.screen(s.t0 - 0.1, 'detail_request', { tr: 'fade', d: 0.4, light: true });
  V.text(s.at('talk') - 0.2, ok - 0.1, [['Talk To', false], ['The Other Side', true]], { y: 190, under: true });
  const ask = R('detail_request', 'card');
  const askTo = { x: 1390, y: 690, w: 800 };
  V.pop(s.at('side') - 0.1, ok - 0.05, 'detail_request', ask, askTo, { r: 18 });
  V.pointer(s.at('side'), ok, [1800, 1030]).point(s.at('contact') + 0.1, [1480, 690 + (497 - 436) * (800 / 328)], 0.9).click(s.at('contact') + 0.2);
  V.screen(ok, 'granted', { tr: 'fade', d: 0.35, light: true });
  V.sound(ok + 0.1, 'ding');
  const granted = R('granted', 'card');
  V.pop(ok + 0.15, s.t1 - 0.1, 'granted', granted, { x: 550, y: 590, w: 610 }, { r: 18 });
  V.text(s.at('stay') - 0.35, s.t1 - 0.1, [['Contact Details Open', false], ['For 3 Days', true]], { x: 1020, y: 430, size: 74, under: true });
  const left = R('granted', 'days');
  // With the little clock before the words.
  highlight(V, s.at('3') - 0.1, s.t1 - 0.1, granted, { x: 550, y: 590, w: 610 }, [left[0] - 20, left[1], left[2] + 20, left[3]], 7);

  // 11 — the logo again.
  s = S(11);
  V.move(s.t0 - 0.2, { y: 1960 }, 0.8, E.in);
  outro(V, s.t0 + 0.15, s.at('Your') - 0.1, s.at('Free') - 0.15, 'Agent', [['Your Whole Bureau,', false], ['In One App', true]]);

  V.note('Sample profiles. The people shown are AI-generated.', [
    [S(7).t0 + 0.3, S(8).t0 - 0.3, 150],
    [S(9).t0 + 0.3, S(10).t0 - 0.3, 150],
  ]);
  return V;
}
