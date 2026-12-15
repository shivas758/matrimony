// Wedbook Matrimony — the family's journey. One block per spoken sentence;
// `s.at('word')` is the moment that word is said.
import { E, Video } from './engine.js';
import { banner, confetti, hearts, highlight, intro, outro, pill, storeCard } from './common.js';

export const brand = {
  main: '#6b0f34',
  deep: '#3a0419',
  accent: '#c8a056',
  glowA: ['228,176,74', 0.6],
  glowB: ['158,38,84', 0.5],
};

export function build({ narration, shots }) {
  const V = new Video({
    app: 'matrimony',
    narration,
    shots,
    brand,
    leads: { 1: 1.5, 2: 0.3, 10: 0.45 },
    tails: { 1: 0.45, 5: 0.9, 7: 1.5, 8: 0.9, 10: 3.2 },
  });
  const S = (i) => V.scene(i);
  const R = (n, k) => V.shotRect(n, k);
  let s;

  // 1 — the logo, then "Getting started is simple".
  s = S(1);
  intro(V, s.t0, s.at('Getting') - 0.2, 'Matrimony');
  banner(V, s.at('Getting') - 0.05, s.t1 - 0.2, [['Getting Started ', false], ['Is Simple:', true]]);

  // 2 — download, mobile number, one-time code.
  s = S(2);
  V.screen(0, 'phone_000');
  V.move(s.t0 - 0.1, { x: 1380, y: 560, s: 0.8, ry: -16, rz: 2 }, 1.0, E.out);
  storeCard(V, s.t0 + 0.05, s.at('enter') - 0.2, 'Matrimony');
  V.move(s.at('enter') - 0.35, { x: 540, y: 556, s: 0.82, ry: 9, rz: 0, g: 1 }, 0.95);
  V.text(s.at('enter') + 0.05, s.t1 - 0.15, [['Sign Up With', false], ['Your Mobile Number', true]], { under: true });
  V.screen(s.at('mobile'), { seq: 'phone', n: 11, t0: s.at('mobile'), t1: s.at('and') - 0.1 }, { tr: 'cut', d: 0 });
  for (let i = 0; i < 10; i++) V.sound(s.at('mobile') + (i * (s.at('and') - 0.1 - s.at('mobile'))) / 10, 'key');
  V.pointer(s.at('enter') + 0.2, s.t1 - 0.5, [980, 860]).point(s.at('and') + 0.02, { phone: [236, 402] }, 0.8).click(s.at('and') + 0.1);
  const otp0 = s.at('with') - 0.1;
  V.screen(s.at('and') + 0.22, { seq: 'otp', n: 7, t0: otp0, t1: s.voEnd - 0.1, to: 5 }, { tr: 'push', d: 0.4 });
  V.pop(s.at('with') - 0.05, s.t1 - 0.15, { seq: 'otp', n: 7, t0: otp0, t1: s.voEnd - 0.1, to: 5 }, R('otp_000', 'field'), { k: 1.42 }, { pad: 6 });

  // 3 — look around as a guest.
  s = S(3);
  V.move(s.t0 - 0.25, { x: 1410, y: 556, s: 0.82, ry: -9, g: 0 }, 1.0);
  V.screen(s.t0 - 0.1, 'guest', { tr: 'fade', d: 0.4 });
  V.text(s.at('Look') + 0.1, s.t1 - 0.15, [['Look Around', false], ['As A Guest', true]], { x: 150, y: 190, under: true });
  const guest = R('guest', 'card0');
  const gTo = { x: 560, y: 660, w: 820 };
  V.pop(s.at('See') - 0.15, s.t1 - 0.15, 'guest', guest, gTo, { r: 20 });
  const marks = [
    ['photos', [17, 277, 115, 148]],
    ['ages', [146, 289, 120, 22]],
    ['jobs', [146, 341, 188, 38]],
    ['communities', [146, 320, 140, 20]],
  ];
  marks.forEach(([word, rect], i) => {
    const until = i < marks.length - 1 ? s.at(marks[i + 1][0]) - 0.05 : s.at('decide');
    highlight(V, s.at(word) - 0.05, until, guest, gTo, rect, i ? 4 : 0);
    V.sound(s.at(word) - 0.05, 'tick');
  });
  V.screen(s.at('before') - 0.2, { seq: 'guest_scroll', n: 41, t0: s.at('before') - 0.2, t1: s.t1, ease: E.inOut }, { tr: 'cut', d: 0 });

  // 4 — one profile, four steps.
  s = S(4);
  V.move(s.t0 - 0.25, { x: 520, y: 556, s: 0.82, ry: 8 }, 1.0);
  V.screen(s.t0 - 0.1, { seq: 'form1', n: 16, t0: s.at('fill'), t1: s.at('four') }, { tr: 'push', d: 0.45 });
  for (let i = 0; i < 11; i++) V.sound(s.at('fill') + (i * (s.at('four') - s.at('fill'))) / 11, 'key');
  V.text(s.at('fill') - 0.1, s.t1 - 0.15, [['One Profile,', false], ['Four Easy Steps', true]], { y: 260, under: true });
  const steps = [
    [s.at('personal'), 'form1_done'],
    [s.at('professional'), 'form2'],
    [s.at('horoscope'), 'form3_done'],
    [s.at('family'), 'form4'],
  ];
  const stepAt = (t) => steps.reduce((n, [at, shot]) => (t >= at - 0.08 ? shot : n), 'form1_done');
  V.pop(s.at('four') - 0.1, s.t1 - 0.15, stepAt, R('form1_000', 'header'), { x: 1390, y: 690, w: 820 }, { r: 14 });
  V.screen(steps[0][0] - 0.3, 'form1_done', { tr: 'fade', d: 0.25 });
  steps.slice(1).forEach(([at, shot]) => V.screen(at - 0.08, shot, { tr: 'push', d: 0.35 }));

  // 5 — you decide what others see.
  s = S(5);
  V.move(s.t0 - 0.25, { x: 1410, y: 556, s: 0.82, ry: -9 }, 1.0);
  V.screen(s.t0 - 0.1, 'privacy', { tr: 'fade', d: 0.4 });
  V.text(s.at('control') - 0.5, s.t1 - 0.15, [['You Decide', false], ['What Others See', true]], { x: 150, y: 150, under: true });
  V.screen(s.at('Choose') + 0.1, 'privacy_income_000', { tr: 'fade', d: 0.45 });
  [
    ['income', 'income', 500],
    ['horoscope', 'star', 685],
    ['even', 'name', 885],
  ].forEach(([word, key, y]) => {
    const at = s.at(word);
    const src = { seq: `privacy_${key}`, n: 16, t0: at + 0.12, t1: at + 0.5 };
    V.screen(at - 0.5, src, { tr: 'fade', d: 0.25 });
    V.pop(at - 0.4, s.t1 - 0.15, src, R(`privacy_${key}_000`, 'tile'), { x: 560, y, w: 720 }, { r: 12 });
    V.sound(at + 0.15, 'switch');
  });

  // 6 — choose an agent you know, and publish.
  s = S(6);
  V.move(s.t0 - 0.25, { x: 520, y: 556, s: 0.82, ry: 8 }, 1.0);
  V.screen(s.t0 - 0.1, 'agents', { tr: 'push', d: 0.45 });
  const tapAgent = s.at('know') + 0.1;
  V.text(s.at('choose') - 0.1, s.t1 - 0.15, [['Choose An Agent', false], ['You Know', true]], { y: 190, under: true });
  const cTo = { x: 1390, y: 660, w: 800 };
  V.pop(s.at('marriage') - 0.1, tapAgent + 0.18, 'agents', R('agents', 'card'), cTo, { r: 18 });
  V.pointer(s.at('marriage') + 0.1, s.t1 - 0.2, [1800, 1000]).point(tapAgent - 0.08, [1450, 680], 0.75).click(tapAgent);
  V.screen(tapAgent + 0.15, 'agents_dialog', { tr: 'fade', d: 0.2 });
  const dialog = R('agents_dialog', 'dialog');
  const dTo = { x: 1390, y: 725, w: 540 };
  V.pop(tapAgent + 0.25, s.t1 - 0.15, 'agents_dialog', dialog, dTo, { r: 28 });
  const pick = R('agents_dialog', 'choose');
  const dk = dTo.w / dialog[2];
  const tapChoose = Math.max(s.at('publish') + 0.25, tapAgent + 1.1);
  V.point(tapChoose - 0.08, [dTo.x + (pick[0] + pick[2] / 2 - dialog[0] - dialog[2] / 2) * dk + 14, dTo.y + (pick[1] + pick[3] / 2 - dialog[1] - dialog[3] / 2) * dk + 10], 0.6).click(tapChoose);

  // 7 — the agent approves, or a gift code puts it live at once.
  s = S(7);
  const gift = s.at('Or') - 0.1;
  const live = s.at('live') - 0.05;
  V.screen(s.t0 - 0.05, 'agents', { tr: 'fade', d: 0.35 });
  V.text(s.at('agent') - 0.15, gift - 0.1, [['Your Agent', false], ['Approves', true]], { y: 190, under: true });
  V.pop(s.at('agent'), gift - 0.05, 'publish_wait', R('publish_wait', 'notice'), { x: 1390, y: 665, w: 800 }, { r: 18 });
  const field = R('gift_000', 'field');
  const apply = R('gift_000', 'apply');
  const form = [field[0] - 8, field[1] - 10, apply[0] + apply[2] + 34 - field[0], field[3] + 18];
  const gTo2 = { x: 1390, y: 600, w: 780 };
  const typed = { seq: 'gift', n: 10, t0: gift + 0.35, t1: Math.max(gift + 1.1, live - 0.75) };
  V.text(gift, live - 0.1, [['Or Enter A', false], ['Gift Code', true]], { y: 190, under: true });
  V.pop(gift + 0.1, live - 0.05, typed, form, gTo2, { r: 20, inset: 12, bg: '#fff' });
  for (let i = 0; i < 9; i++) V.sound(typed.t0 + (i * (typed.t1 - typed.t0)) / 9, 'key');
  const ak = gTo2.w / form[2];
  V.pointer(gift + 0.5, live + 0.15, [1800, 980]).point(live - 0.32, [gTo2.x + (apply[0] + apply[2] / 2 - form[0] - form[2] / 2) * ak + 12, gTo2.y + (apply[1] + apply[3] / 2 - form[1] - form[3] / 2) * ak + 12], 0.7).click(live - 0.25);
  V.move(live - 0.15, { x: 960, y: 632, s: 0.72, ry: 0 }, 0.8);
  V.screen(live - 0.1, 'live', { tr: 'fade', d: 0.35 });
  V.text(live + 0.1, s.t1 - 0.1, [[['Your Profile Is', false], ['Live', true]]], { x: 960, y: 62, size: 72, align: 'center', w: 1500 });
  confetti(V, live + 0.25, s.t1 - 0.15, ['#6b0f34', '#c8a056', '#e9c877', '#2e7d32', '#d9768f'], [960, 470]);
  V.sound(live, 'chime');

  // 8 — full profiles, filters, "I'm interested".
  s = S(8);
  V.move(s.t0 - 0.2, { x: 1410, y: 556, s: 0.82, ry: -9 }, 1.0);
  V.screen(s.t0 - 0.05, 'browse', { tr: 'fade', d: 0.35 });
  const filt = s.at('filter') - 0.1;
  const right = s.at('someone') - 0.35;
  V.text(s.at('open') - 0.15, filt - 0.1, [[['Open', false], ['Full Profiles', true]]], { x: 150, y: 110 });
  V.pop(s.at('open'), filt - 0.05, 'browse', R('browse', 'card0'), { x: 515, y: 415, w: 690 }, { r: 20 });
  V.pop(s.at('open') + 0.22, filt, 'browse', R('browse', 'card1'), { x: 555, y: 792, w: 690 }, { r: 20 });
  const ages = { seq: 'filters', n: 22, t0: filt + 0.45, t1: right - 0.25, ease: E.inOut };
  V.screen(filt, ages, { tr: 'sheet', d: 0.45, top: 104, light: true });
  V.text(filt + 0.1, right - 0.1, [['Filter By', false], ['What Matters', true]], { x: 150, y: 260, under: true });
  V.pop(filt + 0.4, right - 0.1, ages, [14, 226, 332, 92], { x: 570, y: 690, w: 820 }, { r: 16 });
  V.screen(right, 'detail', { tr: 'push', d: 0.45, light: true });
  V.move(right, { x: 1380, y: 550, s: 0.84, ry: -6 }, 0.9);
  V.text(right + 0.15, s.t1 - 0.15, [['Feels Right?', false], ['Tap "I\'m Interested"', true]], { x: 130, y: 420, size: 74, under: true });
  const btn = R('detail', 'button');
  const im = s.at("I'm");
  V.pop(s.at('tap') - 0.15, s.t1 - 0.15, 'detail', btn, { k: 1.42, dy: -20 }, { r: 16 });
  V.pointer(s.at('feels'), s.t1 - 0.2, [960, 1040]).point(im + 0.1, { phone: [215, 722] }, 0.8).click(im + 0.2);
  hearts(V, im + 0.22, { phone: [180, 700] }, '#c2185b');
  pill(V, im + 0.4, s.t1 - 0.15, 'check', 'Interest sent', 130, 710);
  V.sound(im + 0.4, 'ding');

  // 9 — accepted: the details open for 3 days.
  s = S(9);
  V.move(s.t0 - 0.2, { x: 530, y: 556, s: 0.82, ry: 8 }, 1.0);
  V.screen(s.t0 - 0.05, 'interests', { tr: 'fade', d: 0.35 });
  const open = s.at('contact') - 0.15;
  V.text(s.at('agent') - 0.15, open - 0.1, [['Their Agent', false], ['Accepts', true]], { y: 250, under: true });
  V.pop(s.at('agent') - 0.05, open - 0.05, 'interests', R('interests', 'card'), { x: 1390, y: 680, w: 800 }, { r: 20 });
  V.sound(s.at('accepts'), 'ding');
  V.screen(open, 'granted', { tr: 'push', d: 0.45, light: true });
  V.text(s.at('details') - 0.35, s.t1 - 0.1, [['Contact Details Open', false], ['For 3 Days', true]], { x: 1020, y: 430, size: 74, under: true });
  const granted = R('granted', 'card');
  V.pop(open + 0.35, s.t1 - 0.1, 'granted', granted, { x: 560, y: 590, w: 610 }, { r: 18 });
  highlight(V, s.at('talk') - 0.45, s.t1 - 0.1, granted, { x: 560, y: 590, w: 610 }, [28, 624, 304, 42], 2);

  // 10 — the logo again.
  s = S(10);
  V.move(s.t0 - 0.2, { y: 1960 }, 0.8, E.in);
  outro(V, s.t0 + 0.15, s.at('Find') - 0.1, s.at('Free') - 0.15, 'Matrimony', [['Find The Right Match', false], ['Through Agents You Know', true]]);

  V.note('Sample profiles. The people shown are AI-generated.', [
    [S(3).t0 + 0.3, S(4).t0 - 0.3, 150],
    [S(8).t0 + 0.2, S(9).t0 - 0.3, 150],
    [S(9).t0 + 0.3, S(10).t0 - 0.3, 1020],
  ]);
  return V;
}
