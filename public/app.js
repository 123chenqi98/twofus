'use strict';

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const STORAGE_LAST = 'twotodo.lastRoom';
  const STORAGE_SPACES = 'twotodo.spaces';
  const STORAGE_FONT = 'twotodo.fontScale';
  const MAX_SPACES = 20;
  const meKey = (code) => `twotodo.me.${code}`;
  const ownerKey = (code) => `twotodo.owner.${code}`;
  const onboardedKey = (code) => `twotodo.onboarded.${code}`;
  const TOUR_STEPS = [
    {
      title: '先记一件小事',
      text: '在顶部输入框写下要做的事，可以选择归属（你、对方或共同），还能加一句备注。日期可写「明天」「下周一」或「2026-03-05」，后面加 18:30 可指定时间，不写则默认当天 23:59。'
    },
    {
      title: '你们是两个人',
      text: '顶栏可以随时切换当前身份；新增待办时，也能直接选择这条事记在谁名下。'
    },
    {
      title: '把对方拉进来',
      text: '打开「空间设置」里的邀请分组，把邀请链接发给对方。链接就是钥匙，请只发给信任的人。'
    }
  ];
  const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const STATUS_LABEL = { todo: '待办', doing: '进行中', done: '已完成', dropped: '已放弃' };
  const STATUS_RANK = { todo: 0, doing: 1, done: 2, dropped: 3 };
  const OWNERS = ['a', 'b', 'shared'];
  const foldedDays = new Set();
  const foldKey = day => `${state.code}:${day}`;
  const VIEWS = [
    ['today', '今天'],
    ['pending', '待办'],
    ['all', '全部']
  ];
  const STATUS_FILTERS = [
    ['all', '全部状态'],
    ['todo', '待办'],
    ['doing', '进行中'],
    ['done', '已完成'],
    ['dropped', '已放弃']
  ];
  const DUE_FILTERS = [
    ['all', '全部日期'],
    ['today', '今天到期'],
    ['overdue', '已逾期'],
    ['none', '无日期']
  ];
  // 一周从周一开始：周一=1 … 周日=7
  const WEEKDAY_INDEX = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };
  const MAX_TAG = 12;
  const MAX_BULK = 100;
  const LONG_PRESS_MS = 200;
  const SHORTCUTS = [
    ['n', '聚焦新增输入框'],
    ['/', '聚焦搜索框'],
    ['?', '打开快捷键帮助'],
    ['Esc', '关闭弹窗 / 退出选择模式'],
    ['Cmd / Ctrl + Enter', '备注中快速新增、编辑弹窗中保存']
  ];
  const BUILTIN_TEMPLATES = [
    { id: 'shopping', name: '购物清单', tag: '购物', tasks: ['牛奶', '鸡蛋', '蔬菜', '水果', '日用品'] },
    { id: 'housework', name: '周末家务', tag: '家务', tasks: ['拖地', '洗衣服', '整理桌面', '倒垃圾', '擦窗'] },
    { id: 'travel', name: '旅行准备', tag: '旅行', tasks: ['身份证', '充电器', '洗漱包', '换洗衣物', '订票确认'] },
    { id: 'study', name: '复习计划', tag: '学习', tasks: ['复习第一章', '做一套题', '整理错题', '背单词'] }
  ];
  const MAX_CUSTOM_TEMPLATES = 8;
  const MAX_TEMPLATE_TASKS = 12;
  const MAX_VOICE_RESTART = 2;
  const templatesKey = (code) => `twotodo.templates.${code}`;

  // ---------- E4 提醒 / 通知 / PWA ----------
  const REMINDER_WINDOW_MS = 10 * 60 * 1000; // 到期前 10 分钟进入提醒
  const REMINDER_POLL_MS = 30 * 1000;        // 每 30 秒重算一次
  const SNOOZE_HOUR_MS = 60 * 60 * 1000;     // 稍后 1 小时
  const NOTIFY_TITLE = 'Twofus · 两人份';
  const DEFAULT_NOTIFY = {
    enabled: false,          // 浏览器通知
    digestEnabled: false,
    digestTime: '09:00',
    quietStart: '22:00',
    quietEnd: '08:00'
  };
  const notifySettingsKey = (code) => `twotodo.notify.${code}`;
  const notifiedKey = (code) => `twotodo.notified.${code}`;
  const snoozeKey = (code) => `twotodo.snooze.${code}`;
  const digestKey = (code) => `twotodo.digest.${code}`;

  const state = {
    code: null,
    me: null,
    room: null,
    newOwner: null,
    view: 'today',
    search: '',
    hideDone: false,
    status: 'all',
    owner: 'all',
    tag: 'all',
    due: 'all',
    selectMode: false,
    bulkBusy: false,
    syncAt: null,
    syncing: false,
    fullSyncNeeded: false, // 版本跳号过，下一次拉取必须整份校准（带 v 只会拿到 unchanged）
    loadSeq: 0,            // 切空间请求序号：迟到的读响应直接作废
    editingId: null,
    editDraft: null,
    menuTaskId: null,
    menuAnchor: null,
    confirmTaskId: null,
    toastTimer: null,
    searchTimer: null,
    pollTimer: null,
    reminderTimer: null,
    reminders: { due: [], overdue: [] }
  };
  const selectedIds = new Set();
  const templateState = { selected: null, owner: null, busy: false };

  let els = {};
  let deferredInstallPrompt = null;

  // ---------- 工具 ----------

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  const pad = (n) => String(n).padStart(2, '0');

  // 输入法选字时的按键不是提交：兼容 Safari 的 isComposing 与 Chromium 的 229
  function isImeKey(event) {
    return Boolean(event.isComposing || event.keyCode === 229);
  }

  function dayKeyOf(value) {
    const d = new Date(value);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function todayKey() {
    return dayKeyOf(new Date());
  }

  function clockOf(value) {
    const d = new Date(value);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function todayText() {
    const d = new Date();
    return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`;
  }

  function spaceTimeText(value) {
    const d = new Date(value);
    if (dayKeyOf(d) === todayKey()) return `今天 ${clockOf(d)}`;
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    if (dayKeyOf(d) === dayKeyOf(yesterday)) return `昨天 ${clockOf(d)}`;
    const now = new Date();
    if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  }

  function fullDateText(value) {
    const d = new Date(value);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  }

  function groupText(key) {
    const today = todayKey();
    if (key === today) return '今天';
    const y = new Date();
    y.setDate(y.getDate() - 1);
    if (key === dayKeyOf(y)) return '昨天';
    const [year, month, day] = key.split('-').map(Number);
    const now = new Date();
    if (year === now.getFullYear()) return `${month}月${day}日`;
    return `${year}年${month}月${day}日`;
  }

  function tomorrowKey() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return dayKeyOf(d);
  }

  // ---------- 快速录入解析（纯前端规则，不调用模型/接口） ----------

  function matchOwnerName(name, room) {
    const lower = String(name || '').toLowerCase();
    if (!lower) return null;
    if (lower === '共同' || lower === 'shared') return 'shared';
    if (room && room.names) {
      if (room.names.a && lower === String(room.names.a).toLowerCase()) return 'a';
      if (room.names.b && lower === String(room.names.b).toLowerCase()) return 'b';
    }
    return null;
  }

  // 日期识别：严格的月/日/时/分校验，越界整条不认（不截断、不进位、不改写原文）
  const DEFAULT_DUE_HOUR = 23;
  const DEFAULT_DUE_MINUTE = 59;

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }

  function daysInMonth(year, month) {
    const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return days[month - 1];
  }

  // 只用合法年/月/日构造，避免 Date 把 2月30日 自动进位成 3月2日
  function strictDate(year, month, day, hour, minute) {
    if (month < 1 || month > 12) return null;
    if (day < 1 || day > daysInMonth(year, month)) return null;
    if (hour > 23 || minute > 59) return null;
    return new Date(year, month - 1, day, hour, minute, 0, 0);
  }

  // 紧跟日期的时间（允许空格）；缺省 23:59；冒号时间残缺、超长或越界则整条日期作废
  function readClock(text, index) {
    const rest = text.slice(index);
    const m = rest.match(/^\s*(\d{1,2})[:：](\d{2})(?!\d)/);
    if (m) {
      const hour = Number(m[1]);
      const minute = Number(m[2]);
      if (hour > 23 || minute > 59) return null;
      return { hour, minute, length: m[0].length };
    }
    // 像时间但残缺或超长（如「123:45」「18:」「18: 取件」）：整条不认，原文保留
    if (/^\s*\d+[:：]/.test(rest)) return null;
    return { hour: DEFAULT_DUE_HOUR, minute: DEFAULT_DUE_MINUTE, length: 0 };
  }

  // 数字日期必须是独立片段：前后紧贴数字、连字符、斜杠、小数点都不算，避免拆开长编号
  function isStandaloneNumber(text, start, end) {
    const blocked = /[0-9\-/.]/;
    if (start > 0 && blocked.test(text.charAt(start - 1))) return false;
    if (end < text.length && blocked.test(text.charAt(end))) return false;
    return true;
  }

  function dueHit(text, start, end, date) {
    return { start, end, matched: text.slice(start, end), iso: date.toISOString() };
  }

  // 今天 / 明天 / 后天
  function relativeDue(text) {
    const m = text.match(/(今天|明天|后天)/);
    if (!m) return null;
    const start = m.index;
    if (m[1] === '后天' && text.charAt(start - 1) === '大') return null;
    const dateEnd = start + m[0].length;
    const clock = readClock(text, dateEnd);
    if (!clock) return null;
    const offset = m[1] === '今天' ? 0 : m[1] === '明天' ? 1 : 2;
    const now = new Date();
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, clock.hour, clock.minute, 0, 0);
    return dueHit(text, start, dateEnd + clock.length, date);
  }

  // 周X / 下周X：一周从周一开始，「下周」指下一个自然周（周一…周日）
  function weekdayDue(text) {
    const m = text.match(/(下周|周)([一二三四五六日天])/);
    if (!m) return null;
    const start = m.index;
    if (start > 0 && /[上下]/.test(text.charAt(start - 1))) return null;
    const dateEnd = start + m[0].length;
    const clock = readClock(text, dateEnd);
    if (!clock) return null;
    const target = WEEKDAY_INDEX[m[2]];
    const now = new Date();
    let date;
    if (m[1] === '下周') {
      const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + 7);
      date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + target - 1, clock.hour, clock.minute, 0, 0);
    } else {
      const todayIndex = ((now.getDay() + 6) % 7) + 1;
      date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + target - todayIndex, clock.hour, clock.minute, 0, 0);
      if (date.getTime() <= now.getTime()) {
        date = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7, clock.hour, clock.minute, 0, 0);
      }
    }
    return dueHit(text, start, dateEnd + clock.length, date);
  }

  // M月D日（可带 4 位年份）；不带年份时，今年已过则顺延到明年
  function monthDayDue(text) {
    const m = text.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/);
    if (!m) return null;
    const start = m.index;
    if (start > 0 && /\d/.test(text.charAt(start - 1))) return null;
    const dateEnd = start + m[0].length;
    const clock = readClock(text, dateEnd);
    if (!clock) return null;
    const now = new Date();
    const month = Number(m[2]);
    const day = Number(m[3]);
    let date;
    if (m[1]) {
      date = strictDate(Number(m[1]), month, day, clock.hour, clock.minute);
    } else {
      date = strictDate(now.getFullYear(), month, day, clock.hour, clock.minute);
      if (date && date.getTime() <= now.getTime()) {
        date = strictDate(now.getFullYear() + 1, month, day, clock.hour, clock.minute);
      }
    }
    if (!date) return null;
    return dueHit(text, start, dateEnd + clock.length, date);
  }

  // YYYY-MM-DD 优先，其次 M-D / M/D；编号里的片段不认，非法月/日不猜
  function numericDue(text) {
    const isoRe = /(\d{4})-(\d{1,2})-(\d{1,2})/g;
    let m;
    while ((m = isoRe.exec(text))) {
      const start = m.index;
      const dateEnd = start + m[0].length;
      if (!isStandaloneNumber(text, start, dateEnd)) continue;
      const clock = readClock(text, dateEnd);
      if (!clock) continue;
      const date = strictDate(Number(m[1]), Number(m[2]), Number(m[3]), clock.hour, clock.minute);
      if (!date) continue;
      return dueHit(text, start, dateEnd + clock.length, date);
    }
    const shortRe = /(\d{1,2})[-/](\d{1,2})/g;
    while ((m = shortRe.exec(text))) {
      const start = m.index;
      const dateEnd = start + m[0].length;
      if (!isStandaloneNumber(text, start, dateEnd)) continue;
      const clock = readClock(text, dateEnd);
      if (!clock) continue;
      const now = new Date();
      const month = Number(m[1]);
      const day = Number(m[2]);
      let date = strictDate(now.getFullYear(), month, day, clock.hour, clock.minute);
      if (date && date.getTime() <= now.getTime()) {
        date = strictDate(now.getFullYear() + 1, month, day, clock.hour, clock.minute);
      }
      if (!date) continue;
      return dueHit(text, start, dateEnd + clock.length, date);
    }
    return null;
  }

  // 匹配日期词（含可选紧跟的 HH:mm），返回命中区间与 ISO；无命中返回 null
  function matchDueExpression(text) {
    return relativeDue(text) || weekdayDue(text) || monthDayDue(text) || numericDue(text);
  }

  function parseQuickInput(raw, room) {
    let text = String(raw == null ? '' : raw);
    let tag = '';
    let owner = null;
    let dueAt = null;
    const tokens = [];

    // 标签：只取第一个 #标签，并从标题移除
    const tagMatch = text.match(/#([^\s#]{1,12})/);
    if (tagMatch) {
      tag = tagMatch[1];
      text = text.replace(tagMatch[0], ' ');
    }

    // 归属：匹配成员名/共同/shared；匹配不到则保留原文（不从标题移除）
    const ownerMatch = text.match(/@([^\s@]+)/);
    if (ownerMatch) {
      const key = matchOwnerName(ownerMatch[1], room);
      if (key) {
        owner = key;
        text = text.replace(ownerMatch[0], ' ');
      }
    }

    // 日期：命中后按命中区间从标题移除，未识别的文本原样保留
    const due = matchDueExpression(text);
    if (due) {
      dueAt = due.iso;
      text = `${text.slice(0, due.start)} ${text.slice(due.end)}`;
    }

    const title = text.replace(/\s+/g, ' ').trim();
    if (dueAt) tokens.push({ kind: 'due', label: formatDue(dueAt) });
    if (owner) tokens.push({ kind: 'owner', label: `@${ownerLabel(owner)}` });
    if (tag) tokens.push({ kind: 'tag', label: `#${tag}` });

    return { title, tag, owner, dueAt, tokens };
  }

  function formatDue(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const key = dayKeyOf(d);
    const time = clockOf(d);
    if (key === todayKey()) return `今天 ${time}`;
    if (key === tomorrowKey()) return `明天 ${time}`;
    const day = `${d.getMonth() + 1}月${d.getDate()}日`;
    const now = new Date();
    return d.getFullYear() === now.getFullYear() ? `${day} ${time}` : `${d.getFullYear()}年${day} ${time}`;
  }

  function isOverdue(task) {
    if (!task.dueAt) return false;
    if (task.status === 'done' || task.status === 'dropped') return false;
    return Date.parse(task.dueAt) < Date.now();
  }

  function duePillHtml(task) {
    if (!task.dueAt) return '';
    const overdue = isOverdue(task);
    const label = overdue ? `已逾期 · ${formatDue(task.dueAt)}` : formatDue(task.dueAt);
    return `<span class="pill due-pill${overdue ? ' due-overdue' : ''}">${esc(label)}</span>`;
  }

  function toLocalInputValue(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // 编辑弹窗快捷截止时间
  function quickDueAt(kind) {
    const d = new Date();
    if (kind === 'tomorrow') d.setDate(d.getDate() + 1);
    else if (kind === 'later') d.setDate(d.getDate() + 2);
    else if (kind === 'nextMonday') {
      const diff = (1 - d.getDay() + 7) % 7 || 7;
      d.setDate(d.getDate() + diff);
    }
    d.setHours(23, 59, 0, 0);
    return d.toISOString();
  }

  function ownerLabel(owner) {
    if (owner === 'shared') return '共同';
    return (state.room && state.room.names[owner]) || '未知';
  }

  function personName(key) {
    return (state.room && state.room.names[key]) || '';
  }

  async function api(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(path, {
        method: options.method || 'GET',
        headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
        body: options.body,
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(data.error || '请求失败，请稍后再试');
        error.status = response.status;
        throw error;
      }
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('网络有点慢，请稍后再试');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function toast(message, options = {}) {
    clearTimeout(state.toastTimer);
    els.toast.innerHTML = '';
    const text = document.createElement('span');
    text.textContent = message;
    els.toast.appendChild(text);
    if (options.actionLabel && typeof options.onAction === 'function') {
      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'toast-action';
      actionBtn.textContent = options.actionLabel;
      actionBtn.addEventListener('click', () => {
        clearTimeout(state.toastTimer);
        els.toast.hidden = true;
        options.onAction();
      });
      els.toast.appendChild(actionBtn);
    }
    const duration = options.duration || (options.onAction ? 8000 : 2400);
    els.toast.hidden = false;
    state.toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, duration);
  }

  function lsGet(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function lsSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* 隐私模式下可能不可用，不影响当前会话 */
    }
  }

  function lsRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }

  // ---------- 本机空间列表 ----------

  function readSpaces() {
    let list;
    try {
      list = JSON.parse(lsGet(STORAGE_SPACES) || '[]');
    } catch {
      return [];
    }
    if (!Array.isArray(list)) return [];
    return list.filter((item) => item && item.code);
  }

  function writeSpaces(list) {
    list.sort((x, y) => (y.lastUsedAt || 0) - (x.lastUsedAt || 0));
    lsSet(STORAGE_SPACES, JSON.stringify(list.slice(0, MAX_SPACES)));
  }

  function upsertSpace(room) {
    if (!room || !room.code) return;
    const list = readSpaces().filter((item) => item.code !== room.code);
    list.unshift({
      code: room.code,
      name: room.name || '',
      names: room.names || { a: '', b: '' },
      lastUsedAt: Date.now()
    });
    writeSpaces(list);
    renderSpaces();
  }

  function removeSpace(code) {
    writeSpaces(readSpaces().filter((item) => item.code !== code));
    renderSpaces();
  }

  function spaceDisplayName(item) {
    return item.name || `${item.names.a} & ${item.names.b}`;
  }

  async function copyText(text) {    try {
      await navigator.clipboard.writeText(text);
      toast('已复制');
      return;
    } catch {
      /* 回退到旧方式 */
    }
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    helper.remove();
    toast(ok ? '已复制' : '复制失败，请手动选中复制');
  }

  // ---------- 视图切换 ----------

  function show(view) {
    els.boot.hidden = true;
    els.createView.hidden = view !== 'create';
    els.identityView.hidden = view !== 'identity';
    els.mainView.hidden = view !== 'main';
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function showCreate(errorMessage) {
    show('create');
    renderSpaces();
    if (errorMessage) {
      els.joinError.textContent = errorMessage;
      els.joinError.hidden = false;
    } else {
      els.joinError.hidden = true;
    }
    setTimeout(() => els.createA.focus(), 50);
  }

  function renderSpaces() {
    if (!els.spacesList) return;
    const list = readSpaces();
    if (!list.length) {
      els.spacesCard.hidden = true;
      els.spacesList.innerHTML = '';
      return;
    }
    els.spacesCard.hidden = false;
    els.spacesList.innerHTML = list
      .map((item) => {
        const isCurrent = item.code === state.code;
        return `
          <div class="space-row${isCurrent ? ' current' : ''}">
            <div class="space-info">
              <div class="space-name-line">
                <span class="space-name" title="${esc(spaceDisplayName(item))}">${esc(spaceDisplayName(item))}</span>
                ${isCurrent ? '<span class="space-tag">当前</span>' : ''}
              </div>
              <div class="space-meta">
                <span>${esc(item.names.a)} 与 ${esc(item.names.b)}</span>
                <span>清单码 ${esc(item.code)}</span>
                <span>${esc(spaceTimeText(item.lastUsedAt))}</span>
              </div>
            </div>
            <div class="space-actions">
              <button class="btn btn-secondary btn-sm" type="button" data-space-enter="${esc(item.code)}">进入</button>
              <button class="link-btn space-remove" type="button" data-space-remove="${esc(item.code)}">移出</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function showIdentity(room) {
    state.room = room;
    state.code = room.code;
    els.identityHint.innerHTML = `这是 <b>${esc(room.names.a)}</b> 和 <b>${esc(room.names.b)}</b> 的共享清单。<br>选择你自己，之后随时可以切换。`;
    els.identityChoices.innerHTML = ['a', 'b']
      .map((key) => `
        <button class="identity-choice" type="button" data-me="${key}">
          <span>${esc(room.names[key])}</span>
          <span class="hint">是我</span>
        </button>
      `)
      .join('');
    els.identityRoom.textContent = `清单码 ${room.code}`;
    show('identity');
  }

  function applyRoom(room, me) {
    // 换空间：上一空间的选择与未完成批次都不能带过来
    resetBulkState();
    state.room = room;
    state.code = room.code;
    // 换了空间，上一个空间遗留的全量校准标记不再适用
    state.fullSyncNeeded = false;
    state.me = me;
    state.newOwner = me || 'a';
    lsSet(STORAGE_LAST, room.code);
    if (me) lsSet(meKey(room.code), me);
    upsertSpace(room);
    history.replaceState(null, '', `${location.pathname}?r=${encodeURIComponent(room.code)}`);
    if (me) {
      show('main');
      renderMain();
      updateSyncUI();
    } else {
      showIdentity(room);
    }
  }

  function resetRoomState() {
    resetBulkState();
    state.code = null;
    state.room = null;
    state.me = null;
    state.newOwner = null;
    document.title = 'Twofus · 两人份';
  }

  // ---------- 渲染 ----------

  function renderMain() {
    if (!state.room || !state.me) return;
    document.title = `${state.room.names.a} & ${state.room.names.b} · Twofus`;
    els.spaceName.textContent = state.room.name || `${state.room.names.a} & ${state.room.names.b}`;
    els.addAsName.textContent = personName(state.me);
    els.roomCode.textContent = state.code;
    // 同步后清理已不存在的选中项，避免批量计数虚高
    if (selectedIds.size) {
      const validIds = new Set(state.room.tasks.filter((task) => !task.deletedAt).map((task) => task.id));
      Array.from(selectedIds).forEach((id) => {
        if (!validIds.has(id)) selectedIds.delete(id);
      });
    }
    renderIdentitySwitch();
    renderDashboard();
    renderOwnerChips();
    renderViewTabs();
    renderStatusFilters();
    renderOwnerFilters();
    renderFilterTags();
    renderFilterDue();
    renderList();
    renderFilterState();
    maybeShowTour();
    refreshReminders();
  }

  function renderIdentitySwitch() {
    els.identitySwitch.innerHTML = ['a', 'b']
      .map((key) => {
        const active = state.me === key;
        const dot = active ? `<span class="switch-dot ${key}" aria-hidden="true"></span>` : '';
        return `<button type="button" data-me="${key}" aria-pressed="${active}">${dot}${esc(personName(key))}</button>`;
      })
      .join('');
  }

  function renderDashboard() {
    const today = todayKey();
    const tasks = state.room.tasks;
    const todayDone = tasks.filter(
      (task) => task.status === 'done' && task.completedAt && dayKeyOf(task.completedAt) === today
    ).length;
    const todayCreatedList = tasks.filter((task) => dayKeyOf(task.createdAt) === today);
    const todayCreated = todayCreatedList.length;
    const todayCreatedDone = todayCreatedList.filter((task) => task.status === 'done').length;
    const pendingCount = tasks.filter((task) => task.status === 'todo' || task.status === 'doing').length;
    els.todayDate.textContent = todayText();
    els.todayDone.textContent = String(todayDone);
    $('#overviewBrief').textContent = `已完成 ${todayDone} 件`;
    els.dashMeta.textContent = `今日新增 ${todayCreated} 件 · 待办 ${pendingCount} 件`;
    const percent = todayCreated ? Math.round((todayCreatedDone / todayCreated) * 100) : 0;
    els.progressFill.style.width = `${percent}%`;
    els.progressBar.setAttribute('aria-valuenow', String(percent));

    els.personGrid.innerHTML = ['a', 'b']
      .map((key) => {
        const personDoneToday = tasks.filter(
          (task) =>
            task.status === 'done' &&
            task.completedAt &&
            dayKeyOf(task.completedAt) === today &&
            (task.owner === key || task.owner === 'shared')
        ).length;
        const personPending = tasks.filter(
          (task) =>
            (task.status === 'todo' || task.status === 'doing') &&
            (task.owner === key || task.owner === 'shared')
        ).length;
        const streak = countStreak(key);
        return `
          <div class="person-card">
            <div class="person-name">
              <i class="person-dot ${key}"></i>
              <span>${esc(personName(key))}</span>
            </div>
            <p class="person-line">完成 ${personDoneToday} · 待办 ${personPending}</p>
            <button class="streak" type="button" data-streak="${key}" aria-label="连续天数怎么算">
              连续 ${streak} 天
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9"></circle>
                <path d="M12 11v5M12 8h.01"></path>
              </svg>
            </button>
          </div>
        `;
      })
      .join('');
  }

  function countStreak(person) {
    const days = new Set();
    for (const task of state.room.tasks) {
      if (task.status !== 'done' || !task.completedAt) continue;
      if (task.owner === person || task.owner === 'shared') {
        days.add(dayKeyOf(task.completedAt));
      }
    }
    const cursor = new Date();
    if (!days.has(dayKeyOf(cursor))) cursor.setDate(cursor.getDate() - 1);
    let streak = 0;
    while (days.has(dayKeyOf(cursor))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function renderOwnerChips() {
    const selected = state.newOwner || state.me || 'a';
    els.ownerChips.innerHTML = OWNERS
      .map((key) => `<button type="button" data-owner="${key}" aria-pressed="${selected === key}">${esc(ownerLabel(key))}</button>`)
      .join('');
  }

  function renderViewTabs() {
    els.viewTabs.innerHTML = VIEWS
      .map(([key, label]) => `<button type="button" data-view="${key}" aria-pressed="${state.view === key}">${label}</button>`)
      .join('');
  }

  function renderStatusFilters() {
    els.statusFilters.innerHTML = STATUS_FILTERS
      .map(([key, label]) => `<button class="filter-chip" type="button" data-status="${key}" aria-pressed="${state.status === key}">${label}</button>`)
      .join('');
  }

  function renderOwnerFilters() {
    const options = [['all', '全部归属'], ...OWNERS.map((key) => [key, ownerLabel(key)])];
    els.ownerFilters.innerHTML = options
      .map(([key, label]) => `<button class="filter-chip" type="button" data-owner-filter="${key}" aria-pressed="${state.owner === key}">${esc(label)}</button>`)
      .join('');
  }

  function renderFilterTags() {
    const tags = Array.from(
      new Set(
        state.room.tasks
          .filter((task) => !task.deletedAt && task.tag)
          .map((task) => task.tag)
      )
    ).slice(0, 12);
    const options = [['all', '全部标签'], ...tags.map((tag) => [tag, `#${tag}`])];
    els.filterTags.innerHTML = `
      <h4 class="filter-group-title">标签</h4>
      <div class="owner-chips filter-chips" role="group" aria-label="按标签筛选">
        ${options
          .map(([key, label]) => `<button class="filter-chip" type="button" data-tag-filter="${esc(key)}" aria-pressed="${state.tag === key}">${esc(label)}</button>`)
          .join('')}
      </div>`;
  }

  function renderFilterDue() {
    els.filterDue.innerHTML = `
      <h4 class="filter-group-title">截止</h4>
      <div class="owner-chips filter-chips" role="group" aria-label="按截止日期筛选">
        ${DUE_FILTERS
          .map(([key, label]) => `<button class="filter-chip" type="button" data-due-filter="${key}" aria-pressed="${state.due === key}">${label}</button>`)
          .join('')}
      </div>`;
  }

  // ---------- 筛选弹窗 ----------

  function activeFilterChips() {
    const chips = [];
    if (state.status !== 'all') chips.push({ key: 'status', label: STATUS_LABEL[state.status] || '状态' });
    if (state.owner !== 'all') chips.push({ key: 'owner', label: ownerLabel(state.owner) });
    if (state.tag !== 'all') chips.push({ key: 'tag', label: `#${state.tag}` });
    const dueOption = DUE_FILTERS.find(([key]) => key === state.due);
    if (state.due !== 'all' && dueOption) chips.push({ key: 'due', label: dueOption[1] });
    if (state.hideDone) chips.push({ key: 'hide', label: '隐藏已完成' });
    return chips;
  }

  function renderFilterState() {
    const chips = activeFilterChips();
    els.filterCount.textContent = String(chips.length);
    els.filterCount.hidden = !chips.length;
    els.filterBtn.classList.toggle('is-active', chips.length > 0);
    els.hideSwitch.setAttribute('aria-checked', String(state.hideDone));
    if (!chips.length) {
      els.activeFilters.hidden = true;
      els.activeFilters.innerHTML = '';
      return;
    }
    els.activeFilters.hidden = false;
    els.activeFilters.innerHTML =
      chips
        .map(
          (chip) => `
        <span class="active-chip">${esc(chip.label)}<button type="button" data-filter-clear="${chip.key}" aria-label="清除${esc(chip.label)}">×</button></span>`
        )
        .join('') +
      '<button class="link-btn active-clear" type="button" data-filter-clear="all">清除</button>';
  }

  function openFilter() {
    renderStatusFilters();
    renderOwnerFilters();
    renderFilterTags();
    renderFilterDue();
    renderFilterState();
    els.filterModal.hidden = false;
    activateModal(els.filterModal, { initialFocus: els.filterClose });
  }

  function closeFilter() {
    els.filterModal.hidden = true;
    deactivateModal(els.filterModal);
  }

  function resetFilters() {
    state.status = 'all';
    state.owner = 'all';
    state.tag = 'all';
    state.due = 'all';
    state.hideDone = false;
    renderStatusFilters();
    renderOwnerFilters();
    renderFilterTags();
    renderFilterDue();
    renderFilterState();
    renderList();
  }

  function clearFilters() {
    resetFilters();
  }

  function filteredTasks() {
    const today = todayKey();
    let list = state.room.tasks.slice();
    if (state.view === 'today') {
      list = list.filter(
        (task) =>
          dayKeyOf(task.createdAt) === today ||
          task.status === 'todo' ||
          task.status === 'doing'
      );
    } else if (state.view === 'pending') {
      list = list.filter((task) => task.status === 'todo' || task.status === 'doing');
    }
    if (state.status !== 'all') {
      list = list.filter((task) => task.status === state.status);
    }
    if (state.owner !== 'all') {
      list = list.filter((task) => task.owner === state.owner);
    }
    if (state.tag !== 'all') {
      list = list.filter((task) => task.tag === state.tag);
    }
    if (state.due !== 'all') {
      const now = Date.now();
      const today = todayKey();
      list = list.filter((task) => {
        if (state.due === 'today') return Boolean(task.dueAt) && dayKeyOf(task.dueAt) === today;
        if (state.due === 'overdue') {
          return Boolean(task.dueAt) &&
            Date.parse(task.dueAt) < now &&
            task.status !== 'done' &&
            task.status !== 'dropped';
        }
        if (state.due === 'none') return !task.dueAt;
        return true;
      });
    }
    const query = state.search.trim().toLowerCase();
    if (query) {
      list = list.filter((task) => `${task.title} ${task.note || ''}`.toLowerCase().includes(query));
    }
    return list;
  }

  function renderSampleBanner() {
    if (!state.room) return;
    const samples = state.room.tasks.filter((task) => task.title.startsWith('示例 · '));
    if (!samples.length) {
      els.sampleBanner.hidden = true;
      els.sampleBanner.innerHTML = '';
      return;
    }
    els.sampleBanner.hidden = false;
    els.sampleBanner.innerHTML = `
      <span>这 ${samples.length} 条是示例待办，可以一键清空</span>
      <button class="link-btn" type="button" data-clear-samples>清空示例</button>
    `;
  }

  async function clearSamples() {
    if (!state.room) return;
    const samples = state.room.tasks.filter((task) => task.title.startsWith('示例 · '));
    if (!samples.length) return;
    try {
      for (const task of samples) {
        await api(`/api/rooms/${state.code}/tasks/${task.id}`, {
          method: 'DELETE',
          body: JSON.stringify({ actor: state.me })
        });
      }
      toast('已清空示例待办');
      await sync();
    } catch (error) {
      toast(error.message);
      sync();
    }
  }

  function renderList() {
    if (!state.room) return;
    renderSampleBanner();
    const all = filteredTasks();
    const hiddenCount = all.filter((task) => task.status === 'done' || task.status === 'dropped').length;
    els.hideSwitch.setAttribute('aria-checked', String(state.hideDone));

    let list = all;
    if (state.hideDone) {
      list = list.filter((task) => task.status !== 'done' && task.status !== 'dropped');
    }
    $('#visibleTasks').textContent = `${list.length} 件`;

    if (!list.length) {
      els.listArea.innerHTML = emptyHtml(hiddenCount);
      return;
    }

    const groups = new Map();
    for (const task of list) {
      const key = dayKeyOf(task.createdAt);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(task);
    }
    const keys = Array.from(groups.keys()).sort((x, y) => (x < y ? 1 : -1));

    els.listArea.innerHTML = keys
      .map((key) => {
        const tasks = groups.get(key).slice().sort((x, y) => {
          const ox = Number.isFinite(x.order) ? x.order : 0;
          const oy = Number.isFinite(y.order) ? y.order : 0;
          if (ox !== oy) return ox - oy;
          const rank = (STATUS_RANK[x.status] ?? 9) - (STATUS_RANK[y.status] ?? 9);
          if (rank !== 0) return rank;
          return new Date(x.createdAt) - new Date(y.createdAt);
        });
        return `
          <section class="task-group">
            <div class="group-head">
              <h2><button type="button" class="day-toggle" data-day="${key}" aria-expanded="${!foldedDays.has(foldKey(key))}" aria-controls="day-${key}">${groupText(key)}<span>${tasks.length} 件</span></button></h2>
            </div>
            <div class="task-list" id="day-${key}" ${foldedDays.has(foldKey(key)) ? 'hidden' : ''}>
              ${tasks.map(taskHtml).join('')}
            </div>
          </section>
        `;
      })
      .join('');

    syncDragState();
    renderBulkBar();
  }

  function emptyHtml(hiddenCount) {
    const isFiltering =
      state.hideDone ||
      Boolean(state.search.trim()) ||
      state.status !== 'all' ||
      state.owner !== 'all' ||
      state.tag !== 'all' ||
      state.due !== 'all';
    if (isFiltering) {
      const title = hiddenCount && state.hideDone ? '已隐藏所有完成项' : '没有符合条件的待办';
      const desc =
        hiddenCount && state.hideDone
          ? '关掉「隐藏已完成」或清除筛选，就能看到它们。'
          : '换个关键词或筛选试试。';
      return `<div class="empty"><b>${title}</b>${desc}
        <div class="empty-actions"><button class="btn btn-secondary btn-sm" type="button" data-empty="clear">清除筛选</button></div></div>`;
    }
    let title = '还没有待办';
    let desc = '记下第一件小事，或者把对方拉进来一起用。';
    if (state.view === 'today') {
      title = '今天还没有要做的';
      desc = '在上面记一件小事，或者去「全部」看看。';
    } else if (state.view === 'pending') {
      title = '没有待办的清单';
      desc = '都完成了，或者去「全部」看看。';
    }
    return `<div class="empty"><b>${title}</b>${desc}
      <div class="empty-actions">
        <button class="btn btn-primary btn-sm" type="button" data-empty="add">添加第一件事</button>
        <button class="btn btn-secondary btn-sm" type="button" data-empty="invite">邀请对方</button>
      </div></div>`;
  }

  function dragEnabled() {
    if (state.selectMode) return false;
    if (state.hideDone || state.search.trim()) return false;
    return state.status === 'all' && state.owner === 'all' && state.tag === 'all' && state.due === 'all';
  }

  function taskHtml(task) {
    const createdBy = personName(task.createdBy) || '';
    const tagHtml = task.tag
      ? `<button type="button" class="pill tag-pill" data-action="tag-filter" data-tag="${esc(task.tag)}">#${esc(task.tag)}</button>`
      : '';
    const meta = [
      `<span class="pill owner-${task.owner}">${esc(ownerLabel(task.owner))}</span>`,
      `<span class="pill status-${task.status}">${STATUS_LABEL[task.status]}</span>`,
      tagHtml,
      duePillHtml(task),
      `<span class="meta-time">${esc(createdBy)} 添加 · ${clockOf(task.createdAt)}</span>`
    ].filter(Boolean);
    if (task.status === 'done' && task.completedAt) {
      meta.push(`<span class="meta-time">完成 ${clockOf(task.completedAt)}</span>`);
    }
    if (task.status === 'dropped' && task.droppedAt) {
      meta.push(`<span class="meta-time">放弃 ${clockOf(task.droppedAt)}</span>`);
    }
    const toggleLabel = task.status === 'done' || task.status === 'dropped'
      ? `恢复「${task.title}」为待办`
      : `完成「${task.title}」`;

    const checkboxHtml = state.selectMode
      ? `<input type="checkbox" class="task-select" data-action="select" ${selectedIds.has(task.id) ? 'checked' : ''} aria-label="选择「${esc(task.title)}」">`
      : '';
    const moveHtml = touchMoveId === task.id
      ? `<span class="task-move">
          <button type="button" class="task-move-btn" data-action="move-up" aria-label="上移「${esc(task.title)}」">▲</button>
          <button type="button" class="task-move-btn" data-action="move-down" aria-label="下移「${esc(task.title)}」">▼</button>
        </span>`
      : '';
    const dragHtml = `<button type="button" class="task-drag" data-action="drag" aria-label="拖动排序「${esc(task.title)}」" title="拖动排序">⋮⋮</button>${moveHtml}`;
    const classes = [
      'task',
      task.status,
      state.selectMode ? 'is-selecting' : '',
      dragEnabled() ? 'is-draggable' : ''
    ].filter(Boolean).join(' ');

    return `
      <article class="${classes}" data-id="${task.id}">
        ${checkboxHtml}
        ${dragHtml}
        <button class="task-check" type="button" data-action="toggle" aria-label="${esc(toggleLabel)}">
          <svg class="ic-check" viewBox="0 0 24 24" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"></path></svg>
          <svg class="ic-x" viewBox="0 0 24 24" fill="none" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"></path></svg>
        </button>
        <div class="task-main">
          <button class="task-title" type="button" data-action="edit">${esc(task.title)}</button>
          ${task.note ? `<p class="task-note">${esc(task.note)}</p>` : ''}
          <div class="task-meta">${meta.join('')}</div>
        </div>
        <button class="task-more" type="button" data-action="menu" aria-label="更多操作：${esc(task.title)}" aria-haspopup="menu" aria-expanded="false">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6"></circle><circle cx="12" cy="12" r="1.6"></circle><circle cx="19" cy="12" r="1.6"></circle></svg>
        </button>
      </article>
    `;
  }

  // ---------- 同步 ----------

  function updateSyncUI(mode) {
    if (mode === 'syncing') {
      els.syncText.textContent = '同步中…';
    } else if (mode === 'error') {
      els.syncText.textContent = '同步失败';
    } else {
      els.syncText.textContent = state.syncAt ? `已同步 ${clockOf(state.syncAt)}` : '已同步';
    }
    els.refreshBtn.classList.toggle('spinning', mode === 'syncing');
    els.refreshBtn.classList.toggle('error', mode === 'error');
  }

  function showSyncBanner(kind) {
    els.syncBannerText.textContent = kind === 'offline'
      ? '网络已断开，当前显示的是上次同步的内容。'
      : '同步失败，数据可能不是最新。';
    els.syncBanner.hidden = false;
  }

  function hideSyncBanner() {
    els.syncBanner.hidden = true;
  }

  // 乱序回包：本地版本已经更新，响应里的旧版本不能再往回调
  function isStaleVersion(version) {
    return (
      typeof version === 'number' &&
      !!state.room &&
      typeof state.room.version === 'number' &&
      version < state.room.version
    );
  }

  // 局部回包版本协调：只前进 1 说明写的就是本次改动；跳号说明漏掉了对方的写入，需整份校准
  function commitLocalVersion(code, baseVersion, data) {
    if (!state.room || code !== state.code || typeof data.version !== 'number') return;
    if (isStaleVersion(data.version)) return;
    state.room.version = data.version;
    state.room.updatedAt = data.updatedAt;
    state.syncAt = new Date();
    if (typeof baseVersion === 'number' && data.version > baseVersion + 1) requestFullSync();
  }

  // 完整回包（改名 / 清理 / 导入等）统一走这里：校验空间归属，且乱序旧快照不回退
  function applyRoomSnapshot(code, room) {
    if (!state.room || code !== state.code || !room) return false;
    if (isStaleVersion(room.version)) return false;
    state.room = room;
    state.syncAt = new Date();
    state.fullSyncNeeded = false;
    return true;
  }

  function requestFullSync() {
    if (!state.code) return;
    state.fullSyncNeeded = true;
    sync();
  }

  async function sync(manual = false) {
    if (!state.code || state.syncing) return;
    const code = state.code;
    state.syncing = true;
    updateSyncUI('syncing');
    let followUp = false;
    try {
      // 跳过版本后带 v 只会拿到 unchanged，必须整份拉取
      const v = state.fullSyncNeeded ? null : state.room && state.room.version;
      const path = v
        ? `/api/rooms/${code}?v=${encodeURIComponent(v)}`
        : `/api/rooms/${code}`;
      const data = await api(path);
      // 迟到的读响应：等待期间已切到别的空间，旧空间的数据不能写回来
      if (code !== state.code || !state.room) return;
      if (data.unchanged) {
        state.syncAt = new Date();
        hideSyncBanner();
        updateSyncUI('ok');
        if (manual) toast('已是最新');
        followUp = state.fullSyncNeeded;
        return;
      }
      const incomingVersion = data.room ? data.room.version : null;
      const currentVersion = state.room.version;
      // 过期响应不回退：本地已拿到更新的版本，旧快照不覆盖，全量标记留给下一轮
      if (
        typeof incomingVersion === 'number' &&
        typeof currentVersion === 'number' &&
        incomingVersion < currentVersion
      ) {
        state.syncAt = new Date();
        hideSyncBanner();
        updateSyncUI('ok');
        followUp = state.fullSyncNeeded;
        return;
      }
      state.fullSyncNeeded = false;
      state.room = data.room;
      state.syncAt = new Date();
      syncSpaceMeta(data.room);
      if (state.editingId && !state.room.tasks.some((task) => task.id === state.editingId)) {
        closeEdit();
      }
      renderMain();
      hideSyncBanner();
      updateSyncUI('ok');
    } catch (error) {
      // 迟到的错误响应：请求发出后已切空间，旧空间的 404/410 不能把当前空间踢出
      if (code !== state.code || !state.room) return;
      if (error.status === 404) {
        roomLost('清单不存在或已失效');
      } else if (error.status === 410) {
        roomLost('这个空间已注销');
      } else {
        updateSyncUI('error');
        showSyncBanner(navigator.onLine === false ? 'offline' : 'error');
        if (manual) toast(error.message);
      }
    } finally {
      state.syncing = false;
      // 本轮出发时还是增量、途中才发现跳号：立刻补一次全量，不必等 8 秒轮询
      if (followUp && state.fullSyncNeeded && state.code) {
        setTimeout(() => {
          if (state.fullSyncNeeded && state.code) sync();
        }, 0);
      }
    }
  }

  function syncSpaceMeta(room) {
    const stored = readSpaces().find((item) => item.code === room.code);
    if (
      !stored ||
      stored.name !== room.name ||
      stored.names.a !== room.names.a ||
      stored.names.b !== room.names.b
    ) {
      upsertSpace(room);
    }
  }

  function roomLost(message) {
    const code = state.code;
    const text = message || '清单不存在或已失效';
    [els.editModal, els.confirmModal, els.settingsModal, els.roomDeleteModal, els.filterModal, els.tourModal, els.reminderModal, els.activityModal, els.weeklyModal, els.trashModal]
      .forEach((modal) => {
        if (modal && !modal.hidden) {
          modal.hidden = true;
          deactivateModal(modal);
        }
      });
    closeMenu();
    hideSyncBanner();
    toast(text);
    if (code) {
      removeSpace(code);
      lsRemove(meKey(code));
    }
    lsRemove(STORAGE_LAST);
    resetRoomState();
    history.replaceState(null, '', location.pathname);
    showCreate(`${text}，请重新创建或加入。`);
  }

  function startPolling() {
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (!document.hidden) sync();
    }, 8000);
  }

  // ---------- 创建 / 加入 ----------

  async function createRoom() {
    const nameA = els.createA.value.trim();
    const nameB = els.createB.value.trim();
    els.createError.hidden = true;
    if (!nameA || !nameB) {
      els.createError.textContent = '请把两个名字都填上。';
      els.createError.hidden = false;
      return;
    }
    if (nameA === nameB) {
      els.createError.textContent = '两个人的名字要不一样。';
      els.createError.hidden = false;
      return;
    }
    const original = els.createBtn.textContent;
    els.createBtn.disabled = true;
    els.createBtn.textContent = '创建中…';
    try {
      const data = await api('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ nameA, nameB, withSamples: els.withSamples.checked })
      });
      if (data.ownerToken) lsSet(ownerKey(data.room.code), data.ownerToken);
      state.syncAt = new Date();
      applyRoom(data.room, 'a');
    } catch (error) {
      els.createError.textContent = error.message;
      els.createError.hidden = false;
    } finally {
      els.createBtn.disabled = false;
      els.createBtn.textContent = original;
    }
  }

  async function joinRoom() {
    const code = els.joinCode.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    els.joinError.hidden = true;
    if (code.length !== 6) {
      els.joinError.textContent = '邀请码是 6 位字母或数字。';
      els.joinError.hidden = false;
      return;
    }
    const original = els.joinBtn.textContent;
    els.joinBtn.disabled = true;
    els.joinBtn.textContent = '查找中…';
    try {
      const data = await api(`/api/rooms/${code}`);
      const stored = lsGet(meKey(code));
      const me = stored === 'a' || stored === 'b' ? stored : null;
      state.syncAt = new Date();
      applyRoom(data.room, me);
    } catch (error) {
      els.joinError.textContent = error.message;
      els.joinError.hidden = false;
    } finally {
      els.joinBtn.disabled = false;
      els.joinBtn.textContent = original;
    }
  }

  async function loadRoom(code) {
    const seq = (state.loadSeq += 1);
    const from = state.code;
    try {
      const data = await api(`/api/rooms/${code}`);
      // 迟到的读响应：已被更新的切空间请求取代，或用户已去了别的空间
      if (seq !== state.loadSeq) return;
      if (state.code !== from && state.code !== code) return;
      const stored = lsGet(meKey(code));
      const me = stored === 'a' || stored === 'b' ? stored : null;
      state.syncAt = new Date();
      applyRoom(data.room, me);
    } catch (error) {
      if (seq !== state.loadSeq) return;
      if (state.code && state.code !== code) return;
      if (error.status === 404 || error.status === 410) {
        removeSpace(code);
        lsRemove(STORAGE_LAST);
        history.replaceState(null, '', location.pathname);
        showCreate(error.message || '这个邀请码不存在或已失效。');
      } else {
        showCreate();
        toast(error.message);
      }
    }
  }

  // ---------- 待办操作 ----------

  function findTask(id) {
    return state.room ? state.room.tasks.find((task) => task.id === id) : null;
  }

  function renderQuickPreview() {
    const parsed = parseQuickInput(els.newTitle.value, state.room);
    if (!parsed.tokens.length) {
      els.quickPreview.hidden = true;
      els.quickPreview.innerHTML = '';
      return;
    }
    els.quickPreview.hidden = false;
    els.quickPreview.innerHTML = parsed.tokens
      .map((token) => `<span class="quick-chip" data-kind="${token.kind}">${esc(token.label)}</span>`)
      .join('');
  }

  // 在途新增只允许一次；失败后在 finally 释放，输入保留可重试
  let addingTask = false;

  // 异步回包所属空间判定：F3 的迟到响应保护沿用同一上下文
  function isRoomContextCurrent(code) {
    return Boolean(state.room) && code === state.code;
  }

  async function addTask() {
    if (addingTask) return;
    const parsed = parseQuickInput(els.newTitle.value, state.room);
    if (!parsed.title) {
      els.newTitle.focus();
      return;
    }
    // 快照：响应回来时只清理本次提交过且没被改动的输入；version 用于识别跳号
    const submitted = {
      code: state.code,
      version: state.room ? state.room.version : null,
      title: els.newTitle.value,
      note: els.newNote.value
    };
    const note = submitted.note.trim();
    // 明确的 @归属 覆盖归属 chip；否则用 chip / 当前身份
    const owner = parsed.owner || state.newOwner || state.me;
    addingTask = true;
    els.addBtn.disabled = true;
    try {
      const data = await api(`/api/rooms/${submitted.code}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: parsed.title,
          note,
          owner,
          createdBy: state.me,
          actor: state.me,
          tag: parsed.tag,
          dueAt: parsed.dueAt
        })
      });
      // 先校验上下文，再做任何 DOM 清理或焦点操作
      if (!isRoomContextCurrent(submitted.code)) return;
      const titleUnchanged = els.newTitle.value === submitted.title;
      const noteUnchanged = els.newNote.value === submitted.note;
      if (titleUnchanged) els.newTitle.value = '';
      if (noteUnchanged) {
        els.newNote.value = '';
        collapseNote();
      }
      if (titleUnchanged || noteUnchanged) renderQuickPreview();
      // 期间若已做过全量校准，这条可能已在列表里，按 id 去重
      if (!state.room.tasks.some((task) => task.id === data.task.id)) state.room.tasks.push(data.task);
      commitLocalVersion(submitted.code, submitted.version, data);
      renderDashboard();
      renderFilterTags();
      renderList();
      updateSyncUI();
      if (titleUnchanged && (document.activeElement === els.newTitle || document.activeElement === els.addBtn || document.activeElement === document.body)) {
        els.newTitle.focus();
      }
    } catch (error) {
      // 迟到的旧空间失败不提示到新空间
      if (isRoomContextCurrent(submitted.code)) toast(error.message);
    } finally {
      addingTask = false;
      els.addBtn.disabled = false;
    }
  }

  async function patchTask(id, patch) {
    const task = findTask(id);
    if (!task) return false;
    const before = { ...task };
    const code = state.code;
    const baseVersion = state.room ? state.room.version : null;
    Object.assign(task, patch);
    if (patch.status === 'done') task.completedAt = new Date().toISOString();
    if (patch.status && patch.status !== 'done') task.completedAt = null;
    if (patch.status === 'dropped') task.droppedAt = new Date().toISOString();
    if (patch.status && patch.status !== 'dropped') task.droppedAt = null;
    renderDashboard();
    renderList();
    try {
      const data = await api(`/api/rooms/${state.code}/tasks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...patch, actor: state.me })
      });
      if (code !== state.code || !state.room) return true;
      const index = state.room.tasks.findIndex((item) => item.id === id);
      // 旧回包不覆盖更新的任务快照
      if (index >= 0 && !isStaleVersion(data.version)) state.room.tasks[index] = data.task;
      commitLocalVersion(code, baseVersion, data);
      renderDashboard();
      renderList();
      updateSyncUI();
      return true;
    } catch (error) {
      Object.assign(task, before);
      renderDashboard();
      renderList();
      if (error.status === 404) {
        toast('这条待办已被对方删除，已为你刷新');
      } else {
        toast(error.message);
      }
      sync();
      return false;
    }
  }

  async function removeTask(id) {
    const index = state.room.tasks.findIndex((task) => task.id === id);
    const task = index >= 0 ? state.room.tasks[index] : null;
    if (!task) return;
    const code = state.code;
    const baseVersion = state.room.version;
    state.room.tasks.splice(index, 1);
    renderDashboard();
    renderList();
    try {
      const data = await api(`/api/rooms/${code}/tasks/${id}`, {
        method: 'DELETE',
        body: JSON.stringify({ actor: state.me })
      });
      if (code !== state.code || !state.room) return;
      commitLocalVersion(code, baseVersion, data);
      updateSyncUI();
      const undo = async () => {
        try {
          const restoreBase = state.room ? state.room.version : null;
          const restored = await api(`/api/rooms/${code}/tasks/${id}/restore`, {
            method: 'POST',
            body: JSON.stringify({ actor: state.me })
          });
          if (code !== state.code || !state.room) return;
          // 恢复期间若已同步回这条，不重复插入
          if (!state.room.tasks.some((item) => item.id === id)) {
            const at = Math.min(index, state.room.tasks.length);
            state.room.tasks.splice(at, 0, restored.task);
          }
          commitLocalVersion(code, restoreBase, restored);
          renderDashboard();
          renderList();
          updateSyncUI();
          toast('已恢复');
        } catch (error) {
          toast(error.message);
          sync();
        }
      };
      toast('已删除', { actionLabel: '撤销', onAction: undo, duration: 8000 });
    } catch (error) {
      if (code !== state.code || !state.room) return;
      state.room.tasks.splice(Math.min(index, state.room.tasks.length), 0, task);
      renderDashboard();
      renderList();
      if (error.status === 404) {
        toast('这条待办已被对方删除，已为你刷新');
        sync();
      } else {
        toast(error.message);
      }
    }
  }

  // ---------- 新增表单 ----------

  function expandNote() {
    els.newNote.hidden = false;
    els.noteToggle.textContent = '收起备注';
    els.noteToggle.setAttribute('aria-expanded', 'true');
  }

  function collapseNote() {
    els.newNote.hidden = true;
    els.noteToggle.textContent = '+ 加备注';
    els.noteToggle.setAttribute('aria-expanded', 'false');
  }

  // ---------- 语音输入（Web Speech API 封装） ----------

  const VOICE_ERROR_TEXT = {
    unsupported: '当前浏览器不支持语音输入，请用 Chrome / Edge，或继续手动输入',
    denied: '麦克风权限被拒绝，请在浏览器设置中允许后重试',
    'no-speech': '没听清，可以再说一次',
    network: '网络异常，语音识别需要联网，请检查后重试',
    generic: '语音识别出错了，请重试'
  };

  // 懒加载：每次启动时再读取，便于验收脚本在点击前注入假 SpeechRecognition
  function getSpeechRecognitionCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function createVoiceInput({ inputEl, buttonEl, labelEl, statusEl, onError, onState }) {
    let recognition = null;
    let recording = false;
    let manualStop = false;
    let restartCount = 0;
    let baseText = '';
    let finalBuffer = '';
    let rendering = false;

    const joinParts = (...parts) => parts
      .map((part) => String(part || '').trim())
      .filter(Boolean)
      .join(' ');

    function renderValue(interim) {
      rendering = true;
      inputEl.value = joinParts(baseText, finalBuffer, interim);
      rendering = false;
    }

    function setRecording(on) {
      recording = on;
      buttonEl.classList.toggle('recording', on);
      buttonEl.setAttribute('aria-pressed', String(on));
      if (labelEl) labelEl.textContent = on ? '停止' : '语音';
      if (statusEl) statusEl.hidden = !on;
      if (typeof onState === 'function') onState(on);
    }

    // 置灰但不禁用：禁用态无法点击，也就无法弹出「不支持」提示，且会挡住假实现注入后的验收
    function markUnsupported() {
      buttonEl.classList.add('is-unsupported');
      buttonEl.title = '当前浏览器不支持语音输入';
    }

    function finish() {
      if (!recording) return;
      setRecording(false);
      delete inputEl.dataset.interim;
      renderValue('');
      inputEl.focus({ preventScroll: true });
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function buildRecognition() {
      const instance = new (getSpeechRecognitionCtor())();
      instance.lang = 'zh-CN';
      instance.continuous = true;
      instance.interimResults = true;
      instance.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = result[0] ? result[0].transcript : '';
          if (result.isFinal) finalBuffer = joinParts(finalBuffer, transcript);
          else interim += transcript;
        }
        inputEl.dataset.interim = interim;
        renderValue(interim);
      };
      instance.onerror = (event) => {
        const code = event && event.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          manualStop = true;
          onError('denied');
        } else if (code === 'no-speech') {
          onError('no-speech');
        } else if (code === 'network') {
          onError('network');
        } else if (code === 'abort' || code === 'canceled') {
          /* 主动停止引发的中断，不提示 */
        } else {
          onError('generic');
        }
      };
      instance.onend = () => {
        // 用户未手动停止时自动重启，最多 2 次，避免静默中断与死循环
        if (!manualStop && restartCount < MAX_VOICE_RESTART) {
          restartCount += 1;
          try {
            instance.start();
            return;
          } catch {
            /* 重启失败则收尾，回到可重试状态 */
          }
        }
        finish();
      };
      return instance;
    }

    function start() {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        markUnsupported();
        onError('unsupported');
        return;
      }
      buttonEl.classList.remove('is-unsupported');
      buttonEl.removeAttribute('title');
      manualStop = false;
      restartCount = 0;
      baseText = inputEl.value;
      finalBuffer = '';
      delete inputEl.dataset.interim;
      recognition = buildRecognition();
      try {
        recognition.start();
        setRecording(true);
      } catch {
        setRecording(false);
        onError('generic');
      }
    }

    function stop() {
      manualStop = true;
      if (recognition) {
        try {
          recognition.stop();
          return;
        } catch {
          /* ignore，直接收尾 */
        }
      }
      finish();
    }

    // 用户手动编辑后，后续语音结果追加到编辑后的文本末尾
    inputEl.addEventListener('input', () => {
      if (rendering || !recording) return;
      baseText = inputEl.value;
      finalBuffer = '';
      delete inputEl.dataset.interim;
    });

    buttonEl.addEventListener('click', () => {
      if (recording) stop();
      else start();
    });

    if (!getSpeechRecognitionCtor()) markUnsupported();

    return {
      supported: () => Boolean(getSpeechRecognitionCtor()),
      isRecording: () => recording,
      start,
      stop
    };
  }

  // ---------- 弹窗焦点管理 ----------

  const FOCUSABLE_SELECTOR = [
    'input:not([type=hidden]):not([disabled])',
    'button:not([disabled])',
    '[href]',
    '[tabindex]:not([tabindex="-1"])'
  ].join(',');

  const modalStack = [];

  function isFocusableVisible(el) {
    if (!el || el.disabled || el.hidden) return false;
    if (el.getAttribute('tabindex') === '-1') return false;
    return el.offsetParent !== null || el.getClientRects().length > 0;
  }

  function modalFocusable(modal) {
    const card = modal.querySelector('.modal-card') || modal;
    return $$(FOCUSABLE_SELECTOR, card).filter(isFocusableVisible);
  }

  function activateModal(modal, { initialFocus } = {}) {
    modal._lastFocus = document.activeElement;
    if (!modalStack.includes(modal)) modalStack.push(modal);

    modal._onKeyDown = (event) => {
      if (modalStack[modalStack.length - 1] !== modal) return;
      if (event.key !== 'Tab') return;
      const items = modalFocusable(modal);
      if (!items.length) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !modal.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !modal.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    modal.addEventListener('keydown', modal._onKeyDown);

    // 强制一次布局，确保刚取消 hidden 的弹窗内元素已可聚焦；不依赖可能被节流的 rAF
    void modal.offsetHeight;
    const target = isFocusableVisible(initialFocus)
      ? initialFocus
      : modalFocusable(modal)[0];
    if (target) target.focus({ preventScroll: true });
  }

  function deactivateModal(modal) {
    if (modal._onKeyDown) {
      modal.removeEventListener('keydown', modal._onKeyDown);
      modal._onKeyDown = null;
    }
    const index = modalStack.indexOf(modal);
    if (index >= 0) modalStack.splice(index, 1);
    const last = modal._lastFocus;
    modal._lastFocus = null;
    if (last && document.contains(last) && isFocusableVisible(last)) {
      last.focus({ preventScroll: true });
    }
  }

  // ---------- 菜单 ----------

  function closeMenu() {
    if (els.taskMenu.hidden) return;
    els.taskMenu.hidden = true;
    state.menuTaskId = null;
    const anchor = state.menuAnchor;
    state.menuAnchor = null;
    if (anchor) {
      anchor.setAttribute('aria-expanded', 'false');
      if (document.contains(anchor)) anchor.focus({ preventScroll: true });
    }
  }

  function openMenu(id, anchor) {
    const task = findTask(id);
    if (!task) return;
    state.menuTaskId = id;
    state.menuAnchor = anchor;
    const items = [['edit', '编辑', '']];
    if (task.status !== 'doing') items.push(['doing', '标记进行中', '']);
    if (task.status !== 'todo') items.push(['todo', '标记待办', '']);
    if (task.status !== 'dropped') items.push(['dropped', '标记放弃', '']);
    items.push(['delete', '删除', 'danger']);
    els.taskMenu.innerHTML = items
      .map(([action, label, cls]) => `<button type="button" data-menu="${action}" class="${cls}" role="menuitem">${label}</button>`)
      .join('');
    els.taskMenu.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const width = els.taskMenu.offsetWidth;
    const height = els.taskMenu.offsetHeight;
    let left = rect.right - width;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    let top = rect.bottom + 6;
    if (top + height > window.innerHeight - 8) {
      top = rect.top - height - 6;
    }
    els.taskMenu.style.left = `${left}px`;
    els.taskMenu.style.top = `${Math.max(8, top)}px`;
    anchor.setAttribute('aria-expanded', 'true');
    const firstItem = els.taskMenu.querySelector('button');
    if (firstItem) firstItem.focus();
  }

  // ---------- 编辑弹窗 ----------

  function renderEditChips() {
    const draft = state.editDraft;
    els.editOwnerChips.innerHTML = OWNERS
      .map((key) => `<button type="button" data-edit-owner="${key}" aria-pressed="${draft.owner === key}">${esc(ownerLabel(key))}</button>`)
      .join('');
    els.editStatusChips.innerHTML = Object.entries(STATUS_LABEL)
      .map(([key, label]) => `<button type="button" data-edit-status="${key}" aria-pressed="${draft.status === key}">${label}</button>`)
      .join('');
  }

  const EDIT_DUE_OPTIONS = [
    ['today', '今天 23:59'],
    ['tomorrow', '明天 23:59'],
    ['later', '后天 23:59'],
    ['nextMonday', '下周一 23:59'],
    ['clear', '清除']
  ];

  function renderEditDueChips() {
    els.editDueChips.innerHTML = EDIT_DUE_OPTIONS
      .map(([kind, label]) => `<button type="button" class="filter-chip" data-due-quick="${kind}">${label}</button>`)
      .join('');
  }

  function setEditDue(iso) {
    if (!state.editDraft) return;
    state.editDraft.dueAt = iso;
    els.editDueInput.value = toLocalInputValue(iso);
  }

  function openEdit(id) {
    const task = findTask(id);
    if (!task) return;
    state.editingId = id;
    state.editDraft = {
      owner: task.owner,
      status: task.status,
      tag: task.tag || '',
      dueAt: task.dueAt || null
    };
    els.editTitleInput.value = task.title;
    els.editNoteInput.value = task.note || '';
    els.editTagInput.value = task.tag || '';
    els.editDueInput.value = toLocalInputValue(task.dueAt);
    renderEditChips();
    renderEditDueChips();
    els.editModal.hidden = false;
    activateModal(els.editModal, { initialFocus: els.editTitleInput });
    requestAnimationFrame(() => els.editTitleInput.select());
  }

  function closeEdit() {
    els.editModal.hidden = true;
    deactivateModal(els.editModal);
    state.editingId = null;
    state.editDraft = null;
  }

  async function saveEdit() {
    const id = state.editingId;
    const task = findTask(id);
    if (!task || !state.editDraft) return;
    const title = els.editTitleInput.value.trim();
    if (!title) {
      els.editTitleInput.focus();
      toast('标题不能为空');
      return;
    }
    const tag = els.editTagInput.value.trim().slice(0, MAX_TAG);
    const dueRaw = els.editDueInput.value;
    const dueAt = dueRaw ? new Date(dueRaw).toISOString() : null;
    const original = els.editSave.textContent;
    els.editSave.disabled = true;
    els.editSave.textContent = '保存中…';
    try {
      const ok = await patchTask(id, {
        title,
        note: els.editNoteInput.value.trim(),
        owner: state.editDraft.owner,
        status: state.editDraft.status,
        tag,
        dueAt
      });
      if (ok) {
        renderFilterTags();
        closeEdit();
      }
    } finally {
      els.editSave.disabled = false;
      els.editSave.textContent = original;
    }
  }

  // ---------- 邀请链接 ----------

  function inviteLink() {
    return `${location.origin}${location.pathname}?r=${encodeURIComponent(state.code)}`;
  }

  function focusInviteSection() {
    const section = els.settingsInviteSection;
    if (!section) return;
    section.open = true;
    setTimeout(() => section.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }

  // ---------- 新手引导 ----------

  let tourStep = 0;
  const tourSeen = new Set();

  function maybeShowTour() {
    if (!state.code || !els.tourModal || !els.tourModal.hidden) return;
    if (tourSeen.has(state.code) || lsGet(onboardedKey(state.code))) return;
    openTour(false);
  }

  function openTour(force) {
    if (force && state.code) {
      lsRemove(onboardedKey(state.code));
      tourSeen.delete(state.code);
    }
    tourStep = 0;
    renderTourStep();
    els.tourModal.hidden = false;
    activateModal(els.tourModal, { initialFocus: els.tourNext });
  }

  function renderTourStep() {
    const step = TOUR_STEPS[tourStep];
    els.tourHeading.textContent = step.title;
    els.tourText.textContent = step.text;
    els.tourPrev.hidden = tourStep === 0;
    els.tourNext.textContent = tourStep === TOUR_STEPS.length - 1 ? '开始使用' : '下一步';
  }

  function tourGoNext() {
    if (tourStep < TOUR_STEPS.length - 1) {
      tourStep += 1;
      renderTourStep();
    } else {
      finishTour();
    }
  }

  function finishTour() {
    if (state.code) {
      tourSeen.add(state.code);
      lsSet(onboardedKey(state.code), '1');
    }
    els.tourModal.hidden = true;
    deactivateModal(els.tourModal);
  }

  // ---------- 字号 ----------

  function applyFontScale() {
    if (lsGet(STORAGE_FONT) === 'large') {
      document.documentElement.dataset.font = 'large';
    } else {
      delete document.documentElement.dataset.font;
    }
  }

  function renderFontButtons() {
    const large = lsGet(STORAGE_FONT) === 'large';
    els.fontStandard.setAttribute('aria-pressed', String(!large));
    els.fontLarge.setAttribute('aria-pressed', String(large));
  }

  function setFontScale(scale) {
    if (scale === 'large') lsSet(STORAGE_FONT, 'large');
    else lsRemove(STORAGE_FONT);
    applyFontScale();
    renderFontButtons();
  }

  // ---------- 通用确认 ----------

  let confirmAction = null;

  function askConfirm({ title, text, okText = '确认', onOk }) {
    state.confirmTaskId = null;
    confirmAction = typeof onOk === 'function' ? onOk : null;
    els.confirmText.textContent = title;
    els.confirmDesc.textContent = text;
    els.confirmOk.textContent = okText;
    els.confirmModal.hidden = false;
    activateModal(els.confirmModal, { initialFocus: els.confirmCancel });
  }

  function closeConfirm() {
    els.confirmModal.hidden = true;
    deactivateModal(els.confirmModal);
    state.confirmTaskId = null;
    confirmAction = null;
  }

  // ---------- 空间设置 ----------

  function roleBadgeText() {
    const room = state.room;
    if (!room) return '';
    if (lsGet(ownerKey(room.code))) return '创建者';
    if (room.hasOwner === false) return '旧空间 · 成员';
    return '成员';
  }

  function openSettings() {
    if (!state.room) return;
    fillSettings();
    renderSwitchSpaces();
    els.settingsModal.hidden = false;
    activateModal(els.settingsModal, { initialFocus: els.settingsClose });
  }

  function closeSettings() {
    els.settingsModal.hidden = true;
    deactivateModal(els.settingsModal);
  }

  function fillSettings() {
    const room = state.room;
    if (!room) return;
    els.settingsRoomName.textContent = room.name || `${room.names.a} & ${room.names.b}`;
    els.settingsRoleBadge.textContent = roleBadgeText();
    const activeCount = room.tasks.filter((task) => task.status === 'todo' || task.status === 'doing').length;
    const doneCount = room.tasks.filter((task) => task.status === 'done').length;
    els.settingsOverviewMeta.textContent = `创建于 ${fullDateText(room.createdAt)} · 当前待办 ${activeCount} 条 · 已完成 ${doneCount} 条`;
    els.settingsName.value = room.name || '';
    els.settingsNameA.value = room.names.a;
    els.settingsNameB.value = room.names.b;
    els.settingsInviteLink.value = inviteLink();
    els.settingsCode.textContent = room.code;
    els.roomNameError.hidden = true;
    els.memberNamesError.hidden = true;
    els.deleteError.hidden = true;
    if (room.hasOwner === true && !lsGet(ownerKey(room.code))) {
      els.deleteRoomBtn.disabled = true;
      els.deleteRoomBtn.textContent = '仅创建者可注销这个空间';
    } else {
      els.deleteRoomBtn.disabled = false;
      els.deleteRoomBtn.textContent = '注销这个空间';
    }
    refreshSettingsButtons();
    syncNotifySettingsUI();
  }

  function refreshSettingsButtons() {
    const room = state.room;
    if (!room) return;
    const name = els.settingsName.value.trim();
    els.saveRoomName.disabled = !name || name === room.name;
    const a = els.settingsNameA.value.trim();
    const b = els.settingsNameB.value.trim();
    const sameAsNow = a === room.names.a && b === room.names.b;
    els.saveMemberNames.disabled = !a || !b || a === b || sameAsNow;
  }

  function renderSwitchSpaces() {
    const others = readSpaces().filter((item) => item.code !== state.code);
    if (!others.length) {
      els.switchSpacesList.innerHTML = '<p class="settings-hint">暂无其他空间。</p>';
      return;
    }
    els.switchSpacesList.innerHTML = others
      .map((item) => `
        <div class="switch-space-row">
          <div class="switch-space-info">
            <span class="space-name" title="${esc(spaceDisplayName(item))}">${esc(spaceDisplayName(item))}</span>
            <span class="switch-space-meta">${esc(item.names.a)} 与 ${esc(item.names.b)} · ${esc(item.code)}</span>
          </div>
          <button class="btn btn-secondary btn-sm" type="button" data-switch-space="${esc(item.code)}">切换</button>
        </div>
      `)
      .join('');
  }

  function showSettingsError(el, message) {
    el.textContent = message;
    el.hidden = false;
  }

  async function saveRoomName() {
    if (!state.room) return;
    const name = els.settingsName.value.trim();
    els.roomNameError.hidden = true;
    if (!name) {
      showSettingsError(els.roomNameError, '空间名称不能为空。');
      return;
    }
    if (name === state.room.name) return;
    const original = els.saveRoomName.textContent;
    els.saveRoomName.disabled = true;
    els.saveRoomName.textContent = '保存中…';
    const code = state.code;
    try {
      const data = await api(`/api/rooms/${code}`, {
        method: 'PATCH',
        body: JSON.stringify({ name, actor: state.me })
      });
      // 期间换了空间或回包已过期：不覆盖当前状态
      if (!applyRoomSnapshot(code, data.room)) {
        refreshSettingsButtons();
        return;
      }
      upsertSpace(data.room);
      renderMain();
      fillSettings();
      toast('空间名称已更新');
    } catch (error) {
      showSettingsError(els.roomNameError, error.message);
      els.saveRoomName.disabled = false;
    } finally {
      els.saveRoomName.textContent = original;
    }
  }

  async function saveMemberNames() {
    if (!state.room) return;
    const a = els.settingsNameA.value.trim();
    const b = els.settingsNameB.value.trim();
    els.memberNamesError.hidden = true;
    if (!a || !b) {
      showSettingsError(els.memberNamesError, '请把两个名字都填上。');
      return;
    }
    if (a === b) {
      showSettingsError(els.memberNamesError, '两个人的名字要不一样。');
      return;
    }
    if (a === state.room.names.a && b === state.room.names.b) return;
    const original = els.saveMemberNames.textContent;
    els.saveMemberNames.disabled = true;
    els.saveMemberNames.textContent = '保存中…';
    const code = state.code;
    try {
      const data = await api(`/api/rooms/${code}`, {
        method: 'PATCH',
        body: JSON.stringify({ names: { a, b }, actor: state.me })
      });
      if (!applyRoomSnapshot(code, data.room)) {
        refreshSettingsButtons();
        return;
      }
      upsertSpace(data.room);
      renderMain();
      fillSettings();
      toast('成员名字已更新');
    } catch (error) {
      showSettingsError(els.memberNamesError, error.message);
      els.saveMemberNames.disabled = false;
    } finally {
      els.saveMemberNames.textContent = original;
    }
  }

  function exportRoom() {
    if (!state.code) return;
    location.assign(`/api/rooms/${state.code}/export`);
  }

  function clearDoneTasks() {
    askConfirm({
      title: '清空已完成 / 已放弃？',
      text: '将清空这个空间里所有已完成和已放弃的待办，此操作不可撤销。',
      okText: '清空',
      onOk: async () => {
        const code = state.code;
        try {
          const data = await api(`/api/rooms/${code}/tasks/clear`, {
            method: 'POST',
            body: JSON.stringify({ statuses: ['done', 'dropped'], actor: state.me })
          });
          if (!applyRoomSnapshot(code, data.room)) return;
          upsertSpace(data.room);
          renderMain();
          if (!els.settingsModal.hidden) fillSettings();
          toast(`已清理 ${data.removed} 条`);
        } catch (error) {
          toast(error.message);
        }
      }
    });
  }

  function leaveRoom() {
    const code = state.code;
    if (!code) return;
    askConfirm({
      title: '离开这个空间？',
      text: '离开后这台设备不再自动打开该空间；空间和待办仍保留，对方不受影响。之后可用邀请码重新加入。',
      okText: '离开',
      onOk: () => {
        closeSettings();
        removeSpace(code);
        lsRemove(meKey(code));
        if (lsGet(STORAGE_LAST) === code) lsRemove(STORAGE_LAST);
        resetRoomState();
        history.replaceState(null, '', location.pathname);
        showCreate();
        toast('已从本机移出，空间数据仍保留');
      }
    });
  }

  function openRoomDelete() {
    if (!state.room || els.deleteRoomBtn.disabled) return;
    els.deleteCodeHint.textContent = state.code;
    els.deleteConfirmInput.value = '';
    els.deleteConfirmError.hidden = true;
    els.deleteConfirmBtn.disabled = true;
    els.roomDeleteModal.hidden = false;
    activateModal(els.roomDeleteModal, { initialFocus: els.deleteConfirmInput });
  }

  function closeRoomDelete() {
    els.roomDeleteModal.hidden = true;
    deactivateModal(els.roomDeleteModal);
  }

  async function confirmDeleteRoom() {
    const code = state.code;
    if (!code || els.deleteConfirmBtn.disabled) return;
    const confirmCode = els.deleteConfirmInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const payload = { confirmCode };
    const token = lsGet(ownerKey(code));
    if (token) payload.ownerToken = token;
    const original = els.deleteConfirmBtn.textContent;
    els.deleteConfirmBtn.disabled = true;
    els.deleteConfirmBtn.textContent = '注销中…';
    try {
      await api(`/api/rooms/${code}`, {
        method: 'DELETE',
        body: JSON.stringify(payload)
      });
      closeRoomDelete();
      closeSettings();
      removeSpace(code);
      lsRemove(ownerKey(code));
      lsRemove(meKey(code));
      if (lsGet(STORAGE_LAST) === code) lsRemove(STORAGE_LAST);
      resetRoomState();
      history.replaceState(null, '', location.pathname);
      showCreate();
      toast('空间已注销');
    } catch (error) {
      showSettingsError(els.deleteConfirmError, error.message);
      els.deleteConfirmBtn.textContent = original;
      els.deleteConfirmBtn.disabled = false;
    }
  }

  // ---------- 连续天数提示 ----------

  function closePopover() {
    els.streakPopover.hidden = true;
  }

  function openPopover(anchor) {
    els.streakPopover.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const width = els.streakPopover.offsetWidth;
    const height = els.streakPopover.offsetHeight;
    let left = Math.min(rect.left, window.innerWidth - width - 12);
    left = Math.max(12, left);
    let top = rect.bottom + 8;
    if (top + height > window.innerHeight - 12) {
      top = rect.top - height - 8;
    }
    els.streakPopover.style.left = `${left}px`;
    els.streakPopover.style.top = `${Math.max(12, top)}px`;
  }

  function closeDashPopover() {
    els.dashPopover.hidden = true;
  }

  function openDashPopover() {
    els.dashPopover.hidden = false;
    const rect = els.dashHelpBtn.getBoundingClientRect();
    const width = els.dashPopover.offsetWidth;
    const height = els.dashPopover.offsetHeight;
    let left = Math.min(rect.right - width, window.innerWidth - width - 12);
    left = Math.max(12, left);
    let top = rect.bottom + 8;
    if (top + height > window.innerHeight - 12) {
      top = rect.top - height - 8;
    }
    els.dashPopover.style.left = `${left}px`;
    els.dashPopover.style.top = `${Math.max(12, top)}px`;
  }

  // ---------- 拖拽排序 ----------

  let dragId = null;
  let touchMoveId = null;
  let longPressTimer = null;

  function syncDragState() {
    const enabled = dragEnabled();
    $$('.task', els.listArea).forEach((article) => {
      article.draggable = enabled;
    });
  }

  function clearDragOver() {
    $$('.task.drag-over', els.listArea).forEach((el) => el.classList.remove('drag-over'));
  }

  async function persistGroupOrder(groupEl) {
    const articles = $$('.task[data-id]', groupEl);
    const snapshot = articles.map((el) => {
      const task = findTask(el.dataset.id);
      return { id: el.dataset.id, order: task ? task.order : 0 };
    });
    const updates = [];
    articles.forEach((el, index) => {
      const task = findTask(el.dataset.id);
      if (task && task.order !== index) {
        task.order = index; // 乐观更新
        updates.push({ id: el.dataset.id, order: index });
      }
    });
    if (!updates.length) return;
    if (updates.length > MAX_BULK) {
      snapshot.forEach((item) => {
        const task = findTask(item.id);
        if (task) task.order = item.order;
      });
      renderList();
      toast('一次最多调整 100 条，请分批操作');
      return;
    }
    const code = state.code;
    let baseVersion = state.room ? state.room.version : null;
    try {
      for (const update of updates) {
        const data = await api(`/api/rooms/${code}/tasks/${update.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ order: update.order, actor: state.me })
        });
        if (code !== state.code || !state.room) return;
        commitLocalVersion(code, baseVersion, data);
        if (typeof data.version === 'number' && data.version > baseVersion) baseVersion = data.version;
      }
    } catch (error) {
      snapshot.forEach((item) => {
        const task = findTask(item.id);
        if (task) task.order = item.order;
      });
      renderList();
      toast('排序保存失败，已恢复原顺序');
      sync();
    }
  }

  function handleDragStart(event) {
    const article = event.target.closest('.task[data-id]');
    if (!article || !dragEnabled()) {
      event.preventDefault();
      return;
    }
    dragId = article.dataset.id;
    article.classList.add('dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      try { event.dataTransfer.setData('text/plain', dragId); } catch { /* ignore */ }
    }
  }

  function handleDragOver(event) {
    if (!dragId) return;
    const dragged = els.listArea.querySelector(`.task[data-id="${CSS.escape(dragId)}"]`);
    const target = event.target.closest('.task[data-id]');
    if (!dragged || !target || target === dragged) return;
    if (dragged.closest('.task-group') !== target.closest('.task-group')) return; // 仅同组
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    clearDragOver();
    target.classList.add('drag-over');
  }

  function handleDrop(event) {
    if (!dragId) return;
    const dragged = els.listArea.querySelector(`.task[data-id="${CSS.escape(dragId)}"]`);
    const target = event.target.closest('.task[data-id]');
    if (!dragged || !target || target === dragged) return;
    if (dragged.closest('.task-group') !== target.closest('.task-group')) return;
    event.preventDefault();
    const groupEl = dragged.closest('.task-list');
    const rect = target.getBoundingClientRect();
    const insertAfter = event.clientY > rect.top + rect.height / 2;
    target.insertAdjacentElement(insertAfter ? 'afterend' : 'beforebegin', dragged);
    clearDragOver();
    persistGroupOrder(groupEl);
  }

  function handleDragEnd() {
    dragId = null;
    clearDragOver();
    $$('.task.dragging', els.listArea).forEach((el) => el.classList.remove('dragging'));
  }

  // 移动端（触屏）长按 200ms 进入移动模式，显示上/下移按钮（HTML5 DnD 在触屏不可用的降级方案）
  function handleDragPointerDown(event) {
    if (event.pointerType !== 'touch') return;
    const handle = event.target.closest('[data-action="drag"]');
    if (!handle || !dragEnabled()) return;
    const article = handle.closest('.task[data-id]');
    if (!article) return;
    const startY = event.clientY;
    const id = article.dataset.id;
    clearTimeout(longPressTimer);
    longPressTimer = setTimeout(() => {
      touchMoveId = id;
      renderList();
      toast('使用上下按钮调整顺序');
    }, LONG_PRESS_MS);
    const cancel = () => {
      clearTimeout(longPressTimer);
      article.removeEventListener('pointermove', onMove);
      article.removeEventListener('pointerup', cancel);
      article.removeEventListener('pointercancel', cancel);
    };
    const onMove = (moveEvent) => {
      if (Math.abs(moveEvent.clientY - startY) > 10) cancel();
    };
    article.addEventListener('pointermove', onMove);
    article.addEventListener('pointerup', cancel);
    article.addEventListener('pointercancel', cancel);
  }

  function moveTask(id, dir) {
    const article = els.listArea.querySelector(`.task[data-id="${CSS.escape(id)}"]`);
    if (!article) return;
    const groupEl = article.closest('.task-list');
    const sibling = dir < 0 ? article.previousElementSibling : article.nextElementSibling;
    if (!sibling || !sibling.classList || !sibling.classList.contains('task')) {
      toast('已经到这一组的边缘了');
      return;
    }
    if (dir < 0) sibling.before(article);
    else sibling.after(article);
    persistGroupOrder(groupEl);
  }

  // ---------- 批量操作 ----------

  // 当前批次：发起时冻结空间、身份与任务清单；切空间或取消选择都让它作废
  let bulkRun = null;
  // 上一次部分失败的记账（只对同一空间有效），用于在批量条上显示成功数
  let bulkNotice = null;

  function cancelBulkRun() {
    if (bulkRun) bulkRun.cancelled = true;
    bulkRun = null;
    state.bulkBusy = false;
  }

  function resetBulkState() {
    cancelBulkRun();
    state.selectMode = false;
    selectedIds.clear();
    bulkNotice = null;
    if (els.selectBtn) els.selectBtn.setAttribute('aria-pressed', 'false');
    document.body.classList.remove('bulk-open');
    if (els.bulkBar) els.bulkBar.hidden = true;
  }

  function enterSelectMode() {
    cancelBulkRun();
    state.selectMode = true;
    state.bulkBusy = false;
    selectedIds.clear();
    bulkNotice = null;
    touchMoveId = null;
    els.selectBtn.setAttribute('aria-pressed', 'true');
    document.body.classList.add('bulk-open');
    renderList();
  }

  function exitSelectMode() {
    cancelBulkRun();
    state.selectMode = false;
    selectedIds.clear();
    bulkNotice = null;
    els.selectBtn.setAttribute('aria-pressed', 'false');
    document.body.classList.remove('bulk-open');
    renderList();
  }

  function toggleSelect(id) {
    if (selectedIds.has(id)) {
      selectedIds.delete(id);
    } else {
      if (selectedIds.size >= MAX_BULK) {
        toast(`最多选择 ${MAX_BULK} 条`);
        return;
      }
      selectedIds.add(id);
    }
    renderList();
  }

  function renderBulkBar() {
    if (!state.selectMode) {
      els.bulkBar.hidden = true;
      return;
    }
    els.bulkBar.hidden = false;
    const notice =
      bulkNotice && bulkNotice.room === state.code && bulkNotice.success > 0
        ? ` · 已处理 ${bulkNotice.success} 条`
        : '';
    els.bulkCount.textContent = `已选 ${selectedIds.size} 条${notice}`;
    const disabled = state.bulkBusy || selectedIds.size === 0;
    [els.bulkComplete, els.bulkOwner, els.bulkDelete].forEach((button) => {
      button.disabled = disabled;
    });
  }

  function selectedTasks() {
    return Array.from(selectedIds).map(findTask).filter(Boolean);
  }

  // 网络中断/超时时服务端是否已执行无法确认，不能写成“未执行”
  function reportBulkFailure(error, success, total) {
    const unconfirmed = !error.status;
    const rest = Math.max(0, total - success - 1);
    const parts = [`已处理 ${success} 条`];
    parts.push(unconfirmed ? '1 条结果未确认' : `1 条失败：${error.message}`);
    if (rest) parts.push(`${rest} 条尚未发出`);
    const tail = unconfirmed ? '（网络中断，可能已生效，刷新后再核对）' : '';
    toast(parts.join('，') + tail, { duration: 7000 });
  }

  async function runBulk(mutator, successText) {
    if (!state.code || !state.me || bulkRun) return;
    const tasks = selectedTasks();
    if (!tasks.length) return;
    const room = state.code;
    const actor = state.me;
    const run = { room, actor, cancelled: false };
    bulkRun = run;
    bulkNotice = null;
    state.bulkBusy = true;
    renderBulkBar();
    let success = 0;
    try {
      for (const task of tasks) {
        if (run.cancelled || bulkRun !== run) break;
        await mutator(task, run);
        // 旧回包不能清掉取消后重新选中的同一项
        if (run.cancelled || bulkRun !== run) break;
        success += 1;
        // 成功项立刻移出选中集合：重试只处理未确认的
        selectedIds.delete(task.id);
        if (state.selectMode && room === state.code) {
          renderBulkBar();
          renderList();
        }
      }
    } catch (error) {
      // 已被取消或切空间：这一批不再改动界面
      if (bulkRun !== run || run.cancelled) return;
      bulkRun = null;
      state.bulkBusy = false;
      bulkNotice = { room, success };
      reportBulkFailure(error, success, tasks.length);
      if (room === state.code && state.selectMode) {
        renderBulkBar();
        renderList();
      }
      sync();
      return;
    }
    // 剩余请求已因取消/切空间停手，收尾交给触发方
    if (bulkRun !== run) return;
    bulkRun = null;
    state.bulkBusy = false;
    bulkNotice = null;
    toast(`${successText} ${success} 条`);
    exitSelectMode();
    await sync();
  }

  function bulkComplete() {
    runBulk(
      (task, run) => api(`/api/rooms/${run.room}/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'done', actor: run.actor })
      }),
      '已完成'
    );
  }

  function bulkDelete() {
    askConfirm({
      title: `删除选中的 ${selectedIds.size} 条待办？`,
      text: '删除后 30 天内可在空间设置的回收站中恢复，此操作仅软删除。',
      okText: '删除',
      onOk: () => runBulk(
        (task, run) => api(`/api/rooms/${run.room}/tasks/${task.id}`, {
          method: 'DELETE',
          body: JSON.stringify({ actor: run.actor })
        }),
        '已删除'
      )
    });
  }

  function openBulkOwner() {
    if (!selectedIds.size || state.bulkBusy || bulkRun) return;
    els.bulkOwnerChips.innerHTML = OWNERS
      .map((key) => `<button type="button" data-bulk-owner="${key}">${esc(ownerLabel(key))}</button>`)
      .join('');
    els.bulkOwnerModal.hidden = false;
    activateModal(els.bulkOwnerModal, { initialFocus: $('button', els.bulkOwnerChips) });
  }

  function closeBulkOwner() {
    els.bulkOwnerModal.hidden = true;
    deactivateModal(els.bulkOwnerModal);
  }

  // ---------- 快捷键帮助 ----------

  function renderShortcuts() {
    els.shortcutList.innerHTML = SHORTCUTS
      .map(([key, desc]) => `<li><kbd>${esc(key)}</kbd><span>${esc(desc)}</span></li>`)
      .join('');
  }

  function openShortcuts() {
    renderShortcuts();
    els.shortcutsModal.hidden = false;
    activateModal(els.shortcutsModal, { initialFocus: els.shortcutsDone });
  }

  function closeShortcuts() {
    els.shortcutsModal.hidden = true;
    deactivateModal(els.shortcutsModal);
  }

  // ---------- 任务模板 ----------

  function readCustomTemplates() {
    if (!state.code) return [];
    let list;
    try {
      list = JSON.parse(lsGet(templatesKey(state.code)) || '[]');
    } catch {
      return [];
    }
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && item.id && item.name && Array.isArray(item.tasks))
      .slice(0, MAX_CUSTOM_TEMPLATES);
  }

  function writeCustomTemplates(list) {
    if (!state.code) return;
    lsSet(templatesKey(state.code), JSON.stringify(list.slice(0, MAX_CUSTOM_TEMPLATES)));
  }

  function allTemplates() {
    return [
      ...BUILTIN_TEMPLATES.map((item) => ({ ...item, custom: false })),
      ...readCustomTemplates().map((item) => ({ ...item, custom: true }))
    ];
  }

  function renderTemplateList() {
    const selectedId = templateState.selected ? templateState.selected.id : null;
    els.templateList.innerHTML = allTemplates()
      .map((item) => {
        const meta = item.custom
          ? `自定义 · ${item.tasks.length} 条`
          : `${item.tasks.length} 条 · #${item.tag}`;
        const deleteBtn = item.custom
          ? `<button class="template-delete" type="button" data-delete-template="${esc(item.id)}" aria-label="删除模板 ${esc(item.name)}">删除</button>`
          : '';
        return `
          <div class="template-item${selectedId === item.id ? ' is-selected' : ''}">
            <button class="template-pick" type="button" data-template-id="${esc(item.id)}" aria-pressed="${selectedId === item.id}">
              <span class="template-name">${esc(item.name)}</span>
              <span class="template-meta">${esc(meta)}</span>
            </button>
            ${deleteBtn}
          </div>`;
      })
      .join('');
  }

  function renderTemplatePreview() {
    const template = templateState.selected;
    if (!template) {
      els.templatePreview.hidden = true;
      els.templatePreview.innerHTML = '';
      els.templateConfirm.disabled = true;
      return;
    }
    const owner = templateState.owner || state.newOwner || state.me || 'a';
    templateState.owner = owner;
    const tagText = template.tag ? `#${template.tag}` : '不加标签';
    els.templatePreview.hidden = false;
    els.templatePreview.innerHTML = `
      <div class="template-preview-head">
        <span class="template-preview-title">${esc(template.name)}</span>
        <span class="template-preview-tag">${esc(tagText)}</span>
      </div>
      <p class="template-preview-label">归属</p>
      <div class="owner-chips template-owner-chips" role="group" aria-label="选择这组任务的归属">
        ${OWNERS.map((key) => `<button type="button" data-template-owner="${key}" aria-pressed="${owner === key}">${esc(ownerLabel(key))}</button>`).join('')}
      </div>
      <p class="template-preview-label">将添加 ${template.tasks.length} 条任务</p>
      <ul class="template-task-list">
        ${template.tasks.map((title) => `<li>${esc(title)}</li>`).join('')}
      </ul>`;
    els.templateConfirm.disabled = false;
  }

  function openTemplateModal() {
    if (!state.room) return;
    templateState.selected = null;
    templateState.owner = state.newOwner || state.me || 'a';
    templateState.busy = false;
    els.templateConfirm.disabled = true;
    els.templateConfirm.textContent = '添加这组任务';
    els.templateSaveCurrent.disabled = false;
    els.templatePreview.hidden = true;
    els.templatePreview.innerHTML = '';
    renderTemplateList();
    els.templateModal.hidden = false;
    activateModal(els.templateModal, { initialFocus: els.templateClose });
  }

  function closeTemplateModal() {
    if (els.templateModal.hidden) return;
    els.templateModal.hidden = true;
    deactivateModal(els.templateModal);
  }

  function saveCurrentAsTemplate() {
    if (!state.room) return;
    if (readCustomTemplates().length >= MAX_CUSTOM_TEMPLATES) {
      toast(`自定义模板最多 ${MAX_CUSTOM_TEMPLATES} 个，先删掉一些吧`);
      return;
    }
    const titles = state.room.tasks
      .filter((task) => !task.deletedAt && (task.status === 'todo' || task.status === 'doing'))
      .slice(0, MAX_TEMPLATE_TASKS)
      .map((task) => task.title);
    if (!titles.length) {
      toast('当前没有未完成任务，无法保存为模板');
      return;
    }
    const inputName = window.prompt('模板名称', '我的模板');
    if (inputName === null) return;
    const name = inputName.trim() || '我的模板';
    const list = readCustomTemplates();
    list.push({
      id: `custom-${Date.now()}`,
      name: name.slice(0, 20),
      tag: '',
      tasks: titles,
      custom: true
    });
    writeCustomTemplates(list);
    renderTemplateList();
    toast(`已保存模板「${name.slice(0, 20)}」，仅保存在这台设备`);
  }

  async function confirmTemplate() {
    const template = templateState.selected;
    if (!template || templateState.busy || !state.room) return;
    templateState.busy = true;
    els.templateConfirm.disabled = true;
    els.templateSaveCurrent.disabled = true;
    els.templateConfirm.textContent = '添加中…';
    const owner = templateState.owner || state.newOwner || state.me;
    const code = state.code;
    let baseVersion = state.room.version;
    let ok = 0;
    let fail = 0;
    for (const title of template.tasks) {
      try {
        const data = await api(`/api/rooms/${code}/tasks`, {
          method: 'POST',
          body: JSON.stringify({
            title,
            tag: template.tag || '',
            owner,
            createdBy: state.me,
            actor: state.me,
            dueAt: null
          })
        });
        // 已切空间：停止后续写入，旧空间的结果不回填
        if (code !== state.code || !state.room) break;
        if (!state.room.tasks.some((task) => task.id === data.task.id)) state.room.tasks.push(data.task);
        commitLocalVersion(code, baseVersion, data);
        // 乱序旧回包不把基准拉低，避免下一轮误判跳号
        if (typeof data.version === 'number' && data.version > baseVersion) baseVersion = data.version;
        ok += 1;
      } catch {
        fail += 1;
      }
    }
    templateState.busy = false;
    renderDashboard();
    renderFilterTags();
    renderList();
    updateSyncUI();
    if (fail === 0) {
      toast(`已添加 ${ok} 条`);
      closeTemplateModal();
    } else {
      toast(`已添加 ${ok} 条，${fail} 条失败`);
      els.templateConfirm.disabled = false;
      els.templateConfirm.textContent = '添加这组任务';
      els.templateSaveCurrent.disabled = false;
      sync();
    }
  }

  // ---------- E4 提醒中心 / 系统通知 / PWA ----------

  function hmToMinutes(hm) {
    const m = /^(\d{2}):(\d{2})$/.exec(hm || '');
    if (!m) return 0;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  // 免打扰：支持跨夜（如 22:00–08:00）；起止相同视为不启用
  function isQuietHours(settings, now = new Date()) {
    const start = hmToMinutes(settings.quietStart);
    const end = hmToMinutes(settings.quietEnd);
    if (start === end) return false;
    const cur = now.getHours() * 60 + now.getMinutes();
    if (start < end) return cur >= start && cur < end;
    return cur >= start || cur < end;
  }

  // 本地通知设置：损坏 / 缺字段时安全回退默认，不抛异常
  function readNotifySettings() {
    if (!state.code) return { ...DEFAULT_NOTIFY };
    let parsed = {};
    try {
      parsed = JSON.parse(lsGet(notifySettingsKey(state.code)) || '{}');
    } catch {
      parsed = {};
    }
    if (!parsed || typeof parsed !== 'object') parsed = {};
    const validHm = (value, fallback) =>
      typeof value === 'string' && /^\d{2}:\d{2}$/.test(value) ? value : fallback;
    return {
      enabled: parsed.enabled === true,
      digestEnabled: parsed.digestEnabled === true,
      digestTime: validHm(parsed.digestTime, DEFAULT_NOTIFY.digestTime),
      quietStart: validHm(parsed.quietStart, DEFAULT_NOTIFY.quietStart),
      quietEnd: validHm(parsed.quietEnd, DEFAULT_NOTIFY.quietEnd)
    };
  }

  function writeNotifySettings(patch) {
    if (!state.code) return readNotifySettings();
    const next = { ...readNotifySettings(), ...patch };
    lsSet(notifySettingsKey(state.code), JSON.stringify(next));
    return next;
  }

  // 通用安全对象解析（notified / snooze 都是字符串键的 map）
  function readMap(key) {
    try {
      const parsed = JSON.parse(lsGet(key) || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function buildReminders() {
    const empty = { due: [], overdue: [] };
    if (!state.room || !state.me) return empty;
    const now = Date.now();
    const snooze = readMap(snoozeKey(state.code));
    const due = [];
    const overdue = [];
    for (const task of state.room.tasks) {
      if (!task || task.deletedAt) continue;
      if (task.status === 'done' || task.status === 'dropped') continue;
      if (!task.dueAt) continue;
      const dueMs = Date.parse(task.dueAt);
      if (Number.isNaN(dueMs)) continue;
      if (now < dueMs - REMINDER_WINDOW_MS) continue; // 未进入到期前 10 分钟窗口
      const untilMs = Date.parse(snooze[task.id]);
      if (!Number.isNaN(untilMs) && untilMs > now) continue; // 稍后提醒生效中
      const item = { task, dueMs };
      if (dueMs < now) overdue.push(item);
      else due.push(item);
    }
    due.sort((a, b) => a.dueMs - b.dueMs);
    overdue.sort((a, b) => a.dueMs - b.dueMs);
    return { due, overdue };
  }

  function allReminderItems() {
    return [...state.reminders.overdue, ...state.reminders.due];
  }

  // 清理已到期的稍后记录，避免 localStorage 无限增长
  function pruneSnooze() {
    if (!state.code) return;
    const key = snoozeKey(state.code);
    const map = readMap(key);
    const now = Date.now();
    let changed = false;
    Object.keys(map).forEach((id) => {
      const untilMs = Date.parse(map[id]);
      if (Number.isNaN(untilMs) || untilMs <= now) {
        delete map[id];
        changed = true;
      }
    });
    if (changed) lsSet(key, JSON.stringify(map));
  }

  function renderReminderBadge() {
    const count = state.reminders.due.length + state.reminders.overdue.length;
    els.reminderCount.textContent = count > 99 ? '99+' : String(count);
    els.reminderCount.hidden = count === 0;
  }

  function refreshReminders() {
    if (!state.room || !state.me) {
      state.reminders = { due: [], overdue: [] };
      if (els.reminderCount) els.reminderCount.hidden = true;
      return;
    }
    pruneSnooze();
    state.reminders = buildReminders();
    renderReminderBadge();
    if (!els.reminderModal.hidden) renderReminderModal();
  }

  function reminderItemHtml(item, kind) {
    const task = item.task;
    const isOverdue = kind === 'overdue';
    const hourLater = clockOf(snoozeUntil('hour'));
    return `
      <li class="reminder-item${isOverdue ? ' is-overdue' : ''}" data-id="${esc(task.id)}">
        <div class="reminder-item-main">
          <p class="reminder-item-title">${esc(task.title)}</p>
          <p class="reminder-item-meta">
            <span class="reminder-due${isOverdue ? ' reminder-due-overdue' : ''}">${isOverdue ? '已逾期 · 原定 ' : '到期 '}${esc(formatDue(task.dueAt))}</span>
            <span class="reminder-owner">${esc(ownerLabel(task.owner))}</span>
          </p>
        </div>
        <div class="reminder-item-actions">
          <button class="btn btn-primary btn-sm" type="button" data-reminder-action="done">完成</button>
          <button class="btn btn-secondary btn-sm" type="button" data-reminder-action="snooze-hour" title="延后 1 小时再提醒，仅这台设备生效">1 小时后（${hourLater}）</button>
          <button class="btn btn-secondary btn-sm" type="button" data-reminder-action="snooze-tomorrow" title="延后到明天 09:00 再提醒，仅这台设备生效">明天 09:00</button>
        </div>
      </li>`;
  }

  function renderReminderModal() {
    const { due, overdue } = state.reminders;
    const total = due.length + overdue.length;
    els.reminderEmpty.hidden = total !== 0;
    els.reminderFooter.hidden = total === 0;
    const group = (title, items, kind) => {
      if (!items.length) return '';
      return `
        <section class="reminder-group">
          <h3 class="reminder-group-title">${title}<span class="reminder-group-count">${items.length}</span></h3>
          <ul class="reminder-list">${items.map((it) => reminderItemHtml(it, kind)).join('')}</ul>
        </section>`;
    };
    els.reminderGroups.innerHTML =
      group('即将到期', due, 'due') + group('已逾期', overdue, 'overdue');
  }

  function openReminder() {
    refreshReminders();
    renderReminderModal();
    els.reminderModal.hidden = false;
    activateModal(els.reminderModal, { initialFocus: els.reminderClose });
  }

  function closeReminder() {
    if (els.reminderModal.hidden) return;
    els.reminderModal.hidden = true;
    deactivateModal(els.reminderModal);
  }

  function snoozeUntil(mode) {
    const until = new Date();
    if (mode === 'hour') {
      until.setTime(until.getTime() + SNOOZE_HOUR_MS);
    } else {
      until.setDate(until.getDate() + 1);
      until.setHours(9, 0, 0, 0);
    }
    return until;
  }

  function snoozeTimeText(date) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${clockOf(date)}`;
  }

  function snoozeTask(id, mode) {
    if (!state.code) return;
    const until = snoozeUntil(mode);
    const key = snoozeKey(state.code);
    const map = readMap(key);
    map[id] = until.toISOString();
    lsSet(key, JSON.stringify(map));
    refreshReminders();
    toast(`已延后到 ${snoozeTimeText(until)} 再提醒（仅这台设备生效）`);
  }

  function fallbackNotification(title, options) {
    if (!('Notification' in window)) return;
    try {
      const notification = new Notification(title, options);
      notification.onclick = () => window.focus();
    } catch {
      /* 部分浏览器要求必须通过 SW 展示，忽略 */
    }
  }

  function showSystemNotification(title, body, tag) {
    const options = {
      body,
      tag,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { code: state.code || '' }
    };
    if (navigator.serviceWorker && navigator.serviceWorker.ready) {
      navigator.serviceWorker.ready
        .then((registration) => registration.showNotification(title, options))
        .catch(() => fallbackNotification(title, options));
    } else {
      fallbackNotification(title, options);
    }
  }

  function maybeNotify() {
    if (!state.room || !state.code || !('Notification' in window)) return;
    const settings = readNotifySettings();
    if (Notification.permission !== 'granted' || !settings.enabled) return;
    if (isQuietHours(settings)) return; // 免打扰不弹系统通知（提醒中心仍记录），不写指纹
    const key = notifiedKey(state.code);
    const notified = readMap(key);
    let changed = false;
    allReminderItems().forEach((item) => {
      const task = item.task;
      const fingerprint = `${task.id}@${task.dueAt}`;
      if (notified[fingerprint]) return;
      const overdue = item.dueMs < Date.now();
      const body = overdue ? `「${task.title}」已逾期` : `「${task.title}」还有 10 分钟到期`;
      showSystemNotification(NOTIFY_TITLE, body, task.id);
      notified[fingerprint] = Date.now();
      changed = true;
    });
    if (changed) lsSet(key, JSON.stringify(notified));
  }

  function maybeDigest() {
    if (!state.room || !state.code || !('Notification' in window)) return;
    const settings = readNotifySettings();
    if (!settings.digestEnabled || Notification.permission !== 'granted') return;
    if (isQuietHours(settings)) return;
    const now = new Date();
    const current = now.getHours() * 60 + now.getMinutes();
    if (Math.abs(current - hmToMinutes(settings.digestTime)) > 1) return; // ±1 分钟
    const today = todayKey();
    if (lsGet(digestKey(state.code)) === today) return;
    const pending = state.room.tasks.filter(
      (task) => !task.deletedAt && task.status !== 'done' && task.status !== 'dropped' && task.dueAt
    );
    const overdueCount = pending.filter((task) => Date.parse(task.dueAt) < Date.now()).length;
    const body = overdueCount > 0 ? `${overdueCount} 件已逾期，记得看看` : '暂无逾期，按节奏来就好';
    showSystemNotification(NOTIFY_TITLE, `今天有 ${pending.length} 件事`, `digest-${today}`);
    lsSet(digestKey(state.code), today);
  }

  function tickReminders() {
    if (!state.room || !state.me) return;
    refreshReminders();
    maybeNotify();
    maybeDigest();
  }

  function startReminderEngine() {
    clearInterval(state.reminderTimer);
    state.reminderTimer = setInterval(tickReminders, REMINDER_POLL_MS);
  }

  function updateNotifyStatus() {
    if (!('Notification' in window)) {
      els.notifyStatus.textContent = '当前浏览器不支持系统通知';
      return;
    }
    const settings = readNotifySettings();
    if (Notification.permission === 'denied') {
      els.notifyStatus.textContent = '被浏览器拒绝：请点地址栏左侧的站点信息，在通知权限里重新允许';
    } else if (Notification.permission === 'granted' && settings.enabled) {
      els.notifyStatus.textContent = '已开启';
    } else {
      els.notifyStatus.textContent = '未开启';
    }
  }

  function syncNotifySettingsUI() {
    if (!state.room) return;
    const settings = readNotifySettings();
    els.notifyToggle.setAttribute('aria-checked', String(settings.enabled));
    els.digestToggle.setAttribute('aria-checked', String(settings.digestEnabled));
    els.digestTime.value = settings.digestTime;
    els.quietStart.value = settings.quietStart;
    els.quietEnd.value = settings.quietEnd;
    updateNotifyStatus();
    updateInstallUI();
  }

  function isIos() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent);
  }

  function updateInstallUI() {
    if (!els.installBtn) return;
    if (isIos()) {
      els.installBtn.hidden = true;
      els.iosInstallHint.hidden = false;
    } else if (deferredInstallPrompt) {
      els.installBtn.hidden = false;
      els.iosInstallHint.hidden = true;
    } else {
      els.installBtn.hidden = true;
      els.iosInstallHint.hidden = true;
    }
  }

  function setupInstallPrompt() {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      updateInstallUI();
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      updateInstallUI();
      toast('已添加到桌面');
    });
  }

  function registerServiceWorker() {
    if (!navigator.serviceWorker) return;
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service Worker 注册失败：', err);
    });
  }

  // ---------- E5：双人动态 / 每周回顾 / 回收站 / 数据导入 ----------

  const WEEKLY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

  function activityText(event) {
    const title = event.taskTitle ? `「${event.taskTitle}」` : '';
    const meta = event.meta || {};
    switch (event.type) {
      case 'task_created':
        return `新建了 ${title}`;
      case 'task_completed':
        return `完成了 ${title}`;
      case 'task_reopened':
        return `重新打开了 ${title}`;
      case 'task_updated':
        return `更新了 ${title}`;
      case 'task_deleted':
        return `删除了 ${title}`;
      case 'task_restored':
        return `恢复了 ${title}`;
      case 'tasks_cleared':
        return `清空了 ${meta.count || 0} 条已完成任务`;
      case 'tasks_imported':
        return `导入了 ${meta.added || 0} 条任务`;
      case 'room_renamed':
        return `把空间名改为「${meta.to || ''}」`;
      case 'member_renamed':
        return '修改了成员名字';
      default:
        return '更新了清单';
    }
  }

  function timelineItemHtml(event) {
    const actor = event.actor === 'b' ? 'b' : 'a';
    const name = personName(actor) || (actor === 'b' ? '成员 B' : '成员 A');
    const at = new Date(event.at);
    const time = dayKeyOf(at) === todayKey() ? clockOf(at) : spaceTimeText(at);
    return `
      <li class="timeline-item">
        <span class="person-dot ${actor}" aria-hidden="true"></span>
        <div class="timeline-item-main">
          <p class="timeline-line"><b>${esc(name)}</b> ${esc(activityText(event))}</p>
          <p class="timeline-time">${esc(time)}</p>
        </div>
      </li>`;
  }

  function renderActivity(events) {
    if (!events.length) {
      els.activityBody.innerHTML = '<p class="timeline-empty">还没有动态，完成一件事就会出现在这里</p>';
      return;
    }
    const today = todayKey();
    const yesterdayDate = new Date();
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterday = dayKeyOf(yesterdayDate);
    const buckets = { today: [], yesterday: [], older: [] };
    for (const event of events) {
      const key = dayKeyOf(new Date(event.at));
      if (key === today) buckets.today.push(event);
      else if (key === yesterday) buckets.yesterday.push(event);
      else buckets.older.push(event);
    }
    const sections = [
      { label: '今天', list: buckets.today },
      { label: '昨天', list: buckets.yesterday },
      { label: '更早', list: buckets.older }
    ].filter((section) => section.list.length);
    els.activityBody.innerHTML = sections
      .map(
        (section) => `
        <section class="timeline-group">
          <h3 class="timeline-group-title">${section.label}<span class="timeline-group-count">${section.list.length}</span></h3>
          <ul class="timeline-list">${section.list.map(timelineItemHtml).join('')}</ul>
        </section>`
      )
      .join('');
  }

  async function refreshActivity() {
    try {
      const data = await api(`/api/rooms/${state.code}/activity?limit=50`);
      renderActivity(Array.isArray(data.events) ? data.events : []);
    } catch (error) {
      els.activityBody.innerHTML = `<p class="timeline-empty">${esc(error.message)}</p>`;
    }
  }

  function openActivity() {
    if (!state.room) return;
    els.activityModal.hidden = false;
    activateModal(els.activityModal, { initialFocus: els.activityClose });
    els.activityBody.innerHTML = '<p class="timeline-empty">正在加载…</p>';
    refreshActivity();
  }

  function closeActivity() {
    els.activityModal.hidden = true;
    deactivateModal(els.activityModal);
  }

  // 本周一 00:00（本地时区）
  function startOfWeek() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    const offset = (d.getDay() + 6) % 7; // 周一为 0
    d.setDate(d.getDate() - offset);
    return d;
  }

  // 从周一起的七个本地自然日：按日历日推进，不受夏令时 23/25 小时影响
  function weekDays(start) {
    return Array.from(
      { length: 7 },
      (_, index) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
    );
  }

  // 设备本地时区：IANA 名称 + 当前 UTC 偏移
  function localZoneText() {
    const zone = (Intl.DateTimeFormat().resolvedOptions().timeZone || '').trim();
    const offset = -new Date().getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    const abs = Math.abs(offset);
    const offsetText = `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
    return zone ? `${zone}（${offsetText}）` : offsetText;
  }

  // 周一到周日的显式日期范围；跨年时两端都带年份
  function weeklyRangeText(start) {
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    const startText = `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日`;
    const endText =
      end.getFullYear() === start.getFullYear()
        ? `${end.getMonth() + 1}月${end.getDate()}日`
        : `${end.getFullYear()}年${end.getMonth() + 1}月${end.getDate()}日`;
    return `${startText}（周一）至 ${endText}（周日）`;
  }

  function weeklyPersonName(key) {
    return personName(key) || (key === 'b' ? '成员 B' : '成员 A');
  }

  // 全员口径的连续天数：每天至少完成一条（含共同任务）
  function countStreakAll() {
    const days = new Set();
    const nowMs = Date.now();
    for (const task of state.room.tasks) {
      if (task.status !== 'done' || !task.completedAt) continue;
      const completedMs = Date.parse(task.completedAt);
      if (!Number.isFinite(completedMs) || completedMs > nowMs) continue; // 晚于当前时刻的完成不算连续天
      days.add(dayKeyOf(completedMs));
    }
    const cursor = new Date();
    if (!days.has(dayKeyOf(cursor))) cursor.setDate(cursor.getDate() - 1);
    let streak = 0;
    while (days.has(dayKeyOf(cursor))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function weeklyStats() {
    const start = startOfWeek();
    const days = weekDays(start);
    const dayKeys = days.map(dayKeyOf);
    const startMs = start.getTime();
    const nowMs = Date.now();
    const byOwner = { a: 0, b: 0, shared: 0 };
    const dayCounts = [0, 0, 0, 0, 0, 0, 0];
    const tagMap = new Map();
    let total = 0;
    for (const task of state.room.tasks) {
      if (task.status !== 'done' || !task.completedAt) continue;
      const completedMs = Date.parse(task.completedAt);
      if (!Number.isFinite(completedMs)) continue;
      // 只算本周、且已经发生的完成；导入的未来记录不计入
      if (completedMs < startMs || completedMs > nowMs) continue;
      // 按本地自然日归栏，避免夏令时切换日用固定 24 小时整除导致错位
      const dayIndex = dayKeys.indexOf(dayKeyOf(completedMs));
      if (dayIndex < 0) continue;
      total += 1;
      if (task.owner === 'a') byOwner.a += 1;
      else if (task.owner === 'b') byOwner.b += 1;
      else byOwner.shared += 1;
      dayCounts[dayIndex] += 1;
      const tag = String(task.tag || '').trim();
      if (tag) tagMap.set(tag, (tagMap.get(tag) || 0) + 1);
    }
    const topTags = Array.from(tagMap.entries())
      .sort((x, y) => y[1] - x[1])
      .slice(0, 3);
    return {
      start,
      end: days[6],
      rangeText: weeklyRangeText(start),
      zoneText: localZoneText(),
      total,
      byOwner,
      dayCounts,
      maxDay: Math.max(1, ...dayCounts),
      streak: countStreakAll(),
      topTags
    };
  }

  function renderWeekly() {
    const stats = weeklyStats();
    const nameA = weeklyPersonName('a');
    const nameB = weeklyPersonName('b');
    const weekDates = weekDays(stats.start).map((day) => `${day.getMonth() + 1}/${day.getDate()}`);
    const bars = stats.dayCounts
      .map((count, index) => {
        const heightPct = count ? Math.max(6, Math.round((count / stats.maxDay) * 100)) : 0;
        return `
          <div class="weekly-bar-col">
            <span class="weekly-bar-value">${count}</span>
            <div class="weekly-bar-track">
              <span class="weekly-bar-fill" style="height:${heightPct}%" aria-hidden="true"></span>
            </div>
            <span class="weekly-bar-label">${WEEKLY_LABELS[index]}</span>
            <span class="weekly-bar-date">${weekDates[index]}</span>
          </div>`;
      })
      .join('');
    const tagsHtml = stats.topTags.length
      ? stats.topTags.map(([tag, count]) => `<span class="weekly-tag">#${esc(tag)} · ${count}</span>`).join('')
      : '<span class="weekly-tag-empty">本周暂无标签</span>';
    const chartLabel = `本周每日完成（本地自然日，本地时区 ${stats.zoneText}，${stats.rangeText}，按任务归属统计）`;
    els.weeklyBody.innerHTML = `
      <p class="weekly-meta">${esc(stats.rangeText)} · 本地时区 ${esc(stats.zoneText)}</p>
      <div class="weekly-summary">
        <div class="weekly-total"><b>${stats.total}</b><span>本周完成</span></div>
        <div class="weekly-persons">
          <div><i class="person-dot a" aria-hidden="true"></i>${esc(nameA)}名下 <b>${stats.byOwner.a}</b></div>
          <div><i class="person-dot b" aria-hidden="true"></i>${esc(nameB)}名下 <b>${stats.byOwner.b}</b></div>
          <div><i class="person-dot" aria-hidden="true"></i>共同 <b>${stats.byOwner.shared}</b></div>
        </div>
      </div>
      <p class="weekly-basis">按任务归属统计：记在谁名下就算谁，不代表谁亲手完成。</p>
      <p class="field-label">每日完成（本地自然日）</p>
      <div class="weekly-bars" role="img" aria-label="${esc(chartLabel)}">${bars}</div>
      <p class="weekly-streak">连续完成 <b>${stats.streak}</b> 天</p>
      <p class="field-label">热门标签 Top 3</p>
      <div class="weekly-tags">${tagsHtml}</div>
      <p class="weekly-fairness">只记录事实，不计较输赢。</p>`;
  }

  function buildWeeklyText(stats) {
    const lines = [
      `本周小结（${stats.rangeText}｜本地时区 ${stats.zoneText}）`,
      `按任务归属统计，共完成 ${stats.total} 件：${weeklyPersonName('a')}名下 ${stats.byOwner.a} 件、${weeklyPersonName('b')}名下 ${stats.byOwner.b} 件、共同 ${stats.byOwner.shared} 件（记在谁名下就算谁，不代表谁亲手完成）`,
      `连续完成 ${stats.streak} 天`
    ];
    if (stats.topTags.length) {
      lines.push(`热门标签：${stats.topTags.map(([tag, count]) => `#${tag}（${count}）`).join(' ')}`);
    }
    lines.push('只记录事实，不计较输赢。');
    return lines.join('\n');
  }

  function openWeekly() {
    if (!state.room) return;
    els.weeklyModal.hidden = false;
    activateModal(els.weeklyModal, { initialFocus: els.weeklyClose });
    renderWeekly();
  }

  function closeWeekly() {
    els.weeklyModal.hidden = true;
    deactivateModal(els.weeklyModal);
  }

  function copyWeekly() {
    copyText(buildWeeklyText(weeklyStats()));
  }

  function renderTrash(tasks) {
    if (!tasks.length) {
      els.trashBody.innerHTML = '<p class="timeline-empty">回收站是空的</p>';
      return;
    }
    els.trashBody.innerHTML = `<ul class="trash-list">${tasks
      .map(
        (task) => `
      <li class="trash-item" data-id="${esc(task.id)}">
        <div class="trash-item-main">
          <p class="trash-item-title">${esc(task.title)}</p>
          <p class="trash-item-meta">${esc(ownerLabel(task.owner))} · 删除于 ${esc(spaceTimeText(task.deletedAt))}</p>
        </div>
        <button class="btn btn-secondary btn-sm" type="button" data-trash-restore="${esc(task.id)}">恢复</button>
      </li>`
      )
      .join('')}</ul>`;
  }

  async function refreshTrash() {
    try {
      const data = await api(`/api/rooms/${state.code}/trash`);
      renderTrash(Array.isArray(data.tasks) ? data.tasks : []);
    } catch (error) {
      els.trashBody.innerHTML = `<p class="timeline-empty">${esc(error.message)}</p>`;
    }
  }

  function openTrash() {
    if (!state.room) return;
    els.trashModal.hidden = false;
    activateModal(els.trashModal, { initialFocus: els.trashClose });
    els.trashBody.innerHTML = '<p class="timeline-empty">正在加载…</p>';
    refreshTrash();
  }

  function closeTrash() {
    els.trashModal.hidden = true;
    deactivateModal(els.trashModal);
  }

  async function restoreTrash(id) {
    try {
      await api(`/api/rooms/${state.code}/tasks/${id}/restore`, {
        method: 'POST',
        body: JSON.stringify({ actor: state.me })
      });
      toast('已恢复');
      await sync();
      refreshTrash();
      refreshActivity();
    } catch (error) {
      toast(error.message);
    }
  }

  function pickImportFile() {
    if (!state.code) return;
    els.importFile.value = '';
    els.importFile.click();
  }

  // 兼容 {tasks:[...]}、导出文件 {room:{tasks}}、直接数组
  function extractImportTasks(parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.tasks)) return parsed.tasks;
    if (parsed && parsed.room && Array.isArray(parsed.room.tasks)) return parsed.room.tasks;
    return [];
  }

  function onImportFileChange(event) {
    const file = event.target.files && event.target.files[0];
    const code = state.code;
    if (!file || !code) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (!isRoomContextCurrent(code)) return;
      let parsed;
      try {
        parsed = JSON.parse(String(reader.result));
      } catch {
        toast('文件不是有效的 JSON');
        return;
      }
      const tasks = extractImportTasks(parsed);
      if (!tasks.length) {
        toast('没有在文件里识别到任务');
        return;
      }
      try {
        const counts = await api(`/api/rooms/${code}/tasks/import/preview`, {
          method: 'POST', body: JSON.stringify({ tasks })
        });
        if (!isRoomContextCurrent(code)) return;
        const text = `预计新增 ${counts.added} 条，重复 ${counts.duplicates} 条，无效 ${counts.invalid} 条。`;
        if (!counts.added) { toast(`${text}无需导入。`); return; }
        askConfirm({
          title: '只导入缺少的任务？',
          text: text + (counts.withoutId ? `其中 ${counts.withoutId} 条没有稳定 ID，再次导入仍会新增。` : '已有任务不会被覆盖。'),
          okText: `导入 ${counts.added} 条`,
          onOk: () => confirmImport(tasks, code)
        });
      } catch (error) { if (isRoomContextCurrent(code)) toast(error.message); }
    };
    reader.onerror = () => { if (isRoomContextCurrent(code)) toast('读取文件失败'); };
    reader.readAsText(file);
  }

  async function confirmImport(tasks, code = state.code) {
    if (!isRoomContextCurrent(code)) return;
    try {
      const data = await api(`/api/rooms/${code}/tasks/import`, {
        method: 'POST',
        body: JSON.stringify({ tasks, actor: state.me })
      });
      if (!isRoomContextCurrent(code)) return;
      toast(`已导入 ${data.added} 条，重复 ${data.duplicates} 条，无效 ${data.invalid} 条`);
      if (!applyRoomSnapshot(code, data.room)) return;
      upsertSpace(data.room);
      renderMain();
    } catch (error) {
      if (isRoomContextCurrent(code)) toast(error.message);
    }
  }

  // ---------- 事件 ----------

  function bindEvents() {
    $('#todayOverview').open = window.matchMedia('(min-width: 900px)').matches;
    $('#workActivity').addEventListener('click', openActivity);
    $('#workWeekly').addEventListener('click', openWeekly);
    const voiceInput = createVoiceInput({
      inputEl: els.newTitle,
      buttonEl: els.voiceBtn,
      labelEl: els.voiceLabel,
      statusEl: els.voiceStatus,
      onError: (kind) => toast(VOICE_ERROR_TEXT[kind] || VOICE_ERROR_TEXT.generic)
    });

    els.createBtn.addEventListener('click', createRoom);
    [els.createA, els.createB].forEach((input) => {
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !isImeKey(event)) createRoom();
      });
    });
    els.joinBtn.addEventListener('click', joinRoom);
    els.joinCode.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !isImeKey(event)) joinRoom();
    });

    els.identityChoices.addEventListener('click', (event) => {
      const button = event.target.closest('[data-me]');
      if (!button || !state.room) return;
      const me = button.dataset.me;
      lsSet(meKey(state.room.code), me);
      state.me = me;
      state.newOwner = me;
      show('main');
      renderMain();
      updateSyncUI();
    });

    els.identitySwitch.addEventListener('click', (event) => {
      const button = event.target.closest('[data-me]');
      if (!button) return;
      const me = button.dataset.me;
      if (me === state.me) return;
      state.me = me;
      state.newOwner = me;
      lsSet(meKey(state.code), me);
      renderMain();
      toast(`已切换到${personName(me)}，之后新增默认记在${personName(me)}名下`);
    });

    els.ownerChips.addEventListener('click', (event) => {
      const button = event.target.closest('[data-owner]');
      if (!button) return;
      state.newOwner = button.dataset.owner;
      renderOwnerChips();
    });

    els.noteToggle.addEventListener('click', () => {
      if (els.newNote.hidden) expandNote();
      else collapseNote();
    });

    els.addBtn.addEventListener('click', addTask);
    els.newTitle.addEventListener('input', renderQuickPreview);
    els.newTitle.addEventListener('keydown', (event) => {
      if (isImeKey(event)) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        addTask();
      }
    });
    els.newNote.addEventListener('keydown', (event) => {
      if (isImeKey(event)) return;
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        addTask();
      }
    });

    els.templateBtn.addEventListener('click', openTemplateModal);
    els.templateClose.addEventListener('click', closeTemplateModal);
    els.templateModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'template') closeTemplateModal();
    });
    els.templateList.addEventListener('click', (event) => {
      const del = event.target.closest('[data-delete-template]');
      if (del) {
        event.stopPropagation();
        const id = del.dataset.deleteTemplate;
        const target = readCustomTemplates().find((item) => item.id === id);
        if (!target) return;
        if (!window.confirm(`删除模板「${target.name}」？`)) return;
        writeCustomTemplates(readCustomTemplates().filter((item) => item.id !== id));
        if (templateState.selected && templateState.selected.id === id) {
          templateState.selected = null;
          renderTemplatePreview();
        }
        renderTemplateList();
        toast('已删除模板');
        return;
      }
      const pick = event.target.closest('[data-template-id]');
      if (!pick) return;
      const found = allTemplates().find((item) => item.id === pick.dataset.templateId);
      if (!found) return;
      templateState.selected = found;
      templateState.owner = state.newOwner || state.me || 'a';
      renderTemplateList();
      renderTemplatePreview();
    });
    els.templatePreview.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-template-owner]');
      if (!chip) return;
      templateState.owner = chip.dataset.templateOwner;
      renderTemplatePreview();
    });
    els.templateSaveCurrent.addEventListener('click', saveCurrentAsTemplate);
    els.templateConfirm.addEventListener('click', confirmTemplate);

    els.viewTabs.addEventListener('click', (event) => {
      const button = event.target.closest('[data-view]');
      if (!button) return;
      state.view = button.dataset.view;
      for (const tab of els.viewTabs.querySelectorAll('[data-view]')) {
        tab.setAttribute('aria-pressed', String(tab === button));
      }
      renderList();
    });

    els.searchInput.addEventListener('input', () => {
      clearTimeout(state.searchTimer);
      state.search = els.searchInput.value;
      state.searchTimer = setTimeout(renderList, 120);
    });

    els.filterBtn.addEventListener('click', openFilter);
    els.filterClose.addEventListener('click', closeFilter);
    els.filterDone.addEventListener('click', closeFilter);
    els.filterReset.addEventListener('click', resetFilters);
    els.filterModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'filter') closeFilter();
    });

    els.activeFilters.addEventListener('click', (event) => {
      const button = event.target.closest('[data-filter-clear]');
      if (!button) return;
      const kind = button.dataset.filterClear;
      if (kind === 'status') state.status = 'all';
      else if (kind === 'owner') state.owner = 'all';
      else if (kind === 'tag') state.tag = 'all';
      else if (kind === 'due') state.due = 'all';
      else if (kind === 'hide') state.hideDone = false;
      else resetFilters();
      renderStatusFilters();
      renderOwnerFilters();
      renderFilterTags();
      renderFilterDue();
      renderFilterState();
      renderList();
    });

    els.filterTags.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tag-filter]');
      if (!button) return;
      state.tag = button.dataset.tagFilter;
      renderFilterTags();
      renderFilterState();
      renderList();
    });

    els.filterDue.addEventListener('click', (event) => {
      const button = event.target.closest('[data-due-filter]');
      if (!button) return;
      state.due = button.dataset.dueFilter;
      renderFilterDue();
      renderFilterState();
      renderList();
    });

    els.hideSwitch.addEventListener('click', () => {
      state.hideDone = !state.hideDone;
      renderFilterState();
      renderList();
    });

    els.statusFilters.addEventListener('click', (event) => {
      const button = event.target.closest('[data-status]');
      if (!button) return;
      state.status = button.dataset.status;
      renderStatusFilters();
      renderFilterState();
      renderList();
    });

    els.ownerFilters.addEventListener('click', (event) => {
      const button = event.target.closest('[data-owner-filter]');
      if (!button) return;
      state.owner = button.dataset.ownerFilter;
      renderOwnerFilters();
      renderFilterState();
      renderList();
    });

    els.sampleBanner.addEventListener('click', (event) => {
      if (event.target.closest('[data-clear-samples]')) clearSamples();
    });

    els.listArea.addEventListener('click', (event) => {
      const day = event.target.closest('.day-toggle');
      if (day) {
        const key = foldKey(day.dataset.day);
        const collapse = !foldedDays.has(key);
        if (collapse) foldedDays.add(key); else foldedDays.delete(key);
        day.setAttribute('aria-expanded', String(!collapse));
        document.getElementById(day.getAttribute('aria-controls')).hidden = collapse;
        return;
      }
      const emptyEl = event.target.closest('[data-empty]');
      if (emptyEl) {
        const kind = emptyEl.dataset.empty;
        if (kind === 'add') {
          els.newTitle.focus();
        } else if (kind === 'invite') {
          openSettings();
          focusInviteSection();
        } else if (kind === 'clear') {
          els.searchInput.value = '';
          state.search = '';
          clearFilters();
        }
        return;
      }
      // 选择模式下，点击行内非按钮区域也切换选中
      if (state.selectMode) {
        const anyArticle = event.target.closest('[data-id]');
        if (anyArticle && !event.target.closest('[data-action]')) {
          toggleSelect(anyArticle.dataset.id);
          return;
        }
      }
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;
      const article = actionEl.closest('[data-id]');
      if (!article) return;
      const id = article.dataset.id;
      const action = actionEl.dataset.action;
      if (action === 'select') {
        toggleSelect(id);
        return;
      }
      if (action === 'tag-filter') {
        state.tag = actionEl.dataset.tag;
        renderFilterTags();
        renderFilterState();
        renderList();
        toast(`已按标签 #${state.tag} 筛选`);
        return;
      }
      if (action === 'move-up') {
        moveTask(id, -1);
        return;
      }
      if (action === 'move-down') {
        moveTask(id, 1);
        return;
      }
      if (action === 'drag') {
        if (!dragEnabled()) toast('清除搜索或筛选后可排序');
        return;
      }
      // 选择模式下，常规操作降级为勾选，避免误触完成/编辑
      if (state.selectMode && (action === 'toggle' || action === 'edit' || action === 'menu')) {
        toggleSelect(id);
        return;
      }
      if (action === 'toggle') {
        const task = findTask(id);
        if (!task) return;
        if (task.status === 'done' || task.status === 'dropped') {
          patchTask(id, { status: 'todo' });
          toast('已恢复为待办');
        } else {
          patchTask(id, { status: 'done' });
        }
      } else if (action === 'edit') {
        openEdit(id);
      } else if (action === 'menu') {
        openMenu(id, actionEl);
      }
    });

    // 桌面 HTML5 拖拽 + 触屏长按（pointerdown 仅在触屏进入移动模式）
    els.listArea.addEventListener('dragstart', handleDragStart);
    els.listArea.addEventListener('dragover', handleDragOver);
    els.listArea.addEventListener('drop', handleDrop);
    els.listArea.addEventListener('dragend', handleDragEnd);
    els.listArea.addEventListener('pointerdown', handleDragPointerDown);

    els.taskMenu.addEventListener('click', (event) => {
      const button = event.target.closest('[data-menu]');
      if (!button) return;
      const action = button.dataset.menu;
      const id = state.menuTaskId;
      closeMenu();
      if (!id) return;
      if (action === 'edit') openEdit(id);
      else if (action === 'delete') removeTask(id);
      else patchTask(id, { status: action });
    });
    els.taskMenu.addEventListener('keydown', (event) => {
      const buttons = $$('button', els.taskMenu);
      if (!buttons.length) return;
      const current = buttons.indexOf(document.activeElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        buttons[(current + 1) % buttons.length].focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        buttons[(current <= 0 ? buttons.length - 1 : current - 1)].focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        buttons[0].focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        buttons[buttons.length - 1].focus();
      }
    });

    els.refreshBtn.addEventListener('click', () => sync(true));
    els.syncRetryBtn.addEventListener('click', () => sync(true));
    els.settingsBtn.addEventListener('click', openSettings);

    els.reminderBtn.addEventListener('click', openReminder);
    els.reminderClose.addEventListener('click', closeReminder);
    els.reminderReadAll.addEventListener('click', () => {
      if (!state.room) return;
      const items = allReminderItems();
      if (!items.length) return;
      const until = snoozeUntil('tomorrow');
      const key = snoozeKey(state.code);
      const map = readMap(key);
      items.forEach(({ task }) => {
        map[task.id] = until.toISOString();
      });
      lsSet(key, JSON.stringify(map));
      refreshReminders();
      closeReminder();
      toast(`已将 ${items.length} 条延后到 ${snoozeTimeText(until)} 再提醒（仅这台设备生效）`);
    });
    els.reminderModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'reminder') closeReminder();
    });
    els.reminderGroups.addEventListener('click', (event) => {
      const button = event.target.closest('[data-reminder-action]');
      if (!button) return;
      const item = button.closest('[data-id]');
      if (!item) return;
      const id = item.dataset.id;
      const action = button.dataset.reminderAction;
      if (action === 'done') {
        patchTask(id, { status: 'done' }).then((ok) => {
          if (ok !== false) refreshReminders();
        });
      } else if (action === 'snooze-hour') {
        snoozeTask(id, 'hour');
      } else if (action === 'snooze-tomorrow') {
        snoozeTask(id, 'tomorrow');
      }
    });

    els.selectBtn.addEventListener('click', () => {
      if (state.selectMode) exitSelectMode();
      else enterSelectMode();
    });
    els.bulkCancel.addEventListener('click', exitSelectMode);
    els.bulkComplete.addEventListener('click', bulkComplete);
    els.bulkDelete.addEventListener('click', bulkDelete);
    els.bulkOwner.addEventListener('click', openBulkOwner);
    els.bulkOwnerChips.addEventListener('click', (event) => {
      const button = event.target.closest('[data-bulk-owner]');
      if (!button) return;
      const owner = button.dataset.bulkOwner;
      closeBulkOwner();
      runBulk(
        (task, run) => api(`/api/rooms/${run.room}/tasks/${task.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ owner, actor: run.actor })
        }),
        '已改归属'
      );
    });
    els.bulkOwnerClose.addEventListener('click', closeBulkOwner);
    els.bulkOwnerModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'bulkowner') closeBulkOwner();
    });

    els.shortcutsClose.addEventListener('click', closeShortcuts);
    els.shortcutsDone.addEventListener('click', closeShortcuts);
    els.shortcutsModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'shortcuts') closeShortcuts();
    });
    els.copyCodeBtn.addEventListener('click', () => copyText(inviteLink()));
    els.dashHelpBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!els.dashPopover.hidden) closeDashPopover();
      else openDashPopover();
    });

    els.tourClose.addEventListener('click', finishTour);
    els.tourSkip.addEventListener('click', finishTour);
    els.tourPrev.addEventListener('click', () => {
      if (tourStep > 0) {
        tourStep -= 1;
        renderTourStep();
      }
    });
    els.tourNext.addEventListener('click', tourGoNext);
    els.tourModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'tour') finishTour();
    });

    els.fontStandard.addEventListener('click', () => setFontScale('standard'));
    els.fontLarge.addEventListener('click', () => setFontScale('large'));
    els.replayTourBtn.addEventListener('click', () => {
      closeSettings();
      openTour(true);
    });

    els.spacesList.addEventListener('click', (event) => {
      const enter = event.target.closest('[data-space-enter]');
      const remove = event.target.closest('[data-space-remove]');
      if (enter) {
        loadRoom(enter.dataset.spaceEnter);
        return;
      }
      if (remove) {
        const code = remove.dataset.spaceRemove;
        removeSpace(code);
        if (lsGet(STORAGE_LAST) === code) lsRemove(STORAGE_LAST);
        toast('已从本机移出，空间数据仍保留');
      }
    });

    els.settingsClose.addEventListener('click', closeSettings);
    els.settingsModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'settings') closeSettings();
    });

    els.notifyToggle.addEventListener('click', async () => {
      if (!('Notification' in window)) {
        toast('当前浏览器不支持系统通知');
        return;
      }
      const settings = readNotifySettings();
      if (settings.enabled) {
        writeNotifySettings({ enabled: false });
        syncNotifySettingsUI();
        return;
      }
      let permission = Notification.permission;
      if (permission === 'default') {
        try {
          permission = await Notification.requestPermission();
        } catch {
          permission = Notification.permission;
        }
      }
      if (permission === 'granted') {
        writeNotifySettings({ enabled: true });
        syncNotifySettingsUI();
        toast('浏览器通知已开启');
      } else if (permission === 'denied') {
        writeNotifySettings({ enabled: false });
        syncNotifySettingsUI();
        toast('通知权限被拒，请在浏览器站点设置中恢复');
      } else {
        syncNotifySettingsUI();
      }
    });

    els.digestToggle.addEventListener('click', () => {
      const settings = readNotifySettings();
      writeNotifySettings({ digestEnabled: !settings.digestEnabled });
      syncNotifySettingsUI();
    });

    els.digestTime.addEventListener('change', () => {
      writeNotifySettings({ digestTime: els.digestTime.value || DEFAULT_NOTIFY.digestTime });
      syncNotifySettingsUI();
    });
    els.quietStart.addEventListener('change', () => {
      writeNotifySettings({ quietStart: els.quietStart.value || DEFAULT_NOTIFY.quietStart });
    });
    els.quietEnd.addEventListener('change', () => {
      writeNotifySettings({ quietEnd: els.quietEnd.value || DEFAULT_NOTIFY.quietEnd });
    });

    els.testNotifyBtn.addEventListener('click', async () => {
      if (!('Notification' in window)) {
        toast('当前浏览器不支持系统通知');
        return;
      }
      if (Notification.permission !== 'granted') {
        let permission = Notification.permission;
        if (permission === 'default') {
          try {
            permission = await Notification.requestPermission();
          } catch {
            permission = Notification.permission;
          }
        }
        syncNotifySettingsUI();
        if (permission !== 'granted') {
          toast('请先开启浏览器通知权限');
          return;
        }
      }
      showSystemNotification(NOTIFY_TITLE, '这是一条测试通知，收到说明提醒可以正常工作。', 'test-notify');
      toast('测试通知已发送');
    });

    els.installBtn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } catch {
        /* 用户未选择或浏览器拒绝，忽略 */
      }
      deferredInstallPrompt = null;
      updateInstallUI();
    });
    els.newSpaceBtn.addEventListener('click', () => {
      closeSettings();
      showCreate();
    });
    els.switchSpacesList.addEventListener('click', (event) => {
      const button = event.target.closest('[data-switch-space]');
      if (!button) return;
      const code = button.dataset.switchSpace;
      closeSettings();
      loadRoom(code);
    });
    [els.settingsName, els.settingsNameA, els.settingsNameB].forEach((input) => {
      input.addEventListener('input', refreshSettingsButtons);
    });
    els.saveRoomName.addEventListener('click', saveRoomName);
    els.saveMemberNames.addEventListener('click', saveMemberNames);
    els.copySettingsLinkBtn.addEventListener('click', () => copyText(els.settingsInviteLink.value));
    els.copySettingsCodeBtn.addEventListener('click', () => copyText(state.code));
    els.exportBtn.addEventListener('click', exportRoom);
    els.clearDoneBtn.addEventListener('click', clearDoneTasks);
    els.importBtn.addEventListener('click', pickImportFile);
    els.importFile.addEventListener('change', onImportFileChange);
    els.activityBtn.addEventListener('click', openActivity);
    els.activityClose.addEventListener('click', closeActivity);
    els.activityModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'activity') closeActivity();
    });
    els.weeklyBtn.addEventListener('click', openWeekly);
    els.weeklyClose.addEventListener('click', closeWeekly);
    els.weeklyModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'weekly') closeWeekly();
    });
    els.weeklyCopy.addEventListener('click', copyWeekly);
    els.trashBtn.addEventListener('click', openTrash);
    els.trashClose.addEventListener('click', closeTrash);
    els.trashModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'trash') closeTrash();
      const restoreBtn = event.target.closest('[data-trash-restore]');
      if (restoreBtn) restoreTrash(restoreBtn.dataset.trashRestore);
    });
    els.leaveBtn.addEventListener('click', leaveRoom);
    els.deleteRoomBtn.addEventListener('click', openRoomDelete);
    els.roomDeleteClose.addEventListener('click', closeRoomDelete);
    els.deleteCancel.addEventListener('click', closeRoomDelete);
    els.roomDeleteModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'roomdelete') closeRoomDelete();
    });
    els.deleteConfirmInput.addEventListener('input', () => {
      const value = els.deleteConfirmInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      els.deleteConfirmBtn.disabled = value !== state.code;
      els.deleteConfirmError.hidden = true;
    });
    els.deleteConfirmBtn.addEventListener('click', confirmDeleteRoom);

    els.editClose.addEventListener('click', closeEdit);
    els.editCancel.addEventListener('click', closeEdit);
    els.editModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'edit') closeEdit();
    });
    els.editOwnerChips.addEventListener('click', (event) => {
      const button = event.target.closest('[data-edit-owner]');
      if (!button || !state.editDraft) return;
      state.editDraft.owner = button.dataset.editOwner;
      renderEditChips();
    });
    els.editStatusChips.addEventListener('click', (event) => {
      const button = event.target.closest('[data-edit-status]');
      if (!button || !state.editDraft) return;
      state.editDraft.status = button.dataset.editStatus;
      renderEditChips();
    });
    els.editDueChips.addEventListener('click', (event) => {
      const button = event.target.closest('[data-due-quick]');
      if (!button || !state.editDraft) return;
      const kind = button.dataset.dueQuick;
      setEditDue(kind === 'clear' ? null : quickDueAt(kind));
    });
    els.editDueInput.addEventListener('input', () => {
      if (!state.editDraft) return;
      const value = els.editDueInput.value;
      state.editDraft.dueAt = value ? new Date(value).toISOString() : null;
    });
    els.editModal.addEventListener('keydown', (event) => {
      if (isImeKey(event)) return;
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        saveEdit();
      }
    });
    els.editSave.addEventListener('click', saveEdit);
    els.editTitleInput.addEventListener('keydown', (event) => {
      if (isImeKey(event)) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        saveEdit();
      }
    });

    els.confirmCancel.addEventListener('click', closeConfirm);
    els.confirmOk.addEventListener('click', async () => {
      const action = confirmAction;
      closeConfirm();
      if (action) await action();
    });
    els.confirmModal.addEventListener('click', (event) => {
      if (event.target.dataset.close === 'confirm') closeConfirm();
    });

    els.personGrid.addEventListener('click', (event) => {
      const button = event.target.closest('[data-streak]');
      if (!button) return;
      event.stopPropagation();
      if (!els.streakPopover.hidden) closePopover();
      else openPopover(button);
    });

    document.addEventListener('click', (event) => {
      if (!els.taskMenu.hidden && !els.taskMenu.contains(event.target) && !event.target.closest('[data-action="menu"]')) {
        closeMenu();
      }
      if (!els.streakPopover.hidden && !els.streakPopover.contains(event.target) && !event.target.closest('[data-streak]')) {
        closePopover();
      }
      if (!els.dashPopover.hidden && !els.dashPopover.contains(event.target) && !event.target.closest('#dashHelpBtn')) {
        closeDashPopover();
      }
    });

    document.addEventListener('keydown', (event) => {
      if (isImeKey(event)) return;
      if (event.key === 'Escape') {
        closePopover();
        closeDashPopover();
        if (!els.taskMenu.hidden) {
          closeMenu();
          return;
        }
        const top = modalStack[modalStack.length - 1];
        if (top === els.activityModal) { closeActivity(); return; }
        if (top === els.weeklyModal) { closeWeekly(); return; }
        if (top === els.trashModal) { closeTrash(); return; }
        if (top === els.roomDeleteModal) { closeRoomDelete(); return; }
        if (top === els.confirmModal) { closeConfirm(); return; }
        if (top === els.bulkOwnerModal) { closeBulkOwner(); return; }
        if (top === els.shortcutsModal) { closeShortcuts(); return; }
        if (top === els.templateModal) { closeTemplateModal(); return; }
        if (top === els.filterModal) { closeFilter(); return; }
        if (top === els.tourModal) { finishTour(); return; }
        if (top === els.editModal) { closeEdit(); return; }
        if (top === els.reminderModal) { closeReminder(); return; }
        if (top === els.settingsModal) { closeSettings(); return; }
        if (state.selectMode) {
          exitSelectMode();
          return;
        }
        if (voiceInput.isRecording()) {
          voiceInput.stop();
          return;
        }
        return;
      }
      // 字符快捷键：输入态、弹窗打开或不在主视图时不触发
      const target = event.target;
      const tagName = (target && target.tagName ? target.tagName : '').toLowerCase();
      const typing = tagName === 'input' || tagName === 'textarea' || (target && target.isContentEditable);
      if (typing || modalStack.length || els.mainView.hidden || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'n') {
        event.preventDefault();
        els.newTitle.focus();
      } else if (event.key === '/') {
        event.preventDefault();
        els.searchInput.focus();
      } else if (event.key === '?') {
        event.preventDefault();
        openShortcuts();
      }
    });

    window.addEventListener('resize', () => {
      closeMenu();
      closePopover();
      closeDashPopover();
    });
    window.addEventListener('scroll', () => {
      closeMenu();
      closePopover();
      closeDashPopover();
    }, { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) sync();
    });
    window.addEventListener('online', () => {
      hideSyncBanner();
      sync();
    });
    window.addEventListener('offline', () => showSyncBanner('offline'));
  }

  function cacheEls() {
    els = {
      boot: $('#boot'),
      createView: $('#createView'),
      identityView: $('#identityView'),
      mainView: $('#mainView'),
      createA: $('#createA'),
      createB: $('#createB'),
      withSamples: $('#withSamples'),
      createBtn: $('#createBtn'),
      createError: $('#createError'),
      joinCode: $('#joinCode'),
      joinBtn: $('#joinBtn'),
      joinError: $('#joinError'),
      identityHint: $('#identityHint'),
      identityChoices: $('#identityChoices'),
      identityRoom: $('#identityRoom'),
      identitySwitch: $('#identitySwitch'),
      spaceName: $('#spaceName'),
      syncText: $('#syncText'),
      refreshBtn: $('#refreshBtn'),
      syncBanner: $('#syncBanner'),
      syncBannerText: $('#syncBannerText'),
      syncRetryBtn: $('#syncRetryBtn'),
      settingsBtn: $('#settingsBtn'),
      spacesCard: $('#spacesCard'),
      spacesList: $('#spacesList'),
      todayDate: $('#todayDate'),
      todayDone: $('#todayDone'),
      dashMeta: $('#dashMeta'),
      dashHelpBtn: $('#dashHelpBtn'),
      dashPopover: $('#dashPopover'),
      progressBar: $('#progressBar'),
      progressFill: $('#progressFill'),
      personGrid: $('#personGrid'),
      addAsName: $('#addAsName'),
      newTitle: $('#newTitle'),
      newNote: $('#newNote'),
      noteToggle: $('#noteToggle'),
      ownerChips: $('#ownerChips'),
      addBtn: $('#addBtn'),
      quickPreview: $('#quickPreview'),
      voiceBtn: $('#voiceBtn'),
      voiceLabel: $('#voiceLabel'),
      voiceStatus: $('#voiceStatus'),
      templateBtn: $('#templateBtn'),
      templateModal: $('#templateModal'),
      templateClose: $('#templateClose'),
      templateList: $('#templateList'),
      templatePreview: $('#templatePreview'),
      templateSaveCurrent: $('#templateSaveCurrent'),
      templateConfirm: $('#templateConfirm'),
      selectBtn: $('#selectBtn'),
      viewTabs: $('#viewTabs'),
      searchInput: $('#searchInput'),
      filterBtn: $('#filterBtn'),
      filterCount: $('#filterCount'),
      activeFilters: $('#activeFilters'),
      filterModal: $('#filterModal'),
      filterClose: $('#filterClose'),
      filterReset: $('#filterReset'),
      filterDone: $('#filterDone'),
      filterTags: $('#filterTags'),
      filterDue: $('#filterDue'),
      hideSwitch: $('#hideSwitch'),
      statusFilters: $('#statusFilters'),
      ownerFilters: $('#ownerFilters'),
      sampleBanner: $('#sampleBanner'),
      listArea: $('#listArea'),
      roomCode: $('#roomCode'),
      copyCodeBtn: $('#copyCodeBtn'),
      taskMenu: $('#taskMenu'),
      streakPopover: $('#streakPopover'),
      toast: $('#toast'),
      editModal: $('#editModal'),
      editHeading: $('#editHeading'),
      editTitleInput: $('#editTitleInput'),
      editNoteInput: $('#editNoteInput'),
      editOwnerChips: $('#editOwnerChips'),
      editStatusChips: $('#editStatusChips'),
      editTagInput: $('#editTagInput'),
      editDueChips: $('#editDueChips'),
      editDueInput: $('#editDueInput'),
      editClose: $('#editClose'),
      editCancel: $('#editCancel'),
      editSave: $('#editSave'),
      bulkBar: $('#bulkBar'),
      bulkCount: $('#bulkCount'),
      bulkComplete: $('#bulkComplete'),
      bulkOwner: $('#bulkOwner'),
      bulkDelete: $('#bulkDelete'),
      bulkCancel: $('#bulkCancel'),
      bulkOwnerModal: $('#bulkOwnerModal'),
      bulkOwnerChips: $('#bulkOwnerChips'),
      bulkOwnerClose: $('#bulkOwnerClose'),
      shortcutsModal: $('#shortcutsModal'),
      shortcutsClose: $('#shortcutsClose'),
      shortcutsDone: $('#shortcutsDone'),
      shortcutList: $('#shortcutList'),
      tourModal: $('#tourModal'),
      tourHeading: $('#tourHeading'),
      tourText: $('#tourText'),
      tourClose: $('#tourClose'),
      tourSkip: $('#tourSkip'),
      tourPrev: $('#tourPrev'),
      tourNext: $('#tourNext'),
      confirmModal: $('#confirmModal'),
      confirmCancel: $('#confirmCancel'),
      confirmOk: $('#confirmOk'),
      confirmText: $('#confirmText'),
      confirmDesc: $('#confirmDesc'),
      settingsModal: $('#settingsModal'),
      settingsClose: $('#settingsClose'),
      settingsRoomName: $('#settingsRoomName'),
      settingsRoleBadge: $('#settingsRoleBadge'),
      settingsOverviewMeta: $('#settingsOverviewMeta'),
      switchSpacesList: $('#switchSpacesList'),
      newSpaceBtn: $('#newSpaceBtn'),
      settingsName: $('#settingsName'),
      saveRoomName: $('#saveRoomName'),
      roomNameError: $('#roomNameError'),
      settingsNameA: $('#settingsNameA'),
      settingsNameB: $('#settingsNameB'),
      saveMemberNames: $('#saveMemberNames'),
      memberNamesError: $('#memberNamesError'),
      settingsInviteLink: $('#settingsInviteLink'),
      copySettingsLinkBtn: $('#copySettingsLinkBtn'),
      settingsCode: $('#settingsCode'),
      copySettingsCodeBtn: $('#copySettingsCodeBtn'),
      settingsInviteSection: $('#settingsInviteSection'),
      fontStandard: $('#fontStandard'),
      fontLarge: $('#fontLarge'),
      replayTourBtn: $('#replayTourBtn'),
      exportBtn: $('#exportBtn'),
      clearDoneBtn: $('#clearDoneBtn'),
      leaveBtn: $('#leaveBtn'),
      deleteRoomBtn: $('#deleteRoomBtn'),
      deleteError: $('#deleteError'),
      roomDeleteModal: $('#roomDeleteModal'),
      roomDeleteClose: $('#roomDeleteClose'),
      deleteCodeHint: $('#deleteCodeHint'),
      deleteConfirmInput: $('#deleteConfirmInput'),
      deleteConfirmError: $('#deleteConfirmError'),
      deleteCancel: $('#deleteCancel'),
      deleteConfirmBtn: $('#deleteConfirmBtn'),
      reminderBtn: $('#reminderBtn'),
      reminderCount: $('#reminderCount'),
      reminderModal: $('#reminderModal'),
      reminderClose: $('#reminderClose'),
      reminderReadAll: $('#reminderReadAll'),
      reminderGroups: $('#reminderGroups'),
      reminderEmpty: $('#reminderEmpty'),
      reminderFooter: $('#reminderFooter'),
      reminderReadAll: $('#reminderReadAll'),
      notifyToggle: $('#notifyToggle'),
      notifyStatus: $('#notifyStatus'),
      digestToggle: $('#digestToggle'),
      digestTime: $('#digestTime'),
      quietStart: $('#quietStart'),
      quietEnd: $('#quietEnd'),
      testNotifyBtn: $('#testNotifyBtn'),
      installBtn: $('#installBtn'),
      iosInstallHint: $('#iosInstallHint'),
      activityBtn: $('#activityBtn'),
      activityModal: $('#activityModal'),
      activityClose: $('#activityClose'),
      activityBody: $('#activityBody'),
      weeklyBtn: $('#weeklyBtn'),
      weeklyModal: $('#weeklyModal'),
      weeklyClose: $('#weeklyClose'),
      weeklyBody: $('#weeklyBody'),
      weeklyCopy: $('#weeklyCopy'),
      trashBtn: $('#trashBtn'),
      trashModal: $('#trashModal'),
      trashClose: $('#trashClose'),
      trashBody: $('#trashBody'),
      importBtn: $('#importBtn'),
      importFile: $('#importFile')
    };
  }

  function init() {
    cacheEls();
    bindEvents();
    applyFontScale();
    renderFontButtons();
    renderSpaces();
    const params = new URLSearchParams(location.search);
    const fromUrl = (params.get('r') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const last = (lsGet(STORAGE_LAST) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const code = fromUrl || last;
    if (code) loadRoom(code);
    else showCreate();
    startPolling();
    registerServiceWorker();
    setupInstallPrompt();
    startReminderEngine();
  }

  init();
})();
