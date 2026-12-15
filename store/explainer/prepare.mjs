// Voice-over → timing file.
//
//   node prepare.mjs <app> <lang> <words.json>
//
// <words.json> is the ElevenLabs transcript of assets/audio/vo_<app>_<lang>.mp3
// ([{text,start,end}] with the script's [pause] tags). Each [pause] ends a
// scene; the cut is made in the middle of the silence found there. Writes
// narration/<app>.<lang>.json.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Integrated loudness of an audio file, in LUFS. */
export function loudness(audio) {
  const out = spawnSync('ffmpeg', ['-hide_banner', '-i', path.join(here, audio), '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return +out.match(/I:\s+(-?[\d.]+) LUFS/)[1];
}

/** The scenes of one recording: what is said in each, and where to cut. */
export function segments(audio, wordsFile) {
  let raw = JSON.parse(fs.readFileSync(wordsFile, 'utf8'));
  raw = (Array.isArray(raw) ? raw : raw.words).filter((w) => (w.type ?? 'word') === 'word');

  const probe = spawnSync('ffmpeg', ['-hide_banner', '-i', path.join(here, audio), '-af', 'silencedetect=noise=-38dB:d=0.3', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const silences = [];
  for (const m of probe.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)) silences.push([+m[1], +m[2]]);
  const [, hh, mm, ss] = probe.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const duration = +hh * 3600 + +mm * 60 + +ss;

  const scenes = [[]];
  const pauses = [];
  for (const w of raw) {
    if (/^\[pause\]$/i.test(w.text)) {
      pauses.push((w.start + w.end) / 2);
      scenes.push([]);
    } else if (!/^\[.*\]$/.test(w.text)) {
      scenes.at(-1).push({ w: w.text, s: w.start, e: w.end });
    }
  }
  // The longest silence near each pause.
  const cuts = pauses.map((p) => {
    const near = silences.filter(([a, b]) => a < p + 0.7 && b > p - 0.7).sort((x, y) => y[1] - y[0] - (x[1] - x[0]));
    if (!near.length) throw new Error(`no silence near ${p}`);
    return near[0];
  });

  return {
    duration,
    scenes: scenes.map((words, i) => ({
      a: i === 0 ? Math.max(0, words[0].s - 0.1) : cuts[i - 1][1],
      b: i === cuts.length ? duration : cuts[i][0],
      cutA: i === 0 ? 0 : (cuts[i - 1][0] + cuts[i - 1][1]) / 2,
      cutB: i === cuts.length ? duration : (cuts[i][0] + cuts[i][1]) / 2,
      words,
    })),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [app, lang, wordsFile] = process.argv.slice(2);
  const audio = `assets/audio/vo_${app}_${lang}.mp3`;
  const { duration, scenes: out } = segments(audio, wordsFile);
  const script = path.join(here, `scripts/${lang}.json`);
  const cues = fs.existsSync(script) ? JSON.parse(fs.readFileSync(script, 'utf8'))[app].cues : undefined;
  fs.mkdirSync(path.join(here, 'narration'), { recursive: true });
  fs.writeFileSync(path.join(here, `narration/${app}.${lang}.json`), JSON.stringify({ app, lang, audio, duration, cues, scenes: out }, null, 1));
  for (const [i, s] of out.entries()) console.log(i + 1, s.a.toFixed(2), s.b.toFixed(2), s.words.map((w) => w.w).join(' '));
}
