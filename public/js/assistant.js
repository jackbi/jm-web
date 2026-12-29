// 对话与人格面具按路由加载，不在应用解锁前解析会话或处理 AI 请求。
import { apiRequest } from './api.js';
import { h, toast, loadingBox, confirmDialog, pageTitle, isViewInactive, promptDialog, openModal, shouldAutoFocusEditable } from './ui.js';
import { icon } from './icons.js';
import { backWithinApp } from './navigation.js';
import { setting, updateSetting, getPersonas, savePersonas, getAiSessions, saveAiSessions } from './store.js';

function isAbort(error) { return error?.name === 'AbortError'; }
function uid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function personas() {
  const raw = getPersonas();
  return Array.isArray(raw) ? raw.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string') : [];
}

export function personasView(root, _m, _q, ctx) {
  const list = h('section', { class: 'setting-group persona-list' });
  const create = h('button', { class: 'btn primary', type: 'button', onclick: () => edit() }, icon('plus', 16), '新建人格');
  const page = h('div', { class: 'page settings-page persona-page' }, pageTitle('对话人格'),
    h('div', { class: 'persona-heading' }, h('h2', null, '本机人格'), create), list);
  root.append(page);
  let dialog;
  function store(items) {
    try { savePersonas(items); return true; }
    catch (_) { toast('保存失败，请检查本机存储空间'); return false; }
  }
  function edit(old, trigger = create) {
    const fields = {};
    const field = (key, label, placeholder) => {
      fields[key] = h(key === 'prompt' ? 'textarea' : 'input', {
        class: 'input', rows: key === 'prompt' ? 4 : null, required: key === 'name', autocomplete: 'off', placeholder,
      });
      fields[key].value = old?.[key] || '';
      return h('label', { class: 'field' }, label, fields[key]);
    };
    const options = h('details', { class: 'persona-extra' }, h('summary', null, '更多设定'),
      h('div', { class: 'persona-form-grid' },
        field('occupation', '职业', '例如：阅读助手'), field('age', '年龄', '可留空'),
        field('personality', '性格', '例如：耐心、直接'), field('format', '输出格式', '例如：简洁要点')));
    const note = h('div', { class: 'operation-status', role: 'alert' });
    const form = h('form', { id: 'persona-editor', class: 'persona-editor', onsubmit: e => {
      e.preventDefault();
      if (isViewInactive(ctx)) return;
      if (!fields.name.value.trim()) { note.textContent = '请输入人格名称'; fields.name.focus(); return; }
      const all = personas();
      if (!old && all.length >= 30) { note.textContent = '最多 30 个人格，请先删除不再使用的记录。'; return; }
      if (old && !all.some(p => p.id === old.id)) { note.textContent = '人格已在别处删除，请返回核对。'; return; }
      const item = { ...old, id: old?.id || uid(), createdAt: old?.createdAt || Date.now(), updatedAt: Date.now() };
      for (const [key, input] of Object.entries(fields)) item[key] = input.value.trim();
      if (!store(old ? all.map(p => p.id === old.id ? item : p) : [item, ...all])) return;
      dialog.close(); render();
      list.querySelectorAll('.persona-edit')[personas().findIndex(p => p.id === item.id)]?.focus();
      toast(old ? '人格已更新' : '人格已保存');
    } }, field('name', '名称', '在对话中显示的名称'), field('prompt', '自定义提示', '想让助手如何回答？'), options, note);
    const confirm = h('button', { class: 'btn primary', type: 'submit', form: 'persona-editor' }, old ? '保存修改' : '保存人格');
    dialog = openModal({
      title: old ? '编辑人格' : '新建人格', body: form, trigger, initialFocus: fields.name,
      actions: [h('button', { class: 'btn', onclick: () => dialog.close() }, '取消'), confirm],
    });
  }
  function render() {
    const items = personas();
    list.replaceChildren(...items.map(item => h('div', { class: 'setting-item persona-row' },
      h('div', null, h('div', { class: 'lab' }, item.name),
        h('div', { class: 'hint' }, [item.occupation, item.personality, item.format].filter(Boolean).join(' · ') || '自定义人格')),
      h('div', { class: 'persona-actions' },
        h('button', { class: 'btn ghost persona-edit', onclick: e => edit(item, e.currentTarget) }, '编辑'),
        h('button', { class: 'btn ghost destructive', 'aria-label': '删除人格 ' + item.name, onclick: async e => {
          const ok = await confirmDialog({
            title: '删除人格“' + item.name + '”？', trigger: e.currentTarget,
            message: '已有对话保留，后续将回退到默认人格。', confirmText: '删除人格', danger: true,
          });
          if (!ok || isViewInactive(ctx) || !store(personas().filter(p => p.id !== item.id))) return;
          render(); create.focus();
        } }, '删除')))));
    if (!items.length) list.append(h('div', { class: 'setting-empty' },
      h('strong', null, '正在使用默认人格'), h('span', null, '添加常用的回答风格后，可在对话设置里切换。')));
  }
  render();
  return () => dialog?.close();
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
    return !url.username && !url.password && ['http:', 'https:'].includes(url.protocol) ? url.href : '';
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
  if (actions.copy && message.content) tools.append(h('button', { class: 'btn ghost', onclick: actions.copy }, '复制'));
  if (actions.retry) tools.append(h('button', { class: 'btn ghost', onclick: actions.retry }, '重新生成'));
  if (actions.style) {
    tools.append(h('button', { class: 'btn ghost', onclick: () => actions.style('回答更详细，并给出分点依据。') }, '更详细'),
      h('button', { class: 'btn ghost', onclick: () => actions.style('回答更精简，只保留结论。') }, '更精简'));
  }
  if (message.interrupted) body.append(h('small', { class: 'ai-interrupted' }, '回复已中断'));
  return h('div', { class: `ai-message ${message.role}` }, h('div', { class: 'ai-role' }, message.role === 'user' ? '你' : 'AI'), searchResultCard(message.search), body, tools);
}

async function streamChat(messages, options, onDelta, signal) {
  const response = await fetch('/api/ai/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ messages, persona: options.persona || null, think: !!options.think, searchContext: options.searchContext || '' }),
  });
  if (signal.aborted) throw signal.reason;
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
    if (typeof delta === 'string' && delta && !signal.aborted) onDelta(delta);
  };
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += dec.decode();
        if (buffer) buffer.split(/\r?\n/).forEach(handleLine);
        return;
      }
      buffer += dec.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/); buffer = lines.pop() || '';
      for (const line of lines) handleLine(line);
    }
  } finally {
    reader.cancel().catch(() => {});
    reader.releaseLock();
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

function normalizeMessages(messages, depth = 0) {
  if (!Array.isArray(messages) || depth > 12) return [];
  return messages.map((raw) => {
    const item = raw && typeof raw === 'object' ? raw : {};
    const branches = Array.isArray(item.branches) ? item.branches.slice(0, 30).map((branch) => ({
      content: String(branch?.content || ''),
      followingMessages: normalizeMessages(branch?.followingMessages, depth + 1),
    })) : [];
    const activeBranchIndex = branches.length ? Math.max(0, Math.min(branches.length - 1, Math.trunc(Number(item.activeBranchIndex)) || 0)) : 0;
    // 旧版在每个活动分支内又保存一份后文。当前分支始终以同层消息为准，
    // 仅在切换时归档，避免嵌套编辑后存储量成倍增长。
    if (branches[activeBranchIndex]) branches[activeBranchIndex].followingMessages = [];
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

function localSessions() {
  const all = getAiSessions();
  return Array.isArray(all) ? all.filter(row => row && typeof row === 'object').map(normalizeSession) : [];
}

export async function aiView(root, _m, _q, ctx) {
  const page = h('div', { class: 'page ai-loading' }, pageTitle('AI 对话'), loadingBox('正在读取服务状态…'));
  root.append(page);
  let cfg, unavailable = false;
  try {
    cfg = await apiRequest('/ai/config', { signal: ctx.signal, cache: 'no-store' });
    if (!cfg || typeof cfg.enabled !== 'boolean') throw new Error('invalid configuration');
  } catch (_) { unavailable = true; cfg = { enabled: false }; }
  if (isViewInactive(ctx)) return;
  page.className = 'page ai-page';
  page.replaceChildren();
  let sessions = localSessions();
  let current = sessions[0] || newAiSession();
  let controller = null, dialog = null, frame = 0;
  const drafts = new Map();
  // 切换已保存对话和空白会话时，尚未发送的内容仅保留在本页内存中。
  const note = h('div', { class: 'ai-note', role: 'status' });
  const storage = h('div', { class: 'ai-note ai-storage', role: 'status' });
  const goBack = h('button', { class: 'icon-btn ai-back-link', type: 'button', 'aria-label': '返回上一页',
    onclick: () => backWithinApp('#/user') }, icon('arrow-left', 21));
  const conversation = h('div', { class: 'ai-conversation', role: 'region', 'aria-label': '对话记录', tabindex: '0' });
  const input = h('textarea', {
    class: 'input ai-input', rows: 1, 'aria-label': '消息', maxlength: 30000, placeholder: '输入消息…',
  });
  const fitInput = () => {
    if (!input.isConnected) return;
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
  };
  input.oninput = fitInput;
  const send = h('button', { class: 'btn primary', type: 'button' }, '发送');
  const stop = h('button', { class: 'btn', type: 'button', hidden: true }, '停止');
  const title = h('strong', null, 'AI 对话');
  const summary = h('small', { role: 'status' });
  function persist() {
    // 草稿只在当前挂载内切换；仅打开页面或未发送的新会话不写存储。
    if (isViewInactive(ctx) || !current.messages.length) return;
    current.updatedAt = Date.now();
    const others = localSessions().filter(s => s.id !== current.id);
    if (others.length >= 50) {
      storage.textContent = '本机已保存 50 个对话。删除旧记录后才能保存本次对话。';
      return;
    }
    try {
      saveAiSessions([current, ...others]);
      const scratch = sessions.filter(s => !s.messages.length && s.id !== current.id && drafts.get(s.id)
        && !others.some(row => row.id === s.id));
      sessions = [current, ...scratch, ...others];
      storage.textContent = '';
    } catch (_) {
      storage.textContent = '未能保存到本机，请先复制需要保留的内容。';
    }
  }

  let sidebarOpen = false;
  const sidebar = h('aside', { class: 'ai-sidebar', id: 'ai-sessions', 'aria-label': '历史对话列表' });
  const menu = h('button', { class: 'icon-btn ai-mobile-menu', type: 'button', 'aria-expanded': 'false',
    'aria-controls': 'ai-sessions', 'aria-label': '打开历史对话列表', onclick: () => toggleSidebar(true) }, icon('panel-left', 19));
  const backdrop = h('div', { class: 'ai-sidebar-backdrop', onclick: () => toggleSidebar(false) });
  function toggleSidebar(open) {
    sidebarOpen = open;
    page.classList.toggle('sidebar-open', open);
    menu.setAttribute('aria-expanded', String(open));
    const main = page.querySelector('.ai-main');
    if (main) main.inert = open;
    if (open) {
      sidebar.setAttribute('role', 'dialog');
      sidebar.setAttribute('aria-modal', 'true');
      sidebar.querySelector('.ai-sidebar-close')?.focus({ preventScroll: true });
    } else {
      sidebar.removeAttribute('role');
      sidebar.removeAttribute('aria-modal');
      if (menu.offsetWidth) menu.focus({ preventScroll: true });
    }
  }
  function onDrawerKeyDown(event) {
    if (!sidebarOpen || event.defaultPrevented || event.isComposing || document.querySelector('.jmw-modal')) return;
    if (event.key === 'Escape') { event.preventDefault(); toggleSidebar(false); return; }
    if (event.key !== 'Tab') return;
    const items = [...sidebar.querySelectorAll('button:enabled')];
    if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1)?.focus(); }
    else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0]?.focus(); }
  }

  const personaSel = h('select', { class: 'input', 'aria-label': '对话人格' },
    h('option', { value: '' }, '默认人格'), ...personas().map(p => h('option', { value: p.id }, p.name)));
  const think = h('input', { type: 'checkbox' });
  const web = h('input', { type: 'checkbox' });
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
  const advancedSearch = h('details', { class: 'ai-search-settings' },
    h('summary', null, '搜索来源与范围'),
    h('div', { class: 'ai-search-settings-grid' },
      h('label', { class: 'field' }, '提供方', providerSel), h('label', { class: 'field' }, '搜索深度', depthSel),
      h('label', { class: 'field' }, '结果条数', resultCount), searxngFields));
  const toggle = (title, field) => h('label', { class: 'setting-row toggle-row' }, h('span', null, title), field);
  const options = h('div', { class: 'ai-options' },
    h('label', { class: 'field' }, '对话人格', personaSel),
    h('a', { class: 'ai-personas-link', href: '#/personas' }, '管理人格', icon('chevron-right', 16)),
    toggle('深度思考', think),
    cfg.searchEnabled ? [
      toggle('本次对话始终联网', web), toggle('按关键词自动联网', autoSearch),
      h('p', { class: 'hint' }, '自动联网适用于所有对话。遇到“最新、今天、天气”等问题时会发送查询给搜索服务。'),
      advancedSearch,
    ] : null);
  function saveSetting(key, value) {
    const previous = setting[key];
    try { updateSetting({ [key]: value }); }
    catch (_) { setting[key] = previous; toast('未能保存偏好'); }
    syncSearchControls(); updateSummary();
  }
  function syncSearchControls() {
    const prefs = aiSearchOptions();
    const chosen = [...providerSel.options].find(item => item.value === prefs.provider && !item.disabled);
    providerSel.value = chosen?.value || 'auto';
    depthSel.value = prefs.depth; resultCount.value = String(prefs.resultCount);
    autoSearch.checked = prefs.autoSearch;
    searxngLanguage.value = prefs.searxngLanguage; searxngCategories.value = prefs.searxngCategories;
    searxngFields.hidden = !['auto', 'searxng'].includes(providerSel.value);
  }
  providerSel.onchange = () => saveSetting('aiSearchProvider', providerSel.value);
  depthSel.onchange = () => saveSetting('aiSearchDepth', depthSel.value);
  resultCount.onchange = () => saveSetting('aiSearchResultCount', Math.max(1, Math.min(10, Math.round(Number(resultCount.value) || 5))));
  autoSearch.onchange = () => saveSetting('aiAutoSearch', autoSearch.checked);
  searxngLanguage.onchange = () => saveSetting('aiSearxngLanguage', searxngLanguage.value.trim() || 'zh-CN');
  searxngCategories.onchange = () => saveSetting('aiSearxngCategories', searxngCategories.value.trim() || 'general');
  personaSel.onchange = () => { current.personaId = personaSel.value; persist(); updateSummary(); };
  think.onchange = () => { current.deepThinkingEnabled = think.checked; persist(); updateSummary(); };
  web.onchange = () => { current.webSearchEnabled = web.checked; persist(); updateSummary(); };
  const preferences = h('button', {
    class: 'icon-btn ai-preferences', type: 'button', title: '对话设置', 'aria-label': '对话设置',
    onclick: () => {
      if (controller || dialog) return;
      advancedSearch.open = false;
      syncSearchControls();
      dialog = openModal({
        title: '对话设置', body: options, trigger: preferences, onClose: () => { dialog = null; },
      });
    },
  }, icon('sliders', 20));
  function updateSummary() {
    const state = [];
    if (think.checked) state.push('深度思考');
    if (cfg.searchEnabled) state.push(web.checked ? '始终联网' : aiSearchOptions().autoSearch ? '自动联网' : '不联网');
    if (personaSel.value) state.push(personaSel.selectedOptions[0].textContent);
    summary.textContent = !cfg.enabled ? (unavailable ? '连接失败 · 只读' : '服务未配置 · 只读')
      : controller ? '正在生成…' : state.join(' · ') || '默认人格';
  }

  function changeSession(session) {
    if (controller || isViewInactive(ctx)) return;
    if (session.id !== current.id) {
      if (input.value) drafts.set(current.id, input.value);
      else drafts.delete(current.id);
      current = session;
      input.value = drafts.get(current.id) || '';
      fitInput();
      note.textContent = '';
      renderAll();
    }
    if (sidebarOpen) toggleSidebar(false);
  }
  function startNew() {
    if (controller || !cfg.enabled) return;
    if (!current.messages.length && !input.value) {
      if (sidebarOpen) toggleSidebar(false);
    } else {
      if (!current.messages.length && !sessions.some(s => s.id === current.id)) sessions.unshift(current);
      changeSession(newAiSession(personaSel.value));
    }
    if (shouldAutoFocusEditable()) input.focus({ preventScroll: true });
  }
  const create = h('button', { class: 'icon-btn ai-mobile-new', type: 'button', title: '新建对话',
    'aria-label': '新建对话', onclick: startNew }, icon('plus', 20));
  async function remove(session, trigger) {
    if (controller || !await confirmDialog({
      title: '删除这段本机对话？', message: session.title || '对话记录', danger: true, confirmText: '删除对话', trigger,
    }) || isViewInactive(ctx)) return;
    try {
      saveAiSessions(localSessions().filter(item => item.id !== session.id));
    } catch (_) { toast('删除失败，请检查存储权限'); return; }
    drafts.delete(session.id);
    sessions = sessions.filter(s => s.id !== session.id);
    if (current.id === session.id) {
      current = sessions[0] || newAiSession(personaSel.value);
      input.value = drafts.get(current.id) || '';
      note.textContent = ''; storage.textContent = '';
      fitInput();
    } else if (storage.textContent) persist();
    renderAll();
    sidebar.querySelector('.ai-session.on button, .ai-new-session, .ai-sidebar-close')?.focus();
  }
  function renderSidebar() {
    const list = [current, ...sessions.filter(s => s.id !== current.id)]
      .filter(s => s.messages.length || drafts.get(s.id) || (s.id === current.id && cfg.enabled));
    const wasFocused = sidebarOpen && sidebar.contains(document.activeElement);
    sidebar.replaceChildren(
      h('div', { class: 'ai-sidebar-head' },
        h('div', { class: 'ai-sidebar-title' }, '本机对话'),
        h('span', { class: 'ai-sidebar-count' }, list.length + ' 个'),
        h('button', { class: 'icon-btn ai-sidebar-close', type: 'button', 'aria-label': '关闭会话列表',
          onclick: () => toggleSidebar(false) }, icon('x', 18))),
      ...(cfg.enabled ? [h('button', { class: 'btn primary block ai-new-session', type: 'button',
        disabled: !!controller, onclick: startNew }, icon('plus', 16), '新建对话')] : []),
      ...list.map(session => h('div', { class: 'ai-session' + (session.id === current.id ? ' on' : '') },
        h('button', { type: 'button', disabled: !!controller, 'aria-current': session.id === current.id ? 'true' : null,
          title: session.title, onclick: () => changeSession(session) },
        !session.messages.length && drafts.get(session.id) ? '未发送草稿' : session.title),
        h('button', { class: 'ai-session-delete', type: 'button', title: '删除', 'aria-label': '删除' + session.title,
          disabled: !!controller, onclick: e => remove(session, e.currentTarget) }, icon('trash-2', 15)))),
      ...(!list.length ? [h('div', { class: 'setting-empty' }, '本机暂无对话')] : []));
    if (wasFocused) sidebar.querySelector('.ai-sidebar-close')?.focus({ preventScroll: true });
  }
  function branchAt(index, targetIndex, text) {
    if (controller || isViewInactive(ctx)) return;
    const messages = current.messages, message = messages[index];
    if (!message || message.role !== 'user') return;
    const branches = message.branches || [];
    const active = message.activeBranchIndex || 0;
    if (text) {
      if (branches.length >= 30) return toast('分支已满，请开启新对话');
      targetIndex = Math.max(1, branches.length);
      branches[targetIndex] = { content: text, followingMessages: [] };
    }
    const target = branches[targetIndex];
    if (!target || targetIndex === active) return;
    branches[active] = { content: message.content, followingMessages: messages.slice(index + 1) };
    current.messages = [...messages.slice(0, index), {
      ...message, branches, activeBranchIndex: targetIndex, content: target.content,
    }, ...target.followingMessages];
    target.followingMessages = [];
    note.textContent = '';
    persist();
    if (text) generate();
    else renderAll();
  }
  async function editUser(index) {
    const message = current.messages[index];
    const value = await promptDialog({
      title: '编辑消息', message: '原回复保留在分支中。', initialValue: message.content,
      multiline: true, rows: 5, confirmText: '保存并重新生成',
    });
    if (!value?.trim() || value.trim() === message.content || isViewInactive(ctx)) return;
    if (value.trim().length > 30000) return toast('消息最多 30000 字符');
    branchAt(index, null, value.trim());
  }
  async function copyMessage(message) {
    try {
      await navigator.clipboard.writeText(message.content);
      if (!isViewInactive(ctx)) toast('已复制');
    } catch (_) { if (!isViewInactive(ctx)) toast('复制失败，请手动选择'); }
  }
  // 只在用户仍紧跟消息时自动滚到底。上翻阅读旧回复时，流式内容不应抢走位置。
  const atBottom = () => conversation.scrollHeight - conversation.clientHeight - conversation.scrollTop < 40;
  function latest() {
    conversation.scrollTop = conversation.scrollHeight;
    jump.hidden = true;
  }
  const jump = h('button', { class: 'btn ai-latest', hidden: true, type: 'button', onclick: latest }, '回到最新');
  conversation.onscroll = () => { jump.hidden = atBottom(); };
  function renderMessages(follow = true) {
    if (isViewInactive(ctx)) return;
    const previous = conversation.scrollTop;
    const messages = current.messages.map((message, index) => {
      const mine = message.role === 'user';
      const retry = cfg.enabled && !controller && index === current.messages.length - 1 && current.messages.some(m => m.role === 'user');
      return messageNode(message, {
        edit: cfg.enabled && mine && !controller ? () => editUser(index) : null,
        copy: !message.streaming ? () => copyMessage(message) : null,
        retry: retry ? () => generate() : null,
        style: retry && !mine ? generate : null,
        branchCount: mine ? message.branches?.length || 0 : 0,
        activeBranch: message.activeBranchIndex || 0,
        previousBranch: mine && !controller && message.activeBranchIndex > 0 ? () => branchAt(index, message.activeBranchIndex - 1) : null,
        nextBranch: mine && !controller && message.activeBranchIndex < (message.branches?.length || 0) - 1 ? () => branchAt(index, message.activeBranchIndex + 1) : null,
      });
    });
    conversation.replaceChildren(...(messages.length ? messages : [h('div', { class: 'ai-empty-state' },
      h('span', { class: 'ai-spark' }, icon('sparkles', 23)),
      h('h2', null, cfg.enabled ? '从一个问题开始' : unavailable ? '未能连接助手' : 'AI 服务尚未配置'),
      h('p', null, cfg.enabled ? '可以整理阅读线索或讨论作品。对话保存在本机。'
        : '已有对话可从历史列表查看。'),
    )]));
    if (follow) latest();
    else { conversation.scrollTop = previous; jump.hidden = atBottom(); }
  }
  function renderAll(follow = true) {
    title.textContent = title.title = current.title === '新对话' ? 'AI 对话' : current.title;
    send.hidden = !cfg.enabled || !!controller;
    stop.hidden = !controller;
    stop.disabled = false;
    create.disabled = preferences.disabled = !!controller;
    personaSel.value = personas().some(p => p.id === current.personaId) ? current.personaId : '';
    think.checked = !!current.deepThinkingEnabled;
    web.checked = !!current.webSearchEnabled;
    updateSummary(); renderSidebar(); renderMessages(follow);
  }
  function drawChunk(assistant) {
    if (frame || isViewInactive(ctx)) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (isViewInactive(ctx) || !assistant.streaming) return;
      const target = conversation.lastElementChild?.querySelector('.ai-message-body');
      if (!target) return;
      const follow = atBottom();
      // 流中只刷新最后一个文本节点，完成后再解析 Markdown，避免每个 token 重建整段历史。
      target.textContent = assistant.content;
      target.classList.add('ai-streaming');
      if (follow) latest();
      else jump.hidden = false;
    });
  }
  async function generate(style = '') {
    if (!cfg.enabled || controller || isViewInactive(ctx)) return;
    const query = [...current.messages].reverse().find(m => m.role === 'user')?.content;
    if (!query) return;
    const replacing = current.messages.at(-1)?.role === 'assistant' ? current.messages.pop() : null;
    const assistant = { id: uid(), role: 'assistant', content: '', streaming: true, createdAt: Date.now() };
    controller = new AbortController();
    const { signal } = controller;
    const stopped = () => signal.aborted || isViewInactive(ctx);
    note.textContent = '';
    current.messages.push(assistant);
    renderAll();
    let searchContext = '', issue = '';
    try {
      if (cfg.searchEnabled && (web.checked || shouldAutoSearch(query))) {
        const prefs = aiSearchOptions();
        syncSearchControls();
        prefs.provider = providerSel.value;
        assistant.search = { status: 'searching', query, results: [] };
        renderMessages();
        try {
          const result = await apiRequest('/ai/search', { method: 'POST', signal, body: JSON.stringify({ query, ...prefs }) });
          if (stopped()) return;
          const results = Array.isArray(result?.results) ? result.results.filter(Boolean) : [];
          assistant.search = { status: 'done', query, provider: result.provider || prefs.provider, results };
          searchContext = results.map((item, i) => '[' + (i + 1) + '] ' + item.title + '\n' + item.url + '\n' + item.content).join('\n\n');
        } catch (error) {
          if (stopped() || isAbort(error)) return;
          assistant.search = { status: 'failed', query, message: '本次未使用联网资料', results: [] };
        }
        renderMessages(atBottom());
      }
      if (stopped()) return;
      const persona = personas().find(p => p.id === current.personaId);
      const messages = [
        { role: 'system', content: systemPrompt(persona, think.checked, style) },
        ...current.messages.slice(-60, -1).map(({ role, content }) => ({ role, content })),
      ];
      await streamChat(messages, { persona, think: think.checked, searchContext }, delta => {
        if (stopped()) return;
        assistant.content += delta;
        drawChunk(assistant);
      }, signal);
      if (!assistant.content.trim()) issue = '没有收到回复，请检查后重新生成。';
    } catch (_) {
      issue = '回复未完成，请检查网络或服务状态。';
    } finally {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      controller = null;
      if (!isViewInactive(ctx)) {
        const follow = atBottom();
        assistant.streaming = false;
        if (signal.aborted) issue = '已停止生成';
        if (!assistant.content.trim()) {
          current.messages.pop();
          if (replacing) current.messages.push(replacing);
        } else if (issue) assistant.interrupted = true;
        note.textContent = issue;
        persist(); renderAll(follow);
      }
    }
  }
  send.onclick = () => {
    const text = input.value.trim();
    if (!cfg.enabled || !text || controller) return;
    if (text.length > 30000) return toast('消息最多 30000 字符');
    current.messages.push({ id: uid(), role: 'user', content: text, createdAt: Date.now(), branches: [], activeBranchIndex: 0 });
    if (current.title === '新对话') current.title = [...text.slice(0, 64)].slice(0, 24).join('');
    input.value = ''; fitInput(); drafts.delete(current.id);
    persist(); generate();
  };
  stop.onclick = () => { stop.disabled = true; controller?.abort(); };
  input.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented || event.repeat) return;
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
    if (controller) return;
    event.preventDefault(); send.click();
  };
  page.append(backdrop, sidebar, h('section', { class: 'ai-main' },
    h('div', { class: 'ai-toolbar' }, goBack, menu, h('div', { class: 'ai-toolbar-copy' }, title, summary),
      cfg.enabled ? [preferences, create] : null),
    conversation,
    h('div', { class: 'ai-composer' }, jump, storage, note,
      cfg.enabled ? h('div', { class: 'ai-composer-inner' }, input,
        h('div', { class: 'ai-composer-actions' }, send, stop)) :
        h('div', { class: 'ai-readonly' }, '仅查看本机记录', h('button', { class: 'btn', onclick: ctx.refresh }, '重新检查')))));
  document.addEventListener('keydown', onDrawerKeyDown);
  renderAll();
  // 手机软键盘有时只改变 visualViewport，dvh 并不会一起缩小。
  const viewport = window.visualViewport;
  const fitConversation = () => {
    if (isViewInactive(ctx)) return;
    const height = viewport?.scale === 1 && viewport.height ? viewport.height : window.innerHeight;
    page.style.setProperty('--chat-height', height + 'px');
    page.style.setProperty('--chat-top', (viewport?.scale === 1 ? viewport.offsetTop : 0) + 'px');
    page.classList.toggle('short-chat', height <= 500);
    if (sidebarOpen && window.innerWidth >= 900) toggleSidebar(false);
    if (input.value) fitInput();
  };
  document.body.classList.add('in-chat');
  fitConversation(); fitInput();
  window.addEventListener('resize', fitConversation);
  viewport?.addEventListener('resize', fitConversation);
  viewport?.addEventListener('scroll', fitConversation);
  return () => {
    document.body.classList.remove('in-chat');
    window.removeEventListener('resize', fitConversation);
    viewport?.removeEventListener('resize', fitConversation);
    viewport?.removeEventListener('scroll', fitConversation);
    document.removeEventListener('keydown', onDrawerKeyDown);
    dialog?.close();
    if (frame) cancelAnimationFrame(frame);
    controller?.abort();
    drafts.clear();
  };
}
