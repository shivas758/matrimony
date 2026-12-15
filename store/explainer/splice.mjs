// New sentences into an existing narration, without recording the rest again.
//
//   node splice.mjs <lang> <clip> <words.json> <app>:<scene>,<scene> [<app>:<scene>,…]
//
// <clip> is an audio file under assets/audio whose [pause]-separated sentences
// are the scenes named, in that order. Each of those scenes then plays from the
// clip, turned up or down to the loudness of the recording it joins. Cues come
// from scripts/<lang>.json. `node splice.mjs <lang> -` only refreshes the cues.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loudness, segments } from './prepare.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const [lang, clip, wordsFile, ...plan] = process.argv.slice(2);
const script = path.join(here, `scripts/${lang}.json`);
const scripts = fs.existsSync(script) ? JSON.parse(fs.readFileSync(script, 'utf8')) : {};
const file = (app) => path.join(here, `narration/${app}.${lang}.json`);
const read = (app) => JSON.parse(fs.readFileSync(file(app), 'utf8'));
const write = (app, n) => fs.writeFileSync(file(app), JSON.stringify({ ...n, cues: scripts[app]?.cues }, null, 1));

if (clip === '-') {
  for (const app of ['matrimony', 'agent']) write(app, read(app));
} else {
  const audio = `assets/audio/${clip}`;
  const { scenes } = segments(audio, wordsFile);
  const targets = plan.flatMap((p) => {
    const [app, ids] = p.split(':');
    return ids.split(',').map((id) => [app, +id]);
  });
  if (targets.length !== scenes.length) throw new Error(`${scenes.length} sentences for ${targets.length} scenes`);
  const level = loudness(audio);
  for (const app of new Set(targets.map(([a]) => a))) {
    const n = read(app);
    const gain = +(loudness(n.audio) - level).toFixed(2);
    targets.forEach(([a, id], i) => {
      if (a !== app) return;
      n.scenes[id - 1] = { ...scenes[i], audio, gain };
      console.log(app, id, `${(scenes[i].b - scenes[i].a).toFixed(1)} s`, `${gain} dB`, scenes[i].words.map((w) => w.w).join(' '));
    });
    write(app, n);
  }
}
