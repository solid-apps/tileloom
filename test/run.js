#!/usr/bin/env node
// TileLoom test suite — run with: node test/run.js
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

// Load the browser scripts into one function scope and export the API
const src = ['words.js', 'engine.js', 'ai.js']
  .map(f => fs.readFileSync(path.join(ROOT, f), 'utf8'))
  .join('\n');
const api = new Function(src + `
  return { SIZE, CENTER, RACK_SIZE, BINGO_BONUS, BLANK, TILES, PREMIUMS,
           premiumAt, isWord, makeBag, drawTiles, makeBoard, boardEmpty,
           validateMove, applyMove, rackValue, AI };
`)();
const { premiumAt, isWord, makeBag, drawTiles, makeBoard,
        validateMove, applyMove, AI, PREMIUMS } = api;

let failures = 0;
function check(name, cond) {
  if (!cond) { failures++; console.log('FAIL:', name); }
  else console.log('ok:', name);
}

// Premium layout
const counts = {};
for (const k in PREMIUMS) counts[PREMIUMS[k]] = (counts[PREMIUMS[k]] || 0) + 1;
check('center is 2W', premiumAt(7, 7) === '2W');
check('premium counts', counts['3W'] === 8 && counts['2W'] === 9 && counts['3L'] === 12 && counts['2L'] === 16);
check('layout symmetric', (() => {
  for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) {
    if (premiumAt(r, c) !== premiumAt(14 - r, c)) return false;
    if (premiumAt(r, c) !== premiumAt(r, 14 - c)) return false;
  }
  return true;
})());

// Bag
const bag = makeBag();
check('bag has 102 tiles', bag.length === 102);
check('bag has 2 blanks', bag.filter(t => t === '?').length === 2);

// Dictionary
check('dict has "loom"', isWord('loom'));
check('dict lacks "zzzz"', !isWord('zzzz'));

// Move validation
let board = makeBoard();
const move1 = [
  { r: 7, c: 5, letter: 'H' }, { r: 7, c: 6, letter: 'E' },
  { r: 7, c: 7, letter: 'L' }, { r: 7, c: 8, letter: 'P' },
];
let res = validateMove(board, move1);
check('first move valid', res.valid);
check('first move score (2L on H, 2W center)', res.total === 22);
check('off-center first move rejected',
  !validateMove(board, [{ r: 0, c: 0, letter: 'H' }, { r: 0, c: 1, letter: 'E' }]).valid);
applyMove(board, move1);

res = validateMove(board, [{ r: 8, c: 6, letter: 'A' }, { r: 9, c: 6, letter: 'T' }]);
check('cross word EAT valid', res.valid && res.words.some(w => w.word === 'EAT'));
check('disconnected move rejected',
  !validateMove(board, [{ r: 0, c: 0, letter: 'A' }, { r: 0, c: 1, letter: 'T' }]).valid);
check('gapped move rejected',
  !validateMove(board, [{ r: 7, c: 4, letter: 'A' }, { r: 7, c: 10, letter: 'T' }]).valid);
check('non-word rejected', !validateMove(board, [{ r: 8, c: 5, letter: 'Q' }]).valid);
applyMove(board, [{ r: 8, c: 6, letter: 'A' }, { r: 9, c: 6, letter: 'T' }]);
res = validateMove(board, [{ r: 7, c: 9, letter: 'S' }]);
check('single-tile extension HELPS', res.valid && res.words.some(w => w.word === 'HELPS'));
const blankRes = validateMove(board, [{ r: 7, c: 9, letter: 'S', blank: true }]);
check('blank scores zero for its letter', blankRes.valid && blankRes.total < res.total);

// AI
board = makeBoard();
let move = AI.bestMove(board, ['C', 'A', 'T', 'S', 'E', 'R', 'D']);
check('AI finds a first move', !!move && move.result.valid);
check('AI first move crosses center', move.placements.some(p => p.r === 7 && p.c === 7));
applyMove(board, move.placements);
check('AI finds a follow-up', !!AI.bestMove(board, ['Q', 'U', 'I', 'Z', 'N', 'O', '?']));
check('AI handles blank-heavy rack', !!AI.bestMove(board, ['?', '?', 'Q', 'Z', 'X', 'J', 'K']));

// Difficulty: easier settings never beat 'hard', and trend weaker
const rack = ['Q', 'U', 'I', 'Z', 'N', 'O', 'S'];
const hardScore = AI.bestMove(board, rack, 'hard').result.total;
let easyOk = true, medOk = true, easySum = 0, medSum = 0;
for (let i = 0; i < 10; i++) {
  const e = AI.bestMove(board, rack, 'easy').result.total;
  const m = AI.bestMove(board, rack, 'medium').result.total;
  if (e > hardScore) easyOk = false;
  if (m > hardScore) medOk = false;
  easySum += e; medSum += m;
}
console.log('difficulty avg scores — easy:', easySum / 10, 'medium:', medSum / 10, 'hard:', hardScore);
check('easy never exceeds hard', easyOk);
check('medium never exceeds hard', medOk);
check('easy averages below hard', easySum / 10 < hardScore);

// Leave evaluation sanity
check('blank+S is a good leave', AI.evalLeave(['?', 'S'], 50) > AI.evalLeave(['Q', 'V'], 50));
check('duplicates penalized', AI.evalLeave(['S', 'E'], 50) > AI.evalLeave(['S', 'S'], 50));
check('endgame dumps high tiles', AI.evalLeave(['Q', 'Z'], 0) < AI.evalLeave(['E'], 0));

// Stats module (localStorage stubbed)
const statsSrc = fs.readFileSync(path.join(ROOT, 'stats.js'), 'utf8');
const Stats = new Function(`
  const store = {};
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
  ${statsSrc}
  return Stats;
`)();
Stats.recordMove({ total: 30, bingo: false, words: [{ word: 'HELP', score: 22 }, { word: 'EAT', score: 8 }] });
Stats.recordMove({ total: 75, bingo: true, words: [{ word: 'QUIXOTE', score: 75 }] });
check('stats: moves and points tallied', Stats.data.moves === 2 && Stats.data.points === 105);
check('stats: best word tracked', Stats.data.bestWord.word === 'QUIXOTE' && Stats.data.bestWord.score === 75);
check('stats: bingo counted', Stats.data.bingos === 1);
Stats.recordGame('hard', 300, 250);
Stats.recordGame('hard', 310, 200);
check('stats: streak builds', Stats.data.streak.current === 2 && Stats.data.streak.best === 2);
Stats.recordGame('medium', 200, 260);
check('stats: loss breaks streak', Stats.data.streak.current === 0 && Stats.data.streak.best === 2);
check('stats: per-difficulty tallies', Stats.data.vsAI.hard.w === 2 && Stats.data.vsAI.medium.l === 1);
check('stats: best game tracked', Stats.data.bestGame.score === 310);
Stats.reset();
check('stats: reset clears', Stats.data.moves === 0 && Stats.data.streak.best === 0);

// Full game simulation: AI vs AI, verify tile accounting
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulate(diff0, diff1, seed) {
  const b = makeBoard();
  const gbag = makeBag(seed !== undefined ? mulberry32(seed) : undefined);
  const players = [
    { rack: drawTiles(gbag, 7), score: 0 },
    { rack: drawTiles(gbag, 7), score: 0 },
  ];
  let turn = 0, passes = 0, moves = 0;
  while (moves < 60) {
    const p = players[turn];
    const m = AI.bestMove(b, p.rack, turn === 0 ? diff0 : diff1, { bagCount: gbag.length });
    if (m) {
      const rackCopy = p.rack.slice();
      for (const pl of m.placements) {
        const i = rackCopy.indexOf(pl.blank ? '?' : pl.letter);
        if (i === -1) return { ok: false, why: 'AI used tile not on rack' };
      rackCopy.splice(i, 1);
      }
      applyMove(b, m.placements);
      p.score += m.result.total;
      p.rack = rackCopy.concat(drawTiles(gbag, 7 - rackCopy.length));
      passes = 0;
      if (p.rack.length === 0 && gbag.length === 0) break;
    } else {
      passes++;
      if (passes >= 4) break;
    }
    turn = 1 - turn;
    moves++;
  }
  return { ok: players[0].score > 0 && players[1].score > 0, s: [players[0].score, players[1].score], moves };
}
const sim = simulate('hard', 'hard');
console.log('simulated game:', JSON.stringify(sim));
check('full AI vs AI game completes with scores', sim.ok);

// Benchmark smart-hard vs raw-greedy (opt in: AI_BENCH=N seed-paired rounds;
// each round plays the same shuffled bag twice with roles swapped)
const bench = parseInt(process.env.AI_BENCH || '0', 10);
if (bench > 0) {
  let smartWins = 0, ties = 0, margin = 0;
  for (let g = 0; g < bench; g++) {
    const seed = 1000 + g;
    const a = simulate('hard', 'greedy', seed);
    const b2 = simulate('greedy', 'hard', seed);
    for (const [smart, greedy] of [[a.s[0], a.s[1]], [b2.s[1], b2.s[0]]]) {
      if (smart > greedy) smartWins++;
      else if (smart === greedy) ties++;
      margin += smart - greedy;
    }
    console.log('round', g + 1, 'A', a.s.join('-'), 'B', b2.s.join('-'));
  }
  const games = bench * 2;
  console.log('BENCH: smart won ' + smartWins + '/' + games +
    ' (ties ' + ties + '), avg margin ' + (margin / games).toFixed(1));
}

console.log(failures ? '\n' + failures + ' FAILURES' : '\nALL TESTS PASSED');
process.exit(failures ? 1 : 0);
