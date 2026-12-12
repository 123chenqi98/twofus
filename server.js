'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const BACKUP_FILE = path.join(DATA_DIR, 'store.backup.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const OWNERS = new Set(['a', 'b', 'shared']);
const STATUSES = new Set(['todo', 'doing', 'done', 'dropped']);
const MAX_BODY = 64 * 1024;
const MAX_ROOMS = 5000;
const SCHEMA_VERSION = 4;
const MAX_TAG = 12; // 标签最长字符
const MAX_ORDER = 100000; // 手动排序值上限
const MAX_TASKS = 1000; // 单空间有效任务上限
const MAX_IMPORT = 200; // 单次批量导入上限
const MAX_EVENTS = 200; // 单空间动态保留上限
const MAX_TRASH = 200; // 回收站单次返回上限
const MAX_ROOM_NAME = 20; // 空间名最大长度
const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 软删除保留 30 天（任务与空间共用）
const SNAPSHOT_KEEP = 7; // 每日快照保留天数
const WRITE_WINDOW_MS = 10 * 60 * 1000;
const WRITE_LIMIT = 120; // 每 IP 10 分钟写操作上限

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

/** @type {{schemaVersion: number, rooms: Record<string, any>}} */
let store = { schemaVersion: SCHEMA_VERSION, rooms: {} };
let saveChain = Promise.resolve();

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  return crypto.randomUUID();
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function newCode() {
  for (;;) {
    let code = '';
    for (let i = 0; i < 6; i += 1) {
      code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    }
    if (!store.rooms[code]) return code;
  }
}

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function isValidOwner(owner) {
  return OWNERS.has(owner);
}

function isValidStatus(status) {
  return STATUSES.has(status);
}

// 解析截止时间：null/缺省 → null；合法日期 → ISO 字符串；非法 → null 并标记错误
function parseDueAt(value) {
  if (value === null || value === undefined) return { ok: true, dueAt: null };
  const time = Date.parse(value);
  if (Number.isNaN(time)) return { ok: false };
  return { ok: true, dueAt: new Date(time).toISOString() };
}

// 校验排序值：有限数字且在 0–MAX_ORDER 之间
function isValidOrder(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= MAX_ORDER;
}

// 计算未传 order 时的默认值：当前空间有效任务最大 order + 1（不含已删除）
function nextOrder(room) {
  let max = -1;
  for (const task of room.tasks) {
    if (task.deletedAt) continue;
    if (Number.isFinite(task.order) && task.order > max) max = task.order;
  }
  return max + 1;
}

function touchRoom(room) {
  room.version += 1;
  room.updatedAt = nowIso();
}

// 写接口的操作者：只接受 'a'/'b'，缺省或非法一律 'a'
function actorOf(body) {
  return body && body.actor === 'b' ? 'b' : 'a';
}

// 合法 ISO 字符串转标准 ISO；非法返回 null
function isoOrNull(value) {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString();
}

// 记录一条双人动态：新增在前，超出 MAX_EVENTS 裁剪最旧
function addEvent(room, event) {
  const { type, actor, taskId = null, taskTitle = '', meta = {} } = event || {};
  room.events = Array.isArray(room.events) ? room.events : [];
  room.events.unshift({
    id: newId(),
    type,
    actor: actor === 'b' ? 'b' : 'a',
    taskId,
    taskTitle,
    at: nowIso(),
    meta: meta && typeof meta === 'object' ? meta : {}
  });
  if (room.events.length > MAX_EVENTS) room.events.length = MAX_EVENTS;
}

function migrateStore(parsed) {
  let changed = false;
  if (parsed.schemaVersion !== SCHEMA_VERSION) {
    parsed.schemaVersion = SCHEMA_VERSION;
    changed = true;
  }
  if (!parsed.rooms || typeof parsed.rooms !== 'object') {
    parsed.rooms = {};
    changed = true;
  }
  for (const room of Object.values(parsed.rooms)) {
    if (!room || typeof room !== 'object') continue;
    if (typeof room.name !== 'string' || !room.name) {
      const a =
        room.names && typeof room.names.a === 'string' ? room.names.a : '';
      const b =
        room.names && typeof room.names.b === 'string' ? room.names.b : '';
      room.name = cleanText(`${a} & ${b}`, MAX_ROOM_NAME);
      changed = true;
    }
    if (room.deletedAt === undefined) {
      room.deletedAt = null;
      changed = true;
    }
    if (room.ownerTokenHash === undefined) {
      room.ownerTokenHash = null;
      changed = true;
    }
    // schema v4：双人动态时间线
    if (!Array.isArray(room.events)) {
      room.events = [];
      changed = true;
    }
    if (!Array.isArray(room.tasks)) {
      room.tasks = [];
      changed = true;
    }
    room.tasks.forEach((task, index) => {
      if (!task || typeof task !== 'object') return;
      if (task.deletedAt === undefined) {
        task.deletedAt = null;
        changed = true;
      }
      // schema v3：标签
      if (typeof task.tag !== 'string') {
        task.tag = '';
        changed = true;
      } else {
        const cleanedTag = cleanText(task.tag, MAX_TAG);
        if (cleanedTag !== task.tag) {
          task.tag = cleanedTag;
          changed = true;
        }
      }
      // schema v3：手动排序，非法时回退为数组序号
      if (!Number.isFinite(task.order) || task.order < 0 || task.order > MAX_ORDER) {
        task.order = index;
        changed = true;
      }
      // schema v3：截止时间，缺失或非法都置 null，不阻断迁移
      if (task.dueAt === undefined) {
        task.dueAt = null;
        changed = true;
      } else if (
        task.dueAt !== null &&
        (typeof task.dueAt !== 'string' || Number.isNaN(Date.parse(task.dueAt)))
      ) {
        task.dueAt = null;
        changed = true;
      }
    });
  }
  return { store: parsed, changed };
}

async function loadStore() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  for (const file of [STORE_FILE, BACKUP_FILE]) {
    try {
      const raw = await fsp.readFile(file, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.rooms) {
        const result = migrateStore(parsed);
        store = result.store;
        if (result.changed) {
          console.log(`[store] 已迁移到 schema v${SCHEMA_VERSION}`);
          scheduleSave();
        }
        return;
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error(`[store] 读取失败 ${file}:`, err.message);
      }
    }
  }
  store = { schemaVersion: SCHEMA_VERSION, rooms: {} };
}

function purgeExpired() {
  const now = Date.now();
  let changed = false;
  for (const [code, room] of Object.entries(store.rooms)) {
    if (room.deletedAt && now - Date.parse(room.deletedAt) > TRASH_RETENTION_MS) {
      delete store.rooms[code];
      changed = true;
      continue;
    }
    if (!room.deletedAt && Array.isArray(room.tasks)) {
      const before = room.tasks.length;
      room.tasks = room.tasks.filter(
        (task) => !(task.deletedAt && now - Date.parse(task.deletedAt) > TRASH_RETENTION_MS)
      );
      if (room.tasks.length !== before) changed = true;
    }
  }
  if (changed) scheduleSave();
  return changed;
}

async function writeSnapshot() {
  try {
    const snapshot = path.join(DATA_DIR, `store.snapshot-${localDateKey()}.json`);
    let exists = false;
    try {
      await fsp.access(snapshot);
      exists = true;
    } catch {
      exists = false;
    }
    if (!exists) {
      await fsp.copyFile(STORE_FILE, snapshot);
    }
    const files = (await fsp.readdir(DATA_DIR))
      .filter((file) => /^store\.snapshot-.*\.json$/.test(file))
      .sort()
      .reverse();
    for (const oldFile of files.slice(SNAPSHOT_KEEP)) {
      await fsp.unlink(path.join(DATA_DIR, oldFile));
    }
  } catch (err) {
    console.error('[store] 快照失败:', err.message);
  }
}

function scheduleSave() {
  saveChain = saveChain.then(async () => {
    const tmp = `${STORE_FILE}.${process.pid}.tmp`;
    const payload = JSON.stringify(store);
    await fsp.writeFile(tmp, payload, 'utf8');
    try {
      await fsp.copyFile(STORE_FILE, BACKUP_FILE);
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('[store] 备份失败:', err.message);
    }
    await fsp.rename(tmp, STORE_FILE);
    await writeSnapshot();
  }).catch((err) => {
    console.error('[store] 保存失败:', err.message);
  });
}

function publicRoom(room) {
  return {
    code: room.code,
    name: room.name,
    names: room.names,
    tasks: room.tasks.filter((task) => !task.deletedAt),
    version: room.version,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    hasOwner: Boolean(room.ownerTokenHash)
  };
}

function seedTasks() {
  const now = Date.now();
  const mk = (offsetMs, patch) => ({
    id: newId(),
    title: '',
    note: '',
    owner: 'a',
    status: 'todo',
    createdBy: 'a',
    createdAt: new Date(now - offsetMs).toISOString(),
    updatedAt: new Date(now - offsetMs).toISOString(),
    completedAt: null,
    droppedAt: null,
    deletedAt: null,
    tag: '',
    order: 0,
    dueAt: null,
    ...patch
  });
  return [
    mk(3 * 3600e3, {
      title: '示例 · 一起去超市补货',
      note: '牛奶、鸡蛋、洗衣液',
      owner: 'shared',
      status: 'todo',
      createdBy: 'a'
    }),
    mk(4 * 3600e3, {
      title: '示例 · 预约周末的体检',
      note: '想约周六上午',
      owner: 'b',
      status: 'doing',
      createdBy: 'b'
    }),
    mk(2 * 3600e3, {
      title: '示例 · 交本月水电费',
      owner: 'a',
      status: 'done',
      createdBy: 'a',
      completedAt: new Date(now - 3600e3).toISOString()
    }),
    mk(3600e3, {
      title: '示例 · 整理阳台的旧纸箱',
      owner: 'b',
      status: 'done',
      createdBy: 'b',
      completedAt: new Date(now - 1800e3).toISOString()
    })
  ].map((task, index) => ({ ...task, order: index }));
}

function createRoom(nameA, nameB, withSamples) {
  const code = newCode();
  const now = nowIso();
  const ownerToken = crypto.randomBytes(24).toString('hex');
  const room = {
    code,
    name: cleanText(`${nameA} & ${nameB}`, MAX_ROOM_NAME),
    names: { a: nameA, b: nameB },
    tasks: withSamples === true ? seedTasks() : [],
    events: [],
    version: 1,
    createdAt: now,
    updatedAt: now,
    ownerTokenHash: sha256(ownerToken),
    deletedAt: null
  };
  store.rooms[code] = room;
  scheduleSave();
  return { room, ownerToken };
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function fail(res, status, message) {
  json(res, status, { error: message });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('内容过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('请求格式不正确'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function findTask(room, id) {
  return room.tasks.find((task) => task.id === id) || null;
}

function applyTaskPatch(task, body) {
  if (typeof body.title === 'string') {
    const title = cleanText(body.title, 80);
    if (!title) return '待办标题不能为空';
    task.title = title;
  }
  if (typeof body.note === 'string') {
    task.note = cleanText(body.note, 200);
  }
  if (body.owner !== undefined) {
    if (!isValidOwner(body.owner)) return '归属不合法';
    task.owner = body.owner;
  }
  if (body.status !== undefined) {
    if (!isValidStatus(body.status)) return '状态不合法';
    if (body.status === 'done' && task.status !== 'done') {
      task.completedAt = nowIso();
    }
    if (body.status !== 'done') {
      task.completedAt = null;
    }
    if (body.status === 'dropped' && task.status !== 'dropped') {
      task.droppedAt = nowIso();
    }
    if (body.status !== 'dropped') {
      task.droppedAt = null;
    }
    task.status = body.status;
  }
  if (typeof body.tag === 'string') {
    task.tag = cleanText(body.tag, MAX_TAG);
  }
  if (body.order !== undefined) {
    if (!isValidOrder(body.order)) return '排序值不合法';
    task.order = Number(body.order);
  }
  if (body.dueAt !== undefined) {
    const due = parseDueAt(body.dueAt);
    if (!due.ok) return '截止时间格式不正确';
    task.dueAt = due.dueAt;
  }
  task.updatedAt = nowIso();
  return null;
}

const createHits = new Map();

function clientIp(req) {
  const remote = req.socket.remoteAddress || 'unknown';
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (loopback) {
    const real = req.headers['x-real-ip'];
    if (typeof real === 'string' && real.trim()) return real.trim();
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      const parts = forwarded.split(',');
      return parts[parts.length - 1].trim();
    }
  }
  return remote;
}

function allowCreate(ip) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const hits = (createHits.get(ip) || []).filter((t) => now - t < windowMs);
  if (hits.length >= 8) {
    createHits.set(ip, hits);
    return false;
  }
  hits.push(now);
  createHits.set(ip, hits);
  if (createHits.size > 5000) {
    for (const [key, list] of createHits) {
      if (!list.some((t) => now - t < windowMs)) createHits.delete(key);
    }
  }
  return true;
}

const writeHits = new Map();

function allowWrite(ip) {
  const now = Date.now();
  const hits = (writeHits.get(ip) || []).filter((t) => now - t < WRITE_WINDOW_MS);
  if (hits.length >= WRITE_LIMIT) {
    writeHits.set(ip, hits);
    return false;
  }
  hits.push(now);
  writeHits.set(ip, hits);
  if (writeHits.size > 5000) {
    for (const [key, list] of writeHits) {
      if (!list.some((t) => now - t < WRITE_WINDOW_MS)) writeHits.delete(key);
    }
  }
  return true;
}

async function handleApi(req, res, pathname) {
  const parts = pathname.split('/').filter(Boolean);

  if (req.method === 'GET' && pathname === '/api/health') {
    const allRooms = Object.values(store.rooms);
    const activeRooms = allRooms.filter((room) => !room.deletedAt).length;
    json(res, 200, {
      ok: true,
      rooms: activeRooms,
      deletedRooms: allRooms.length - activeRooms,
      schemaVersion: SCHEMA_VERSION
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/rooms') {
    const ip = clientIp(req);
    const activeCount = Object.values(store.rooms).filter((room) => !room.deletedAt).length;
    if (activeCount >= MAX_ROOMS) {
      fail(res, 503, '空间数量已达上限，请稍后再试');
      return;
    }
    if (!allowCreate(ip)) {
      fail(res, 429, '创建太频繁了，请稍后再试');
      return;
    }
    const body = await readBody(req);
    const nameA = cleanText(body.nameA, 12);
    const nameB = cleanText(body.nameB, 12);
    if (!nameA || !nameB) {
      fail(res, 400, '请把两个名字都填上');
      return;
    }
    if (nameA === nameB) {
      fail(res, 400, '两个人的名字要不一样');
      return;
    }
    const created = createRoom(nameA, nameB, body.withSamples === true);
    json(res, 201, { room: publicRoom(created.room), ownerToken: created.ownerToken });
    return;
  }

  if (parts[0] !== 'api' || parts[1] !== 'rooms' || !parts[2]) {
    fail(res, 404, '接口不存在');
    return;
  }

  const code = String(parts[2]).toUpperCase();
  const room = store.rooms[code];
  if (!room) {
    fail(res, 404, '邀请码不存在或已失效');
    return;
  }
  if (room.deletedAt) {
    fail(res, 410, '这个空间已注销');
    return;
  }

  if (req.method === 'GET' && parts.length === 3) {
    const url = new URL(req.url, 'http://localhost');
    const v = url.searchParams.get('v');
    if (v !== null && String(room.version) === v) {
      json(res, 200, { unchanged: true, version: room.version, updatedAt: room.updatedAt });
      return;
    }
    json(res, 200, { room: publicRoom(room) });
    return;
  }

  if (req.method === 'GET' && parts.length === 4 && parts[3] === 'export') {
    const stamp = localDateKey().replace(/-/g, '');
    const payload = JSON.stringify({ ...publicRoom(room), exportedAt: nowIso() });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="twofus-${code}-${stamp}.json"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(payload);
    return;
  }

  // 双人动态时间线：只读、不进 publicRoom、不参与版本轮询
  if (req.method === 'GET' && parts.length === 4 && parts[3] === 'activity') {
    const url = new URL(req.url, 'http://localhost');
    let limit = Number.parseInt(url.searchParams.get('limit'), 10);
    if (!Number.isFinite(limit)) limit = 50;
    limit = Math.min(100, Math.max(1, limit));
    const events = Array.isArray(room.events) ? room.events : [];
    json(res, 200, { events: events.slice(0, limit) });
    return;
  }

  // 回收站：仅返回 30 天内软删除任务，按删除时间倒序，最多 MAX_TRASH 条
  if (req.method === 'GET' && parts.length === 4 && parts[3] === 'trash') {
    const now = Date.now();
    const tasks = room.tasks
      .filter(
        (task) =>
          task.deletedAt &&
          now - Date.parse(task.deletedAt) <= TRASH_RETENTION_MS
      )
      .sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt))
      .slice(0, MAX_TRASH)
      .map((task) => ({
        id: task.id,
        title: task.title,
        note: task.note,
        owner: task.owner,
        tag: task.tag,
        dueAt: task.dueAt,
        deletedAt: task.deletedAt,
        createdAt: task.createdAt
      }));
    json(res, 200, { tasks });
    return;
  }

  if (req.method !== 'GET' && !allowWrite(clientIp(req))) {
    fail(res, 429, '操作太频繁了，请稍后再试');
    return;
  }

  if (req.method === 'PATCH' && parts.length === 3) {
    const body = await readBody(req);
    if (body.name === undefined && body.names === undefined) {
      fail(res, 400, '没有要修改的内容');
      return;
    }
    const actor = actorOf(body);
    const prevName = room.name;
    const prevNames = { ...room.names };
    let nameChanged = false;
    let namesChanged = false;
    if (body.name !== undefined) {
      const name = cleanText(body.name, MAX_ROOM_NAME);
      if (!name) {
        fail(res, 400, '空间名称不能为空');
        return;
      }
      nameChanged = name !== room.name;
      room.name = name;
    }
    if (body.names !== undefined) {
      if (!body.names || typeof body.names !== 'object') {
        fail(res, 400, '成员名字不能为空');
        return;
      }
      const a = cleanText(body.names.a, 12);
      const b = cleanText(body.names.b, 12);
      if (!a || !b) {
        fail(res, 400, '成员名字不能为空');
        return;
      }
      if (a === b) {
        fail(res, 400, '两个人的名字要不一样');
        return;
      }
      namesChanged = a !== room.names.a || b !== room.names.b;
      room.names = { a, b };
    }
    if (nameChanged) {
      addEvent(room, { type: 'room_renamed', actor, meta: { from: prevName, to: room.name } });
    }
    if (namesChanged) {
      addEvent(room, { type: 'member_renamed', actor, meta: { from: prevNames, to: { ...room.names } } });
    }
    touchRoom(room);
    scheduleSave();
    json(res, 200, { room: publicRoom(room) });
    return;
  }

  if (req.method === 'DELETE' && parts.length === 3) {
    const body = await readBody(req);
    const confirmCode = String(body.confirmCode || '').trim().toUpperCase();
    if (confirmCode !== code) {
      fail(res, 400, '请输入正确的空间码确认');
      return;
    }
    if (room.ownerTokenHash && sha256(body.ownerToken || '') !== room.ownerTokenHash) {
      fail(res, 403, '只有创建者可以注销这个空间');
      return;
    }
    room.deletedAt = nowIso();
    touchRoom(room);
    scheduleSave();
    json(res, 200, { ok: true });
    return;
  }

  if (
    req.method === 'POST' &&
    parts.length === 5 &&
    parts[3] === 'tasks' &&
    parts[4] === 'clear'
  ) {
    const body = await readBody(req);
    let statuses = body.statuses;
    if (statuses === undefined) statuses = ['done', 'dropped'];
    if (
      !Array.isArray(statuses) ||
      statuses.some((status) => status !== 'done' && status !== 'dropped')
    ) {
      fail(res, 400, '只能清空已完成或已放弃的待办');
      return;
    }
    const allowed = new Set(statuses);
    const actor = actorOf(body);
    const now = nowIso();
    let removed = 0;
    for (const task of room.tasks) {
      if (!task.deletedAt && allowed.has(task.status)) {
        task.deletedAt = now;
        removed += 1;
      }
    }
    if (removed) {
      addEvent(room, { type: 'tasks_cleared', actor, meta: { count: removed } });
      touchRoom(room);
      scheduleSave();
    }
    json(res, 200, { ok: true, removed, room: publicRoom(room) });
    return;
  }

  if (req.method === 'POST' && parts.length === 4 && parts[3] === 'tasks') {
    const body = await readBody(req);
    const activeTasks = room.tasks.filter((task) => !task.deletedAt).length;
    if (activeTasks >= MAX_TASKS) {
      fail(res, 409, '这个空间的待办太多了，先清理一些吧');
      return;
    }
    const title = cleanText(body.title, 80);
    const note = cleanText(body.note, 200);
    const owner = isValidOwner(body.owner) ? body.owner : 'a';
    const createdBy = body.createdBy === 'b' ? 'b' : 'a';
    const tag = cleanText(body.tag, MAX_TAG);
    const due = parseDueAt(body.dueAt);
    if (!due.ok) {
      fail(res, 400, '截止时间格式不正确');
      return;
    }
    let order;
    if (body.order === undefined) {
      order = nextOrder(room);
    } else if (!isValidOrder(body.order)) {
      fail(res, 400, '排序值不合法');
      return;
    } else {
      order = Number(body.order);
    }
    if (!title) {
      fail(res, 400, '先写点要做的事吧');
      return;
    }
    const now = nowIso();
    const task = {
      id: newId(),
      title,
      note,
      owner,
      status: 'todo',
      createdBy,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      droppedAt: null,
      deletedAt: null,
      tag,
      order,
      dueAt: due.dueAt
    };
    room.tasks.push(task);
    addEvent(room, {
      type: 'task_created',
      actor: actorOf(body),
      taskId: task.id,
      taskTitle: task.title
    });
    touchRoom(room);
    scheduleSave();
    json(res, 201, { task, version: room.version, updatedAt: room.updatedAt });
    return;
  }

  // 官方导出使用 UUID v4。每个空间独立存储，保留该 ID 可支持再次导入及跨空间转存。
  if (
    req.method === 'POST' &&
    (parts.length === 5 || (parts.length === 6 && parts[5] === 'preview')) &&
    parts[3] === 'tasks' &&
    parts[4] === 'import'
  ) {
    const body = await readBody(req);
    const list = body.tasks;
    if (!Array.isArray(list)) {
      fail(res, 400, '导入内容格式不正确');
      return;
    }
    if (list.length > MAX_IMPORT) {
      fail(res, 400, `单次最多导入 ${MAX_IMPORT} 条`);
      return;
    }
    const actor = actorOf(body);
    const activeCount = room.tasks.filter((task) => !task.deletedAt).length;
    const preview = parts.length === 6;
    const known = new Set(room.tasks.map((task) => task.id)); // 回收站里的任务也不自动复活
    const stableId = (value) => typeof value === 'string' &&
      /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value) ? value.toLowerCase() : null;
    // 第一遍：纯校验，不改动 room，保证超上限时不落任何半条数据
    const valid = [];
    let skipped = 0;
    let duplicates = 0;
    let withoutId = 0;
    for (const item of list) {
      if (!item || typeof item !== 'object') {
        skipped += 1;
        continue;
      }
      const title = cleanText(item.title, 80);
      if (!title) {
        skipped += 1;
        continue;
      }
      const id = stableId(item.id);
      if (id && known.has(id)) { duplicates += 1; continue; }
      if (id) known.add(id); else withoutId += 1;
      const note = cleanText(item.note, 200);
      const owner = isValidOwner(item.owner) ? item.owner : 'a';
      const status = isValidStatus(item.status) ? item.status : 'todo';
      const tag = cleanText(item.tag, MAX_TAG);
      const dueParsed = parseDueAt(item.dueAt);
      const dueAt = dueParsed.ok ? dueParsed.dueAt : null;
      const now = nowIso();
      const createdAt = isoOrNull(item.createdAt) || now;
      let completedAt = null;
      if (status === 'done') completedAt = isoOrNull(item.completedAt) || now;
      const droppedAt = status === 'dropped' ? isoOrNull(item.droppedAt) || now : null;
      valid.push({
        id, title, note, owner, status, tag, dueAt, createdAt, completedAt, droppedAt
      });
    }
    const added = valid.length;
    if (activeCount + added > MAX_TASKS) {
      fail(res, 409, `预计新增 ${added} 条，剩余容量 ${MAX_TASKS - activeCount} 条；本次未写入`);
      return;
    }
    const counts = { added, duplicates, invalid: skipped, skipped: skipped + duplicates, withoutId };
    if (preview) { json(res, 200, counts); return; }
    if (added) {
      let order = nextOrder(room);
      const now = nowIso();
      for (const item of valid) {
        room.tasks.push({
          id: item.id || newId(),
          title: item.title,
          note: item.note,
          owner: item.owner,
          status: item.status,
          createdBy: actor,
          createdAt: item.createdAt,
          updatedAt: now,
          completedAt: item.completedAt,
          droppedAt: item.droppedAt,
          deletedAt: null,
          tag: item.tag,
          order,
          dueAt: item.dueAt
        });
        order += 1;
      }
      addEvent(room, { type: 'tasks_imported', actor, meta: { added, skipped: counts.skipped } });
      touchRoom(room);
      scheduleSave();
    }
    json(res, 200, { ...counts, room: publicRoom(room) });
    return;
  }

  if (
    req.method === 'POST' &&
    parts.length === 6 &&
    parts[3] === 'tasks' &&
    parts[5] === 'restore'
  ) {
    const body = await readBody(req);
    const task = findTask(room, parts[4]);
    if (!task) {
      fail(res, 404, '这条待办已经不在了');
      return;
    }
    if (!task.deletedAt) {
      fail(res, 409, '这条待办没有被删除');
      return;
    }
    if (Date.now() - Date.parse(task.deletedAt) > TRASH_RETENTION_MS) {
      fail(res, 410, '已超过 30 天，无法恢复');
      return;
    }
    task.deletedAt = null;
    task.updatedAt = nowIso();
    addEvent(room, {
      type: 'task_restored',
      actor: actorOf(body),
      taskId: task.id,
      taskTitle: task.title
    });
    touchRoom(room);
    scheduleSave();
    json(res, 200, { task, version: room.version, updatedAt: room.updatedAt });
    return;
  }

  if (parts.length === 5 && parts[3] === 'tasks') {
    const task = findTask(room, parts[4]);
    if (!task || task.deletedAt) {
      fail(res, 404, '这条待办已经不在了');
      return;
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      const before = {
        status: task.status,
        title: task.title,
        note: task.note,
        owner: task.owner,
        tag: task.tag,
        dueAt: task.dueAt
      };
      const error = applyTaskPatch(task, body);
      if (error) {
        fail(res, 400, error);
        return;
      }
      const becameDone = before.status !== 'done' && task.status === 'done';
      const reopened =
        (before.status === 'done' || before.status === 'dropped') &&
        (task.status === 'todo' || task.status === 'doing');
      const contentChanged = ['title', 'note', 'owner', 'tag', 'dueAt'].some(
        (key) => before[key] !== task[key]
      );
      const statusChanged = before.status !== task.status;
      if (becameDone) {
        addEvent(room, {
          type: 'task_completed',
          actor: actorOf(body),
          taskId: task.id,
          taskTitle: task.title
        });
      } else if (reopened) {
        addEvent(room, {
          type: 'task_reopened',
          actor: actorOf(body),
          taskId: task.id,
          taskTitle: task.title
        });
      } else if (contentChanged || statusChanged) {
        // 内容字段变化，或进行中/放弃等其它状态变化，统一记为更新；状态变化不与完成/重开重复记
        addEvent(room, {
          type: 'task_updated',
          actor: actorOf(body),
          taskId: task.id,
          taskTitle: task.title
        });
      }
      touchRoom(room);
      scheduleSave();
      json(res, 200, { task, version: room.version, updatedAt: room.updatedAt });
      return;
    }
    if (req.method === 'DELETE') {
      const body = await readBody(req).catch(() => ({}));
      const deletedTitle = task.title;
      task.deletedAt = nowIso();
      addEvent(room, {
        type: 'task_deleted',
        actor: actorOf(body),
        taskId: task.id,
        taskTitle: deletedTitle
      });
      touchRoom(room);
      scheduleSave();
      json(res, 200, { ok: true, version: room.version, updatedAt: room.updatedAt });
      return;
    }
  }

  fail(res, 404, '接口不存在');
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const filePath = path.join(PUBLIC_DIR, rel);
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  try {
    const stat = await fsp.stat(resolved);
    if (!stat.isFile()) throw Object.assign(new Error('not file'), { code: 'ENOENT' });
    const ext = path.extname(resolved).toLowerCase();
    const cache = ext === '.html' ? 'no-store' : 'no-cache';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff'
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(resolved).pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  let pathname = '/';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'"
  );

  try {
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      await serveStatic(req, res, pathname);
    } else {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('Method Not Allowed');
    }
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[server]', err);
    if (!res.headersSent) fail(res, status, err.message || '服务器开小差了');
    else res.end();
  } finally {
    const ms = Date.now() - started;
    if (pathname.startsWith('/api/') && req.method !== 'GET') {
      console.log(`${req.method} ${pathname} ${res.statusCode} ${ms}ms`);
    }
  }
});

async function main() {
  await loadStore();
  purgeExpired();
  server.listen(PORT, HOST, () => {
    console.log(`Twofus · 两人份已启动：http://${HOST}:${PORT}`);
  });
}

async function shutdown(signal) {
  console.log(`收到 ${signal}，正在保存数据…`);
  server.close();
  await saveChain.catch(() => {});
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

main().catch((err) => {
  console.error('启动失败:', err);
  process.exit(1);
});
