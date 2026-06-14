# Shared 500-level campaign

## Goal

Every player gets the **same** levels: Level #N is identical for everyone, played
at each player's own pace. The app must stay fully playable offline.

## Why this works offline

Puzzle generation is deterministic given a seed (the test suite already uses a
Mulberry32 PRNG). We generate the campaign **once at build time** and commit the
result as bundled data. The shared levels come from shared data, not a server —
nothing about gameplay needs the network.

Committing the generated file also makes the levels *frozen*: cross-browser RNG
differences and future engine tweaks can't shift what Level #N is.

## Decisions

- **Model:** fixed numbered campaign (everyone plays #1, #2, #3 … in the same order).
- **Source:** pre-baked pack — a build script writes the puzzles to a committed file.
- **Difficulty:** flat, LinkedIn-daily equivalent (the current generator settings, untouched).
- **Count:** 500 levels.
- **End of campaign:** loop back to Level 1 after 500.

## Changes

### `scripts/generate-puzzles.js` (new, Node)
Imports `js/engine.js` unchanged. Drives `generatePuzzle()` from one seeded
Mulberry32 stream, dedupes by solution, collects 500 puzzles, and writes
`js/puzzles.js`:

```js
window.TANGO_PUZZLES = [ {size,givens,constraints,solution}, … ];
```

A JS file (not JSON) needs no `fetch`, works on `file://`, loads synchronously,
and is cached by listing it in the service worker. Run once, commit the output —
that file *is* the campaign.

### `js/puzzles.js` (new, generated + committed)
The 500-level pack. ~150–180 KB.

### `js/app.js`
- `newPuzzle()` → "go to next level": `no = (prev % total) + 1` where
  `total = TANGO_PUZZLES.length`. The `% total` is the loop-back-to-1.
- Loads `TANGO_PUZZLES[no-1]` instead of calling `generatePuzzle()`.
- `init()` still resumes an in-progress board from `localStorage` (graceful
  migration: a legacy mid-solve random puzzle still finishes), else advances.
- Legacy `tango.puzzleNo` values map into range via the same modulo.
- Safety net: if `TANGO_PUZZLES` is missing, fall back to `E.generatePuzzle()`.

### `index.html`
- Add `<script src="./js/puzzles.js">` between engine.js and app.js.
- Win button copy: "New puzzle" → "Next level".

### `sw.js`
- Add `./js/puzzles.js` to `ASSETS`; bump cache `tango-v2` → `tango-v3`.

### `tests/puzzles.test.js` (new)
Load the committed pack; assert all 500 are unique-solution, logic-solvable, and
within the tuned given/constraint counts — i.e. every shared level is fair.

`js/engine.js` is untouched.
