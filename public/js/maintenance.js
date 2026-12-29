// 仅在进入对应工具页时加载；运维凭据的生命周期限于一次挂载。
import { api, apiRequest } from './api.js';
import { h, toast, errorBox, loadingBox, confirmDialog, pageTitle, isViewInactive } from './ui.js';
import { icon } from './icons.js';
import { shellCommand } from './offline.js';
import { setting, updateSetting } from './store.js';

function isAbort(error) { return error?.name === 'AbortError'; }
function operationalErrorMessage(error, fallback = '运维操作失败') {
  if (Number(error?.status) === 401) return '需要先通过站点访问口令验证。';
  if (Number(error?.status) === 403) return '未通过站长验证。请使用留言板管理时的站长口令。';
  if (isAbort(error)) return '';
  if (error?.status === 429) return '操作太频繁，请稍后重试。';
  return error?.status === 400 ? String(error.message || fallback).slice(0, 150) : fallback;
}

function safeUpdateUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com'
        || url.username || url.password || url.pathname === '/') return '';
    return url.href;
  } catch (_) {
    return '';
  }
}

// The credential belongs to one mounted view. Never persist it or send it on a general API request.
function opsRequest(path, options, secret) {
  if (!/^\/(?:logs|doh(?:\/test)?)(?:\?|$)/.test(path)) throw new Error('无效运维接口');
  return apiRequest(path, { ...options, cache: 'no-store', redirect: 'error', mode: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(secret ? { 'X-JMW-Ops': secret } : {}) } });
}

// Re-render the current route: its abort controller cancels outstanding requests,
// the authenticated DOM is removed, and the replacement view receives no credential.
function opsExit(ctx, secret) {
  if (!secret) return null;
  return h('button', { type: 'button', class: 'btn ghost', onclick: () => {
    if (!isViewInactive(ctx)) ctx.refresh();
  } }, '退出管理');
}

function opsForm(ctx, reopen) {
  const field = h('input', { type: 'password', class: 'input', autocomplete: 'off', required: true,
    maxlength: 256, placeholder: '站长口令（同留言板）', 'aria-label': '站长口令（同留言板）', dataset: { clipboardPrivate: 'true' } });
  return h('form', { class: 'setting-actions ops-auth', onsubmit: async e => {
    e.preventDefault();
    if (field.disabled) return;
    const value = field.value; field.value = '';
    field.disabled = !!value;
    if (!isViewInactive(ctx) && value) await reopen(value);
  } }, field, h('button', { type: 'submit', class: 'btn' }, '验证站长口令'));
}

const heading = label => h('h2', { class: 'lab' }, label);
const hint = message => h('div', { class: 'hint' }, message);
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function timestamp() {
  const now = new Date();
  return h('time', { class: 'ops-time', datetime: now.toISOString() }, '读取于 ' + clock.format(now));
}

function personalSource(result, ctx) {
  const cfg = result.status === 'fulfilled' && result.value?.dataSources;
  if (!cfg) return errorBox('无法读取数据源配置', ctx.refresh);
  const descriptions = {
    builtin: '在内置线路间自动切换',
    network: '只使用一条指定线路',
    mixed: '先走网络线路，失败后换用内置线路',
  };
  const status = h('div', { class: 'hint', role: 'status' });
  const select = h('select', { class: 'input', id: 'personal-source' },
    ...[
      ['builtin', '内置直连（' + (cfg.builtin?.hosts || 0) + ' 条线路）'],
      ['network', cfg.network?.configured ? '网络 API（指定线路）' : '网络 API（当前单线路）'],
      ['mixed', '混合故障切换（' + (cfg.mixed?.hosts || 0) + ' 条线路）'],
    ].map(([key, label]) => h('option', {
      value: key, selected: setting.dataSource === key, disabled: cfg[key]?.available === false,
    }, label)));
  const describe = () => cfg[select.value]?.available === false
    ? '当前来源不可用，请切换其他线路。' : descriptions[select.value] || '请选择来源';
  status.textContent = describe();
  select.onchange = () => {
    const previous = setting.dataSource;
    try {
      updateSetting({ dataSource: select.value });
      status.textContent = describe() + ' · 已保存，下次请求生效';
    } catch (_) {
      setting.dataSource = select.value = previous;
      status.textContent = '未能保存，请检查本机存储权限。';
    }
  };
  return h('section', { class: 'setting-group' }, h('div', { class: 'setting-item' },
    h('label', { class: 'lab', for: 'personal-source' }, '本机数据源'), select, status));
}

function dnsControls(data, ctx, secret, reopen) {
  const providers = data.providers.filter(p => p && typeof p.id === 'string');
  const select = h('select', { class: 'input', 'aria-label': 'DoH 服务商', disabled: !providers.length },
    ...providers.map(item => h('option', { value: item.id, selected: data.current === item.id }, item.name || item.id)));
  const current = value => value.enabled ? '已启用 · ' + (value.current === 'custom' ? value.customName || '自定义' : providers.find(p => p.id === value.current)?.name || value.current) : '正在使用系统 DNS';
  const status = h('div', { class: 'hint', role: 'status' }, current(data));
  const customName = h('input', { class: 'input', value: data.customName || '', 'aria-label': '自定义服务名', placeholder: '自定义服务名（可选）' });
  const customUrl = h('input', { class: 'input', type: 'url', value: data.customUrl || '', 'aria-label': '自定义 HTTPS DoH 地址',
    placeholder: 'https://example.com/dns-query', autocomplete: 'off', dataset: { clipboardPrivate: 'true' } });
  const autoStart = h('input', { type: 'checkbox', checked: !!data.autoStart });
  const preferIpv6 = h('input', { type: 'checkbox', checked: !!data.preferIpv6 });
  const custom = h('div', { class: 'setting-item', hidden: select.value !== 'custom' },
    h('div', { class: 'doh-custom-fields' }, customName, customUrl));
  select.onchange = () => { custom.hidden = select.value !== 'custom'; };
  const enable = h('button', { class: 'btn primary' }, '保存并启用');
  const disable = h('button', { class: 'btn' }, '关闭 DoH');
  const test = h('button', { class: 'btn' }, '保存并测速');
  const verify = h('button', { class: 'btn', hidden: true, onclick: () => reopen(secret) }, '重新读取');
  const notice = h('div', { class: 'operation-status', role: 'status' });
  const controls = [select, customName, customUrl, autoStart, preferIpv6, enable, disable, test];
  const block = busy => { for (const el of controls) el.disabled = busy || !providers.length; };
  block(false);
  async function save(enabled, probe) {
    if (enable.disabled || isViewInactive(ctx)) return;
    const body = {
      provider: select.value, autoStart: autoStart.checked, preferIpv6: preferIpv6.checked, enabled,
      ...(select.value === 'custom' ? { customName: customName.value.trim(), customUrl: customUrl.value.trim() } : {}),
    };
    block(true);
    notice.textContent = '保存中…';
    let saved = false, unknown = false;
    try {
      const result = await opsRequest('/doh', { method: 'POST', body: JSON.stringify(body), signal: ctx?.signal }, secret);
      if (isViewInactive(ctx)) return;
      if (typeof result?.enabled !== 'boolean' || result.current !== body.provider
        || (enabled !== undefined && result.enabled !== enabled)) throw new Error('invalid acknowledgement');
      saved = true;
      status.textContent = current(result);
      notice.textContent = '已保存 · ' + clock.format(new Date());
      if (!probe) return;
      notice.textContent = '已保存，正在测试解析…';
      const out = await opsRequest('/doh/test?provider=' + encodeURIComponent(body.provider), { signal: ctx?.signal }, secret);
      if (isViewInactive(ctx)) return;
      if (!Array.isArray(out?.addresses) || !out.addresses.length) throw new Error('invalid probe');
      notice.textContent = '已保存 · 解析成功 ' + (Number(out.ms) || 0) + ' ms · ' + out.addresses.join(', ');
    } catch (error) {
      if (isViewInactive(ctx) || isAbort(error)) return;
      unknown = !saved && (!error.status || error.status >= 500 || [408, 409].includes(error.status));
      verify.hidden = !unknown;
      notice.textContent = unknown ? '保存结果未确认，请先重新读取核对。'
        : operationalErrorMessage(error, saved ? '配置已保存，但测速未完成。' : '设置未保存，请检查输入。');
    } finally {
      if (!isViewInactive(ctx) && !unknown) block(false);
    }
  }
  enable.onclick = () => save(true);
  disable.onclick = () => save(false);
  test.onclick = () => save(undefined, true);
  const toggle = (title, text, field) => h('label', { class: 'setting-item setting-row toggle-row' },
    h('div', null, h('div', { class: 'lab' }, title), hint(text)), field);
  return h('section', { class: 'setting-group ops-settings' },
    h('div', { class: 'setting-item setting-row' },
      h('div', null, heading('全站 DNS 管理'), status), opsExit(ctx, secret)),
    h('div', { class: 'setting-item' }, h('div', { class: 'lab' }, 'DNS over HTTPS'), select), custom,
    toggle('服务重启时自动恢复', '关闭时重启后不会自动启用', autoStart),
    toggle('优先尝试 IPv6', '没有可用路由时建议关闭', preferIpv6),
    h('div', { class: 'setting-item' }, hint('保存影响所有读者。测速也会先保存当前配置。'),
      h('div', { class: 'setting-actions' }, enable, test, disable), notice, verify,
      data.certificatePolicy ? hint(data.certificatePolicy) : null));
}

export async function networkView(root, m, q, ctx, secret = '') {
  const reopen = value => {
    if (isViewInactive(ctx)) return;
    root.replaceChildren();
    return networkView(root, m, q, ctx, value);
  };
  const page = h('div', { class: 'page settings-page ops-page' }, pageTitle('网络设置'), loadingBox());
  root.append(page);
  const [config, doh] = await Promise.allSettled([
    api.config(ctx.signal), opsRequest('/doh', { signal: ctx.signal }, secret),
  ]);
  if (isViewInactive(ctx)) return;
  const data = doh.value, restricted = data?.restricted === true;
  const authorized = !restricted && Array.isArray(data?.providers);
  const access = data?.opsLogin || doh.reason?.opsLogin;
  const info = restricted ? 'DoH 设置仅限站点管理员'
    : operationalErrorMessage(doh.reason, '无法读取全站 DNS 设置');
  const management = authorized ? dnsControls(data, ctx, secret, reopen)
    : h('section', { class: 'setting-group' }, h('div', { class: 'setting-item' },
      heading('全站 DNS'), restricted ? hint(data.enabled ? '已启用 DNS over HTTPS' : '正在使用系统 DNS') : null, hint(info),
      access ? h('details', { class: 'ops-details', open: !!secret },
        h('summary', null, '站长管理'), opsForm(ctx, reopen)) : null,
      !restricted && !access ? h('button', { class: 'btn', onclick: ctx.refresh }, '重新读取') : null));
  page.replaceChildren(pageTitle('网络设置'), personalSource(config, ctx), management, timestamp());
}

function logReview(entries, ctx, secret, refresh) {
  const logs = entries.filter(entry => entry && typeof entry.message === 'string');
  const detail = h('details', { class: 'ops-details log-detail' });
  const count = h('div', { class: 'log-counts' });
  const last = h('div', { class: 'hint' });
  const notice = h('div', { role: 'status', class: 'operation-status' });
  const pre = h('pre', { class: 'log-viewer', tabindex: 0 });
  const severity = value => ['error', 'fatal'].includes(value) ? 'error' : ['warn', 'warning'].includes(value) ? 'warn' : 'info';
  const filter = h('select', { class: 'input', 'aria-label': '日志级别' },
    h('option', { value: 'all' }, '全部级别'), h('option', { value: 'error' }, '仅错误'), h('option', { value: 'warn' }, '仅警告'));
  const copy = h('button', { class: 'btn' }, '复制所选日志');
  const clear = h('button', { class: 'btn destructive' }, '清空运行日志');
  const reload = h('button', { class: 'btn', onclick: refresh }, icon('refresh-cw', 15), '刷新');
  function list() {
    const selection = logs.filter(entry => !filter.value || filter.value === 'all' || severity(entry.level) === filter.value);
    pre.textContent = selection.map(item => String(item.time || '') + ' [' + String(item.level || 'info') + '] ' + item.message).join('\n')
      || '此级别暂无记录';
    pre.scrollTop = 0;
    copy.disabled = !selection.length;
  }
  function summarize() {
    const errors = logs.filter(row => severity(row.level) === 'error').length;
    const warnings = logs.filter(row => severity(row.level) === 'warn').length;
    const metric = (n, label, kind) => h('div', { class: kind }, h('b', null, n), label);
    count.replaceChildren(metric(logs.length, '条记录'), metric(errors, '错误', errors ? 'has-error' : ''),
      metric(warnings, '警告', warnings ? 'has-warning' : ''));
    const date = new Date(logs.at(-1)?.time);
    last.textContent = !logs.length ? '内存中暂无日志' : Number.isFinite(date.getTime()) ? '最后一条 · ' + date.toLocaleString('zh-CN') : '';
    if (!logs.length) detail.open = false;
    detail.hidden = clear.hidden = !logs.length;
    list();
  }
  filter.onchange = list;
  copy.onclick = async () => {
    if (copy.disabled) return;
    copy.disabled = true;
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') throw new Error('unavailable');
      await navigator.clipboard.writeText(pre.textContent);
      if (!isViewInactive(ctx)) toast('已复制所选日志');
    } catch (_) {
      if (!isViewInactive(ctx)) toast('请在原文中手动选择复制');
    } finally {
      if (!isViewInactive(ctx)) copy.disabled = false;
    }
  };
  clear.onclick = async () => {
    if (clear.disabled || !logs.length) return;
    const yes = await confirmDialog({
      title: '清空全部运行日志？', message: '将清除服务内存中的所有日志，不只清除筛选或显示的记录，无法撤销。',
      confirmText: '全部清空', danger: true, trigger: clear,
    });
    if (!yes || clear.disabled || isViewInactive(ctx)) return;
    reload.disabled = clear.disabled = true;
    notice.textContent = '正在清空…';
    try {
      const out = await opsRequest('/logs', { method: 'DELETE', signal: ctx?.signal }, secret);
      if (isViewInactive(ctx)) return;
      if (out?.ok !== true) throw new Error('missing confirmation');
      logs.length = 0;
      summarize();
      notice.textContent = '已清空 · ' + clock.format(new Date());
    } catch (error) {
      if (!isViewInactive(ctx)) notice.textContent = operationalErrorMessage(error, '清空结果未确认，请先刷新核对。');
    } finally {
      if (!isViewInactive(ctx)) reload.disabled = false;
    }
  };
  detail.append(h('summary', null, '查看日志原文'),
    h('div', { class: 'log-actions' }, filter, copy), pre);
  summarize();
  return h('section', { class: 'setting-group log-summary' },
    h('div', { class: 'setting-item' },
      h('div', { class: 'ops-row' }, heading('最近记录'), reload), count, last, timestamp(), notice),
    detail, h('div', { class: 'setting-item setting-row' }, clear, opsExit(ctx, secret)));
}

export async function logsView(root, m, query, ctx, secret = '') {
  const reopen = value => {
    if (isViewInactive(ctx)) return;
    root.replaceChildren();
    return logsView(root, m, query, ctx, value);
  };
  const title = pageTitle('运行日志');
  const page = h('div', { class: 'page settings-page ops-page' }, title, loadingBox());
  root.append(page);
  try {
    const limit = Math.max(20, Math.min(500, Number(query.get('limit')) || 200));
    const data = await opsRequest('/logs?limit=' + limit, { signal: ctx.signal }, secret);
    if (isViewInactive(ctx)) return;
    if (!Array.isArray(data?.logs)) throw new Error('invalid response');
    page.replaceChildren(title, logReview(data.logs, ctx, secret, () => reopen(secret)));
  } catch (error) {
    if (isViewInactive(ctx) || isAbort(error)) return;
    const denied = error?.status === 403;
    page.replaceChildren(title, denied
      ? h('section', { class: 'setting-group' }, h('div', { class: 'setting-item' },
        heading('仅站长可查看'), hint(secret ? operationalErrorMessage(error) : '请输入管理口令以查看服务运行记录。'),
        error.opsLogin ? opsForm(ctx, reopen) : hint('此入口未启用远程管理。')))
      : errorBox(operationalErrorMessage(error, '无法读取运行日志'), ctx.refresh));
  }
}

export function extractCodeView(root, m, q, ctx) {
  const page = h('div', { class: 'page settings-page extract-page' }, pageTitle('识别编号'));
  const input = h('textarea', { class: 'input', rows: 5, id: 'extract-input', maxlength: 100000, dataset: { clipboardPrivate: 'true' },
    placeholder: '例如 JM123456、album/123456 或一串数字' });
  const result = h('div', { class: 'setting-group extract-results', hidden: true });
  const status = h('div', { class: 'operation-status', role: 'status' });
  const clear = () => { result.hidden = true; result.replaceChildren(); status.textContent = ''; };
  const extract = () => {
    clear();
    const ids = new Set();
    for (const [id] of input.value.matchAll(/\d+/g)) {
      if (id.length >= 3 && id.length <= 10) ids.add(id);
      if (ids.size > 50) break;
    }
    if (!ids.size) { status.textContent = '没有识别到 3 至 10 位编号，请检查输入。'; return; }
    status.textContent = ids.size > 50 ? '只显示前 50 个不同编号' : '找到 ' + ids.size + ' 个编号';
    result.replaceChildren(...[...ids].slice(0, 50).map(id =>
      h('a', { class: 'setting-item advanced-link', href: '#/album/' + id }, 'JM' + id, icon('chevron-right', 16))));
    result.hidden = false;
  };
  input.oninput = clear;
  const paste = h('button', { class: 'btn', type: 'button', onclick: async () => {
    if (paste.disabled) return;
    paste.disabled = true;
    const previous = input.value;
    try {
      const clip = await navigator.clipboard.readText();
      if (isViewInactive(ctx) || previous !== input.value) return;
      if (clip.length > 100000) { status.textContent = '内容过长，请分段粘贴。'; return; }
      if (!clip.trim()) { status.textContent = '剪贴板里没有文字。'; return; }
      input.value = clip;
      extract();
    } catch (_) {
      if (!isViewInactive(ctx)) status.textContent = '无法读取剪贴板，请手动粘贴。';
    } finally { paste.disabled = false; }
  } }, '粘贴并识别');
  page.append(h('div', { class: 'setting-group' }, h('div', { class: 'setting-item' },
    h('label', { class: 'lab', for: 'extract-input' }, '链接或文字'), input,
    h('div', { class: 'setting-actions' }, h('button', { class: 'btn primary', onclick: extract }, '识别编号'), paste),
    status)), result);
  root.append(page);
}

async function healthRequest(signal) {
  const response = await fetch('/healthz', { signal, cache: 'no-store' });
  if (!response.ok) return '健康检查失败（' + response.status + '）';
  const data = await response.json();
  if (typeof data?.ok !== 'boolean') throw new Error('invalid response');
  return data.ok ? '服务运行正常' : '服务状态异常';
}

function deviceStatus(ctx, install) {
  const launch = h('div', { class: 'hint', role: 'status' });
  const installText = h('div', { class: 'hint', role: 'status' });
  const button = h('button', { class: 'btn', type: 'button' }, '安装到设备');
  const syncInstall = () => {
    const state = install.installState();
    button.hidden = state !== 'ready';
    installText.textContent = state === 'standalone' ? '已安装到本机'
      : state === 'ready' ? '添加快捷入口，独立窗口阅读。' : '如浏览器支持，可从菜单安装或添加到主屏幕。';
  };
  button.onclick = async () => {
    if (button.disabled) return;
    button.disabled = true;
    let answer;
    try { answer = await install.promptInstall(); } catch (_) { answer = 'failed'; }
    if (isViewInactive(ctx)) return;
    button.disabled = false; syncInstall();
    if (install.installState() !== 'standalone' && answer === 'accepted') installText.textContent = '已请求安装，请在设备上确认。';
    else if (answer === 'failed') installText.textContent = '未能安装，请从浏览器菜单重试。';
  };
  syncInstall();
  window.addEventListener('jmw-install-change', syncInstall, { signal: ctx.signal });
  const reload = h('button', { class: 'btn', hidden: true, onclick: () => {
    if (!isViewInactive(ctx)) location.reload();
  } }, '重新打开');
  let seq = 0;
  const checkShell = async () => {
    const turn = ++seq;
    try {
      const { ready, fingerprint } = await shellCommand('SHELL_STATUS');
      if (isViewInactive(ctx) || turn !== seq) return;
      const active = document.querySelector('meta[name="jmw-shell"]')?.content;
      const mismatch = !!(ready && active && fingerprint && active !== fingerprint);
      reload.hidden = !mismatch;
      launch.textContent = mismatch ? '本页和离线启动版本不同，可手动重新打开以同步。'
        : ready ? '启动文件已就绪，作品需单独下载。' : '启动文件尚未准备好。';
    } catch (_) {
      if (!isViewInactive(ctx) && turn === seq) { reload.hidden = true; launch.textContent = '当前无法确认离线启动状态。'; }
    }
  };
  navigator.serviceWorker?.addEventListener('controllerchange', checkShell, { signal: ctx.signal });
  checkShell();
  return h('section', { class: 'setting-group device-status' },
    h('div', { class: 'setting-item ops-row' }, h('div', null, heading('应用安装'), installText), button),
    h('div', { class: 'setting-item' }, heading('离线启动'), launch,
      h('div', { class: 'setting-actions' }, reload, h('a', { class: 'btn', href: '#/cache' }, '管理存储'))));
}

export async function aboutView(root, m, q, ctx, install) {
  const health = h('p', { class: 'hint', role: 'status' }, '正在检查服务…');
  const version = heading('JM Web');
  const update = h('div', { class: 'setting-item update-state', role: 'status' }, '正在读取版本…');
  const refresh = h('button', { class: 'btn', onclick: ctx.refresh }, icon('refresh-cw', 16), '重新检查');
  const page = h('div', { class: 'page settings-page about-page' }, pageTitle('关于'),
    h('section', { class: 'setting-group' },
      h('div', { class: 'setting-item about-version' }, version, health), update,
      h('div', { class: 'setting-item ops-row' }, refresh,
        h('a', { class: 'btn ghost', href: '#/feedback' }, '反馈留言'))));
  root.append(page);
  if (install) page.append(deviceStatus(ctx, install));
  // 一个探测慢或失败时，不阻塞另一个；可选的更新源也不代表本站健康状态。
  const check = healthRequest(ctx.signal).catch(() => '服务状态暂时无法确认').then(value => {
    if (!isViewInactive(ctx)) health.textContent = value;
  });
  try {
    const data = await apiRequest('/update', { signal: ctx.signal, cache: 'no-store' });
    if (isViewInactive(ctx)) return;
    if (typeof data?.currentVersion !== 'string' || !data.currentVersion || typeof data.available !== 'boolean') {
      throw new Error('invalid response');
    }
    version.textContent = 'JM Web ' + data.currentVersion;
    const label = data.available ? '发现新版本 ' + (data.latestVersion || '')
      : ({ manual: '手动更新', unavailable: '未能检查更新', current: '当前已是最新版本' }[data.status] || '版本信息');
    const url = data.available && safeUpdateUrl(data.url);
    update.replaceChildren(heading(label), ...(data.message ? [hint(String(data.message))] : []),
      ...(url ? [h('a', { class: 'advanced-link', href: url, target: '_blank', rel: 'noopener noreferrer' }, '查看发布说明 ↗')] : []));
  } catch (_) {
    if (!isViewInactive(ctx)) update.textContent = '版本信息暂不可用';
  }
  await check;
  if (!isViewInactive(ctx)) page.append(timestamp());
}
