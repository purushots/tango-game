'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const engine = require('../js/engine.js');

const win = {};
new Function('window', fs.readFileSync(path.join(__dirname, '..', 'js', 'weekdays.js'), 'utf8'))(win);
const PACK = win.TANGO_WEEKDAYS;

test('weekdays: 100 different boards for each of the seven days', () => {
  assert.deepEqual(PACK.map((d) => d.length), new Array(7).fill(100));
  assert.equal(new Set(PACK.flat().map((p) => JSON.stringify(p))).size, 700);
});

test('weekdays: every board has one solution, reachable without guessing', () => {
  PACK.forEach((day, d) => day.forEach((p, i) => {
    const label = 'day ' + (d + 1) + ' board ' + (i + 1);
    assert.equal(engine._countSolutions(p), 1, label + ': one solution');
    const res = engine.analyze(p);
    assert.ok(res.solved, label + ': solvable by logic');
    assert.deepEqual(res.board, p.solution, label + ': stored solution');
    assert.ok(engine.validate(p.solution, p).won, label + ': follows the rules');
  }));
});

test('weekdays: following hints finishes a Sunday board', () => {
  for (const p of PACK[6]) {
    const board = p.givens.slice();
    for (let h; (h = engine.hint(board, p));) {
      assert.equal(h.value, p.solution[h.cell]);
      board[h.cell] = h.value;
    }
    assert.deepEqual(board, p.solution);
  }
});
