# Level selector + forced restart

## Goals

1. **Level selector** — players can revisit any *unlocked* level via a grid.
2. **Forced restart** — on the next load after this release, every player resets
   to Level 1 with a clean slate (progress, in-progress board, and lifetime
   solves all wiped), and everything past #1 re-locked.

Both stay fully offline (pure localStorage + the bundled pack).

## Progression model

Levels unlock by solving — you can only advance with the "Next level" button on
the win screen, and reloading an unsolved board *resumes* rather than advances.
So `maxLevel` (highest unlocked) grows only in `newPuzzle()` (the advance path).
The selector unlocks `1..maxLevel`; the rest are locked.

## State (localStorage)

| Key | Meaning | Status |
|-----|---------|--------|
| `tango.puzzleNo` | current level | existing |
| `tango.maxLevel` | highest unlocked level (default 1) | **new** |
| `tango.solves` | lifetime solves | existing |
| `tango.state.v1` | in-progress board | existing |
| `tango.epoch` | campaign epoch for forced resets | **new** |

## Level selector

Tapping the `#N` chip in the header (now a button) opens a new overlay: a
scrollable grid of tiles 1–500. Tiles `≤ maxLevel` are tappable (current level
highlighted), the rest greyed with a lock glyph and disabled. Tapping an
unlocked tile → `goToLevel(n)`: fresh board, timer reset, `puzzleNo = n`,
`maxLevel` unchanged. Opening pauses the timer (like the rules sheet); the grid
rebuilds on open and scrolls the current level into view. Escape / backdrop /
Close dismiss it.

## Forced restart

`CAMPAIGN_EPOCH` constant, bumped this release. `init()` runs `applyEpochReset()`
first: if `tango.epoch` ≠ current, wipe in-progress board, level, maxLevel, and
solves, then store the new epoch. Existing players reset exactly once; new
players get a harmless no-op. Bumping the constant again = another season reset.

## Files

- `index.html` — `#N` becomes a button; add the level-selector overlay.
- `css/styles.css` — selector overlay, grid, locked/current tiles, button reset
  on `.puzzle-no`.
- `js/app.js` — epoch reset, `maxLevel` helpers, `goToLevel`, selector
  render/open/close, wiring; `newPuzzle()` grows `maxLevel`.

Engine and the puzzle pack are untouched.

## Verification (Playwright)

- Seed pre-release state (some level/solves, old epoch) → load → wiped to #1,
  solves 0, only #1 unlocked.
- Solving a level unlocks the next tile.
- Locked tiles aren't tappable; jumping to an unlocked level works.
