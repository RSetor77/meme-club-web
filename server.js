const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const express = require('express');
const http = require('node:http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = Number(process.env.PORT) || 3000;
const HAND_SIZE = 7;
const WINNING_TOKENS = 10;
// Set to false to disable player-side game controls until a settings screen exists.
const VIP_ENABLED = process.env.MEME_CLUB_VIP !== '0';

function loadDataFile(fileName) {
  const dataDirectory = path.join(__dirname, 'data');
  const mainPath = path.join(dataDirectory, `${fileName}.json`);
  const examplePath = path.join(dataDirectory, `${fileName}.example.json`);
  const sourcePath = fs.existsSync(mainPath) ? mainPath : examplePath;
  if (sourcePath === examplePath) {
    console.warn(`Файл data/${fileName}.json не найден. Используется data/${fileName}.example.json.`);
  }
  return JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
}

const memes = loadDataFile('memes');
const situations = loadDataFile('situations');
const avatarManifestPath = path.join(__dirname, 'public/avatars/manifest.json');
const avatarManifestExamplePath = path.join(__dirname, 'public/avatars/manifest.example.json');

function loadAvatarManifest() {
  for (const manifestPath of [avatarManifestPath, avatarManifestExamplePath]) {
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (!Array.isArray(manifest.avatars) || manifest.avatars.length === 0) continue;
      manifest.secretAvatars = Array.isArray(manifest.secretAvatars) ? manifest.secretAvatars : [];
      if (!manifest.avatars.some((avatar) => avatar.id === manifest.default)) manifest.default = manifest.avatars[0].id;
      if (manifestPath === avatarManifestExamplePath) console.warn('Аватары: manifest.json не найден или пуст, используется manifest.example.json.');
      return manifest;
    } catch (error) {
      console.warn(`Не удалось прочитать ${path.basename(manifestPath)}: ${error.message}`);
    }
  }
  return {
    default: 'placeholder',
    avatars: [{ id: 'placeholder', name: 'Аноним', image: '/avatars/placeholder.svg' }],
    secretAvatars: [],
  };
}

const avatarManifest = loadAvatarManifest();
const avatarsById = new Map(avatarManifest.avatars.map((avatar) => [avatar.id, avatar]));
const secretAvatarsById = new Map((avatarManifest.secretAvatars || []).map((avatar) => [avatar.id, avatar]));
const allAvatarsById = new Map([...avatarsById, ...secretAvatarsById]);
const secretAvatarsByNickname = new Map((avatarManifest.secretAvatars || []).map(({ nickname, ...avatar }) => [normalizeNickname(nickname), avatar]));
const defaultAvatar = avatarsById.get(avatarManifest.default) || avatarManifest.avatars[0];
const rooms = new Map();
let lastChampionName = null;

function normalizeNickname(name) {
  return String(name || '').trim().toLocaleLowerCase('ru');
}

app.get('/avatars/manifest.json', (_req, res) => {
  res.set('Cache-Control', 'no-store').json(avatarManifest);
});

const imageExtensions = new Set(['.avif', '.bmp', '.gif', '.ico', '.jpeg', '.jpg', '.png', '.svg', '.webp']);
function setImageCacheHeaders(res, filePath) {
  if (imageExtensions.has(path.extname(filePath).toLowerCase())) {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  }
}

// Serve media before the general public directory so its image cache policy applies.
app.use('/cards', express.static(path.join(__dirname, 'public/cards'), { setHeaders: setImageCacheHeaders }));
app.use('/avatars', express.static(path.join(__dirname, 'public/avatars'), { setHeaders: setImageCacheHeaders }));
app.use(express.static(path.join(__dirname, 'public')));

function shuffled(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function makeCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function safeRoom(room) {
  const players = [...room.players.values()].map((player) => ({
    id: player.id,
    name: player.name,
    tokens: player.tokens,
    avatar: player.avatar,
    isVip: room.vipEnabled && room.vipPlayerId === player.id,
    hasCrown: Boolean(lastChampionName && player.name === lastChampionName),
    hasSubmitted: room.submissions.some((entry) => entry.playerId === player.id),
  }));
  const publicSubmissions = room.submissions.map((entry, index) => ({
    number: index + 1,
    image: memes.find((card) => card.id === entry.cardId)?.image,
    label: memes.find((card) => card.id === entry.cardId)?.label,
    votes: room.phase === 'results' || room.phase === 'scoreboard' || room.phase === 'tiebreak' ? room.votes.filter((vote) => vote.submissionId === entry.id).length : undefined,
    isWinner: room.winnerSubmissionId === entry.id,
    authorName: room.phase === 'results' || room.phase === 'scoreboard'
      ? room.players.get(entry.playerId)?.name || 'Игрок'
      : undefined,
  }));
  return {
    code: room.code,
    vipEnabled: room.vipEnabled,
    vipPlayerId: room.vipEnabled ? room.vipPlayerId : null,
    phase: room.phase,
    players,
    round: room.round,
    situation: room.currentSituation,
    submissions: publicSubmissions,
    submittedCount: room.submissions.length,
    voteCount: room.votes.length,
    voterCount: room.votingPlayers?.length || 0,
    tiedNumbers: room.tiedSubmissionIds?.map((id) => room.submissions.findIndex((entry) => entry.id === id) + 1) || [],
    tieBreakerId: room.tieBreakerId || null,
    winnerName: room.winnerName || null,
    championName: room.championName || null,
    championPlayerId: room.championPlayerId || null,
    championAvatar: room.championPlayerId ? room.players.get(room.championPlayerId)?.avatar || null : null,
    gameOver: [...room.players.values()].some((player) => player.tokens >= WINNING_TOKENS),
    phaseDeadline: room.phaseDeadline || null,
    winningTokens: WINNING_TOKENS,
    message: room.message || '',
    isHost: false,
  };
}

function emitRoom(room) {
  const publicState = safeRoom(room);
  for (const player of room.players.values()) {
    io.to(player.id).emit('room:state', {
      ...publicState,
      isHost: player.id === room.hostId,
      isVip: room.vipEnabled && room.vipPlayerId === player.id,
      hand: player.hand.map((id) => memes.find((card) => card.id === id)).filter(Boolean),
      ownSubmissionId: room.submissions.find((entry) => entry.playerId === player.id)?.id || null,
      ownSubmissionNumber: room.submissions.findIndex((entry) => entry.playerId === player.id) + 1,
      canVote: room.votingPlayers?.includes(player.id) || false,
      hasVoted: room.votes.some((vote) => vote.playerId === player.id),
      canBreakTie: room.tieBreakerId === player.id,
    });
  }
  if (room.hostId && !room.players.has(room.hostId)) io.to(room.hostId).emit('room:state', { ...publicState, isHost: true });
}

function canControl(room, socketId) {
  return socketId === room.hostId || (room.vipEnabled && socketId === room.vipPlayerId);
}

function promoteVip(room) {
  if (!room.vipEnabled) {
    room.vipPlayerId = null;
    return;
  }
  room.vipPlayerId = [...room.players.values()].find((player) => player.connected !== false)?.id || null;
}

function drawCard(room) {
  if (!room.deck.length) room.deck = shuffled(memes.map((card) => card.id));
  return room.deck.pop();
}

function clearPhaseTimer(room) {
  if (room.transitionTimer) clearTimeout(room.transitionTimer);
  room.transitionTimer = null;
  room.phaseDeadline = null;
}

function schedulePhaseTimer(room, phase, seconds, onExpire) {
  clearPhaseTimer(room);
  room.phaseDeadline = Date.now() + seconds * 1000;
  room.transitionTimer = setTimeout(() => {
    if (rooms.get(room.code) !== room || room.phase !== phase) return;
    room.transitionTimer = null;
    room.phaseDeadline = null;
    onExpire();
  }, seconds * 1000);
}

function enterScoreboard(room) {
  clearPhaseTimer(room);
  room.phase = 'scoreboard';
  const champion = [...room.players.values()].find((player) => player.tokens >= WINNING_TOKENS);
  room.message = champion ? `Игра завершена! Победитель — ${champion.name}.` : 'Рейтинг после раунда';
  schedulePhaseTimer(room, 'scoreboard', 15, () => {
    const finalChampion = [...room.players.values()].find((player) => player.tokens >= WINNING_TOKENS);
    if (finalChampion) finishGame(room, finalChampion.name, `${finalChampion.name} побеждает, набрав ${WINNING_TOKENS} жетонов!`, finalChampion.id);
    else {
      startRound(room);
      emitRoom(room);
    }
  });
  emitRoom(room);
}

function finishGame(room, championName, message, championPlayerId = null) {
  clearPhaseTimer(room);
  room.phase = 'finished';
  room.championName = championName;
  room.championPlayerId = championPlayerId || [...room.players.values()].find((player) => player.name === championName)?.id || null;
  lastChampionName = championName;
  room.message = message;
  emitRoom(room);
}

function drawSituation(room) {
  if (!room.situationDeck.length) room.situationDeck = shuffled(situations.map((card) => card.id));
  const id = room.situationDeck.pop();
  return situations.find((card) => card.id === id);
}

function startRound(room) {
  clearPhaseTimer(room);
  room.round += 1;
  room.phase = 'submitting';
  room.currentSituation = drawSituation(room);
  room.submissions = [];
  room.votes = [];
  room.votingPlayers = [];
  room.tiedSubmissionIds = [];
  room.tieBreakerId = null;
  room.winnerName = null;
  room.winnerSubmissionId = null;
  room.championName = null;
  room.message = 'Выберите одну карту для ситуации.';
  for (const player of room.players.values()) {
    while (player.hand.length < HAND_SIZE) player.hand.push(drawCard(room));
  }
}

function resolveVotes(room) {
  const totals = new Map(room.submissions.map((entry) => [entry.id, 0]));
  for (const vote of room.votes) totals.set(vote.submissionId, (totals.get(vote.submissionId) || 0) + 1);
  const highest = Math.max(...totals.values());
  const leaders = room.submissions.filter((entry) => totals.get(entry.id) === highest);
  if (leaders.length === 1) return award(room, leaders[0]);

  room.tiedSubmissionIds = leaders.map((entry) => entry.id);
  const authorIds = new Set(leaders.map((entry) => entry.playerId));
  const eligible = [...room.players.values()].filter((player) => !authorIds.has(player.id));
  // If every response is tied, every player is an author. Still choose a
  // tiebreaker; their own response is excluded from the available choices.
  const candidates = eligible.length ? eligible : [...room.players.values()];
  room.tieBreakerId = candidates[Math.floor(Math.random() * candidates.length)].id;
  room.phase = 'tiebreak';
  room.message = 'Паритет! Случайно выбранный игрок выберет победителя среди лидирующих ответов.';
  emitRoom(room);
}

function award(room, submission) {
  const player = room.players.get(submission.playerId);
  if (player) player.tokens += 1;
  room.winnerName = player?.name || 'Игрок';
  room.winnerSubmissionId = submission.id;
  room.phase = 'results';
  room.message = player && player.tokens >= WINNING_TOKENS
    ? `${player.name} набирает ${WINNING_TOKENS} жетонов и побеждает!`
    : `${room.winnerName} получает жетон!`;
  schedulePhaseTimer(room, 'results', 10, () => enterScoreboard(room));
  emitRoom(room);
}

io.on('connection', (socket) => {
  socket.on('room:create', ({ name }, reply = () => {}) => {
    const code = makeCode();
    const room = {
      code, hostId: socket.id, players: new Map(),
      vipEnabled: VIP_ENABLED, vipPlayerId: null,
      phase: 'lobby', round: 0, deck: shuffled(memes.map((card) => card.id)),
      situationDeck: shuffled(situations.map((card) => card.id)), currentSituation: null,
      submissions: [], votes: [], votingPlayers: [], tiedSubmissionIds: [], tieBreakerId: null,
      winnerName: null, winnerSubmissionId: null, championName: null, championPlayerId: null,
      transitionTimer: null, phaseDeadline: null, message: 'Ждём игроков. Подключайтесь по коду комнаты.',
    };
    rooms.set(code, room);
    socket.data.roomCode = code;
    reply({ code });
    emitRoom(room);
  });

  socket.on('room:join', ({ code, name, avatarId }, reply = () => {}) => {
    code = String(code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return reply({ error: 'Комната не найдена.' });
    if (room.phase !== 'lobby') return reply({ error: 'Игра уже началась.' });
    if (typeof name !== 'string' || !name.trim()) return reply({ error: 'Введите имя.' });
    if (room.players.size >= 12) return reply({ error: 'В комнате максимум 12 игроков.' });
    const playerName = name.trim().slice(0, 20);
    const secretAvatar = secretAvatarsByNickname.get(normalizeNickname(playerName));
    const chosenAvatar = allAvatarsById.get(avatarId);
    const player = { id: socket.id, name: playerName, tokens: 0, hand: [], connected: true, avatar: chosenAvatar || secretAvatar || defaultAvatar };
    room.players.set(socket.id, player);
    if (room.vipEnabled && !room.vipPlayerId) room.vipPlayerId = player.id;
    socket.data.roomCode = code;
    reply({ code });
    room.message = `${player.name} присоединился к игре.`;
    emitRoom(room);
  });

  socket.on('game:start', (_payload, reply = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !canControl(room, socket.id)) return reply({ error: 'Начать игру может ведущий или VIP-игрок.' });
    if (room.players.size < 3) return reply({ error: 'Нужно минимум 3 игрока, чтобы играть и разрешать паритеты.' });
    for (const player of room.players.values()) {
      while (player.hand.length < HAND_SIZE) player.hand.push(drawCard(room));
    }
    startRound(room);
    emitRoom(room);
    reply({ ok: true });
  });

  socket.on('game:submit', ({ cardId }, reply = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    const player = room?.players.get(socket.id);
    if (!room || !player || room.phase !== 'submitting') return reply({ error: 'Сейчас нельзя разыграть карту.' });
    if (room.submissions.some((entry) => entry.playerId === socket.id)) return reply({ error: 'Вы уже выбрали карту.' });
    const submittedCardId = Number(cardId);
    const cardIndex = player.hand.indexOf(submittedCardId);
    if (cardIndex < 0) return reply({ error: 'Этой карты нет в вашей руке.' });
    const [playedCardId] = player.hand.splice(cardIndex, 1);
    room.submissions.push({ id: `${socket.id}:${room.round}`, playerId: socket.id, cardId: playedCardId });
    if (room.submissions.length === room.players.size) {
      room.submissions = shuffled(room.submissions);
      room.phase = 'voting';
      room.votingPlayers = [...room.players.keys()];
      room.message = 'Ответы открыты. Выберите самый смешной; за свой ответ голосовать нельзя.';
    } else {
      room.message = `Ответы отправлены: ${room.submissions.length} из ${room.players.size}.`;
    }
    emitRoom(room);
    reply({ ok: true });
  });

  socket.on('game:vote', ({ number }, reply = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== 'voting') return reply({ error: 'Сейчас нельзя голосовать.' });
    if (!room.votingPlayers.includes(socket.id)) return reply({ error: 'Вы не можете голосовать за этот раунд.' });
    if (room.votes.some((vote) => vote.playerId === socket.id)) return reply({ error: 'Ваш голос уже принят.' });
    const submission = room.submissions[Number(number) - 1];
    if (!submission || submission.playerId === socket.id) return reply({ error: 'Нельзя голосовать за свой ответ.' });
    room.votes.push({ playerId: socket.id, submissionId: submission.id });
    if (room.votes.length === room.votingPlayers.length) resolveVotes(room);
    else {
      room.message = `Голоса приняты: ${room.votes.length} из ${room.votingPlayers.length}.`;
      emitRoom(room);
    }
    reply({ ok: true });
  });

  socket.on('game:tiebreak', ({ number }, reply = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== 'tiebreak' || room.tieBreakerId !== socket.id) return reply({ error: 'Вы не выбраны для разрешения паритета.' });
    const submission = room.submissions[Number(number) - 1];
    if (!submission || !room.tiedSubmissionIds.includes(submission.id)) return reply({ error: 'Выберите один из лидирующих ответов.' });
    award(room, submission);
    reply({ ok: true });
  });

  socket.on('game:scoreboard', (_payload, reply = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !canControl(room, socket.id) || room.phase !== 'results') return reply({ error: 'Сейчас нельзя показать рейтинг.' });
    enterScoreboard(room);
    reply({ ok: true });
  });

  socket.on('game:declare-winner', ({ playerId }, reply = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !canControl(room, socket.id) || room.phase !== 'scoreboard') return reply({ error: 'Победителя можно объявить только на экране рейтинга.' });
    const player = room.players.get(playerId);
    const highest = Math.max(...[...room.players.values()].map((entry) => entry.tokens));
    if (!player || player.tokens !== highest) return reply({ error: 'Выбрать можно только игрока с наибольшим числом жетонов.' });
    finishGame(room, player.name, `${player.name} объявлен победителем ведущим.`, player.id);
    reply({ ok: true });
  });

  socket.on('game:next', (_payload, reply = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !canControl(room, socket.id) || room.phase !== 'scoreboard') return reply({ error: 'Нельзя перейти к следующему раунду.' });
    clearPhaseTimer(room);
    const champion = [...room.players.values()].find((player) => player.tokens >= WINNING_TOKENS);
    if (champion) finishGame(room, champion.name, `${champion.name} побеждает, набрав ${WINNING_TOKENS} жетонов!`, champion.id);
    else { startRound(room); emitRoom(room); }
    reply({ ok: true });
  });

  socket.on('room:finish', (_payload, reply = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    const canFinish = room && room.phase === 'finished';
    if (!canFinish || !canControl(room, socket.id)) return reply({ error: 'Завершить игру можно на финальном экране.' });
    clearPhaseTimer(room);
    for (const player of room.players.values()) io.to(player.id).emit('room:closed');
    io.to(room.hostId).emit('room:closed');
    rooms.delete(room.code);
    reply({ ok: true });
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    if (room.hostId === socket.id) {
      rooms.delete(room.code);
      return;
    }
    if (room.phase === 'lobby') {
      room.players.delete(socket.id);
      if (!room.players.size) rooms.delete(room.code);
      else promoteVip(room);
      emitRoom(room);
    } else if (room.players.has(socket.id)) {
      room.players.get(socket.id).connected = false;
      if (room.vipPlayerId === socket.id) promoteVip(room);
      room.message = 'Игрок отключился. Можно переподключиться, обновив страницу.';
      emitRoom(room);
    }
  });
});

function localAddresses() {
  const addresses = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) if (item.family === 'IPv4' && !item.internal) addresses.push(item.address);
  }
  return addresses;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Meme Club открыт на http://localhost:${PORT}`);
  for (const address of localAddresses()) console.log(`В локальной сети: http://${address}:${PORT}`);
});
