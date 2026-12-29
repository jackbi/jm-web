// 对话与人格面具按路由加载，不在应用解锁前解析会话或处理 AI 请求。
import { apiRequest } from './api.js';
import { h, toast, errorBox, loadingBox, confirmDialog, pageTitle, groupTitle, isViewInactive, promptDialog, shouldAutoFocusEditable } from './ui.js';
import { icon } from './icons.js';
import { backWithinApp } from './navigation.js';
import { setting, updateSetting, getPersonas, savePersonas, getAiSessions, saveAiSessions } from './store.js';

function isAbort(error) { return error?.name === 'AbortError'; }
function uid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function personasView(root) {
  const page = h('div', { class: 'page settings-page' }, pageTitle('人格面具'));
  const listWrap = h('div', { class: 'setting-group' });
  const formWrap = h('div', { class: 'setting-group' });
  let editingId = '';
  const fields = {};
  for (const [key, label, placeholder] of [
    ['name', '名称', '例如：小澪'], ['occupation', '职业', '漫画研究助手'], ['age', '年龄', '可留空'],
    ['personality', '性格', '耐心、直接、幽默'], ['format', '输出格式', '简洁要点'], ['prompt', '自定义提示', '额外行为约束'],
  ]) fields[key] = key === 'prompt' ? h('textarea', { class: 'input', rows: 4, placeholder }) : h('input', { class: 'input', placeholder });
  const formTitle = h('div', { class: 'lab' }, '新建人格');
  const saveButton = h('button', { class: 'btn primary' }, '保存人格');
  const cancelButton = h('button', { class: 'btn ghost', hidden: true }, '取消编辑');

  const resetForm = () => {
    editingId = '';
    Object.values(fields).forEach((input) => { input.value = ''; });
    formTitle.textContent = '新建人格';
    saveButton.textContent = '保存人格';
    cancelButton.hidden = true;
  };
  const editPersona = (item) => {
    editingId = item.id;
    for (const [key, input] of Object.entries(fields)) input.value = item[key] || '';
    formTitle.textContent = `编辑人格：${item.name}`;
    saveButton.textContent = '保存修改';
    cancelButton.hidden = false;
    formWrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    fields.name.focus();
  };
  const render = () => {
    const list = getPersonas();
    listWrap.replaceChildren(groupTitle('已保存人格'),
      ...(!list.length ? [h('div', { class: 'setting-empty' },
        h('strong', null, '还没有自定义人格'), h('span', null, '创建后可在 AI 对话中随时切换。'))] : []),
      ...list.map((item) => h('div', { class: 'setting-item setting-row' },
        h('div', null, h('div', { class: 'lab' }, item.name), h('div', { class: 'hint' }, `${item.occupation || '未设置职业'} · ${item.personality || '默认性格'}`)),
        h('div', { class: 'persona-actions' },
          h('button', { class: 'btn ghost', onclick: () => editPersona(item) }, '编辑'),
          h('button', { class: 'btn ghost', onclick: async () => {
            const ok = await confirmDialog({
              title: `删除人格“${item.name}”`,
              message: '删除后，已绑定该人格的对话将回退到默认人格。',
              confirmText: '删除人格',
              danger: true,
            });
            if (!ok) return;
            savePersonas(list.filter((x) => x.id !== item.id));
            if (editingId === item.id) resetForm();
            render();
          } }, '删除')))));
  };
  saveButton.onclick = () => {
    if (!fields.name.value.trim()) return toast('请输入人格名称');
    const list = getPersonas();
    const old = list.find((item) => item.id === editingId);
    const item = { ...(old || {}), id: old?.id || uid(), createdAt: old?.createdAt || Date.now(), updatedAt: Date.now() };
    for (const [key, input] of Object.entries(fields)) item[key] = input.value.trim();
    const next = old ? list.map((entry) => entry.id === old.id ? item : entry) : [...list, item].slice(-30);
    savePersonas(next); resetForm(); render(); toast(old ? '人格已更新' : '人格已保存');
  };
  cancelButton.onclick = resetForm;
  formWrap.append(h('div', { class: 'setting-item' }, formTitle,
    h('div', { class: 'persona-form-grid' }, ...Object.entries(fields).map(([key, input]) => h('label', {
      class: `field ${['format', 'prompt'].includes(key) ? 'persona-field-wide' : ''}`.trim(),
    }, key === 'name' ? '名称' : ({ occupation: '职业', age: '年龄', personality: '性格', format: '输出格式', prompt: '自定义提示' }[key]), input))),
    h('div', { class: 'persona-actions' }, saveButton, cancelButton)));
  render(); page.append(listWrap, formWrap); root.append(page);
}

function systemPrompt(persona, thinkMode, style = '') {
  const parts = ['你是 JM Web 内的阅读与漫画研究助手。不要声称看到了用户未提供的内容。'];
  if (persona) parts.push(`你的人格：名字=${persona.name}; 职业=${persona.occupation || '助手'}; 年龄=${persona.age || '未设'}; 性格=${persona.personality || '自然'}; 输出格式=${persona.format || '清晰'}。${persona.prompt || ''}`);
  if (thinkMode) parts.push('请先在内部充分分析，但不要输出隐藏推理过程；只输出结论和必要依据。');
  if (style) parts.push(style);
  return parts.join('\n');
}

function safeHttpUrl(value) {
  try {
    const url = new URL(String(value || '').trim(), location.href);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch (_) { return ''; }
}

function appendPlainText(parent, value) {
  const lines = String(value || '').replace(/\\([\\`*_[\]()#+.!~>-])/g, '$1').split('\n');
  lines.forEach((line, index) => {
    if (index) parent.append(h('br'));
    parent.append(document.createTextNode(line));
  });
}

/**
 * 小型 Markdown 行内解析器。所有节点均由 DOM API 创建，链接协议使用白名单；
 * 即使模型返回 HTML、事件属性或 javascript: URL，也只会作为文本显示。
 */
function appendMarkdownInline(parent, value, depth = 0) {
  const source = String(value || '');
  if (!source || depth > 8) { appendPlainText(parent, source); return; }
  const token = /(`+)([\s\S]*?)\1|!\[([^\]]*)\]\(([^\s)]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^\s)]+)(?:\s+"[^"]*")?\)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\*([^*\n]+?)\*|_([^_\n]+?)_|<(https?:\/\/[^\s<>]+)>/gi;
  let cursor = 0;
  for (const match of source.matchAll(token)) {
    if (match.index > cursor) appendPlainText(parent, source.slice(cursor, match.index));
    if (match[1]) {
      parent.append(h('code', null, match[2]));
    } else if (match[3] != null) {
      const href = safeHttpUrl(match[4]);
      if (href) parent.append(h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow', class: 'ai-md-image-link' }, `图片：${match[3] || href}`));
      else appendPlainText(parent, `![${match[3]}](${match[4]})`);
    } else if (match[5] != null) {
      const href = safeHttpUrl(match[6]);
      if (href) {
        const link = h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' });
        appendMarkdownInline(link, match[5], depth + 1); parent.append(link);
      } else appendMarkdownInline(parent, match[5], depth + 1);
    } else if (match[7] != null || match[8] != null) {
      const strong = h('strong'); appendMarkdownInline(strong, match[7] ?? match[8], depth + 1); parent.append(strong);
    } else if (match[9] != null) {
      const del = h('del'); appendMarkdownInline(del, match[9], depth + 1); parent.append(del);
    } else if (match[10] != null || match[11] != null) {
      const em = h('em'); appendMarkdownInline(em, match[10] ?? match[11], depth + 1); parent.append(em);
    } else if (match[12]) {
      const href = safeHttpUrl(match[12]);
      parent.append(h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, match[12]));
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length) appendPlainText(parent, source.slice(cursor));
}

function tableCells(line) {
  let value = String(line || '').trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|')) value = value.slice(0, -1);
  return value.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

function markdownBlockStart(lines, index) {
  const line = lines[index] || '';
  return /^\s*$/.test(line) || /^ {0,3}(?:```|~~~)/.test(line) || /^ {0,3}#{1,6}\s+/.test(line)
    || /^\s*(?:[-+*]\s+|\d+[.)]\s+|>\s?)/.test(line) || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)
    || (line.includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1] || ''));
}

function renderMarkdown(target, value) {
  const lines = String(value || '').replace(/\r\n?/g, '\n').split('\n');
  const fragment = document.createDocumentFragment();
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }
    const fence = /^ {0,3}(```+|~~~+)\s*([\w-]*)[^\n]*$/.exec(line);
    if (fence) {
      const marker = fence[1][0]; const size = fence[1].length; const content = [];
      index += 1;
      while (index < lines.length && !new RegExp(`^ {0,3}${marker}{${size},}\\s*$`).test(lines[index])) content.push(lines[index++]);
      if (index < lines.length) index += 1;
      const code = h('code', null, content.join('\n'));
      if (fence[2]) code.className = `language-${fence[2].toLowerCase()}`;
      fragment.append(h('pre', null, code)); continue;
    }
    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const node = h(`h${heading[1].length}`); appendMarkdownInline(node, heading[2]); fragment.append(node); index += 1; continue;
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { fragment.append(h('hr')); index += 1; continue; }
    if (/^\s*>\s?/.test(line)) {
      const quoted = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) quoted.push(lines[index++].replace(/^\s*>\s?/, ''));
      const quote = h('blockquote'); renderMarkdown(quote, quoted.join('\n')); fragment.append(quote); continue;
    }
    const listMatch = /^\s*([-+*]|\d+[.)])\s+(.+)$/.exec(line);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[1]); const list = h(ordered ? 'ol' : 'ul');
      if (ordered) list.start = Math.max(1, parseInt(listMatch[1], 10) || 1);
      while (index < lines.length) {
        const itemMatch = /^\s*([-+*]|\d+[.)])\s+(.+)$/.exec(lines[index]);
        if (!itemMatch || /^\d/.test(itemMatch[1]) !== ordered) break;
        let content = itemMatch[2]; const item = h('li');
        const task = /^\[([ xX])\]\s+/.exec(content);
        if (task) { item.append(h('input', { type: 'checkbox', disabled: true, checked: task[1].toLowerCase() === 'x' })); content = content.slice(task[0].length); }
        appendMarkdownInline(item, content); list.append(item); index += 1;
      }
      fragment.append(list); continue;
    }
    if (line.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1] || '')) {
      const headers = tableCells(line); const table = h('table'); const thead = h('thead'); const headRow = h('tr');
      headers.forEach((cell) => { const th = h('th'); appendMarkdownInline(th, cell); headRow.append(th); });
      thead.append(headRow); table.append(thead); index += 2; const tbody = h('tbody');
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        const row = h('tr'); const cells = tableCells(lines[index++]);
        headers.forEach((_, cellIndex) => { const td = h('td'); appendMarkdownInline(td, cells[cellIndex] || ''); row.append(td); });
        tbody.append(row);
      }
      table.append(tbody); const wrap = h('div', { class: 'ai-md-table-wrap' }, table); fragment.append(wrap); continue;
    }
    const paragraph = [];
    while (index < lines.length && lines[index].trim() && (paragraph.length === 0 || !markdownBlockStart(lines, index))) paragraph.push(lines[index++]);
    if (!paragraph.length) { paragraph.push(lines[index++]); }
    const node = h('p'); appendMarkdownInline(node, paragraph.join('\n')); fragment.append(node);
  }
  target.replaceChildren(fragment);
  target.classList.add('ai-markdown');
}

function searchResultCard(search) {
  if (!search) return null;
  const status = search.status === 'searching' ? `正在联网搜索：${search.query || ''}`
    : search.status === 'failed' ? `搜索失败：${search.message || '未知错误'}`
      : `联网搜索完成${search.provider ? ` · ${search.provider}` : ''}（${search.results?.length || 0} 条引用）`;
  const card = h('div', { class: `ai-search-card ${search.status || ''}` }, h('div', { class: 'ai-search-status' }, status));
  if (Array.isArray(search.results) && search.results.length) {
    const list = h('ol', { class: 'ai-citations' });
    search.results.slice(0, 10).forEach((result) => {
      const href = safeHttpUrl(result?.url); const title = String(result?.title || href || '搜索结果').slice(0, 500);
      const heading = href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, title) : h('span', null, title);
      list.append(h('li', null, heading, result?.content ? h('div', { class: 'hint' }, String(result.content).slice(0, 500)) : null));
    });
    card.append(list);
  }
  return card;
}

function messageNode(message, actions = {}) {
  const body = h('div', { class: 'ai-message-body' });
  if (message.content) {
    if (message.role === 'assistant') renderMarkdown(body, message.content);
    else body.textContent = message.content;
  } else if (message.streaming) body.append(h('span', { class: 'ai-streaming-placeholder', 'aria-label': '正在生成' }, '…'));
  const tools = h('div', { class: 'ai-message-tools' });
  if (actions.branchCount > 1) tools.append(h('span', { class: 'ai-branch-tools' },
    h('button', { class: 'btn ghost', disabled: !actions.previousBranch, onclick: actions.previousBranch, title: '上一个分支', 'aria-label': '上一个分支' }, icon('chevron-left', 14)),
    h('span', null, `${actions.activeBranch + 1}/${actions.branchCount}`),
    h('button', { class: 'btn ghost', disabled: !actions.nextBranch, onclick: actions.nextBranch, title: '下一个分支', 'aria-label': '下一个分支' }, icon('chevron-right', 14))));
  if (actions.edit) tools.append(h('button', { class: 'btn ghost', onclick: actions.edit }, '编辑'));
  if (actions.copy) tools.append(h('button', { class: 'btn ghost', onclick: actions.copy }, '复制'));
  if (actions.retry) tools.append(h('button', { class: 'btn ghost', onclick: actions.retry }, '重新生成'));
  return h('div', { class: `ai-message ${message.role}` }, h('div', { class: 'ai-role' }, message.role === 'user' ? '你' : 'AI'), searchResultCard(message.search), body, tools);
}

async function streamChat(messages, options, onDelta, signal) {
  const response = await fetch('/api/ai/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ messages, persona: options.persona || null, think: !!options.think, searchContext: options.searchContext || '' }),
  });
  if (!response.ok) {
    let data = null; try { data = await response.json(); } catch (_) {}
    if (response.status === 401 && data?.needAuth && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jmw-access-required'));
    }
    throw new Error(data?.error || `AI 请求失败（${response.status}）`);
  }
  if (!response.body) throw new Error('浏览器不支持流式响应');
  const dec = new TextDecoder();
  const reader = response.body.getReader(); let buffer = '';
  let currentEvent = '';
  const handleLine = (line) => {
    if (!line) { currentEvent = ''; return; }
    if (line.startsWith('event:')) { currentEvent = line.slice(6).trim(); return; }
    if (!line.startsWith('data:')) return;
    const text = line.slice(5).trim();
    if (!text || text === '[DONE]') return;
    let json = null;
    try { json = JSON.parse(text); } catch (_) { return; }
    if (currentEvent === 'error' || json?.error) {
      const msg = typeof json?.error === 'string' ? json.error : (json?.error?.message || 'AI 流式响应中断');
      throw new Error(msg);
    }
    const delta = json.choices?.[0]?.delta?.content ?? json.delta ?? '';
    if (delta) onDelta(delta);
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += dec.decode();
      if (buffer) buffer.split(/\r?\n/).forEach(handleLine);
      break;
    }
    buffer += dec.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/); buffer = lines.pop() || '';
    for (const line of lines) handleLine(line);
  }
}

const AI_SEARCH_PROVIDERS = [
  ['auto', '自动'], ['tavily', 'Tavily'], ['duckduckgo', 'DuckDuckGo'], ['bing', 'Bing CN'],
  ['sogou', 'Sogou'], ['baidu', 'Baidu'], ['searxng', 'SearXNG'],
];
const AI_AUTO_SEARCH_KEYWORDS = [
  '最新', '今天', '现在', '目前', '当前', '近期', '最近', '新闻', '时讯', '时事',
  '2024', '2025', '2026', '2027', '价格', '股价', '汇率', '金价', '油价', '行情',
  '版本', '发布', '更新', '升级', 'release', '政策', '法规', '法案', '新规',
  '比赛', '赛果', '比分', '战报', '战绩', '天气', '气温', '降水', '职位', '任职',
  '担任', '辞去', '逝世', '去世', '出生', '票房', '收视率', '排名', '榜单', '公告', '通知', '声明', '公报',
];

function aiSearchOptions() {
  const providers = AI_SEARCH_PROVIDERS.map(([id]) => id);
  return {
    provider: providers.includes(setting.aiSearchProvider) ? setting.aiSearchProvider : 'auto',
    depth: setting.aiSearchDepth === 'advanced' ? 'advanced' : 'basic',
    resultCount: Math.max(1, Math.min(10, Number(setting.aiSearchResultCount) || 5)),
    autoSearch: setting.aiAutoSearch !== false,
    searxngLanguage: String(setting.aiSearxngLanguage || 'zh-CN').trim() || 'zh-CN',
    searxngCategories: String(setting.aiSearxngCategories || 'general').trim() || 'general',
  };
}

function shouldAutoSearch(text) {
  if (!aiSearchOptions().autoSearch) return false;
  const normalized = String(text || '').trim().toLowerCase();
  return normalized ? AI_AUTO_SEARCH_KEYWORDS.some((keyword) => normalized.includes(keyword)) : false;
}

function cloneMessages(messages) {
  try { return JSON.parse(JSON.stringify(Array.isArray(messages) ? messages : [])); }
  catch (_) { return []; }
}

function normalizeMessages(messages, depth = 0) {
  if (!Array.isArray(messages) || depth > 12) return [];
  return messages.map((raw) => {
    const item = raw && typeof raw === 'object' ? raw : {};
    const branches = Array.isArray(item.branches) ? item.branches.slice(0, 30).map((branch) => ({
      content: String(branch?.content || ''),
      followingMessages: normalizeMessages(branch?.followingMessages, depth + 1),
    })) : [];
    const activeBranchIndex = branches.length ? Math.max(0, Math.min(branches.length - 1, Number(item.activeBranchIndex) || 0)) : 0;
    return {
      ...item,
      id: String(item.id || uid()),
      role: ['user', 'assistant', 'system'].includes(item.role) ? item.role : 'user',
      content: String(item.content || ''),
      createdAt: Number(item.createdAt) || Date.now(),
      branches,
      activeBranchIndex,
      streaming: false,
    };
  });
}

function syncActiveBranches(messages) {
  const synced = normalizeMessages(messages);
  for (let index = synced.length - 1; index >= 0; index -= 1) {
    const message = synced[index];
    if (message.role !== 'user' || !message.branches.length) continue;
    const active = Math.max(0, Math.min(message.branches.length - 1, Number(message.activeBranchIndex) || 0));
    message.activeBranchIndex = active;
    message.branches = message.branches.map((branch, branchIndex) => branchIndex === active ? {
      ...branch,
      content: message.content,
      followingMessages: cloneMessages(synced.slice(index + 1)),
    } : branch);
  }
  return synced;
}

function newAiSession(personaId = '') {
  return { id: uid(), title: '新对话', messages: [], createdAt: Date.now(), updatedAt: Date.now(), personaId: String(personaId || '') };
}

function normalizeSession(raw) {
  const session = raw && typeof raw === 'object' ? raw : {};
  return {
    ...session,
    id: String(session.id || uid()),
    title: String(session.title || '新对话'),
    messages: normalizeMessages(session.messages),
    createdAt: Number(session.createdAt) || Date.now(),
    updatedAt: Number(session.updatedAt) || Number(session.createdAt) || Date.now(),
    personaId: String(session.personaId || ''),
    deepThinkingEnabled: !!session.deepThinkingEnabled,
    webSearchEnabled: !!session.webSearchEnabled,
  };
}

export async function aiView(root, _m, _q, ctx) {
  const goBack = h('button', { class: 'icon-btn ai-back-link', type: 'button', 'aria-label': '返回上一页',
    onclick: () => backWithinApp('#/advanced') }, icon('arrow-left', 21));
  const page = h('div', { class: 'page ai-loading' }, goBack, loadingBox('正在连接助手…'));
  root.append(page);
  let cfg;
  try { cfg = await apiRequest('/ai/config', { signal: ctx?.signal }); }
  catch (error) {
    if (!isViewInactive(ctx) && !isAbort(error)) page.replaceChildren(goBack, errorBox(error.message, ctx.refresh));
    return;
  }
  if (isViewInactive(ctx)) return;
  page.className = 'page ai-page';
  page.replaceChildren();
  const sessions = getAiSessions().map(normalizeSession);
  let current = sessions[0] || newAiSession();
  if (!sessions.length) sessions.push(current);
  saveAiSessions(sessions);
  let controller = null;
  let sidebarOpen = false;
  const sidebar = h('aside', { class: 'ai-sidebar', 'aria-label': '历史对话列表' });
  const sidebarBackdrop = h('div', { class: 'ai-sidebar-backdrop', onclick: () => toggleSidebar(false) });
  const toggleSidebar = (force) => {
    sidebarOpen = typeof force === 'boolean' ? force : !sidebarOpen;
    page.classList.toggle('sidebar-open', sidebarOpen);
    const trigger = page.querySelector('.ai-mobile-menu');
    trigger?.setAttribute('aria-expanded', String(sidebarOpen));
    const main = page.querySelector('.ai-main');
    if (main) main.inert = sidebarOpen;
    (sidebarOpen ? sidebar.querySelector('.ai-sidebar-close') : trigger)?.focus({ preventScroll: true });
  };
  const onDrawerKeyDown = (event) => {
    if (event.key === 'Escape' && sidebarOpen) {
      event.stopPropagation();
      toggleSidebar(false);
    }
  };
  if (typeof document !== 'undefined') document.addEventListener('keydown', onDrawerKeyDown);
  const conversation = h('div', { class: 'ai-conversation', role: 'region', 'aria-label': '对话记录', tabindex: '0' });
  const input = h('textarea', {
    class: 'input ai-input', disabled: !cfg.enabled, rows: cfg.enabled ? 2 : 1, 'aria-label': '消息',
    placeholder: cfg.enabled ? '输入消息…' : '暂时只能查看历史对话',
  });
  const personaSel = h('select', { class: 'input', 'aria-label': '对话人格' }, h('option', { value: '' }, '默认人格'), ...getPersonas().map((p) => h('option', { value: p.id }, p.name)));
  const think = h('input', { type: 'checkbox' }); const web = h('input', { type: 'checkbox', disabled: !cfg.searchEnabled });
  const send = h('button', { class: 'btn primary', disabled: !cfg.enabled }, '发送');
  const stop = h('button', { class: 'btn', disabled: true }, '停止');
  const providerSel = h('select', { class: 'input' }, ...AI_SEARCH_PROVIDERS.map(([id, label]) => {
    const unavailable = (id === 'tavily' && cfg.tavilyAvailable === false)
      || (id === 'searxng' && cfg.searxngConfigured === false);
    return h('option', { value: id, disabled: unavailable }, unavailable ? `${label}（服务器未配置）` : label);
  }));
  const depthSel = h('select', { class: 'input' }, h('option', { value: 'basic' }, '基础'), h('option', { value: 'advanced' }, '深度'));
  const resultCount = h('input', { class: 'input', type: 'number', min: 1, max: 10, step: 1 });
  const autoSearch = h('input', { type: 'checkbox' });
  const searxngLanguage = h('input', { class: 'input', placeholder: 'zh-CN' });
  const searxngCategories = h('input', { class: 'input', placeholder: 'general' });
  const searxngFields = h('div', { class: 'ai-searxng-fields' },
    h('div', { class: 'hint ai-searxng-status' }, cfg.searxngConfigured
      ? 'SearXNG 地址已由服务器管理员配置' : '服务器未配置 SearXNG 地址'),
    h('label', { class: 'field' }, '语言', searxngLanguage),
    h('label', { class: 'field' }, '分类（逗号分隔）', searxngCategories));
  const searchSettingsPanel = h('details', { class: 'ai-search-settings' },
    h('summary', null, '搜索设置'),
    h('div', { class: 'ai-search-settings-grid' },
      h('label', { class: 'field' }, '提供方', providerSel),
      h('label', { class: 'field' }, '搜索深度', depthSel),
      h('label', { class: 'field' }, '结果条数', resultCount),
      h('label', { class: 'setting-row compact' }, h('span', null, '按关键词自动搜索'), autoSearch),
      searxngFields,
      h('div', { class: 'hint ai-search-hint' }, '手动联网始终搜索；自动搜索仅在问题包含“最新、今天、价格、天气、版本”等时触发。')));
  const syncSearchControls = () => {
    const options = aiSearchOptions();
    const provider = options.provider === 'searxng' && cfg.searxngConfigured === false ? 'auto' : options.provider;
    providerSel.value = provider; depthSel.value = options.depth; resultCount.value = String(options.resultCount);
    autoSearch.checked = options.autoSearch;
    searxngLanguage.value = options.searxngLanguage; searxngCategories.value = options.searxngCategories;
    searxngFields.hidden = !['auto', 'searxng'].includes(provider);
  };
  providerSel.onchange = () => { updateSetting({ aiSearchProvider: providerSel.value }); syncSearchControls(); };
  depthSel.onchange = () => updateSetting({ aiSearchDepth: depthSel.value === 'advanced' ? 'advanced' : 'basic' });
  resultCount.onchange = () => { const value = Math.max(1, Math.min(10, Number(resultCount.value) || 5)); resultCount.value = String(value); updateSetting({ aiSearchResultCount: value }); };
  autoSearch.onchange = () => updateSetting({ aiAutoSearch: autoSearch.checked });
  searxngLanguage.onchange = () => updateSetting({ aiSearxngLanguage: searxngLanguage.value.trim() || 'zh-CN' });
  searxngCategories.onchange = () => updateSetting({ aiSearxngCategories: searxngCategories.value.trim() || 'general' });
  syncSearchControls();

  const persist = () => {
    current.messages = syncActiveBranches(current.messages);
    current.updatedAt = Date.now();
    const all = getAiSessions().map(normalizeSession).filter((item) => item.id !== current.id);
    saveAiSessions([current, ...all].slice(0, 50));
  };
  const startNewSession = () => {
    if (controller || !cfg.enabled) return;
    persist();
    current = newAiSession(personaSel.value);
    persist();
    toggleSidebar(false);
    renderAll();
    if (shouldAutoFocusEditable()) input.focus();
  };
  const renderSidebar = () => {
    const allSessions = [current, ...getAiSessions().map(normalizeSession).filter((session) => session.id !== current.id)];
    sidebar.replaceChildren(
      h('div', { class: 'ai-sidebar-head' },
        h('div', { class: 'ai-sidebar-title' }, h('span', { class: 'ai-spark' }, icon('sparkles', 16)), h('span', null, '对话列表')),
        h('span', { class: 'ai-sidebar-count' }, `${allSessions.length} 个`),
        h('button', { class: 'icon-btn ai-sidebar-close', type: 'button', 'aria-label': '关闭会话列表', onclick: () => toggleSidebar(false) }, icon('x', 17))),
      cfg.enabled && h('button', { class: 'btn primary block ai-new-session', type: 'button', disabled: !!controller, onclick: startNewSession }, icon('plus', 15), '新建对话'),
      ...allSessions.map((session) => h('div', { class: `ai-session ${session.id === current.id ? 'on' : ''}` },
        h('button', { type: 'button', disabled: !!controller, onclick: () => {
          if (controller) return;
          if (session.id !== current.id) { persist(); current = normalizeSession(session); renderAll(); }
          toggleSidebar(false);
        } }, session.title || '对话'),
        h('button', { class: 'ai-session-delete', type: 'button', title: '删除', 'aria-label': `删除${session.title || '对话'}`, disabled: !!controller, onclick: () => {
          if (controller) return;
          const remaining = getAiSessions().map(normalizeSession).filter((item) => item.id !== session.id);
          saveAiSessions(remaining);
          if (current.id === session.id) current = remaining[0] || newAiSession(personaSel.value);
          persist(); renderAll();
        } }, icon('x', 14)))));
  };
  const regenerate = async (style = '') => {
    if (!cfg.enabled || controller || !current.messages.some(x => x.role === 'user')) return;
    if (current.messages.at(-1)?.role === 'assistant') current.messages.pop();
    persist(); renderMessages();
    await generate(style);
  };
  const switchBranch = (messageIndex, targetIndex) => {
    if (controller) return;
    current.messages = syncActiveBranches(current.messages);
    const message = current.messages[messageIndex];
    if (!message?.branches?.[targetIndex]) return;
    const target = message.branches[targetIndex];
    const switched = { ...message, content: target.content, activeBranchIndex: targetIndex };
    current.messages = [...current.messages.slice(0, messageIndex), switched, ...cloneMessages(target.followingMessages)];
    persist(); renderAll();
  };
  const editUserMessage = async (messageIndex) => {
    if (controller) return;
    current.messages = syncActiveBranches(current.messages);
    const message = current.messages[messageIndex];
    if (!message || message.role !== 'user') return;
    const value = await promptDialog({
      title: '编辑消息',
      message: '修改后将从此处重新生成，原回复将保留为可切换分支。',
      initialValue: message.content,
      multiline: true,
      rows: 6,
      confirmText: '保存并重新生成',
    });
    if (isViewInactive(ctx) || value == null || !value.trim() || value.trim() === message.content) return;
    const following = cloneMessages(current.messages.slice(messageIndex + 1));
    const branches = message.branches.length ? cloneMessages(message.branches) : [{ content: message.content, followingMessages: following }];
    const nextBranch = branches.length;
    const edited = { ...message, content: value.trim(), branches: [...branches, { content: value.trim(), followingMessages: [] }], activeBranchIndex: nextBranch };
    current.messages = [...current.messages.slice(0, messageIndex), edited];
    persist(); renderAll(); await generate();
  };
  const renderMessages = () => {
    if (isViewInactive(ctx)) return;
    const messages = current.messages.map((message, index) => messageNode(message, {
      edit: cfg.enabled && message.role === 'user' && !controller ? () => editUserMessage(index) : null,
      copy: async () => { try { await navigator.clipboard?.writeText(message.content || ''); toast('已复制'); } catch (_) { toast('复制失败'); } },
      retry: cfg.enabled && message.role === 'assistant' && index === current.messages.length - 1 && !controller ? () => regenerate() : null,
      branchCount: message.role === 'user' ? message.branches?.length || 0 : 0,
      activeBranch: Number(message.activeBranchIndex) || 0,
      previousBranch: message.role === 'user' && !controller && Number(message.activeBranchIndex) > 0 ? () => switchBranch(index, Number(message.activeBranchIndex) - 1) : null,
      nextBranch: message.role === 'user' && !controller && Number(message.activeBranchIndex) < (message.branches?.length || 0) - 1 ? () => switchBranch(index, Number(message.activeBranchIndex) + 1) : null,
    }));
    conversation.replaceChildren(...(messages.length ? messages : [h('div', { class: 'ai-empty-state' },
      h('span', { class: 'ai-empty-kicker' }, cfg.enabled ? '开始新对话' : '需要配置服务'),
      h('h2', null, cfg.enabled ? '从一个问题开始' : 'AI 服务尚未配置'),
      h('p', null, cfg.enabled
        ? '可以讨论漫画、整理阅读线索，或在开启联网搜索后查询最新资料。'
        : '请在服务器配置 AI_API_KEY；完成后刷新本页即可开始对话。'),
    )]));
    conversation.scrollTop = conversation.scrollHeight;
  };
  const generate = async (style = '') => {
    if (!cfg.enabled || controller || isViewInactive(ctx) || !current.messages.some((x) => x.role === 'user')) return;
    controller = new AbortController(); send.disabled = true; stop.disabled = false;
    const assistant = { id: uid(), role: 'assistant', content: '', createdAt: Date.now(), streaming: true, branches: [], activeBranchIndex: 0 }; current.messages.push(assistant); renderAll();
    let searchContext = '';
    try {
      const query = [...current.messages].reverse().find((x) => x.role === 'user')?.content || '';
      if (cfg.searchEnabled && (web.checked || shouldAutoSearch(query))) {
        const options = aiSearchOptions(); assistant.search = { status: 'searching', query, results: [] }; renderMessages();
        try {
          const result = await apiRequest('/ai/search', {
            method: 'POST', signal: controller.signal,
            body: JSON.stringify({ query, ...options }),
          });
          const results = Array.isArray(result.results) ? result.results : [];
          assistant.search = { status: 'done', query, provider: result.provider || options.provider, results };
          searchContext = results.map((item, itemIndex) => `[${itemIndex + 1}] ${item.title}\n${item.url}\n${item.content}`).join('\n\n');
          renderMessages();
        } catch (error) {
          if (isAbort(error)) throw error;
          assistant.search = { status: 'failed', query, message: error.message, results: [] }; renderMessages();
        }
      }
      const persona = getPersonas().find((item) => item.id === current.personaId);
      const outbound = [{ role: 'system', content: systemPrompt(persona, think.checked, style) }, ...current.messages.slice(0, -1).map(({ role, content }) => ({ role, content }))];
      await streamChat(outbound, { persona, think: think.checked, searchContext }, (delta) => { assistant.content += delta; renderMessages(); }, controller.signal);
      assistant.streaming = false; persist(); renderMessages();
    } catch (error) {
      assistant.streaming = false;
      if (!isAbort(error)) { assistant.content ||= `请求失败：${error.message}`; persist(); renderMessages(); }
      else if (!assistant.content) { current.messages.pop(); persist(); renderMessages(); }
      else { persist(); renderMessages(); }
    } finally {
      controller = null;
      if (!isViewInactive(ctx)) {
        send.disabled = !cfg.enabled;
        stop.disabled = true;
        renderAll();
      }
    }
  };
  send.onclick = async () => {
    const value = input.value.trim(); if (!cfg.enabled || !value || controller) return;
    current.messages.push({ id: uid(), role: 'user', content: value, createdAt: Date.now(), branches: [], activeBranchIndex: 0 }); if (current.title === '新对话') current.title = value.slice(0, 24);
    input.value = ''; persist(); renderAll(); await generate();
  };
  stop.onclick = () => controller?.abort();
  input.onkeydown = (event) => {
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented || event.repeat) return;
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    send.click();
  };
  personaSel.onchange = () => { current.personaId = personaSel.value; persist(); renderSidebar(); };
  think.onchange = () => { current.deepThinkingEnabled = think.checked; persist(); };
  web.onchange = () => { current.webSearchEnabled = web.checked; persist(); };
  const toolbarTitleEl = h('strong', null, '智能助手');
  const renderAll = () => {
    const titleText = current.title && current.title !== '新对话' ? current.title : '智能助手';
    toolbarTitleEl.textContent = titleText;
    toolbarTitleEl.title = titleText;
    send.hidden = !cfg.enabled || !!controller;
    stop.hidden = !controller;
    for (const btn of page.querySelectorAll('.ai-toolbar-controls button, .ai-mobile-new')) {
      btn.disabled = !!controller || (!btn.classList.contains('ai-mobile-new') && !current.messages.some(x => x.role === 'user'));
    }
    personaSel.value = getPersonas().some((item) => item.id === current.personaId) ? current.personaId : '';
    think.checked = !!current.deepThinkingEnabled; web.checked = !!current.webSearchEnabled;
    renderSidebar(); renderMessages();
  };
  page.append(sidebarBackdrop, sidebar, h('section', { class: 'ai-main' },
    h('div', { class: 'ai-toolbar' },
      h('div', { class: 'ai-toolbar-title' }, goBack,
        h('button', { class: 'icon-btn ai-mobile-menu', type: 'button', 'aria-expanded': 'false', title: '历史对话', 'aria-label': '打开历史对话列表', onclick: () => toggleSidebar() }, icon('panel-left', 18)),
        cfg.enabled && h('span', { class: 'ai-toolbar-dot' }),
        h('div', { class: 'ai-toolbar-copy' },
          toolbarTitleEl,
          h('small', null, cfg.enabled ? '在线 · 随时为你整理思路' : '等待配置 AI 服务')),
        cfg.enabled && h('button', { class: 'icon-btn ai-mobile-new', type: 'button', title: '新建对话', 'aria-label': '新建对话', onclick: startNewSession }, icon('plus', 18)),
      ),
      cfg.enabled && h('div', { class: 'ai-toolbar-controls' }, personaSel,
      h('label', { class: 'ai-toolbar-toggle' }, think, h('span', null, '深度思考')),
      h('label', { class: 'ai-toolbar-toggle' }, web, h('span', null, '联网搜索')),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => regenerate('回答更详细，并给出分点依据。') }, '更详细'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => regenerate('回答更精简，只保留结论。') }, '更精简'), searchSettingsPanel)),
    conversation, h('div', { class: 'ai-composer' },
      h('div', { class: 'ai-composer-inner' },
        h('div', { class: 'ai-input-label' }, h('span', null, '消息'), h('span', null, 'Enter 发送 · Shift + Enter 换行')),
        input,
        h('div', { class: 'ai-composer-actions' }, h('span', { class: 'ai-composer-hint' }, '内容会保存在本地对话记录中'), send, stop))
    )));
  const onSearchSettingsKeyDown = (event) => {
    if (event.key === 'Escape' && searchSettingsPanel.open) {
      event.stopPropagation();
      searchSettingsPanel.open = false;
      searchSettingsPanel.querySelector?.('summary')?.focus?.({ preventScroll: true });
    }
  };
  const onSearchSettingsPointerDown = (event) => {
    if (!searchSettingsPanel.open || !event?.target) return;
    if (typeof searchSettingsPanel.contains === 'function' && !searchSettingsPanel.contains(event.target)) {
      searchSettingsPanel.open = false;
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', onSearchSettingsKeyDown, true);
    document.addEventListener('pointerdown', onSearchSettingsPointerDown);
  }
  renderAll();
  // 手机软键盘有时只改变 visualViewport，dvh 并不会一起缩小。
  const viewport = window.visualViewport;
  const fitConversation = () => {
    if (isViewInactive(ctx)) return;
    const height = viewport?.scale === 1 ? viewport.height : window.innerHeight;
    page.style.setProperty('--chat-height', height + 'px');
    page.style.setProperty('--chat-top', (viewport?.scale === 1 ? viewport.offsetTop : 0) + 'px');
    page.classList.toggle('short-chat', height <= 500);
    if (sidebarOpen && window.innerWidth >= 900) toggleSidebar(false);
  };
  document.body.classList.add('in-chat');
  fitConversation();
  window.addEventListener('resize', fitConversation);
  viewport?.addEventListener('resize', fitConversation);
  viewport?.addEventListener('scroll', fitConversation);
  return () => {
    document.body.classList.remove('in-chat');
    window.removeEventListener('resize', fitConversation);
    viewport?.removeEventListener('resize', fitConversation);
    viewport?.removeEventListener('scroll', fitConversation);
    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', onDrawerKeyDown);
      document.removeEventListener('keydown', onSearchSettingsKeyDown, true);
      document.removeEventListener('pointerdown', onSearchSettingsPointerDown);
    }
    controller?.abort();
  };
}
