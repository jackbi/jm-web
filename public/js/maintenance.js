// 仅在进入对应工具页时加载；运维凭据的生命周期限于一次挂载。
import { api, apiRequest } from './api.js';
import { h, toast, errorBox, loadingBox, confirmDialog, pageTitle, groupTitle, isViewInactive } from './ui.js';
import { icon } from './icons.js';
import { setting, updateSetting } from './store.js';

function isAbort(error) { return error?.name === 'AbortError'; }
function operationalErrorMessage(error, fallback = '运维操作失败') {
  if (Number(error?.status) === 401) return '需要先通过站点访问口令验证。';
  if (Number(error?.status) === 403) return '未通过站长验证。请使用留言板管理时的站长口令。';
  if (isAbort(error)) return '';
  return error?.message || fallback;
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
  return h('form', { class: 'setting-actions', onsubmit: async e => {
    e.preventDefault();
    const value = field.value; field.value = '';
    if (!isViewInactive(ctx) && value) await reopen(value);
  } }, field, h('button', { type: 'submit', class: 'btn' }, '验证站长口令'));
}

export async function networkView(root, _m, _q, ctx, secret = '') {
  const reopen = value => { root.replaceChildren(); return networkView(root, _m, _q, ctx, value); };
  const page = h('div', { class: 'page settings-page' }, pageTitle('网络与 DoH'), loadingBox()); root.append(page);
  const [dohResult, configResult] = await Promise.allSettled([
    opsRequest('/doh', { signal: ctx?.signal }, secret),
    api.config(ctx?.signal),
  ]);
  if (isViewInactive(ctx)) return;

  const sections = [];
  if (dohResult.status === 'fulfilled' && dohResult.value && typeof dohResult.value === 'object'
      && dohResult.value.restricted !== true) {
    const data = dohResult.value;
    const providers = Array.isArray(data.providers)
      ? data.providers.filter((item) => item && typeof item.id === 'string') : [];
    const select = h('select', { class: 'input', disabled: !providers.length }, providers.map((item) => h('option', {
      value: item.id, selected: data.current === item.id,
    }, item.name || item.id)));
    const status = h('div', { class: 'hint' }, data.enabled ? `已启用 ${data.current}` : '当前使用系统 DNS');
    const customName = h('input', { class: 'input', value: data.customName || '', placeholder: '自定义服务名称（可选）' });
    const customUrl = h('input', { class: 'input', type: 'url', value: data.customUrl || '', placeholder: 'https://example.com/dns-query' });
    const autoStart = h('input', { type: 'checkbox', checked: !!data.autoStart });
    const preferIpv6 = h('input', { type: 'checkbox', checked: !!data.preferIpv6 });
    const customFields = h('div', { class: 'doh-custom-fields' }, customName, customUrl);
    const customRow = h('div', { class: 'setting-item', hidden: select.value !== 'custom' }, customFields);
    select.onchange = () => { customRow.hidden = select.value !== 'custom'; };
    const dohPayload = (extra = {}) => ({
      provider: select.value,
      customName: customName.value.trim(),
      customUrl: customUrl.value.trim(),
      autoStart: autoStart.checked,
      preferIpv6: preferIpv6.checked,
      ...extra,
    });
    const saveDoh = (extra = {}) => opsRequest('/doh', {
      method: 'POST', body: JSON.stringify(dohPayload(extra)), signal: ctx?.signal,
    }, secret);
    const actionButtons = [];
    const setBusy = (busy) => actionButtons.forEach((button) => { if (button.isConnected) button.disabled = busy; });
    const runDohAction = async (button, action, success) => {
      setBusy(true);
      try {
        const result = await action();
        if (!isViewInactive(ctx)) success(result);
      } catch (error) {
        if (!isViewInactive(ctx) && !isAbort(error)) toast(operationalErrorMessage(error, 'DoH 设置失败'));
      } finally {
        if (!isViewInactive(ctx) && button.isConnected) setBusy(false);
      }
    };
    const enableButton = h('button', { class: 'btn primary' }, '保存并启用');
    const disableButton = h('button', { class: 'btn' }, '关闭');
    const testButton = h('button', { class: 'btn' }, '保存并测速');
    actionButtons.push(enableButton, disableButton, testButton);
    enableButton.onclick = () => runDohAction(enableButton, () => saveDoh({ enabled: true }), () => {
      status.textContent = `已启用 ${select.value}`;
      toast('DoH 设置已保存');
    });
    disableButton.onclick = () => runDohAction(disableButton, () => saveDoh({ enabled: false }), () => {
      status.textContent = '当前使用系统 DNS';
      toast('DoH 已关闭，配置已保留');
    });
    testButton.onclick = () => runDohAction(testButton, async () => {
      await saveDoh();
      if (isViewInactive(ctx)) return; // Exiting after save must not launch a DNS test.
      const out = await opsRequest(`/doh/test?provider=${encodeURIComponent(select.value)}`, { signal: ctx?.signal }, secret);
      const addresses = Array.isArray(out?.addresses) ? out.addresses.map(String).filter(Boolean) : [];
      if (!addresses.length) throw new Error('测速未返回有效地址');
      return { addresses, ms: Number(out.ms) || 0 };
    }, (result) => toast(`解析成功：${result.addresses.join(', ')} · ${result.ms}ms`));
    sections.push(h('div', { class: 'setting-group' },
      h('div', { class: 'setting-item setting-row' }, h('div', null, h('div', { class: 'lab' }, 'DNS over HTTPS'), status), select),
      customRow,
      h('label', { class: 'setting-item setting-row toggle-row' }, h('div', null, h('div', { class: 'lab' }, '服务启动时自动恢复'), h('div', { class: 'hint' }, '关闭时本次仍可手动启用；重启 Node 服务后不会自动开启。')), autoStart),
      h('label', { class: 'setting-item setting-row toggle-row' }, h('div', null, h('div', { class: 'lab' }, '优先尝试 IPv6'), h('div', { class: 'hint' }, '开启后先查询 AAAA，再回退 A；没有可用 IPv6 路由时建议关闭。')), preferIpv6),
      h('div', { class: 'setting-item' }, h('div', { class: 'setting-actions' }, ...actionButtons, opsExit(ctx, secret)),
        h('div', { class: 'hint' }, data.certificatePolicy || 'DoH TLS 使用 Node.js 运行时证书库。浏览器无法切换 Android 的“设备 CA”策略。'))));
  } else {
    const restricted = dohResult.status === 'fulfilled' && dohResult.value?.restricted === true;
    const error = dohResult.status === 'rejected' ? dohResult.reason : new Error('DoH 设置响应格式异常');
    sections.push(h('div', { class: 'setting-group' },
      groupTitle('DNS over HTTPS'),
      h('div', { class: 'setting-item' },
        h('div', { class: 'lab' }, restricted ? 'DoH 设置仅限站点管理员' : 'DoH 运维设置不可用'),
        h('div', { class: 'hint' }, restricted
          ? '读者可正常选择个人数据源。全站 DNS 策略由运维人员管理。'
          : operationalErrorMessage(error, '无法读取 DoH 设置')),
        (dohResult.value?.opsLogin || error.opsLogin) ? opsForm(ctx, reopen) : null)));
  }

  if (configResult.status === 'fulfilled' && configResult.value && typeof configResult.value === 'object') {
    const config = configResult.value;
    sections.push(h('div', { class: 'setting-group' },
      h('div', { class: 'setting-item' }, h('div', { class: 'lab' }, '数据源'),
        h('div', { class: 'hint' }, '这里会实际改变服务端请求的上游池：内置直连使用随版本维护的域名；网络单线路使用 JM_API_BASE 或当前线路；混合模式会先请求网络线路，再回退内置域名。账号会话随当前源保持。'),
        h('select', { class: 'input', onchange: (event) => { updateSetting({ dataSource: event.target.value }); toast('数据源已切换，后续请求立即生效'); } },
          h('option', { value: 'builtin', selected: setting.dataSource === 'builtin' }, `内置直连（${config.dataSources?.builtin?.hosts || 0} 条线路）`),
          h('option', { value: 'network', selected: setting.dataSource === 'network' }, config.dataSources?.network?.configured ? '网络 API（JM_API_BASE）' : '网络 API（当前单线路）'),
          h('option', { value: 'mixed', selected: setting.dataSource === 'mixed' }, `混合故障切换（${config.dataSources?.mixed?.hosts || 0} 条线路）`)),
        h('div', { class: 'hint' }, 'Web 无法在浏览器进程中嵌入 Android 的 Java 客户端；“内置直连”由同协议的 Node 适配器完成，包含签名、AES 解密、Cookie 与域名故障切换。'))));
  } else {
    const error = configResult.status === 'rejected' ? configResult.reason : new Error('数据源响应格式异常');
    sections.push(h('div', { class: 'setting-group' }, groupTitle('数据源'),
      h('div', { class: 'setting-item' }, h('div', { class: 'hint' }, error?.message || '无法读取数据源配置'))));
  }
  page.replaceChildren(pageTitle('网络与 DoH'), ...sections);
}

export async function logsView(root, _m, query, ctx, secret = '') {
  const reopen = value => { root.replaceChildren(); return logsView(root, _m, query, ctx, value); };
  const page = h('div', { class: 'page page-medium' }, pageTitle('运行日志'), loadingBox()); root.append(page);
  try {
    const data = await opsRequest(`/logs?limit=${Math.max(20, Math.min(500, Number(query.get('limit')) || 200))}`, { signal: ctx?.signal }, secret);
    if (isViewInactive(ctx)) return;
    const logs = Array.isArray(data?.logs) ? data.logs : [];
    const pre = h('pre', { class: 'log-viewer' }, logs
      .filter((item) => item && typeof item === 'object')
      .map((item) => `${String(item.time || '')} [${String(item.level || 'info')}] ${String(item.message || '')}`)
      .join('\n'));
    const copyButton = h('button', { class: 'btn' }, '复制');
    const clearButton = h('button', { class: 'btn' }, '清空');
    copyButton.onclick = async () => {
      copyButton.disabled = true;
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') throw new Error('当前浏览器不支持剪贴板写入');
        await navigator.clipboard.writeText(pre.textContent || '');
        if (!isViewInactive(ctx)) toast('日志已复制');
      } catch (error) {
        if (!isViewInactive(ctx)) toast(error?.message || '复制失败，请手动选择日志');
      } finally {
        if (!isViewInactive(ctx) && copyButton.isConnected) copyButton.disabled = false;
      }
    };
    clearButton.onclick = async () => {
      clearButton.disabled = true;
      try {
        await opsRequest('/logs', { method: 'DELETE', signal: ctx?.signal }, secret);
        if (!isViewInactive(ctx)) {
          pre.textContent = '';
          toast('运行日志已清空');
        }
      } catch (error) {
        if (!isViewInactive(ctx) && !isAbort(error)) toast(operationalErrorMessage(error, '清空日志失败'));
      } finally {
        if (!isViewInactive(ctx) && clearButton.isConnected) clearButton.disabled = false;
      }
    };
    page.replaceChildren(pageTitle('运行日志'), h('div', { class: 'setting-actions log-actions' },
      copyButton, clearButton, opsExit(ctx, secret)), pre);
  } catch (error) {
    if (!isViewInactive(ctx) && !isAbort(error)) {
      page.replaceChildren(pageTitle('运行日志'), errorBox(operationalErrorMessage(error, '无法读取运行日志')),
        ...(error.opsLogin ? [opsForm(ctx, reopen)] : []));
    }
  }
}

export function extractCodeView(root) {
  const page = h('div', { class: 'page settings-page' }, pageTitle('提取漫画编码'));
  const input = h('textarea', { class: 'input', rows: 8, placeholder: '粘贴包含 JM123456、album/123456 或普通数字的文字' });
  const result = h('div', { class: 'setting-group' });
  const extract = () => {
    const ids = [...new Set([...input.value.matchAll(/(?:JM\s*|album\/|photo\/)?(\d{3,10})/gi)].map((x) => x[1]))].slice(0, 50);
    result.replaceChildren(...ids.map((id) => h('a', { class: 'setting-item advanced-link', href: `#/album/${id}` }, `JM${id}`, h('span', { class: 'arr' }, '打开 ›'))));
    if (!ids.length) result.append(h('div', { class: 'empty' }, '没有识别到漫画编号'));
  };
  page.append(input, h('div', { class: 'setting-actions extract-actions' },
    h('button', { class: 'btn primary', onclick: extract }, '提取'),
    h('button', { class: 'btn', onclick: async () => { try { input.value = await navigator.clipboard.readText(); extract(); } catch (_) { toast('无法读取剪贴板，请手动粘贴'); } } }, '读取剪贴板')),
  result); root.append(page);
}

export async function aboutView(root, _m, _q, ctx) {
  const page = h('div', { class: 'page settings-page' }, pageTitle('更新与关于'), loadingBox()); root.append(page);
  try {
    const healthRequest = async () => {
      const response = await fetch('/healthz', { signal: ctx?.signal });
      if (!response.ok) {
        const error = new Error(`健康检查失败（${response.status}）`);
        error.status = response.status;
        throw error;
      }
      let value;
      try { value = await response.json(); } catch (_) { throw new Error('健康检查返回了无法识别的数据'); }
      if (!value || typeof value !== 'object' || typeof value.ok !== 'boolean') {
        throw new Error('健康检查响应格式异常');
      }
      return value;
    };
    const [health, update] = await Promise.all([healthRequest(), apiRequest('/update', { signal: ctx?.signal })]);
    if (isViewInactive(ctx)) return;
    if (!update || typeof update !== 'object' || Array.isArray(update)) throw new Error('更新检查响应格式异常');
    const currentVersion = typeof update.currentVersion === 'string' ? update.currentVersion : '1.0.0';
    const latestVersion = typeof update.latestVersion === 'string' ? update.latestVersion : currentVersion;
    const updateMessage = typeof update.message === 'string' ? update.message : '';
    const updateAvailable = update.available === true;
    const updateUrl = updateAvailable ? safeUpdateUrl(update.url) : '';
    page.replaceChildren(pageTitle('更新与关于'), h('div', { class: 'setting-group' },
      h('div', { class: 'setting-item' }, h('div', { class: 'lab' }, `JM Web ${currentVersion}`), h('div', { class: 'hint' }, health.ok ? '服务运行正常' : '服务状态异常')),
      h('div', { class: 'setting-item' }, h('div', { class: 'lab' }, updateAvailable ? `发现新版本 ${latestVersion}` : '当前已是最新版本'), h('div', { class: 'hint' }, updateMessage)),
      updateUrl ? h('a', { class: 'setting-item advanced-link', href: updateUrl, target: '_blank', rel: 'noopener noreferrer' }, '查看更新', h('span', { class: 'arr' }, '↗')) : null,
      h('div', { class: 'setting-item' }, h('div', { class: 'hint' }, '参照 jmcomic-next 与 jm-mobile 的公开协议和用户体验，以响应式 Web/PWA 方式重新实现。'))));
  } catch (error) {
    if (!isViewInactive(ctx) && !isAbort(error)) {
      page.replaceChildren(pageTitle('更新与关于'), errorBox(error?.message || '无法读取版本与健康状态'));
    }
  }
}
