(() => {
  const socket = io();
  const $ = (selector) => document.querySelector(selector);
  const entryView = $('#entry-view');
  const lobbyView = $('#lobby-view');
  const gameView = $('#game-view');
  let session = { code: '', player_token: '', player_id: '', host: false };
  let lastState = null;
  let toastTimer = null;
  let startPending = false;
  let startTimeout = null;
  let movementAnimating = false;
  let pieceRenderVersion = 0;
  let pendingMovement = null;
  const factionById = Object.fromEntries(window.GAME_DATA.factions.map((f) => [f.id, f]));
  const positionMap = (() => {
    const result = {};
    result[0] = [9, 9];
    for (let i = 1; i <= 7; i += 1) result[i] = [9, 9 - i];
    result[8] = [9, 1];
    for (let i = 9; i <= 15; i += 1) result[i] = [9 - (i - 8), 1];
    result[16] = [1, 1];
    for (let i = 17; i <= 23; i += 1) result[i] = [1, i - 15];
    result[24] = [1, 9];
    for (let i = 25; i <= 31; i += 1) result[i] = [i - 23, 9];
    return result;
  })();

  function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('show'), 3200);
  }

  function showLobbyAlert(message) {
    const alert = $('#lobby-alert');
    alert.textContent = message;
    alert.classList.remove('hidden');
  }

  function clearLobbyAlert() {
    const alert = $('#lobby-alert');
    alert.textContent = '';
    alert.classList.add('hidden');
  }

  function setStartPending(pending) {
    startPending = pending;
    if (startTimeout) {
      window.clearTimeout(startTimeout);
      startTimeout = null;
    }
    const button = $('#start-game');
    if (!button) return;
    button.disabled = pending;
    button.textContent = pending ? 'Iniciando…' : 'Iniciar partida';
  }

  function showView(view) {
    entryView.classList.toggle('hidden', view !== 'entry');
    lobbyView.classList.toggle('hidden', view !== 'lobby');
    gameView.classList.toggle('hidden', view !== 'game');
  }

  function persistSession(data) {
    session = { ...session, ...data };
    localStorage.setItem('expropiese_session', JSON.stringify({ code: session.code, player_token: session.player_token }));
  }

  function emitSession(event, extra = {}) {
    socket.emit(event, { code: session.code, player_token: session.player_token, ...extra });
  }

  function renderFactionOptions(players = []) {
    const select = $('#player-faction');
    const ownFaction = players.find((p) => p.id === session.player_id)?.faction;
    const claimed = new Set(players.filter((p) => p.id !== session.player_id).map((p) => p.faction).filter(Boolean));
    select.replaceChildren();
    const prompt = document.createElement('option');
    prompt.value = '';
    prompt.textContent = 'Elige tu bando';
    select.append(prompt);
    window.GAME_DATA.factions.forEach((faction) => {
      const option = document.createElement('option');
      option.value = faction.id;
      option.textContent = `${faction.name}${claimed.has(faction.id) ? ' · elegido' : ''}`;
      option.disabled = claimed.has(faction.id);
      option.selected = ownFaction === faction.id;
      select.append(option);
    });
  }

  function renderLobby(data) {
    showView('lobby');
    $('#lobby-code').textContent = data.code;
    $('#player-count').textContent = `${data.players.length} / 5`;
    renderFactionOptions(data.players);
    const current = data.players.find((p) => p.id === session.player_id);
    if (current) {
      $('#player-name').value = current.name || $('#player-name').value;
      $('#player-faction').value = current.faction || '';
    }
    const roster = $('#lobby-roster');
    roster.replaceChildren();
    data.players.forEach((player) => {
      const row = document.createElement('li');
      row.className = 'lobby-row';
      const medal = document.createElement('span');
      medal.className = 'player-medallion';
      medal.textContent = player.name ? player.name.slice(0, 1).toUpperCase() : '·';
      const info = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'lobby-player-name';
      name.textContent = player.name || 'Eligiendo nombre…';
      const sub = document.createElement('div');
      sub.className = 'lobby-player-sub';
      sub.textContent = player.faction ? factionById[player.faction].name : 'Sin bando';
      info.append(name, sub);
      if (!player.connected) sub.textContent += ' · reconectando';
      row.append(medal, info);
      if (player.host) {
        const host = document.createElement('span');
        host.className = 'host-tag';
        host.textContent = 'ANFITRIÓN';
        row.append(host);
      } else if (data.host) {
        const kick = document.createElement('button');
        kick.className = 'kick-button';
        kick.type = 'button';
        kick.textContent = 'Expulsar';
        kick.addEventListener('click', () => emitSession('kick_player', { target_id: player.id }));
        row.append(kick);
      }
      roster.append(row);
    });
    $('#host-controls').classList.toggle('hidden', !data.host);
    $('#guest-note').classList.toggle('hidden', data.host);
    $('#start-game').disabled = startPending;
  }

  function buildBoard() {
    const board = $('#board');
    board.replaceChildren();
    window.GAME_DATA.squares.forEach((square) => {
      const [row, col] = positionMap[square.index];
      const card = document.createElement('article');
      card.className = `square kind-${square.kind}${square.kind === 'corner' ? ' corner' : ''}`;
      card.dataset.index = square.index;
      if (square.sector) card.dataset.sector = square.sector;
      card.style.gridRow = String(row);
      card.style.gridColumn = String(col);
      const number = document.createElement('span');
      number.className = 'square-number';
      number.textContent = String(square.index).padStart(2, '0');
      const band = document.createElement('span');
      band.className = 'sector-band';
      const name = document.createElement('span');
      name.className = 'square-name';
      name.textContent = square.display_name || square.name;
      const price = document.createElement('span');
      price.className = 'square-price';
      price.textContent = square.price ? `$${square.price.toLocaleString('es-CL')}` : (square.kind === 'fortune' ? 'FORTUNA' : '');
      const tokens = document.createElement('span');
      tokens.className = 'token-row';
      tokens.dataset.tokens = square.index;
      card.append(number, band, name, price, tokens);
      board.append(card);
    });
    const center = document.createElement('div');
    center.className = 'board-center';
    center.innerHTML = '<div class="center-emblem">E</div><h2>EXPROPÍESE</h2><p class="center-subtitle">Poder · patrimonio · permanencia</p><div class="meters"><div class="meter"><span>Colapso Nacional</span><strong id="collapse-meter">0 / 12</strong><div class="meter-track"><i id="collapse-fill"></i></div></div><div class="meter throne-meter"><span>Trono</span><strong id="throne-meter">0 / 5</strong><small id="governor-label">Gobernante: —</small></div></div><p id="square-message" class="square-message">Lanza los dados cuando sea tu turno.</p>';
    board.append(center);
  }

  function money(value) {
    return typeof value === 'number' ? `$${value.toLocaleString('es-CL')}` : value;
  }

  function manualNode(parent, tag, text = '', className = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    parent.append(node);
    return node;
  }

  function manualTable(parent, headings, rows) {
    const wrap = manualNode(parent, 'div', '', 'manual-table-wrap');
    const table = manualNode(wrap, 'table', '', 'manual-table');
    const thead = manualNode(table, 'thead');
    const headerRow = manualNode(thead, 'tr');
    headings.forEach((heading) => manualNode(headerRow, 'th', heading, ''));
    const tbody = manualNode(table, 'tbody');
    rows.forEach((row) => {
      const tr = manualNode(tbody, 'tr');
      row.forEach((value) => manualNode(tr, 'td', value ?? '—'));
    });
    return wrap;
  }

  function manualCallout(parent, title, text, tone = '') {
    const box = manualNode(parent, 'aside', '', `manual-callout${tone ? ` ${tone}` : ''}`);
    manualNode(box, 'strong', title);
    manualNode(box, 'p', text);
    return box;
  }

  function manualList(parent, items, ordered = false) {
    const list = manualNode(parent, ordered ? 'ol' : 'ul', '', 'manual-list');
    items.forEach((item) => {
      const li = manualNode(list, 'li');
      if (typeof item === 'string') {
        li.textContent = item;
      } else {
        manualNode(li, 'strong', item.title);
        manualNode(li, 'span', ` ${item.text}`);
      }
    });
    return list;
  }

  function renderManualPanel(id, panel) {
    const manual = window.GAME_DATA.manual;
    if (id === 'resources') {
      manualTable(panel, ['Recurso', 'Escala', 'Uso'], manual.resources.map((row) => [row.name, row.scale, row.description]));
      manualCallout(panel, 'Regla de Oro de la mesa', manual.golden_rule, 'gold');
      return;
    }
    if (id === 'preparation') {
      manualList(panel, manual.preparation, true);
      manualTable(panel, ['Bando', 'Dinero Local', 'Poder', 'Bono al pasar Salida', 'Sabotaje', 'Fuga al Extranjero'],
        window.GAME_DATA.factions.map((faction) => [faction.name, money(faction.local_money), faction.power, faction.start_bonus, faction.sabotage, faction.foreign_transfer]));
      manualCallout(panel, 'Cuenta inicial', 'Todos comienzan con $0 en la Cuenta en el Extranjero. Mercado Negro la oculta a sus rivales.', 'gold');
      return;
    }
    if (id === 'pact') {
      manualCallout(panel, 'Pacto de Protección', manual.pact, 'gold');
      return;
    }
    if (id === 'throne') {
      manualCallout(panel, 'Expropiación', manual.expropriation, 'red');
      manualList(panel, manual.throne_transitions);
      manualNode(panel, 'h3', 'Los cinco regímenes corruptos');
      manualTable(panel, ['Gobernante', 'Régimen', 'Regla vigente', 'Decreto abusivo (+1 Colapso)'],
        manual.regimes.map((regime) => [regime.faction, regime.name, regime.rule, regime.decree]));
      manualCallout(panel, 'Decretos', manual.decree_note);
      return;
    }
    if (id === 'turn') {
      manualList(panel, manual.turn_steps, true);
      manualNode(panel, 'h3', 'Casos especiales');
      manualList(panel, manual.special_rules);
      return;
    }
    if (id === 'board') {
      manualNode(panel, 'h3', 'Economía de sectores');
      manualTable(panel, ['Sector', 'Casillas', 'Compra c/u', 'Arriendo base', 'Bono sector completo', 'Mejora', 'Arriendo mejorado'],
        window.GAME_DATA.sector_economy.map((sector) => [sector.name, sector.properties, money(sector.price), money(sector.base_rent), money(sector.complete_bonus), money(sector.upgrade_cost), money(sector.upgraded_rent)]));
      manualNode(panel, 'h3', 'Recorrido de las 32 casillas');
      manualTable(panel, ['#', 'Casilla', 'Tipo / sector', 'Regla oficial', 'Compra', 'Arriendo'],
        window.GAME_DATA.squares.map((square) => [square.index, square.name, `${square.kind}${square.sector ? ` · ${square.sector}` : ''}`, square.rule || square.detail || '—', square.price ? money(square.price) : '—', square.rent ? money(square.rent) : '—']));
      return;
    }
    if (id === 'cards') {
      manualCallout(panel, 'Regla de los mazos', manual.cards_rule, 'gold');
      manualCallout(panel, 'Ajuste online de cartas', manual.card_adjustment, 'red');
      window.GAME_DATA.fortune_decks.forEach((deck) => {
        manualNode(panel, 'h3', `${deck.faction_name} · ${deck.cards.length} cartas`);
        manualTable(panel, ['ID', 'Tipo', 'Nombre', 'Efecto'], deck.cards.map((card) => [card.id, card.type, card.name, card.effect]));
      });
      return;
    }
    if (id === 'victory') {
      manualList(panel, manual.victory);
    }
  }

  function buildManual() {
    const sections = [
      ['resources', 'Recursos y Regla de Oro'],
      ['preparation', 'Preparación y 5 Bandos'],
      ['pact', 'Pacto del Suboficial'],
      ['throne', 'Trono y 5 Regímenes'],
      ['turn', 'Turno de 4 Pasos'],
      ['board', 'Tablero 32 Casillas'],
      ['cards', '60 Cartas de Fortuna'],
      ['victory', 'Condiciones de Victoria'],
    ];
    const tabs = $('#manual-tabs');
    const panels = $('#manual-panels');
    sections.forEach(([id, label], index) => {
      const button = manualNode(tabs, 'button', label, 'manual-tab');
      button.type = 'button';
      button.id = `manual-tab-${id}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', `manual-panel-${id}`);
      button.setAttribute('aria-selected', index === 0 ? 'true' : 'false');
      button.tabIndex = index === 0 ? 0 : -1;
      button.addEventListener('click', () => activateManualTab(id));
      const panel = manualNode(panels, 'section', '', 'manual-panel');
      panel.id = `manual-panel-${id}`;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', button.id);
      panel.hidden = index !== 0;
      renderManualPanel(id, panel);
    });
    tabs.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const buttons = [...tabs.querySelectorAll('[role="tab"]')];
      const current = buttons.indexOf(document.activeElement);
      const step = event.key === 'ArrowRight' ? 1 : -1;
      const next = (current + step + buttons.length) % buttons.length;
      buttons[next].focus();
      activateManualTab(sections[next][0]);
    });
  }

  function activateManualTab(id) {
    document.querySelectorAll('.manual-tab').forEach((button) => {
      const selected = button.id === `manual-tab-${id}`;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    document.querySelectorAll('.manual-panel').forEach((panel) => {
      panel.hidden = panel.id !== `manual-panel-${id}`;
    });
  }

  function updateActionButtons(state) {
    const myTurn = state.current_player_id === session.player_id;
    const finished = Boolean(state.finished);
    const pending = state.pending_purchase;
    $('#roll-button').disabled = finished || movementAnimating || !myTurn || state.rolled_this_turn;
    $('#end-button').disabled = finished || movementAnimating || !myTurn;
    $('#buy-button').classList.toggle('hidden', finished || !(myTurn && pending !== null));
    $('#buy-button').disabled = finished || movementAnimating || !myTurn || pending === null;
    const square = pending !== null ? state.squares[pending] : null;
    $('#buy-button').textContent = square ? `Comprar · ${money(square.price)}` : 'Comprar';
  }

  function renderPieces(state, previousState, movement) {
    pieceRenderVersion += 1;
    const version = pieceRenderVersion;
    const oldPositions = new Map((previousState?.players || []).map((player) => [player.id, player.position]));
    const canAnimate = Boolean(previousState && movement?.movement_path?.length && oldPositions.has(movement.player_id));
    movementAnimating = canAnimate;
    document.querySelectorAll('.token-row').forEach((row) => row.replaceChildren());
    const tokens = new Map();
    state.players.forEach((player) => {
      const faction = factionById[player.faction];
      const visual = faction?.visual || { color: '#67553b', mark: '?', symbol: '●' };
      const token = document.createElement('span');
      token.className = `piece faction-piece${player.id === state.current_player_id ? ' is-current' : ''}`;
      token.dataset.playerId = player.id;
      token.dataset.faction = player.faction;
      token.style.setProperty('--piece-color', visual.color);
      token.title = `${player.name} · ${player.faction_name}${player.id === state.current_player_id ? ' · turno actual' : ''}`;
      const symbol = document.createElement('span');
      symbol.className = 'piece-symbol';
      symbol.textContent = visual.symbol;
      const mark = document.createElement('span');
      mark.className = 'piece-mark';
      mark.textContent = visual.mark;
      token.append(symbol, mark);
      const position = canAnimate && player.id === movement.player_id ? oldPositions.get(player.id) : player.position;
      document.querySelector(`.token-row[data-tokens="${position}"]`)?.append(token);
      tokens.set(player.id, token);
    });
    if (!canAnimate) {
      movementAnimating = false;
      updateActionButtons(state);
      return;
    }
    updateActionButtons(state);
    const token = tokens.get(movement.player_id);
    const path = [...movement.movement_path];
    const finalPosition = state.players.find((player) => player.id === movement.player_id)?.position;
    if (finalPosition !== undefined && path[path.length - 1] !== finalPosition) path.push(finalPosition);
    (async () => {
      for (const position of path) {
        if (version !== pieceRenderVersion || !token?.isConnected) return;
        const target = document.querySelector(`.token-row[data-tokens="${position}"]`);
        if (!target) continue;
        const from = token.getBoundingClientRect();
        target.append(token);
        const to = token.getBoundingClientRect();
        const dx = from.left - to.left;
        const dy = from.top - to.top;
        if (typeof token.animate === 'function') {
          const animation = token.animate(
            [
              { transform: `translate(${dx}px, ${dy}px) scale(.86)` },
              { transform: 'translate(0, 0) scale(1)' },
            ],
            { duration: 170, easing: 'ease-in-out' }
          );
          try { await animation.finished; } catch { /* A newer state replaced this animation. */ }
        }
      }
      if (version === pieceRenderVersion) {
        movementAnimating = false;
        updateActionButtons(state);
      }
    })();
  }

  function renderState(state) {
    setStartPending(false);
    clearLobbyAlert();
    const previousState = lastState;
    const movement = pendingMovement;
    pendingMovement = null;
    lastState = state;
    showView('game');
    $('#game-code').textContent = state.code;
    const current = state.players.find((player) => player.id === state.current_player_id);
    const myTurn = state.current_player_id === session.player_id;
    const winner = state.players.find((player) => player.id === state.winner_id);
    $('#turn-banner').textContent = state.finished
      ? `${winner?.name || 'Un jugador'} ganó · ${state.win_reason || 'partida terminada'}`
      : (myTurn ? 'Es tu turno' : `Turno de ${current?.name || 'otro jugador'}`);
    $('#action-status').textContent = state.finished
      ? 'La partida terminó según las condiciones del manual.'
      : (myTurn ? (state.rolled_this_turn ? 'Movimiento resuelto. Puedes comprar o terminar tu turno.' : 'Lanza los dados para mover tu ficha.') : 'Espera a que termine el turno actual.');
    updateActionButtons(state);
    const pending = state.pending_purchase;
    const square = pending !== null ? state.squares[pending] : null;
    $('#collapse-meter').textContent = `${state.collapse} / ${state.collapse_limit}`;
    $('#collapse-fill').style.width = `${Math.min(100, (state.collapse / state.collapse_limit) * 100)}%`;
    $('#throne-meter').textContent = `${state.throne} / 5`;
    $('#governor-label').textContent = `Gobernante: ${state.players.find((p) => p.governor)?.faction_name || '—'}`;
    if (state.finished) $('#square-message').textContent = `${winner?.name || 'Un jugador'} ganó la partida.`;
    else if (pending !== null) $('#square-message').textContent = `${square.name} está libre. Puedes comprarla por ${money(square.price)} antes de cerrar el turno.`;
    else $('#square-message').textContent = state.rolled_this_turn ? 'Movimiento resuelto. Usa “Fin de turno” para continuar.' : 'Las casillas de Fortuna se activarán en Etapa 2.';

    const panels = $('#player-panels');
    panels.replaceChildren();
    state.players.forEach((player) => {
      const card = document.createElement('article');
      card.className = `faction-card${player.id === state.current_player_id ? ' active-turn' : ''}${player.governor ? ' governor' : ''}`;
      const visual = factionById[player.faction]?.visual;
      if (visual) card.style.setProperty('--faction-color', visual.color);
      const title = document.createElement('div');
      title.className = 'faction-name';
      if (player.governor) {
        const crown = document.createElement('span');
        crown.className = 'crown';
        crown.textContent = '♛';
        title.append(crown);
      }
      const factionName = document.createElement('span');
      factionName.textContent = player.faction_name;
      title.append(factionName);
      const owner = document.createElement('div');
      owner.className = 'faction-player';
      owner.textContent = `${player.name}${player.connected ? '' : ' · desconectado'}`;
      const stats = document.createElement('div');
      stats.className = 'stats-grid';
      [[ 'Dinero Local', money(player.money) ], [ 'Cuenta Extranjero', money(player.foreign_account) ], [ 'Poder', String(player.power) ], [ 'Ficha', `Casilla ${player.position}` ]].forEach(([label, value]) => {
        const stat = document.createElement('div');
        stat.className = 'stat';
        const caption = document.createElement('span');
        caption.textContent = label;
        const figure = document.createElement('strong');
        figure.textContent = value;
        stat.append(caption, figure);
        stats.append(stat);
      });
      card.append(title, owner, stats);
      panels.append(card);
    });
    state.squares.forEach((square) => {
      const node = document.querySelector(`.square[data-index="${square.index}"]`);
      if (!node) return;
      node.classList.toggle('owner-mark', Boolean(square.owner_id));
      node.title = square.owner_id ? `Dueño: ${state.players.find((p) => p.id === square.owner_id)?.faction_name || 'jugador'}` : square.name;
    });
    renderPieces(state, previousState, movement);
    const log = $('#event-log');
    log.replaceChildren();
    state.logs.slice().reverse().forEach((message) => {
      const item = document.createElement('li');
      item.textContent = message;
      log.append(item);
    });
  }

  $('#create-form').addEventListener('submit', (event) => {
    event.preventDefault();
    socket.emit('create_room', { pin: $('#create-pin').value.trim() });
  });
  $('#join-form').addEventListener('submit', (event) => {
    event.preventDefault();
    session = { code: $('#join-code').value.trim().toUpperCase(), player_token: '', player_id: '', host: false };
    socket.emit('join_room', { code: session.code, pin: $('#join-pin').value.trim() });
  });
  $('#profile-form').addEventListener('submit', (event) => {
    event.preventDefault();
    emitSession('set_profile', { name: $('#player-name').value, faction: $('#player-faction').value });
    showToast('Asiento actualizado.');
  });
  $('#start-game').addEventListener('click', () => {
    if (startPending) return;
    if (!socket.connected) {
      showLobbyAlert('No hay conexión con el servidor. Espera a que vuelva la conexión e inténtalo otra vez.');
      return;
    }
    if (!session.code || !session.player_token) {
      showLobbyAlert('No se pudo validar el asiento del anfitrión. Recarga la sala e inténtalo otra vez.');
      return;
    }
    clearLobbyAlert();
    setStartPending(true);
    socket.emit('start_game', {
      code: session.code,
      player_token: session.player_token,
      test_mode: $('#test-mode').checked === true,
    });
    startTimeout = window.setTimeout(() => {
      startTimeout = null;
      setStartPending(false);
      showLobbyAlert('El servidor no confirmó el inicio. Revisa la conexión y vuelve a intentarlo.');
    }, 10000);
  });
  $('#copy-code').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(session.code); showToast('Código copiado.'); }
    catch { showToast(`Código de sala: ${session.code}`); }
  });
  $('#roll-button').addEventListener('click', () => emitSession('roll_dice'));
  $('#buy-button').addEventListener('click', () => emitSession('buy_property'));
  $('#end-button').addEventListener('click', () => emitSession('end_turn'));
  const manualDialog = $('#manual-dialog');
  $('#manual-open').addEventListener('click', () => manualDialog.showModal());
  $('#manual-close').addEventListener('click', () => manualDialog.close());
  manualDialog.addEventListener('click', (event) => {
    if (event.target === manualDialog) manualDialog.close();
  });

  socket.on('connect', () => {
    $('#connection-dot').classList.add('online');
    $('#connection-label').textContent = 'Conectado';
    try {
      const saved = JSON.parse(localStorage.getItem('expropiese_session') || 'null');
      if (saved?.code && saved?.player_token) {
        session.code = saved.code;
        session.player_token = saved.player_token;
        socket.emit('join_room', { code: saved.code, player_token: saved.player_token });
      }
    } catch { localStorage.removeItem('expropiese_session'); }
  });
  socket.on('disconnect', () => {
    $('#connection-dot').classList.remove('online');
    $('#connection-label').textContent = 'Reconectando…';
  });
  socket.on('joined_room', (data) => {
    persistSession(data);
    if (data.status === 'IN_PROGRESS') {
      setStartPending(false);
      showView('game');
    }
  });
  socket.on('lobby_state', (data) => {
    setStartPending(false);
    renderLobby(data);
  });
  socket.on('game_state', renderState);
  socket.on('dice_result', (result) => {
    $('#dice-value').textContent = `${result.dice[0]} + ${result.dice[1]}`;
    pendingMovement = {
      player_id: result.player_id,
      movement_path: Array.isArray(result.movement_path) ? result.movement_path : [],
    };
    result.events.forEach((message) => { if (message.startsWith('Carta de Fortuna:')) showToast(message); });
  });
  socket.on('error_message', (data) => {
    const message = data.message || 'Ocurrió un error.';
    if (!lobbyView.classList.contains('hidden')) {
      setStartPending(false);
      showLobbyAlert(message);
    } else {
      showToast(message);
    }
  });
  socket.on('kicked', (data) => {
    localStorage.removeItem('expropiese_session');
    session = { code: '', player_token: '', player_id: '', host: false };
    setStartPending(false);
    clearLobbyAlert();
    showView('entry');
    showToast(data.message || 'Te quitaron de la sala.');
  });
  buildBoard();
  buildManual();
})();

