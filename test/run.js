#!/usr/bin/env node
// WordLoom test suite — run with: node test/run.js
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

// Full game simulation: AI vs AI, verify tile accounting
function simulate() {
  const b = makeBoard();
  const gbag = makeBag();
  const players = [
    { rack: drawTiles(gbag, 7), score: 0 },
    { rack: drawTiles(gbag, 7), score: 0 },
  ];
  let turn = 0, passes = 0, moves = 0;
  while (moves < 60) {
    const p = players[turn];
    const m = AI.bestMove(b, p.rack);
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
const sim = simulate();
console.log('simulated game:', JSON.stringify(sim));
check('full AI vs AI game completes with scores', sim.ok);

console.log(failures ? '\n' + failures + ' FAILURES' : '\nALL TESTS PASSED');
process.exit(failures ? 1 : 0);
