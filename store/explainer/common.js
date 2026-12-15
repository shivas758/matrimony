// The opening, the closing and small pieces both videos share.
import { E, clamp, lerp, prog } from './engine.js';

// Google's own badge, shown the way its badge page says to embed it.
export const PLAY_BADGE =
  '<img src="https://play.google.com/intl/en_us/badges/static/images/badges/en_badge_web_generic.png" alt="Get it on Google Play">';

export const ICON = {
  photo: 'M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2ZM8.5 13.5l2.5 3 3.5-4.5 4.5 6H5l3.5-4.5Z',
  cake: 'M12 6c1.1 0 2-.9 2-2 0-.4-.1-.7-.3-1L12 0l-1.7 3c-.2.3-.3.6-.3 1 0 1.1.9 2 2 2Zm6 3h-5V7h-2v2H6a3 3 0 0 0-3 3v9c0 .6.4 1 1 1h16c.6 0 1-.4 1-1v-9a3 3 0 0 0-3-3Z',
  work: 'M20 6h-4V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2H4a2 2 0 0 0-2 2v11c0 1.1.9 2 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2Zm-6 0h-4V4h4v2Z',
  school: 'M5 13.2v4L12 21l7-3.8v-4L12 17l-7-3.8ZM12 3 1 9l11 6 9-4.9V17h2V9L12 3Z',
  star: 'm12 17.3 6.2 3.7-1.6-7L22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.5 14l-1.7 7 6.2-3.7Z',
  people: 'M16 11c1.7 0 3-1.3 3-3s-1.3-3-3-3-3 1.3-3 3 1.3 3 3 3Zm-8 0c1.7 0 3-1.3 3-3S9.7 5 8 5 5 6.3 5 8s1.3 3 3 3Zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13Zm8 0h-1c1.2.8 2 2 2 3.5V19h6v-2.5c0-2.3-4.7-3.5-7-3.5Z',
  check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2Z',
  phone: 'M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.2.4 2.4.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2Z',
  lock: 'M18 8h-1V6A5 5 0 0 0 7 6v2H6a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2ZM9 6a3 3 0 0 1 6 0v2H9V6Zm3 11a2 2 0 1 1 0-4 2 2 0 0 1 0 4Z',
  home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8h5Z',
  heart: 'm12 21.3-1.5-1.3C5.4 15.4 2 12.3 2 8.5 2 5.4 4.4 3 7.5 3c1.7 0 3.4.8 4.5 2.1C13.1 3.8 14.8 3 16.5 3 19.6 3 22 5.4 22 8.5c0 3.8-3.4 6.9-8.5 11.5L12 21.3Z',
};
export const svg = (name, style = '') => `<svg viewBox="0 0 24 24" style="${style}"><path d="${ICON[name]}"/></svg>`;

const logoOf = (V) => (V.app === 'agent' ? '../../app/assets/logo/logo_1024.png' : '../../customer_app/assets/logo/logo_1024.png');

/** Two rings roll in, lock together and become the logo; the name follows. */
export function intro(V, t0, out, sub) {
  const c = V.brand.main;
  // The two signs, measured from the logo (its rings are 232 px wide there).
  const sign = (body) => `<g fill="none" stroke="${c}" stroke-width="26">${body}</g>`;
  V.custom(
    t0,
    out,
    `<div class="rings" style="position:absolute;left:0;top:0">
       <svg class="l" width="300" height="300" viewBox="-250 -250 500 500" style="position:absolute;left:-150px;top:-150px"><circle r="208" fill="none" stroke="${c}" stroke-width="36"/><circle r="228" fill="none" stroke="${c}" stroke-width="7"/>${sign('<circle cx="-51" cy="28" r="64"/><path d="M-6 -17 56 -79M-8 -82H60V-14"/>')}</svg>
       <svg class="r" width="300" height="300" viewBox="-250 -250 500 500" style="position:absolute;left:-150px;top:-150px"><circle r="208" fill="none" stroke="${c}" stroke-width="36"/><circle r="228" fill="none" stroke="${c}" stroke-width="7"/>${sign('<circle cx="19" cy="-37" r="62"/><path d="M19 25V118M-28 76H66"/>')}</svg>
     </div>
     <img class="icon" src="${logoOf(V)}" style="position:absolute;left:-180px;top:-180px;width:360px;height:360px;border-radius:78px;box-shadow:0 30px 70px rgba(30,16,24,.3)">
     <div class="names" style="position:absolute;left:0;top:-112px;white-space:nowrap">
       <div class="lockup" style="display:block"><div class="name" style="font-size:150px">Wedbook</div><div class="sub" style="font-size:46px;margin-top:20px;margin-left:8px">${sub}</div></div>
     </div>`,
    (box, now) => {
      const [rings, icon, names] = box.children;
      const t = now - t0;
      const roll = prog(t, 0.05, 0.75, E.out);
      const [l, r] = rings.children;
      // Where the rings sit inside a 360 px logo.
      const at = 56;
      l.style.transform = `translate(${lerp(-1150, -at, roll)}px,-7px) rotate(${(1 - roll) * -420}deg) scale(${(81 * 500) / (232 * 300)})`;
      r.style.transform = `translate(${lerp(1150, at, roll)}px,-7px) rotate(${(1 - roll) * 420}deg) scale(${(81 * 500) / (232 * 300)})`;
      const tile = prog(t, 0.68, 0.45, E.back);
      rings.style.opacity = 1 - prog(t, 0.72, 0.2, E.lin);
      icon.style.opacity = prog(t, 0.68, 0.16, E.lin);
      const slide = prog(t, 1.08, 0.7, E.inOut);
      const textW = names.offsetWidth;
      const size = lerp(360, 250, slide);
      const total = 250 + 56 + textW;
      const x = lerp(0, -total / 2 + 125, slide);
      icon.style.transform = `translateX(${x}px) scale(${(lerp(0.62, 1, tile) * size) / 360})`;
      names.style.left = `${-total / 2 + 250 + 56}px`;
      const wipe = prog(t, 1.3, 0.7, E.inOut);
      names.style.clipPath = `inset(-30px ${(1 - wipe) * 100}% -60px -10px)`;
      names.style.opacity = t > 1.3 ? 1 : 0;
      const q = prog(now, out, 0.32, E.in);
      box.style.transform = `translate(960px,540px) scale(${1 + q * 0.12})`;
      box.style.opacity = 1 - q;
      box.style.filter = q > 0 ? `blur(${q * 18}px)` : 'none';
    },
  );
  V.sound(t0 + 0.05, 'whoosh').sound(t0 + 0.68, 'thud');
}

/** One giant line gliding across the picture. */
export function banner(V, t0, out, runs) {
  V.custom(
    t0,
    out,
    `<div class="head" style="position:relative;font-size:250px;white-space:nowrap;letter-spacing:-.03em">${runs.map(([s, b]) => `<span class="${b ? 'bold' : 'thin'}">${s.replace(/ /g, '&nbsp;')}</span>`).join('')}</div>`,
    (box, now, p, q) => {
      const w = box.firstChild.offsetWidth;
      const x = lerp(1500, 960 - w + 620, prog(now, t0, out - t0 + 0.1, (k) => lerp(E.out(k), k, 0.45)));
      box.style.transform = `translate(${x}px, 385px)`;
      const b = (1 - E.out(p)) * 22 + E.in(q) * 22;
      box.style.opacity = E.out(p) * (1 - E.in(q));
      box.style.filter = b > 0.2 ? `blur(${b}px)` : 'none';
    },
  );
  V.sound(t0, 'whoosh');
}

/** Small lockup card (logo + name) and the store badge. */
export function storeCard(V, t0, out, sub, { x = 560, y = 470 } = {}) {
  V.custom(
    t0,
    out,
    `<div class="card lockup" style="padding:38px 60px 38px 42px;transform:translate(-50%,-50%)"><img src="${logoOf(V)}" style="width:150px;height:150px;border-radius:34px"><div><div class="name" style="font-size:88px">Wedbook</div><div class="sub" style="font-size:29px">${sub}</div></div></div>`,
    (box, now, p, q) => {
      const e = E.out(p);
      box.style.opacity = e * (1 - E.in(q));
      box.style.transform = `translate(${x - (1 - e) * 70 - E.in(q) * 160}px, ${y}px)`;
      box.style.filter = e < 1 || q > 0 ? `blur(${(1 - e) * 14 + q * 10}px)` : 'none';
    },
  );
  V.custom(
    t0 + 0.22,
    out,
    `<div class="badge" style="transform:translate(-50%,-50%)">${PLAY_BADGE.replace('<img', '<img style="width:400px;display:block"')}</div>`,
    (box, now, p, q) => {
      const e = E.out(p);
      box.style.opacity = e * (1 - E.in(q));
      box.style.transform = `translate(${x - (1 - e) * 70 - E.in(q) * 160}px, ${y + 220}px)`;
      box.style.filter = e < 1 || q > 0 ? `blur(${(1 - e) * 14 + q * 10}px)` : 'none';
    },
  );
}

/** The last picture: logo, line, badge, one click. */
export function outro(V, t0, tLine, tBadge, sub, line) {
  const end = V.duration + 1;
  V.custom(
    t0,
    end,
    `<div class="lockup" style="transform:translate(-50%,-50%)"><img src="${logoOf(V)}" style="width:230px;height:230px;border-radius:52px"><div><div class="name" style="font-size:146px">Wedbook</div><div class="sub" style="font-size:45px;margin-top:18px">${sub}</div></div></div>`,
    (box, now, p) => {
      const e = E.back(p);
      const up = prog(now, tLine - 0.25, 0.8, E.inOut);
      box.style.opacity = clamp(p * 2);
      box.style.transform = `translate(960px, ${lerp(540, 350, up)}px) scale(${lerp(0.82, 1, e)})`;
      box.style.filter = p < 1 ? `blur(${(1 - E.out(p)) * 16}px)` : 'none';
    },
    { d: 0.6 },
  );
  V.text(tLine, end, line, { x: 960, y: 520, size: 66, align: 'center', w: 1500 });
  V.custom(
    tBadge,
    end,
    `<div style="transform:translate(-50%,-50%)">${PLAY_BADGE.replace('<img', '<img style="width:520px;display:block"')}</div>`,
    (box, now, p) => {
      const e = E.back(p);
      const hit = tBadge + 1.75;
      const press = now > hit - 0.1 && now < hit + 0.3 ? Math.sin(clamp((now - hit + 0.1) / 0.4) * Math.PI) : 0;
      box.style.opacity = clamp(p * 2);
      box.style.transform = `translate(960px, 795px) scale(${lerp(0.7, 1, e) * (1 - press * 0.06)})`;
    },
  );
  V.text(tBadge + 0.25, end, [[['Free', true], ['To Download', false]]], { x: 960, y: 912, size: 62, align: 'center', w: 900 });
  V.sound(t0, 'whoosh').sound(tBadge, 'pop');
  V.pointer(tBadge + 0.6, end, [1500, 1120]).point(tBadge + 1.65, [1110, 806], 0.95).click(tBadge + 1.75);
  V.sound(tBadge + 1.95, 'chime');
}

/** A gold frame that settles around `rect` of a card lifted out by `pop`. */
export function highlight(V, t, out, popRect, to, rect, pad = 5) {
  const k = to.w / popRect[2];
  V.custom(
    t,
    out,
    '<div class="hl"></div>',
    (box, now, p, q) => {
      const e = E.out(p);
      const w = (rect[2] + pad * 2) * k;
      const h = (rect[3] + pad * 2) * k;
      const cx = to.x + (rect[0] + rect[2] / 2 - popRect[0] - popRect[2] / 2) * k;
      const cy = to.y + (rect[1] + rect[3] / 2 - popRect[1] - popRect[3] / 2) * k + Math.sin(now * 1.3 + popRect[0]) * 3;
      const f = box.firstChild;
      f.style.width = `${w}px`;
      f.style.height = `${h}px`;
      box.style.transform = `translate(${cx - w / 2}px, ${cy - h / 2}px) scale(${lerp(1.16, 1, e)})`;
      box.style.transformOrigin = `${w / 2}px ${h / 2}px`;
      box.style.opacity = e * (1 - q);
    },
    { d: 0.3, od: 0.2 },
  );
}

/** A white pill with an icon and a word. */
export function pill(V, t, out, icon, label, x, y, { align = 'left', style = '' } = {}) {
  V.custom(
    t,
    out,
    `<div class="pill" style="${align === 'center' ? 'transform:translate(-50%,-50%);' : 'transform:translate(0,-50%);'}${style}">${icon ? svg(icon) : ''}${label}</div>`,
    (box, now, p, q) => {
      const e = E.back(p);
      box.style.opacity = clamp(p * 2) * (1 - q);
      box.style.transform = `translate(${x}px, ${y + (1 - e) * 34 - q * 18 + Math.sin(now * 1.2 + x) * 3}px) scale(${lerp(0.8, 1, e)})`;
      box.style.filter = q > 0 ? `blur(${q * 9}px)` : 'none';
    },
    { d: 0.45 },
  );
  V.sound(t, 'tick');
}

/** Paper confetti from two corners of the phone. */
export function confetti(V, t, out, colors, [cx, cy] = [960, 420]) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const bits = Array.from({ length: 90 }, (_, i) => ({
    a: -Math.PI / 2 + (rnd() - 0.5) * 2.5,
    v: 620 + rnd() * 980,
    r: rnd() * 720 - 360,
    w: 10 + rnd() * 14,
    h: 16 + rnd() * 18,
    c: colors[i % colors.length],
    s: 1.5 + rnd() * 3,
  }));
  V.custom(
    t,
    Math.min(out, t + 2.6),
    bits.map((b) => `<i style="position:absolute;width:${b.w}px;height:${b.h}px;border-radius:3px;background:${b.c}"></i>`).join(''),
    (box, now, _, q) => {
      const s = now - t;
      bits.forEach((b, i) => {
        const drag = (1 - Math.exp(-1.9 * s)) / 1.9;
        const x = cx + Math.cos(b.a) * b.v * drag;
        const y = cy + Math.sin(b.a) * b.v * drag + 330 * s * s * 0.62;
        box.children[i].style.transform = `translate(${x}px, ${y}px) rotate(${b.r * s}deg) scaleY(${Math.cos(s * b.s * 3)})`;
      });
      box.style.opacity = clamp(s * 12) * (1 - clamp((s - 1.9) / 0.8)) * (1 - q);
    },
    { layer: 'pop' },
  );
}

/** Hearts rising from a tap. */
export function hearts(V, t, at, color) {
  const set = [-1, 0.35, 1, -0.4, 0.75].map((dx, i) => ({ dx: dx * 90, d: i * 0.09, k: [1, 1.5, 0.9, 0.75, 1.15][i] }));
  V.custom(
    t,
    t + 1.6,
    set.map(() => `<svg viewBox="0 0 24 24" width="64" height="64" style="position:absolute;left:-32px;top:-32px;fill:${color}"><path d="${ICON.heart}"/></svg>`).join(''),
    (box, now) => {
      const [x, y] = at.phone ? V.project(at.phone, now) : at;
      set.forEach((h, i) => {
        const p = clamp((now - t - h.d) / 1.3);
        const c = box.children[i];
        c.style.opacity = p > 0 ? clamp(p * 8) * (1 - E.in(p)) : 0;
        c.style.transform = `translate(${x + h.dx * E.out(p) + Math.sin(p * 7 + i) * 12}px, ${y - 330 * E.out(p) * h.k ** 0.4}px) scale(${h.k * E.back(clamp(p * 3))})`;
      });
    },
  );
}
