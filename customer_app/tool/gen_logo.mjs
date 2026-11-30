// Generates the Wedbook Matrimony logo and every Android icon size from the
// owner's artwork (SPEC §9.25 A; the engine is app/tool/logo_engine.mjs, shared
// with Wedbook Agent).
//
//   cd customer_app && node tool/gen_logo.mjs
//
// Source: assets/logo/wedbook_matrimony_source.jpg (= new content/customer new.jpeg) —
// a rounded wine tile on a white canvas with white artwork: two interlocked
// rings holding the ♂ and ♀ signs and the wordmark "Wedbook™".
//
// Outputs (the file names the app has always used)
//   assets/logo/logo.png, logo_1024.png       the tile (in-app, splash, store listing)
//   assets/logo/logo_mark.png                 the rings alone on the tile, 256 px (below 64 px)
//   android/.../mipmap-*/ic_launcher*.png     legacy + adaptive launcher icons (with monochrome)
//   android/.../drawable-*/launch_logo.png    native splash image (the tile)
//   backend/src/assets/site/logo.png          the website's logo / favicon (= logo_mark.png)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLogo } from '../../app/tool/logo_engine.mjs';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await buildLogo({
  src: path.join(app, 'assets', 'logo', 'wedbook_matrimony_source.jpg'),
  appDir: app,
  markStyle: 'tile',
  copyMarkTo: [path.resolve(app, '..', 'backend', 'src', 'assets', 'site', 'logo.png')],
});
