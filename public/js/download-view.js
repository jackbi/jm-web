// 下载中心 UI。保持为独立模块，路由层可直接 mountDownloadCenter(root)。

import { downloads } from './downloads.js';
import {
  listOfflineAlbums,
  listOfflineChapters,
  offlineChapterReady,
  getOfflineStorageEstimate,
  requestPersistentStorage,
  shellCommand,
  checkOfflineIntegrity,
  ensureOfflineStyles,
} from './offline.js';
import { exportAlbumZip, exportAlbumPdf, exportChapterZip, exportChapterPdf } from './export.js';
import { setting, getLocalHistory, readingPosition } from './store.js';
import { icon } from './icons.js';
import { toast, confirmDialog, libraryHeader } from './ui.js';

function element(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) if (child != null) node.append(child.nodeType ? child : document.createTextNode(String(child)));
  return node;
}

function bytes(value) {
  let n = Number(value) || 0;
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let unit = 0;
  while (n >= 1024 && unit < units.length - 1) { n /= 1024; unit++; }
  return `${n >= 10 || unit === 0 ? n.toFixed(0) : n.toFixed(1)} ${units[unit]}`;
}

function emptyState(title, description = '') {
  return element('div', { class: 'download-empty' },
    element('strong', { text: title }),
    description ? element('span', { text: description }) : null);
}

function disclosure(className, title, ...children) {
  return element('details', { class: 'disclosure ' + className },
    element('summary', {}, title, icon('chevron-down', 16)), ...children);
}

async function confirmLargeExport(format, chapters, trigger) {
  const pages = chapters.reduce((sum, chapter) => sum + Number(chapter.imageCount || 0), 0);
  const size = chapters.reduce((sum, chapter) => sum + Number(chapter.totalBytes || 0), 0);
  if (pages < 200 && size < 256 * 1024 * 1024) return true;
  return confirmDialog({
    title: '导出较大 ' + format, trigger,
    message: `将一次载入 ${chapters.length} 章、约 ${pages} 页（${bytes(size)}）${format === 'PDF' ? '到打印窗口' : ''}，可能占用较多内存。是否继续？`,
    confirmText: '继续导出',
  });
}

function statusLabel(status) {
  return ({
    queued: '等待中', fetching: '准备中', downloading: '下载中', paused: '已暂停', completed: '已完成', failed: '失败',
  })[status] || status;
}

const ACTIVE_TASK_STATUSES = new Set(['queued', 'fetching', 'downloading']);
// 批量操作会逐项经过下载管理器的跨标签停写/锁流程，限制单批数量既避免
// 无意中一次删除过多任务，也让不支持 Web Locks 的浏览器能在可预期时间内完成。
const MAX_BATCH_SELECTION = 50;

function actionButton(label, fn, kind = '') {
  const button = element('button', { type: 'button', class: `download-action ${kind}`.trim() }, label);
  button.addEventListener('click', async () => {
    if (button.hasAttribute('aria-busy')) return;
    button.setAttribute('aria-busy', 'true');
    try { await fn(button); } catch (error) { toast(error.message || '操作失败'); }
    finally { button.removeAttribute('aria-busy'); }
  });
  return button;
}

/**
 * 挂载下载管理页。
 * options.openChapter(aid, photoId) 可覆盖默认 #/offline/:aid/:photoId 路由。
 */
export function mountDownloadCenter(root, options = {}) {
  if (!root || !root.appendChild) throw new TypeError('mountDownloadCenter 需要 DOM 根节点');
  ensureOfflineStyles();
  let destroyed = false;
  let taskRenderTimer = 0;
  let pendingTasks = null;
  let libraryRenderPromise = null;
  let libraryRenderPending = false;
  let storageRefreshPromise = null;
  let storageRefreshPending = false;
  let latestTasks = [];
  let batchMode = false;
  let batchBusy = false;
  const coverUrls = new Set();
  const taskNodes = new Map();
  let libraryState = new Map();
  const selectedTaskIds = new Set();
  let checking = false;
  let libraryRevision = 0;
  const suspect = new Set();
  const taskArea = element('section', { class: 'download-section' });
  const libraryArea = element('section', { class: 'download-section' });
  const integrityArea = element('section', { class: 'download-section', 'aria-live': 'polite' });
  const taskHeading = element('h2', { text: '下载任务 (0)', tabindex: '-1' });
  const batchToolbarId = `download-batch-${Math.random().toString(36).slice(2, 10)}`;
  const batchToggle = element('button', {
    type: 'button',
    class: 'download-action download-batch-toggle',
    'aria-expanded': 'false',
    'aria-controls': batchToolbarId,
    hidden: '',
  }, '批量管理');
  const selectAll = element('input', { type: 'checkbox', 'aria-label': '全选下载任务' });
  const selectAllText = element('span', { text: '全选' });
  const batchSummary = element('span', { class: 'download-batch-summary', text: '已选择 0 项' });
  const batchAnnouncement = element('span', {
    class: 'download-batch-announcement',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  });
  const batchPause = element('button', { type: 'button', class: 'download-action' }, '暂停');
  const batchResume = element('button', { type: 'button', class: 'download-action primary' }, '继续');
  const batchRetry = element('button', { type: 'button', class: 'download-action primary' }, '重试');
  const batchRemove = element('button', { type: 'button', class: 'download-action danger' }, '删除任务');
  const batchButtons = [batchPause, batchResume, batchRetry, batchRemove];
  const batchToolbar = element('div', {
    id: batchToolbarId,
    class: 'download-batch-toolbar',
    role: 'group',
    'aria-label': '批量管理下载任务',
    hidden: '',
  },
  element('label', { class: 'download-select-all' }, selectAll, selectAllText),
  batchSummary,
  element('div', { class: 'download-batch-actions' }, ...batchButtons));
  const taskSummary = element('span');
  const taskPanel = disclosure('download-queue', taskSummary, taskArea);
  taskPanel.hidden = true;
  // 进度跳动时只更新对应任务；不能重建列表或重置用户折叠选择。
  const groups = ['下载中', '需要处理', '已完成'].map((title, index) => {
    const label = element('span');
    const list = element('div');
    const group = disclosure('download-group', label, list);
    group.open = index !== 2;
    return { title, label, list, group };
  });
  taskArea.append(
    element('div', { class: 'download-section-heading' }, taskHeading, batchToggle),
    batchToolbar, batchAnnouncement, ...groups.map(item => item.group),
  );
  const usage = element('span', { text: '存储与检查' });
  const storageText = element('span', { class: 'download-storage', text: '正在统计空间…' });
  const shellStatus = element('p', { role: 'status' });
  let worker;
  try { worker = globalThis.navigator?.serviceWorker; } catch (_) { /* 受限窗口可能拒绝访问 */ }
  let statusSeq = 0;
  let spaceLabel = '存储与检查';
  let shellNote = '';
  async function showShellStatus() {
    const seq = ++statusSeq;
    let ready;
    try { ready = (await shellCommand('SHELL_STATUS')).ready; } catch (_) { /* 旧窗口或受限环境 */ }
    if (destroyed || seq !== statusSeq) return;
    shellNote = ready ? '' : ' · 离线启动未就绪';
    usage.textContent = spaceLabel + shellNote;
    shellStatus.textContent = ready
      ? '已准备离线启动。下载后的正文保存在当前浏览器。'
      : '尚未确认离线启动可用。联网后请检查网站存储权限，或到设置的存储管理重新准备。';
  }
  showShellStatus();
  worker?.addEventListener('controllerchange', showShellStatus);
  const container = element('div', { class: 'page download-center' });
  libraryHeader(container, options, 'downloads');
  const check = actionButton('完整检查', () => checkLibrary('full'));
  const storage = disclosure('download-space', usage,
    shellStatus,
    element('div', { class: 'download-head-meta' }, storageText,
      actionButton('申请持久存储', async () => {
        const accepted = await requestPersistentStorage();
        if (destroyed) return;
        toast(accepted ? '浏览器已允许持久保存' : '未授予持久保存；空间紧张时缓存可能被系统清理', 3200);
        refreshStorage();
      }),
      check,
    ));
  libraryArea.replaceChildren(element('p', { role: 'status', text: '正在读取本机书架…' }));
  container.append(storage, integrityArea, taskPanel, libraryArea);
  root.append(container);

  function selectedTasks(predicate = () => true) {
    return latestTasks.filter((task) => selectedTaskIds.has(String(task.id)) && predicate(task));
  }

  function announceBatch(message) {
    // 重复执行同一种操作时也要让屏幕阅读器重新播报。
    batchAnnouncement.textContent = '';
    queueMicrotask(() => {
      if (!destroyed) batchAnnouncement.textContent = message;
    });
  }

  function updateBatchUi() {
    const taskIds = new Set(latestTasks.map((task) => String(task.id)));
    for (const id of selectedTaskIds) if (!taskIds.has(id)) selectedTaskIds.delete(id);

    const selectable = latestTasks.slice(0, MAX_BATCH_SELECTION);
    const allSelected = selectable.length > 0
      && selectable.every((task) => selectedTaskIds.has(String(task.id)))
      && selectedTaskIds.size === selectable.length;
    selectAll.checked = allSelected;
    selectAll.indeterminate = selectedTaskIds.size > 0 && !allSelected;
    selectAll.disabled = batchBusy || latestTasks.length === 0;
    selectAllText.textContent = latestTasks.length > MAX_BATCH_SELECTION
      ? `全选前 ${MAX_BATCH_SELECTION} 项`
      : '全选';
    selectAll.setAttribute('aria-label', latestTasks.length > MAX_BATCH_SELECTION
      ? `全选前 ${MAX_BATCH_SELECTION} 个下载任务`
      : '全选下载任务');
    batchSummary.textContent = `已选择 ${selectedTaskIds.size} 项${latestTasks.length > MAX_BATCH_SELECTION ? `（单批最多 ${MAX_BATCH_SELECTION} 项）` : ''}`;

    const pausable = selectedTasks((task) => ACTIVE_TASK_STATUSES.has(task.status)).length;
    const resumable = selectedTasks((task) => task.status === 'paused').length;
    const retryable = selectedTasks((task) => task.status === 'failed').length;
    batchPause.textContent = pausable ? `暂停 (${pausable})` : '暂停';
    batchResume.textContent = resumable ? `继续 (${resumable})` : '继续';
    batchRetry.textContent = retryable ? `重试 (${retryable})` : '重试';
    batchRemove.textContent = selectedTaskIds.size ? `删除任务 (${selectedTaskIds.size})` : '删除任务';
    batchToolbar.setAttribute('aria-busy', String(batchBusy));
    batchPause.disabled = batchBusy || pausable === 0;
    batchResume.disabled = batchBusy || resumable === 0;
    batchRetry.disabled = batchBusy || retryable === 0;
    batchRemove.disabled = batchBusy || selectedTaskIds.size === 0;
    batchToggle.disabled = batchBusy;

    for (const [id, record] of taskNodes) {
      const checked = selectedTaskIds.has(id);
      record.checkbox.checked = checked;
      record.checkbox.disabled = batchBusy
        || (!checked && selectedTaskIds.size >= MAX_BATCH_SELECTION);
      record.selection.hidden = !batchMode;
      record.article.classList.toggle('is-selected', batchMode && checked);
    }
  }

  function setBatchMode(enabled, { restoreFocus = false } = {}) {
    batchMode = Boolean(enabled) && latestTasks.length > 0;
    if (!batchMode) selectedTaskIds.clear();
    taskArea.classList.toggle('batch-selecting', batchMode);
    batchToolbar.hidden = !batchMode;
    if (batchMode) for (const { group } of groups) group.open = true;
    batchToggle.textContent = batchMode ? '完成' : '批量管理';
    batchToggle.setAttribute('aria-expanded', String(batchMode));
    updateBatchUi();
    announceBatch(batchMode ? '已进入批量管理模式' : '已退出批量管理模式');
    if (batchMode) queueMicrotask(() => selectAll.focus({ preventScroll: true }));
    else if (restoreFocus) queueMicrotask(() => batchToggle.focus({ preventScroll: true }));
  }

  function toggleTaskSelection(id, checked, checkbox) {
    id = String(id);
    if (checked) {
      if (selectedTaskIds.size >= MAX_BATCH_SELECTION && !selectedTaskIds.has(id)) {
        checkbox.checked = false;
        announceBatch(`每批最多选择 ${MAX_BATCH_SELECTION} 个任务，请先处理当前选择`);
        return;
      }
      selectedTaskIds.add(id);
    } else selectedTaskIds.delete(id);
    updateBatchUi();
    announceBatch(`已选择 ${selectedTaskIds.size} 个任务`);
  }

  async function runBatch({ label, pastLabel, predicate, operation, confirmMessage }) {
    if (batchBusy) return;
    const targets = selectedTasks(predicate).slice(0, MAX_BATCH_SELECTION);
    if (!targets.length) return;
    if (confirmMessage) {
      const ok = await confirmDialog({
        title: `批量${label}任务`,
        message: confirmMessage(targets.length),
        confirmText: `确认${label}`,
        danger: label === '删除',
      });
      if (!ok) return;
    }

    if (destroyed || batchBusy) return;
    batchBusy = true;
    updateBatchUi();
    announceBatch(`正在${label} ${targets.length} 个任务`);
    let completed = 0;
    let skipped = 0;
    const failures = [];
    try {
      // 有意串行复用单任务方法。每项都会重新读取状态并走原有跨标签停写和
      // IndexedDB 锁；若同一本漫画存在多个任务，也不会让多个删除/恢复相互争用。
      for (const snapshot of targets) {
        if (destroyed) return;
        try {
          const current = await downloads.get(snapshot.id);
          if (destroyed) return;
          if (!current || !predicate(current)) {
            skipped++;
            continue;
          }
          const result = await operation(current);
          if (result === false) skipped++;
          else completed++;
        } catch (error) {
          failures.push(error?.message || '操作失败');
        }
      }
    } finally {
      batchBusy = false;
      const currentTasks = !destroyed && await downloads.list().catch(() => null);
      if (currentTasks) renderTasks(currentTasks);
      else if (!destroyed) updateBatchUi();
    }
    if (destroyed) return;
    const details = [`已${pastLabel} ${completed} 个任务`];
    if (skipped) details.push(`${skipped} 个状态已变化`);
    if (failures.length) details.push(`${failures.length} 个失败`);
    announceBatch(details.join('，'));
    if (failures.length) {
      const first = failures[0];
      toast(`${label}完成，但有 ${failures.length} 个任务失败：${first}`, 3500);
    }
  }

  batchToggle.addEventListener('click', () => setBatchMode(!batchMode, { restoreFocus: batchMode }));
  selectAll.addEventListener('change', () => {
    selectedTaskIds.clear();
    if (selectAll.checked) {
      for (const task of latestTasks.slice(0, MAX_BATCH_SELECTION)) selectedTaskIds.add(String(task.id));
    }
    updateBatchUi();
    announceBatch(selectAll.checked ? `已选择 ${selectedTaskIds.size} 个任务` : '已取消全选');
  });
  batchPause.addEventListener('click', () => runBatch({
    label: '暂停', pastLabel: '暂停',
    predicate: (task) => ACTIVE_TASK_STATUSES.has(task.status),
    operation: (task) => downloads.pause(task.id),
  }));
  batchResume.addEventListener('click', () => runBatch({
    label: '继续', pastLabel: '继续',
    predicate: (task) => task.status === 'paused',
    operation: (task) => downloads.resume(task.id),
  }));
  batchRetry.addEventListener('click', () => runBatch({
    label: '重试', pastLabel: '加入重试队列',
    predicate: (task) => task.status === 'failed',
    operation: (task) => downloads.retry(task.id),
  }));
  batchRemove.addEventListener('click', () => runBatch({
    label: '删除', pastLabel: '删除',
    predicate: () => true,
    operation: (task) => downloads.remove(task.id),
    confirmMessage: (count) => `确定删除选中的 ${count} 个下载任务吗？已下载的离线正文将保留。`,
  }));

  async function checkLibrary(mode) {
    if (checking || !['partial', 'full'].includes(mode)) return;
    checking = true;
    check.disabled = true;
    const revision = libraryRevision;
    integrityArea.replaceChildren(element('div', { class: 'download-integrity checking', text: `${mode === 'full' ? '完全' : '部分'}检查缓存中…` }));
    try {
      const result = await checkOfflineIntegrity({ mode });
      if (destroyed) return;
      if (revision !== libraryRevision) {
        integrityArea.replaceChildren(element('div', { class: 'download-integrity', text: '检查时离线内容有更新，请重新检查。' }));
        return;
      }
      suspect.clear();
      for (const item of result.brokenItems || []) suspect.add(item.aid + ':' + item.photoId);
      requestLibraryRender();
      if (mode === 'full') refreshStorage();
      if (result.healthy) {
        integrityArea.replaceChildren(element('div', { class: 'download-integrity healthy', text: result.message }));
        return;
      }
      const repair = actionButton('重新下载缺失内容', async () => {
        const grouped = new Map();
        for (const item of result.brokenItems || []) {
          if (!/^\d+$/.test(String(item.photoId))) continue;
          if (!grouped.has(String(item.aid))) grouped.set(String(item.aid), new Set());
          grouped.get(String(item.aid)).add(String(item.photoId));
        }
        for (const aid of result.brokenAlbumIds || []) if (!grouped.has(String(aid))) grouped.set(String(aid), new Set());
        const full = [...grouped.values()].filter(ids => !ids.size).length;
        if (!await confirmDialog({
          title: '联网修复离线内容', trigger: repair,
          message: `将为 ${grouped.size} 本作品添加下载任务。${full ? '其中 ' + full + ' 本无法定位到单话，需要重新下载整本。' : ''}`,
          confirmText: '加入下载',
        }) || destroyed || revision !== libraryRevision) return;
        for (const [aid, ids] of grouped) {
          if (destroyed) return;
          const chapterIds = [...ids];
          await downloads.enqueueAlbum(aid, { chapterIds: chapterIds.length ? chapterIds : null, shunt: setting.shunt, concurrency: 3 });
        }
        integrityArea.replaceChildren(element('div', { class: 'download-integrity checking', text: '修复任务已加入下载队列。' }));
      }, 'primary');
      integrityArea.replaceChildren(element('div', { class: 'download-integrity broken' },
        element('strong', { text: '发现离线缓存不完整' }),
        element('span', { text: result.message }), repair));
    } catch (error) {
      if (!destroyed) integrityArea.replaceChildren(element('div', { class: 'download-integrity broken', text: `完整性检查失败：${error.message}` }));
    } finally {
      checking = false;
      if (!destroyed) check.disabled = false;
    }
  }

  function openChapter(aid, photoId) {
    if (typeof options.openChapter === 'function') options.openChapter(aid, photoId);
    else location.hash = `#/offline/${encodeURIComponent(aid)}/${encodeURIComponent(photoId)}`;
  }

  async function refreshStorageOnce() {
    try {
      const estimate = await getOfflineStorageEstimate();
      if (destroyed) return;
      spaceLabel = '存储与检查 · ' + bytes(estimate.offlineBytes);
      usage.textContent = spaceLabel + shellNote;
      storageText.textContent = estimate.browserQuota
        ? `漫画 ${bytes(estimate.offlineBytes)} · 浏览器 ${bytes(estimate.browserUsage)} / ${bytes(estimate.browserQuota)}${estimate.persistent ? ' · 已持久化' : ''}`
        : `漫画缓存 ${bytes(estimate.offlineBytes)}`;
    } catch (_) {
      if (!destroyed) storageText.textContent = '无法读取空间信息';
    }
  }

  function refreshStorage() {
    storageRefreshPending = true;
    if (storageRefreshPromise) return storageRefreshPromise;
    storageRefreshPromise = (async () => {
      while (storageRefreshPending && !destroyed) {
        storageRefreshPending = false;
        await refreshStorageOnce();
      }
    })().finally(() => { storageRefreshPromise = null; });
    return storageRefreshPromise;
  }

  function updateTaskControls(record, task) {
    const active = ['queued', 'fetching', 'downloading'].includes(task.status);
    const controlKey = active ? 'active' : task.status;
    if (record.controlKey === controlKey) return;
    const restoreFocus = record.controls.contains(document.activeElement);
    record.controlKey = controlKey;
    const controls = record.controls;
    controls.replaceChildren();
    if (active) controls.append(actionButton('暂停', () => downloads.pause(task.id)));
    if (task.status === 'paused' || task.status === 'failed') controls.append(actionButton(task.status === 'failed' ? '重试' : '继续', () => downloads.resume(task.id), 'primary'));
    controls.append(actionButton('移除任务', () => downloads.remove(task.id)));
    controls.append(actionButton('删除任务和缓存', async () => {
      const ok = await confirmDialog({
        title: '删除任务与离线正文',
        message: `确定删除“${task.albumName || task.aid}”的任务及全部离线正文吗？`,
        confirmText: '全部删除',
        danger: true,
      });
      if (ok && !destroyed) await downloads.remove(task.id, { removeData: true });
    }, 'danger'));
    if (restoreFocus) queueMicrotask(() => controls.querySelector('button:not(:disabled)')?.focus({ preventScroll: true }));
  }

  function createTaskRecord(task) {
    const checkbox = element('input', { type: 'checkbox' });
    const selection = element('label', { class: 'download-task-select', hidden: '' },
      checkbox,
      element('span', { class: 'download-visually-hidden', text: '选择任务' }),
    );
    const progress = element('progress', { max: '100', value: '0', 'aria-label': '下载进度' });
    const title = element('strong');
    const status = element('span');
    const meta = element('div', { class: 'download-meta' });
    const message = element('div', { class: 'download-message' });
    const controls = element('div', { class: 'download-actions' });
    const article = element('article', { class: 'download-task', 'data-task-id': task.id },
      element('div', { class: 'download-task-row' },
        element('div', { class: 'download-task-title' }, selection, title),
        status,
      ),
      progress, meta, message, controls);
    const record = { article, title, status, progress, meta, message, controls, checkbox, selection, taskId: String(task.id), controlKey: '' };
    checkbox.addEventListener('change', () => toggleTaskSelection(record.taskId, checkbox.checked, checkbox));
    article.addEventListener('click', (event) => {
      if (!batchMode || batchBusy || event.target.closest('button, input, label, a')) return;
      checkbox.click();
    });
    return record;
  }

  function renderTasks(tasks) {
    if (destroyed) return;
    const bucket = task => ACTIVE_TASK_STATUSES.has(task.status) ? 0 : task.status === 'completed' ? 2 : 1;
    const buckets = groups.map(() => []);
    for (const task of Array.isArray(tasks) ? tasks : []) {
      buckets[bucket(task)].push(task);
    }
    const list = buckets.flat();
    latestTasks = list;
    const wanted = new Set(list.map((task) => String(task.id)));
    let removedFocusedTask = false;
    for (const [id, record] of taskNodes) {
      if (wanted.has(id)) continue;
      if (record.article.contains(document.activeElement)) removedFocusedTask = true;
      record.article.remove();
      taskNodes.delete(id);
    }
    taskHeading.textContent = `下载任务 (${list.length})`;
    taskPanel.hidden = !list.length;
    const summary = [];
    groups.forEach(({ title, label, group }, i) => {
      const count = buckets[i].length;
      group.hidden = !count;
      if (count) summary.push(title + ' ' + count);
      label.textContent = title + ' (' + count + ')';
      groups[i].cursor = undefined;
    });
    taskSummary.textContent = '任务 · ' + summary.join(' · ');
    taskSummary.classList.toggle('attention', buckets[1].length > 0);
    batchToggle.hidden = list.length === 0;
    if (!list.length && batchMode) setBatchMode(false);
    for (const task of list) {
      const group = groups[bucket(task)];
      if (group.cursor === undefined) group.cursor = group.list.firstChild;
      const id = String(task.id);
      let record = taskNodes.get(id);
      if (!record) {
        record = createTaskRecord(task);
        taskNodes.set(id, record);
      }
      const p = task.progress || {};
      record.taskId = id;
      record.title.textContent = task.albumName || `漫画 ${task.aid}`;
      record.checkbox.setAttribute('aria-label', `选择下载任务：${record.title.textContent}`);
      record.status.className = `download-status ${task.status}`;
      record.status.textContent = statusLabel(task.status);
      record.progress.value = Number(p.percent || 0);
      record.progress.setAttribute('aria-valuetext', `${p.completed || 0} / ${p.total || 0} 页`);
      record.meta.textContent = `${p.completed || 0}/${p.total || 0} 页 · ${bytes(p.bytes)}${p.bytesPerSecond ? ` · ${bytes(p.bytesPerSecond)}/s` : ''}${p.failed ? ` · ${p.failed} 页失败` : ''}`;
      record.message.textContent = task.message || '';
      updateTaskControls(record, task);
      // 即使节点仍 connected，把带焦点的 article 再 append 到原父节点也会让
      // Chromium 将焦点退回 body。只有顺序确实变化时才移动节点，并保留原控件焦点。
      if (record.article !== group.cursor) {
        const focused = record.article.contains(document.activeElement) ? document.activeElement : null;
        if (focused) group.group.open = true;
        group.list.insertBefore(record.article, group.cursor);
        if (focused?.isConnected && document.activeElement !== focused) {
          queueMicrotask(() => focused.isConnected && focused.focus({ preventScroll: true }));
        }
      }
      group.cursor = record.article.nextSibling;
    }
    if (removedFocusedTask) {
      const next = batchMode
        ? taskArea.querySelector('.download-task-select input:not(:disabled)')
        : taskArea.querySelector('.download-task button:not(:disabled)');
      queueMicrotask(() => (next || taskHeading).focus({ preventScroll: true }));
    }
    updateBatchUi();
  }

  function scheduleTaskRender(tasks) {
    pendingTasks = tasks;
    if (destroyed || taskRenderTimer) return;
    taskRenderTimer = setTimeout(() => {
      taskRenderTimer = 0;
      const latest = pendingTasks;
      pendingTasks = null;
      renderTasks(latest);
    }, 120);
  }

  function canRead(aid, ch) {
    return offlineChapterReady(ch) && !suspect.has(aid + ':' + ch.photoId);
  }

  // 一次只挂载用户展开的操作层。即使有数千话，默认每本书也只有一个阅读入口。
  function makeAlbum({ album, chapters }, recent, urls, next) {
    const aid = String(album.aid);
    const name = album.name || '漫画 ' + aid;
    let previous = libraryState.get(aid);
    const selected = new Set();
    const ready = chapters.filter(ch => canRead(aid, ch));
    const ids = new Set(ready.map(ch => String(ch.photoId)));
    const last = recent.get(aid)?.entries.find(item => ids.has(String(item.photoId)));
    const start = last ? ready.find(ch => String(ch.photoId) === String(last.photoId)) : ready[0];
    const waiting = chapters.length - ready.length;
    const count = ready.length + ' 话可读' + (waiting ? ' · ' + waiting + ' 话待核对' : '');
    let cover = element('div', { class: 'offline-cover placeholder' }, icon('book-open', 24));
    if (album.coverBlob instanceof Blob && album.coverBlob.size) {
      const src = URL.createObjectURL(album.coverBlob);
      urls.add(src);
      const image = element('img', { class: 'offline-cover', src, alt: '', loading: 'lazy', decoding: 'async' });
      image.addEventListener('error', () => image.replaceWith(element('div', { class: 'offline-cover placeholder' }, icon('book-open', 24))), { once: true });
      cover = image;
    }

    const position = last && readingPosition({ ...last, chapterName: last.chapterName || start.name }, { compact: true });
    const body = element('div', { class: 'offline-album-body' },
      element('strong', { text: name }),
      element('span', { class: 'download-meta', text: count }),
      position?.text ? element('span', { class: 'offline-position', text: position.text }) : null);
    if (position?.percent != null) {
      const fill = element('i');
      fill.style.width = position.percent + '%';
      body.append(element('div', { class: 'continue-progress' }, fill));
    }
    const actionsLabel = element('span', { text: '选话与管理' });
    const panel = disclosure('offline-tools', actionsLabel);
    const state = { panel, selected, controls: new Map(), chapterList: null, scrollTop: 0 };
    const control = (id, node) => { state.controls.set(id, node); return node; };
    next.set(aid, state);
    control('summary', panel.querySelector('summary'));
    const read = start ? control('open', actionButton(last ? '续读' : '阅读',
      () => openChapter(aid, start.photoId), 'primary offline-read')) : null;
    if (read) read.setAttribute('aria-label', (last ? '离线续读 ' : '离线阅读 ') + name);

    function renderTools() {
      if (!panel.open || state.chapterList) return;
      const list = state.chapterList = element('div', { class: 'offline-chapter-list' });
      const exportButton = (format, scope, chapter) => {
        const single = scope === 'one';
        const label = single ? format : scope === 'selected'
          ? (format === 'PDF' ? '所选合并 PDF' : '所选 ZIP') : '导出整本 ' + format;
        const button = actionButton(label, async (trigger) => {
          const items = single ? [chapter]
            : scope === 'selected' ? ready.filter(item => selected.has(String(item.photoId))) : ready;
          if (!items.length || !await confirmLargeExport(format, items, trigger) || destroyed) return;
          if (single) return (format === 'PDF' ? exportChapterPdf : exportChapterZip)(aid, chapter.photoId);
          return (format === 'PDF' ? exportAlbumPdf : exportAlbumZip)(aid, { chapterIds: items.map(item => item.photoId) });
        });
        if (single) button.setAttribute('aria-label', label + '：' + (chapter.name || chapter.photoId));
        return control(scope + ':' + format + ':' + (chapter?.photoId || ''), button);
      };
      const selectedZip = exportButton('ZIP', 'selected');
      const selectedPdf = exportButton('PDF', 'selected');
      function refreshSelection() {
        actionsLabel.textContent = '选话与管理' + (selected.size ? ' · 已选 ' + selected.size : '');
        selectedZip.disabled = selectedPdf.disabled = !selected.size;
      }
      for (const chapter of chapters) {
        const id = String(chapter.photoId);
        const title = chapter.name || '章节 ' + id;
        const row = element('div', { class: 'offline-chapter-row' });
        const available = ids.has(id);
        const caption = element('div', { class: 'offline-chapter-name' },
          element('span', { text: title }),
          element('small', { text: `${chapter.imageCount || 0} 页 · ${bytes(chapter.totalBytes)}${available ? '' : ' · 未完成或异常'}` }));
        if (available) {
          const box = control('select:' + id, element('input', { type: 'checkbox', 'aria-label': '选择导出 ' + title }));
          if (previous?.selected.has(id)) { selected.add(id); box.checked = true; }
          box.addEventListener('change', () => {
            if (box.checked) selected.add(id); else selected.delete(id);
            refreshSelection();
          });
          const open = control('read:' + id, actionButton('阅读', () => openChapter(aid, id)));
          open.setAttribute('aria-label', '离线阅读 ' + title);
          row.append(element('label', {}, box, caption),
            element('div', { class: 'download-actions compact' }, open,
              exportButton('ZIP', 'one', chapter), exportButton('PDF', 'one', chapter)));
        } else row.append(caption);
        list.append(row);
      }
      refreshSelection();
      const actions = element('div', { class: 'download-actions' });
      if (ready.length) actions.append(selectedZip, selectedPdf, exportButton('ZIP', 'album'), exportButton('PDF', 'album'));
      actions.append(control('delete', actionButton('删除离线漫画', async trigger => {
        const ok = await confirmDialog({
          title: '删除离线漫画', trigger,
          message: `确定删除“${name}”的全部离线内容吗？此操作不可恢复。`,
          confirmText: '删除离线漫画', danger: true,
        });
        if (ok && !destroyed) {
          await downloads.removeAlbum(aid);
          if (!destroyed) await Promise.all([requestLibraryRender(), refreshStorage()]);
        }
      }, 'danger')));
      if (chapters.length) panel.append(list);
      if (waiting || !chapters.length) panel.append(element('p', { text: '未完成的话不参与阅读与导出，可在存储与检查中核对。' }));
      panel.append(actions);
    }
    if (previous?.panel.open || previous?.selected.size) {
      panel.open = true;
      renderTools();
      panel.open = previous.panel.open;
      state.scrollTop = previous.chapterList?.scrollTop || previous.scrollTop;
    }
    previous = null; // 不把历次刷新前的整套 DOM 留在闭包里。
    panel.addEventListener('toggle', () => {
      renderTools();
      if (panel.open && state.scrollTop) {
        state.chapterList.scrollTop = state.scrollTop;
        state.scrollTop = 0;
      }
    });
    return element('article', { class: 'offline-album' },
      element('div', { class: 'offline-hero' }, cover, body, read), panel);
  }

  async function renderLibraryOnce() {
    const albums = await listOfflineAlbums();
    if (destroyed) return;
    const rows = await Promise.all(albums.map(async album => ({
      album, chapters: await listOfflineChapters(album.aid),
    })));
    if (destroyed) return;
    const recent = new Map();
    for (const item of getLocalHistory()) {
      const aid = String(item.aid);
      if (!recent.has(aid)) recent.set(aid, { rank: recent.size, entries: [] });
      recent.get(aid).entries.push(item);
    }
    const urls = new Set();
    const next = new Map();
    const focused = document.activeElement;
    const focusTop = libraryArea.contains(focused) ? focused.getBoundingClientRect().top : null;
    let nextFocus = null;
    try {
      const grid = element('div', { class: 'offline-album-grid' });
      const pending = element('div', { class: 'offline-album-grid' });
      const rank = row => recent.get(String(row.album.aid))?.rank ?? recent.size;
      for (const row of rows.sort((a, b) => rank(a) - rank(b))) {
        const place = row.chapters.some(ch => canRead(row.album.aid, ch)) ? grid : pending;
        place.append(makeAlbum(row, recent, urls, next));
      }
      if (focusTop !== null) {
        for (const [aid, book] of libraryState) {
          for (const [key, node] of book.controls) {
            if (node === focused) nextFocus = next.get(aid)?.controls.get(key) || next.get(aid)?.controls.get('summary');
          }
        }
      }
      const title = element('h2', { text: '可离线阅读 · ' + grid.childElementCount + ' 本', tabindex: '-1' });
      const waiting = element('h2', { text: '待核对 · ' + pending.childElementCount + ' 本', tabindex: '-1' });
      if (albums.length) libraryArea.replaceChildren(
        ...(grid.childElementCount ? [title, grid] : []), ...(pending.childElementCount ? [waiting, pending] : []));
      else libraryArea.replaceChildren(
        emptyState('这里还没有离线作品', '在作品详情中下载单话、选定章节或整本书。'),
        element('a', { class: 'btn', href: '#/favorites', text: '去收藏找书' }));
      libraryState = next;
      for (const state of next.values()) {
        if (state.panel.open && state.scrollTop) {
          state.chapterList.scrollTop = state.scrollTop;
          state.scrollTop = 0;
        }
      }
      if (focusTop !== null) {
        nextFocus ||= libraryArea.querySelector('h2, a');
        nextFocus.focus({ preventScroll: true });
        if (nextFocus !== title && nextFocus !== waiting) window.scrollBy({ top: nextFocus.getBoundingClientRect().top - focusTop, behavior: 'instant' });
      }
      for (const url of coverUrls) URL.revokeObjectURL(url);
      coverUrls.clear();
      for (const url of urls) coverUrls.add(url);
    } finally {
      for (const url of urls) if (!coverUrls.has(url)) URL.revokeObjectURL(url);
    }
  }

  function requestLibraryRender() {
    libraryRenderPending = true;
    if (libraryRenderPromise) return libraryRenderPromise;
    libraryRenderPromise = (async () => {
      while (libraryRenderPending && !destroyed) {
        libraryRenderPending = false;
        await renderLibraryOnce();
      }
    })().catch((error) => {
      if (!destroyed) {
        for (const url of coverUrls) URL.revokeObjectURL(url);
        coverUrls.clear();
        libraryState.clear();
        libraryArea.replaceChildren(emptyState('下载中心加载失败', error.message || '请稍后重试。'), actionButton('重试', refresh));
      }
    }).finally(() => { libraryRenderPromise = null; });
    return libraryRenderPromise;
  }

  async function refresh() {
    const tasks = await downloads.list();
    if (destroyed) return;
    renderTasks(tasks);
    await Promise.all([requestLibraryRender(), refreshStorage()]);
  }

  function handleDownloadChange(tasks, _task, type) {
    scheduleTaskRender(tasks);
    if (['complete', 'error', 'remove', 'data-remove', 'restore'].includes(type)) {
      libraryRevision++;
      if (!checking) integrityArea.replaceChildren();
      if (type === 'complete' || type === 'data-remove') {
        for (const key of suspect) if (key.startsWith(_task?.aid + ':')) suspect.delete(key);
      }
      requestLibraryRender();
      refreshStorage();
    }
  }

  const unsubscribe = downloads.subscribe(handleDownloadChange);
  refresh().catch((error) => {
    if (!destroyed) libraryArea.replaceChildren(emptyState('下载中心加载失败', error.message || '请稍后重试。'), actionButton('重试', refresh));
  });
  checkLibrary(setting.cacheIntegrityCheckMode);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    unsubscribe();
    worker?.removeEventListener('controllerchange', showShellStatus);
    if (taskRenderTimer) clearTimeout(taskRenderTimer);
    taskRenderTimer = 0;
    pendingTasks = null;
    libraryRenderPending = false;
    storageRefreshPending = false;
    libraryState.clear();
    for (const url of coverUrls) URL.revokeObjectURL(url);
    coverUrls.clear();
    container.remove();
  }

  return { destroy, refresh };
}

/** 与 app.js 现有 view(root) -> cleanup 约定兼容的路由函数。 */
export function downloadsView(root, options = {}) {
  const mounted = mountDownloadCenter(root, options);
  return () => mounted.destroy();
}
