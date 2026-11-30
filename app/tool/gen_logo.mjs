// Generates the Wedbook Agent logo and every Android icon size from the
// owner's artwork (SPEC §9.25 A; the engine is tool/logo_engine.mjs).
//
//   cd app && node tool/gen_logo.mjs
//
// Source: assets/logo/wedbook_agent_source.jpg (= new content/agents new.jpeg) —
// a rounded royal-blue tile on a white canvas with white artwork: two
// interlocked rings holding the ♂ and ♀ signs and the wordmark "Wedbook™".
//
// Outputs (the file names the app has always used)
//   assets/logo/logo.png, logo_1024.png       the tile (in-app, About, store listing)
//   assets/logo/logo_mark.png                 the rings alone on transparency, 720 × 432
//                                             (login header and splash, on blue)
//   android/.../mipmap-*/ic_launcher*.png     legacy + adaptive launcher icons (with monochrome)
//   android/.../drawable-*/launch_logo.png    native splash image (the tile)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLogo } from './logo_engine.mjs';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await buildLogo({
  src: path.join(app, 'assets', 'logo', 'wedbook_agent_source.jpg'),
  appDir: app,
  markStyle: 'transparent',
});
