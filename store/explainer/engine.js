// The stage for the explainer videos: a deterministic timeline. Everything on
// screen is a pure function of the time, so `render(t)` can draw any frame in
// any order (render.mjs films them one by one).
//
// Phone coordinates are the app's logical pixels (360 × 780), as in the
// shots.json files written by the two explainer_shots.dart captures.

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, p) => a + (b - a) * p;
export const E = {
  lin: (p) => p,
  out: (p) => 1 - (1 - p) ** 3,
  in: (p) => p ** 3,
  inOut: (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2),
  expo: (p) => (p >= 1 ? 1 : 1 - 2 ** (-10 * p)),
  back: (p) => 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2,
};
/** 0 → 1 over [t0, t0+d]. */
export const prog = (t, t0, d, ease = E.out) => ease(clamp((t - t0) / d));

const U = 1.5; // css px per logical pixel inside the phone
const SW = 360 * U;
const SH = 780 * U;

const el = (cls, parent, html) => {
  const d = document.createElement('div');
  d.className = cls;
  if (html != null) d.innerHTML = html;
  parent?.appendChild(d);
  return d;
};

const STATUS = `<span class="time">9:41</span><span class="sys">
<svg viewBox="0 0 18 12" width="27"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>
<svg viewBox="0 0 17 12" width="26"><path d="M8.5 2.4c2.3 0 4.4.9 5.9 2.4l1.2-1.3A10 10 0 0 0 8.5.6 10 10 0 0 0 1.4 3.5l1.2 1.3a8.4 8.4 0 0 1 5.9-2.4Zm0 3.8c1.3 0 2.5.5 3.4 1.4l1.2-1.3a6.6 6.6 0 0 0-9.2 0l1.2 1.3c.9-.9 2.1-1.4 3.4-1.4Zm2 3-2 2.2-2-2.2a2.9 2.9 0 0 1 4 0Z"/></svg>
<svg viewBox="0 0 27 12" width="38"><rect x=".6" y=".6" width="22" height="10.8" rx="3" fill="none" stroke="currentColor" stroke-width="1.1"/><rect x="2.2" y="2.2" width="16" height="7.6" rx="1.7"/><rect x="24" y="4" width="2" height="4" rx="1"/></svg></span>`;

const CURSOR = `<svg viewBox="0 0 64 64" width="96" height="96"><defs><linearGradient id="cg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#55585f"/><stop offset="1" stop-color="#17191d"/></linearGradient></defs><path d="M9 7.5 54 27.2c2.6 1.1 2.4 4.8-.3 5.6L35.6 38a5 5 0 0 0-3.3 3l-6.6 17.4c-1 2.6-4.7 2.5-5.5-.2L5.4 11c-.7-2.4 1.4-4.4 3.6-3.5Z" fill="url(#cg)" stroke="#fff" stroke-width="5" stroke-linejoin="round"/></svg>`;

export class Video {
  constructor({ app, narration, shots, brand, lead = 0.35, tail = 0.5, leads = {}, tails = {} }) {
    this.app = app;
    this.shots = shots;
    this.brand = brand;
    this.base = `build/shots/${app}/`;
    this.items = [];
    this.sfx = [];
    this.moves = [];
    this.screens = [];
    this.cursorMoves = [];
    this.clicks = [];
    this.cursorShow = [];

    // Scenes follow the voice: lead-in, the spoken part, a breath.
    let T = 0;
    this.scenes = narration.scenes.map((s, i) => {
      const id = i + 1;
      const t0 = T;
      const vo = t0 + (leads[id] ?? lead);
      const t1 = vo + (s.b - s.a) + (tails[id] ?? tail);
      T = t1;
      const cues = narration.cues?.[id] ?? {};
      return {
        id,
        t0,
        t1,
        vo,
        voEnd: vo + (s.b - s.a),
        seg: s,
        /** When `word` (its nth use) is said; other languages map it in `cues`. */
        at: (word, n = 0) => {
          // In another language the cue names that language's word for it:
          // "word", "word#1" (its second use) or "word+0.2" (seconds later).
          const cue = cues[n ? `${word}#${n}` : word];
          const [, say, nth, plus] = cue ? cue.match(/^(.*?)(?:#(\d+))?(?:\+([\d.]+))?$/) : [0, word, n, 0];
          const norm = (w) => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
          const hits = s.words.filter((w) => norm(w.w) === norm(say));
          if (!hits[+(nth ?? 0)]) throw new Error(`scene ${id}: "${say}" #${nth ?? 0} (${word}) is not said`);
          return vo + (hits[+(nth ?? 0)].s - s.a) + +(plus ?? 0);
        },
      };
    });
    this.duration = T;
    this.#stage();
  }

  scene(i) {
    return this.scenes[i - 1];
  }

  shotRect(name, key) {
    const r = this.shots[name]?.[key];
    if (!r?.length) throw new Error(`no rect ${name}.${key}`);
    return r;
  }

  #stage() {
    const s = (this.stage = document.getElementById('stage'));
    s.style.setProperty('--brand', this.brand.main);
    s.style.setProperty('--brand2', this.brand.accent);
    s.style.setProperty('--deep', this.brand.deep);
    this.glowA = el('glow', s);
    this.glowB = el('glow', s);
    // An eased fall-off, so the glow has no visible edge.
    const soft = (rgb, a) => `radial-gradient(closest-side, ${Array.from({ length: 13 }, (_, i) => `rgba(${rgb},${(a * (0.5 + 0.5 * Math.cos((Math.PI * i) / 12))).toFixed(3)}) ${((i / 12) * 100).toFixed(1)}%`).join(',')})`;
    this.glowA.style.background = soft(...this.brand.glowA);
    this.glowB.style.background = soft(...this.brand.glowB);
    this.back = el('layer', s);
    this.phoneLayer = el('layer persp', s);
    this.ghosts = [-1, 1].map((side) => {
      const g = el('phone ghost', this.phoneLayer);
      const img = document.createElement('img');
      el('screen', g).appendChild(img);
      return { el: g, img, side };
    });
    this.phone = el('phone', this.phoneLayer, '<i class="b b1"></i><i class="b b2"></i><i class="b b3"></i><i class="b b4"></i>');
    this.screenEl = el('screen', this.phone);
    this.imgPrev = this.#img(this.screenEl);
    this.shade = el('shade', this.screenEl);
    this.imgCur = this.#img(this.screenEl);
    this.imgTop = this.#img(this.screenEl);
    this.status = el('status', this.screenEl, STATUS);
    this.popLayer = el('layer', s);
    this.textLayer = el('layer', s);
    this.frontLayer = el('layer', s);
    this.ring = el('ring', s);
    this.cursor = el('cursor', s, CURSOR);
    this.noteEl = el('note', s);
    el('grain', s);
  }

  #img(parent) {
    const i = document.createElement('img');
    i.draggable = false;
    parent.appendChild(i);
    return i;
  }

  // ------------------------------------------------------------- authoring

  /** Glides the phone to `pose` ({x,y,s,ry,rx,rz,o,g}) starting at `t`. */
  move(t, pose, d = 0.9, ease = E.inOut) {
    this.moves.push({ t, pose, d, ease });
    return this;
  }

  /** Shows `src` (a shot name, or {seq,n,t0,t1,from,to,ease}) from `t` on. */
  screen(t, src, { tr = 'fade', d = 0.35, light = false, top = 0 } = {}) {
    this.screens.push({ t, src, tr, d, light, top });
    if (tr === 'push' || tr === 'sheet') this.sfx.push({ t, type: 'swish' });
    return this;
  }

  srcAt(src, t) {
    if (typeof src === 'function') return this.srcAt(src(t), t);
    if (typeof src === 'string') return `${this.base}${src}.png`;
    const p = prog(t, src.t0, src.t1 - src.t0, src.ease ?? E.lin);
    const from = src.from ?? 0;
    const to = src.to ?? src.n - 1;
    return `${this.base}${src.seq}_${String(Math.round(lerp(from, to, p))).padStart(3, '0')}.png`;
  }

  poseAt(t) {
    let pose = { x: 960, y: 2000, s: 0.74, ry: 0, rx: 0, rz: 0, o: 1, g: 0 };
    for (let i = 0; i < this.moves.length; i++) {
      const m = this.moves[i];
      if (t < m.t) break;
      const next = this.moves[i + 1]?.t ?? Infinity;
      const p = prog(Math.min(t, next), m.t, m.d, m.ease);
      const from = pose;
      pose = { ...from };
      for (const k of Object.keys(m.pose)) pose[k] = lerp(from[k], m.pose[k], p);
    }
    return pose;
  }

  /** Stage position of a logical phone point. */
  project([lx, ly], t) {
    const p = this.poseAt(t);
    return [p.x + (lx - 180) * U * p.s, p.y + this.#float(t) + (ly - 390) * U * p.s];
  }

  #float(t) {
    return Math.sin(t * 1.1) * 5;
  }

  /**
   * A piece of the app's screen lifts out of the phone and grows.
   * `src` as in [screen], `rect` logical [x,y,w,h]; `to` = {x,y,w} centre and
   * width on the stage, or {dx,dy,k} relative to where it sits in the phone.
   */
  pop(t, out, src, rect, to, { r = 18, d = 0.55, z = 0, back = true, sound = true, pad = 0, inset = 0, bg } = {}) {
    // `pad` takes more of the screen; `inset` adds an empty rim in colour `bg`.
    const box = el('pop', this.popLayer);
    if (bg) box.style.background = bg;
    if (z) box.style.zIndex = z;
    const clip = el('cut', box);
    Object.assign(clip.style, { position: 'absolute', overflow: 'hidden', inset: `${inset * 3}px` });
    const img = this.#img(clip);
    const [x, y, w, h] = [rect[0] - pad, rect[1] - pad, rect[2] + pad * 2, rect[3] + pad * 2];
    if (sound) this.sfx.push({ t, type: 'pop' });
    this.items.push({
      el: box,
      from: t,
      to: out + 0.35,
      draw: (now) => {
        const p = prog(now, t, d, back ? E.back : E.out);
        const q = prog(now, out, 0.32, E.in);
        const pose = this.poseAt(now);
        const k0 = U * pose.s;
        const [cx0, cy0] = this.project([x + w / 2, y + h / 2], now);
        const k1 = to.w ? to.w / w : k0 * (to.k ?? 1.5);
        const cx1 = to.x ?? cx0 + (to.dx ?? 0);
        const cy1 = (to.y ?? cy0 + (to.dy ?? 0)) + Math.sin(now * 1.3 + x) * 3;
        const k = lerp(k0, k1, p);
        box.style.width = `${(w + inset * 2) * 3}px`;
        box.style.height = `${(h + inset * 2) * 3}px`;
        box.style.borderRadius = `${r * 3}px`;
        box.style.transform = `translate(${lerp(cx0, cx1, p)}px, ${lerp(cy0, cy1, p) - q * 26}px) translate(-50%,-50%) scale(${(k / 3) * lerp(1, 0.94, q)})`;
        const lift = clamp(p);
        box.style.boxShadow = `0 ${(26 * lift * 3) / k}px ${(70 * lift * 3) / k}px rgba(30,16,24,${0.24 * lift}), 0 ${(4 * lift * 3) / k}px ${(14 * lift * 3) / k}px rgba(30,16,24,${0.12 * lift})`;
        box.style.opacity = prog(now, t, 0.12) * (1 - q);
        box.style.filter = q > 0 ? `blur(${q * 24}px)` : 'none';
        img.style.width = '1080px';
        img.style.left = `${-x * 3}px`;
        img.style.top = `${-y * 3}px`;
        this.#src(img, this.srcAt(src, now));
      },
    });
    return this;
  }

  /**
   * Two-tone headline. `lines` = [[text, bold?], …] per line (a line may hold
   * several [text, bold] runs). Words come in one after the other.
   */
  text(t, out, lines, { x = 1010, y = 470, size = 78, align = 'left', under = false, gap = 0.07, lh = 1.24, w = 900, color } = {}) {
    const box = el(`head ${align}`, this.textLayer);
    Object.assign(box.style, { left: `${x}px`, top: `${y}px`, fontSize: `${size}px`, lineHeight: lh, width: `${w}px` });
    const words = [];
    for (const line of lines) {
      const row = el('row', box);
      const runs = Array.isArray(line[0]) ? line : [line];
      for (const [text, bold] of runs) {
        for (const word of text.split(' ').filter(Boolean)) {
          const s = document.createElement('span');
          s.className = bold ? 'bold' : 'thin';
          if (bold && color) s.style.color = color;
          s.textContent = word;
          row.append(s, ' ');
          words.push(s);
        }
      }
    }
    const bar = under ? el('under', box.lastChild) : null;
    this.items.push({
      el: box,
      from: t,
      to: out + 0.35,
      draw: (now) => {
        const q = prog(now, out, 0.32, E.in);
        words.forEach((s, i) => {
          const p = prog(now, t + i * gap, 0.6, E.out);
          s.style.opacity = p;
          s.style.transform = `translateX(${(1 - p) * 34}px)`;
          s.style.filter = p < 1 ? `blur(${(1 - p) * 13}px)` : 'none';
        });
        box.style.opacity = 1 - q;
        box.style.transform = `${align === 'center' ? 'translateX(-50%) ' : ''}translateY(${-q * 24 + Math.sin(now * 0.9) * 2}px)`;
        box.style.filter = q > 0 ? `blur(${q * 12}px)` : 'none';
        if (bar) bar.style.transform = `scaleX(${prog(now, t + words.length * gap + 0.25, 0.6, E.inOut)})`;
      },
    });
    return this;
  }

  /** Any HTML, with its own `draw(el, now, inP, outP)`. */
  custom(t, out, html, draw, { layer = 'front', cls = '', d = 0.5, od = 0.32 } = {}) {
    const box = el(`custom ${cls}`, { front: this.frontLayer, back: this.back, pop: this.popLayer, text: this.textLayer }[layer], html);
    this.items.push({
      el: box,
      from: t,
      to: out + od,
      draw: (now) => draw(box, now, clamp((now - t) / d), clamp((now - out) / od)),
    });
    return box;
  }

  /** Pointer: show from `t` to `out`, then `cur(t, target, d)` glides it. */
  pointer(t, out, start) {
    this.cursorShow.push([t, out]);
    this.cursorMoves.push({ t, to: start, d: 0 });
    return this;
  }

  /** Glide to `to` ([stageX, stageY] or {phone:[lx,ly]}), arriving at `t`. */
  point(t, to, d = 0.7) {
    this.cursorMoves.push({ t: t - d, to, d });
    return this;
  }

  click(t) {
    this.clicks.push(t);
    this.sfx.push({ t, type: 'click' });
    return this;
  }

  sound(t, type) {
    this.sfx.push({ t, type });
    return this;
  }

  /** The small line at the foot of the picture: spans are [from, to, x]. */
  note(text, spans) {
    this.noteText = text;
    this.noteSpans = spans;
    return this;
  }

  // --------------------------------------------------------------- drawing

  #src(img, src) {
    if (img.dataset.src !== src) {
      img.dataset.src = src;
      img.src = src;
    }
  }

  #target(to, t) {
    return to.phone ? this.project(to.phone, t) : to;
  }

  #cursor(t) {
    const show = this.cursorShow.find(([a, b]) => t >= a && t <= b + 0.3);
    this.cursor.style.display = show ? '' : 'none';
    let ringP = 0;
    let press = 0;
    for (const c of this.clicks) {
      if (t >= c - 0.1 && t < c + 0.5) {
        press = t < c ? prog(t, c - 0.1, 0.1) : 1 - prog(t, c, 0.22);
        ringP = t >= c ? prog(t, c, 0.5, E.out) : 0;
      }
    }
    this.ring.style.display = ringP > 0 && ringP < 1 && show ? '' : 'none';
    if (!show) return;
    let pos = null;
    for (const m of this.cursorMoves) {
      if (t < m.t) break;
      const target = this.#target(m.to, t);
      if (!pos || m.d === 0) pos = target;
      else {
        const p = prog(t, m.t, m.d, E.inOut);
        // A gentle arc instead of a ruler line.
        const bend = Math.sin(p * Math.PI) * 26;
        pos = [lerp(pos[0], target[0], p) + bend * 0.5, lerp(pos[1], target[1], p) - bend];
      }
    }
    const o = prog(t, show[0], 0.25) * (1 - prog(t, show[1], 0.25));
    this.cursor.style.opacity = o;
    this.cursor.style.transform = `translate(${pos[0] - 12}px, ${pos[1] - 10}px) scale(${1 - press * 0.16})`;
    this.ring.style.opacity = (1 - ringP) * 0.55 * o;
    this.ring.style.transform = `translate(${pos[0]}px, ${pos[1]}px) translate(-50%,-50%) scale(${0.25 + ringP})`;
  }

  #phone(t) {
    const pose = this.poseAt(t);
    const off = pose.o <= 0.001 || pose.y > 1900 || pose.y < -900 || pose.x < -600 || pose.x > 2600;
    this.phone.style.display = off ? 'none' : '';
    for (const g of this.ghosts) g.el.style.display = off || pose.g < 0.01 ? 'none' : '';
    if (off) return;
    const y = pose.y + this.#float(t);
    const tf = (dx, dy, k) =>
      `translate(${pose.x + dx}px, ${y + dy}px) translate(-50%,-50%) rotateX(${pose.rx}deg) rotateY(${pose.ry}deg) rotateZ(${pose.rz}deg) scale(${pose.s * k})`;
    this.phone.style.transform = tf(0, 0, 1);
    this.phone.style.opacity = pose.o;

    let i = -1;
    while (i + 1 < this.screens.length && this.screens[i + 1].t <= t) i++;
    const cur = this.screens[Math.max(i, 0)];
    const prev = this.screens[i - 1];
    const p = prev ? prog(t, cur.t, cur.d, cur.tr === 'fade' ? E.lin : E.out) : 1;
    this.#src(this.imgCur, this.srcAt(cur.src, t));
    const moving = p < 1 && prev;
    this.imgPrev.style.display = moving ? '' : 'none';
    this.shade.style.display = 'none';
    this.imgTop.style.display = 'none';
    Object.assign(this.imgCur.style, { opacity: 1, transform: 'none', clipPath: 'none' });
    this.imgPrev.style.transform = 'none';
    if (moving) {
      this.#src(this.imgPrev, this.srcAt(prev.src, t));
      if (cur.tr === 'push' || cur.tr === 'pop') {
        const dir = cur.tr === 'push' ? 1 : -1;
        this.imgCur.style.transform = `translateX(${dir * (1 - p) * 100}%)`;
        this.imgPrev.style.transform = `translateX(${-dir * p * 30}%)`;
      } else if (cur.tr === 'sheet') {
        // The sheet slides up over a darkening screen.
        const top = cur.top * U;
        this.shade.style.display = '';
        this.shade.style.opacity = 0.54 * p;
        this.imgCur.style.clipPath = `inset(${top}px 0 0 0)`;
        this.imgCur.style.transform = `translateY(${(1 - p) * (SH - top)}px)`;
      } else {
        this.imgCur.style.opacity = p;
      }
    }
    const light = (moving && p < 0.5 ? prev : cur).light;
    this.status.style.color = light ? '#fff' : '#1b1416';

    for (const g of this.ghosts) {
      if (pose.g < 0.01) continue;
      this.#src(g.img, this.srcAt(cur.src, t));
      g.el.style.opacity = pose.g * 0.5 * pose.o;
      g.el.style.transform = tf(g.side * 215 * pose.g * pose.s, 34, 0.86);
    }
  }

  async render(t) {
    const a = t * 0.42;
    this.glowA.style.transform = `translate(${-520 + Math.sin(a) * 130}px, ${120 + Math.cos(a * 0.9) * 520}px)`;
    this.glowB.style.transform = `translate(${1220 + Math.cos(a * 0.8) * 140}px, ${80 - Math.cos(a * 0.9) * 560}px)`;
    this.#phone(t);
    for (const it of this.items) {
      const on = t >= it.from && t < it.to;
      it.el.style.display = on ? '' : 'none';
      if (on) it.draw(t);
    }
    this.#cursor(t);
    if (this.noteText) {
      const span = this.noteSpans.find(([a, b]) => t >= a && t <= b + 0.4);
      this.noteEl.textContent = this.noteText;
      this.noteEl.style.opacity = span ? Math.min(prog(t, span[0], 0.4), 1 - prog(t, span[1], 0.4)) : 0;
      if (span) this.noteEl.style.left = `${span[2]}px`;
    }
    const imgs = [...this.stage.querySelectorAll('img')].filter((i) => i.src && i.offsetParent !== null);
    await Promise.all(imgs.map((i) => i.decode().catch((e) => {
      throw new Error(`picture ${i.src}: ${e.message}`);
    })));
  }
}
