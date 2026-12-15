// The sound track: the voice laid scene by scene, the music ducked under it,
// and small synthesised effects (clicks, pops, swishes) where the film has them.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const RATE = 48000;

/** Small sounds made from scratch — nothing to license. */
const synth = (() => {
  let seed = 1234567;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const make = (secs, f) => {
    const n = Math.round(secs * RATE);
    const a = new Float32Array(n);
    const st = {};
    for (let i = 0; i < n; i++) a[i] = f(i / RATE, i / n, st);
    return a;
  };
  const sin = (f, t) => Math.sin(2 * Math.PI * f * t);
  const low = (st, x, k, key = 'l') => (st[key] = (st[key] ?? 0) + k * (x - (st[key] ?? 0)));
  return {
    click: make(0.09, (t, p, s) => (low(s, noise(), 0.5) * Math.exp(-t * 260) * 0.8 + sin(1650, t) * Math.exp(-t * 120) * 0.35 + (t > 0.045 ? sin(2100, t) * Math.exp(-(t - 0.045) * 170) * 0.22 : 0)) * 0.5),
    key: make(0.04, (t, p, s) => (low(s, noise(), 0.35) * Math.exp(-t * 320) * 0.6 + sin(1200, t) * Math.exp(-t * 260) * 0.2) * 0.22),
    tick: make(0.07, (t) => sin(1320, t) * Math.exp(-t * 85) * 0.14),
    pop: make(0.16, (t) => Math.sin(2 * Math.PI * (340 * t + 1900 * t * t)) * Math.exp(-t * 26) * Math.min(1, t * 400) * 0.26),
    switch: make(0.1, (t, p, s) => (low(s, noise(), 0.4) * Math.exp(-t * 220) * 0.5 + sin(880, t) * Math.exp(-t * 70) * 0.22) * 0.45),
    swish: make(0.4, (t, p, s) => low(s, low(s, noise(), 0.1 + 0.25 * Math.sin(p * Math.PI)), 0.5, 'm') * Math.sin(p * Math.PI) ** 2 * 0.3),
    whoosh: make(0.75, (t, p, s) => low(s, low(s, noise(), 0.04 + 0.2 * Math.sin(p * Math.PI)), 0.5, 'm') * Math.sin(p * Math.PI) ** 2 * 0.55),
    thud: make(0.4, (t) => Math.sin(2 * Math.PI * (120 * t - 70 * t * t)) * Math.exp(-t * 11) * 0.5),
    ding: make(1.2, (t) => (sin(1174.7, t) + 0.4 * sin(2349.3, t)) * Math.exp(-t * 4.6) * Math.min(1, t * 300) * 0.16),
    chime: make(2.2, (t) => [523.25, 659.25, 783.99, 1046.5].reduce((v, f, i) => {
      const u = t - i * 0.085;
      return v + (u > 0 ? (sin(f, u) + 0.25 * sin(f * 2, u)) * Math.exp(-u * 2.9) * Math.min(1, u * 260) : 0);
    }, 0) * 0.11),
  };
})();

function wav(samples) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36);
  b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return b;
}

export function mix({ here, app, lang, info, out }) {
  const dir = path.dirname(out);
  const total = info.duration;

  const fx = new Float32Array(Math.ceil(total * RATE));
  for (const { t, type } of info.sfx) {
    const s = synth[type];
    if (!s) throw new Error(`no sound "${type}"`);
    const at = Math.round(t * RATE);
    for (let i = 0; i < s.length; i++) if (at + i >= 0 && at + i < fx.length) fx[at + i] += s[i];
  }
  fs.writeFileSync(path.join(dir, 'fx.wav'), wav(fx));

  const ffmpeg = (inputs, graph, file) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...inputs.flatMap((i) => ['-i', i]), '-filter_complex', graph.join(';'), '-map', '[out]', '-ar', `${RATE}`, file], { encoding: 'utf8' });
    if (r.status) throw new Error(r.stderr);
    // ffmpeg can end a mix early without an error; a short track would cut the film.
    const length = +spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout;
    if (Math.abs(length - total) > 0.2) throw new Error(`${path.basename(file)} lasts ${length} s, the film ${total} s`);
  };

  // 1. The voice on its own. Each scene's words start at `vo`; the cut sits in
  // the silence around them. Written to a file, so the mix below starts from a
  // clean clock (in one go, the cuts upset it and the sound ended early).
  const n = info.scenes.length;
  // A scene may come from a later recording (splice.mjs), at its own level.
  const main = `assets/audio/vo_${app}_${lang}.mp3`;
  const files = [...new Set(info.scenes.map((s) => s.audio ?? main))];
  const voice = path.join(dir, 'voice.wav');
  ffmpeg(files.map((f) => path.join(here, f)), [
    ...info.scenes.map((s, i) => `[${files.indexOf(s.audio ?? main)}:a]atrim=${s.cutA}:${s.cutB},asetpts=PTS-STARTPTS,volume=${s.gain ?? 0}dB,afade=t=in:d=0.02,adelay=${Math.round(Math.max(0, s.vo - (s.a - s.cutA)) * 1000)}:all=1[v${i}]`),
    `${info.scenes.map((_, i) => `[v${i}]`).join('')}amix=inputs=${n}:duration=longest:normalize=0,highpass=f=75,acompressor=threshold=-34dB:ratio=2.2:attack=8:release=160,loudnorm=I=-16:TP=-1.5:LRA=7,aresample=${RATE},aformat=channel_layouts=stereo,apad=whole_dur=${total}[out]`,
  ], voice);

  // 2. Music under it and the effects on top. The music lasts 100 s; a longer
  // film slides from 94 s back to 22 s.
  const music = total > 97
    ? ['[1:a]asplit[m1][m2]', '[m1]atrim=0:94,asetpts=PTS-STARTPTS[ma]', '[m2]atrim=22:100,asetpts=PTS-STARTPTS[mb]', '[ma][mb]acrossfade=d=4:c1=qsin:c2=qsin[music]']
    : ['[1:a]anull[music]'];
  ffmpeg([voice, path.join(here, 'assets/audio/music.mp3'), path.join(dir, 'fx.wav')], [
    '[0:a]asplit[vo][key]',
    ...music,
    `[music]aresample=${RATE},aformat=channel_layouts=stereo,volume=-12dB,afade=t=in:d=0.4,afade=t=out:st=${total - 2.4}:d=2.4[m]`,
    '[m][key]sidechaincompress=threshold=0.02:ratio=3.2:attack=60:release=650[duck]',
    '[2:a]aformat=channel_layouts=stereo,volume=-5dB[fx]',
    '[vo][duck][fx]amix=inputs=3:duration=first:normalize=0,alimiter=limit=0.89:level=false[out]',
  ], out);
}
