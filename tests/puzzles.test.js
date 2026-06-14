'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const engine = require('../js/engine.js');

const SIZE = 6;
const CELLS = 36;

// Load the committed campaign pack (a browser file: `window.TANGO_PUZZLES = […]`).
function loadPuzzles() {
  const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'puzzles.js'), 'utf8');
  const win = {};
  new Function('window', code)(win);
  return win.TANGO_PUZZLES;
}

function assertValidSolution(sol, label) {
  assert.equal(sol.length, CELLS, `${label}: length`);
  for (const v of sol) assert.ok(v === 1 || v === 2, `${label}: cell values`);
  for (let r = 0; r < SIZE; r++) {
    const row = sol.slice(r * SIZE, r * SIZE + SIZE);
    assert.equal(row.filter((v) => v === 1).length, 3, `${label}: row ${r} suns`);
    for (let c = 0; c <= SIZE - 3; c++) {
      assert.ok(!(row[c] === row[c + 1] && row[c + 1] === row[c + 2]), `${label}: row ${r} triple`);
    }
  }
  for (let c = 0; c < SIZE; c++) {
    const col = [0, 1, 2, 3, 4, 5].map((r) => sol[r * SIZE + c]);
    assert.equal(col.filter((v) => v === 1).length, 3, `${label}: col ${c} suns`);
    for (let r = 0; r <= SIZE - 3; r++) {
      assert.ok(!(col[r] === col[r + 1] && col[r + 1] === col[r + 2]), `${label}: col ${c} triple`);
    }
  }
}

test('campaign: pack holds 500 distinct, well-formed puzzles', () => {
  const puzzles = loadPuzzles();
  assert.ok(Array.isArray(puzzles), 'TANGO_PUZZLES is an array');
  assert.equal(puzzles.length, 500, 'exactly 500 levels');
  const seen = new Set();
  for (const p of puzzles) seen.add(p.solution.join(''));
  assert.equal(seen.size, 500, 'all solutions distinct');
});

test('campaign: every level is fair (unique, logic-solvable, in tuned range)', () => {
  const { MIN_GIVENS, INITIAL_GIVENS, MIN_CONSTRAINTS, INITIAL_CONSTRAINTS } = engine.TUNING;
  const puzzles = loadPuzzles();

  puzzles.forEach((p, idx) => {
    const label = `level ${idx + 1}`;
    assert.equal(p.size, SIZE, `${label}: size`);
    assertValidSolution(p.solution, `${label} solution`);

    let givenCount = 0;
    for (let i = 0; i < CELLS; i++) {
      if (p.givens[i] !== 0) {
        givenCount++;
        assert.equal(p.givens[i], p.solution[i], `${label}: given ${i} matches solution`);
      }
    }
    assert.ok(givenCount >= MIN_GIVENS && givenCount <= INITIAL_GIVENS, `${label}: given count ${givenCount}`);

    assert.ok(
      p.constraints.length >= MIN_CONSTRAINTS && p.constraints.length <= INITIAL_CONSTRAINTS,
      `${label}: constraint count ${p.constraints.length}`
    );
    for (const cn of p.constraints) {
      assert.ok(cn.type === 'eq' || cn.type === 'x', `${label}: constraint type`);
      assert.ok(cn.a < cn.b, `${label}: a<b`);
      const horizontal = cn.b === cn.a + 1 && cn.a % SIZE < SIZE - 1;
      const vertical = cn.b === cn.a + SIZE;
      assert.ok(horizontal || vertical, `${label}: adjacency ${cn.a}-${cn.b}`);
      if (cn.type === 'eq') assert.equal(p.solution[cn.a], p.solution[cn.b], `${label}: eq consistent`);
      else assert.notEqual(p.solution[cn.a], p.solution[cn.b], `${label}: x consistent`);
    }

    assert.equal(engine._countSolutions(p), 1, `${label}: unique solution`);

    const res = engine._logicSolve(p);
    assert.ok(res.solved, `${label}: logic-solvable (no guessing)`);
    assert.deepEqual(res.board, p.solution, `${label}: solver reaches the stored solution`);
  });
});
