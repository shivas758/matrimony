// Films index.html frame by frame in headless Chrome and adds the sound.
//
//   node render.mjs matrimony en                 → <repo>/videos/Wedbook-Matrimony/Wedbook-Matrimony-Explainer-English.mp4
//   node render.mjs matrimony en --stills 3,8.5  → build/stills/*.jpg (a quick look)
//   node render.mjs matrimony en --sound         → the last picture with a new sound track
//
// Options: --fps 60, --workers 5. Needs Chrome and ffmpeg; nothing
// from npm. Run the two explainer captures first (README.md).
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mix } from './sound.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const [app = 'matrimony', lang = 'en'] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.match(/^--(fps|workers|stills)$/));
const fps = +opt('fps', 60);
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

// ---- a static server on this machine only
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const file = path.join(repo, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(repo) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'max-age=3600' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/store/explainer/index.html?app=${app}&lang=${lang}`;

// ---- one Chrome, driven over its DevTools socket
async function open() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wedbook-film-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', '--force-color-profile=srgb', '--window-size=1920,1080', 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !(fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').includes('\n')); i++) await new Promise((r) => setTimeout(r, 100));
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.method === 'Runtime.exceptionThrown') console.error('page:', d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
    const w = waiting.get(d.id);
    if (!w) return;
    waiting.delete(d.id);
    d.error ? w[1](new Error(d.error.message)) : w[0](d.result);
  };
  const send = (method, params = {}) => new Promise((r, j) => (waiting.set(++id, [r, j]), ws.send(JSON.stringify({ id, method, params }))));
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let i = 0; !(await run('window.ready === true').catch(() => false)); i++) {
    if (i > 150) throw new Error('the page never got ready');
    await new Promise((r) => setTimeout(r, 200));
  }
  return {
    run,
    shot: async (t, quality = 96) => {
      await run(`V.render(${t})`);
      return Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality })).data, 'base64');
    },
    close: async () => {
      // Chrome may quit before it answers, so the answer is not waited for.
      const gone = new Promise((r) => proc.once('exit', r));
      send('Browser.close').catch(() => {});
      await Promise.race([gone, new Promise((r) => setTimeout(r, 4000))]);
      proc.kill();
      try {
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      } catch {
        // A temp folder Windows still holds; harmless.
      }
    },
  };
}

const ff = (a) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...a], { encoding: 'utf8' });
  if (r.status) throw new Error(r.stderr);
};

const first = await open();
const info = JSON.parse(await first.run('info()'));
const build = path.join(here, 'build');

if (args.includes('--stills')) {
  const dir = path.join(build, 'stills');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const spec = opt('stills', '');
  const times = spec === 'scenes' ? info.scenes.flatMap((s) => [0.25, 0.5, 0.8].map((k) => s.t0 + (s.t1 - s.t0) * k)) : spec.split(',').map(Number);
  for (const [i, t] of times.entries()) fs.writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}_${t.toFixed(2)}.jpg`), await first.shot(t, 90));
  console.log(`${times.length} stills → ${dir}`);
  for (const s of info.scenes) console.log(`scene ${s.id}: ${s.t0.toFixed(2)} – ${s.t1.toFixed(2)}`);
  await first.close();
} else {
  const total = Math.round(info.duration * fps);
  const workers = Math.min(+opt('workers', 5), total);
  const dir = path.join(build, `film-${app}-${lang}`);
  const silent = path.join(dir, 'picture.mp4');
  const started = Date.now();
  if (args.includes('--sound')) {
    if (!fs.existsSync(silent)) throw new Error(`no picture yet: ${silent}`);
    await first.close();
  } else {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    console.log(`${app} ${lang}: ${info.duration.toFixed(1)} s, ${total} frames, ${workers} cameras`);
    let done = 0;
    const parts = await Promise.all(
      Array.from({ length: workers }, async (_, w) => {
        const cam = w === 0 ? first : await open();
        const [a, b] = [Math.floor((total * w) / workers), Math.floor((total * (w + 1)) / workers)];
        const part = path.join(dir, `part${w}.mp4`);
        const enc = spawn('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', `${fps}`, '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-vf', 'scale=in_range=pc:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-g', `${fps * 2}`, part], { stdio: ['pipe', 'inherit', 'inherit'] });
        for (let f = a; f < b; f++) {
          if (!enc.stdin.write(await cam.shot(f / fps))) await new Promise((r) => enc.stdin.once('drain', r));
          if (++done % 300 === 0) console.log(`${done}/${total} frames, ${((Date.now() - started) / 1000).toFixed(0)} s`);
        }
        enc.stdin.end();
        await new Promise((r, j) => enc.on('close', (c) => (c ? j(new Error(`ffmpeg ${c}`)) : r())));
        await cam.close();
        return part;
      }),
    );
    fs.writeFileSync(path.join(dir, 'parts.txt'), parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
    ff(['-f', 'concat', '-safe', '0', '-i', path.join(dir, 'parts.txt'), '-c', 'copy', silent]);
  }
  const language = { en: 'English', te: 'Telugu', kn: 'Kannada', hi: 'Hindi', ml: 'Malayalam', ta: 'Tamil', mr: 'Marathi' }[lang] ?? lang;
  const name = `Wedbook-${app[0].toUpperCase()}${app.slice(1)}`;
  const out = path.join(repo, 'videos', name, `${name}-Explainer-${language}.mp4`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const wav = path.join(dir, 'sound.wav');
  mix({ here, app, lang, info, out: wav });
  ff(['-i', silent, '-i', wav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', out]);
  console.log(`→ ${out} in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}
server.close();
process.exit(0);
