// WordLoom computer opponent.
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

  // Difficulty: 'hard' plays the top-scoring move; 'medium' and 'easy' aim
  // for ~65% / ~35% of the best available score, with slight variety.
  function pickByDifficulty(moves, difficulty) {
    if (!moves.length) return null;
    moves.sort((a, b) => b.result.total - a.result.total);
    if (difficulty === 'hard' || !difficulty || moves.length === 1) return moves[0];
    const best = moves[0].result.total;
    const frac = difficulty === 'easy' ? 0.35 : 0.65;
    const target = Math.max(2, Math.round(best * frac));
    const pool = moves.filter(m => m.result.total <= target);
    if (!pool.length) return moves[moves.length - 1];
    return pool[Math.floor(Math.random() * Math.min(3, pool.length))];
  }

  // Find a move for the given rack at the given difficulty. Returns
  // { placements, result } or null if no legal move exists.
  function bestMove(board, rack, difficulty) {
    buildIndex();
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
            if (result.valid) moves.push({ placements, result });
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

  return { bestMove, tilesToSwap };
})();
