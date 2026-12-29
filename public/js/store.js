// 本地存储：设置（对齐 jm-mobile 的 LocalSetting 项）+ 本地阅读历史 + 搜索历史

const KEY = {
  setting: 'jmw_setting',
  history: 'jmw_local_history',
  searchHistory: 'jmw_search_history',
  personas: 'jmw_personas',
  aiSessions: 'jmw_ai_sessions',
};
export const SETTING_STORAGE_KEY = KEY.setting;

const defaultSetting = {
  theme: 'auto',        // auto | light | dark
  palette: 'default',   // default | ocean | sunset | forest | lavender | custom
  customColors: { primary: '#e5588a', secondary: '#7c6ee6', tertiary: '#3f9e8f', error: '#c93f55' },
  shunt: '1',           // 图片分流 1-4
  imageDirect: 'auto',  // 章节图片：auto 直连 CDN 失败回退代理 | off 始终经服务器代理
  readMode: 'scroll',   // scroll | page | pageReverse | tap
  pageFit: 'contain',   // 翻页适配：contain | width
  scrollWidth: 'standard', // 滚动模式桌面栏宽：narrow | standard | wide | full
  prefetchCount: 3,     // 预加载数量
  brightnessFollowSystem: true,
  brightness: 1,
  showPageNumber: true,
  keepAwake: false,
  supportZoom: true,
  readerToolbarAutoHide: true,
  tapMode: 'default',
  readMemoryOptEnabled: false,
  readDecodeConcurrency: 2,
  readTranslationEnabled: false,
  readTranslationCompareBtn: true,
  blockedTagList: [],
  blockedTagTemplateList: [],
  homeExcludedTags: [],
  autoSignInEnabled: false,
  clipboardAutoDetectEnabled: false,
  showAiEntry: false,
  aiSearchProvider: 'auto',
  aiSearchDepth: 'basic',
  aiSearchResultCount: 5,
  aiAutoSearch: true,
  aiSearxngLanguage: 'zh-CN',
  aiSearxngCategories: 'general',
  dataSource: 'builtin',
  preferenceRecommendEnabled: false,
  recommendSource: 'builtin', // builtin：收藏标签本地计算；network：账号网络首页
  cacheIntegrityCheckMode: 'off', // off | partial | full
  appLockEnabled: false,
  appLockMode: 'pin',
  appLockUnlockRule: 'any',
  appLockRequiredMethods: [],
  appLockUseBiometric: false,
  appLockOnHidden: true,
  privacyMode: false,
  onboardingCompleted: false,
  nsfwWarningDismissed: false,
  homeGridColumns: 0,
  collectGridColumns: 0,
  favoriteOrder: 'mp',   // 首次按更新时间，旧偏好与显式深链优先
  favoriteFolder: '0',   // 只保存 UI 偏好，账号/数据源变化时重置分组
  downloadGridColumns: 0,
  historyGridColumns: 0,
  searchGridColumns: 0,
  bookListViews: [], // 只保存偏好使用完整标题行的页面名称，不保存作品或筛选
  hideRecent: false, // 隐藏首页续读与最近搜索，不删除个人记录
};

function readJSON(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v == null ? fallback : v;
  } catch (_) {
    return fallback;
  }
}

function writeJSON(key, val) {
  localStorage.setItem(key, JSON.stringify(val));
}

export const setting = Object.assign({}, defaultSetting, readJSON(KEY.setting, {}));
const settingListeners = new Set();

export function updateSetting(patch) {
  Object.assign(setting, patch);
  writeJSON(KEY.setting, setting);
  applyTheme();
  settingListeners.forEach((fn) => fn(setting));
}

/**
 * 应用其他标签页通过 StorageEvent 写入的设置，不回写 localStorage，避免
 * 多标签之间形成写入回环。键被删除时回到默认值；损坏的跨标签写入则
 * 保留当前内存设置，避免意外关闭已经生效的应用锁。
 */
export function syncSettingFromStorage(serializedValue) {
  let restored = {};
  if (serializedValue != null) {
    try {
      const parsed = JSON.parse(serializedValue);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
      restored = parsed;
    } catch (_) { return false; }
  }
  const known = {};
  for (const key of Object.keys(defaultSetting)) {
    if (Object.prototype.hasOwnProperty.call(restored, key)) known[key] = restored[key];
  }
  for (const key of Object.keys(setting)) delete setting[key];
  Object.assign(setting, defaultSetting, known);
  applyTheme();
  settingListeners.forEach((fn) => fn(setting));
  return true;
}

export function onSettingChange(fn) { settingListeners.add(fn); }

export function applyTheme() {
  document.documentElement.dataset.theme = setting.theme;
  document.documentElement.dataset.palette = setting.palette || 'default';
  const palette = {
    ocean: ['#2d7ff0', '#12a9a0', '#4772ca', '#d4475e'],
    sunset: ['#e45b42', '#d88b24', '#a64f86', '#c43e52'],
    forest: ['#2f875e', '#6d8b35', '#39716e', '#be4351'],
    lavender: ['#7c64d5', '#a3569a', '#5b77c8', '#c3425a'],
  }[setting.palette];
  const colors = setting.palette === 'custom' ? setting.customColors : palette && {
    primary: palette[0], secondary: palette[1], tertiary: palette[2], error: palette[3],
  };
  for (const [key, css] of Object.entries({ primary: '--primary', secondary: '--secondary', tertiary: '--tertiary', error: '--danger' })) {
    if (colors && /^#[0-9a-f]{6}$/i.test(colors[key] || '')) document.documentElement.style.setProperty(css, colors[key]);
    else document.documentElement.style.removeProperty(css);
  }
  const gridLayouts = {
    homeGridColumns: ['--home-grid-columns', 'fixed-home-grid'],
    collectGridColumns: ['--collect-grid-columns', 'fixed-collect-grid'],
    downloadGridColumns: ['--download-grid-columns', 'fixed-download-grid'],
    historyGridColumns: ['--history-grid-columns', 'fixed-history-grid'],
    searchGridColumns: ['--search-grid-columns', 'fixed-search-grid'],
  };
  for (const [key, [css, className]] of Object.entries(gridLayouts)) {
    const value = Number(setting[key]);
    const enabled = Number.isInteger(value) && value >= 1 && value <= 6;
    if (enabled) document.documentElement.style.setProperty(css, String(value));
    else document.documentElement.style.removeProperty(css);
    document.documentElement.classList.toggle(className, enabled);
  }
  document.documentElement.classList.toggle('privacy-mode', !!setting.privacyMode);
  document.title = setting.privacyMode ? '阅读空间' : 'JM Web';
  const metas = typeof document.querySelectorAll === 'function'
    ? [...document.querySelectorAll('meta[name="theme-color"]')]
    : [document.querySelector?.('meta[name="theme-color"]')].filter(Boolean);
  if (!metas.length) return;
  const prefersDark = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const dark = setting.theme === 'dark' || (setting.theme === 'auto' && prefersDark);
  const color = dark ? '#121319' : '#ffffff';
  metas.forEach((meta) => meta.setAttribute('content', color));
}

export function getPersonas() { return readJSON(KEY.personas, []); }
export function savePersonas(value) { writeJSON(KEY.personas, Array.isArray(value) ? value : []); }
export function getAiSessions() { return readJSON(KEY.aiSessions, []); }
export function saveAiSessions(value) { writeJSON(KEY.aiSessions, Array.isArray(value) ? value : []); }

// 限定为明确可迁移的本机业务记录。锁定策略、首次确认、临时通知和将来的未知键都不跨设备。
const portableGroups = new Map([
  [KEY.history, '阅读历史'], [KEY.searchHistory, '搜索历史'],
  ['jmw_reader_progress', '章节进度'], ['jmw_offline_history', '离线进度'],
  [KEY.personas, '对话人格'], [KEY.aiSessions, 'AI 会话'],
  [KEY.setting, '设置'],
]);
const deviceOption = key => key.startsWith('appLock') || ['onboardingCompleted', 'nsfwWarningDismissed'].includes(key);

function portableSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('备份中的设置格式错误');
  return Object.fromEntries(Object.keys(defaultSetting)
    .filter(key => !deviceOption(key) && Object.prototype.hasOwnProperty.call(value, key))
    .map(key => [key, value[key]]));
}

export function exportLocalState() {
  const out = {};
  for (const key of portableGroups.keys()) {
    const value = localStorage.getItem(key);
    if (value != null) out[key] = key === KEY.setting ? JSON.stringify(portableSettings(JSON.parse(value))) : value;
  }
  return out;
}

function planLocalRestore(data, options) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('备份数据格式错误');
  const allowed = Array.isArray(options?.keys) ? new Set(options.keys) : null;
  const plan = [];
  for (const [key, name] of portableGroups) {
    if ((allowed && !allowed.has(key)) || !Object.prototype.hasOwnProperty.call(data, key)) continue;
    let value = data[key];
    try {
      if (typeof value !== 'string' || value.length > 10 * 1024 * 1024) throw new Error();
      const parsed = JSON.parse(value);
      if (key === KEY.setting) value = JSON.stringify(portableSettings(parsed));
      else if (key === 'jmw_reader_progress') {
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      } else if (!Array.isArray(parsed)) throw new Error();
    } catch (_) { throw new Error('备份中的' + name + '格式错误'); }
    plan.push({ key, name, value });
  }
  return plan;
}

export function previewLocalState(data, options) {
  return planLocalRestore(data, options).map(item => item.name);
}

export function importLocalState(data, options = {}) {
  const plan = planLocalRestore(data, options);
  const applied = [];
  try {
    for (const { key, value } of plan) {
      const previous = localStorage.getItem(key);
      let next = value;
      if (key === KEY.setting) {
        // 不能用另一设备导出的 appLockEnabled:false 覆盖本机锁。写入前重读，避免使用旧快照。
        const current = previous == null ? setting : JSON.parse(previous);
        if (!current || typeof current !== 'object' || Array.isArray(current)) throw new Error('本机设置异常');
        const keep = Object.fromEntries(Object.entries(current).filter(([key]) => deviceOption(key)));
        next = JSON.stringify({ ...JSON.parse(value), ...keep });
      }
      localStorage.setItem(key, next);
      applied.push({ key, previous, next });
    }
  } catch (_) {
    let incomplete = false;
    for (const { key, previous, next } of applied.reverse()) {
      try {
        if (localStorage.getItem(key) !== next) { incomplete = true; continue; }
        if (previous == null) localStorage.removeItem(key);
        else localStorage.setItem(key, previous);
      } catch (_) { incomplete = true; }
    }
    throw new Error(incomplete ? '仅部分恢复，请核对本机数据' : '未能写入本机数据，请检查可用空间和存储权限');
  }
  return plan.length;
}

export function comicTags(item) {
  const raw = [item?.tags, item?.tag, item?.author, item?.category, item?.category_sub?.title]
    .flat(Infinity).filter(Boolean).map((x) => typeof x === 'object' ? (x.name || x.title || '') : String(x));
  return raw.flatMap((x) => x.split(/[\s,，、/|]+/)).map((x) => x.trim().toLowerCase()).filter(Boolean);
}

export function isComicBlocked(item, home = false) {
  const blocked = [...(Array.isArray(setting.blockedTagList) ? setting.blockedTagList : []),
    ...(home && Array.isArray(setting.homeExcludedTags) ? setting.homeExcludedTags : [])]
    .map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  if (!blocked.length) return false;
  const tags = comicTags(item);
  return blocked.some((x) => tags.includes(x));
}

/* ---- 本地阅读历史 ---- */

export function getLocalHistory() {
  const list = readJSON(KEY.history, []);
  if (!Array.isArray(list)) return [];
  // 老版本备份可能使用 AID/chapterId。统一只读视图，避免一条破损记录拖垮整个首页。
  return list.filter(it => it && typeof it === 'object' && !Array.isArray(it)).map(it => ({
    ...it, aid: it.aid || it.AID, photoId: it.photoId || it.chapterId,
    name: typeof it.name === 'string' ? it.name : '',
    chapterName: typeof it.chapterName === 'string' ? it.chapterName.slice(0, 180) : '',
  }));
}

/** 只描述当前话的阅读位置。旧记录不补话号，页数不可靠时不画进度。 */
export function readingPosition(record, { compact = false } = {}) {
  const name = typeof record?.chapterName === 'string' ? record.chapterName.trim() : '';
  const short = name.match(/^第\s*\d+\s*[话話章回集]/)?.[0];
  const chapter = compact && short ? short : name;
  const page = record?.page == null || record.page === '' ? NaN : Number(record.page) + 1;
  const total = Number(record?.total);
  const validPage = Number.isSafeInteger(page) && page > 0;
  const validTotal = validPage && Number.isSafeInteger(total) && total >= page;
  const pages = !validPage ? '' : validTotal ? `${page} / ${total} 页` : `第 ${page} 页`;
  return {
    text: [chapter, pages].filter(Boolean).join(' · '),
    // 三列小卡先保证精确页码可见；番外等不可猜序号，名称放在页码之后。
    badge: short
      ? [short.replace(/^第|\s+/g, ''), validPage ? page + '页' : ''].filter(Boolean).join(' · ')
      : [validPage ? `第 ${page} 页` : '', name].filter(Boolean).join(' · '),
    percent: validTotal ? Math.max(1, Math.round(page * 100 / total)) : null,
  };
}

export function recordLocalHistory(entry) {
  const list = getLocalHistory().filter((it) => !(String(it.aid || '') === String(entry.aid || '')
    && String(it.photoId || '') === String(entry.photoId || '')));
  list.unshift({ ...entry, ts: Date.now() });
  if (list.length > 200) list.length = 200;
  writeJSON(KEY.history, list);
}

export function recordAlbumHistory(entry) {
  // 只按专辑记录（详情页/继续阅读用）
  const aid = String(entry.aid || '');
  const list = getLocalHistory();
  const old = list.find((it) => String(it.aid || '') === aid) || {};
  // 只有同一话可复用迟到的章名；换话后宁可暂时只显示页码。
  if (String(old.photoId) !== String(entry.photoId)) delete old.chapterName;
  const next = { ...old, ...entry, aid: entry.aid, ts: Date.now() };
  const rest = list.filter((it) => String(it.aid || '') !== aid);
  rest.unshift(next);
  if (rest.length > 200) rest.length = 200;
  writeJSON(KEY.history, rest);
}

export function clearLocalHistory() {
  localStorage.removeItem(KEY.history);
  localStorage.removeItem('jmw_reader_progress');
  localStorage.removeItem('jmw_offline_history');
}

export function removeLocalHistory(aid, photoId) {
  const albumId = String(aid || '');
  const chapterId = photoId == null ? null : String(photoId || '');
  const list = getLocalHistory().filter((item) => {
    if (String(item.aid || '') !== albumId) return true;
    return chapterId != null && String(item.photoId || '') !== chapterId;
  });
  writeJSON(KEY.history, list);
  for (const progressKey of ['jmw_reader_progress', 'jmw_offline_history']) {
    try {
      const raw = JSON.parse(localStorage.getItem(progressKey) || 'null');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      let changed = false;
      for (const [k, rec] of Object.entries(raw)) {
        const matchAid = String(rec?.aid || k.split(':', 1)[0] || '') === albumId;
        const matchChapter = chapterId == null || String(rec?.photoId || k.split(':')[1] || '') === chapterId;
        if (matchAid && matchChapter) {
          delete raw[k];
          changed = true;
        }
      }
      if (changed) localStorage.setItem(progressKey, JSON.stringify(raw));
    } catch (_) {}
  }
}

/* ---- 搜索历史 ---- */

export function getSearchHistory() {
  return readJSON(KEY.searchHistory, []);
}

export function addSearchHistory(q) {
  q = (q || '').trim();
  if (!q) return;
  const list = getSearchHistory().filter((it) => it !== q);
  list.unshift(q);
  if (list.length > 12) list.length = 12;
  writeJSON(KEY.searchHistory, list);
}

export function clearSearchHistory() {
  localStorage.removeItem(KEY.searchHistory);
}
