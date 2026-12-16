const socket = io();
const $ = (selector) => document.querySelector(selector);
const welcome = $('#welcome');
const game = $('#game');
const homeError = $('#home-error');
const toast = $('#toast');
let mode = null;
let state = null;
let toastTimer;
let avatarManifest = { default: 'anonymous', avatars: [] };
let selectedAvatarId = localStorage.getItem('memeClub.avatar') || 'anonymous';
let secretAvatarHintTimer = null;
$('#player-name').value = localStorage.getItem('memeClub.nickname') || '';

const avatarManifestReady = fetch('/avatars/manifest.json')
  .then((response) => response.ok ? response.json() : Promise.reject(new Error('Не удалось загрузить список аватаров.')))
  .then((manifest) => {
    avatarManifest = manifest;
    const allAvatars = [...avatarManifest.avatars, ...(avatarManifest.secretAvatars || [])];
    if (!allAvatars.some((avatar) => avatar.id === selectedAvatarId)) selectedAvatarId = avatarManifest.default;
    renderAvatarPicker();
  })
  .catch(() => {
    avatarManifest = { default: 'placeholder', avatars: [{ id: 'placeholder', name: 'Аноним', image: '/avatars/placeholder.svg' }], secretAvatars: [] };
    selectedAvatarId = 'placeholder';
    renderAvatarPicker();
  });

function selectedAvatar() {
  return [...avatarManifest.avatars, ...(avatarManifest.secretAvatars || [])].find((avatar) => avatar.id === selectedAvatarId)
    || avatarManifest.avatars.find((avatar) => avatar.id === avatarManifest.default)
    || avatarManifest.avatars[0];
}

function secretAvatarForName(name) {
  const normalizedName = String(name || '').trim().toLocaleLowerCase('ru');
  return (avatarManifest.secretAvatars || []).find((avatar) => avatar.nickname.toLocaleLowerCase('ru') === normalizedName) || null;
}

function updateSelectedAvatarPreview() {
  const avatar = selectedAvatar();
  if (avatar) {
    $('#selected-avatar').src = avatar.image;
    $('#selected-avatar').alt = avatar.name;
  }
}

function showSecretAvatarHint() {
  const hint = $('#secret-avatar-hint');
  hint.textContent = 'Для этого никнейма установлен секретный аватар';
  hint.classList.remove('hidden');
  clearTimeout(secretAvatarHintTimer);
  secretAvatarHintTimer = setTimeout(() => hint.classList.add('hidden'), 2600);
}

function handleNicknameInput() {
  const name = $('#player-name').value;
  localStorage.setItem('memeClub.nickname', name);
  const secretAvatar = secretAvatarForName(name);
  if (secretAvatar && selectedAvatarId !== secretAvatar.id) {
    selectedAvatarId = secretAvatar.id;
    localStorage.setItem('memeClub.avatar', selectedAvatarId);
    showSecretAvatarHint();
  }
  updateSelectedAvatarPreview();
}

function renderAvatarPicker() {
  updateSelectedAvatarPreview();
  const grid = $('#avatar-grid');
  if (!grid) return;
  grid.innerHTML = avatarManifest.avatars.map((option) => `<button class="avatar-option${option.id === selectedAvatarId ? ' selected' : ''}" type="button" data-avatar-id="${escapeHtml(option.id)}" aria-label="Выбрать аватар: ${escapeHtml(option.name)}" aria-pressed="${option.id === selectedAvatarId}"><img src="${escapeHtml(option.image)}" alt=""><span>${escapeHtml(option.name)}</span></button>`).join('');
  grid.querySelectorAll('[data-avatar-id]').forEach((button) => button.addEventListener('click', () => {
    selectedAvatarId = button.dataset.avatarId;
    localStorage.setItem('memeClub.avatar', selectedAvatarId);
    renderAvatarPicker();
    $('#avatar-modal').classList.add('hidden');
  }));
}

$('#player-name').addEventListener('input', handleNicknameInput);

$('#avatar-picker-open').addEventListener('click', async () => {
  await avatarManifestReady;
  renderAvatarPicker();
  $('#avatar-modal').classList.remove('hidden');
});
$('#avatar-modal-close').addEventListener('click', () => $('#avatar-modal').classList.add('hidden'));
$('#avatar-modal').addEventListener('click', (event) => {
  if (event.target.id === 'avatar-modal') $('#avatar-modal').classList.add('hidden');
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') $('#avatar-modal').classList.add('hidden');
});

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function avatarImage(avatar, className = 'avatar') {
  if (!avatar?.image) return '';
  return `<img class="${className}" src="${escapeHtml(avatar.image)}" alt="${escapeHtml(avatar.name || 'Аватар')}">`;
}

function playerAvatarMarkup(player, className = 'avatar', showStatus = false) {
  return `<span class="avatar-wrap">${avatarImage(player.avatar, className)}${player.hasCrown ? '<span class="avatar-crown" aria-label="Чемпион прошлой игры">👑</span>' : ''}${showStatus && player.hasSubmitted ? '<span class="avatar-check" aria-label="Ответ отправлен">✓</span>' : ''}</span>`;
}

function flash(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

function request(event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

function showGame(nextMode) {
  mode = nextMode;
  welcome.classList.add('hidden');
  game.classList.remove('hidden');
  $('#room-badge').classList.remove('hidden');
  $('#host-view').classList.toggle('hidden', mode !== 'host');
  $('#player-view').classList.toggle('hidden', mode !== 'player');
}

function returnToWelcome() {
  state = null;
  mode = null;
  document.body.classList.remove('host-active');
  welcome.classList.remove('hidden');
  game.classList.add('hidden');
  $('#topbar').classList.remove('hidden');
  $('#room-badge').classList.add('hidden');
  $('#room-code').value = '';
  homeError.textContent = '';
}

socket.on('room:closed', returnToWelcome);

$('#create-room').addEventListener('click', async () => {
  homeError.textContent = '';
  const result = await request('room:create');
  if (result.error) { homeError.textContent = result.error; return; }
  $('#room-code-display').textContent = result.code;
  showGame('host');
});

$('#room-code').addEventListener('input', (event) => { event.target.value = event.target.value.toUpperCase(); });
$('#join-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  homeError.textContent = '';
  await avatarManifestReady;
  const result = await request('room:join', { code: $('#room-code').value, name: $('#player-name').value, avatarId: selectedAvatarId });
  if (result.error) { homeError.textContent = result.error; return; }
  $('#room-code-display').textContent = result.code;
  showGame('player');
});

socket.on('room:state', (nextState) => {
  state = nextState;
  $('#room-code-display').textContent = state.code;
  if (state.isHost) mode = 'host';
  if (mode === 'host') renderHost();
  if (mode === 'player') renderPlayer();
});

function sortedPlayers() {
  return [...(state?.players || [])].sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name, 'ru'));
}

function renderScoreboard() {
  const players = sortedPlayers();
  $('#player-count').textContent = players.length;
  const highest = players.length ? Math.max(...players.map((player) => player.tokens)) : -1;
  $('#score-list').innerHTML = players.length ? players.map((player, index) => {
    const canDeclare = state.phase === 'scoreboard' && player.tokens === highest;
    return `<li class="score-row"><span class="score-rank">${index + 1}.</span><span class="score-person">${playerAvatarMarkup(player, 'avatar-sm')}<span class="score-name-wrap"><span class="score-name">${escapeHtml(player.name)}</span>${canDeclare ? `<button class="declare-winner" type="button" data-player-id="${escapeHtml(player.id)}">Объявить победителем</button>` : ''}</span></span><span class="score-value"><i class="token">●</i>${player.tokens}</span></li>`;
  }).join('') : '<li class="empty-state">Пока никто не подключился</li>';
  const scoreList = $('#score-list');
  scoreList.querySelectorAll('.score-name-wrap').forEach((wrap) => {
    const name = wrap.querySelector('.score-name');
    name.addEventListener('mouseenter', () => wrap.classList.add('show-declare'));
    wrap.addEventListener('mouseleave', () => wrap.classList.remove('show-declare'));
    name.addEventListener('focus', () => wrap.classList.add('show-declare'));
    name.addEventListener('blur', () => wrap.classList.remove('show-declare'));
  });
  scoreList.querySelectorAll('[data-player-id]').forEach((button) => button.addEventListener('click', async () => {
    const result = await request('game:declare-winner', { playerId: button.dataset.playerId });
    if (result.error) flash(result.error);
  }));
}

function cardMarkup(entry, showVotes = false) {
  return `<article class="answer-card${entry.isWinner ? ' winner-answer' : ''}">${entry.isWinner ? '<span class="winner-badge">ПОБЕДИТЕЛЬ</span>' : ''}<span class="answer-number">${entry.number}</span><button class="zoom-target answer-image" type="button" data-image="${escapeHtml(entry.image)}" data-label="${escapeHtml(entry.label)}" aria-label="Увеличить изображение: ${escapeHtml(entry.label)}"><img src="${escapeHtml(entry.image)}" alt=""><span class="zoom-indicator" aria-hidden="true">⤢</span></button><div class="answer-caption">Ответ №${entry.number}</div><div class="answer-label">${escapeHtml(entry.label)}</div>${entry.authorName ? `<div class="answer-author">Автор: ${escapeHtml(entry.authorName)}</div>` : ''}${showVotes ? `<div class="answer-count">${entry.votes || 0} голосов</div>` : ''}</article>`;
}

function championScreenMarkup() {
  const championName = state.championName || state.winnerName || sortedPlayers()[0]?.name || 'Игра завершена';
  const champion = state.players.find((player) => player.id === state.championPlayerId)
    || state.players.find((player) => player.name === championName);
  const avatar = state.championAvatar || champion?.avatar;
  return `<div class="champion-screen"><div class="champion-avatar">${avatarImage(avatar, 'avatar-champion')}<span class="champion-crown" aria-label="Корона чемпиона">👑</span></div><p class="eyebrow">ИГРА ЗАВЕРШЕНА</p><h1>Победитель!</h1><h2>${escapeHtml(championName)} — чемпион Meme Club!</h2><p class="stage-copy">${escapeHtml(state.message)}</p><button id="finish-game" class="button primary">Завершить</button></div>`;
}

let timerInterval = null;
function updateHostTimer() {
  if (timerInterval) clearInterval(timerInterval);
  const revealTimer = $('#timer-label');
  const scoreTimer = $('#score-timer');
  const timedPhase = state.phase === 'results' || state.phase === 'scoreboard';
  const paint = () => {
    const remaining = state.phaseDeadline ? Math.max(0, Math.ceil((state.phaseDeadline - Date.now()) / 1000)) : 0;
    const label = timedPhase && state.phaseDeadline ? `${remaining} сек.` : '';
    revealTimer.textContent = label;
    scoreTimer.textContent = label;
    revealTimer.classList.toggle('hidden', state.phase !== 'results' || !label);
    scoreTimer.classList.toggle('hidden', state.phase !== 'scoreboard' || !label);
  };
  paint();
  if (state.phaseDeadline) timerInterval = setInterval(paint, 250);
}

function renderHost() {
  renderScoreboard();
  updateHostTimer();
  const active = state.phase !== 'lobby';
  document.body.classList.toggle('host-lobby', state.phase === 'lobby');
  document.body.classList.toggle('host-active', active);
  $('#topbar').classList.toggle('hidden', active);
  $('#room-badge').classList.add('hidden');
  $('#host-view').classList.toggle('score-only', state.phase === 'scoreboard');
  $('#round-label').textContent = state.round ? `РАУНД ${state.round}` : '';
  const content = $('#host-content');
  if (state.phase === 'lobby') {
    const url = `${location.protocol}//${location.host}`;
    content.innerHTML = `<h1 class="stage-title">Подключайтесь к игре</h1><p class="stage-copy">Откройте на телефоне <b>${escapeHtml(url)}</b> и введите код комнаты.</p><div class="room-code-large">${escapeHtml(state.code)}</div><p class="eyebrow">ИГРОКИ В КОМНАТЕ</p><div class="player-chips">${state.players.map((p) => `<div class="lobby-player">${playerAvatarMarkup(p, 'avatar-lobby')}<span class="lobby-player-name">${escapeHtml(p.name)}</span>${p.isVip ? '<span class="lobby-vip">VIP</span>' : ''}</div>`).join('') || '<span class="muted">Ждём участников…</span>'}</div><p class="stage-copy">Нужно минимум 3 игрока. Ведущий управляет общим экраном и в голосовании не участвует.</p><div class="button-row"><button id="start-game" class="button primary">Начать игру</button></div>`;
    $('#phase-label').textContent = 'ЛОББИ';
    $('#start-game')?.addEventListener('click', async () => { const result = await request('game:start'); if (result.error) flash(result.error); });
    return;
  }
  $('#phase-label').textContent = ({ submitting: 'ВЫБОР КАРТ', voting: 'ГОЛОСОВАНИЕ', tiebreak: 'ПАРИТЕТ', results: 'ПОБЕДИТЕЛЬ РАУНДА', scoreboard: 'РЕЙТИНГ', finished: 'ФИНАЛ' })[state.phase] || 'ИГРА';
  const prompt = state.situation ? `<p class="eyebrow">СИТУАЦИЯ</p><h1 class="stage-title">${escapeHtml(state.situation.text)}</h1>` : '';
  if (state.phase === 'submitting') {
    const players = [...state.players].sort((a, b) => Number(a.hasSubmitted) - Number(b.hasSubmitted));
    content.innerHTML = `${prompt}<p class="stage-copy">Игроки выбирают по одной карте на своих телефонах. Ответы появятся здесь, когда все отправят выбор.</p><div class="empty-state">Получено ответов: <b>${state.submittedCount} / ${state.players.length}</b></div><div class="submission-tracker">${players.map((player) => `<div class="submit-player${player.hasSubmitted ? ' submitted' : ''}">${playerAvatarMarkup(player, 'avatar-tracker', true)}<span>${escapeHtml(player.name)}</span></div>`).join('')}</div>`;
  } else if (state.phase === 'voting') {
    content.innerHTML = `${prompt}<p class="stage-copy">Выберите самый смешной ответ на телефоне. Номер под картой совпадает с кнопкой на устройстве игрока.</p><div class="answer-grid voting-grid">${state.submissions.map((entry) => cardMarkup(entry)).join('')}</div><div class="empty-state">Голосов: <b>${state.voteCount} / ${state.voterCount}</b></div>`;
  } else if (state.phase === 'tiebreak') {
    const decider = state.players.find((player) => player.id === state.tieBreakerId)?.name || 'случайный игрок';
    content.innerHTML = `${prompt}<p class="stage-copy">Паритет! <b>${escapeHtml(decider)}</b> выбран случайно и решит, какой из ответов в паритете победит.</p><div class="answer-grid voting-grid">${state.submissions.filter((entry) => state.tiedNumbers.includes(entry.number)).map((entry) => cardMarkup(entry, true)).join('')}</div><div class="empty-state">Голоса: <b>${state.voteCount} / ${state.voterCount}</b></div>`;
  } else if (state.phase === 'results') {
    const winner = state.submissions.find((entry) => entry.isWinner);
    const losers = state.submissions.filter((entry) => !entry.isWinner).sort((a, b) => a.number - b.number);
    content.innerHTML = `${prompt}<h2 class="stage-title">${escapeHtml(state.message)}</h2>${winner ? `<div class="winner-featured">${cardMarkup(winner, true)}</div>` : ''}<div class="losing-grid">${losers.map((entry) => cardMarkup(entry, true)).join('')}</div><div class="button-row"><button id="show-scoreboard" class="button primary">Показать рейтинг</button></div>`;
    $('#show-scoreboard')?.addEventListener('click', async () => { const result = await request('game:scoreboard'); if (result.error) flash(result.error); });
  } else if (state.phase === 'scoreboard') {
    $('#score-eyebrow').textContent = state.gameOver ? 'ИГРА ЗАВЕРШЕНА' : '';
    $('#score-title').textContent = state.gameOver ? 'Победитель' : 'Рейтинг игроков';
    $('#score-message').textContent = state.gameOver ? state.message : '';
    $('#score-footer').innerHTML = `<button id="next-round" class="button primary">${state.gameOver ? 'Объявить чемпиона' : 'Следующий раунд'}</button>`;
    $('#next-round')?.addEventListener('click', async () => {
      const result = await request('game:next');
      if (result.error) flash(result.error);
    });
  } else if (state.phase === 'finished') {
    content.innerHTML = championScreenMarkup();
    $('#finish-game')?.addEventListener('click', async () => { const result = await request('room:finish'); if (result.error) flash(result.error); });
  } else {
    content.innerHTML = championScreenMarkup();
    $('#finish-game')?.addEventListener('click', async () => { const result = await request('room:finish'); if (result.error) flash(result.error); });
  }
}

function playerHeader() {
  return `<div class="player-top"><strong>Meme Club</strong></div>`;
}

function renderPlayerStandby() {
  $('#player-content').innerHTML = '<div class="standby-screen"><span class="brand-mark">MC</span><h1>Meme Club</h1></div>';
}

function renderVipControls() {
  if (!state?.isVip || !state.vipEnabled) return;
  const content = $('#player-content');
  let buttons = '';
  if (state.phase === 'lobby') {
    buttons = '<button class="button primary" data-vip-action="game:start">Начать игру</button>';
  } else if (state.phase === 'results') {
    buttons = '<button class="button primary" data-vip-action="game:scoreboard">Показать рейтинг</button>';
  } else if (state.phase === 'scoreboard') {
    if (state.gameOver) {
      buttons = '<button class="button primary" data-vip-action="game:next">Объявить чемпиона</button>';
    } else {
      buttons = '<button class="button primary" data-vip-action="game:next">Следующий раунд</button>';
    }
    const highest = Math.max(...state.players.map((player) => player.tokens));
    const leaders = state.players.filter((player) => player.tokens === highest);
    if (leaders.length) buttons += `<div class="vip-leaders"><p class="eyebrow">ОБЪЯВИТЬ ПОБЕДИТЕЛЕМ</p>${leaders.map((player) => `<button class="button secondary" data-vip-winner="${escapeHtml(player.id)}">${escapeHtml(player.name)} · ${player.tokens}</button>`).join('')}</div>`;
  } else if (state.phase === 'finished') {
    buttons = '<button class="button primary" data-vip-action="room:finish">Завершить</button>';
  }
  if (!buttons) return;
  content.insertAdjacentHTML('beforeend', `<div class="vip-controls"><p class="eyebrow">УПРАВЛЕНИЕ VIP</p>${buttons}</div>`);
  content.querySelectorAll('[data-vip-action]').forEach((button) => button.addEventListener('click', async () => {
    const result = await request(button.dataset.vipAction);
    if (result.error) flash(result.error);
  }));
  content.querySelectorAll('[data-vip-winner]').forEach((button) => button.addEventListener('click', async () => {
    const result = await request('game:declare-winner', { playerId: button.dataset.vipWinner });
    if (result.error) flash(result.error);
  }));
}

function renderPlayer() {
  $('#room-badge').classList.add('hidden');
  const content = $('#player-content');
  const player = state.players.find((p) => p.id === socket.id);
  const situation = state.situation ? `<p class="eyebrow">СИТУАЦИЯ · РАУНД ${state.round}</p><h1 class="stage-title">${escapeHtml(state.situation.text)}</h1>` : '';
  if (state.phase === 'lobby') {
    content.innerHTML = `${playerHeader()}<p class="eyebrow">ТЫ В ИГРЕ</p><h1 class="stage-title">Ждём начала</h1><p class="stage-copy">Когда ведущий начнёт игру, здесь появятся твои карты.</p><div class="empty-state">Игроков в комнате: <b>${state.players.length}</b></div>`;
  } else if (state.phase === 'submitting') {
    const ownSubmitted = Boolean(state.ownSubmissionId);
    content.innerHTML = `${playerHeader()}${situation}<p class="stage-copy">${ownSubmitted ? 'Ответ принят! Ждём остальных игроков.' : 'Посмотри карты своей колоды и выбери самую смешную под ситуацию на экране. Вы можете посмотреть картинку поближе.'}</p>${ownSubmitted ? '<div class="empty-state">Карта отправлена ✓</div>' : `<div class="hand-grid">${state.hand.map((card) => `<article class="hand-card"><button class="zoom-target hand-preview" type="button" data-image="${escapeHtml(card.image)}" data-label="${escapeHtml(card.label)}" aria-label="Посмотреть карту ${escapeHtml(card.label)}"><img src="${escapeHtml(card.image)}" alt=""><span>${escapeHtml(card.label)}</span><i class="zoom-indicator" aria-hidden="true">⤢</i></button><button class="play-card" type="button" data-card-id="${escapeHtml(card.id)}">Разыграть</button></article>`).join('')}</div>`}`;
    content.querySelectorAll('[data-card-id]').forEach((button) => button.addEventListener('click', async () => { const result = await request('game:submit', { cardId: button.dataset.cardId }); if (result.error) flash(result.error); }));
  } else if (state.phase === 'voting') {
    const choices = state.submissions.filter((entry) => entry.number !== state.ownSubmissionNumber).map((entry) => `<button class="vote-button" data-number="${entry.number}" ${state.hasVoted ? 'disabled' : ''}>${entry.number}</button>`).join('');
    content.innerHTML = `${playerHeader()}${situation}<p class="stage-copy">Выбери самый смешной ответ другого игрока.</p><div class="vote-grid">${choices}</div>${state.hasVoted ? '<p class="phone-note">Голос принят. Ждём остальных игроков.</p>' : ''}`;
    content.querySelectorAll('[data-number]:not(:disabled)').forEach((button) => button.addEventListener('click', async () => { const result = await request('game:vote', { number: Number(button.dataset.number) }); if (result.error) flash(result.error); }));
  } else if (state.phase === 'tiebreak') {
    const choices = state.submissions.filter((entry) => state.tiedNumbers.includes(entry.number));
    content.innerHTML = `${playerHeader()}${situation}${state.canBreakTie ? `<p class="eyebrow">ТЕБЕ ВЫПАЛ ЖРЕБИЙ</p><h2 class="stage-title">Выбери победителя</h2><p class="stage-copy">Нажми номер одного из лидирующих ответов. Можно выбрать и свой ответ, если он в паритете.</p><div class="vote-grid">${choices.map((entry) => `<button class="vote-button" data-number="${entry.number}">Ответ ${entry.number}</button>`).join('')}</div>` : '<div class="empty-state">Голоса разделились поровну. Выбранный игрок сейчас решит, кто получит жетон.</div>'}`;
    content.querySelectorAll('[data-number]').forEach((button) => button.addEventListener('click', async () => { const result = await request('game:tiebreak', { number: Number(button.dataset.number) }); if (result.error) flash(result.error); }));
  } else if (state.phase === 'results') {
    renderPlayerStandby();
    renderVipControls();
  } else if (state.phase === 'scoreboard') {
    renderPlayerStandby();
    renderVipControls();
  } else {
    renderPlayerStandby();
    renderVipControls();
  }
  if (state.phase === 'lobby') renderVipControls();
}

const imageModal = $('#image-modal');
function closeImageModal() {
  imageModal.classList.add('hidden');
  $('#image-modal-img').removeAttribute('src');
}
document.addEventListener('click', (event) => {
  const preview = event.target.closest('.zoom-target');
  if (preview) {
    event.preventDefault();
    event.stopPropagation();
    $('#image-modal-img').src = preview.dataset.image;
    $('#image-modal-img').alt = preview.dataset.label || 'Изображение карты';
    $('#image-modal-caption').textContent = preview.dataset.label || '';
    imageModal.classList.remove('hidden');
  } else if (event.target === imageModal) {
    closeImageModal();
  }
});
$('#image-modal-close').addEventListener('click', closeImageModal);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !imageModal.classList.contains('hidden')) closeImageModal(); });
