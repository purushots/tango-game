/*
 * Build the weekday packs: js/weekdays.js, 100 boards for each day, Monday first.
 *
 *   node scripts/generate-weekdays.js
 *
 * scripts/weekday-profile.json describes past LinkedIn dailies as numbers only
 * (how many givens and signs, deductions needed), never the boards themselves.
 * Each day draws original boards laid out like that day's profiles, then keeps
 * the ones that play closest to them. Same seeds, same output.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const engine = require('../js/engine.js');
const { features } = require('./features.js');
const PROFILE = require('./weekday-profile.json');

const PER_DAY = 100;
const POOL = 5000; // solvable boards drawn per day
const OUT = path.join(__dirname, '..', 'js', 'weekdays.js');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (list, rng) => list[Math.floor(rng() * list.length)];
function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Two thirds of LinkedIn's layouts are symmetrical. Coordinates are doubled so
// a sign, which sits between two squares, moves the same way a square does.
const FLIPS = {
  turn: (r, c) => [10 - r, 10 - c],
  sides: (r, c) => [r, 10 - c],
  topBottom: (r, c) => [10 - r, c],
  diagonal: (r, c) => [c, r],
  antiDiagonal: (r, c) => [10 - c, 10 - r],
};
const LAYOUTS = [[], [], [], ['turn'], ['turn'], ['turn'], ['turn', 'diagonal'], ['turn', 'diagonal'], ['sides'], ['turn', 'sides'], ['diagonal'], ['antiDiagonal']];

function orbit(point, layout) {
  const out = [point];
  for (let i = 0; i < out.length; i++) for (const f of layout) {
    const q = FLIPS[f](...out[i]);
    if (!out.some((x) => x[0] === q[0] && x[1] === q[1])) out.push(q);
  }
  return out;
}

const SQUARES = [], EDGES = [];
for (let r = 0; r <= 10; r++) for (let c = 0; c <= 10; c++) {
  if (r % 2 === 0 && c % 2 === 0) SQUARES.push([r, c]);
  else if (r % 2 === 0 || c % 2 === 0) EDGES.push([r, c]);
}
const key = ([r, c]) => r * 11 + c;
// The squares an edge joins.
const ends = ([r, c]) => (r % 2 ? [[r - 1, c], [r + 1, c]] : [[r, c - 1], [r, c + 1]]);

// Place `n` marks as whole orbits. `near` favours spots beside what's there.
function layOut(n, spots, layout, clump, near, blocked, rng) {
  const put = new Map();
  for (let tries = 0; put.size < n && tries < 60; tries++) {
    const options = spots.filter((s) => !put.has(key(s)) && !blocked(s));
    if (!options.length) return null;
    const close = options.filter((s) => [...put.values()].some((q) => near(s, q)));
    const group = orbit(pick(close.length && rng() < clump ? close : options, rng), layout);
    if (put.size + group.length > n || group.some(blocked)) continue;
    group.forEach((q) => put.set(key(q), q));
  }
  return put.size === n ? [...put.values()] : null;
}

function drawLayout(p, rng) {
  const layout = pick(LAYOUTS, rng);
  const clump = rng() < 0.8 ? 0.5 + rng() * 0.5 : 0;
  const touch = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 2;
  const givens = layOut(p.givens, SQUARES, layout, clump, touch, () => false, rng);
  if (!givens) return null;
  const taken = new Set(givens.map(key));
  // LinkedIn almost never puts a sign against a given.
  const onGiven = (e) => ends(e).some((s) => taken.has(key(s)));
  const share = (a, b) => ends(a).some((x) => ends(b).some((y) => key(x) === key(y)));
  const signs = layOut(p.signs, EDGES, layout, p.linked / p.signs, share, onGiven, rng);
  return signs && { givens, signs };
}

const cellOf = ([r, c]) => (r / 2) * 6 + c / 2;

function fill(layout, solution) {
  const givens = new Array(36).fill(0);
  for (const s of layout.givens) givens[cellOf(s)] = solution[cellOf(s)];
  const constraints = layout.signs.map((e) => {
    const [a, b] = ends(e).map(cellOf);
    return { type: solution[a] === solution[b] ? 'eq' : 'x', a, b };
  });
  return { size: 6, givens, constraints, solution };
}

const KEYS = { givens: 2, signs: 1.5, equals: 0.5, pairs: 1.5, lines: 3, beside: 1, linked: 0.5, open: 1.5 };

function buildDay(day) {
  const rng = mulberry32(0x7a11 + day * 7919);
  const profiles = PROFILE[day];
  const everyone = PROFILE.flat();
  const sd = {};
  for (const k in KEYS) {
    const mean = everyone.reduce((s, p) => s + p[k], 0) / everyone.length;
    sd[k] = Math.sqrt(everyone.reduce((s, p) => s + (p[k] - mean) ** 2, 0) / everyone.length);
  }
  const pool = [];
  const seen = new Set(); // one board per finished grid, for variety
  while (pool.length < POOL) {
    const layout = drawLayout(pick(profiles, rng), rng);
    if (!layout) continue;
    for (let i = 0; i < 12; i++) {
      const solution = engine.generateSolution(rng);
      if (seen.has(solution.join(''))) continue;
      const puzzle = fill(layout, solution);
      const f = features(puzzle); // null unless it solves by logic, so it is unique
      if (f) { seen.add(solution.join('')); pool.push({ puzzle, f }); break; }
    }
  }
  // Deal the day's profiles round and round; each takes its nearest unused board.
  const chosen = [];
  const used = new Set();
  const order = shuffle(profiles.slice(), rng);
  for (let i = 0; i < PER_DAY; i++) {
    const p = order[i % order.length];
    let best = -1, bestD = Infinity;
    pool.forEach((b, j) => {
      if (used.has(j)) return;
      let d = 0;
      for (const k in KEYS) d += KEYS[k] * ((b.f[k] - p[k]) / sd[k]) ** 2;
      if (d < bestD) { bestD = d; best = j; }
    });
    used.add(best);
    chosen.push(pool[best].puzzle);
  }
  return shuffle(chosen, rng);
}

if (!isMainThread) {
  parentPort.postMessage(buildDay(workerData));
} else {
  const days = new Array(7);
  let next = 0;
  const run = () => {
    if (next > 6) return;
    const day = next++;
    new Worker(__filename, { workerData: day })
      .on('error', (e) => { throw e; })
      .on('message', (list) => {
        days[day] = list;
        console.log('day ' + (day + 1) + ' of 7 done');
        if (Object.keys(days).length === 7) {
          fs.writeFileSync(OUT, '/* Weekday boards, Monday first. Generated by scripts/generate-weekdays.js. Do not edit by hand. */\n' +
            'window.TANGO_WEEKDAYS = [\n' + days.map((d) => '[\n' + d.map((p) => JSON.stringify(p)).join(',\n') + '\n]').join(',\n') + '\n];\n');
        }
        run();
      });
  };
  for (let i = 0; i < Math.max(1, Math.min(7, os.cpus().length - 2)); i++) run();
}
