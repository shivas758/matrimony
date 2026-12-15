# Explainer videos

One explainer per app and language (75–95 s, 1920×1080, 60 fps), in the style of an app
walkthrough: floating phone, big pointer, cards lifting out of the screen,
two-tone headlines, voice-over. Everything on the phone is the **real app**.

Finished files land in `videos/Wedbook-Matrimony/` and `videos/Wedbook-Agent/` as
`Wedbook-<Matrimony|Agent>-Explainer-<Language>.mp4` (not in git: about 45 MB each).

## Make them again

```sh
# 1. film the real screens (only when the app's look changed)
(cd customer_app && flutter test test/store_screenshots_test.dart --dart-define=EXPLAINER=true)
(cd app          && flutter test test/store_screenshots_test.dart --dart-define=EXPLAINER=true)

# 2. render (Chrome + ffmpeg; nothing from npm; needs internet for Google's Play badge)
cd store/explainer
node render.mjs matrimony en
node render.mjs agent en
node render.mjs agent en --stills 12,48.5     # quick look at single moments → build/stills
```

## Files

| File | What |
|---|---|
| `matrimony.js`, `agent.js` | The scenes: one block per spoken sentence; `s.at('word')` = when that word is said |
| `engine.js`, `common.js`, `style.css`, `index.html` | The stage: phone, pointer, pop-out cards, headlines, opening and closing |
| `sound.mjs` | Voice laid scene by scene, music ducked under it, small synthesised effects |
| `scripts/<lang>.json` | The translated scripts, voices and cue words |
| `prepare.mjs` | Voice-over + word timings + cues → `narration/<app>.<lang>.json` |
| `splice.mjs` | New sentences into an existing narration, from a clip of their own |
| `assets/faces` | AI-generated faces of people who do not exist (ElevenLabs, 2026-12-12) |
| `assets/audio` | Voice-overs and music (ElevenLabs, 2026-12-12); `vo_v216_<lang>.mp3` = the sentences re-recorded 2026-12-15 |
| `../../app/test/explainer_shots.dart`, `../../customer_app/test/explainer_shots.dart` | The captures (sample data; `555…` phone numbers cannot be dialled) |

## Languages

English, Telugu (`te`), Kannada (`kn`), Hindi (`hi`), Malayalam (`ml`), Tamil (`ta`) and
Marathi (`mr`). All but the English scripts are in `scripts/<lang>.json`: the voice, one line per scene, and `cues` —
which word of that language stands for each English word the scenes wait for
(`"word"`, `"word#1"` = its second use, `"word+0.2"` = 0.2 s later). The text on
screen stays English, like the app.

To change a script or add a language:

1. Edit `scripts/<lang>.json`. Write numbers as words (మూడు, not 3), and *Wedbook* in
   Latin letters where the script would change its sound (Tamil, Marathi). A new
   language also needs its name in `render.mjs`.
2. Generate each app's lines in one go (ElevenLabs `eleven_v4`, `[pause]` after
   every line but the last) → `assets/audio/vo_<app>_<lang>.mp3`.
3. **Check what was really said:** upload the mp3 as a new file and transcribe
   that (about 400 credits). Transcribing the generation itself only returns the
   script. The first Hindi family take was garbled, and only this showed it.
4. Transcribe the generation itself (free) for the word timings, then
   `node prepare.mjs <app> <lang> words.json` and `node render.mjs <app> <lang>`.

**Only a few sentences change?** Record just those, all in one clip (both apps
together, `[pause]` between them), do steps 3 and 4 on the clip, and put them in
place of the old ones. Level and cuts are taken care of:

```sh
node splice.mjs te vo_v216_te.mp3 words.json matrimony:6,7,9,10 agent:2,5,10,11
```

## Facts the videos state

**No prices** (owner, 2026-12-15): nothing spoken or shown may name a fee, a price
or a payment. The only thing said about money is that the app is free to download
on Google Play. That is why the families' *Publish* screen, with its "Payment"
step, is never shown whole, and the agents' gift codes are filmed below their
introduction.

Change the script and re-render if any of these change: 10 gift codes per agent,
and a profile published with one is live at once; 10 live clients open every
profile shown to the agent's communities; contact details open for 3 days
(SPEC §9.26); both apps on Google Play.
