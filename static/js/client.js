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
      name.textContent = square.name;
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
    center.innerHTML = '<div class="center-emblem">E</div><h2>EXPROPÍESE</h2><p class="center-subtitle">Poder · patrimonio · permanencia</p><div class="meters"><div class="meter"><span>Colapso Nacional</span><strong id="collapse-meter">0 / 10</strong><div class="meter-track"><i id="collapse-fill"></i></div></div><div class="meter throne-meter"><span>Trono</span><strong id="throne-meter">0 / 5</strong><small id="governor-label">Gobernante: —</small></div></div><p id="square-message" class="square-message">Lanza los dados cuando sea tu turno.</p>';
    board.append(center);
  }

  function money(value) {
    return typeof value === 'number' ? `$${value.toLocaleString('es-CL')}` : value;
  }

  function renderState(state) {
    setStartPending(false);
    clearLobbyAlert();
    lastState = state;
    showView('game');
    $('#game-code').textContent = state.code;
    const current = state.players.find((player) => player.id === state.current_player_id);
    const myTurn = state.current_player_id === session.player_id;
    $('#turn-banner').textContent = myTurn ? 'Es tu turno' : `Turno de ${current?.name || 'otro jugador'}`;
    $('#action-status').textContent = myTurn ? (state.rolled_this_turn ? 'Movimiento resuelto. Puedes comprar o terminar tu turno.' : 'Lanza los dados para mover tu ficha.') : 'Espera a que termine el turno actual.';
    $('#roll-button').disabled = !myTurn || state.rolled_this_turn;
    $('#end-button').disabled = !myTurn;
    const pending = state.pending_purchase;
    $('#buy-button').classList.toggle('hidden', !(myTurn && pending !== null));
    $('#buy-button').disabled = !myTurn || pending === null;
    const square = pending !== null ? state.squares[pending] : null;
    $('#buy-button').textContent = square ? `Comprar · ${money(square.price)}` : 'Comprar';
    $('#collapse-meter').textContent = `${state.collapse} / ${state.collapse_limit}`;
    $('#collapse-fill').style.width = `${Math.min(100, (state.collapse / state.collapse_limit) * 100)}%`;
    $('#throne-meter').textContent = `${state.throne} / 5`;
    $('#governor-label').textContent = `Gobernante: ${state.players.find((p) => p.governor)?.faction_name || '—'}`;
    if (pending !== null) $('#square-message').textContent = `${square.name} está libre. Puedes comprarla por ${money(square.price)} antes de cerrar el turno.`;
    else $('#square-message').textContent = state.rolled_this_turn ? 'Movimiento resuelto. Usa “Fin de turno” para continuar.' : 'Las casillas de Fortuna se activarán en Etapa 2.';

    const panels = $('#player-panels');
    panels.replaceChildren();
    state.players.forEach((player) => {
      const card = document.createElement('article');
      card.className = `faction-card${player.id === state.current_player_id ? ' active-turn' : ''}${player.governor ? ' governor' : ''}`;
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
    state.players.forEach((player) => {
      const token = document.createElement('span');
      token.className = 'piece';
      token.textContent = player.faction === 'dictador' ? '♟' : '●';
      token.title = `${player.name} · ${player.faction_name}`;
      document.querySelector(`.token-row[data-tokens="${player.position}"]`)?.append(token);
    });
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
})();

