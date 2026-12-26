/* Tango — UI layer. State machine, rendering, input, timer, persistence.
 * All puzzle logic lives in js/engine.js (window.TangoEngine). */
(function () {
  'use strict';

  const E = window.TangoEngine;
  const SIZE = 6;
  const CELLS = SIZE * SIZE;

  // The shared campaign: Level #N is TANGO_PUZZLES[N-1], the same for everyone.
  // Null only if the pack failed to load — then we fall back to live generation
  // so the app still works.
  const PUZZLES = (Array.isArray(window.TANGO_PUZZLES) && window.TANGO_PUZZLES.length)
    ? window.TANGO_PUZZLES
    : null;

  const STATE_KEY = 'tango.state.v1';
  const NO_KEY = 'tango.puzzleNo';
  const MAX_KEY = 'tango.maxLevel';
  const SOLVES_KEY = 'tango.solves';
  const EPOCH_KEY = 'tango.epoch';

  // Bump to restart the campaign for everyone: on the next load each player is
  // wiped back to Level 1 (progress, in-progress board, and solves cleared).
  const CAMPAIGN_EPOCH = '2';

  const ERROR_DELAY_MS = 500;   // debounce before error marks appear
  const HINT_FILL_MS = 950;     // beat between hint explanation and auto-fill
  const HINT_LINGER_MS = 700;   // how long highlights stay after the fill
  const WIN_DELAY_MS = 600;     // let the last symbol pop before the overlay

  // ---------- Symbols ----------

  const EQ_SVG =
    `<svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke-width="1.6" stroke-linecap="round">` +
    `<path d="M2 3.4h6M2 6.6h6"/></svg>`;

  const X_SVG =
    `<svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke-width="1.6" stroke-linecap="round">` +
    `<path d="M2.2 2.2l5.6 5.6M7.8 2.2l-5.6 5.6"/></svg>`;

  // ---------- DOM ----------

  const $ = (id) => document.getElementById(id);
  const boardEl = $('board');
  const messageEl = $('message');
  const timerEl = $('timer');
  const puzzleNoEl = $('puzzleNo');
  const levelName = $('levelName');
  const toolsEl = $('tools');
  const undoBtn = $('undoBtn');
  const hintBtn = $('hintBtn');
  const clearBtn = $('clearBtn');
  const howBtn = $('howBtn');
  const rulesOverlay = $('rulesOverlay');
  const rulesCloseBtn = $('rulesCloseBtn');
  const winPanel = $('winPanel');
  const winTitle = $('winTitle');
  const winSub = $('winSub');
  const newPuzzleBtn = $('newPuzzleBtn');
  const levelsOverlay = $('levelsOverlay');
  const levelsGrid = $('levelsGrid');
  const levelsCloseBtn = $('levelsCloseBtn');

  // ---------- State ----------

  const state = {
    puzzle: null,
    board: null,
    undo: [],
    elapsed: 0,
    puzzleNo: 1,
    won: false,
  };

  let cells = [];          // 36 button elements
  let badges = new Map();  // "a:b" -> badge element
  let timerId = null;
  let errTimer = null;
  let hintFillTimer = null;
  let hintLingerTimer = null;
  let hintBusy = false;
  let messageKind = '';    // '', 'error', 'hint'

  // ---------- Persistence ----------

  function saveState() {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({
        puzzle: state.puzzle,
        board: state.board,
        undo: state.undo,
        elapsed: state.elapsed,
        puzzleNo: state.puzzleNo,
      }));
    } catch (e) { /* storage full/unavailable — play on without persistence */ }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s || !s.puzzle || !Array.isArray(s.board) || s.board.length !== CELLS) return null;
      if (!Array.isArray(s.puzzle.givens) || s.puzzle.givens.length !== CELLS) return null;
      return s;
    } catch (e) {
      return null;
    }
  }

  // ---------- Timer ----------

  function fmtTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function renderTimer() { timerEl.textContent = fmtTime(state.elapsed); }

  function startTimer() {
    if (timerId !== null || state.won) return;
    timerId = setInterval(() => {
      state.elapsed++;
      renderTimer();
      saveState();
    }, 1000);
  }

  function stopTimer() {
    if (timerId !== null) { clearInterval(timerId); timerId = null; }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopTimer();
    else if (!state.won && rulesOverlay.hidden && levelsOverlay.hidden) startTimer();
  });

  // ---------- Rendering ----------

  function symbolFor(v) {
    if (!v) return '';
    const name = v === 1 ? 'sun' : 'moon';
    return `<span class="tile ${name}"><svg aria-hidden="true"><use href="#${name}"/></svg></span>`;
  }

  function cellLabel(i, v) {
    const name = v === 1 ? 'sun' : v === 2 ? 'moon' : 'empty';
    const fixed = state.puzzle.givens[i] !== 0 ? ', fixed' : '';
    return `Row ${Math.floor(i / SIZE) + 1}, column ${(i % SIZE) + 1}: ${name}${fixed}`;
  }

  function renderCell(i) {
    cells[i].innerHTML = symbolFor(state.board[i]);
    cells[i].setAttribute('aria-label', cellLabel(i, state.board[i]));
  }

  function buildBoard() {
    boardEl.innerHTML = '';
    cells = [];
    badges = new Map();

    for (let i = 0; i < CELLS; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cell' + (state.puzzle.givens[i] !== 0 ? ' given' : '');
      btn.style.setProperty('--i', Math.floor(i / SIZE) + (i % SIZE));
      btn.addEventListener('click', () => onTap(i));
      boardEl.appendChild(btn);
      cells.push(btn);
      renderCell(i);
    }

    for (const cn of state.puzzle.constraints) {
      const horizontal = cn.b === cn.a + 1;
      const r = Math.floor(cn.a / SIZE);
      const c = cn.a % SIZE;
      const el = document.createElement('div');
      el.className = 'badge';
      el.style.setProperty('--gx', horizontal ? c + 1 : c + 0.5);
      el.style.setProperty('--gy', horizontal ? r + 0.5 : r + 1);
      el.innerHTML = cn.type === 'eq' ? EQ_SVG : X_SVG;
      boardEl.appendChild(el);
      badges.set(cn.a + ':' + cn.b, el);
    }
  }

  function setMessage(text, kind) {
    messageEl.textContent = text;
    messageEl.className = 'message' + (kind ? ' ' + kind : '');
    messageKind = text ? kind : '';
  }

  function updateUndoBtn() {
    undoBtn.disabled = state.undo.length === 0 || state.won;
  }

  // ---------- Error marks ----------

  function clearErrorMarks() {
    for (const cell of cells) cell.classList.remove('error');
    for (const badge of badges.values()) badge.classList.remove('error');
  }

  function showErrors(errors) {
    clearErrorMarks();
    for (const err of errors) {
      for (const c of err.cells) cells[c].classList.add('error');
      if (err.rule === 'eq' || err.rule === 'x') {
        const badge = badges.get(err.cells[0] + ':' + err.cells[1]);
        if (badge) badge.classList.add('error');
      }
    }
    setMessage(errors[0].message, 'error');
    Feel.play('error');
  }

  // ---------- Moves ----------

  function applyMove(i, v, pushUndo) {
    const prev = state.board[i];
    if (prev === v) return;
    state.board[i] = v;
    if (pushUndo) state.undo.push({ cell: i, prev });
    renderCell(i);
    updateUndoBtn();
    afterChange();
  }

  function afterChange() {
    clearTimeout(errTimer);
    const res = E.validate(state.board, state.puzzle);
    if (res.errors.length === 0) {
      clearErrorMarks();
      if (messageKind === 'error') setMessage('', '');
    } else {
      errTimer = setTimeout(() => showErrors(res.errors), ERROR_DELAY_MS);
    }
    if (res.won) win();
    else saveState();
  }

  function onTap(i) {
    if (state.won || state.puzzle.givens[i] !== 0) return;
    applyMove(i, (state.board[i] + 1) % 3, true);
    if (!state.won) Feel.play(['erase', 'place', 'alt'][state.board[i]]);
  }

  function onUndo() {
    if (state.won) return;
    const m = state.undo.pop();
    if (!m) return;
    Feel.play('erase');
    if (m.board) {              // undoing Clear
      state.board = m.board;
      for (let i = 0; i < CELLS; i++) renderCell(i);
    } else {
      state.board[m.cell] = m.prev;
      renderCell(m.cell);
    }
    updateUndoBtn();
    afterChange();
  }

  function onClear() {
    if (state.won) return;
    clearTimeout(errTimer);
    cancelHint();
    state.undo.push({ board: state.board });
    state.board = state.puzzle.givens.slice();
    clearErrorMarks();
    setMessage('', '');
    for (let i = 0; i < CELLS; i++) renderCell(i);
    updateUndoBtn();
    saveState();
  }

  // ---------- Hint ----------

  function clearHintMarks() {
    for (const cell of cells) cell.classList.remove('hint-involved', 'hint-target');
  }

  function cancelHint() {
    clearTimeout(hintFillTimer);
    clearTimeout(hintLingerTimer);
    hintFillTimer = null;
    hintLingerTimer = null;
    clearHintMarks();
    hintBusy = false;
    hintBtn.disabled = state.won;
  }

  function onHint() {
    if (state.won || hintBusy) return;
    const h = E.hint(state.board, state.puzzle);
    if (!h) return;
    hintBusy = true;
    hintBtn.disabled = true;
    clearHintMarks();
    for (const c of h.involved) cells[c].classList.add('hint-involved');
    cells[h.cell].classList.add('hint-target');
    setMessage(h.reason, 'hint');
    Feel.play('hint');
    hintFillTimer = setTimeout(() => {
      applyMove(h.cell, h.value, true); // a hint counts as a move for undo
      hintLingerTimer = setTimeout(() => {
        clearHintMarks();
        hintBusy = false;
        hintBtn.disabled = state.won;
      }, HINT_LINGER_MS);
    }, HINT_FILL_MS);
  }

  // ---------- Win ----------

  function win() {
    state.won = true;
    stopTimer();
    clearTimeout(errTimer);
    clearErrorMarks();
    updateUndoBtn();
    hintBtn.disabled = true;
    clearBtn.disabled = true;
    let solves = 1;
    try {
      solves = parseInt(localStorage.getItem(SOLVES_KEY) || '0', 10) + 1;
      localStorage.setItem(SOLVES_KEY, String(solves));
      localStorage.removeItem(STATE_KEY);
    } catch (e) { /* ignore */ }
    winTitle.textContent = 'Level ' + state.puzzleNo + ' solved';
    winSub.textContent = 'In ' + fmtTime(state.elapsed) + ', ' + (solves === 1 ? 'your first solve' : solves + ' solved so far');
    setMessage('', '');
    setTimeout(() => {
      boardEl.classList.add('won');
      Feel.celebrate(boardEl, ['#ffcb47', '#d9480f', '#4660b5']);
      toolsEl.hidden = true;
      winPanel.hidden = false;
      newPuzzleBtn.focus();
    }, WIN_DELAY_MS);
  }

  // ---------- Puzzle lifecycle ----------

  function startPuzzle(puzzle, board, undo, elapsed, puzzleNo) {
    state.puzzle = puzzle;
    state.board = board;
    state.undo = undo;
    state.elapsed = elapsed;
    state.puzzleNo = puzzleNo;
    state.won = false;
    cancelHint();
    clearBtn.disabled = false;
    winPanel.hidden = true;
    toolsEl.hidden = false;
    boardEl.classList.remove('won');
    clearTimeout(errTimer);
    levelName.textContent = 'Level ' + puzzleNo;
    buildBoard();
    setMessage('', '');
    updateUndoBtn();
    renderTimer();
    saveState();
    if (!document.hidden) startTimer();
  }

  // Highest unlocked level. Grows only when advancing to a new level, which is
  // solve-gated (see newPuzzle), so it equals the highest level legitimately
  // reached. Clamped to the pack size.
  function getMaxLevel() {
    const total = PUZZLES ? PUZZLES.length : Infinity;
    let m = 1;
    try { m = parseInt(localStorage.getItem(MAX_KEY) || '1', 10) || 1; } catch (e) { /* ignore */ }
    return Math.min(Math.max(m, 1), total);
  }

  function unlockUpTo(no) {
    try { if (no > getMaxLevel()) localStorage.setItem(MAX_KEY, String(no)); } catch (e) { /* ignore */ }
  }

  // Advance to the next campaign level, looping back to #1 after the last.
  function newPuzzle() {
    stopTimer();
    const total = PUZZLES ? PUZZLES.length : 0;
    let no = 1;
    try {
      const prev = parseInt(localStorage.getItem(NO_KEY) || '0', 10) || 0;
      no = total ? (prev % total) + 1 : prev + 1;
      localStorage.setItem(NO_KEY, String(no));
    } catch (e) { /* ignore */ }
    unlockUpTo(no);
    const puzzle = PUZZLES ? PUZZLES[no - 1] : E.generatePuzzle();
    startPuzzle(puzzle, puzzle.givens.slice(), [], 0, no);
  }

  // Jump to an already-unlocked level from the selector (does not advance the
  // frontier). Starts the chosen level fresh.
  function goToLevel(no) {
    if (!PUZZLES || no < 1 || no > PUZZLES.length || no > getMaxLevel()) return;
    stopTimer();
    levelsOverlay.hidden = true;
    try { localStorage.setItem(NO_KEY, String(no)); } catch (e) { /* ignore */ }
    const puzzle = PUZZLES[no - 1];
    startPuzzle(puzzle, puzzle.givens.slice(), [], 0, no);
  }

  // One-time campaign restart: when CAMPAIGN_EPOCH changes, wipe every player
  // back to a clean Level 1 (in-progress board, level, unlocks, and lifetime
  // solves all cleared). Runs before any saved state is read.
  function applyEpochReset() {
    try {
      if (localStorage.getItem(EPOCH_KEY) === CAMPAIGN_EPOCH) return;
      localStorage.removeItem(STATE_KEY);
      localStorage.removeItem(NO_KEY);
      localStorage.removeItem(MAX_KEY);
      localStorage.removeItem(SOLVES_KEY);
      localStorage.setItem(EPOCH_KEY, CAMPAIGN_EPOCH);
    } catch (e) { /* ignore */ }
  }

  function init() {
    applyEpochReset();
    const saved = loadState();
    if (saved) {
      startPuzzle(saved.puzzle, saved.board, saved.undo || [], saved.elapsed || 0,
        saved.puzzleNo || 1);
      // Re-surface error marks (after the usual beat) on a restored board.
      afterChange();
    } else {
      newPuzzle();
      if (state.puzzleNo === 1) openRules();
    }
  }

  // ---------- Overlays ----------

  function openRules() {
    rulesOverlay.hidden = false;
    stopTimer();
    rulesOverlay.firstElementChild.focus();
  }

  function closeRules() {
    rulesOverlay.hidden = true;
    if (!state.won && !document.hidden && levelsOverlay.hidden) startTimer();
    howBtn.focus();
  }

  // ---------- Level selector ----------

  function renderLevels() {
    const total = PUZZLES ? PUZZLES.length : 0;
    const max = getMaxLevel();
    const frag = document.createDocumentFragment();
    for (let n = 1; n <= total; n++) {
      const locked = n > max;
      const current = n === state.puzzleNo;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'level-tile' + (locked ? ' locked' : '') + (current ? ' current' : '');
      btn.textContent = String(n);
      btn.setAttribute('aria-label', `Level ${n}${current ? ', current' : ''}${locked ? ', locked' : ''}`);
      if (locked) btn.disabled = true;
      else btn.addEventListener('click', () => goToLevel(n));
      frag.appendChild(btn);
    }
    levelsGrid.innerHTML = '';
    levelsGrid.appendChild(frag);
  }

  function openLevels() {
    if (!PUZZLES) return;
    renderLevels();
    levelsOverlay.hidden = false;
    stopTimer();
    const cur = levelsGrid.querySelector('.current');
    if (cur) {
      levelsGrid.scrollTop = cur.offsetTop - levelsGrid.offsetTop
        - (levelsGrid.clientHeight - cur.clientHeight) / 2;
    }
    levelsCloseBtn.focus();
  }

  function closeLevels() {
    levelsOverlay.hidden = true;
    if (!state.won && !document.hidden && rulesOverlay.hidden) startTimer();
    puzzleNoEl.focus();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!levelsOverlay.hidden) closeLevels();
    else if (!rulesOverlay.hidden) closeRules();
  });

  // ---------- Wiring ----------

  Feel.arrowKeys(boardEl, () => cells, () => SIZE);
  undoBtn.addEventListener('click', onUndo);
  hintBtn.addEventListener('click', onHint);
  clearBtn.addEventListener('click', onClear);
  howBtn.addEventListener('click', openRules);
  rulesCloseBtn.addEventListener('click', closeRules);
  rulesOverlay.addEventListener('click', (e) => { if (e.target === rulesOverlay) closeRules(); });
  newPuzzleBtn.addEventListener('click', newPuzzle);
  puzzleNoEl.addEventListener('click', openLevels);
  levelsCloseBtn.addEventListener('click', closeLevels);
  levelsOverlay.addEventListener('click', (e) => { if (e.target === levelsOverlay) closeLevels(); });

  init();

  // ---------- Debug handle (automated testing only) ----------
  window.__tango = {
    getPuzzle: () => state.puzzle,
    getBoard: () => state.board.slice(),
    setCell: (i, v) => applyMove(i, v, true),
    newPuzzle,
  };
})();
