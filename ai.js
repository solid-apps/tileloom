// TileLoom computer opponent.
// Strategy: enumerate every legal placement segment on all 30 lines, match
// dictionary words of the right length against board constraints and the
// rack (blanks included), validate via the engine, and play the best score.

'use strict';

const AI = (() => {
  // Words bucketed by length, with a letter bitmask for fast pruning
  const WORDS_BY_LEN = {};
  const A_CODE = 'a'.charCodeAt(0);

  function wordMask(w) {
    let m = 0;
    for (let i = 0; i < w.length; i++) m |= 1 << (w.charCodeAt(i) - A_CODE);
    return m;
  }

  let built = false;
  function buildIndex() {
    if (built) return;
    for (const w of DICT) {
      const len = w.length;
      (WORDS_BY_LEN[len] || (WORDS_BY_LEN[len] = [])).push([w, wordMask(w)]);
    }
    built = true;
  }

  // Extract a line of the board: array of { r, c, letter|null }
  function getLine(board, index, dir) {
    const cells = [];
    for (let i = 0; i < SIZE; i++) {
      const r = dir === 'H' ? index : i;
      const c = dir === 'H' ? i : index;
      const tile = board[r][c];
      cells.push({ r, c, letter: tile ? tile.letter.toLowerCase() : null });
    }
    return cells;
  }

  function hasNeighbor(board, r, c) {
    return (r > 0 && board[r - 1][c]) || (r < SIZE - 1 && board[r + 1][c]) ||
           (c > 0 && board[r][c - 1]) || (c < SIZE - 1 && board[r][c + 1]);
  }

  // Rack-leave heuristics: how much is a tile worth keeping for next turn?
  const LEAVE_VAL = {
    '?': 7, S: 4, E: 2.5, R: 1.5, A: 1, N: 1, T: 1, L: 1,
    I: 0.5, D: 0.5, O: 0.5, H: 0.5, C: 0.5, G: 0, M: 0, X: 0,
    B: -0.5, P: -0.5, Y: -0.5, U: -1, F: -1, W: -1, K: -1,
    V: -2, J: -2, Z: -2, Q: -5,
  };
  const VOWELS = 'AEIOU';

  function evalLeave(leave, bagCount) {
    // Endgame: leftover tiles are deducted at the end, so dump them
    if (bagCount === 0) {
      return -2 * leave.reduce((s, l) => s + TILES[l][1], 0);
    }
    let v = 0, vow = 0, cons = 0;
    const seen = {};
    for (const l of leave) {
      v += LEAVE_VAL[l] || 0;
      seen[l] = (seen[l] || 0) + 1;
      if (seen[l] > 1 && l !== '?') v -= 1.5; // duplicates clog the rack
      if (l === '?') continue;
      if (VOWELS.includes(l)) vow++; else cons++;
    }
    v -= 0.75 * Math.max(0, Math.abs(vow - cons) - 1); // keep a playable mix
    return v;
  }

  // Penalty for opening premium word squares to the opponent
  function evalDefense(board, placements) {
    const covered = new Set(placements.map(p => p.r + ',' + p.c));
    let pen = 0;
    for (const p of placements) {
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const r = p.r + dr, c = p.c + dc;
        if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) continue;
        if (board[r][c] || covered.has(r + ',' + c)) continue;
        const prem = premiumAt(r, c);
        if (prem === '3W') pen += 6;
        else if (prem === '2W') pen += 2.5;
        else if (prem === '3L') pen += 1;
      }
    }
    return pen;
  }

  // Difficulty: 'hard' plays the best move by adjusted value (score plus
  // rack leave minus defensive risk); 'medium' and 'easy' aim for
  // ~65% / ~35% of the best raw score, with slight variety.
  function pickByDifficulty(moves, difficulty) {
    if (!moves.length) return null;
    if (difficulty === 'hard' || !difficulty || moves.length === 1) {
      moves.sort((a, b) => b.adj - a.adj);
      return moves[0];
    }
    moves.sort((a, b) => b.result.total - a.result.total);
    if (difficulty === 'greedy') return moves[0]; // raw max; used for benchmarks
    const best = moves[0].result.total;
    const frac = difficulty === 'easy' ? 0.35 : 0.65;
    const target = Math.max(2, Math.round(best * frac));
    const pool = moves.filter(m => m.result.total <= target);
    if (!pool.length) return moves[moves.length - 1];
    return pool[Math.floor(Math.random() * Math.min(3, pool.length))];
  }

  // Find a move for the given rack at the given difficulty. opts.bagCount
  // enables endgame awareness (defaults to a full-ish bag). Returns
  // { placements, result } or null if no legal move exists.
  function bestMove(board, rack, difficulty, opts) {
    buildIndex();
    const bagCount = opts && typeof opts.bagCount === 'number' ? opts.bagCount : 50;
    const firstMove = boardEmpty(board);

    // Rack letter counts (uppercase letters + '?')
    const rackCount = {};
    for (const l of rack) rackCount[l] = (rackCount[l] || 0) + 1;
    const blanks = rackCount[BLANK] || 0;

    let rackMask = 0;
    for (const l of rack) {
      if (l !== BLANK) rackMask |= 1 << (l.toLowerCase().charCodeAt(0) - A_CODE);
    }

    const moves = [];

    const lines = [];
    for (let i = 0; i < SIZE; i++) {
      lines.push(getLine(board, i, 'H'));
      lines.push(getLine(board, i, 'V'));
    }

    for (const line of lines) {
      // Enumerate candidate segments [s, s+len)
      for (let s = 0; s < SIZE - 1; s++) {
        // Word cannot start mid-word: cell before must be empty or edge
        if (s > 0 && line[s - 1].letter) continue;
        for (let len = 2; s + len <= SIZE; len++) {
          const end = s + len - 1;
          // Cell after must be empty or edge
          if (end < SIZE - 1 && line[end + 1].letter) continue;

          // Segment stats
          let empties = 0, anchored = false, segMask = 0;
          for (let i = s; i <= end; i++) {
            const cell = line[i];
            if (cell.letter) {
              anchored = true;
              segMask |= 1 << (cell.letter.charCodeAt(0) - A_CODE);
            } else {
              empties++;
              if (firstMove) {
                if (cell.r === CENTER && cell.c === CENTER) anchored = true;
              } else if (hasNeighbor(board, cell.r, cell.c)) {
                anchored = true;
              }
            }
          }
          if (!empties || empties > rack.length || !anchored) continue;
          // Skip if this segment is fully covered by a longer valid segment
          // starting here only when trailing letter forces extension (handled
          // by the boundary checks above).

          const availMask = rackMask | segMask;
          const bucket = WORDS_BY_LEN[len];
          if (!bucket) continue;

          for (let b = 0; b < bucket.length; b++) {
            const w = bucket[b][0];
            // Prune: word uses a letter not on rack or board (unless blanks)
            if (!blanks && (bucket[b][1] & ~availMask)) continue;

            // Match fixed letters and collect needed tiles
            let ok = true;
            for (let i = 0; i < len; i++) {
              const fixed = line[s + i].letter;
              if (fixed && fixed !== w[i]) { ok = false; break; }
            }
            if (!ok) continue;

            // Check rack can supply the empty squares (blanks fill gaps)
            const need = {};
            for (let i = 0; i < len; i++) {
              if (!line[s + i].letter) {
                const L = w[i].toUpperCase();
                need[L] = (need[L] || 0) + 1;
              }
            }
            let blanksLeft = blanks;
            const blankFor = {};
            for (const L in need) {
              const short = need[L] - (rackCount[L] || 0);
              if (short > 0) {
                if (short > blanksLeft) { ok = false; break; }
                blanksLeft -= short;
                blankFor[L] = short;
              }
            }
            if (!ok) continue;

            // Build placements (use real tiles first, blanks for the rest)
            const placements = [];
            const realLeft = {};
            for (const L in rackCount) realLeft[L] = rackCount[L];
            for (let i = 0; i < len; i++) {
              const cell = line[s + i];
              if (cell.letter) continue;
              const L = w[i].toUpperCase();
              const useBlank = !(realLeft[L] > 0);
              if (!useBlank) realLeft[L]--;
              placements.push({ r: cell.r, c: cell.c, letter: L, blank: useBlank });
            }

            const result = validateMove(board, placements);
            if (result.valid) {
              const usedIdx = new Set();
              const leave = rack.slice();
              for (const p of placements) {
                const want = p.blank ? BLANK : p.letter;
                const i = leave.indexOf(want);
                if (i !== -1) leave.splice(i, 1);
              }
              const adj = result.total + evalLeave(leave, bagCount) -
                          evalDefense(board, placements);
              moves.push({ placements, result, adj });
            }
          }
        }
      }
    }
    return pickByDifficulty(moves, difficulty);
  }

  // Choose tiles to swap when no move is found: dump duplicates and
  // high-value clunkers, keep vowel/consonant balance.
  function tilesToSwap(rack) {
    const keepScore = (l) => {
      if (l === BLANK) return 100;
      const [, val] = TILES[l];
      const vowel = 'AEIOU'.includes(l);
      return (vowel ? 3 : 2) - val * 0.5;
    };
    const sorted = rack.slice().sort((a, b) => keepScore(a) - keepScore(b));
    return sorted.slice(0, Math.min(4, rack.length));
  }

  return { bestMove, tilesToSwap, evalLeave };
})();
