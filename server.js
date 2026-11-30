const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());
app.get('/', (req, res) => res.send('Vampir Köylü sunucusu çalışıyor'));

// Giriş ekranındaki avatar seçici, odaya girmeden önce hangi avatarların alındığını buradan öğrenir
// (sadece avatar numaraları döner; oyuncu adları gönderilmez)
// Odaya katıl ekranı, kamera izni istemeden önce odanın aktif olup olmadığını buradan öğrenir
app.get('/oda/:roomId/durum', (req, res) => {
  const room = rooms[cleanText(req.params.roomId, ROOM_MAX_LEN).toLocaleLowerCase('tr')];
  res.json({ active: !!room, playing: room?.state === 'playing' });
});

app.get('/oda/:roomId/avatarlar', (req, res) => {
  const roomId = cleanText(req.params.roomId, ROOM_MAX_LEN).toLocaleLowerCase('tr');
  const room = rooms[roomId];
  res.json({ taken: room ? [...new Set(Object.values(room.players).map((p) => p.avatar).filter(Boolean))] : [] });
});

const server = http.createServer(app);
// Ölü bağlantılar (şarjı biten telefon gibi) ~25 sn içinde fark edilsin; aynı isimle başka cihazdan dönülebilsin
const io = new Server(server, { cors: { origin: '*', methods: ['GET', 'POST'] }, pingInterval: 15000, pingTimeout: 10000 });

// ---------------------------------------------------------------------------
// Sabitler
// ---------------------------------------------------------------------------
const rooms = {};
// Testlerde süreleri kısaltmak için ortam değişkenleri (normalde kullanılmaz)
const TICK_MS = Number(process.env.TICK_MS) || 1000;                     // 1 "saniye"
const LOBBY_GRACE_MS = Number(process.env.LOBBY_GRACE_MS) || 60 * 1000;  // Lobide sayfa yenileme / telefon kilidi için bekleme
const GAME_GRACE_MS = Number(process.env.GAME_GRACE_MS) || 5 * 60 * 1000; // Oyunda yeniden bağlanma süresi (telefon kilitlenince kopar); sonra "terk etti"
const AVATAR_COUNT = 27;
const IN_PERSON_MAX_DELAY = 20;     // Yan yana modunda eylemden sonra en fazla bu kadar saniye rastgele beklenir
const MIN_PLAYERS = 4;
const AUTO_ADVANCE_SECONDS = 1;     // Herkes eylemini yapınca kalan süre
const PHASE_GAP_MS = 2 * TICK_MS;
const FAST_GAP_MS = 0.3 * TICK_MS;   // Herkes eylemini yapıp aşama erken bitince kısa ara
const GAME_START_DELAY_MS = 3.5 * TICK_MS;
const CHAT_LIMIT = 100;
const CHAT_MAX_LEN = 200;
const WILL_MAX_LEN = 300;
const NAME_MAX_LEN = 20;
const ROOM_MAX_LEN = 40;
// Ölüm sahnesi: animasyon bitmeden sonraki aşama başlamaz (vasiyet varsa okumak için biraz daha)
const DEATH_SCENE_MS = 9 * TICK_MS;
const DEATH_WILL_EXTRA_MS = 4 * TICK_MS;
const DEATH_SOUND_COUNT = 9; // frontend/public/sounds/olum-1..9.mp3 (deathSounds.js ile aynı sayı)
// Vampir değişimi açıksa oyunun bu olasılıkla bir gecesinde vampirlik başka birine geçer
const VAMPIRE_SWAP_CHANCE = process.env.SWAP_CHANCE !== undefined && Number.isFinite(Number(process.env.SWAP_CHANCE)) ? Number(process.env.SWAP_CHANCE) : 0.65;
// Puan defteri imzası: sunucu yeniden başlasa da oyuncuların sakladığı imzalı defterle puanlar geri gelir
const SCORE_SECRET = process.env.SCORE_SECRET || 'vampir-koylu-puan-defteri-2026';
const SNAPSHOT_MAX_AGE_MS = 12 * 3600 * 1000;
const SNAPSHOT_MAX_LEN = 60000;
// Oda kurma izni: OWNER_KEY (sahip şifresi) tanımlıysa yeni oda sadece sahibin onayıyla kurulur.
// Tanımlı değilse kapı kapalıdır ve herkes oda kurabilir. Aktif bir odaya katılmak için izin gerekmez.
const OWNER_KEY = process.env.OWNER_KEY || '';
const ACCESS_ENABLED = OWNER_KEY.length > 0;
const OWNER_TOKEN_DAYS = 180;                // sahibin izni kalıcıdır (sahip şifresi değişene kadar)
const PLAYER_ACCESS_HOURS = 24;              // oda izni oda kapanana ya da sunucu uyuyana kadar; en fazla 24 saat
// Sunucu her açılışta yeni bir kimlik alır: uyuyup yeniden açılınca eski oda izinleri geçersiz olur
const BOOT_ID = crypto.randomUUID();
const OWNER_LOGIN_LIMIT = 8;                 // 15 dakikada bir adresten en fazla bu kadar sahip şifresi denemesi
const ACCESS_PENDING_PER_IP = 5;             // bir adresten aynı anda en fazla bu kadar bekleyen istek

// Vampirin seçebileceği hazır öldürme şekilleri (arayüzde her birinin animasyonu var)
const KILL_METHODS = {
  bite: 'Boynundan ısırıldı',
  claw: 'Pençelerle parçalandı',
  shadow: 'Gölgelerin içine çekildi',
  drain: 'Son damla kanına kadar emildi',
  bats: 'Yarasa sürüsü tarafından kaçırıldı',
};

const TOWN_ROLES = ['villager', 'healer', 'seer', 'hunter', 'elder'];
const SPECIAL_ROLES = [
  ['healer', 'healerEnabled'],
  ['seer', 'seerEnabled'],
  ['hunter', 'hunterEnabled'],
  ['jester', 'jesterEnabled'],
  ['elder', 'elderEnabled'],
];

const DEFAULT_SETTINGS = {
  dayDuration: 75,
  nightDuration: 45,
  dawnDuration: 30,
  defenseDuration: 35,
  verdictDuration: 30,
  hunterDuration: 35,
  vampireCount: 1,
  modEnabled: false,
  healerEnabled: true,
  seerEnabled: false,
  hunterEnabled: false,
  jesterEnabled: false,
  elderEnabled: false,
  peacefulFirstNight: false,
  ghostsSeeAll: true,
  trialEnabled: true,
  revealRoles: true,
  silentNight: true,
  inPersonMode: false,
  showVoters: true,
  vampireSwap: false,
  winScore: 0,
};

const DURATION_LIMITS = {
  dayDuration: [15, 600],
  nightDuration: [10, 300],
  dawnDuration: [5, 120],
  defenseDuration: [5, 120],
  verdictDuration: [5, 120],
  hunterDuration: [5, 60],
};
const BOOL_SETTINGS = ['healerEnabled', 'seerEnabled', 'hunterEnabled', 'jesterEnabled', 'trialEnabled', 'revealRoles', 'silentNight', 'inPersonMode', 'elderEnabled', 'peacefulFirstNight', 'ghostsSeeAll', 'showVoters', 'vampireSwap'];

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------
const clampInt = (value, min, max, fallback) => {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const cleanText = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const sameName = (a, b) => a.toLocaleLowerCase('tr') === b.toLocaleLowerCase('tr');
const maxVampires = (n) => Math.max(1, Math.floor((n - 1) / 2));
const recommendedVampires = (n) => Math.max(1, Math.floor(n / 4));
const pickRandom = (list) => list[Math.floor(Math.random() * list.length)];

function sanitizeSettings(current, incoming) {
  const next = { ...current };
  if (!incoming || typeof incoming !== 'object') return next;
  Object.entries(DURATION_LIMITS).forEach(([key, [min, max]]) => {
    if (key in incoming) next[key] = clampInt(incoming[key], min, max, current[key]);
  });
  if ('vampireCount' in incoming) next.vampireCount = clampInt(incoming.vampireCount, 1, 10, current.vampireCount);
  if ('winScore' in incoming) next.winScore = clampInt(incoming.winScore, 0, 100, current.winScore);
  BOOL_SETTINGS.forEach((key) => {
    if (key in incoming) next[key] = !!incoming[key];
  });
  return next;
}

// Bir avatarı odada tek kişi kullanabilir. Odadaki herkes (oyundan çıkıp kartı hâlâ görünenler dahil) sayılır.
const avatarOwner = (room, avatar, exceptId = null) => Object.entries(room.players).find(([id, p]) => id !== exceptId && p.avatar === avatar);
function freeAvatar(room, wanted, exceptId = null) {
  if (!avatarOwner(room, wanted, exceptId)) return wanted;
  const free = [];
  for (let a = 1; a <= AVATAR_COUNT; a += 1) if (!avatarOwner(room, a, exceptId)) free.push(a);
  // 27'den kalabalık odada mecburen tekrar eder
  return free.length ? pickRandom(free) : wanted;
}

const isParticipant = (p) => !!p && !p.left && p.role !== 'moderator' && p.role !== 'spectator';
const isAlive = (p) => isParticipant(p) && !p.isDead;
const entries = (room) => Object.entries(room.players);
const aliveIds = (room) => entries(room).filter(([, p]) => isAlive(p)).map(([id]) => id);
const vampireIds = (room) => entries(room).filter(([, p]) => p.role === 'vampire').map(([id]) => id);
const aliveVampireIds = (room) => entries(room).filter(([, p]) => p.role === 'vampire' && isAlive(p)).map(([id]) => id);
const lobbyParticipantIds = (room) => entries(room)
  .filter(([id, p]) => id !== room.moderator && p.role !== 'spectator')
  .map(([id]) => id);
const findAliveRole = (room, role) => entries(room).find(([, p]) => p.role === role && isAlive(p));
const nameOf = (room, pid) => room.players[pid]?.userName || 'Bilinmeyen';
// Puanlar isme göre tutulur (büyük/küçük harf fark etmez): aynı isimle dönen kaldığı puandan devam eder
const scoreKey = (name) => String(name || '').toLocaleLowerCase('tr');
const scoreOf = (room, name) => Number(room.scoreBook[scoreKey(name)]) || 0;
const statsOf = (room, name) => room.statsBook[scoreKey(name)] || { games: 0, wins: 0, lastGain: 0 };
function addScore(room, name, gain) {
  const key = scoreKey(name);
  room.scoreBook[key] = scoreOf(room, name) + gain;
  room.scoreNames[key] = name;
}

// ---------------------------------------------------------------------------
// İmzalı puan defteri (sunucu yeniden başlarsa puanlar oyunculardan geri gelir)
// ---------------------------------------------------------------------------
const signPayload = (payload) => crypto.createHmac('sha256', SCORE_SECRET).update(payload).digest('base64url');

function scoreSnapshot(room) {
  const payload = JSON.stringify({
    roomId: room.id,
    ts: room.scoreTs,
    scoreBook: room.scoreBook,
    statsBook: room.statsBook,
    scoreNames: room.scoreNames,
    vampireBook: room.vampireBook,
    gameNumber: room.gameNumber,
  });
  return { payload, sig: signPayload(payload) };
}

function emitScoreSnapshot(room) {
  room.scoreTs = Math.max(Date.now(), (room.scoreTs || 0) + 1);
  io.to(room.id).emit('score-snapshot', scoreSnapshot(room));
}

const plainObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// Sadece bu sunucunun imzaladığı, odadaki kayıttan daha yeni ve 12 saatten eski olmayan defter kabul edilir.
// Odada daha yeni bir oyun oynandıysa eski defter yok sayılır.
function restoreSnapshot(room, snap) {
  if (!snap || typeof snap.payload !== 'string' || typeof snap.sig !== 'string' || snap.payload.length > SNAPSHOT_MAX_LEN) return false;
  const expected = Buffer.from(signPayload(snap.payload));
  const given = Buffer.from(snap.sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return false;
  let data;
  try { data = JSON.parse(snap.payload); } catch { return false; }
  if (!data || data.roomId !== room.id || typeof data.ts !== 'number') return false;
  if (data.ts <= (room.scoreTs || 0) || Date.now() - data.ts > SNAPSHOT_MAX_AGE_MS) return false;
  room.scoreBook = { ...plainObject(data.scoreBook) };
  room.statsBook = { ...plainObject(data.statsBook) };
  room.scoreNames = { ...plainObject(data.scoreNames) };
  room.vampireBook = { ...plainObject(data.vampireBook) };
  room.gameNumber = Math.max(room.gameNumber, Number(data.gameNumber) || 1);
  room.scoreTs = data.ts;
  console.log(`[Room ${room.id}] puan defteri geri yüklendi (${Object.keys(room.scoreBook).length} oyuncu)`);
  return true;
}

function emitTo(room, pid, event, ...args) {
  const p = room.players[pid];
  if (p && p.connected && p.socketId) io.to(p.socketId).emit(event, ...args);
}
function emitToIds(room, ids, event, ...args) {
  [...new Set(ids)].forEach((pid) => emitTo(room, pid, event, ...args));
}
const controllerId = (room) => room.moderator || room.admin;
const canControl = (room, pid) => !!pid && controllerId(room) === pid;

function freshActions() {
  return { votes: {}, seer: null, heal: null, verdict: {}, hunterShot: null };
}
function freshRound(round) {
  return {
    round, dayVotes: {}, dayVictim: null, nightVictim: null, healed: false, savedName: null,
    nightKillFlavor: '', isTie: false, trial: null, hunterShot: null, left: [],
  };
}

function createRoom(roomId, adminId) {
  return {
    id: roomId,
    admin: adminId,
    moderator: null,
    state: 'lobby',
    phase: 'lobby',
    phaseOpen: false,
    round: 1,
    gameNumber: 1,
    players: {},
    pending: {},
    actions: freshActions(),
    pendingKill: null,
    pendingHunter: null,
    nightFlavor: null,
    trial: null,
    hunter: null,
    timeLeft: 0,
    timerInterval: null,
    gapTimer: null,
    history: [],
    roundsData: [],
    currentRoundData: null,
    gamesHistory: [],
    customRolesMap: {},
    scoreBook: {},
    statsBook: {},
    scoreNames: {},
    vampireBook: {},
    scoreTs: 0,
    swapPlan: null,
    vampireLog: [],
    deathGapMs: 0,
    grantLog: new Set(), // bu odayı kurduran izin (oda kapanınca geçersiz olur)
    chat: { all: [], vampire: [], dead: [] },
    settings: { ...DEFAULT_SETTINGS },
  };
}

// ---------------------------------------------------------------------------
// Oda kurma izni (sahip onayı)
// ---------------------------------------------------------------------------
// Oda kurmak sahibin onayına bağlıdır; kurulmuş (aktif) bir odaya ise adını ya da bağlantısını bilen herkes girer.
// Sahibin izni (r: 'owner') imzalı ve kalıcıdır. Oda izni (r: 'room') sadece adı yazılan odayı kurmaya yarar:
// oda açık kaldığı sürece istenildiği kadar oynanır; herkes çıkıp oda kapanınca ya da sunucu uyuyup yeniden
// açılınca (BOOT_ID değişir) geçersiz olur ve aynı odayı yeniden kurmak için yeni onay gerekir.
// Sahip şifresi değiştirilirse tüm izinler (sahibinki dahil) geçersiz olur.
const ACCESS_SECRET = ACCESS_ENABLED ? crypto.createHmac('sha256', OWNER_KEY).update('vampir-koylu-erisim').digest() : null;
const roomRequests = new Map(); // id → { id, name, room, socketId, ip, device, at }
const ownerAttempts = new Map(); // ip → [zamanlar]
const usedGrants = new Map(); // oda izni kimliği → kullanıldığı (oda kapandığı) zaman

function signAccess(data) {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto.createHmac('sha256', ACCESS_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

const makeOwnerToken = (device) => signAccess({ r: 'owner', n: 'Sahip', d: device || '', t: Date.now() });
const makeRoomToken = (name, roomId, device) => signAccess({ r: 'room', n: name, room: roomId, d: device || '', g: crypto.randomUUID(), b: BOOT_ID, t: Date.now() });

function readAccessToken(token) {
  if (!ACCESS_ENABLED || typeof token !== 'string' || token.length > 800) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = Buffer.from(crypto.createHmac('sha256', ACCESS_SECRET).update(payload).digest('base64url'));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!['owner', 'room'].includes(data.r)) return null;
    const maxAge = data.r === 'owner' ? OWNER_TOKEN_DAYS * 86400000 : PLAYER_ACCESS_HOURS * 3600000;
    if (Date.now() - data.t > maxAge) return null;
    return data;
  } catch {
    return null;
  }
}

// Bu cihaz şu odayı kurabilir mi? (kapı kapalıysa herkes; sahip her odayı; misafir sadece onaylanan odayı, bir kez)
function canCreateRoom(roomId, rawAccess) {
  if (!ACCESS_ENABLED) return { ok: true };
  const data = readAccessToken(rawAccess);
  if (data?.r === 'owner') return { ok: true };
  if (data?.r === 'room' && data.room === roomId && data.b === BOOT_ID && !usedGrants.has(data.g)) return { ok: true, grant: data.g };
  return { ok: false };
}

const NO_ROOM_MSG = 'Bu isimde aktif bir oda yok. Oda adını kontrol et ya da odayı kuran kişiden bağlantıyı iste.';
const ROOM_EXISTS_MSG = 'Bu isimde aktif bir oda zaten var. Başka bir oda adı seç ya da "Odaya katıl" ile gir.';
const ROOM_CLOSED_MSG = 'Oda kapandı. Yeniden oynamak için "Oda kur" ile yeni bir istek gönder.';

// Oda kapanınca (herkes çıkınca) o odayı kurduran izin kullanılmış sayılır
function markGrantsUsed(room) {
  const now = Date.now();
  room.grantLog.forEach((g) => usedGrants.set(g, now));
  usedGrants.forEach((at, g) => { if (now - at > PLAYER_ACCESS_HOURS * 3600000) usedGrants.delete(g); });
}

const clientIp = (socket) => String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address || '').split(',')[0].trim();
const publicRoomRequests = () => [...roomRequests.values()].map(({ id, name, room, at }) => ({ id, name, room, at }));
const emitRoomRequests = () => io.to('owners').emit('room-requests', publicRoomRequests());
const ownersOnline = () => (io.sockets.adapter.rooms.get('owners')?.size || 0) > 0;

function becomeOwner(socket) {
  socket.data.owner = true;
  socket.join('owners');
  socket.emit('room-requests', publicRoomRequests());
}

function dropRoomRequest(socket) {
  const id = socket.data.roomRequestId;
  socket.data.roomRequestId = null;
  if (id && roomRequests.delete(id)) emitRoomRequests();
}

// ---------------------------------------------------------------------------
// Durum yayını
// ---------------------------------------------------------------------------
function publicPlayers(room) {
  const finished = room.state === 'finished';
  const result = {};
  entries(room).forEach(([id, p]) => {
    const revealed = finished || (p.isDead && room.settings.revealRoles && isParticipantRole(p.role));
    result[id] = {
      userName: p.userName,
      score: scoreOf(room, p.userName),
      isDead: !!p.isDead,
      connected: !!p.connected,
      left: !!p.left,
      isSpectator: p.role === 'spectator',
      isModerator: id === room.moderator,
      role: revealed ? p.role : null,
      will: p.isDead && room.state !== 'lobby' ? (p.will || '') : '',
      avatar: p.avatar || 1,
      camOn: !!p.camOn,
      micOn: !!p.micOn,
      deathCause: p.isDead && room.state !== 'lobby' && p.role !== 'spectator' ? (p.deathCause || null) : null,
      deathRound: p.isDead && room.state !== 'lobby' ? (p.deathRound || null) : null,
      stats: statsOf(room, p.userName),
      // Lobiye dönünce son oyundaki rolü kartında görünür (yeni oyun başlayınca silinir)
      lastRole: room.state === 'lobby' ? (p.lastRole || null) : null,
      lastWasVampire: room.state === 'lobby' && !!p.lastWasVampire,
    };
  });
  return result;
}
const isParticipantRole = (role) => role && role !== 'spectator' && role !== 'moderator';

// "Kim kime oy verdi" kapalıysa tarihçede sadece oy sayıları kalır (isimler hiç gönderilmez)
function tallyVotes(votes) {
  const counts = {};
  Object.values(votes || {}).forEach((target) => { counts[target] = (counts[target] || 0) + 1; });
  return counts;
}
function hideVoters(r) {
  const copy = { ...r, dayVotes: {}, dayVoteCounts: tallyVotes(r.dayVotes), votersHidden: true };
  if (r.firstVotes) {
    copy.firstVotes = null;
    copy.firstVoteCounts = tallyVotes(r.firstVotes);
  }
  if (r.trial) {
    copy.trial = { ...r.trial };
    delete copy.trial.guiltyVoters;
    delete copy.trial.innocentVoters;
  }
  return copy;
}

// Oyun sürerken kurtarılan kişinin adı gizli; roller sadece "ölünce rolü göster" açıksa görünür
function publicRounds(rounds, finished, reveal = false, showVoters = true) {
  return rounds.map((r) => {
    const copy = showVoters ? { ...r } : hideVoters(r);
    if (finished) return copy;
    copy.savedName = null;
    if (!reveal) {
      copy.nightVictimRole = null;
      copy.dayVictimRole = null;
      copy.hunterShotRole = null;
    }
    return copy;
  });
}
const showVotersOn = (room) => room.settings.showVoters !== false;
const roomRounds = (room) => publicRounds(room.roundsData, room.state === 'finished', room.settings.revealRoles, showVotersOn(room));
const roomCurrentRound = (room) => (room.currentRoundData ? publicRounds([room.currentRoundData], false, room.settings.revealRoles, showVotersOn(room))[0] : null);

function publicTrial(room) {
  if (!room.trial) return null;
  return { accused: room.trial.accused || null, candidates: room.trial.candidates || [] };
}

// Oda bilgisi herkes için aynıdır (gizli bilgi içermez). Tarihçe/geçmiş sadece "full" istenince eklenir;
// oyun sırasında bunlar kendi olaylarıyla (history-updated, games-history-updated) gider.
function buildRoomInfo(room, { full = false } = {}) {
  const n = lobbyParticipantIds(room).length;
  const info = {
    admin: room.admin,
    moderator: room.moderator,
    state: room.state,
    phase: room.phase,
    phaseOpen: !!room.phaseOpen,
    paused: !!room.paused,
    round: room.round,
    timeLeft: room.timerInterval || room.phaseOpen || room.paused ? room.timeLeft : null,
    settings: room.settings,
    playersBase: publicPlayers(room),
    trial: publicTrial(room),
    hunter: room.hunter ? room.hunter.pid : null,
    limits: { minPlayers: MIN_PLAYERS, recommendedVampires: recommendedVampires(n), maxVampires: maxVampires(n) },
  };
  if (full) {
    info.roundsData = roomRounds(room);
    info.currentRoundData = roomCurrentRound(room);
    info.gamesHistory = room.gamesHistory;
  }
  return info;
}

// Aynı anda gelen değişiklikler tek bir gönderimde birleşir (60 kişilik odada her girişte
// herkese ayrı ayrı oda bilgisi yollamak veriyi karesel büyütüyordu)
const ROOM_INFO_BATCH_MS = 40;
function emitRoomInfo(room) {
  if (room.roomInfoTimer) return;
  room.roomInfoTimer = setTimeout(() => {
    room.roomInfoTimer = null;
    if (rooms[room.id] !== room) return;
    io.to(room.id).emit('room-info', buildRoomInfo(room));
  }, ROOM_INFO_BATCH_MS);
}

function privateState(room, pid) {
  const p = room.players[pid];
  if (!p) return null;
  const state = {
    playerId: pid,
    role: p.role,
    isDead: !!p.isDead,
    will: p.will || '',
    teammates: [],
    seerResults: p.seerResults || [],
    lastHealTarget: p.lastHealTarget || null,
    selfHealUsed: !!p.selfHealUsed,
    killedBy: p.killedBy || null,
    elderShieldUsed: !!p.elderShieldUsed,
    // Vampirliğini bu gece kaybeden kişi bu gece (ve şafakta) yeni rolüyle eylem yapamaz
    actionBlocked: room.state === 'playing' && p.swapBlockedRound === room.round,
    allRoles: null,
  };
  if (room.state === 'playing' && (p.role === 'vampire' || pid === room.moderator)) state.teammates = vampireIds(room);
  if (room.state === 'playing' && pid === room.moderator) {
    state.allRoles = Object.fromEntries(entries(room).map(([id, q]) => [id, q.role]));
  }
  return state;
}

function emitPrivateState(room, pid) {
  const state = privateState(room, pid);
  if (state) emitTo(room, pid, 'private-state', state);
}
function emitPrivateStates(room) {
  Object.keys(room.players).forEach((pid) => emitPrivateState(room, pid));
}

// Oy sayıları sadece görmesi gerekenlere gider
function voteCounts(votes) {
  const counts = {};
  Object.values(votes).forEach((target) => {
    if (target) counts[target] = (counts[target] || 0) + 1;
  });
  return counts;
}

// Oy sayıları 150 ms'lik paketlerle gider: 60 kişi aynı anda oy verince 60 ayrı yayın
// (ve istemcide 60 kez tüm kartların yeniden çizilmesi) yerine birkaç yayın olur
const VOTE_BATCH_MS = 150;
function broadcastVotes(room) {
  if (room.voteTimer) return;
  const phase = room.phase;
  room.voteTimer = setTimeout(() => {
    room.voteTimer = null;
    if (rooms[room.id] === room && room.phase === phase && room.phaseOpen) sendVotes(room);
  }, VOTE_BATCH_MS);
}

// Hedef → oy verenlerin listesi ("kim kime oy verdi" açıksa herkese gider)
function voterMap(votes) {
  const map = {};
  Object.entries(votes).forEach(([voter, target]) => {
    if (target) (map[target] = map[target] || []).push(voter);
  });
  return map;
}

function sendVotes(room) {
  const counts = voteCounts(room.actions.votes);
  if (room.phase === 'day' || room.phase === 'revote') {
    io.to(room.id).emit('vote-counts', counts, showVotersOn(room) ? voterMap(room.actions.votes) : null);
  } else if (room.phase === 'night') {
    emitToIds(room, [...vampireIds(room), room.moderator].filter(Boolean), 'vote-counts', counts);
  } else if (room.phase === 'dawn' && room.moderator) {
    emitTo(room, room.moderator, 'vote-counts', room.actions.heal ? { [room.actions.heal]: 1 } : {});
  }
}

function broadcastVerdict(room) {
  if (room.verdictTimer) return;
  room.verdictTimer = setTimeout(() => {
    room.verdictTimer = null;
    if (rooms[room.id] === room && room.phase === 'verdict') sendVerdict(room);
  }, VOTE_BATCH_MS);
}

function sendVerdict(room) {
  const values = Object.values(room.actions.verdict);
  const counts = { guilty: values.filter(Boolean).length, innocent: values.filter((v) => !v).length };
  if (showVotersOn(room)) {
    const list = Object.entries(room.actions.verdict);
    counts.guiltyIds = list.filter(([, v]) => v).map(([id]) => id);
    counts.innocentIds = list.filter(([, v]) => !v).map(([id]) => id);
  }
  io.to(room.id).emit('verdict-counts', counts);
}

// ---------------------------------------------------------------------------
// Sohbet
// ---------------------------------------------------------------------------
function chatAccess(room, pid) {
  const p = room.players[pid];
  if (!p) return { read: [], write: [] };
  if (room.state !== 'playing') return { read: ['all'], write: ['all'] };
  const isMod = pid === room.moderator;
  const ghost = p.isDead || p.role === 'spectator' || p.left;
  const read = ['all'];
  const write = [];
  const quietPhase = room.settings.silentNight && ['night', 'dawn'].includes(room.phase);
  if (isMod || (!ghost && !quietPhase)) write.push('all');
  if (p.role === 'vampire' || isMod) {
    read.push('vampire');
    if (p.role === 'vampire' && !p.isDead) write.push('vampire');
  }
  // Son kurşununu bekleyen avcı ölüdür ama Ölüler kanalını atışını yapana kadar göremez
  const hunterWaiting = room.pendingHunter === pid || room.hunter?.pid === pid;
  if ((ghost && !hunterWaiting) || isMod) {
    read.push('dead');
    if (ghost) write.push('dead');
  }
  return { read, write };
}

function chatDeniedReason(room, pid, channel) {
  const p = room.players[pid];
  const ghost = p.isDead || p.role === 'spectator' || p.left;
  if (channel === 'all') {
    if (ghost) return 'Ölüler ve izleyiciler genel sohbete yazamaz; Ölüler kanalını kullan.';
    return 'Gece köy uyuyor; genel sohbet sabah açılacak.';
  }
  if (channel === 'vampire') return p.role === 'vampire' ? 'Öldüğün için vampir kanalına artık yazamazsın.' : 'Bu kanal sadece vampirlere açık.';
  return 'Ölüler kanalı yalnızca ölülere ve izleyicilere açık.';
}

function pushChat(room, channel, message) {
  const list = room.chat[channel];
  list.push(message);
  if (list.length > CHAT_LIMIT) list.splice(0, list.length - CHAT_LIMIT);
  Object.keys(room.players).forEach((pid) => {
    if (chatAccess(room, pid).read.includes(channel)) emitTo(room, pid, 'chat-message', message);
  });
}

// Cümle oyuncu adıyla başlasa bile ilk harf büyük yazılır ("gizli sekme öldü" → "Gizli sekme öldü")
const capFirst = (text) => (typeof text === 'string' && text ? text.charAt(0).toLocaleUpperCase('tr') + text.slice(1) : text);

function pushHistory(room, entry) {
  room.history.push({ ...entry, event: capFirst(entry.event) });
}

function systemChat(room, channel, text) {
  pushChat(room, channel, { id: crypto.randomUUID(), channel, from: null, fromName: 'Sistem', text: capFirst(text), ts: Date.now() });
}

function sendChatHistory(room, pid) {
  const { read, write } = chatAccess(room, pid);
  const p = room.players[pid];
  if (p) {
    p.chatReadKey = read.join(',');
    p.chatWriteKey = write.join(',');
  }
  const history = {};
  read.forEach((ch) => { history[ch] = room.chat[ch]; });
  emitTo(room, pid, 'chat-history', { history, write });
}
// Okuma izni değişen oyuncuya geçmiş, sadece yazma izni değişene küçük bir bildirim gider
function emitChatAccess(room, { reset = false } = {}) {
  Object.entries(room.players).forEach(([pid, p]) => {
    if (!p.connected) return;
    const { read, write } = chatAccess(room, pid);
    const readKey = read.join(',');
    const writeKey = write.join(',');
    if (reset || p.chatReadKey !== readKey) {
      p.chatReadKey = readKey;
      p.chatWriteKey = writeKey;
      sendChatHistory(room, pid);
    } else if (p.chatWriteKey !== writeKey) {
      p.chatWriteKey = writeKey;
      emitTo(room, pid, 'chat-access', write);
    }
  });
}

// ---------------------------------------------------------------------------
// Faz motoru
// ---------------------------------------------------------------------------
function clearTimers(room) {
  if (room.timerInterval) clearInterval(room.timerInterval);
  if (room.gapTimer) clearTimeout(room.gapTimer);
  if (room.autoTimer) clearTimeout(room.autoTimer);
  room.timerInterval = null;
  room.gapTimer = null;
  room.autoTimer = null;
  // Oy paketleri burada silinmez: endPhase onları aşama kapanmadan gönderir
}

function runTicker(room) {
  if (room.timerInterval) clearInterval(room.timerInterval);
  room.timerInterval = setInterval(() => {
    room.timeLeft -= 1;
    io.to(room.id).emit('timer-tick', Math.max(0, room.timeLeft));
    if (room.timeLeft <= 0) {
      clearTimers(room);
      endPhase(room);
    }
  }, TICK_MS);
}

function durationFor(room, phase) {
  const s = room.settings;
  switch (phase) {
    case 'night': return s.nightDuration;
    case 'dawn': return s.dawnDuration;
    case 'day': return s.dayDuration;
    case 'revote': return Math.max(15, s.verdictDuration);
    case 'defense': return s.defenseDuration;
    case 'verdict': return s.verdictDuration;
    case 'hunter': return s.hunterDuration;
    default: return 10;
  }
}

// ---------------------------------------------------------------------------
// Vampir değişimi: oyunun bir gecesinde vampirlik rastgele başka birine geçebilir
// ---------------------------------------------------------------------------
// Oyun kişi sayısına göre kaç tur sürebilir; değişim 2. tur ile bu tur arasında bir gece olur
function planVampireSwap(room, playerCount, vampireCount) {
  room.swapPlan = null;
  if (!room.settings.vampireSwap || Math.random() >= VAMPIRE_SWAP_CHANCE) return;
  const lastRound = Math.max(2, Math.floor((playerCount - 2 * vampireCount + 1) / 2));
  room.swapPlan = { round: 2 + Math.floor(Math.random() * (lastRound - 1)), done: false };
}

// Rol özel durumu rolle birlikte el değiştirir (şifacının "dün korudu" kaydı gibi)
const ROLE_STATE_KEYS = { healer: ['lastHealTarget', 'selfHealUsed'], elder: ['elderShieldUsed'] };

function performVampireSwap(room) {
  const plan = room.swapPlan;
  if (!plan || plan.done || room.round !== plan.round) return;
  plan.done = true;
  const vampires = aliveVampireIds(room);
  // Deli kendi başına oynar; vampirliği o almaz
  const candidates = aliveIds(room).filter((id) => room.players[id].role !== 'vampire' && room.players[id].role !== 'jester');
  if (!vampires.length || !candidates.length) return;
  const fromId = pickRandom(vampires);
  const toId = pickRandom(candidates);
  const from = room.players[fromId];
  const to = room.players[toId];
  const newRole = to.role;
  (ROLE_STATE_KEYS[newRole] || []).forEach((key) => { from[key] = to[key]; to[key] = key === 'lastHealTarget' ? null : false; });
  from.role = newRole;
  to.role = 'vampire';
  from.wasVampire = true;
  from.swapBlockedRound = room.round;
  room.vampireLog.push({ round: room.round, from: from.userName, to: to.userName, fromRole: newRole });
  room.swapAnnouncePending = true;
  if (room.currentRoundData) room.currentRoundData.vampireSwap = true;
  console.log(`[Room ${room.id}] vampir değişimi: ${from.userName} -> ${to.userName}`);

  emitTo(room, toId, 'vampire-swap', { type: 'gained', round: room.round });
  emitTo(room, fromId, 'vampire-swap', { type: 'lost', newRole, round: room.round });
  if (room.moderator) emitTo(room, room.moderator, 'vampire-swap', { type: 'moderator', from: from.userName, to: to.userName, newRole });
  emitPrivateStates(room);
  if (vampireIds(room).length > 1) {
    systemChat(room, 'vampire', 'Takımınızda değişiklik var: içinizden biri vampirliğini kaybetti, yerine yeni bir vampir katıldı. Kırmızı rozetlere bakın.');
  } else {
    systemChat(room, 'vampire', 'Vampirlik bu gece sana geçti. Kurbanını seç.');
  }
}

function startPhase(room, phase) {
  if (room.state !== 'playing') return;
  clearTimers(room);
  room.phase = phase;
  room.phaseOpen = true;
  room.paused = false;
  room.actions = freshActions();
  room.timeLeft = durationFor(room, phase);
  if (phase === 'night') performVampireSwap(room);
  // Sabah uyanınca herkes vampirin değiştiğini öğrenir (kimin olduğu söylenmez)
  let swapped = false;
  if (phase === 'day' && room.swapAnnouncePending) {
    room.swapAnnouncePending = false;
    swapped = true;
    pushHistory(room, { round: room.round, phase: 'night', event: 'Gece vampirlik el değiştirdi! Vampirlerden biri gücünü başka birine devretti.', flavor: '' });
    systemChat(room, 'all', '🔄 Gece vampirlik el değiştirdi! Vampirlerden biri gücünü başka birine devretti; artık vampir başka biri.');
  }
  io.to(room.id).emit('votes-cleared');
  io.to(room.id).emit('phase-changed', phase, {
    timeLeft: room.timeLeft,
    trial: publicTrial(room),
    hunter: room.hunter ? room.hunter.pid : null,
    round: room.round,
    swapped,
  });
  emitChatAccess(room);
  runTicker(room);
}

function goTo(room, phase) {
  clearTimers(room);
  // Biri öldüyse ölüm sahnesi bitene kadar beklenir; kimse ekrana basıp erken geçemez
  let gap = room.fastNext ? FAST_GAP_MS : PHASE_GAP_MS;
  if (room.deathGapMs) gap = Math.max(gap, room.deathGapMs);
  room.deathGapMs = 0;
  room.fastNext = false;
  room.gapTimer = setTimeout(() => startPhase(room, phase), gap);
}

// Herkes eylemini yaptıysa aşamayı tam "seconds" saniye sonra bitirir ve sonraki aşamaya kısa arayla geçer
function shortenTimer(room, seconds = AUTO_ADVANCE_SECONDS) {
  if (room.paused || !room.timerInterval || room.timeLeft <= seconds) return;
  clearInterval(room.timerInterval);
  room.timerInterval = null;
  room.timeLeft = seconds;
  room.fastNext = true;
  io.to(room.id).emit('timer-tick', room.timeLeft);
  room.gapTimer = setTimeout(() => {
    room.gapTimer = null;
    room.timeLeft = 0;
    io.to(room.id).emit('timer-tick', 0);
    endPhase(room);
  }, seconds * TICK_MS);
}

// Herkes eylemini yapınca çağrılır. Yan yana modunda süre ekranda değişmez; aşama 0-20 sn arası
// rastgele bir anda biter ki masadakiler kimin telefonla eylem yaptığını çıkaramasın.
function autoAdvance(room) {
  if (room.paused || !room.timerInterval) return;
  if (!room.settings.inPersonMode) {
    shortenTimer(room);
    return;
  }
  // Yan yana modunda gece, vampir seçim yapsa da süre dolana kadar sürer (diğer aşamalar gibi)
  if (room.phase === 'night') return;
  if (room.autoTimer) return;
  const delay = Math.floor(Math.random() * (IN_PERSON_MAX_DELAY + 1));
  if (delay >= room.timeLeft) return; // süre zaten daha önce dolacak
  room.autoTimer = setTimeout(() => {
    room.autoTimer = null;
    if (room.paused || !room.phaseOpen) return;
    clearTimers(room);
    endPhase(room);
  }, delay * TICK_MS);
}

// İlk gece barışı: oyunu uzatmak için 1. gece kimse öldürülemez
const isPeacefulNight = (room) => !!room.settings.peacefulFirstNight && room.round === 1;
const isActionBlocked = (room, p) => !!p && p.swapBlockedRound === room.round;

// Bu aşamada herkes yapması gerekeni yaptı mı?
function readyToAdvance(room) {
  const a = room.actions;
  switch (room.phase) {
    case 'night': {
      const vampires = isPeacefulNight(room) ? [] : aliveVampireIds(room);
      const allVoted = vampires.every((id) => a.votes[id]);
      const agreed = vampires.length === 0 || new Set(vampires.map((id) => a.votes[id])).size === 1;
      const seer = findAliveRole(room, 'seer');
      const seerReady = !seer || isActionBlocked(room, seer[1]) || !!a.seer;
      return allVoted && agreed && seerReady;
    }
    case 'dawn': return !!a.heal;
    case 'verdict': return aliveIds(room).filter((id) => id !== room.trial?.accused).every((id) => id in a.verdict);
    case 'hunter': return !!a.hunterShot;
    default: return false;
  }
}

function setPaused(room, paused) {
  if (room.state !== 'playing' || !room.phaseOpen || room.paused === paused) return;
  room.paused = paused;
  if (paused) {
    if (room.timerInterval) clearInterval(room.timerInterval);
    room.timerInterval = null;
    if (room.autoTimer) clearTimeout(room.autoTimer);
    room.autoTimer = null;
  } else {
    runTicker(room);
  }
  io.to(room.id).emit('pause-changed', paused, room.timeLeft);
  if (!paused && readyToAdvance(room)) autoAdvance(room);
  emitRoomInfo(room);
}

function endPhase(room) {
  if (room.state !== 'playing') return;
  // Bekleyen oy paketleri aşama kapanmadan gönderilir
  if (room.voteTimer) { clearTimeout(room.voteTimer); room.voteTimer = null; sendVotes(room); }
  if (room.verdictTimer) { clearTimeout(room.verdictTimer); room.verdictTimer = null; sendVerdict(room); }
  // Sonuç hesaplanırken ve faz geçişinde gelen eylemler kaybolmasın diye reddedilir
  room.phaseOpen = false;
  io.to(room.id).emit('phase-ended', room.phase);
  switch (room.phase) {
    case 'night':
      resolveNight(room);
      // Şifacı ölmüşse ve roller açıksa şafağı boşuna bekletmeyiz (gizli rollerde bilgi sızmasın diye bekletilir)
      if (room.settings.healerEnabled && (findAliveRole(room, 'healer') || !room.settings.revealRoles)) return goTo(room, 'dawn');
      return resolveDawn(room);
    case 'dawn':
      return resolveDawn(room);
    case 'day':
    case 'revote':
      return resolveDay(room);
    case 'defense':
      // Sanık savunma sırasında oyunu terk ettiyse karar oylaması yapılmaz
      if (room.trial?.accused && !isAlive(room.players[room.trial.accused])) return resolveVerdict(room);
      return goTo(room, 'verdict');
    case 'verdict':
      return resolveVerdict(room);
    case 'hunter':
      return resolveHunter(room);
    default:
      return undefined;
  }
}

function killPlayer(room, pid, cause, flavor = '', method = null) {
  const p = room.players[pid];
  if (!p || p.isDead) return;
  p.isDead = true;
  p.deathCause = cause;
  p.deathRound = room.round;
  const reveal = room.settings.revealRoles;
  const events = {
    night: `${p.userName} vampirler tarafından parçalandı.`,
    day: `${p.userName} kasaba halkı tarafından idam edildi.`,
    hunter: `${p.userName} avcının son kurşunuyla vuruldu.`,
    left: `${p.userName} oyunu terk etti.`,
  };
  pushHistory(room, { round: room.round, phase: cause, event: events[cause] || `${p.userName} öldü.`, flavor });
  // Ölüm sahnesi herkeste aynı süre ve aynı sesle oynar; sonraki aşama sahne bitince başlar
  const scene = { duration: 0, sound: null };
  if (cause !== 'left') {
    scene.duration = DEATH_SCENE_MS + (p.will ? DEATH_WILL_EXTRA_MS : 0);
    scene.sound = Math.floor(Math.random() * DEATH_SOUND_COUNT);
    room.deathGapMs = Math.max(room.deathGapMs || 0, scene.duration);
  }
  // Avcı, atışını yapana kadar Ölüler kanalını göremez (diğer ölüler vampiri söyleyebilir)
  if (p.role === 'hunter' && cause !== 'left') room.pendingHunter = pid;
  io.to(room.id).emit('player-killed', pid, cause, flavor, reveal ? p.role : null, p.will || '', method, scene);
  emitPrivateState(room, pid);
  sendChatHistory(room, pid);
}

function checkWinner(room) {
  const alive = aliveIds(room);
  const vampires = alive.filter((id) => room.players[id].role === 'vampire').length;
  const others = alive.length - vampires;
  if (vampires === 0) return 'villagers';
  // Vampirler sayıca üstün olunca ya da 1'e 1 kalınca kazanır; eşitlikte (2-2 gibi) oyun sürer
  if (vampires > others || (vampires === 1 && others === 1)) return 'vampires';
  return null;
}

// Ölümlerden sonra: avcı, kazanan kontrolü, sonraki faz
function afterDeaths(room, nextPhase) {
  if (room.state !== 'playing') return;
  emitRoomInfo(room);
  emitPrivateStates(room);
  const winner = checkWinner(room);
  if (winner === 'villagers') return finishGame(room, winner);
  if (room.pendingHunter) {
    const hunterId = room.pendingHunter;
    room.pendingHunter = null;
    room.hunter = { pid: hunterId, next: nextPhase };
    return goTo(room, 'hunter');
  }
  if (winner) return finishGame(room, winner);
  return goTo(room, nextPhase);
}

function pluralityTarget(votes) {
  const counts = voteCounts(votes);
  let max = 0;
  let top = [];
  Object.entries(counts).forEach(([target, count]) => {
    if (count > max) { max = count; top = [target]; } else if (count === max) top.push(target);
  });
  return { top, max, counts };
}

function resolveNight(room) {
  if (isPeacefulNight(room)) room.actions.votes = {};
  const { top } = pluralityTarget(room.actions.votes);
  const valid = top.filter((id) => isAlive(room.players[id]) && room.players[id].role !== 'vampire');
  // Vampirler farklı kişilerde berabere kalırsa kimse ölmez: takım anlaşmak zorunda
  room.pendingKill = valid.length === 1 ? valid[0] : null;
  room.pendingKillers = room.pendingKill
    ? Object.entries(room.actions.votes).filter(([, t]) => t === room.pendingKill).map(([v]) => nameOf(room, v))
    : [];
  if (valid.length > 1) {
    systemChat(room, 'vampire', `Oylar eşit kaldı (${valid.map((id) => nameOf(room, id)).join(', ')}); bu gece kimse ölmedi. Bir dahaki gece aynı kişiyi seçin.`);
  } else if (!room.pendingKill && isPeacefulNight(room)) {
    systemChat(room, 'vampire', 'İlk gece barışı: bu gece kimse öldürülemez. Takımınızı tanıyın, yarın gece avlanırsınız.');
  } else if (!room.pendingKill) {
    systemChat(room, 'vampire', 'Bu gece kimse hedef seçilmedi; gece kansız geçti.');
  } else {
    systemChat(room, 'vampire', `Bu gecenin hedefi: ${nameOf(room, room.pendingKill)}.`);
  }

  const seerEntry = findAliveRole(room, 'seer');
  if (seerEntry && room.actions.seer && room.players[room.actions.seer]) {
    const [seerId, seer] = seerEntry;
    const target = room.players[room.actions.seer];
    const result = { round: room.round, targetId: room.actions.seer, name: target.userName, isVampire: target.role === 'vampire' };
    seer.seerResults = [...(seer.seerResults || []), result];
    emitTo(room, seerId, 'seer-result', result);
  }
  room.actions.votes = {};
}

function resolveDawn(room) {
  const healerEntry = findAliveRole(room, 'healer');
  const heal = healerEntry ? room.actions.heal : null;
  if (healerEntry) {
    const [healerId, healer] = healerEntry;
    healer.lastHealTarget = heal || null;
    if (heal && heal === healerId) healer.selfHealUsed = true;
  }
  const target = room.pendingKill;
  room.pendingKill = null;
  const rd = room.currentRoundData;
  if (target && room.players[target]) {
    rd.nightVictim = room.players[target].userName;
    rd.nightKillFlavor = room.nightFlavor || '';
    const victim = room.players[target];
    if (heal !== target && victim.role === 'elder' && !victim.elderShieldUsed) {
      victim.elderShieldUsed = true;
      rd.elderSurvived = true;
      rd.nightVictim = null;
      pushHistory(room, { round: room.round, phase: 'night', event: 'Vampirler saldırdı ama kurban saldırıdan sağ çıktı!', flavor: '' });
      io.to(room.id).emit('player-saved');
      emitTo(room, target, 'elder-survived');
    } else if (heal === target) {
      rd.healed = true;
      rd.savedName = room.players[target].userName;
      pushHistory(room, { round: room.round, phase: 'night', event: 'Vampirler saldırdı ama Şifacı kurbanı son anda kurtardı!', flavor: '' });
      io.to(room.id).emit('player-saved');
      rd.nightVictim = null;
    } else {
      rd.nightVictimRole = room.players[target].role;
      const killers = room.settings.ghostsSeeAll ? (room.pendingKillers || []) : [];
      if (room.players[target].role === 'hunter') {
        // Avcı son kurşununu atmadan kendisini kimin öldürdüğünü öğrenmemeli: atıştan sonra söylenir
        room.players[target].killedBy = [];
        room.players[target].hiddenKillers = killers;
      } else {
        room.players[target].killedBy = killers;
        if (room.settings.ghostsSeeAll) emitTo(room, target, 'killed-by', killers);
      }
      // Vampir öldürme şekli seçmediyse animasyon rastgele seçilir
      const method = KILL_METHODS[room.nightMethod] ? room.nightMethod : pickRandom(Object.keys(KILL_METHODS));
      const flavor = room.nightFlavor || KILL_METHODS[method];
      rd.nightKillMethod = method;
      rd.nightKillFlavor = flavor;
      killPlayer(room, target, 'night', flavor, method);
    }
  }
  room.nightFlavor = null;
  room.nightMethod = null;
  io.to(room.id).emit('current-round-updated', roomCurrentRound(room));
  afterDeaths(room, 'day');
}

function recordDayVotes(room) {
  const translated = {};
  Object.entries(room.actions.votes).forEach(([voter, target]) => {
    if (room.players[voter] && room.players[target]) translated[room.players[voter].userName] = room.players[target].userName;
  });
  room.currentRoundData.dayVotes = translated;
}

function endRound(room) {
  room.roundsData.push({ ...room.currentRoundData });
  room.round += 1;
  room.currentRoundData = freshRound(room.round);
  // Tarihçenin tamamı yerine sadece kapanan tur gönderilir
  const closed = roomRounds(room);
  io.to(room.id).emit('round-upsert', closed[closed.length - 1]);
  io.to(room.id).emit('current-round-updated', roomCurrentRound(room));
}

function resolveDay(room) {
  recordDayVotes(room);
  const { top } = pluralityTarget(room.actions.votes);
  const candidates = top.filter((id) => isAlive(room.players[id]));
  const wasRevote = room.phase === 'revote';

  if (candidates.length === 0) {
    room.currentRoundData.isTie = false;
    room.trial = null;
    endRound(room);
    return afterDeaths(room, 'night');
  }
  if (candidates.length > 1) {
    if (!wasRevote) {
      room.currentRoundData.firstVotes = { ...room.currentRoundData.dayVotes };
      room.trial = { candidates, revote: true };
      systemChat(room, 'all', `Oylar eşit: ${candidates.map((id) => nameOf(room, id)).join(', ')}. Sadece bu adaylar arasında yeniden oylama yapılacak.`);
      return goTo(room, 'revote');
    }
    room.currentRoundData.isTie = true;
    room.trial = null;
    endRound(room);
    return afterDeaths(room, 'night');
  }

  const accused = candidates[0];
  if (room.settings.trialEnabled) {
    room.trial = { accused, candidates: [accused] };
    return goTo(room, 'defense');
  }
  room.trial = null;
  return executePlayer(room, accused);
}

function resolveVerdict(room) {
  const accused = room.trial?.accused;
  const values = Object.values(room.actions.verdict);
  const guilty = values.filter(Boolean).length;
  const innocent = values.length - guilty;
  const verdicts = Object.entries(room.actions.verdict);
  // Sanık ancak "Bırakılsın" diyenler çoğunluktaysa kurtulur. Kimse oy vermezse ya da oylar eşitse asılır.
  const accusedLeft = !!accused && !isAlive(room.players[accused]);
  const executed = !!accused && !accusedLeft && guilty >= innocent;
  room.currentRoundData.trial = {
    accused: nameOf(room, accused),
    guilty,
    innocent,
    executed,
    left: accusedLeft,
    noVotes: values.length === 0,
    guiltyVoters: verdicts.filter(([, v]) => v).map(([id]) => nameOf(room, id)),
    innocentVoters: verdicts.filter(([, v]) => !v).map(([id]) => nameOf(room, id)),
  };
  room.trial = null;
  // Karar sonucu herkese sayılarıyla duyurulur (kaç kişi asılsın / bırakılsın dedi)
  io.to(room.id).emit('verdict-result', { accusedId: accused, name: nameOf(room, accused), guilty, innocent, executed, left: accusedLeft, noVotes: values.length === 0 });
  if (executed) return executePlayer(room, accused);
  pushHistory(room, {
    round: room.round,
    phase: 'day',
    event: accusedLeft
      ? `${nameOf(room, accused)} yargılanırken oyunu terk etti.`
      : `${nameOf(room, accused)} savunmasını yaptı ve halk onu bıraktı (${guilty} asılsın / ${innocent} bırakılsın).`,
    flavor: '',
  });
  endRound(room);
  return afterDeaths(room, 'night');
}

function executePlayer(room, pid) {
  const p = room.players[pid];
  room.currentRoundData.dayVictim = p.userName;
  room.currentRoundData.dayVictimRole = p.role;
  killPlayer(room, pid, 'day');
  if (p.role === 'jester') {
    endRound(room);
    return finishGame(room, 'jester', { jesterId: pid });
  }
  endRound(room);
  return afterDeaths(room, 'night');
}

// Avcının atışından sonra (ayar açıksa) onu öldüren vampirler kendisine söylenir
function revealHunterKillers(room, pid) {
  const hp = room.players[pid];
  if (!hp || !hp.hiddenKillers) return;
  hp.killedBy = hp.hiddenKillers;
  hp.hiddenKillers = null;
  if (hp.killedBy.length) emitTo(room, pid, 'killers-revealed', hp.killedBy);
  emitPrivateState(room, pid);
}

function resolveHunter(room) {
  const info = room.hunter;
  room.hunter = null;
  if (!info) return goTo(room, 'night');
  revealHunterKillers(room, info.pid);
  const shot = room.actions.hunterShot;
  if (shot && isAlive(room.players[shot])) {
    // Gündüz idamından sonra tur zaten kapanmıştır; atış o tura yazılır
    const rd = info.next === 'night' && room.roundsData.length
      ? room.roundsData[room.roundsData.length - 1]
      : room.currentRoundData;
    rd.hunterShot = room.players[shot].userName;
    rd.hunterShotRole = room.players[shot].role;
    // Deli avcı tarafından vurulursa kazanamaz; sadece idamla kazanır
    killPlayer(room, shot, 'hunter', 'Avcının son kurşunu');
    if (rd === room.currentRoundData) io.to(room.id).emit('current-round-updated', roomCurrentRound(room));
    else io.to(room.id).emit('round-upsert', publicRounds([rd], room.state === 'finished', room.settings.revealRoles, showVotersOn(room))[0]);
  }
  return afterDeaths(room, info.next);
}

// Oyun sonu ekranı için herkesin rolü, nasıl öldüğü ve puanı
function buildRolesMap(room, gains = {}) {
  const rolesMap = {};
  entries(room).forEach(([id, p]) => {
    rolesMap[id] = {
      userName: p.userName,
      role: p.role,
      isDead: !!p.isDead,
      left: !!p.left,
      score: scoreOf(room, p.userName),
      gain: gains[id] || 0,
      deathCause: p.isDead && isParticipantRole(p.role) ? (p.deathCause || null) : null,
      deathRound: p.isDead ? (p.deathRound || null) : null,
      wasVampire: !!p.wasVampire,
    };
  });
  return rolesMap;
}

function finishGame(room, winner, options = {}) {
  if (room.state !== 'playing') return false;
  const { awardScores = true, forced = false, jesterId = null } = options;
  clearTimers(room);
  room.deathGapMs = 0;
  room.swapAnnouncePending = false;
  room.state = 'finished';
  room.phase = 'finished';
  room.phaseOpen = false;
  room.trial = null;
  room.hunter = null;

  const rd = room.currentRoundData;
  if (rd && (rd.nightVictim || rd.dayVictim || rd.healed || rd.hunterShot || rd.left.length || Object.keys(rd.dayVotes).length)) {
    const last = room.roundsData[room.roundsData.length - 1];
    if (!last || last.round !== rd.round) room.roundsData.push({ ...rd });
  }

  const aliveVampires = aliveVampireIds(room).length;
  const gains = {};
  if (awardScores) {
    entries(room).forEach(([id, p]) => {
      let gain = 0;
      if (winner === 'villagers' && TOWN_ROLES.includes(p.role) && !p.left) gain = 1 + (p.isDead ? 0 : 1);
      if (winner === 'vampires' && p.role === 'vampire' && !p.left) gain = 2 + (!p.isDead && aliveVampires === 1 ? 1 : 0);
      if (winner === 'jester' && id === jesterId) gain = 3;
      if (gain) {
        addScore(room, p.userName, gain);
        gains[id] = gain;
      }
    });
  }

  if (!forced) {
    entries(room).forEach(([id, p]) => {
      if (!isParticipantRole(p.role)) return;
      const before = statsOf(room, p.userName);
      const won = (winner === 'villagers' && TOWN_ROLES.includes(p.role))
        || (winner === 'vampires' && p.role === 'vampire')
        || (winner === 'jester' && id === jesterId);
      room.statsBook[scoreKey(p.userName)] = {
        games: before.games + 1,
        wins: before.wins + (won && !p.left ? 1 : 0),
        lastGain: gains[id] || 0,
      };
      room.scoreNames[scoreKey(p.userName)] = p.userName;
    });
  }

  const rolesMap = buildRolesMap(room, gains);
  room.lastResult = { winner, forced, jesterId };

  // Bitiş puanı: hedefe ilk ulaşan (en yüksek puanlı) maçı kazanır
  let champions = [];
  if (room.settings.winScore > 0 && !forced) {
    const reached = Object.entries(room.scoreBook).filter(([, sc]) => sc >= room.settings.winScore);
    if (reached.length) {
      const top = Math.max(...reached.map(([, sc]) => sc));
      champions = reached.filter(([, sc]) => sc === top).map(([key, score]) => ({ name: room.scoreNames[key] || key, score }));
      room.matchOver = true;
    }
  }

  const rounds = room.roundsData.map((r) => (showVotersOn(room) ? { ...r } : hideVoters(r)));
  room.gamesHistory.push({
    gameNumber: room.gameNumber,
    winner,
    forced,
    rounds,
    swaps: room.vampireLog.map((s) => ({ ...s })),
    players: Object.values(rolesMap).filter((p) => isParticipantRole(p.role)).map((p) => ({ userName: p.userName, role: p.role, isDead: p.isDead, gain: p.gain, wasVampire: p.wasVampire })),
  });
  io.to(room.id).emit('games-history-updated', room.gamesHistory);
  console.log(`[Room ${room.id}] GAME OVER - Winner: ${winner}${forced ? ' (forced)' : ''}`);
  io.to(room.id).emit('game-over', { winner, playersDetails: rolesMap, forced, jesterId, champions, winScore: room.settings.winScore, swaps: room.vampireLog });
  emitScoreSnapshot(room);
  emitRoomInfo(room);
  emitPrivateStates(room);
  emitChatAccess(room);
  return true;
}

// ---------------------------------------------------------------------------
// Rol dağıtımı
// ---------------------------------------------------------------------------
function enabledSpecials(room) {
  return SPECIAL_ROLES.filter(([, key]) => room.settings[key]).map(([role]) => role);
}

function allowedManualRoles(room) {
  return ['vampire', ...enabledSpecials(room)];
}

function validateStart(room) {
  const ids = lobbyParticipantIds(room);
  const offline = ids.filter((id) => !room.players[id].connected);
  if (offline.length) return { error: `${offline.map((id) => nameOf(room, id)).join(', ')} yeniden bağlanıyor. Birkaç saniye bekleyip tekrar başlat.` };
  if (room.moderator && !room.players[room.moderator]?.connected) return { error: 'Moderatör yeniden bağlanıyor. Birkaç saniye bekleyip tekrar başlat.' };
  const n = ids.length;
  if (n < MIN_PLAYERS) return { error: `Oyunu başlatmak için en az ${MIN_PLAYERS} oyuncu gerekli. Şu an ${n} oyuncu var; arkadaşlarına oda kodunu gönder.` };
  const vCount = Math.min(room.settings.vampireCount, maxVampires(n));
  const specials = enabledSpecials(room);
  if (vCount + specials.length > n) {
    return { error: `${vCount} vampir ve ${specials.length} özel rol için en az ${vCount + specials.length} oyuncu gerekli. Bazı özel rolleri kapat ya da oyuncu bekle.` };
  }
  if (room.moderator) {
    const counts = {};
    Object.entries(room.customRolesMap).forEach(([id, role]) => {
      if (ids.includes(id)) counts[role] = (counts[role] || 0) + 1;
    });
    if ((counts.vampire || 0) !== vCount) return { error: `Rolleri tamamla: ${vCount} vampir seçmelisin (şu an ${counts.vampire || 0}).` };
    const missing = specials.filter((role) => (counts[role] || 0) !== 1);
    if (missing.length) return { error: `Rolleri tamamla: açık olan her özel rol için 1 kişi seç. Eksik: ${missing.map(roleLabel).join(', ')}.` };
  }
  return { ids, vCount, specials };
}

function roleLabel(role) {
  return { vampire: 'Vampir', healer: 'Şifacı', seer: 'Kahin', hunter: 'Avcı', jester: 'Deli', elder: 'Yaşlı Köylü', villager: 'Köylü' }[role] || role;
}

function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Ağırlıklı, tekrarsız seçim
function weightedPick(ids, count, weightOf) {
  const pool = [...ids];
  const picked = [];
  while (picked.length < count && pool.length) {
    const weights = pool.map(weightOf);
    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    let index = 0;
    for (; index < pool.length - 1; index += 1) {
      r -= weights[index];
      if (r <= 0) break;
    }
    picked.push(pool.splice(index, 1)[0]);
  }
  return picked;
}

// Vampir hep aynı kişilere düşmesin: daha önce vampir olanların şansı azalır,
// bir önceki oyunun vampiri (yeterli aday varsa) neredeyse hiç seçilmez.
function vampireWeight(room, id) {
  const rec = room.vampireBook[scoreKey(nameOf(room, id))] || { count: 0, lastGame: 0 };
  let weight = 1 / (1 + rec.count) ** 2;
  if (rec.lastGame && rec.lastGame === room.gameNumber - 1) weight *= 0.03;
  else if (rec.lastGame && rec.lastGame === room.gameNumber - 2) weight *= 0.35;
  return weight;
}

function recordVampires(room) {
  vampireIds(room).forEach((id) => {
    const key = scoreKey(nameOf(room, id));
    const rec = room.vampireBook[key] || { count: 0, lastGame: 0 };
    room.vampireBook[key] = { count: rec.count + 1, lastGame: room.gameNumber };
  });
}

function assignRoles(room, ids, vCount, specials) {
  if (room.moderator) {
    ids.forEach((id) => { room.players[id].role = room.customRolesMap[id] || 'villager'; });
  } else {
    const vampires = weightedPick(ids, vCount, (id) => vampireWeight(room, id));
    const rest = shuffle(ids.filter((id) => !vampires.includes(id)));
    vampires.forEach((id) => { room.players[id].role = 'vampire'; });
    rest.forEach((id, index) => { room.players[id].role = specials[index] || 'villager'; });
  }
  recordVampires(room);
}

// ---------------------------------------------------------------------------
// Bağlantı yönetimi
// ---------------------------------------------------------------------------
function deleteRoom(room) {
  clearTimers(room);
  if (room.voteTimer) clearTimeout(room.voteTimer);
  if (room.verdictTimer) clearTimeout(room.verdictTimer);
  if (room.roomInfoTimer) clearTimeout(room.roomInfoTimer);
  Object.values(room.players).forEach((p) => p.disconnectTimer && clearTimeout(p.disconnectTimer));
  markGrantsUsed(room);
  delete rooms[room.id];
}

function transferControl(room) {
  const next = entries(room).find(([id, p]) => p.connected && !p.left && p.role !== 'spectator' && id !== room.moderator)
    || entries(room).find(([, p]) => p.connected && !p.left);
  room.admin = next ? next[0] : null;
  io.to(room.id).emit('admin-changed', room.admin, room.admin ? nameOf(room, room.admin) : null);
}

function renamePlayer(room, oldId, newId) {
  if (oldId === newId) return;
  const swap = (v) => (v === oldId ? newId : v);
  room.players[newId] = room.players[oldId];
  delete room.players[oldId];
  room.admin = swap(room.admin);
  room.moderator = swap(room.moderator);
  room.pendingKill = swap(room.pendingKill);
  room.pendingHunter = swap(room.pendingHunter);
  if (room.customRolesMap[oldId]) {
    room.customRolesMap[newId] = room.customRolesMap[oldId];
    delete room.customRolesMap[oldId];
  }
  const a = room.actions;
  const votes = {};
  Object.entries(a.votes).forEach(([voter, target]) => { votes[swap(voter)] = swap(target); });
  a.votes = votes;
  const verdict = {};
  Object.entries(a.verdict).forEach(([voter, value]) => { verdict[swap(voter)] = value; });
  a.verdict = verdict;
  a.seer = swap(a.seer);
  a.heal = swap(a.heal);
  a.hunterShot = swap(a.hunterShot);
  if (room.trial) {
    room.trial.accused = swap(room.trial.accused);
    room.trial.candidates = (room.trial.candidates || []).map(swap);
  }
  if (room.hunter) room.hunter.pid = swap(room.hunter.pid);
  Object.values(room.players).forEach((p) => {
    p.lastHealTarget = swap(p.lastHealTarget);
    if (p.seerResults) p.seerResults = p.seerResults.map((r) => ({ ...r, targetId: swap(r.targetId) }));
  });
  io.to(room.id).emit('player-renamed', oldId, newId);
}

function handleAbandon(roomId, pid) {
  const room = rooms[roomId];
  if (!room) return;
  const p = room.players[pid];
  if (!p || p.connected) return;
  p.disconnectTimer = null;

  if (room.state === 'playing') {
    p.left = true;
    if (pid === room.moderator) room.moderator = null;
    if (!p.isDead && p.role !== 'spectator' && p.role !== 'moderator') {
      delete room.actions.votes[pid];
      delete room.actions.verdict[pid];
      if (room.currentRoundData) room.currentRoundData.left.push(p.userName);
      killPlayer(room, pid, 'left', 'Oyunu terk etti');
      const winner = checkWinner(room);
      if (winner) {
        finishGame(room, winner);
      } else if (room.phaseOpen && !room.paused) {
        const leftAccused = room.trial?.accused === pid && ['defense', 'verdict'].includes(room.phase);
        const leftHunter = room.hunter && room.hunter.pid === pid;
        // Avcı ya da sanık çıktıysa aşama hemen biter; kalanların hepsi eylemini yaptıysa beklenmez
        if (leftHunter || leftAccused) shortenTimer(room, 1);
        else if (readyToAdvance(room)) autoAdvance(room);
      }
    }
  } else {
    delete room.players[pid];
    delete room.customRolesMap[pid];
    if (pid === room.moderator) {
      room.moderator = null;
      room.settings.modEnabled = false;
      room.customRolesMap = {};
    }
  }

  if (room.admin === pid || !room.players[room.admin] || !room.players[room.admin]?.connected) transferControl(room);
  if (!Object.values(room.players).some((q) => q.connected)) return deleteRoom(room);
  emitRoomInfo(room);
  return undefined;
}

function joinAsPlayer(socket, room, pid, player) {
  socket.join(room.id);
  socket.data.roomId = room.id;
  socket.data.pid = pid;
  // Seçtiği avatar başkasındaysa boştaki bir avatar verilir
  const requested = player.avatar;
  player.avatar = freeAvatar(room, requested, pid);
  room.players[pid] = player;
  socket.emit('join-accepted', { playerId: pid, token: player.token, roomId: room.id, userName: player.userName, avatar: player.avatar, avatarChanged: player.avatar !== requested });
}

function sendFullState(socket, room, pid) {
  socket.emit('room-info', buildRoomInfo(room, { full: true }));
  if (room.scoreTs) socket.emit('score-snapshot', scoreSnapshot(room));
  if (room.state === 'playing') {
    socket.emit('game-started', { phase: room.phase, resume: true });
    socket.emit('phase-changed', room.phase, { timeLeft: room.timeLeft, trial: publicTrial(room), hunter: room.hunter ? room.hunter.pid : null, round: room.round, resume: true });
  }
  if (room.state === 'finished') {
    const result = room.lastResult || {};
    socket.emit('game-over', { winner: result.winner, playersDetails: buildRolesMap(room), forced: !!result.forced, jesterId: result.jesterId || null, resume: true, swaps: room.vampireLog });
  }
  emitPrivateState(room, pid);
  sendChatHistory(room, pid);
  if (pid === room.moderator) socket.emit('custom-roles-updated', room.customRolesMap);
  if (canControl(room, pid)) {
    Object.entries(room.pending).forEach(([socketId, req]) => socket.emit('spectator-request', { socketId, userName: req.userName }));
  }
}

// ---------------------------------------------------------------------------
// Eylemler
// ---------------------------------------------------------------------------
function handleVote(room, pid, me, targetId) {
  if (!room.phaseOpen) return 'Bu aşamanın süresi doldu; sıradaki aşama birazdan başlıyor.';
  const phase = room.phase;
  const target = targetId ? room.players[targetId] : null;
  if (targetId && !target) return 'Bu oyuncu artık odada değil.';

  if (phase === 'day' || phase === 'revote') {
    if (!isAlive(me)) return 'Öldüğün için artık oy veremezsin.';
    if (targetId) {
      if (!isAlive(target)) return 'Sadece hayattaki oyunculara oy verebilirsin.';
      if (targetId === pid) return 'Kendine oy veremezsin.';
      if (phase === 'revote' && !room.trial?.candidates?.includes(targetId)) return 'Yeniden oylamada sadece berabere kalan adaylara oy verebilirsin.';
      room.actions.votes[pid] = targetId;
    } else {
      delete room.actions.votes[pid];
    }
    broadcastVotes(room);
    return null;
  }

  if (phase === 'night') {
    if (!isAlive(me)) return 'Öldüğün için gece eylemi yapamazsın.';
    if (isActionBlocked(room, me)) return 'Vampirliğini bu gece kaybettin; yeni rolünle ilk eylemini bir sonraki gece yapabilirsin.';
    if (me.role === 'vampire') {
      if (isPeacefulNight(room)) return 'İlk gece barışı: bu gece kimse öldürülemez. Takımını tanı, yarın gece avlanırsın.';
      if (!isAlive(target)) return 'Bu oyuncu zaten ölü.';
      if (target.role === 'vampire') return 'O da bir vampir; takım arkadaşına saldıramazsın.';
      room.actions.votes[pid] = targetId;
      broadcastVotes(room);
    } else if (me.role === 'seer') {
      if (targetId === pid) return 'Kendini sorgulayamazsın; rolünü zaten biliyorsun.';
      if (!isAlive(target)) return 'Sadece hayattaki birini sorgulayabilirsin.';
      room.actions.seer = targetId;
    } else {
      return 'Gece senin rolünün bir eylemi yok; sabahı bekle.';
    }
    if (readyToAdvance(room)) autoAdvance(room);
    return null;
  }

  if (phase === 'dawn') {
    if (me.role !== 'healer' || !isAlive(me)) return 'Şafakta sadece Şifacı birini koruyabilir.';
    if (isActionBlocked(room, me)) return 'Vampirliğini bu gece kaybettin; yeni rolünle ilk eylemini bir sonraki gece yapabilirsin.';
    if (!isAlive(target)) return 'Sadece hayattaki birini koruyabilirsin.';
    if (targetId === me.lastHealTarget) return 'Bu kişiyi dün gece korudun; aynı kişiyi üst üste iki gece koruyamazsın.';
    if (targetId === pid && me.selfHealUsed) return 'Kendini bir oyunda yalnızca bir kez koruyabilirsin ve bu hakkını kullandın.';
    room.actions.heal = targetId;
    broadcastVotes(room);
    autoAdvance(room);
    return null;
  }

  if (phase === 'hunter') {
    if (!room.hunter || room.hunter.pid !== pid) return 'Şu an sadece Avcı ateş edebilir.';
    if (!isAlive(target) || targetId === pid) return 'Sadece hayattaki başka bir oyuncuyu vurabilirsin.';
    room.actions.hunterShot = targetId;
    autoAdvance(room);
    return null;
  }

  return phase === 'defense' ? 'Savunma sürerken oy verilmez; birazdan son karar oylaması başlayacak.' : 'Bu aşamada oy verilmiyor.';
}

// ---------------------------------------------------------------------------
// Soket olayları
// ---------------------------------------------------------------------------
io.on('connection', (socket) => {
  const ctx = () => {
    const room = rooms[socket.data.roomId];
    if (!room) return null;
    const pid = socket.data.pid;
    const me = room.players[pid];
    if (!me || me.socketId !== socket.id) return null;
    return { room, pid, me };
  };
  const reject = (msg) => socket.emit('join-rejected', msg);

  // ---- Oda kurma izni ----
  // Açılışta: kapı açık mı, bu cihaz sahibin cihazı mı?
  socket.on('access-hello', (payload) => {
    if (!ACCESS_ENABLED) {
      socket.emit('access-status', { enabled: false, owner: false });
      return;
    }
    const data = readAccessToken(payload?.token);
    const owner = data?.r === 'owner';
    if (owner) becomeOwner(socket);
    socket.emit('access-status', { enabled: true, owner, invalidOwner: !!payload?.token && !owner });
  });

  // Oda kurmak isteyen kişi istek gönderir; istek çevrimiçi olan sahip cihazlarına gider
  socket.on('room-request', (payload) => {
    if (!ACCESS_ENABLED) return;
    const name = cleanText(payload?.name, NAME_MAX_LEN);
    const roomId = cleanText(payload?.room, ROOM_MAX_LEN).toLocaleLowerCase('tr');
    if (!name || !roomId) {
      socket.emit('access-error', 'Oyuncu adını ve oda adını yaz.');
      return;
    }
    if (rooms[roomId]) {
      socket.emit('access-error', ROOM_EXISTS_MSG);
      return;
    }
    dropRoomRequest(socket);
    if ([...roomRequests.values()].some((r) => r.room === roomId)) {
      socket.emit('access-error', 'Bu oda adı için zaten bekleyen bir istek var. Başka bir oda adı seç.');
      return;
    }
    const ip = clientIp(socket);
    if ([...roomRequests.values()].filter((r) => r.ip === ip).length >= ACCESS_PENDING_PER_IP) {
      socket.emit('access-error', 'Bu ağdan çok fazla bekleyen istek var; biraz sonra tekrar dene.');
      return;
    }
    const id = crypto.randomUUID();
    roomRequests.set(id, { id, name, room: roomId, socketId: socket.id, ip, device: cleanText(payload?.device, 64), at: Date.now() });
    socket.data.roomRequestId = id;
    socket.emit('room-pending', { ownersOnline: ownersOnline(), room: roomId });
    emitRoomRequests();
    console.log(`[Erişim] ${name}, "${roomId}" odasını kurmak istedi`);
  });

  socket.on('room-request-cancel', () => dropRoomRequest(socket));

  // Sahip isteği onaylar ya da reddeder
  socket.on('room-decide', (payload) => {
    if (!ACCESS_ENABLED || !socket.data.owner) return;
    const req = roomRequests.get(payload?.id);
    if (!req) return;
    roomRequests.delete(req.id);
    const target = io.sockets.sockets.get(req.socketId);
    if (target) {
      target.data.roomRequestId = null;
      if (!payload.approve) target.emit('room-denied', 'Oyunun sahibi oda kurma isteğini reddetti.');
      else if (rooms[req.room]) target.emit('access-error', ROOM_EXISTS_MSG);
      else target.emit('room-granted', { token: makeRoomToken(req.name, req.room, req.device), room: req.room, name: req.name });
    }
    emitRoomRequests();
    console.log(`[Erişim] "${req.room}" odası isteği ${payload.approve ? 'onaylandı' : 'reddedildi'}`);
  });

  // Sahip, kendi cihazını sahip şifresiyle bir kez tanıtır
  socket.on('owner-login', (payload) => {
    if (!ACCESS_ENABLED) return;
    const ip = clientIp(socket);
    const now = Date.now();
    const attempts = (ownerAttempts.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
    if (attempts.length >= OWNER_LOGIN_LIMIT) {
      socket.emit('access-error', 'Çok fazla yanlış deneme yapıldı; 15 dakika sonra tekrar dene.');
      return;
    }
    const given = crypto.createHash('sha256').update(String(payload?.key || '')).digest();
    const expected = crypto.createHash('sha256').update(OWNER_KEY).digest();
    if (!crypto.timingSafeEqual(given, expected)) {
      attempts.push(now);
      ownerAttempts.set(ip, attempts);
      socket.emit('access-error', 'Şifre yanlış.');
      return;
    }
    ownerAttempts.delete(ip);
    dropRoomRequest(socket);
    becomeOwner(socket);
    socket.emit('owner-granted', { token: makeOwnerToken(cleanText(payload?.device, 64)) });
    console.log('[Erişim] sahip cihazı tanıtıldı');
  });

  // Var olan bir koltuğa bu soketle oturur (sayfa yenileme, bağlantı kopması ya da başka cihazdan aynı isimle dönüş)
  const resumeSeat = (room, seatId, peerId, { takeover = false } = {}) => {
    let pid = seatId;
    if (peerId !== pid) {
      if (room.players[peerId]) return reject('Bağlantı kurulurken bir çakışma oldu. Sayfayı yenileyip tekrar dene.');
      renamePlayer(room, pid, peerId);
      pid = peerId;
    }
    const p = room.players[pid];
    if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
    p.disconnectTimer = null;
    const oldSocket = p.socketId && io.sockets.sockets.get(p.socketId);
    if (oldSocket && oldSocket.id !== socket.id) {
      oldSocket.data.roomId = null;
      oldSocket.disconnect(true);
    }
    // Başka cihazdan devralınca eski cihazın anahtarı geçersiz olur
    if (takeover) p.token = crypto.randomUUID();
    p.socketId = socket.id;
    p.connected = true;
    socket.join(room.id);
    socket.data.roomId = room.id;
    socket.data.pid = pid;
    socket.emit('join-accepted', { playerId: pid, token: p.token, roomId: room.id, userName: p.userName, resumed: true, takeover, avatar: p.avatar });
    if (!room.admin || !room.players[room.admin]?.connected) transferControl(room);
    socket.to(room.id).emit('user-connected', pid, p.userName, null, 0);
    sendFullState(socket, room, pid);
    // Yeni cihazda rolünü hatırlatmak için rol ekranı bir kez daha gösterilir
    if (takeover && room.state === 'playing' && p.role) socket.emit('role-assigned', p.role);
    if (takeover) console.log(`[Room ${room.id}] ${p.userName} başka bir cihazdan koltuğuna döndü`);
    emitRoomInfo(room);
    return undefined;
  };

  // intent: 'create' (Oda kur), 'join' (Odaya katıl / bağlantı), 'resume' (sayfa yenilenince otomatik dönüş).
  // Oda yoksa sadece kurma izni olan kurabilir; 'resume' de izin varsa odayı yeniden açar (sunucu yeniden başladıysa).
  socket.on('join-room', (rawRoomId, rawPeerId, rawName, _ignoredScore, rawToken, rawAvatar, rawSnapshot, rawAccess, rawIntent) => {
    const avatar = clampInt(rawAvatar, 1, AVATAR_COUNT, 1 + Math.floor(Math.random() * AVATAR_COUNT));
    if (socket.data.roomId || socket.data.pendingRoom) return;
    const roomId = cleanText(rawRoomId, ROOM_MAX_LEN).toLocaleLowerCase('tr');
    const peerId = typeof rawPeerId === 'string' ? rawPeerId.slice(0, 64) : '';
    const userName = cleanText(rawName, NAME_MAX_LEN);
    const token = typeof rawToken === 'string' ? rawToken.slice(0, 64) : '';
    if (!roomId || !peerId || !userName) return reject('Oyuncu adı ve oda kodu boş olamaz.');
    const intent = ['create', 'join', 'resume'].includes(rawIntent) ? rawIntent : 'auto';

    let room = rooms[roomId];
    if (room && intent === 'create') return reject(ROOM_EXISTS_MSG);
    let createGrant = null;
    if (!room) {
      if (intent === 'join') {
        socket.emit('room-missing', roomId);
        return reject(NO_ROOM_MSG);
      }
      const allowed = canCreateRoom(roomId, rawAccess);
      if (!allowed.ok) {
        socket.emit('room-missing', roomId);
        if (intent === 'resume') return reject(ROOM_CLOSED_MSG);
        return reject(intent === 'create' ? 'Bu odayı kurmak için oyunun sahibinin onayı gerekiyor. "Oda kur" ile istek gönder.' : NO_ROOM_MSG);
      }
      createGrant = allowed.grant || null;
    }
    // Sunucu yeniden başladıysa ya da oda kapanıp yeniden açıldıysa oyuncunun sakladığı imzalı puan defteri geri yüklenir
    if (room && rawSnapshot) restoreSnapshot(room, rawSnapshot);

    // 1) Oturum anahtarıyla geri dönüş (sayfa yenileme, bağlantı kopması)
    if (room && token) {
      const found = entries(room).find(([, p]) => p.token === token);
      if (found) return resumeSeat(room, found[0], peerId);
    }

    // 2) Yeni giriş
    if (room) {
      if (room.players[peerId]) return reject('Bağlantı kurulurken bir çakışma oldu. Sayfayı yenileyip tekrar dene.');
      // Oyunu terk etmiş / odadan çıkarılmış oyuncunun adı yeniden kullanılabilir
      const sameNamed = entries(room).find(([, p]) => !p.left && sameName(p.userName, userName));
      if (sameNamed) {
        // Bağlantısı kopmuş oyuncunun koltuğu aynı isimle başka bir cihazdan/tarayıcıdan devralınabilir
        // (telefonun şarjı bitti, bilgisayardan devam ediyor gibi): rolü, puanı, durumu kaldığı yerden sürer
        if (!sameNamed[1].connected) return resumeSeat(room, sameNamed[0], peerId, { takeover: true });
        return reject(`"${userName}" adıyla şu an bağlı biri var. Bu sensen, önce diğer cihazdaki oyunu kapat ya da yarım dakika bekleyip tekrar dene; koltuğuna kaldığın yerden dönersin. Değilsen başka bir isim seç.`);
      }
      const nameTaken = Object.values(room.pending).some((p) => sameName(p.userName, userName));
      if (nameTaken) return reject(`"${userName}" adı bu odada zaten kullanılıyor. Başka bir isim seç.`);

      if (room.state === 'playing') {
        const controller = controllerId(room);
        if (!controller || !room.players[controller]?.connected) return reject('Bu odada oyun sürüyor ve oda yöneticisi şu an bağlı değil, bu yüzden giriş onaylanamıyor. Oyun bitince tekrar dene.');
        room.pending[socket.id] = { peerId, userName, avatar };
        socket.data.pendingRoom = room.id;
        emitTo(room, controller, 'spectator-request', { socketId: socket.id, userName });
        socket.emit('spectator-pending', 'Bu odada şu an oyun sürüyor. Oda yöneticisi onaylarsa bu oyunu izleyici olarak takip edecek, sonraki oyunda oynayacaksın.');
        return undefined;
      }
    } else {
      room = createRoom(roomId, peerId);
      rooms[roomId] = room;
      if (createGrant) room.grantLog.add(createGrant);
      console.log(`[Room ${roomId}] ${userName} odayı kurdu`);
      if (rawSnapshot) restoreSnapshot(room, rawSnapshot);
    }

    const player = {
      userName,
      role: null,
      socketId: socket.id,
      isDead: false,
      connected: true,
      left: false,
      token: crypto.randomUUID(),
      will: '',
      avatar,
      camOn: false,
      micOn: false,
      disconnectTimer: null,
      chatTimes: [],
    };
    joinAsPlayer(socket, room, peerId, player);
    socket.to(room.id).emit('user-connected', peerId, userName, null, 0);
    sendFullState(socket, room, peerId);
    emitRoomInfo(room);
    return undefined;
  });

  socket.on('approve-spectator', (requestSocketId, isApproved) => {
    const c = ctx();
    if (!c || !canControl(c.room, c.pid)) return;
    const { room } = c;
    const socketId = typeof requestSocketId === 'object' && requestSocketId ? requestSocketId.socketId : requestSocketId;
    const req = room.pending[socketId];
    if (!req) return;
    delete room.pending[socketId];
    const target = io.sockets.sockets.get(socketId);
    if (!target) return;
    target.data.pendingRoom = null;
    if (!isApproved) {
      target.emit('join-rejected', 'Oda yöneticisi giriş isteğini reddetti.');
      return;
    }
    if (room.players[req.peerId]) {
      target.emit('join-rejected', 'Bağlantı kurulurken bir çakışma oldu. Sayfayı yenileyip tekrar dene.');
      return;
    }
    const isPlaying = room.state === 'playing';
    joinAsPlayer(target, room, req.peerId, {
      userName: req.userName,
      role: isPlaying ? 'spectator' : null,
      socketId,
      isDead: isPlaying,
      connected: true,
      left: false,
      token: crypto.randomUUID(),
      will: '',
      avatar: req.avatar || 1,
      camOn: false,
      micOn: false,
      disconnectTimer: null,
      chatTimes: [],
    });
    target.to(room.id).emit('user-connected', req.peerId, req.userName, isPlaying ? 'spectator' : null, 0);
    sendFullState(target, room, req.peerId);
    if (isPlaying) target.emit('role-assigned', 'spectator');
    emitRoomInfo(room);
  });

  socket.on('update-settings', (newSettings) => {
    const c = ctx();
    if (!c || !canControl(c.room, c.pid) || c.room.state !== 'lobby') return;
    const { room } = c;
    room.settings = sanitizeSettings(room.settings, newSettings);
    const allowed = allowedManualRoles(room);
    Object.entries(room.customRolesMap).forEach(([id, role]) => {
      if (!allowed.includes(role)) delete room.customRolesMap[id];
    });
    if (room.moderator) emitTo(room, room.moderator, 'custom-roles-updated', room.customRolesMap);
    io.to(room.id).emit('settings-updated', room.settings);
    emitRoomInfo(room);
  });

  socket.on('assign-moderator', (targetId) => {
    const c = ctx();
    if (!c || !canControl(c.room, c.pid) || c.room.state !== 'lobby') return;
    const { room } = c;
    const target = targetId ? room.players[targetId] : null;
    if (targetId && (!target || !target.connected || target.role === 'spectator')) return;
    room.moderator = target ? targetId : null;
    room.settings.modEnabled = !!target;
    room.customRolesMap = {};
    if (target) {
      room.admin = targetId;
      io.to(room.id).emit('admin-changed', targetId, target.userName);
      emitTo(room, targetId, 'custom-roles-updated', {});
    }
    io.to(room.id).emit('moderator-assigned', room.moderator);
    io.to(room.id).emit('settings-updated', room.settings);
    emitRoomInfo(room);
  });

  socket.on('update-custom-roles', (roleData) => {
    const c = ctx();
    if (!c || c.room.state !== 'lobby' || c.room.moderator !== c.pid) return;
    const { room } = c;
    const targetId = roleData?.targetId;
    const role = roleData?.role || '';
    const target = room.players[targetId];
    if (!target || targetId === room.moderator || target.role === 'spectator') return;
    if (role === '' || role === 'villager') {
      delete room.customRolesMap[targetId];
    } else {
      if (!allowedManualRoles(room).includes(role)) return;
      const n = lobbyParticipantIds(room).length;
      const limit = role === 'vampire' ? Math.min(room.settings.vampireCount, maxVampires(n)) : 1;
      const others = Object.entries(room.customRolesMap).filter(([id, r]) => id !== targetId && r === role).length;
      if (others >= limit) {
        socket.emit('role-selection-error', role === 'vampire' ? `En fazla ${limit} vampir seçilebilir.` : `En fazla 1 ${roleLabel(role)} seçilebilir.`);
        return;
      }
      room.customRolesMap[targetId] = role;
    }
    socket.emit('custom-roles-updated', room.customRolesMap);
  });

  socket.on('start-game', () => {
    const c = ctx();
    if (!c || !canControl(c.room, c.pid) || c.room.state !== 'lobby') return;
    const { room } = c;
    const check = validateStart(room);
    if (check.error) {
      socket.emit('start-game-rejected', check.error);
      return;
    }
    clearTimers(room);
    room.state = 'playing';
    room.phase = 'night';
    room.phaseOpen = false;
    room.fastNext = false;
    room.round = 1;
    room.history = [];
    room.roundsData = [];
    room.currentRoundData = freshRound(1);
    room.actions = freshActions();
    room.pendingKill = null;
    room.pendingHunter = null;
    room.nightFlavor = null;
    room.trial = null;
    room.hunter = null;
    room.deathGapMs = 0;
    room.vampireLog = [];
    room.swapAnnouncePending = false;
    room.lastResult = null;
    room.chat.vampire = [];
    room.chat.dead = [];
    Object.values(room.players).forEach((p) => { p.chatReadKey = null; });

    entries(room).forEach(([id, p]) => {
      p.isDead = false;
      p.left = false;
      p.will = '';
      p.seerResults = [];
      p.lastHealTarget = null;
      p.selfHealUsed = false;
      p.deathCause = null;
      p.deathRound = null;
      p.killedBy = null;
      p.hiddenKillers = null;
      p.elderShieldUsed = false;
      p.wasVampire = false;
      p.swapBlockedRound = null;
      p.lastRole = null;
      p.lastWasVampire = false;
      if (id === room.moderator) p.role = 'moderator';
      else if (p.role === 'spectator') p.role = null;
    });
    assignRoles(room, check.ids, check.vCount, check.specials);
    planVampireSwap(room, check.ids.length, check.vCount);

    entries(room).forEach(([id, p]) => emitTo(room, id, 'role-assigned', p.role));
    io.to(room.id).emit('game-started', { phase: 'night' });
    emitRoomInfo(room);
    emitPrivateStates(room);
    emitChatAccess(room);
    const vampires = vampireIds(room);
    if (vampires.length > 1) systemChat(room, 'vampire', `Vampir takımı: ${vampires.map((id) => nameOf(room, id)).join(', ')}. Geceleri aynı hedefte anlaşın.`);
    room.gapTimer = setTimeout(() => startPhase(room, 'night'), GAME_START_DELAY_MS);
  });

  socket.on('set-avatar', (value) => {
    const c = ctx();
    if (!c) return;
    const wanted = clampInt(value, 1, AVATAR_COUNT, c.me.avatar || 1);
    const owner = avatarOwner(c.room, wanted, c.pid);
    if (owner) {
      socket.emit('avatar-rejected', { avatar: c.me.avatar, message: `Bu avatarı ${owner[1].userName} seçti. Başka bir avatar seç.` });
      return;
    }
    c.me.avatar = wanted;
    emitRoomInfo(c.room);
  });

  socket.on('media-state', (state) => {
    const c = ctx();
    if (!c || !state || typeof state !== 'object') return;
    const camOn = !!state.video;
    const micOn = !!state.audio;
    if (c.me.camOn === camOn && c.me.micOn === micOn) return;
    c.me.camOn = camOn;
    c.me.micOn = micOn;
    emitRoomInfo(c.room);
  });

  socket.on('toggle-pause', () => {
    const c = ctx();
    if (!c || c.room.state !== 'playing' || !canControl(c.room, c.pid)) return;
    setPaused(c.room, !c.room.paused);
  });

  socket.on('end-phase-early', () => {
    const c = ctx();
    if (!c || c.room.state !== 'playing' || !canControl(c.room, c.pid)) return;
    const { room } = c;
    // Oyuncu olan yönetici gece eylemlerini erken bitiremez (bilgi sızmasın diye)
    if (!room.moderator && ['night', 'dawn', 'hunter'].includes(room.phase)) {
      socket.emit('action-error', 'Sen de oyuncu olduğun için gece aşamalarını erken bitiremezsin. Herkes eylemini yapınca gece zaten kendiliğinden biter.');
      return;
    }
    if (room.paused) setPaused(room, false);
    shortenTimer(room, 1);
  });

  socket.on('force-end-game', () => {
    const c = ctx();
    if (!c || c.room.state !== 'playing' || !canControl(c.room, c.pid)) return;
    const winner = checkWinner(c.room) || 'villagers';
    finishGame(c.room, winner, { awardScores: false, forced: true });
  });

  socket.on('kill-method', (method) => {
    const c = ctx();
    if (!c || c.room.phase !== 'night' || c.me.role !== 'vampire' || c.me.isDead) return;
    c.room.nightMethod = KILL_METHODS[method] ? method : null;
    // Takım arkadaşları da aynı seçimi görsün
    emitToIds(c.room, aliveVampireIds(c.room), 'kill-method-updated', c.room.nightMethod, c.me.userName);
  });

  socket.on('kill-flavor-text', (text) => {
    const c = ctx();
    if (!c || c.room.phase !== 'night' || c.me.role !== 'vampire' || c.me.isDead) return;
    c.room.nightFlavor = cleanText(text, 120);
  });

  socket.on('submit-vote', (targetId) => {
    const c = ctx();
    if (!c || c.room.state !== 'playing') return;
    const error = handleVote(c.room, c.pid, c.me, typeof targetId === 'string' ? targetId : null);
    if (error) socket.emit('action-error', error);
    else socket.emit('vote-acked', typeof targetId === 'string' ? targetId : null);
  });

  socket.on('submit-verdict', (guilty) => {
    const c = ctx();
    if (!c || c.room.state !== 'playing' || c.room.phase !== 'verdict') return;
    const { room, pid, me } = c;
    if (!room.phaseOpen) {
      socket.emit('action-error', 'Karar oylaması sona erdi.');
      return;
    }
    if (!isAlive(me) || pid === room.trial?.accused) {
      socket.emit('action-error', pid === room.trial?.accused ? 'Hakkında karar verilirken oy kullanamazsın.' : 'Öldüğün için bu oylamaya katılamazsın.');
      return;
    }
    room.actions.verdict[pid] = !!guilty;
    socket.emit('verdict-acked', !!guilty);
    broadcastVerdict(room);
    if (readyToAdvance(room)) autoAdvance(room);
  });

  socket.on('set-will', (text) => {
    const c = ctx();
    if (!c || c.room.state !== 'playing' || !isAlive(c.me)) return;
    c.me.will = cleanText(text, WILL_MAX_LEN);
    socket.emit('will-saved', c.me.will);
  });

  socket.on('chat-send', (payload) => {
    const c = ctx();
    if (!c) return;
    const { room, pid, me } = c;
    const channel = payload?.channel;
    const text = cleanText(payload?.text, CHAT_MAX_LEN);
    if (!text || !['all', 'vampire', 'dead'].includes(channel)) return;
    if (!chatAccess(room, pid).write.includes(channel)) {
      socket.emit('action-error', chatDeniedReason(room, pid, channel));
      return;
    }
    const now = Date.now();
    me.chatTimes = (me.chatTimes || []).filter((t) => now - t < 5000);
    if (me.chatTimes.length >= 5) {
      socket.emit('action-error', 'Çok hızlı yazıyorsun; birkaç saniye bekle.');
      return;
    }
    me.chatTimes.push(now);
    pushChat(room, channel, { id: crypto.randomUUID(), channel, from: pid, fromName: me.userName, text, ts: now });
  });

  socket.on('return-to-lobby', () => {
    const c = ctx();
    if (!c || !canControl(c.room, c.pid) || c.room.state !== 'finished') return;
    const { room } = c;
    clearTimers(room);
    entries(room).forEach(([id, p]) => {
      if (p.left || !p.connected) {
        if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
        delete room.players[id];
      }
    });
    room.state = 'lobby';
    room.phase = 'lobby';
    room.actions = freshActions();
    room.gameNumber += 1;
    if (room.matchOver) {
      // Maç bitti: yeni maç için puanlar sıfırlanır
      room.matchOver = false;
      room.scoreBook = {};
      room.statsBook = {};
      io.to(room.id).emit('match-reset');
      emitScoreSnapshot(room);
    }
    room.customRolesMap = {};
    room.trial = null;
    room.hunter = null;
    room.currentRoundData = null;
    room.roundsData = [];
    room.history = [];
    room.chat.vampire = [];
    room.chat.dead = [];
    Object.values(room.players).forEach((p) => { p.chatReadKey = null; });
    if (room.moderator && !room.players[room.moderator]) {
      room.moderator = null;
      room.settings.modEnabled = false;
    }
    Object.values(room.players).forEach((p) => {
      p.lastRole = isParticipantRole(p.role) ? p.role : null;
      p.lastWasVampire = !!p.wasVampire && p.role !== 'vampire';
      p.role = null;
      p.isDead = false;
      p.left = false;
      p.will = '';
      p.seerResults = [];
      p.lastHealTarget = null;
      p.selfHealUsed = false;
      p.deathCause = null;
      p.deathRound = null;
      p.killedBy = null;
      p.hiddenKillers = null;
      p.wasVampire = false;
      p.swapBlockedRound = null;
    });
    room.vampireLog = [];
    room.swapPlan = null;
    room.lastResult = null;
    if (!room.players[room.admin]) transferControl(room);
    io.to(room.id).emit('returned-to-lobby');
    if (room.moderator) emitTo(room, room.moderator, 'custom-roles-updated', {});
    emitRoomInfo(room);
    emitPrivateStates(room);
    emitChatAccess(room);
  });

  // Yönetici istenmeyen bir oyuncuyu odadan çıkarır (oyuncu isterse yeniden girebilir)
  socket.on('kick-player', (targetId) => {
    const c = ctx();
    if (!c || !canControl(c.room, c.pid) || typeof targetId !== 'string' || targetId === c.pid) return;
    const { room } = c;
    const target = room.players[targetId];
    if (!target || target.left) return;
    const targetSocket = target.socketId && io.sockets.sockets.get(target.socketId);
    if (targetSocket) {
      targetSocket.emit('kicked', 'Oda yöneticisi seni odadan çıkardı. İstersen aynı oda koduyla yeniden girebilirsin.');
      targetSocket.leave(room.id);
      targetSocket.data.roomId = null;
      targetSocket.data.pid = null;
    }
    if (target.disconnectTimer) clearTimeout(target.disconnectTimer);
    target.disconnectTimer = null;
    target.connected = false;
    target.socketId = null;
    target.token = null; // eski oturum anahtarıyla geri dönemesin; yeni oyuncu olarak girer
    systemChat(room, 'all', `${target.userName} oda yöneticisi tarafından odadan çıkarıldı.`);
    handleAbandon(room.id, targetId);
  });

  // Oyuncu "Çık" butonuna bastı: bekleme süresi olmadan koltuğu bırakır
  socket.on('leave-room', () => {
    const c = ctx();
    if (!c) return;
    const { room, pid, me } = c;
    if (me.disconnectTimer) clearTimeout(me.disconnectTimer);
    me.connected = false;
    me.socketId = null;
    socket.data.roomId = null;
    socket.leave(room.id);
    handleAbandon(room.id, pid);
  });

  socket.on('disconnect', () => {
    dropRoomRequest(socket);
    if (socket.data.pendingRoom) {
      const room = rooms[socket.data.pendingRoom];
      if (room && room.pending[socket.id]) {
        delete room.pending[socket.id];
        const controller = controllerId(room);
        if (controller) emitTo(room, controller, 'spectator-request-cancelled', socket.id);
      }
      return;
    }
    const room = rooms[socket.data.roomId];
    if (!room) return;
    const pid = socket.data.pid;
    const p = room.players[pid];
    if (!p || p.socketId !== socket.id) return;
    p.connected = false;
    p.socketId = null;
    const grace = room.state === 'playing' ? GAME_GRACE_MS : LOBBY_GRACE_MS;
    if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
    p.disconnectTimer = setTimeout(() => handleAbandon(room.id, pid), grace);
    io.to(room.id).emit('player-connection', pid, false);
    emitRoomInfo(room);
  });
});

if (require.main === module) {
  const PORT = process.env.PORT || 3001;
  server.listen(PORT, () => {
    console.log(`Signaling server listening on port ${PORT}`);
    console.log(ACCESS_ENABLED ? '[Erişim] Oda kurma izni açık: yeni oda sadece sahibin onayıyla kurulur; aktif odalara herkes katılabilir.' : '[Erişim] OWNER_KEY tanımlı değil: oda kurma izni kapalı, herkes oda kurabilir.');
    if (ACCESS_ENABLED && OWNER_KEY.length < 10) console.warn('[Erişim] UYARI: OWNER_KEY çok kısa; en az 12 karakterlik bir şifre kullanın.');
  });
}

module.exports = { server, io, rooms, sanitizeSettings, maxVampires, recommendedVampires, createRoom, assignRoles };
