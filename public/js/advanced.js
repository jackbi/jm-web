// 高级功能：安全锁、备份、标签排除、主题调色、存储与启动任务。
import { api } from './api.js';
import {
  h, toast, errorBox, loadingBox, shouldAutoFocusEditable, confirmDialog, promptDialog, pageTitle, choiceButton,
  closeAllModals,
} from './ui.js';
import { icon } from './icons.js';
import {
  setting, updateSetting,
  exportLocalState, importLocalState, previewLocalState, SETTING_STORAGE_KEY, syncSettingFromStorage,
} from './store.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
const LOCK_KEY = 'jmw_lock_credential';
const BIO_KEY = 'jmw_webauthn_credential';
let runtimeInstalled = false;
let unlockedTasksDeferred = false;
let locked = false;
let lockOverlay = null;
let lastClipboardValue = '';
let autoSignInStarted = false;
let recoveryInProgress = false;
let recoveryDialog = null;
let storageReconcileTimer = null;
const lockBackgroundState = new Map();

function isolateLockBackground(on) {
  if (typeof document !== 'undefined' && document.documentElement?.dataset) {
    if (on) document.documentElement.dataset.appLocked = '1';
    else delete document.documentElement.dataset.appLocked;
  }
  if (!on) {
    for (const [node, state] of lockBackgroundState) {
      node.inert = state.inert;
      if (state.ariaHidden == null) node.removeAttribute('aria-hidden');
      else node.setAttribute('aria-hidden', state.ariaHidden);
    }
    lockBackgroundState.clear();
    return;
  }
  // 上锁前关闭锁屏之前打开的弹窗：弹窗层级高于锁屏且不参与隔离，否则可越过锁屏操作。
  closeAllModals();
  for (const node of document.body.children) {
    if (node === lockOverlay || node.id === 'toast-root'
        || node.classList?.contains?.('jmw-modal-backdrop')
        || lockBackgroundState.has(node)) continue;
    lockBackgroundState.set(node, { inert: !!node.inert, ariaHidden: node.getAttribute('aria-hidden') });
    node.inert = true;
    node.setAttribute('aria-hidden', 'true');
  }
}

function hasSecureCrypto() {
  return !!(globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function'
    && globalThis.crypto.subtle && typeof globalThis.crypto.subtle.importKey === 'function');
}
function requireSecureCrypto() {
  if (!hasSecureCrypto()) {
    throw new Error('当前连接无法使用浏览器安全加密，请改用 HTTPS（localhost 除外）后重试');
  }
  return globalThis.crypto;
}
function randomBytes(size = 16) {
  const out = new Uint8Array(size);
  requireSecureCrypto().getRandomValues(out);
  return out;
}
function toB64(bytes) {
  const input = new Uint8Array(bytes); let binary = '';
  for (let i = 0; i < input.length; i += 0x8000) binary += String.fromCharCode(...input.subarray(i, i + 0x8000));
  return btoa(binary);
}
function fromB64(value) { return Uint8Array.from(atob(value), (x) => x.charCodeAt(0)); }
function strictB64(value, label, { min = 0, max = Infinity, exact = 0 } = {}) {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(max * 4 / 3) + 8
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error(`${label}格式错误`);
  }
  let bytes;
  try { bytes = fromB64(value); } catch (_) { throw new Error(`${label}格式错误`); }
  if ((exact && bytes.length !== exact) || bytes.length < min || bytes.length > max) {
    throw new Error(`${label}长度错误`);
  }
  return bytes;
}
export function toggleRow(label, key, description = '') {
  const input = h('input', { type: 'checkbox', 'aria-label': label, checked: !!setting[key] });
  input.addEventListener('change', () => {
    const previous = !!setting[key];
    try { updateSetting({ [key]: input.checked }); }
    catch (_) {
      setting[key] = input.checked = previous;
      toast('无法保存此设置，请检查浏览器的存储权限');
      return;
    }
    if (key === 'autoSignInEnabled') {
      if (input.checked && !unlockedTasksDeferred) runUnlockedTasks();
      else if (!input.checked) autoSignInStarted = false;
    }
  });
  return h('label', { class: 'setting-row toggle-row' },
    h('div', null, h('div', { class: 'lab' }, label), description ? h('div', { class: 'hint' }, description) : null), input);
}

// 通用偏好已合并到 user.js；#/advanced 与 #/settings 共享同一实现。
export const PALETTES = [
  ['default', '默认'], ['ocean', '海洋'], ['sunset', '日落'],
  ['forest', '森林'], ['lavender', '薰衣草'], ['custom', '自定义'],
];

/* ------------------------------ 标签排除 ------------------------------ */

function tagEditor(title, key, description) {
  const wrap = h('div', { class: 'setting-item tag-editor' });
  const input = h('input', { class: 'input', 'aria-label': title, placeholder: '输入标签，回车添加' });
  const chips = h('div', { class: 'chips' });
  const render = () => {
    chips.replaceChildren(...(Array.isArray(setting[key]) ? setting[key] : []).map((tag) => h('button', {
      class: 'chip', type: 'button', title: '点击删除', onclick: () => {
        updateSetting({ [key]: setting[key].filter((x) => x !== tag) }); render();
      },
    }, tag, icon('x', 13))));
  };
  const add = () => {
    const value = input.value.trim();
    if (!value) return;
    const next = [...new Set([...(Array.isArray(setting[key]) ? setting[key] : []), value])];
    if (next.length > 100) return toast('最多保存 100 个标签');
    updateSetting({ [key]: next }); input.value = ''; render();
  };
  input.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229 || event.repeat || event.defaultPrevented) return;
    if (event.key === 'Enter') { event.preventDefault(); add(); }
  });
  wrap.append(h('div', { class: 'lab' }, title), h('div', { class: 'hint' }, description),
    h('div', { class: 'setting-inline-form' }, input, h('button', { class: 'btn', type: 'button', onclick: add }, '添加')), chips);
  render();
  return wrap;
}

export function blockedTagsView(root) {
  const page = h('div', { class: 'page settings-page' },
    pageTitle('内容偏好', '全局屏蔽与首页过滤会持续生效。仅本次搜索不想看到的标签，在搜索页排除即可。'),
    h('div', { class: 'setting-group' }, tagEditor('全局屏蔽', 'blockedTagList', '搜索和列表默认隐藏这些标签的漫画。')),
    h('div', { class: 'setting-group' }, tagEditor('首页排除标签', 'homeExcludedTags', '仅过滤首页推荐。')),
  );
  const templates = h('div', { class: 'setting-group' });
  const renderTemplates = () => {
    templates.replaceChildren(h('div', { class: 'setting-item' },
      h('div', { class: 'lab' }, '搜索排除模板'), h('div', { class: 'hint' }, '仅在搜索时选用，不会自动加入全局屏蔽。')));
    const list = Array.isArray(setting.blockedTagTemplateList) ? setting.blockedTagTemplateList : [];
    list.forEach((item, index) => {
      const tags = item?.tagList || item?.tags;
      const label = String(item?.name || '模板 ' + (index + 1));
      templates.append(h('div', { class: 'setting-item template-row' },
        h('div', null, h('div', { class: 'lab' }, label),
          h('div', { class: 'hint' }, Array.isArray(tags) ? tags.map(String).join('、') : String(tags || ''))),
        h('button', { class: 'btn ghost', type: 'button', 'aria-label': '删除模板 ' + label, onclick: async e => {
          if (!await confirmDialog({ title: '删除搜索模板？', trigger: e.currentTarget, message: label, danger: true, confirmText: '删除' })
              || !templates.isConnected || setting.blockedTagTemplateList !== list) return;
          updateSetting({ blockedTagTemplateList: list.filter((_, i) => i !== index) });
          renderTemplates();
        } }, '删除')));
    });
    const name = h('input', { class: 'input', 'aria-label': '模板名', placeholder: '模板名' });
    const tags = h('input', { class: 'input', 'aria-label': '模板标签', placeholder: '标签，用逗号分隔' });
    templates.append(h('div', { class: 'setting-item' }, h('div', { style: 'display:grid;gap:8px' }, name, tags,
      h('button', { class: 'btn', onclick: () => {
        const item = { name: name.value.trim(), tags: tags.value.split(/[,，、]/).map((x) => x.trim()).filter(Boolean) };
        if (!item.name || !item.tags.length) return toast('请输入模板名和标签');
        if (list.length >= 30) return toast('最多保存 30 个模板');
        updateSetting({ blockedTagTemplateList: [...list, item] }); renderTemplates();
      } }, '保存模板'))));
  };
  renderTemplates();
  page.append(templates);
  root.append(page);
}

/* ------------------------------ 调色板 ------------------------------ */

export function paletteView(root) {
  const page = h('div', { class: 'page settings-page' }, pageTitle('调色板与布局'));
  const preset = h('select', { class: 'input', 'aria-label': '配色预设' },
    PALETTES.map(([value, label]) => h('option', { value, selected: setting.palette === value }, label)));
  preset.onchange = () => {
    updateSetting({ palette: preset.value });
    renderColors();
    custom.open = preset.value === 'custom';
  };
  const colorWrap = h('div', { class: 'setting-item palette-colors' });
  const renderColors = () => {
    const current = setting.customColors || {};
    colorWrap.replaceChildren(
      h('div', { class: 'hint', style: 'margin-bottom:8px' }, '拖动或选取任一颜色将自动切换至“自定义”预设，并实时同步全站主色、强调色与氛围背景。'),
      ...[
        ['primary', '主色（按钮与激活态）'], ['secondary', '辅助色（强调与次级徽标）'], ['tertiary', '第三色（辅助标记）'], ['error', '错误与危险警示色'],
      ].map(([key, label]) => {
        const input = h('input', { type: 'color', value: current[key] || '#e5588a' });
        input.oninput = () => {
          preset.value = 'custom';
          updateSetting({ palette: 'custom', customColors: { ...(setting.customColors || {}), [key]: input.value } });
        };
        return h('label', { class: 'setting-row' }, label, input);
      }),
    );
  };
  renderColors();
  const custom = h('details', { class: 'disclosure custom-palette' },
    h('summary', null, '自定义四色', icon('chevron-down', 16)), colorWrap);
  custom.open = preset.value === 'custom';
  page.append(h('div', { class: 'setting-group' }, h('div', { class: 'setting-item setting-row' },
    h('label', { class: 'lab', for: 'palette-choice' }, '配色预设'), preset), custom));
  preset.id = 'palette-choice';
  const grid = h('div', { class: 'setting-group preferences' },
    h('div', { class: 'setting-item' }, h('div', { class: 'lab' }, '网格列数'), h('div', { class: 'hint' }, '自动根据窗口宽度调整。切换为列表不会覆盖网格偏好。')));
  const sizes = Array.from({ length: 7 }, (_, i) => [i, i ? i + ' 列' : '自动']);
  for (const [key, label] of [['homeGridColumns', '首页'], ['collectGridColumns', '收藏'], ['downloadGridColumns', '离线'], ['historyGridColumns', '历史'], ['searchGridColumns', '搜索']]) {
    grid.append(choiceButton(label, sizes, Number(setting[key]) || 0, {
      className: 'pref-item', showLabel: true, onChange: value => updateSetting({ [key]: value }),
    }));
  }
  page.append(grid);
  root.append(page);
}

/* ------------------------------ 本地应用锁 ------------------------------ */

async function deriveSecret(secret, salt, iterations = 180000) {
  const secure = requireSecureCrypto();
  const material = await secure.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  return secure.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, 256);
}

function readLockCredentials() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(LOCK_KEY) || 'null'); } catch (_) { return {}; }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  if (saved.version === 2 && saved.credentials && typeof saved.credentials === 'object') {
    return Object.fromEntries(['pin', 'pattern']
      .filter((type) => saved.credentials[type] && typeof saved.credentials[type] === 'object')
      .map((type) => [type, saved.credentials[type]]));
  }
  // v1 只保存一个凭据；读取时兼容，下一次保存任一方式后自动升级为 v2。
  return ['pin', 'pattern'].includes(saved.type) ? { [saved.type]: saved } : {};
}

function hasLockCredential(type = '') {
  const credentials = readLockCredentials();
  return type ? !!credentials[type] : Object.keys(credentials).length > 0;
}

function configuredLockMethods() {
  const methods = Object.keys(readLockCredentials()).filter((type) => ['pin', 'pattern'].includes(type));
  if (setting.appLockUseBiometric && localStorage.getItem(BIO_KEY)) methods.push('biometric');
  return methods;
}

function clearLocalLockCredentials() {
  localStorage.removeItem(LOCK_KEY);
  localStorage.removeItem(BIO_KEY);
  updateSetting({
    appLockEnabled: false,
    appLockUseBiometric: false,
    appLockRequiredMethods: [],
    appLockUnlockRule: 'any',
  });
}

function releaseLocalLock({ notify = true } = {}) {
  const wasLocked = locked || !!lockOverlay;
  recoveryDialog?.close();
  locked = false;
  isolateLockBackground(false);
  lockOverlay?.remove();
  lockOverlay = null;
  if (notify && wasLocked) window.dispatchEvent(new CustomEvent('jmw-local-unlocked'));
}

function setRecoveryStatus(button, message, isError = false) {
  const card = button?.closest?.('.local-lock-card') || lockOverlay?.querySelector('.local-lock-card');
  if (!card) return;
  let status = card.querySelector('.local-lock-recovery-status');
  if (!status) {
    status = h('div', { class: 'hint local-lock-recovery-status', role: 'status', 'aria-live': 'polite' });
    card.append(status);
  }
  status.textContent = message || '';
  status.style.color = isError ? 'var(--danger)' : '';
}

/**
 * 锁屏上的灾难恢复必须是破坏性的“退出并清机”，不能退化成删除凭据后
 * 直接进入应用。所有外部清理成功前始终保留当前锁屏；失败时也不 reload。
 */
async function recoverLocalLock(event) {
  if (recoveryInProgress || recoveryDialog || !locked || !lockOverlay) return false;
  const origin = lockOverlay;
  const button = event?.currentTarget || null;
  const phrase = '清除本机全部数据';
  const typed = await promptDialog({
    title: '灾难恢复确认',
    message: `此操作将退出 JM 账号，并永久删除当前浏览器的全部设置、历史、AI 会话、下载任务与离线正文。请输入“${phrase}”确认：`,
    placeholder: phrase,
    confirmText: '永久清除并退出',
    sensitive: true, trigger: button,
    onOpen: modal => {
      recoveryDialog = modal;
      modal.panel.addEventListener('keydown', e => e.stopPropagation());
    },
  });
  recoveryDialog = null;
  if (typed == null || !locked || origin !== lockOverlay) return false;
  if (typed.trim() !== phrase) {
    setRecoveryStatus(button, `确认短语不匹配；未清除任何数据，请完整输入“${phrase}”。`, true);
    return false;
  }

  recoveryInProgress = true;
  const controls = [...(lockOverlay?.querySelectorAll('button, input') || [])];
  const disabledState = controls.map((control) => control.disabled);
  controls.forEach((control) => { control.disabled = true; });
  if (button) button.textContent = '正在退出并清除本机数据…';
  setRecoveryStatus(button, '正在退出账号并清除离线数据，请勿关闭页面…');
  try {
    // 必须先得到服务端明确成功响应；离线或退出失败时不能绕过本地锁。
    await api.logout();
    const { downloads } = await import('./downloads.js');
    if (!downloads || typeof downloads.clearAll !== 'function') throw new Error('离线清理组件不可用');
    const cleared = await downloads.clearAll();
    if (cleared !== true) throw new Error('离线数据正在被其他清理操作占用，请稍后重试');

    const localKeys = () => {
      const keys = [];
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (key?.startsWith('jmw_')) keys.push(key);
      }
      return keys;
    };
    let keys = localKeys();
    // 最后才移除锁配置；即使前面的普通数据删除意外失败，刷新后仍会保持锁定。
    const lockKeys = new Set([LOCK_KEY, BIO_KEY, SETTING_STORAGE_KEY]);
    for (const key of keys.filter((item) => !lockKeys.has(item))) localStorage.removeItem(key);
    // 另一标签可能恰好在第一轮快照之后写入普通数据；锁配置移除前再收口一次。
    keys = localKeys();
    for (const key of keys.filter((item) => !lockKeys.has(item))) localStorage.removeItem(key);
    for (const key of [LOCK_KEY, BIO_KEY, SETTING_STORAGE_KEY]) localStorage.removeItem(key);
    const remaining = localKeys();
    if (remaining.length) throw new Error('部分本机数据无法删除');

    setRecoveryStatus(button, '清理完成，正在重新载入…');
    location.reload();
    return true;
  } catch (error) {
    // locked/overlay 均保持原状；用户仍须用有效凭据解锁或重新执行灾难恢复。
    setRecoveryStatus(button, `灾难恢复失败，应用仍保持锁定：${error.message || '未知错误'}`, true);
    controls.forEach((control, index) => { control.disabled = disabledState[index]; });
    if (button) button.textContent = '清除本机全部数据、退出账号并重新开始';
    recoveryInProgress = false;
    return false;
  }
}

async function saveLockSecret(secret, type) {
  if (!['pin', 'pattern'].includes(type)) throw new Error('锁定方式不受支持');
  if (secret.length < 4 || secret.length > 128) throw new Error('凭据长度必须为 4–128 位');
  const salt = randomBytes(16);
  const hash = await deriveSecret(secret, salt);
  const credentials = readLockCredentials();
  credentials[type] = { type, salt: toB64(salt), hash: toB64(hash), iterations: 180000 };
  localStorage.setItem(LOCK_KEY, JSON.stringify({ version: 2, credentials }));
}

async function verifyLockSecret(secret, type) {
  const saved = readLockCredentials()[type];
  const iterations = Number(saved?.iterations);
  if (!saved) return false;
  if (saved.type !== type || !['pin', 'pattern'].includes(type) || !Number.isInteger(iterations)
      || iterations < 10000 || iterations > 1000000) {
    throw new Error('本地锁凭据已损坏，请清除后重新设置');
  }
  const salt = strictB64(saved.salt, '锁凭据盐值', { min: 8, max: 64 });
  const expected = strictB64(saved.hash, '锁凭据摘要', { exact: 32 });
  const actual = new Uint8Array(await deriveSecret(secret, salt, iterations));
  if (actual.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < actual.length; i++) mismatch |= actual[i] ^ expected[i];
  return mismatch === 0;
}

async function registerBiometric() {
  requireSecureCrypto();
  if (!window.PublicKeyCredential || !navigator.credentials?.create) throw new Error('当前浏览器或连接不支持设备验证，请确认已使用 HTTPS');
  const credential = await navigator.credentials.create({ publicKey: {
    challenge: randomBytes(32), rp: { name: 'JM Web' }, user: { id: randomBytes(16), name: 'local-user', displayName: '本地用户' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' }, timeout: 60000,
  } });
  if (!credential) throw new Error('设备验证注册失败');
  localStorage.setItem(BIO_KEY, toB64(credential.rawId));
}

async function verifyBiometric() {
  const value = localStorage.getItem(BIO_KEY);
  if (!value || !navigator.credentials?.get) return false;
  const credentialId = strictB64(value, '设备凭据', { min: 8, max: 1024 });
  const credential = await navigator.credentials.get({ publicKey: {
    challenge: randomBytes(32), allowCredentials: [{ type: 'public-key', id: credentialId }],
    userVerification: 'required', timeout: 60000,
  } });
  return !!credential;
}

function patternPad(onDone) {
  const selected = [];
  const ns = 'http://www.w3.org/2000/svg';
  const createSvg = (tag, attrs = {}) => {
    const el = typeof document.createElementNS === 'function' ? document.createElementNS(ns, tag) : h(tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };
  const centerOf = (idx) => [(idx % 3) * 100 + 50, Math.floor(idx / 3) * 100 + 50];
  const label = h('div', { class: 'hint pattern-status' }, '按住滑动或依次点选至少 4 个点');
  const svg = createSvg('svg', { class: 'pattern-svg', viewBox: '0 0 300 300', 'aria-hidden': 'true' });
  const polyline = createSvg('polyline', { class: 'pattern-polyline', points: '' });
  const cursorLine = createSvg('line', { class: 'pattern-cursor', x1: '0', y1: '0', x2: '0', y2: '0', opacity: '0' });
  svg.append(polyline, cursorLine);

  const dots = [];
  const grid = h('div', { class: 'pattern-grid' });
  const stage = h('div', { class: 'pattern-stage' }, svg, grid);

  const updateVisuals = () => {
    dots.forEach((dot, idx) => dot.classList.toggle('on', selected.includes(idx)));
    polyline.setAttribute('points', selected.map((idx) => centerOf(idx).join(',')).join(' '));
    label.textContent = selected.length
      ? `已连接 ${selected.length} 个点（${selected.map((x) => x + 1).join(' → ')}）`
      : '按住滑动或依次点选至少 4 个点';
  };

  const addNode = (idx) => {
    if (idx < 0 || idx > 8 || selected.includes(idx)) return;
    if (selected.length) {
      const prev = selected[selected.length - 1];
      const r1 = Math.floor(prev / 3); const c1 = prev % 3;
      const r2 = Math.floor(idx / 3); const c2 = idx % 3;
      if ((r1 + r2) % 2 === 0 && (c1 + c2) % 2 === 0) {
        const mid = ((r1 + r2) / 2) * 3 + (c1 + c2) / 2;
        if (!selected.includes(mid)) selected.push(mid);
      }
    }
    selected.push(idx);
    updateVisuals();
  };

  const reset = () => {
    selected.length = 0;
    cursorLine.setAttribute('opacity', '0');
    updateVisuals();
  };

  for (let i = 0; i < 9; i++) {
    const dot = h('button', {
      class: 'pattern-dot',
      type: 'button',
      'aria-label': `图案点 ${i + 1}`,
      onclick: () => { if (!dragging) addNode(i); },
    }, h('span', { class: 'pattern-dot-core', 'aria-hidden': 'true' }));
    dots.push(dot);
    grid.append(dot);
  }

  let dragging = false;
  let activePointer = null;
  const hitTest = (clientX, clientY) => {
    const rect = stage.getBoundingClientRect?.();
    if (!rect || !rect.width || !rect.height) return null;
    const vx = ((clientX - rect.left) / rect.width) * 300;
    const vy = ((clientY - rect.top) / rect.height) * 300;
    for (let i = 0; i < 9; i++) {
      const [cx, cy] = centerOf(i);
      if (Math.hypot(vx - cx, vy - cy) <= 34) return { hit: i, vx, vy };
    }
    return { hit: -1, vx, vy };
  };

  stage.addEventListener('pointerdown', (event) => {
    const probe = hitTest(event.clientX, event.clientY);
    if (!probe || probe.hit < 0) return;
    event.preventDefault();
    if (selected.length) reset();
    dragging = true;
    activePointer = event.pointerId;
    try { stage.setPointerCapture?.(event.pointerId); } catch (_) {}
    addNode(probe.hit);
  });
  stage.addEventListener('pointermove', (event) => {
    if (!dragging || event.pointerId !== activePointer) return;
    const probe = hitTest(event.clientX, event.clientY);
    if (!probe) return;
    if (probe.hit >= 0) addNode(probe.hit);
    if (selected.length) {
      const [x1, y1] = centerOf(selected[selected.length - 1]);
      cursorLine.setAttribute('x1', String(x1));
      cursorLine.setAttribute('y1', String(y1));
      cursorLine.setAttribute('x2', String(Math.max(0, Math.min(300, probe.vx))));
      cursorLine.setAttribute('y2', String(Math.max(0, Math.min(300, probe.vy))));
      cursorLine.setAttribute('opacity', '1');
    }
  });
  const endDrag = (event) => {
    if (!dragging || (activePointer != null && event.pointerId !== activePointer)) return;
    try { stage.releasePointerCapture?.(event.pointerId); } catch (_) {}
    activePointer = null;
    cursorLine.setAttribute('opacity', '0');
    setTimeout(() => { dragging = false; }, 0);
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  return h('div', { class: 'pattern-pad' }, stage, label, h('div', { class: 'setting-actions' },
    h('button', { class: 'btn', type: 'button', onclick: reset }, '重置'),
    h('button', { class: 'btn primary', type: 'button', onclick: () => selected.length >= 4 ? onDone(selected.join(''), reset) : toast('至少连接 4 个点') }, '确认图案')));
}

export function securityView(root) {
  const page = h('div', { class: 'page settings-page' }, pageTitle('应用锁与隐私'));
  const password = h('input', { class: 'input', type: 'password', autocomplete: 'new-password',
    'aria-label': '新的 PIN 或口令', placeholder: '设置 4–128 位 PIN 或口令', dataset: { clipboardPrivate: 'true' } });
  const methodStatus = h('div', { class: 'hint', role: 'status' });
  const requiredWrap = h('div', { class: 'setting-item' });
  const enabledToggle = h('input', { type: 'checkbox', checked: !!setting.appLockEnabled });
  const refreshMethods = () => {
    const configured = configuredLockMethods();
    const labels = { pin: 'PIN / 口令', pattern: '图案', biometric: '设备验证' };
    methodStatus.textContent = configured.length ? `已配置：${configured.map((item) => labels[item]).join('、')}` : '尚未配置锁定凭据';
    const selected = new Set(Array.isArray(setting.appLockRequiredMethods) ? setting.appLockRequiredMethods : []);
    if (!selected.size) configured.forEach((method) => selected.add(method));
    const checks = configured.map((method) => {
      const input = h('input', { type: 'checkbox', checked: selected.has(method) });
      input.onchange = () => {
        const next = new Set(Array.isArray(setting.appLockRequiredMethods) && setting.appLockRequiredMethods.length
          ? setting.appLockRequiredMethods : configured);
        if (input.checked) next.add(method); else next.delete(method);
        if (setting.appLockUnlockRule === 'required' && !next.size) {
          input.checked = true; toast('全部验证规则至少需要一种方式'); return;
        }
        updateSetting({ appLockRequiredMethods: [...next].filter((item) => configured.includes(item)) });
      };
      return h('label', { class: 'chip' }, input, labels[method]);
    });
    requiredWrap.hidden = setting.appLockUnlockRule !== 'required';
    requiredWrap.replaceChildren(
      h('div', { class: 'lab' }, '全部验证时需要通过'),
      h('div', { class: 'hint', style: 'margin-bottom:8px' }, 'PIN、图案和设备验证可以同时保留；选择“全部选中方式”时逐项验证。'),
      h('div', { class: 'chips' }, checks.length ? checks : h('span', { class: 'hint' }, '请先配置凭据')),
    );
  };
  const credentialGroup = h('div', { class: 'setting-group' }, h('div', { class: 'setting-item' },
    h('div', { class: 'lab' }, hasLockCredential('pin') ? '更换 PIN / 口令' : '设置 PIN / 口令'), password,
    h('button', { class: 'btn', style: 'margin-top:8px', type: 'button', onclick: async event => {
      const button = event.currentTarget;
      const value = password.value;
      if (value.length < 4 || value.length > 128) { password.focus(); return toast('凭据长度必须为 4–128 位'); }
      const repeat = await promptDialog({ title: '确认新的 PIN 或口令', type: 'password', sensitive: true,
        placeholder: '请再次输入', autocomplete: 'new-password', confirmText: '保存并启用' });
      if (repeat == null || locked || !button.isConnected) return;
      if (repeat !== value) { password.select(); return toast('两次输入不一致，未保存'); }
      button.disabled = true;
      try {
        await saveLockSecret(value, 'pin');
        updateSetting({ appLockEnabled: true, appLockMode: 'pin' });
        enabledToggle.checked = true; password.value = ''; refreshMethods();
        toast(hasLockCredential('pattern') ? 'PIN 已保存，并保留已有图案' : 'PIN 应用锁已启用');
      }
      catch (error) { toast(error.message); }
      finally { button.disabled = false; }
    } }, '保存并启用')));
  const patternGroup = h('details', { class: 'setting-group disclosure lock-pattern' },
    h('summary', null, hasLockCredential('pattern') ? '更换图案锁' : '设置图案锁', icon('chevron-down', 16)), patternPad(async (secret, reset) => {
      try {
        await saveLockSecret(secret, 'pattern'); updateSetting({ appLockEnabled: true, appLockMode: 'pattern' });
        enabledToggle.checked = true; refreshMethods();
        reset();
        patternGroup.open = false;
        toast(hasLockCredential('pin') ? '图案已保存，并保留已有 PIN' : '图案锁已启用');
      } catch (error) { toast(error.message); }
    }));
  const biometric = h('button', { class: 'btn', onclick: async () => {
    try { await registerBiometric(); updateSetting({ appLockUseBiometric: true }); biometricToggle.checked = true; refreshMethods(); toast('设备生物识别已注册'); }
    catch (error) { toast(error.message); }
  } }, '注册设备生物识别');
  const rule = h('select', { class: 'input', 'aria-label': '解锁规则' },
    h('option', { value: 'any', selected: setting.appLockUnlockRule !== 'required' }, '任一方式通过'),
    h('option', { value: 'required', selected: setting.appLockUnlockRule === 'required' }, '全部选中方式都通过'));
  rule.onchange = () => {
    const methods = configuredLockMethods();
    if (rule.value === 'required' && !methods.length) {
      rule.value = 'any'; toast('请先配置至少一种锁定凭据'); return;
    }
    const patch = { appLockUnlockRule: rule.value };
    if (rule.value === 'required' && !(Array.isArray(setting.appLockRequiredMethods) && setting.appLockRequiredMethods.some((item) => methods.includes(item)))) {
      patch.appLockRequiredMethods = methods;
    }
    updateSetting(patch); refreshMethods();
  };
  enabledToggle.addEventListener('change', () => {
    if (enabledToggle.checked && !hasLockCredential()) {
      enabledToggle.checked = false;
      updateSetting({ appLockEnabled: false });
      password.focus();
      toast('请先保存 PIN、口令或图案，再启用应用锁');
      return;
    }
    updateSetting({ appLockEnabled: enabledToggle.checked });
  });
  const biometricToggle = h('input', { type: 'checkbox', checked: !!setting.appLockUseBiometric });
  biometricToggle.onchange = () => {
    if (biometricToggle.checked && !localStorage.getItem(BIO_KEY)) {
      biometricToggle.checked = false; toast('请先注册设备验证'); return;
    }
    updateSetting({ appLockUseBiometric: biometricToggle.checked }); refreshMethods();
  };
  const enabledRow = h('label', { class: 'setting-row toggle-row' },
    h('div', null, h('div', { class: 'lab' }, '启用应用锁'),
      h('div', { class: 'hint' }, '访问口令是服务器级保护；这里是当前浏览器的个人锁。')),
    enabledToggle);
  const status = h('div', { class: 'setting-group' },
    h('div', { class: 'setting-item' }, enabledRow, methodStatus),
    h('div', { class: 'setting-item' }, toggleRow('离开页面后重新锁定', 'appLockOnHidden')),
    h('div', { class: 'setting-item' }, toggleRow('隐私伪装模式', 'privacyMode', '失焦时遮盖内容并使用中性页面标题。')));
  const options = h('div', { class: 'setting-group' },
    h('div', { class: 'setting-item' }, biometric),
    h('div', { class: 'setting-item' }, h('label', { class: 'setting-row toggle-row' },
      h('div', null, h('div', { class: 'lab' }, '启用设备生物识别'), h('div', { class: 'hint' }, '需要先在本浏览器注册设备验证。')), biometricToggle)),
    h('div', { class: 'setting-item setting-row' }, h('div', { class: 'lab' }, '解锁规则'), rule),
    requiredWrap,

    h('button', { class: 'setting-item btn ghost', style: 'color:var(--danger);width:100%;text-align:left', onclick: async () => {
      const ok = await confirmDialog({
        title: '清除所有锁定凭据',
        message: '将移除已保存的 PIN、图案与生物识别凭据，并关闭本地应用锁。是否继续？',
        confirmText: '清除凭据',
        danger: true,
      });
      if (!ok) return;
      clearLocalLockCredentials();
      enabledToggle.checked = false; biometricToggle.checked = false; rule.value = 'any'; refreshMethods(); toast('应用锁凭据已清除');
    } }, icon('trash-2', 16), '清除所有锁定凭据'));
  refreshMethods();
  const cryptoWarning = hasSecureCrypto() ? null : h('div', {
    class: 'error-box', role: 'status',
  }, '当前连接没有可用的 Web Crypto。应用锁和加密备份需要 HTTPS（localhost 除外）。');
  page.append(...[cryptoWarning, status, credentialGroup, patternGroup, options].filter(Boolean));
  root.append(page);
}

async function showLockGate({ forceRecovery = false } = {}) {
  if (!setting.appLockEnabled || lockOverlay) return;
  const credentials = readLockCredentials();
  if (!Object.keys(credentials).length) {
    const hasUnreadableCredential = localStorage.getItem(LOCK_KEY) != null;
    if (!hasUnreadableCredential && !forceRecovery) {
      // 旧设置可能留下“已启用但没有凭据”的假锁状态，不能继续向用户声称受保护。
      locked = false;
      updateSetting({ appLockEnabled: false, appLockRequiredMethods: [] });
      return;
    }
    locked = true;
    lockOverlay = h('div', {
      class: 'local-lock-overlay', role: 'dialog', 'aria-modal': 'true',
      'aria-labelledby': 'local-lock-recovery-title',
    },
      h('div', { class: 'card local-lock-card' }, icon('lock', 36),
        h('h2', { id: 'local-lock-recovery-title' }, '应用锁凭据已损坏'),
        h('div', { class: 'hint' }, '无法读取当前浏览器保存的锁凭据。灾难恢复会退出账号并永久清除当前浏览器的全部 JM Web 数据。'),
        h('button', { class: 'btn ghost block', type: 'button', style: 'color:var(--danger)', onclick: recoverLocalLock }, '清除本机全部数据、退出账号并重新开始')));
    document.body.append(lockOverlay);
    isolateLockBackground(true);
    queueMicrotask(() => lockOverlay?.querySelector('button')?.focus());
    return;
  }
  locked = true;
  const biometricConfigured = !!(setting.appLockUseBiometric && localStorage.getItem(BIO_KEY));
  const biometricReady = !!(biometricConfigured && navigator.credentials?.get);
  const configured = [...Object.keys(credentials), ...(biometricConfigured ? ['biometric'] : [])];
  const selectedRequired = (Array.isArray(setting.appLockRequiredMethods) ? setting.appLockRequiredMethods : [])
    .filter((method) => configured.includes(method));
  const required = setting.appLockUnlockRule === 'required'
    ? (selectedRequired.length ? selectedRequired : configured)
    : [];
  const visible = setting.appLockUnlockRule === 'required' ? required : configured;
  const unavailable = required.filter((method) => method === 'biometric' && !biometricReady);
  const pinInput = visible.includes('pin')
    ? h('input', { class: 'input', type: 'password', autocomplete: 'current-password', 'aria-label': 'PIN 或口令', placeholder: '输入 PIN 或口令' }) : null;
  const lockStatus = h('div', { class: 'hint', role: 'status', 'aria-live': 'polite' });
  const passed = new Set();
  let unlocking = false;
  const setLockStatus = (message, isError = false) => {
    lockStatus.textContent = message || '';
    lockStatus.style.color = isError ? 'var(--danger)' : '';
  };
  const finishIfAllowed = () => {
    const allowed = setting.appLockUnlockRule === 'required'
      ? required.length > 0 && required.every((method) => passed.has(method))
      : passed.size > 0;
    if (!allowed) return false;
    releaseLocalLock();
    return true;
  };
  const pendingText = () => {
    const labels = { pin: 'PIN / 口令', pattern: '图案', biometric: '设备验证' };
    const pending = required.filter((method) => !passed.has(method));
    return pending.length ? `已通过当前步骤，还需：${pending.map((item) => labels[item]).join('、')}` : '';
  };
  const unlock = async (type, secretValue) => {
    if (unlocking) return;
    unlocking = true;
    lockOverlay?.setAttribute('aria-busy', 'true');
    setLockStatus('正在验证…');
    try {
      const secret = type === 'pin' ? pinInput?.value || '' : String(secretValue || '');
      if (!(await verifyLockSecret(secret, type))) {
        if (type === 'pin' && pinInput) { pinInput.value = ''; pinInput.focus(); }
        setLockStatus('解锁凭据错误，请重试', true);
        return;
      }
      passed.add(type);
      if (type === 'pin' && pinInput) pinInput.value = '';
      if (!finishIfAllowed()) setLockStatus(pendingText());
    } catch (error) {
      setLockStatus(`无法验证凭据：${error.message || '浏览器加密功能不可用'}`, true);
    } finally {
      unlocking = false;
      lockOverlay?.removeAttribute('aria-busy');
    }
  };
  const methodControls = h('div', { class: 'lock-method-controls' });
  if (pinInput) methodControls.append(
    h('div', { class: 'lock-method' }, h('div', { class: 'lab' }, 'PIN / 口令'), pinInput,
      h('button', { class: 'btn primary block', onclick: () => unlock('pin') }, '验证 PIN / 口令')),
  );
  if (visible.includes('pattern')) methodControls.append(
    h('div', { class: 'lock-method' }, h('div', { class: 'lab' }, '图案'), patternPad((secret) => unlock('pattern', secret))),
  );
  if (visible.includes('biometric')) methodControls.append(h('button', {
    class: 'btn block', disabled: !biometricReady, onclick: async () => {
      if (unlocking) return;
      unlocking = true; lockOverlay?.setAttribute('aria-busy', 'true'); setLockStatus('正在等待设备验证…');
      try {
        if (await verifyBiometric()) {
          passed.add('biometric');
          if (!finishIfAllowed()) setLockStatus(pendingText());
        } else setLockStatus('设备验证未通过，请重试', true);
      } catch (error) { setLockStatus(error.message || '设备验证失败', true); }
      finally { unlocking = false; lockOverlay?.removeAttribute('aria-busy'); }
    },
  }, biometricReady ? '使用设备生物识别' : '设备生物识别当前不可用'));
  lockOverlay = h('div', {
    class: 'local-lock-overlay', role: 'dialog', 'aria-modal': 'true', tabindex: '-1',
    'aria-labelledby': 'local-lock-title',
  },
    h('div', { class: 'card local-lock-card' }, icon('lock', 36),
      h('h2', { id: 'local-lock-title' }, 'JM Web 已锁定'),
      setting.appLockUnlockRule === 'required'
        ? h('div', { class: 'hint' }, `需要完成 ${required.length} 种已选验证方式。`) : h('div', { class: 'hint' }, '任选一种已配置方式即可解锁。'),
      unavailable.length ? h('div', { class: 'hint', style: 'color:var(--danger)' }, '所需设备验证当前不可用；为避免降低锁定强度，不会自动切换为任一方式。') : null,
      methodControls,
      lockStatus,
      h('button', { class: 'btn ghost block', type: 'button', style: 'color:var(--danger)', onclick: recoverLocalLock },
        '无法解锁？清除本机全部数据并退出账号')));
  pinInput?.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 && !event.repeat) unlock('pin');
  });
  document.body.append(lockOverlay);
  isolateLockBackground(true);
  lockOverlay.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); return; }
    if (event.key !== 'Tab') return;
    const focusable = [...lockOverlay.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])')];
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (document.activeElement === lockOverlay || focusable.length === 1
        || (event.shiftKey && document.activeElement === first)
        || (!event.shiftKey && document.activeElement === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  });
  const desktopFocusTarget = pinInput || lockOverlay.querySelector('.pattern-dot')
    || lockOverlay.querySelector('button:not(:disabled)') || lockOverlay;
  const initialFocusTarget = shouldAutoFocusEditable() ? desktopFocusTarget : lockOverlay;
  queueMicrotask(() => initialFocusTarget?.focus({ preventScroll: true }));
}

export function isLocalAppLocked() { return locked; }

/* ------------------------------ 备份恢复 ------------------------------ */

async function encryptBackup(value, password) {
  const salt = randomBytes(16); const iv = randomBytes(12); const iterations = 210000;
  const secure = requireSecureCrypto();
  const material = await secure.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await secure.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const body = await secure.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(value)));
  return { encrypted: true, kdf: 'PBKDF2-SHA256', iterations, salt: toB64(salt), iv: toB64(iv), data: toB64(body) };
}

async function decryptBackup(value, password) {
  if (!value.encrypted) return value;
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.encrypted !== true
      || value.kdf !== 'PBKDF2-SHA256') throw new Error('加密备份格式不受支持');
  const iterations = Number(value.iterations);
  if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 1000000) {
    throw new Error('加密备份迭代参数不合法');
  }
  const salt = strictB64(value.salt, '备份盐值', { exact: 16 });
  const iv = strictB64(value.iv, '备份 IV', { exact: 12 });
  const ciphertext = strictB64(value.data, '备份密文', { min: 16, max: 16 * 1024 * 1024 });
  const secure = requireSecureCrypto();
  try {
    const material = await secure.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await secure.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const body = await secure.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    const payload = JSON.parse(dec.decode(body));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('invalid payload');
    return payload;
  } catch (_) {
    throw new Error('备份口令错误或文件已损坏');
  }
}

function downloadJson(value, name) {
  const blob = new Blob([JSON.stringify(value)], { type: 'application/json' });
  if (blob.size > 20 * 1024 * 1024) throw new Error('文件超过恢复上限 20 MiB，未生成无法恢复的备份');
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: name }); document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function rebuildOfflineDownloads(requests, active) {
  const list = Array.isArray(requests) ? requests.slice(0, 1000) : [];
  if (!list.length) return { queued: 0, failed: 0 };
  const { downloads } = await import('./downloads.js');
  await downloads.ready;
  let queued = 0; let failed = 0;
  for (const request of list) {
    if (!active()) break;
    const aid = String(request?.aid || '').trim();
    if (!/^\d{1,24}$/.test(aid)) { failed++; continue; }
    let chapterIds = null;
    if (request.chapterIds != null) {
      if (!Array.isArray(request.chapterIds)) { failed++; continue; }
      chapterIds = [...new Set(request.chapterIds.map((id) => String(id || '').trim())
        .filter((id) => /^\d{1,24}$/.test(id)))].slice(0, 10_000);
      if (!chapterIds.length) { failed++; continue; }
    }
    try {
      await downloads.enqueueAlbum(aid, {
        chapterIds,
        name: String(request.name || '').slice(0, 300),
        shunt: setting.shunt,
        concurrency: 3,
      });
      queued++;
    } catch (_) { failed++; }
  }
  return { queued, failed };
}

export function backupView(root) {
  const page = h('div', { class: 'page settings-page backup-page' }, pageTitle('备份与恢复'));
  const active = () => page.isConnected && !locked;
  const password = h('input', { class: 'input', type: 'password', 'aria-label': '备份加密口令',
    placeholder: '可选：备份加密口令', autocomplete: 'new-password', dataset: { clipboardPrivate: 'true' } });
  const file = h('input', { class: 'input', type: 'file', 'aria-label': '选择备份文件', accept: 'application/json,.json' });
  const rebuild = h('input', { type: 'checkbox', 'aria-label': '恢复后询问是否重建下载任务' });
  const exportStatus = h('div', { class: 'operation-status', role: 'status' });
  const restoreStatus = h('div', { class: 'operation-status', role: 'status' });
  const save = h('button', { class: 'btn primary', type: 'button', onclick: exportFile }, '导出备份');
  const review = h('button', { class: 'btn', type: 'button', onclick: reviewFile }, '预览恢复范围');
  function working(busy) {
    save.disabled = review.disabled = password.disabled = file.disabled = rebuild.disabled = busy;
  }

  async function exportFile() {
    working(true);
    exportStatus.textContent = '正在读取本机数据…';
    const secret = password.value;
    try {
      if (!secret && !await confirmDialog({
        title: '导出未加密备份？', confirmText: '导出未加密文件', danger: true,
        message: '文件可能含有阅读、搜索记录和 AI 对话。任何拿到文件的人都能读取，可取消后设置加密口令。',
      })) { exportStatus.textContent = '已取消导出'; return; }
      if (!active()) return;
      let offline = null;
      try { offline = await (await import('./offline.js')).exportOfflineMetadata(); }
      catch (_) {
        if (!active()) return;
        if (!await confirmDialog({ title: '离线目录读取失败', message: '仅导出本机偏好和记录，不包含离线作品目录。',
          confirmText: '仅导出本机数据' })) { exportStatus.textContent = '已取消导出'; return; }
      }
      if (!active()) return;
      const local = exportLocalState();
      previewLocalState(local);
      const payload = { format: 'jmw-backup', version: 2, createdAt: new Date().toISOString(), local, offline };
      const output = secret ? await encryptBackup(payload, secret) : payload;
      if (!active()) return;
      downloadJson(output, `jm-web-backup-${new Date().toISOString().slice(0, 10)}.json`);
      exportStatus.textContent = '已请求下载' + (secret ? '加密' : '未加密') + '备份' + (offline ? '，包含离线目录。' : '，不含离线目录。');
      password.value = '';
    } catch (error) { exportStatus.textContent = '导出失败：' + (error instanceof SyntaxError ? '本机记录格式异常' : error.message); }
    finally { working(false); }
  }

  async function reviewFile() {
    const source = file.files?.[0];
    if (!source) { file.focus(); restoreStatus.textContent = '请先选择备份文件。'; return; }
    const askRebuild = rebuild.checked;
    working(true);
    let progress = '';
    restoreStatus.textContent = '正在核对文件，尚未写入…';
    try {
      if (source.size > 20 * 1024 * 1024) throw new Error('备份文件超过 20 MiB');
      let payload = JSON.parse(await source.text());
      if (!active()) return;
      if (payload?.encrypted) {
        const pass = await promptDialog({
          title: '输入备份解密口令', message: '仅在本机解密并预览，确认后才会写入。',
          type: 'password', autocomplete: 'current-password', placeholder: '备份加密口令',
          confirmText: '解密并预览', sensitive: true,
        });
        if (pass == null) { restoreStatus.textContent = '已取消恢复'; return; }
        if (!active()) return;
        payload = await decryptBackup(payload, pass);
      }
      if (payload?.format !== 'jmw-backup' || !payload.local || ![1, 2].includes(Number(payload.version ?? 1))) {
        throw new Error('不是支持的 JM Web 备份');
      }
      const names = previewLocalState(payload.local);
      const offline = payload.offline && await import('./offline.js');
      const scope = offline && offline.previewOfflineMetadata(payload.offline);
      if (!names.length && !scope?.albums && !scope?.chapters && !scope?.requests) throw new Error('备份没有可恢复的记录');
      if (!active()) return;
      const accept = await confirmDialog({
        title: '确认恢复范围', danger: true, confirmText: '确认恢复',
        message: [
          names.length ? '将替换本机的' + names.join('、') + '。' : '',
          scope ? `离线目录含 ${scope.albums} 本、${scope.chapters} 话，仅补充缺少的记录，不覆盖现有章节。` : '',
          '不修改登录信息和本机锁，也不会自动下载图片。',
        ].join(''),
      });
      if (!accept) { restoreStatus.textContent = '已取消，未写入任何数据。'; return; }
      if (!active()) return;
      restoreStatus.textContent = '正在恢复，请留在本页…';
      const result = offline ? await offline.importOfflineMetadata(payload.offline) : null;
      if (result) progress = `已补充 ${result.albums} 本、${result.chapters} 话目录。`;
      if (!active()) return;
      const applied = importLocalState(payload.local);
      progress += `已恢复 ${applied} 组本机数据。`;
      syncSettingFromStorage(localStorage.getItem(SETTING_STORAGE_KEY));
      const requests = result?.restoreRequests || [];
      if (active() && askRebuild && requests.length) {
        const accepted = await confirmDialog({
          title: '重建离线下载队列', confirmText: '重建下载队列',
          message: `将联网下载 ${requests.length} 本作品（含 ${requests.filter(row => !row.chapterIds).length} 本整本任务），可能使用较多流量和空间。`,
        });
        if (accepted && active()) {
          restoreStatus.textContent = `正在重建 ${requests.length} 个下载任务…`;
          const queue = await rebuildOfflineDownloads(requests, active);
          progress += `已入队 ${queue.queued} 个，失败 ${queue.failed} 个。`;
        } else progress += '未重建下载队列。';
      }
      file.value = '';
      restoreStatus.replaceChildren(h('span', null, progress),
        h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, '刷新页面'));
    } catch (error) {
      const reason = error instanceof SyntaxError ? '文件格式不正确' : error.message;
      restoreStatus.textContent = progress ? progress + '后续步骤未完成：' + reason : '无法恢复：' + reason;
    } finally { working(false); }
  }
  page.append(
    h('section', { class: 'setting-group' }, h('div', { class: 'setting-item' },
      h('h2', { class: 'lab' }, '导出本机数据'),
      h('p', { class: 'hint' }, '设置、阅读和搜索记录、AI 对话和人格、离线作品目录。不含图片正文、登录信息及应用锁凭据。'),
      password, h('div', { class: 'setting-actions' }, save), exportStatus)),
    h('section', { class: 'setting-group' }, h('div', { class: 'setting-item' },
      h('h2', { class: 'lab' }, '从备份恢复'),
      h('p', { class: 'hint' }, '选择本机 JSON 文件（最多 20 MiB）。确认前只核对范围。'), file,
      h('label', { class: 'setting-row toggle-row restore-option' },
        h('span', null, '恢复后询问是否重建下载任务'), rebuild),
      h('div', { class: 'setting-actions' }, review), restoreStatus)));
  root.append(page);
}

/* ------------------------------ 离线启动与缓存 ------------------------------ */

export async function cacheView(root) {
  const page = h('div', { class: 'page settings-page storage-page' }, pageTitle('存储与缓存'), loadingBox());
  root.append(page);
  const offline = await import('./offline.js');
  if (!page.isConnected) return;
  const fm = n => Number.isFinite(n) ? (n / 1048576).toFixed(1) + ' MiB' : '未知';
  const metrics = h('div', { class: 'setting-item storage-summary', role: 'status' });
  const startup = h('p', { class: 'hint', role: 'status' });
  const integrityMode = h('select', { class: 'input', 'aria-label': '进入离线页时自动检查' },
    h('option', { value: 'off', selected: setting.cacheIntegrityCheckMode === 'off' }, '关闭'),
    h('option', { value: 'partial', selected: setting.cacheIntegrityCheckMode === 'partial' }, '检查目录和封面'),
    h('option', { value: 'full', selected: setting.cacheIntegrityCheckMode === 'full' }, '逐页检查图片'));
  integrityMode.onchange = () => updateSetting({ cacheIntegrityCheckMode: integrityMode.value });
  let count = '';
  let request = 0;
  async function summary() {
    const seq = ++request;
    try {
      const [estimate, albums] = await Promise.all([offline.getOfflineStorageEstimate(), offline.listOfflineAlbums()]);
      if (!page.isConnected || request !== seq) return;
      count = albums.length + ' 本 · ' + fm(estimate.offlineBytes);
      metrics.replaceChildren(h('strong', null, count),
        h('div', { class: 'hint' }, '本机离线作品 · ' + (estimate.persistent ? '已持久保存' : '由浏览器管理')),
        h('div', { class: 'hint' }, '本站存储总计 ' + fm(estimate.browserUsage) + ' / 配额 ' + fm(estimate.browserQuota)));
    } catch (_) {
      if (request !== seq) return;
      count = '';
      metrics.replaceChildren(errorBox('无法读取本机存储', summary));
    }
  }
  async function inspectShell() {
    try {
      const state = await offline.shellCommand('SHELL_STATUS');
      startup.textContent = state.ready ? '已准备断网启动。' : '离线启动尚未就绪。';
    } catch (_) { startup.textContent = '无法确认外壳状态，请联网刷新核对。'; }
  }
  const buttons = [];
  let busy = false;
  function action(label, operation, { danger = false, impact } = {}) {
    const status = h('div', { class: 'operation-status', role: 'status' });
    const button = h('button', { class: 'btn' + (danger ? ' destructive' : ''), type: 'button',
      onclick: async () => {
        if (busy) return;
        busy = true;
        try {
          if (impact && !await confirmDialog({
            title: label + '？', message: impact(), confirmText: label, trigger: button, danger,
          })) return;
          if (!page.isConnected || locked) return;
          for (const other of buttons) other.setAttribute('aria-disabled', 'true');
          status.textContent = '处理中…';
          status.textContent = await operation();
          await summary();
        } catch (error) {
          status.textContent = '操作未确认：' + (error.message || '请刷新核对');
        } finally {
          busy = false;
          for (const other of buttons) other.removeAttribute('aria-disabled');
        }
      },
    }, label);
    buttons.push(button);
    return h('div', { class: 'storage-action' }, button, status);
  }
  const shell = type => async () => {
    try {
      await offline.shellCommand(type);
      return type === 'PRECACHE_SHELL' ? '外壳已重新下载并校验。' : '已清理离线外壳，作品保留。';
    } finally { await inspectShell(); }
  };
  page.replaceChildren(pageTitle('存储与缓存'),
    h('section', { class: 'setting-group' }, metrics,
      h('div', { class: 'setting-item' },
        h('label', { class: 'setting-row' }, h('span', { class: 'lab' }, '进入离线页时自动检查'), integrityMode),
        h('p', { class: 'hint' }, '逐页检查会读取本机原件，可能需要较长时间。'),
        h('div', { class: 'setting-actions' },
          action('完整检查', async () => (await offline.checkOfflineIntegrity({ mode: 'full' })).message),
          h('a', { href: '#/downloads', class: 'btn' }, '管理离线作品')))),
    h('section', { class: 'setting-group' }, h('div', { class: 'setting-item' },
      h('h2', { class: 'lab' }, '离线启动外壳'), startup,
      h('p', { class: 'hint' }, '只含启动所需的页面和程序文件，与离线漫画分开保存。'),
      h('div', { class: 'setting-actions' },
        action('重新准备', shell('PRECACHE_SHELL')),
        action('清理离线外壳', shell('CLEAR_SHELL_CACHE'), { danger: true,
          impact: () => '清理后可能无法断网启动。离线作品、下载任务和历史不会删除，请在下次断网前重新准备。' })))),
    h('section', { class: 'setting-group' }, h('div', { class: 'setting-item' },
      h('h2', { class: 'lab' }, '删除本机原件'),
      h('p', { class: 'hint' }, '将停止下载并删除所有离线图片。备份只含目录，不能恢复原图。'),
      action('删除全部离线漫画', async () => {
        const { downloads } = await import('./downloads.js');
        if (!page.isConnected || locked) return '操作已取消';
        if (await downloads.clearAll() !== true) throw new Error('有其他清理操作正在进行，请稍后核对');
        return '下载任务和离线作品已删除。';
      }, { danger: true, impact: () => `确定停止所有下载任务并永久删除本机离线漫画${count ? '（' + count + '）' : ''}吗？无法撤销。` }))));
  await Promise.all([summary(), inspectShell()]);
}

/* ------------------------------ 启动任务 ------------------------------ */

async function autoSignIn() {
  if (!setting.autoSignInEnabled || locked || autoSignInStarted) return;
  try {
    const me = (await api.me()).user; if (!me || locked) return;
    const daily = (await api.daily(me.uid)).data;
    // 只有成功读取到当前账号的签到数据后才锁定本次启动任务；网络暂时失败或
    // 启动时尚未登录时，后续登录事件仍可再次触发自动签到。
    autoSignInStarted = true;
    const records = (Array.isArray(daily?.record) ? daily.record.flat() : [])
      .filter((item) => item && typeof item === 'object' && !Array.isArray(item));
    const now = new Date();
    const pad2 = (n) => String(n).padStart(2, '0');
    const todayKey = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    const parseDayKey = (raw) => {
      const text = String(raw ?? '').trim();
      if (!text) return '';
      const full = text.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
      if (full) return `${full[1]}-${pad2(full[2])}-${pad2(full[3])}`;
      const md = text.match(/^(\d{1,2})[./-](\d{1,2})$/);
      if (md) return `${now.getFullYear()}-${pad2(md[1])}-${pad2(md[2])}`;
      return '';
    };
    const datedToday = records.find((item) => parseDayKey(item.date) === todayKey);
    const hasDates = records.some((item) => parseDayKey(item.date));
    const today = datedToday || (!hasDates ? records[now.getDate() - 1] : null);
    const signed = today?.signed === true || today?.signed === 1 || today?.signed === '1'
      || String(today?.signed).toLowerCase() === 'true';
    if (!locked && daily?.daily_id && !signed) await api.dailyCheck(me.uid, daily.daily_id);
  } catch (_) {}
}

export function clipboardAlbumIdFromText(value) {
  if (typeof value !== 'string') return '';
  const match = /(?:JM\s*|album\/|photo\/)(\d{3,10})/i.exec(value);
  return match ? match[1] : '';
}

function handleClipboardPaste(event) {
  // iOS 会把启动、focus 或 visibilitychange 中的 Clipboard.readText 视为
  // 被动读取，并持续展示“粘贴/允许粘贴”系统浮层。这里只处理用户真实触发
  // 的 paste 事件；“提取漫画编码”页的显式按钮仍可按用户手势读取剪贴板。
  if (locked || !setting.clipboardAutoDetectEnabled || document.visibilityState !== 'visible'
      || document.getElementById('password-gate-input')) return;
  // 全局粘贴检测不得读取登录、应用锁或备份口令。先检查目标，再访问
  // clipboardData，确保敏感字段内容不会进入模块状态或被误识别为漫画编号。
  try {
    if (event?.target?.closest?.('input[type="password"], [data-clipboard-private="true"]')) return;
  } catch (_) { return; }
  let value = '';
  try { value = event?.clipboardData?.getData('text/plain') || ''; } catch (_) { return; }
  if (!value || value === lastClipboardValue) return;
  lastClipboardValue = value;
  const id = clipboardAlbumIdFromText(value); if (!id) return;
  const notice = h('div', { class: 'clipboard-notice' }, `检测到 JM${id}`,
    h('button', { class: 'btn sm primary', type: 'button', onclick: () => { notice.remove(); location.hash = `#/album/${id}`; } }, '打开'),
    h('button', { class: 'btn sm', type: 'button', onclick: () => notice.remove() }, '忽略'));
  document.body.append(notice); setTimeout(() => notice.remove(), 12000);
}

function showOnboarding() {
  if (setting.onboardingCompleted) return;
  let step = 0;
  const appRoot = typeof document !== 'undefined' ? document.getElementById('app') : null;
  const modal = h('div', { class: 'onboarding-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': '新手引导' });
  const card = h('div', { class: 'card onboarding-card', tabindex: '-1' });
  const pages = [
    ['欢迎使用 JM Web', '这是面向桌面与移动浏览器的完整阅读、收藏、离线与工具空间。'],
    ['内容提示', '服务返回的内容可能不适合未成年人或公共场合。继续即表示你已了解并会遵守所在地规则。'],
    ['选择偏好', '你可以稍后在设置中修改主题、阅读模式、过滤标签、应用锁和备份。'],
  ];
  const onKeyDown = (event) => {
    if (event.key !== 'Tab' || typeof card.querySelectorAll !== 'function') return;
    const focusable = [...card.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !card.contains(document.activeElement))) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && (document.activeElement === last || !card.contains(document.activeElement))) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  };
  const closeOnboarding = () => {
    if (typeof document !== 'undefined') document.removeEventListener('keydown', onKeyDown, true);
    if (appRoot && !locked) appRoot.inert = false;
    document.body?.classList?.remove?.('modal-open');
    modal.remove();
  };
  const render = () => {
    const [title, text] = pages[step];
    const primaryBtn = h('button', {
      class: 'btn primary', type: 'button',
      onclick: () => {
        if (step < pages.length - 1) {
          step++;
          render();
        } else {
          updateSetting({ onboardingCompleted: true, nsfwWarningDismissed: true });
          closeOnboarding();
          if (!unlockedTasksDeferred) runUnlockedTasks();
        }
      },
    }, step === pages.length - 1 ? '开始使用' : '继续');
    card.replaceChildren(...[
      h('div', { class: 'onboarding-step' }, `步骤 ${step + 1} / ${pages.length}`),
      h('h2', { style: 'margin:0' }, title),
      h('p', { style: 'margin:0;color:var(--text-2);line-height:1.65' }, text),
      step === 2 ? h('div', { class: 'setting-group', style: 'margin:6px 0 0' },
        h('div', { class: 'setting-item' }, toggleRow('自动签到', 'autoSignInEnabled')),
        h('div', { class: 'setting-item' }, toggleRow('剪贴板编号检测', 'clipboardAutoDetectEnabled')),
        h('div', { class: 'setting-item' }, toggleRow('显示 AI 入口', 'showAiEntry'))) : null,
      h('div', { style: 'display:flex;justify-content:flex-end;gap:10px;margin-top:10px' },
        step ? h('button', { class: 'btn', type: 'button', onclick: () => { step--; render(); } }, '上一步') : null,
        primaryBtn),
    ].filter(Boolean));
    queueMicrotask(() => {
      if (modal.isConnected !== false) primaryBtn.focus({ preventScroll: true });
    });
  };
  if (appRoot) appRoot.inert = true;
  document.body?.classList?.add?.('modal-open');
  if (typeof document !== 'undefined') document.addEventListener('keydown', onKeyDown, true);
  modal.append(card); document.body.append(modal); render();
}

function lockSettingSignature(value = setting) {
  const required = Array.isArray(value.appLockRequiredMethods)
    ? [...new Set(value.appLockRequiredMethods.map(String))].sort()
    : [];
  return JSON.stringify({
    enabled: !!value.appLockEnabled,
    mode: String(value.appLockMode || ''),
    rule: value.appLockUnlockRule === 'required' ? 'required' : 'any',
    required,
    biometric: !!value.appLockUseBiometric,
  });
}

function cancelStorageReconcile() {
  if (storageReconcileTimer) clearTimeout(storageReconcileTimer);
  storageReconcileTimer = null;
}

function remountLockAfterExternalChange(forceRecovery = false) {
  cancelStorageReconcile();
  if (!setting.appLockEnabled) {
    releaseLocalLock();
    return;
  }
  // 已显示的面板仍绑定旧的凭据/验证规则，必须完整重建，不能让旧验证结果
  // 解锁刚刚在另一标签页更新过的新配置。
  locked = true;
  isolateLockBackground(false);
  lockOverlay?.remove();
  lockOverlay = null;
  void showLockGate({ forceRecovery });
}

function scheduleStorageReconcile(forceRecovery, delay = 0) {
  cancelStorageReconcile();
  storageReconcileTimer = setTimeout(() => {
    storageReconcileTimer = null;
    remountLockAfterExternalChange(forceRecovery);
  }, delay);
}

function handleLockStorageEvent(event) {
  if (event.storageArea && event.storageArea !== localStorage) return;
  if (recoveryInProgress) return;
  if (event.key === SETTING_STORAGE_KEY) {
    const before = lockSettingSignature();
    const wasEnabled = !!setting.appLockEnabled;
    syncSettingFromStorage(event.newValue);
    const after = lockSettingSignature();
    cancelStorageReconcile();
    if (!setting.appLockEnabled) {
      releaseLocalLock();
      // 灾难恢复会移除整个设置键；其他已打开标签也应丢弃内存中的旧会话/UI。
      if (event.newValue == null && wasEnabled) setTimeout(() => location.reload(), 80);
      return;
    }
    if (!wasEnabled || before !== after) {
      scheduleStorageReconcile(!hasLockCredential(), 0);
    }
    return;
  }
  if (event.key !== LOCK_KEY && event.key !== BIO_KEY) return;
  // 凭据与设置通常由另一标签页在同一操作中连续写入。直接读取最终设置值，
  // 不依赖两个 StorageEvent 的投递先后顺序。
  syncSettingFromStorage(localStorage.getItem(SETTING_STORAGE_KEY));
  if (!setting.appLockEnabled) {
    cancelStorageReconcile();
    releaseLocalLock();
    return;
  }
  // 清除凭据和随后写入 appLockEnabled=false 是同一同步操作。给删除事件一个
  // 很短的合并窗口，避免另一标签页在正常禁用时闪出“凭据损坏”；若没有
  // 后续设置事件，则按安全失败处理并保持灾难恢复锁屏。
  scheduleStorageReconcile(true, event.newValue == null ? 80 : 0);
}

function installAdvancedRuntimeListeners() {
  if (runtimeInstalled) return;
  runtimeInstalled = true;
  window.addEventListener('jmw-local-unlocked', () => {
    if (!unlockedTasksDeferred) runUnlockedTasks();
  });
  window.addEventListener('jmw-auth-changed', event => {
    autoSignInStarted = false;
    if (!event.detail?.expired && !unlockedTasksDeferred) runUnlockedTasks();
  });
  window.addEventListener('keydown', (event) => {
    if (!locked) return;
    // 灾难恢复是锁屏自己创建的受控对话框。只让这一个面板接收按键，背景页面保持隔离。
    const foreground = recoveryDialog?.panel || lockOverlay;
    if (foreground && typeof Node !== 'undefined' && event.target instanceof Node && foreground.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener('storage', handleLockStorageEvent);
  syncSettingFromStorage(localStorage.getItem(SETTING_STORAGE_KEY));
  if (setting.appLockEnabled) showLockGate();
  document.addEventListener('paste', handleClipboardPaste);
  window.addEventListener('blur', () => { if (setting.privacyMode) document.documentElement.classList.add('window-blurred'); });
  window.addEventListener('focus', () => document.documentElement.classList.remove('window-blurred'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && setting.appLockEnabled && setting.appLockOnHidden) locked = true;
    if (document.visibilityState === 'visible') {
      if (locked) showLockGate();
    }
  });
}

// 首屏先安装本地锁及隐私监听器，但在站点访问门禁确认前不运行自动签到等 API 任务。
export function prepareAdvancedRuntime() {
  unlockedTasksDeferred = true;
  installAdvancedRuntimeListeners();
}

export function installAdvancedRuntime() {
  unlockedTasksDeferred = false;
  installAdvancedRuntimeListeners();
  if (locked) {
    window.addEventListener('jmw-local-unlocked', () => showOnboarding(), { once: true });
  } else {
    showOnboarding();
  }
  runUnlockedTasks();
}

function runUnlockedTasks() {
  if (locked) return;
  autoSignIn();
}
