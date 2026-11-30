// Shared engine behind both apps' tool/gen_logo.mjs (SPEC §9.25 A).
//
// Input: the owner's logo artwork — a rounded, colour-graded tile (royal blue
// for Wedbook Agent, wine for Wedbook Matrimony) on a white canvas, carrying
// white artwork: two interlocked rings with the ♂ and ♀ signs and the serif
// wordmark "Wedbook™".
//
// What it does
//   1. finds the tile on the canvas (its saturated colour) and measures the
//      radius of its rounded corners;
//   2. fits a smooth polynomial colour model to the tile's background (the
//      blue / wine gradient, away from the artwork), so the rebuilt tile has
//      no JPEG blocks and can be extended to a square or full bleed;
//   3. keys the white artwork out of that background: every pixel becomes
//      `alpha × artwork + (1 − alpha) × background`, so edges carry no halo;
//   4. renders the square tile, the adaptive-icon layers, the rings-only mark
//      and the splash image.
//
// Uses the backend's `sharp` install so nothing new has to be installed.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from '../../backend/node_modules/sharp/lib/index.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (lo, hi, v) => {
  const t = clamp01((v - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};
const hex = (rgb) =>
  '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();

/** Solves A x = b (Gaussian elimination with partial pivoting). */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Every monomial u^i v^j with i + j ≤ 4 (15 terms) — enough for a vignette. */
const DEGREE = 4;
const TERMS = [];
for (let d = 0; d <= DEGREE; d++) for (let i = d; i >= 0; i--) TERMS.push([i, d - i]);
function basis(u, v, out) {
  for (let k = 0; k < TERMS.length; k++) out[k] = u ** TERMS[k][0] * v ** TERMS[k][1];
  return out;
}

/**
 * Builds every logo file for one app.
 * @param {object} o
 * @param {string} o.src          the artwork (JPEG/PNG)
 * @param {string} o.appDir       the Flutter app's directory
 * @param {'transparent'|'tile'} o.markStyle
 *        'transparent': logo_mark.png = the rings alone on transparency, 720 × 432
 *        (Wedbook Agent shows it on its blue headers); 'tile': the rings alone on
 *        the tile, 256 × 256 (Wedbook Matrimony shows it below 64 px).
 * @param {string[]} [o.copyMarkTo]  extra paths that get a copy of logo_mark.png
 */
export async function buildLogo({ src, appDir, markStyle, copyMarkTo = [] }) {
  const res = path.join(appDir, 'android', 'app', 'src', 'main', 'res');
  const logoDir = path.join(appDir, 'assets', 'logo');

  // ------------------------------------------------------------ 1. the tile
  const img = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = img.info.width;
  const H = img.info.height;
  const at = (x, y, c) => img.data[(y * W + x) * 3 + c];
  /** The tile's colour: saturated and not bright (the canvas and artwork are neither). */
  const isTile = (x, y) => {
    const r = at(x, y, 0), g = at(x, y, 1), b = at(x, y, 2);
    const mx = Math.max(r, g, b);
    return mx - Math.min(r, g, b) > 45 && mx < 215;
  };
  let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!isTile(x, y)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) throw new Error('No coloured tile found in the artwork');
  const tile = { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  const tcx = tile.left + tile.width / 2;
  const tcy = tile.top + tile.height / 2;

  // Corner radius: walk in along each corner's diagonal until the tile starts;
  // a circular corner of radius R meets the diagonal at R(1 − 1/√2).
  const diag = [];
  for (const [sx, sy, dx, dy] of [
    [tile.left, tile.top, 1, 1],
    [tile.left + tile.width - 1, tile.top, -1, 1],
    [tile.left, tile.top + tile.height - 1, 1, -1],
    [tile.left + tile.width - 1, tile.top + tile.height - 1, -1, -1],
  ]) {
    let t = 0;
    while (t < 200 && !isTile(sx + dx * t, sy + dy * t)) t++;
    diag.push(t);
  }
  const radius = (diag.reduce((a, b) => a + b, 0) / diag.length) / (1 - Math.SQRT1_2);
  const CORNER = Math.round((radius / tile.width) * 1000) / 1000;
  console.log(
    `tile x ${tile.left}..${x1} y ${tile.top}..${y1} (${tile.width} × ${tile.height}), corner radius ${radius.toFixed(1)} px = ${CORNER} of the width`,
  );

  /** Signed distance (source px) from the tile's rounded outline; negative inside. */
  const sdf = (sx, sy) => {
    const qx = Math.abs(sx - tcx) - (tile.width / 2 - radius);
    const qy = Math.abs(sy - tcy) - (tile.height / 2 - radius);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
  };

  // ------------------------------------------------------------ 2. the background model
  // "Clean" background: tile colour with no artwork within R px.
  const R = 6;
  const art0 = new Uint8Array(W * H);
  for (let y = tile.top; y <= y1; y++) for (let x = tile.left; x <= x1; x++) art0[y * W + x] = isTile(x, y) ? 0 : 1;
  const near = new Uint8Array(W * H);
  for (let y = tile.top; y <= y1; y++) {
    for (let x = tile.left; x <= x1; x++) {
      if (!art0[y * W + x]) continue;
      for (let yy = Math.max(0, y - R); yy <= Math.min(H - 1, y + R); yy++) {
        for (let xx = Math.max(0, x - R); xx <= Math.min(W - 1, x + R); xx++) near[yy * W + xx] = 1;
      }
    }
  }
  const uOf = (sx) => (sx - tcx) / tile.height;
  const vOf = (sy) => (sy - tcy) / tile.height;
  const nT = TERMS.length;
  const f = new Float64Array(nT);
  let coef = null;
  for (let pass = 0; pass < 3; pass++) {
    const AtA = Array.from({ length: nT }, () => new Array(nT).fill(0));
    const Atb = [0, 1, 2].map(() => new Array(nT).fill(0));
    let n = 0;
    let sq = 0;
    for (let y = tile.top; y <= y1; y += 1) {
      for (let x = tile.left; x <= x1; x += 1) {
        if (near[y * W + x] || !isTile(x, y) || sdf(x, y) > -10) continue;
        basis(uOf(x), vOf(y), f);
        if (coef) {
          let off = 0;
          for (let c = 0; c < 3; c++) {
            let m = 0;
            for (let k = 0; k < nT; k++) m += coef[c][k] * f[k];
            off = Math.max(off, Math.abs(m - at(x, y, c)));
          }
          if (off > 12) continue;
          sq += off * off;
        }
        for (let i = 0; i < nT; i++) {
          for (let j = 0; j < nT; j++) AtA[i][j] += f[i] * f[j];
          for (let c = 0; c < 3; c++) Atb[c][i] += f[i] * at(x, y, c);
        }
        n++;
      }
    }
    coef = [0, 1, 2].map((c) => solve(AtA, Atb[c]));
    console.log(`background model pass ${pass + 1}: ${n} samples${pass ? `, rms ${Math.sqrt(sq / n).toFixed(2)}` : ''}`);
  }
  const bgAt = (u, v, out) => {
    basis(u, v, f);
    for (let c = 0; c < 3; c++) {
      let m = 0;
      for (let k = 0; k < nT; k++) m += coef[c][k] * f[k];
      out[c] = m;
    }
    return out;
  };
  {
    const t = [0, 0, 0];
    console.log(
      `background centre ${hex(bgAt(0, 0, t))}  top-left ${hex(bgAt(-0.45, -0.45, t))}  bottom-right ${hex(bgAt(0.45, 0.45, t))}`,
    );
  }

  // ------------------------------------------------------------ 3. key the artwork
  // The artwork's colour: the mean of its bright core.
  const fg = (() => {
    const s = [0, 0, 0];
    let n = 0;
    for (let y = tile.top; y <= y1; y++) {
      for (let x = tile.left; x <= x1; x++) {
        if (sdf(x, y) > -10) continue;
        const mn = Math.min(at(x, y, 0), at(x, y, 1), at(x, y, 2));
        if (mn < 205) continue;
        for (let c = 0; c < 3; c++) s[c] += at(x, y, c);
        n++;
      }
    }
    return s.map((v) => v / Math.max(1, n));
  })();
  console.log(`artwork colour ${hex(fg)}`);

  // Work at 2× so the keyed edges stay smooth when scaled up to 1024 px.
  const K = 2;
  const ww = tile.width * K;
  const wh = tile.height * K;
  const up = await sharp(src)
    .removeAlpha()
    .extract(tile)
    .resize(ww, wh, { kernel: 'mitchell' })
    .raw()
    .toBuffer();
  const N = ww * wh;
  const art = Buffer.alloc(N * 4); // keyed artwork, RGBA
  const sil = new Float32Array(N); // its silhouette (0..1), for the monochrome icon and geometry
  {
    const b = [0, 0, 0];
    for (let y = 0; y < wh; y++) {
      const sy = tile.top + (y + 0.5) / K - 0.5;
      for (let x = 0; x < ww; x++) {
        const sx = tile.left + (x + 0.5) / K - 0.5;
        const inside = smooth(0, 3, -sdf(sx, sy) - 6); // keep the canvas out
        if (inside <= 0) continue;
        bgAt(uOf(sx), vOf(sy), b);
        const i = y * ww + x;
        let dot = 0, len = 0;
        for (let c = 0; c < 3; c++) {
          dot += (up[i * 3 + c] - b[c]) * (fg[c] - b[c]);
          len += (fg[c] - b[c]) ** 2;
        }
        const along = clamp01(dot / len);
        // Below ~6 % is JPEG noise on the background, not artwork.
        const alpha = clamp01((along - 0.06) / 0.88) * inside;
        if (alpha <= 0.003) continue;
        for (let c = 0; c < 3; c++) {
          const v = b[c] + (up[i * 3 + c] - b[c]) / Math.max(alpha, 0.35);
          art[i * 4 + c] = Math.round(Math.max(0, Math.min(255, v)));
        }
        art[i * 4 + 3] = Math.round(alpha * 255);
        sil[i] = alpha;
      }
    }
  }

  // ------------------------------------------------------------ 4. geometry
  const strong = (i) => sil[i] > 0.5;
  const rowRuns = [];
  {
    let start = -1;
    for (let y = 0; y <= wh; y++) {
      let on = false;
      if (y < wh) for (let x = 0; x < ww && !on; x++) on = strong(y * ww + x);
      if (on && start < 0) start = y;
      if (!on && start >= 0) {
        if (rowRuns.length && start - rowRuns[rowRuns.length - 1][1] <= 3 * K) rowRuns[rowRuns.length - 1][1] = y - 1;
        else rowRuns.push([start, y - 1]);
        start = -1;
      }
    }
  }
  if (rowRuns.length < 2) throw new Error(`Expected the rings and the wordmark as two rows, found ${rowRuns.length}`);
  const boundsOf = (yFrom, yTo) => {
    let bx0 = ww, bx1 = -1, by0 = wh, by1 = -1;
    for (let y = yFrom; y <= yTo; y++) {
      for (let x = 0; x < ww; x++) {
        if (!strong(y * ww + x)) continue;
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
    }
    return { x0: bx0, x1: bx1, y0: by0, y1: by1 };
  };
  const rings = boundsOf(rowRuns[0][0], rowRuns[0][1]);
  const ringsCut = Math.round((rowRuns[0][1] + rowRuns[1][0]) / 2);
  const all = boundsOf(0, wh - 1);
  console.log(`rings ${JSON.stringify(rings)}  all ${JSON.stringify(all)}  (working px, ×${K})`);

  // Smallest circle around all strong artwork (Bădoiu–Clarkson), working px.
  const circle = (() => {
    const pts = [];
    for (let y = 0; y < wh; y++) {
      let first = -1, last = -1;
      for (let x = 0; x < ww; x++) {
        if (!strong(y * ww + x)) continue;
        if (first < 0) first = x;
        last = x;
      }
      if (first >= 0) pts.push([first, y], [last, y]);
    }
    let cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    let cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    for (let it = 1; it <= 3000; it++) {
      let far = pts[0], best = -1;
      for (const p of pts) {
        const d = (p[0] - cx) ** 2 + (p[1] - cy) ** 2;
        if (d > best) {
          best = d;
          far = p;
        }
      }
      cx += (far[0] - cx) / (it + 1);
      cy += (far[1] - cy) / (it + 1);
    }
    let r = 0;
    for (const p of pts) r = Math.max(r, Math.hypot(p[0] - cx, p[1] - cy));
    return { cx, cy, r };
  })();

  // ------------------------------------------------------------ 5. render
  const SIZE = 1024;
  const rgba = (buf) => sharp(buf, { raw: { width: ww, height: wh, channels: 4 } });
  const monoBuf = Buffer.alloc(N * 4);
  for (let i = 0; i < N; i++) monoBuf[i * 4 + 3] = Math.round(smooth(0.25, 0.75, sil[i]) * 255);

  /** A layer (working px) placed on a transparent cw × ch canvas: working (ax, ay) → canvas (cx, cy). */
  async function place(layer, { cw, ch, scale, ax, ay, cx, cy, rows = wh }) {
    const w = Math.max(1, Math.round(ww * scale));
    const h = Math.max(1, Math.round(rows * scale));
    const piece = await rgba(layer)
      .extract({ left: 0, top: 0, width: ww, height: rows })
      .resize(w, h, { kernel: 'lanczos3', fit: 'fill' })
      .png()
      .toBuffer();
    const left = Math.round(cx - ax * scale);
    const top = Math.round(cy - ay * scale);
    // Trim what falls off the canvas (sharp refuses overhanging composites).
    const cl = Math.max(0, -left), ct = Math.max(0, -top);
    const cwid = Math.min(w - cl, cw - Math.max(0, left));
    const chei = Math.min(h - ct, ch - Math.max(0, top));
    const cut = await sharp(piece).extract({ left: cl, top: ct, width: cwid, height: chei }).png().toBuffer();
    return sharp({ create: { width: cw, height: ch, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: cut, left: Math.max(0, left), top: Math.max(0, top) }])
      .png()
      .toBuffer();
  }

  /** The background gradient, full bleed: canvas px per source px = s, tile centre on the canvas centre. */
  function drawBackground(cw, ch, s) {
    const out = Buffer.alloc(cw * ch * 3);
    const t = [0, 0, 0];
    for (let y = 0; y < ch; y++) {
      const v = (y + 0.5 - ch / 2) / s / tile.height;
      for (let x = 0; x < cw; x++) {
        bgAt((x + 0.5 - cw / 2) / s / tile.height, v, t);
        const i = (y * cw + x) * 3;
        for (let c = 0; c < 3; c++) out[i + c] = Math.round(Math.max(0, Math.min(255, t[c])));
      }
    }
    return sharp(out, { raw: { width: cw, height: ch, channels: 3 } }).png().toBuffer();
  }
  const roundedMask = (w, h) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
        `<rect width="${w}" height="${h}" rx="${w * CORNER}" ry="${w * CORNER}" fill="#fff"/></svg>`,
    );

  // The square tile: the source's height mapped onto the square, the artwork
  // exactly where the source has it, the gradient extended at the sides.
  const tileScale = SIZE / tile.height; // canvas px per source px
  const background = await drawBackground(SIZE, SIZE, tileScale);
  const tileArt = await place(art, {
    cw: SIZE,
    ch: SIZE,
    scale: tileScale / K,
    ax: 0,
    ay: 0,
    cx: SIZE / 2 - (tile.width / 2) * tileScale,
    cy: 0,
  });
  // Full bleed (no rounded corners): the Play Store icon — Play rounds it itself.
  const square = await sharp(background).ensureAlpha().composite([{ input: tileArt, left: 0, top: 0 }]).png().toBuffer();
  const full = await sharp(square)
    .composite([{ input: roundedMask(SIZE, SIZE), left: 0, top: 0, blend: 'dest-in' }])
    .png()
    .toBuffer();

  // Adaptive icon: full-bleed gradient behind; the artwork inside the 66/108
  // safe circle (drawn to 62/108 so nothing touches the launcher's mask).
  const SAFE = (62 / 108) * SIZE;
  const fgPlace = { cw: SIZE, ch: SIZE, scale: SAFE / 2 / circle.r, ax: circle.cx, ay: circle.cy, cx: SIZE / 2, cy: SIZE / 2 };
  const foreground = await place(art, fgPlace);
  const monochrome = await place(monoBuf, fgPlace);

  // The rings alone.
  const ringsW = rings.x1 - rings.x0 + 1;
  const ringsCx = (rings.x0 + rings.x1 + 1) / 2;
  const ringsCy = (rings.y0 + rings.y1 + 1) / 2;
  let mark;
  let markW;
  let markH;
  if (markStyle === 'transparent') {
    markW = 720;
    markH = 432;
    mark = await place(art, {
      cw: markW,
      ch: markH,
      scale: (markW * 0.92) / ringsW,
      ax: ringsCx,
      ay: ringsCy,
      cx: markW / 2,
      cy: markH / 2,
      rows: ringsCut,
    });
  } else {
    markW = markH = SIZE;
    const ringsOnly = await place(art, {
      cw: SIZE,
      ch: SIZE,
      scale: (SIZE * 0.8) / ringsW,
      ax: ringsCx,
      ay: ringsCy,
      cx: SIZE / 2,
      cy: SIZE / 2,
      rows: ringsCut,
    });
    mark = await sharp(background)
      .ensureAlpha()
      .composite([
        { input: ringsOnly, left: 0, top: 0 },
        { input: roundedMask(SIZE, SIZE), left: 0, top: 0, blend: 'dest-in' },
      ])
      .png()
      .toBuffer();
    markW = markH = 256;
  }

  // ------------------------------------------------------------ 6. write
  const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  async function write(buf, w, file, h = w) {
    await mkdir(path.dirname(file), { recursive: true });
    await sharp(buf).resize(w, h, { kernel: 'lanczos3' }).png({ compressionLevel: 9 }).toFile(file);
    console.log(`${path.relative(appDir, file)}  ${w}${h === w ? '' : ` × ${h}`} px`);
  }
  await write(full, 512, path.join(logoDir, 'logo.png'));
  await write(full, 1024, path.join(logoDir, 'logo_1024.png'));
  // Not bundled in the app (pubspec lists logo.png / logo_mark.png only).
  await write(square, 1024, path.join(logoDir, 'logo_square_1024.png'));
  await write(mark, markW, path.join(logoDir, 'logo_mark.png'), markH);
  for (const extra of copyMarkTo) await write(mark, markW, extra, markH);
  for (const [density, factor] of Object.entries(DENSITIES)) {
    const mip = path.join(res, `mipmap-${density}`);
    await write(full, 48 * factor, path.join(mip, 'ic_launcher.png'));
    await write(background, 108 * factor, path.join(mip, 'ic_launcher_background.png'));
    await write(foreground, 108 * factor, path.join(mip, 'ic_launcher_foreground.png'));
    await write(monochrome, 108 * factor, path.join(mip, 'ic_launcher_monochrome.png'));
    await write(full, 96 * factor, path.join(res, `drawable-${density}`, 'launch_logo.png'));
  }
  console.log(`done — corner fraction ${CORNER} (keep AppLogo's corner constant in step)`);
  return { corner: CORNER };
}
