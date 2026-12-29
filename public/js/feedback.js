import { apiRequest, navigationState } from './api.js';
import { icon } from './icons.js';
import { h, toast, limitTextCodePoints, confirmDialog } from './ui.js';

const categories = ['问题反馈', '功能建议', '其他'];
const stamp = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const button = (label, cls, handler, symbol) => h('button', {
  type: 'button', class: cls, onclick: handler,
}, symbol ? icon(symbol, 16) : null, label);
const note = () => h('p', { class: 'fb-error', role: 'alert' });
const safeError = (err) => {
  if (err?.needAuth) return '请先验证站点访问口令。';
  if (err?.status === 403) return '站长验证未通过，请检查管理口令。';
  if (err?.status === 429) return '操作太频繁了，稍等片刻再试。';
  if (err?.status === 409) return '这条留言已提交或状态已更新，请刷新列表确认。';
  if (err?.status === 503) return '服务暂不可用，请稍后再试。';
  if (err?.status === 400 || err?.status === 422) return String(err.message || '请检查填写的内容。').slice(0, 120);
  return '请求未完成，请检查网络后重试。';
};

export function feedbackView(root, params, ctx) {
  let secret = '', filter = 'all', generation = 0, busyWrite = false;
  let current = 1, hasMore = false, disposed = false;
  const token = navigationState.token();
  const draftKey = 'feedback-draft:' + ctx.entryId;
  const draft = ctx.restoreScroll ? navigationState.get(draftKey, 300_000)?.value : null;
  const replies = new Map();
  const active = () => !disposed && !ctx.signal.aborted && ctx.isActive();
  const req = (path, body, password) => apiRequest(path, {
    signal: ctx.signal, cache: 'no-store', redirect: 'error',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(password ? { 'X-Feedback-Admin': password } : {}) },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
  const listPath = (n, f) => '/feedback?page=' + n + '&filter=' + f;
  const errorText = (el, err) => { if (active()) el.textContent = safeError(err); };

  // The send form is opt-in. It never takes focus on page load or exposes reading history.
  const nickname = h('input', { class: 'input', 'aria-label': '留言昵称', placeholder: '留空则显示为访客', autocomplete: 'off' });
  const category = h('select', { class: 'input', 'aria-label': '反馈类型' }, categories.map(c => h('option', { value: c }, c)));
  category.value = '其他';
  const optionsLabel = h('summary', {}, '昵称与分类（选填）');
  const options = h('details', { class: 'fb-options' }, optionsLabel,
    h('div', { class: 'fb-fields' },
      h('label', {}, '昵称', nickname),
      h('label', {}, '反馈类型', category)));
  function updateOptionsLabel() {
    if (!nickname.validity.valid) { optionsLabel.textContent = '昵称过长 · 最多 24 个字符'; return; }
    optionsLabel.textContent = nickname.value.trim() || category.value !== '其他'
      ? '昵称与分类 · ' + (nickname.value.trim() || '访客') + ' / ' + category.value
      : '昵称与分类（选填）';
  }
  limitTextCodePoints(nickname, 24);
  nickname.addEventListener('invalid', () => { options.open = true; });
  nickname.addEventListener('input', updateOptionsLabel);
  category.addEventListener('change', updateOptionsLabel);
  const text = h('textarea', { class: 'input', rows: 4, required: true,
    placeholder: '遇到了什么问题，或者希望我们改进什么？', id: 'fb-message', 'aria-describedby': 'fb-visibility' });
  const count = h('span', { class: 'fb-count' }, '0 / 1000');
  const syncCount = limitTextCodePoints(text, 1000, count);
  const postError = note();
  const send = h('button', { class: 'btn primary', type: 'submit' }, '公开发表');
  const compose = h('form', { class: 'fb-panel fb-compose', id: 'fb-compose', hidden: true, 'aria-label': '写留言' },
    h('div', { class: 'fb-label-row' }, h('label', { for: 'fb-message' }, '留言内容'), count),
    text, options, postError,
    h('div', { class: 'fb-actions' }, h('p', { class: 'fb-help', id: 'fb-visibility' }, '留言和回复均公开，请勿填写账号、口令或联系方式。'), send));
  const write = button('写留言', 'btn primary fb-write', () => toggleCompose(compose.hidden), 'edit-3');
  write.setAttribute('aria-controls', 'fb-compose');
  write.setAttribute('aria-expanded', 'false');
  function toggleCompose(open) {
    compose.hidden = !open;
    write.setAttribute('aria-expanded', String(open));
    write.replaceChildren(icon(open ? 'x' : 'edit-3', 16), open ? '收起' : text.value ? '继续编辑' : '写留言');
    if (open) { text.focus({ preventScroll: true }); compose.scrollIntoView({ block: 'start' }); }
    else write.focus({ preventScroll: true });
  }
  compose.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !posting) {
      event.preventDefault();
      toggleCompose(false);
    }
  });
  const payload = () => ({ category: category.value, nickname: nickname.value.trim(), text: text.value.trim() });
  let pending = draft?.pending || '';
  let posting = false;
  let checked = false;
  let duplicate = false;
  const inspect = button('核对最新留言', 'btn', async () => {
    const verifying = pending;
    inspect.disabled = true;
    try {
      const data = await load(1, 'all');
      if (!data || !active() || posting || pending !== verifying) return;
      checked = true;
      duplicate = data.items.some(row => row.text === pending && !row.context);
      updateSend();
    } finally { inspect.disabled = false; }
  }, 'refresh-cw');
  const discard = button('清除此草稿', 'fb-link', () => {
    if (posting) return;
    pending = ''; postError.textContent = ''; text.value = ''; syncCount(); updateSend(); toggleCompose(false);
  });
  const recovery = h('div', { class: 'fb-reconcile', hidden: true }, inspect, discard);
  postError.after(recovery);
  function updateSend() {
    const same = !!pending && text.value.trim() === pending;
    const blocked = same && (!checked || duplicate);
    recovery.hidden = !same;
    write.disabled = posting;
    send.disabled = posting || blocked;
    send.textContent = posting ? '发表中…' : same && !blocked ? '确认后重发' : '公开发表';
    if (same) postError.textContent = duplicate ? '已找到相同内容，未再次提交。'
      : checked ? '最新一页未找到相同内容，原请求仍可能已送达。' : '发表结果未确认，草稿已保留。请先核对。';
    else if (pending) postError.textContent = '';
  }
  if (draft) {
    nickname.value = draft.nickname;
    text.value = draft.text;
    category.value = draft.category;
    updateOptionsLabel();
    syncCount();
    if (text.value) write.replaceChildren(icon('edit-3', 16), '继续编辑');
  }
  text.addEventListener('input', updateSend);
  updateSend();
  compose.addEventListener('submit', async event => {
    event.preventDefault();
    if (posting || send.disabled) return;
    const body = payload();
    if (!body.text) { postError.textContent = '请先写下留言内容。'; text.focus(); return; }
    if (body.text === pending && (!checked || duplicate || !await confirmDialog({
      title: '重新公开发表？', message: '上一次结果未知，仍有重复留言的可能。', trigger: send, confirmText: '仍要发表',
    }))) return;
    if (!active() || posting) return;
    // 页面切走时请求可能已到达服务端。只有带记录编号的确认响应才能清空草稿。
    pending = body.text;
    checked = duplicate = false;
    posting = true;
    nickname.disabled = category.disabled = text.disabled = true;
    updateSend();
    postError.textContent = '';
    recovery.hidden = true;
    try {
      const result = await req('/feedback', body);
      if (!active()) return;
      if (!result?.id) throw new Error('missing acknowledgement');
      pending = '';
      text.value = '';
      syncCount();
      write.disabled = false;
      toggleCompose(false);
      toast('留言已发表');
      load(1, 'all');
    } catch (err) {
      if (!active()) return;
      if (err.status >= 400 && err.status < 500 && ![408, 409].includes(err.status)) {
        pending = '';
        errorText(postError, err);
      }
    } finally {
      posting = false;
      nickname.disabled = category.disabled = text.disabled = false;
      if (active()) updateSend();
    }
  });

  // One owner credential per mounted view. Never put it in a URL, storage, or a public GET.
  const pass = h('input', { class: 'input', type: 'password', autocomplete: 'off', maxlength: 256,
    required: true, 'aria-label': '站长管理口令', placeholder: '站长管理口令', dataset: { clipboardPrivate: 'true' } });
  const authError = note();
  const login = h('button', { type: 'submit', class: 'btn' }, '进入管理');
  const auth = h('form', { class: 'fb-auth', id: 'fb-auth', hidden: true },
    h('p', { class: 'fb-help' }, '仅站长需要验证，访客留言无需登录。'),
    h('div', { class: 'fb-auth-row' }, pass, login), authError);
  const manageToggle = button('站长管理', 'fb-link fb-admin', () => {
    if (secret) {
      title.textContent = '公开留言';
      secret = ''; replies.clear(); pass.value = ''; auth.hidden = true; authError.textContent = '';
      manageToggle.textContent = '站长管理'; manageToggle.setAttribute('aria-expanded', 'false');
      load(1, 'all');
    } else {
      auth.hidden = !auth.hidden;
      manageToggle.setAttribute('aria-expanded', String(!auth.hidden));
      if (auth.hidden) { pass.value = ''; authError.textContent = ''; }
      else { auth.scrollIntoView({block:'nearest'}); pass.focus(); }
    }
  }, 'lock');
  manageToggle.setAttribute('aria-controls', 'fb-auth');
  manageToggle.setAttribute('aria-expanded', 'false');
  auth.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (login.disabled || !pass.value) return;
    const candidate = pass.value; pass.value = ''; authError.textContent = ''; login.disabled = true; manageToggle.disabled = true;
    try {
      const data = await req(listPath(1, 'pending'), null, candidate);
      if (!active()) return;
      validate(data); generation++;
      secret = candidate; filter = 'pending'; auth.hidden = true;
      manageToggle.textContent = '退出管理'; manageToggle.setAttribute('aria-expanded', 'false');
      show(data);
      title.focus();
    } catch (err) { errorText(authError, err); }
    finally { login.disabled = false; manageToggle.disabled = false; }
  });

  const segment = h('div', { class: 'fb-segment', 'aria-label': '留言筛选' });
  const list = h('div', { class: 'fb-list', 'aria-label': '留言列表' });
  const pager = h('nav', { class: 'fb-pager', 'aria-label': '留言分页' });
  const caption = h('span', { class: 'fb-sort' }, '最新在前');
  const title = h('h2', { id: 'fb-list-title', tabindex: '-1' }, '公开留言');
  const section = h('section', { class: 'fb-feed', 'aria-labelledby': 'fb-list-title' },
    h('div', { class: 'fb-feed-head' }, title, caption, segment), list, pager);
  const heading = h('header', { class: 'fb-heading' }, h('h1', null, '反馈留言'), write);
  const page = h('div', { class: 'page fb-page' },
    ctx.header ? ctx.header(heading) : heading,
    compose, section, h('footer', { class: 'fb-footer' },
      h('span', {}, '留言公开可见'), manageToggle), auth);
  root.append(page);

  function card(item) {
    const date = new Date(item.createdAt);
    const categoryName = categories.includes(item.category) ? item.category : '其他';
    const response = h('div', { class: 'fb-reply' },
      h('span', { class: 'fb-reply-label' }, icon('message-square', 14), '站长回复'),
      h('p', {}, item.reply || ''));
    const status = item.resolved ? h('span', { class: 'fb-status' }, icon('check', 13), '已解决') : null;
    const block = h('article', { class: 'fb-panel fb-entry' },
      h('header', { class: 'fb-entry-head' },
        h('span', { class: 'fb-avatar' }, icon('user', 16)), h('strong', {}, String(item.nickname || '访客')),
        Number.isFinite(date.getTime()) ? h('time', { datetime: date.toISOString() }, stamp.format(date)) : null),
      h('div', { class: 'fb-tags' }, h('span', { class: 'fb-tag', dataset: { kind: categoryName } }, categoryName),
        status, item.context ? h('span', { class: 'fb-context' }, '章节 ' + item.context.chapterId + ' · 第 ' + item.context.page + ' 页') : null),
      h('p', { class: 'fb-body' }, item.text), item.reply ? response : null);
    if (secret) {
      const tools = h('div', { class: 'fb-tools' }); const editor = h('div');
      const report = note();
      async function mutate(action, body, control) {
        if (busyWrite || !secret || !control.isConnected || block.hasAttribute('data-unknown')) return;
        busyWrite = true; control.disabled = true; report.textContent = '';
        const owner = secret;
        try {
          const result = await req('/feedback/manage', { id: item.id, action, ...body }, secret);
          if (!active() || secret !== owner) return;
          if (result?.ok !== true) throw new Error('missing acknowledgement');
          replies.delete(item.id);
          toast(action === 'hide' ? '留言已隐藏' : '已保存');
          await load(current, filter);
        } catch (err) {
          if (!active() || secret !== owner) return;
          if (!err.status || err.status >= 500 || [408, 409].includes(err.status)) {
            // 若筛选期间卡片已替换，不允许新卡片带着旧状态再次写入。
            if (!block.isConnected) { await load(current, filter); return; }
            block.dataset.unknown = 'true';
            for (const btn of block.querySelectorAll('button')) btn.disabled = true;
            report.replaceChildren('结果未确认，请先刷新核对。',
              button('刷新核对', 'btn', () => load(current, filter), 'refresh-cw'));
          } else errorText(report, err);
        } finally { busyWrite = false; control.disabled = block.hasAttribute('data-unknown'); }
      }
      const edit = button(item.reply ? '编辑回复' : '写回复', 'fb-link', () => {
        const input = h('textarea', { class: 'input', rows: 3, required: true, 'aria-label': '站长公开回复' });
        input.value = replies.get(item.id) ?? item.reply ?? '';
        limitTextCodePoints(input, 2000);
        input.addEventListener('input', () => {
          if (replies.size >= 30 && !replies.has(item.id)) replies.delete(replies.keys().next().value);
          replies.set(item.id, input.value.slice(0, 4000));
        });
        const save = h('button', { class: 'btn sm primary', type: 'submit' }, '保存回复');
        editor.replaceChildren(h('form', { class: 'fb-editor', onsubmit: e => {
          e.preventDefault();
          if (input.value.trim()) mutate('reply', { text: input.value.trim() }, save);
          else report.textContent = '回复不能为空。';
        } }, input, h('div', { class: 'fb-tool-row' }, button('取消', 'btn sm', () => editor.replaceChildren()), save)));
      }, 'edit-3');
      const resolve = button('标记已解决', 'fb-link', e => mutate('resolve', {}, e.currentTarget), 'check');
      const hide = button('隐藏', 'fb-link', () => {
        const ok = button('确认隐藏', 'btn sm danger', e => mutate('hide', {}, e.currentTarget));
        editor.replaceChildren(h('div', { class: 'fb-editor' }, h('p', {}, '隐藏后，读者将看不到这条留言及其回复。'),
          h('div', { class: 'fb-tool-row' }, button('取消', 'btn sm', () => editor.replaceChildren()), ok)));
      }, 'eye');
      tools.append(edit); if (!item.resolved) tools.append(resolve); tools.append(hide);
      block.append(tools, editor, report);
    }
    return block;
  }

  function tabs() {
    segment.replaceChildren();
    caption.hidden = !!secret; segment.hidden = !secret;
    if (!secret) return;
    for (const [key, label] of [['all', '全部'], ['pending', '待回复']]) {
      const btn = button(label, 'fb-tab', () => { if (key !== filter) load(1, key); });
      btn.setAttribute('aria-pressed', String(key === filter)); segment.append(btn);
    }
  }
  function validate(data) {
    if (!data || !Array.isArray(data.items) || data.items.some(item => !item || typeof item.text !== 'string') || !Number.isInteger(data.page) || data.page < 1) throw new Error('invalid list');
  }
  function show(data) {
    current = data.page; hasMore = !!data.hasMore; tabs(); pager.replaceChildren();
    title.textContent = secret ? '留言管理' : '公开留言';
    list.setAttribute('aria-busy', 'false');
    list.replaceChildren(...data.items.map(card));
    if (!data.items.length) {
      list.append(h('div', { class: 'fb-panel fb-empty' },
        h('span', { class: 'fb-empty-icon' }, icon(filter === 'pending' ? 'check' : 'inbox', 27)),
        h('h3', {}, filter === 'pending' ? '暂时没有待回复留言' : current === 1 ? '这里还没有留言' : '这一页暂无留言'),
        h('p', {}, filter === 'pending' ? '新留言会出现在这里。' : current === 1 ? '第一条读者来信，留给你来写。' : '返回上一页看看。')));
    }
    if (current > 1 || hasMore) {
      const turn = async delta => {
        const data = await load(current + delta, filter);
        if (data) { title.focus({preventScroll:true}); section.scrollIntoView({block:'start'}); }
      };
      const prev = button('上一页', 'btn sm', () => turn(-1));
      const next = button('下一页', 'btn sm', () => turn(1));
      prev.disabled = current < 2; next.disabled = !hasMore;
      pager.append(prev, h('span', {}, '第 ' + current + ' 页'), next);
    }
  }
  async function load(n, f) {
    const request = ++generation;
    filter = f; tabs(); pager.replaceChildren();
    list.setAttribute('aria-busy', 'true');
    list.replaceChildren(h('p', { class: 'fb-panel fb-loading', role: 'status' }, '正在读取留言…'));
    try {
      const data = await req(listPath(n, f), null, f === 'pending' ? secret : '');
      if (!active() || request !== generation) return;
      validate(data); show(data); return data;
    } catch (err) {
      if (!active() || request !== generation) return;
      list.setAttribute('aria-busy', 'false');
      list.replaceChildren(h('div', { class: 'fb-panel fb-empty' }, h('h3', {}, '未能读取留言'), h('p', {}, safeError(err)),
        button('重新加载', 'btn sm', () => load(n, f), 'refresh-cw')));
    }
  }
  load(1, 'all');
  return () => {
    // 仅保存普通留言的短期内存草稿。管理凭据与回复从不进入路由状态、URL 或持久存储。
    const keep = text.value && text.value.length <= 4000 && nickname.value.length <= 100;
    navigationState.save(draftKey, keep ? { text:text.value, nickname:nickname.value, category:category.value, pending } : null, { token });
    disposed = true; generation++; secret = ''; pass.value = ''; replies.clear(); page.remove();
  };
}
