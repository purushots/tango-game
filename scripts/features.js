/* What makes one Tango board play like another, as numbers. Used to compare
 * generated boards with past LinkedIn ones. */
'use strict';

const engine = require('../js/engine.js');

function features(p) {
  const a = engine.analyze(p);
  if (!a.solved) return null;
  const at = (r, c) => r >= 0 && r < 6 && c >= 0 && c < 6 && p.givens[r * 6 + c] !== 0;
  const given = p.givens.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  const beside = given.filter((i) => {
    const r = Math.floor(i / 6), c = i % 6;
    return at(r - 1, c) || at(r + 1, c) || at(r, c - 1) || at(r, c + 1);
  }).length;
  const linked = p.constraints.filter((x) => p.constraints.some((y) => x !== y && (x.a === y.a || x.a === y.b || x.b === y.a || x.b === y.b))).length;
  return {
    givens: given.length,
    signs: p.constraints.length,
    equals: p.constraints.filter((x) => x.type === 'eq').length,
    pairs: a.counts[2], // deductions from a pair of signs in a line
    lines: a.counts[3], // deductions that need the whole line
    beside,             // givens next to another given
    linked,             // signs that share a square with another sign
    open: openMoves(p), // squares you can fill straight away
  };
}

// Squares that the simple rules settle from the starting board, before any chain.
function openMoves(p) {
  let n = 0;
  for (let i = 0; i < 36; i++) {
    if (p.givens[i]) continue;
    const forced = [1, 2].some((v) => {
      const b = p.givens.slice();
      b[i] = v;
      return engine.validate(b, p).errors.length > 0;
    });
    if (forced) n++;
  }
  return n;
}

module.exports = { features };
