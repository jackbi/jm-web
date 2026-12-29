// 个性化与本机数据管理。应用锁及首访保护仍由 advanced.js 同步加载。
import { h, toast, errorBox, loadingBox, confirmDialog, promptDialog, pageTitle, choiceButton } from './ui.js';
import { icon } from './icons.js';
import {
  setting, updateSetting, exportLocalState, importLocalState, previewLocalState,
  SETTING_STORAGE_KEY, syncSettingFromStorage,
} from './store.js';
import { isLocalAppLocked, encryptBackup, decryptBackup, PALETTES } from './advanced.js';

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

/* ------------------------------ 备份恢复 ------------------------------ */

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

function current(page, ctx) {
  return page.isConnected && ctx.isActive() && !isLocalAppLocked() && !page.closest('[inert]');
}

export function backupView(root, ctx) {
  const page = h('div', { class: 'page settings-page backup-page' }, pageTitle('备份与恢复'));
  const active = () => current(page, ctx);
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
      if (!active()) return;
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

export async function cacheView(root, ctx) {
  const page = h('div', { class: 'page settings-page storage-page' }, pageTitle('存储与缓存'), loadingBox());
  root.append(page);
  const offline = await import('./offline.js');
  const active = () => current(page, ctx);
  if (!active()) return;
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
      if (!active() || request !== seq) return;
      count = albums.length + ' 本 · ' + fm(estimate.offlineBytes);
      metrics.replaceChildren(h('strong', null, count),
        h('div', { class: 'hint' }, '本机离线作品 · ' + (estimate.persistent ? '已持久保存' : '由浏览器管理')),
        h('div', { class: 'hint' }, '本站存储总计 ' + fm(estimate.browserUsage) + ' / 配额 ' + fm(estimate.browserQuota)));
    } catch (_) {
      if (!active() || request !== seq) return;
      count = '';
      metrics.replaceChildren(errorBox('无法读取本机存储', summary));
    }
  }
  let shellSequence = 0;
  async function inspectShell() {
    if (!active()) return;
    const seq = ++shellSequence;
    try {
      const state = await offline.shellCommand('SHELL_STATUS');
      if (!active() || seq !== shellSequence) return;
      startup.textContent = state.ready ? '已准备断网启动。' : '离线启动尚未就绪。';
    } catch (_) {
      if (active() && seq === shellSequence) startup.textContent = '无法确认外壳状态，请联网刷新核对。';
    }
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
          if (!active()) return;
          for (const other of buttons) other.setAttribute('aria-disabled', 'true');
          status.textContent = '处理中…';
          const message = await operation();
          if (!active()) return;
          status.textContent = message;
          await summary();
        } catch (error) {
          if (active()) status.textContent = '操作未确认：' + (error.message || '请刷新核对');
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
        if (!active()) return '操作已取消';
        if (await downloads.clearAll() !== true) throw new Error('有其他清理操作正在进行，请稍后核对');
        return '下载任务和离线作品已删除。';
      }, { danger: true, impact: () => `确定停止所有下载任务并永久删除本机离线漫画${count ? '（' + count + '）' : ''}吗？无法撤销。` }))));
  await Promise.all([summary(), inspectShell()]);
}
