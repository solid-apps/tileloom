// WordLoom UI: rendering, interaction, and turn flow.

'use strict';

(() => {
  const $ = (sel) => document.querySelector(sel);
  const boardEl = $('#board');
  const rackEl = $('#rack');
  const statusEl = $('#status');
  const historyEl = $('#history');

  const SAVE_KEY = 'wordloom-save-v1';

  // --- Game state ---
  let state = null;
  // state = {
  //   mode: 'ai' | 'local',
  //   board: 15x15 of null | {letter, blank},
  //   bag: [letters],
  //   players: [{name, rack, score, isAI}],
  //   turn: 0|1,
  //   passes: consecutive scoreless turns,
  //   history: [{player, text, score}],
  //   over: bool,
  // }

  let pending = [];        // tiles placed this turn: {r, c, letter, blank, rackIndex}
  let selectedRackIndex = null;
  let swapMode = false;
  let swapSelection = new Set();
  let popKey = null;       // one-shot: cell key to pop-animate on next render
  let glowKeys = null;     // one-shot: cell keys to glow on next render (last move)

  // --- Persistence ---

  function save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }
  function loadSave() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s || !s.players || s.over) return null;
      return s;
    } catch (e) { return null; }
  }
  function clearSave() {
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
  }

  // --- Game setup ---

  function newGame(mode, difficulty) {
    const bag = makeBag();
    const aiName = 'Computer (' + (difficulty ? difficulty[0].toUpperCase() + difficulty.slice(1) : 'Hard') + ')';
    state = {
      mode,
      difficulty: difficulty || 'hard',
      board: makeBoard(),
      bag,
      players: [
        { name: 'Player 1', rack: drawTiles(bag, RACK_SIZE), score: 0, isAI: false },
        mode === 'ai'
          ? { name: aiName, rack: drawTiles(bag, RACK_SIZE), score: 0, isAI: true }
          : { name: 'Player 2', rack: drawTiles(bag, RACK_SIZE), score: 0, isAI: false },
      ],
      gid: Math.random().toString(36).slice(2, 10),
      turn: 0,
      passes: 0,
      history: [],
      over: false,
    };
    pending = [];
    selectedRackIndex = null;
    swapMode = false;
    swapSelection.clear();
    hideOverlays();
    renderAll();
    setStatus(mode === 'link'
      ? 'Link game: play the first word, then send the link to your friend.'
      : state.players[0].name + ' starts. Place a word across the center star.');
    save();
  }

  // --- Rendering ---

  function buildBoardDOM() {
    boardEl.innerHTML = '';
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.dataset.r = r;
        cell.dataset.c = c;
        const prem = premiumAt(r, c);
        if (prem) {
          cell.classList.add('p' + prem);
          cell.dataset.label = (r === CENTER && c === CENTER) ? '★' : prem;
        }
        cell.addEventListener('click', () => onCellClick(r, c));
        boardEl.appendChild(cell);
      }
    }
  }

  function tileDOM(letter, blank, points) {
    const t = document.createElement('div');
    t.className = 'tile' + (blank ? ' blank' : '');
    t.innerHTML = '<span class="letter">' + (letter || '') + '</span>' +
      '<span class="pts">' + (blank ? '' : points) + '</span>';
    return t;
  }

  function renderBoard() {
    for (const cell of boardEl.children) {
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const existing = cell.querySelector('.tile');
      if (existing) existing.remove();
      cell.classList.remove('pending');
      const placed = state.board[r][c];
      const pend = pending.find(p => p.r === r && p.c === c);
      const key = r + ',' + c;
      if (placed) {
        const t = tileDOM(placed.letter, placed.blank, letterValue(placed.letter, placed.blank));
        if (glowKeys && glowKeys.has(key)) t.classList.add('just-played');
        cell.appendChild(t);
      } else if (pend) {
        const t = tileDOM(pend.letter, pend.blank, letterValue(pend.letter, pend.blank));
        if (key === popKey) t.classList.add('pop');
        cell.classList.add('pending');
        cell.appendChild(t);
      }
    }
    popKey = null;
    glowKeys = null;
  }

  function floatScore(text) {
    const el = document.createElement('div');
    el.className = 'float-score';
    el.textContent = text;
    $('.center').appendChild(el);
    el.addEventListener('animationend', () => el.remove());
  }

  function bumpScore(playerIndex) {
    const el = $('#p' + playerIndex + '-score');
    el.classList.remove('bump');
    void el.offsetWidth; // restart the animation
    el.classList.add('bump');
  }

  function renderRack() {
    rackEl.innerHTML = '';
    // In vs-computer mode always show the human's rack
    const player = state.mode === 'ai' ? state.players[0] : state.players[state.turn];
    const hideTiles = player.isAI;
    player.rack.forEach((letter, i) => {
      const slot = document.createElement('div');
      slot.className = 'rack-slot';
      const usedByPending = pending.some(p => p.rackIndex === i);
      if (!usedByPending) {
        const t = tileDOM(hideTiles ? '' : letter === BLANK ? '' : letter,
                          letter === BLANK, hideTiles ? '' : TILES[letter][1]);
        if (hideTiles) t.classList.add('facedown');
        if (i === selectedRackIndex) t.classList.add('selected');
        if (swapMode && swapSelection.has(i)) t.classList.add('swap-selected');
        t.addEventListener('click', () => onRackTileClick(i));
        if (!hideTiles) t.addEventListener('pointerdown', (e) => onRackPointerDown(e, i, t));
        slot.appendChild(t);
      }
      rackEl.appendChild(slot);
    });
  }

  function renderScores() {
    state.players.forEach((p, i) => {
      $('#p' + i + '-name').textContent = p.name;
      $('#p' + i + '-score').textContent = p.score;
      $('#player-' + i).classList.toggle('active', state.turn === i && !state.over);
    });
    $('#bag-count').textContent = state.bag.length;
  }

  function renderHistory() {
    historyEl.innerHTML = '';
    for (let i = state.history.length - 1; i >= 0; i--) {
      const h = state.history[i];
      const li = document.createElement('li');
      li.innerHTML = '<b>' + h.player + '</b> ' + h.text +
        (h.score ? ' <span class="hscore">+' + h.score + '</span>' : '');
      historyEl.appendChild(li);
    }
  }

  function renderAll() {
    renderBoard();
    renderRack();
    renderScores();
    renderHistory();
    $('#btn-swap').textContent = swapMode ? 'Confirm Swap' : 'Swap';
    $('#btn-play').disabled = state.over || swapMode;
    $('#btn-share').style.display = state.mode === 'link' ? '' : 'none';
    renderPreview();
  }

  // Live score preview on the Play button while tiles are pending
  function renderPreview() {
    const btn = $('#btn-play');
    if (currentIsHuman() && !swapMode && pending.length) {
      const res = validateMove(state.board, pending);
      if (res.valid) {
        btn.textContent = 'Play +' + res.total;
        return;
      }
    }
    btn.textContent = 'Play';
  }

  function setStatus(msg, kind) {
    statusEl.textContent = msg;
    statusEl.className = kind || '';
  }

  // --- Interaction ---

  function currentIsHuman() {
    return !state.players[state.turn].isAI && !state.over;
  }

  function onRackTileClick(i) {
    if (suppressClick) { suppressClick = false; return; }
    if (!currentIsHuman()) return;
    if (swapMode) {
      if (swapSelection.has(i)) swapSelection.delete(i);
      else swapSelection.add(i);
      renderRack();
      return;
    }
    selectedRackIndex = (selectedRackIndex === i) ? null : i;
    renderRack();
  }

  function onCellClick(r, c) {
    if (suppressClick) { suppressClick = false; return; }
    if (!currentIsHuman() || swapMode) return;
    const pendIdx = pending.findIndex(p => p.r === r && p.c === c);
    if (pendIdx !== -1) {
      // Pick pending tile back up
      pending.splice(pendIdx, 1);
      Sound.play('pickup');
      renderAll();
      return;
    }
    if (state.board[r][c]) return;
    if (selectedRackIndex === null) return;
    placeFromRack(selectedRackIndex, r, c);
  }

  // Pointer-based tile dragging (works with mouse and touch)
  let dragState = null;
  let suppressClick = false;

  function onRackPointerDown(e, rackIndex, tileEl) {
    if (!currentIsHuman() || swapMode) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    suppressClick = false; // a fresh interaction clears any stale suppression
    dragState = { rackIndex, tileEl, startX: e.clientX, startY: e.clientY, ghost: null };
    try { tileEl.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
    tileEl.addEventListener('pointermove', onRackPointerMove);
    tileEl.addEventListener('pointerup', onRackPointerUp);
    tileEl.addEventListener('pointercancel', onRackPointerEnd);
  }

  function onRackPointerMove(e) {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.ghost) {
      if (dx * dx + dy * dy < 36) return; // ~6px threshold: still a tap
      const ghost = dragState.tileEl.cloneNode(true);
      ghost.classList.add('drag-ghost');
      document.body.appendChild(ghost);
      dragState.ghost = ghost;
      dragState.tileEl.classList.add('drag-src');
    }
    dragState.ghost.style.left = e.clientX + 'px';
    dragState.ghost.style.top = e.clientY + 'px';
  }

  function onRackPointerUp(e) {
    const ds = dragState;
    onRackPointerEnd();
    if (!ds || !ds.ghost) return; // was a tap: the click handler takes over
    // Eat the click that follows this pointerup; clear soon after in case
    // the browser never fires one (e.g. the tile was re-rendered)
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 100);
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const cell = el && el.closest ? el.closest('.cell') : null;
    if (cell) {
      const r = +cell.dataset.r, c = +cell.dataset.c;
      if (!state.board[r][c] && !pending.some(p => p.r === r && p.c === c)) {
        placeFromRack(ds.rackIndex, r, c);
      }
    }
  }

  function onRackPointerEnd() {
    if (!dragState) return;
    const { tileEl, ghost } = dragState;
    tileEl.removeEventListener('pointermove', onRackPointerMove);
    tileEl.removeEventListener('pointerup', onRackPointerUp);
    tileEl.removeEventListener('pointercancel', onRackPointerEnd);
    tileEl.classList.remove('drag-src');
    if (ghost) ghost.remove();
    dragState = null;
  }

  function placeFromRack(rackIndex, r, c) {
    const player = state.players[state.turn];
    if (pending.some(p => p.rackIndex === rackIndex)) return;
    const letter = player.rack[rackIndex];
    if (letter === undefined) return;
    selectedRackIndex = null;
    if (letter === BLANK) {
      openBlankPicker((chosen) => {
        pending.push({ r, c, letter: chosen, blank: true, rackIndex });
        popKey = r + ',' + c;
        Sound.play('place');
        renderAll();
      });
    } else {
      pending.push({ r, c, letter, blank: false, rackIndex });
      popKey = r + ',' + c;
      Sound.play('place');
      renderAll();
    }
  }

  function recallTiles() {
    if (pending.length) Sound.play('pickup');
    pending = [];
    selectedRackIndex = null;
    renderAll();
  }

  function shuffleRack() {
    if (!currentIsHuman() || pending.length) return;
    Sound.play('swap');
    const rack = state.players[state.turn].rack;
    for (let i = rack.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rack[i], rack[j]] = [rack[j], rack[i]];
    }
    renderRack();
  }

  // --- Turn flow ---

  function playPending() {
    if (!currentIsHuman()) return;
    const result = validateMove(state.board, pending);
    if (!result.valid) {
      setStatus(result.error, 'error');
      Sound.play('invalid');
      return;
    }
    commitMove(pending.map(p => ({ r: p.r, c: p.c, letter: p.letter, blank: p.blank })),
               pending.map(p => p.rackIndex), result);
  }

  function commitMove(placements, rackIndexes, result) {
    const player = state.players[state.turn];
    applyMove(state.board, placements);

    // Remove used tiles from rack, refill from bag
    const keep = player.rack.filter((_, i) => !rackIndexes.includes(i));
    player.rack = keep.concat(drawTiles(state.bag, RACK_SIZE - keep.length));

    player.score += result.total;
    state.passes = 0;
    const wordText = result.words.map(w => w.word).join(', ') +
      (result.bingo ? ' — all 7 tiles! +' + BINGO_BONUS : '');
    state.history.push({ player: player.name, text: 'played ' + wordText, score: result.total });
    if (!player.isAI) Stats.recordMove(result);
    pending = [];

    glowKeys = new Set(placements.map(p => p.r + ',' + p.c));
    floatScore('+' + result.total);
    bumpScore(state.turn);
    Sound.play(result.bingo ? 'bingo' : 'word');

    if (player.rack.length === 0 && state.bag.length === 0) {
      endGame(state.turn);
      return;
    }
    nextTurn('played "' + result.words[0].word + '" for ' + result.total + ' points.');
  }

  function passTurn() {
    if (!currentIsHuman()) return;
    doPass();
  }

  function doPass() {
    const player = state.players[state.turn];
    pending = [];
    state.passes++;
    state.history.push({ player: player.name, text: 'passed', score: 0 });
    if (state.passes >= 4) {
      endGame(null);
      return;
    }
    nextTurn('passed.');
  }

  function toggleSwap() {
    if (!currentIsHuman()) return;
    if (!swapMode) {
      if (state.bag.length === 0) {
        setStatus('The bag is empty — no swapping.', 'error');
        return;
      }
      recallTiles();
      swapMode = true;
      swapSelection.clear();
      setStatus('Select tiles to swap, then press Confirm Swap. (Esc to cancel)');
      renderAll();
      return;
    }
    // Confirm
    const indexes = [...swapSelection];
    if (!indexes.length) { cancelSwap(); return; }
    if (indexes.length > state.bag.length) {
      setStatus('Only ' + state.bag.length + ' tiles left in the bag.', 'error');
      return;
    }
    doSwap(indexes);
  }

  function doSwap(indexes) {
    const player = state.players[state.turn];
    const returned = indexes.map(i => player.rack[i]);
    player.rack = player.rack.filter((_, i) => !indexes.includes(i));
    player.rack = player.rack.concat(drawTiles(state.bag, indexes.length));
    // Return swapped tiles to bag at random positions
    for (const l of returned) {
      state.bag.splice(Math.floor(Math.random() * (state.bag.length + 1)), 0, l);
    }
    swapMode = false;
    swapSelection.clear();
    state.passes++;
    Sound.play('swap');
    state.history.push({ player: player.name, text: 'swapped ' + indexes.length + ' tiles', score: 0 });
    if (state.passes >= 4) { endGame(null); return; }
    nextTurn('swapped ' + indexes.length + ' tiles.');
  }

  function cancelSwap() {
    swapMode = false;
    swapSelection.clear();
    setStatus('Swap cancelled.');
    renderAll();
  }

  function nextTurn(lastAction) {
    const prev = state.players[state.turn];
    state.turn = 1 - state.turn;
    selectedRackIndex = null;
    save();
    renderAll();

    const next = state.players[state.turn];
    setStatus(prev.name + ' ' + lastAction + ' ' + next.name + "'s turn.");

    if (state.over) return;
    if (next.isAI) {
      setTimeout(aiTurn, 350);
    } else if (state.mode === 'local') {
      showHandover(next.name);
    } else if (state.mode === 'link') {
      showShare();
    }
  }

  // --- Link play ---

  async function updateLinkHash() {
    const payload = await LinkGame.encodeState(state);
    const url = LinkGame.urlFor(payload);
    history.replaceState(null, '', '#g=' + payload);
    $('#share-url').value = url;
    return url;
  }

  async function showShare(hint) {
    $('#share-hint').textContent = hint ||
      'Send this link to your opponent — it contains the whole game.';
    $('#share-url').value = 'Encoding game…';
    $('#overlay-share').classList.remove('hidden');
    $('#share-native').hidden = !navigator.share;
    await updateLinkHash();
  }

  function copyShareUrl() {
    const input = $('#share-url');
    const done = () => {
      $('#share-copy').textContent = 'Copied!';
      setTimeout(() => { $('#share-copy').textContent = 'Copy link'; }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(input.value).then(done).catch(() => {
        input.select();
        document.execCommand('copy');
        done();
      });
    } else {
      input.select();
      document.execCommand('copy');
      done();
    }
  }

  function aiTurn() {
    setStatus('Computer is thinking…');
    // Let the status paint before the search runs
    setTimeout(() => {
      const ai = state.players[state.turn];
      const move = AI.bestMove(state.board, ai.rack, state.difficulty || 'hard',
                               { bagCount: state.bag.length });
      if (move) {
        // Map placements back to rack indexes
        const rackLeft = ai.rack.map((l, i) => ({ l, i, used: false }));
        const rackIndexes = [];
        for (const p of move.placements) {
          const want = p.blank ? BLANK : p.letter;
          const slot = rackLeft.find(x => !x.used && x.l === want);
          slot.used = true;
          rackIndexes.push(slot.i);
        }
        commitMove(move.placements, rackIndexes, move.result);
      } else if (state.bag.length > 0) {
        doSwap0(AI.tilesToSwap(ai.rack));
      } else {
        doPass();
      }
    }, 30);
  }

  // AI swap by letters (not UI selection)
  function doSwap0(letters) {
    const ai = state.players[state.turn];
    const indexes = [];
    const pool = ai.rack.slice();
    for (const l of letters) {
      const i = pool.findIndex((x, idx) => x === l && !indexes.includes(idx));
      if (i !== -1) indexes.push(i);
    }
    doSwap(indexes);
  }

  // --- Game end ---

  function endGame(finisher) {
    state.over = true;
    // Rack adjustments
    state.players.forEach((p, i) => {
      const left = rackValue(p.rack);
      if (finisher === i) {
        const gain = state.players.reduce((s, q, j) => j === i ? s : s + rackValue(q.rack), 0);
        p.score += gain;
        if (gain) state.history.push({ player: p.name, text: 'went out — collects opponent tiles', score: gain });
      } else if (left) {
        p.score -= left;
        state.history.push({ player: p.name, text: 'loses ' + left + ' for unplayed tiles', score: 0 });
      }
    });
    clearSave();
    renderAll();

    const [a, b] = state.players;
    if (state.mode === 'ai') {
      Stats.recordGame(state.difficulty || 'hard', a.score, b.score);
    }
    let msg;
    if (a.score === b.score) msg = "It's a tie, " + a.score + ' – ' + b.score + '!';
    else {
      const w = a.score > b.score ? a : b;
      const l = a.score > b.score ? b : a;
      msg = w.name + ' wins ' + w.score + ' – ' + l.score + '!';
    }
    $('#gameover-text').textContent = msg;
    $('#btn-share-result').style.display = state.mode === 'link' ? '' : 'none';
    $('#overlay-gameover').classList.remove('hidden');
    setStatus(msg);
    if (state.mode === 'link') updateLinkHash();
    if (state.mode === 'ai') {
      Sound.play(a.score > b.score ? 'win' : a.score < b.score ? 'lose' : 'word');
    } else {
      Sound.play('win');
    }
  }

  // --- Overlays ---

  function hideOverlays() {
    document.querySelectorAll('.overlay').forEach(el => el.classList.add('hidden'));
  }

  function openBlankPicker(cb) {
    const grid = $('#blank-grid');
    grid.innerHTML = '';
    for (let i = 0; i < 26; i++) {
      const L = String.fromCharCode(65 + i);
      const btn = document.createElement('button');
      btn.className = 'blank-choice';
      btn.textContent = L;
      btn.addEventListener('click', () => {
        $('#overlay-blank').classList.add('hidden');
        cb(L);
      });
      grid.appendChild(btn);
    }
    $('#overlay-blank').classList.remove('hidden');
  }

  function showHandover(name) {
    $('#handover-text').textContent = 'Pass the device to ' + name;
    $('#overlay-handover').classList.remove('hidden');
    renderRack(); // will still show; hide via overlay
  }

  // --- Statistics dialog ---

  function showStats() {
    const d = Stats.data;
    const cap = (s) => s[0].toUpperCase() + s.slice(1);
    const tiers = ['easy', 'medium', 'hard'];
    const rows = tiers.map((k) => {
      const x = d.vsAI[k];
      return '<tr><td>' + cap(k) + '</td><td>' + x.w + '</td><td>' + x.l +
        '</td><td>' + x.t + '</td></tr>';
    }).join('');
    const games = tiers.reduce((s, k) => s + d.vsAI[k].w + d.vsAI[k].l + d.vsAI[k].t, 0);
    const wins = tiers.reduce((s, k) => s + d.vsAI[k].w, 0);
    const rate = games ? Math.round(100 * wins / games) : 0;
    const avg = d.moves ? (d.points / d.moves).toFixed(1) : '–';
    $('#stats-body').innerHTML =
      '<table class="stats-table"><tr><th>vs Computer</th><th>W</th><th>L</th><th>T</th></tr>' +
      rows + '</table>' +
      '<div class="stats-facts">' +
      '<div>Win rate <b>' + rate + '%</b> (' + wins + '/' + games + ')</div>' +
      '<div>Streak <b>' + d.streak.current + '</b> (best ' + d.streak.best + ')</div>' +
      '<div>Best word <b>' + (d.bestWord ? d.bestWord.word + ' +' + d.bestWord.score : '–') + '</b></div>' +
      '<div>Best game <b>' + (d.bestGame ? d.bestGame.score : '–') + '</b></div>' +
      '<div>Bingos <b>' + d.bingos + '</b></div>' +
      '<div>Avg move <b>' + avg + '</b> over ' + d.moves + ' moves</div>' +
      '</div>';
    $('#overlay-stats').classList.remove('hidden');
  }

  // --- Appearance (theme + board skin) ---

  function applyLook(kind, value, defaultValue) {
    const root = document.documentElement;
    if (value === defaultValue) delete root.dataset[kind];
    else root.dataset[kind] = value;
    try {
      if (value === defaultValue) localStorage.removeItem('wordloom-' + kind);
      else localStorage.setItem('wordloom-' + kind, value);
    } catch (e) { /* ignore */ }
    if (kind === 'theme') {
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = value === 'light' ? '#edeff3' : '#1d2430';
    }
    refreshLookButtons();
  }

  function refreshLookButtons() {
    const root = document.documentElement;
    document.querySelectorAll('#theme-row button').forEach((b) => {
      b.classList.toggle('active', (root.dataset.theme || 'dark') === b.dataset.theme);
    });
    document.querySelectorAll('#skin-row button').forEach((b) => {
      b.classList.toggle('active', (root.dataset.skin || 'classic') === b.dataset.skin);
    });
  }

  // --- Word check tool ---

  function checkWord() {
    const input = $('#check-input');
    const w = input.value.trim();
    if (!w) return;
    const ok = /^[a-zA-Z]+$/.test(w) && isWord(w);
    $('#check-result').textContent = ok ? '"' + w.toUpperCase() + '" is a word ✓' : '"' + w.toUpperCase() + '" is not in the dictionary ✗';
    $('#check-result').className = ok ? 'ok' : 'bad';
  }

  // --- Wire up ---

  function init() {
    buildBoardDOM();

    $('#btn-play').addEventListener('click', playPending);
    $('#btn-pass').addEventListener('click', () => {
      if (confirm('Pass your turn?')) passTurn();
    });
    $('#btn-swap').addEventListener('click', toggleSwap);
    $('#btn-shuffle').addEventListener('click', shuffleRack);
    $('#btn-recall').addEventListener('click', recallTiles);
    $('#btn-new').addEventListener('click', () => $('#overlay-newgame').classList.remove('hidden'));
    $('#btn-diff-easy').addEventListener('click', () => newGame('ai', 'easy'));
    $('#btn-diff-medium').addEventListener('click', () => newGame('ai', 'medium'));
    $('#btn-diff-hard').addEventListener('click', () => newGame('ai', 'hard'));
    $('#btn-mode-local').addEventListener('click', () => newGame('local'));
    $('#btn-mode-link').addEventListener('click', () => newGame('link'));
    $('#btn-share').addEventListener('click', () => showShare());
    $('#share-copy').addEventListener('click', copyShareUrl);
    $('#share-native').addEventListener('click', () => {
      navigator.share({ title: 'WordLoom — your move!', url: $('#share-url').value }).catch(() => {});
    });
    $('#share-close').addEventListener('click', () => $('#overlay-share').classList.add('hidden'));
    $('#btn-share-result').addEventListener('click', () => {
      $('#overlay-gameover').classList.add('hidden');
      showShare('Final position — send it so your opponent sees the result.');
    });
    $('#btn-again').addEventListener('click', () => {
      hideOverlays();
      $('#overlay-newgame').classList.remove('hidden');
    });
    $('#btn-handover-ready').addEventListener('click', () => {
      $('#overlay-handover').classList.add('hidden');
      renderAll();
    });
    $('#blank-cancel').addEventListener('click', () => $('#overlay-blank').classList.add('hidden'));
    $('#newgame-cancel').addEventListener('click', () => {
      if (state) $('#overlay-newgame').classList.add('hidden');
    });
    $('#btn-looks').addEventListener('click', () => {
      refreshLookButtons();
      $('#overlay-looks').classList.remove('hidden');
    });
    $('#looks-close').addEventListener('click', () => $('#overlay-looks').classList.add('hidden'));
    document.querySelectorAll('#theme-row button').forEach((b) => {
      b.addEventListener('click', () => applyLook('theme', b.dataset.theme, 'dark'));
    });
    document.querySelectorAll('#skin-row button').forEach((b) => {
      b.addEventListener('click', () => applyLook('skin', b.dataset.skin, 'classic'));
    });
    $('#btn-stats').addEventListener('click', showStats);
    $('#stats-close').addEventListener('click', () => $('#overlay-stats').classList.add('hidden'));
    $('#stats-reset').addEventListener('click', () => {
      if (confirm('Reset all statistics?')) { Stats.reset(); showStats(); }
    });
    const soundBtn = $('#btn-sound');
    soundBtn.textContent = Sound.muted ? '🔇' : '🔊';
    soundBtn.addEventListener('click', () => {
      soundBtn.textContent = Sound.toggleMute() ? '🔇' : '🔊';
    });
    $('#check-btn').addEventListener('click', checkWord);
    $('#check-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') checkWord(); });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (swapMode) cancelSwap();
        else recallTiles();
      }
    });

    const payload = LinkGame.payloadFromLocation();
    if (payload) {
      LinkGame.decodeState(payload).then((linked) => {
        if (linked) {
          state = linked;
          renderAll();
          if (state.over) {
            setStatus('This game has finished.');
            $('#btn-share-result').style.display = '';
            $('#overlay-gameover').classList.remove('hidden');
            const [a, b] = state.players;
            $('#gameover-text').textContent = a.score === b.score
              ? "It's a tie, " + a.score + ' – ' + b.score + '!'
              : (a.score > b.score ? a : b).name + ' wins ' +
                Math.max(a.score, b.score) + ' – ' + Math.min(a.score, b.score) + '!';
          } else {
            setStatus('Link game received — ' + state.players[state.turn].name +
              ", it's your move!");
            save();
          }
        } else {
          setStatus('That game link was invalid.', 'error');
          $('#overlay-newgame').classList.remove('hidden');
        }
      });
      return;
    }

    const saved = loadSave();
    if (saved) {
      state = saved;
      renderAll();
      const cur = state.players[state.turn];
      setStatus('Game resumed. ' + cur.name + "'s turn.");
      if (cur.isAI) setTimeout(aiTurn, 400);
      else if (state.mode === 'local') showHandover(cur.name);
    } else {
      $('#overlay-newgame').classList.remove('hidden');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
