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

/** @type {{rooms: Record<string, any>}} */
let store = { rooms: {} };
let saveChain = Promise.resolve();

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  return crypto.randomUUID();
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

function touchRoom(room) {
  room.version += 1;
  room.updatedAt = nowIso();
}

async function loadStore() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  for (const file of [STORE_FILE, BACKUP_FILE]) {
    try {
      const raw = await fsp.readFile(file, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.rooms) {
        store = parsed;
        return;
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error(`[store] 读取失败 ${file}:`, err.message);
      }
    }
  }
  store = { rooms: {} };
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
  }).catch((err) => {
    console.error('[store] 保存失败:', err.message);
  });
}

function publicRoom(room) {
  return {
    code: room.code,
    names: room.names,
    tasks: room.tasks,
    version: room.version,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt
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
  ];
}

function createRoom(nameA, nameB) {
  const code = newCode();
  const now = nowIso();
  const room = {
    code,
    names: { a: nameA, b: nameB },
    tasks: seedTasks(),
    version: 1,
    createdAt: now,
    updatedAt: now
  };
  store.rooms[code] = room;
  scheduleSave();
  return room;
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

async function handleApi(req, res, pathname) {
  const parts = pathname.split('/').filter(Boolean);

  if (req.method === 'GET' && pathname === '/api/health') {
    json(res, 200, { ok: true, rooms: Object.keys(store.rooms).length });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/rooms') {
    const ip = clientIp(req);
    if (Object.keys(store.rooms).length >= MAX_ROOMS) {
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
    const room = createRoom(nameA, nameB);
    json(res, 201, { room: publicRoom(room) });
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

  if (req.method === 'GET' && parts.length === 3) {
    json(res, 200, { room: publicRoom(room) });
    return;
  }

  if (req.method === 'POST' && parts.length === 4 && parts[3] === 'tasks') {
    const body = await readBody(req);
    const title = cleanText(body.title, 80);
    const note = cleanText(body.note, 200);
    const owner = isValidOwner(body.owner) ? body.owner : 'a';
    const createdBy = body.createdBy === 'b' ? 'b' : 'a';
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
      droppedAt: null
    };
    room.tasks.push(task);
    touchRoom(room);
    scheduleSave();
    json(res, 201, { task, version: room.version, updatedAt: room.updatedAt });
    return;
  }

  if (parts.length === 5 && parts[3] === 'tasks') {
    const task = findTask(room, parts[4]);
    if (!task) {
      fail(res, 404, '这条待办已经不在了');
      return;
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      const error = applyTaskPatch(task, body);
      if (error) {
        fail(res, 400, error);
        return;
      }
      touchRoom(room);
      scheduleSave();
      json(res, 200, { task, version: room.version, updatedAt: room.updatedAt });
      return;
    }
    if (req.method === 'DELETE') {
      room.tasks = room.tasks.filter((item) => item.id !== task.id);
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
