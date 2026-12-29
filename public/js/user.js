// 用户与设置页面：登录 / 个人中心 / 签到 / 收藏 / 阅读历史 / 评论历史 / 本地记录 / 设置
import { api, imgSrc, commentAvatarSrc, commentContentText, commentPageHasMore, navigationState } from './api.js';
import {
  h, toast, comicCard, infiniteList, installPullToRefresh, errorBox, loadingBox, installImageRetry,
  confirmDialog, promptDialog, pageTitle, openModal, libraryHeader, choiceButton, bookViewButton,
} from './ui.js';
import {
  setting, updateSetting, getLocalHistory, readingPosition, clearLocalHistory, removeLocalHistory,
} from './store.js';
import { toggleRow, PALETTES } from './advanced.js';
import { fmt, fmtTime } from './views.js';
import { icon } from './icons.js';
import { replaceCurrentRouteHash } from './navigation.js';
import { filterComics } from './content-filter.js';
import { chooseFolder, folderEntries } from './content-actions.js';

function isAbort(e) { return !!(e && e.name === 'AbortError'); }
function isInactive(ctx) {
  return !!(ctx && (ctx.signal?.aborted || (typeof ctx.isActive === 'function' && !ctx.isActive())));
}

// JM 的收藏/历史接口通常按 20 条一页，但部分线路会缺少 total，甚至在
// 到达末页后重复返回同一页。列表不能只依赖 total 或“本页有数据”判断，
// 否则无限列表会持续请求并追加相同卡片。
export const USER_LIST_PAGE_SIZE = 20;

function keyText(value) {
  if (Array.isArray(value)) return value.map(keyText).filter(Boolean).join(',');
  if (value && typeof value === 'object') {
    return keyText(value.name ?? value.title ?? value.slug);
  }
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return '';
  return String(value).trim();
}

function itemIdText(item) {
  if (!item || typeof item !== 'object') return '';
  return keyText(item.id) || keyText(item.aid) || keyText(item.AID);
}

function finiteNonNegative(value) {
  try {
    if (value === null || value === undefined || String(value).trim() === '') return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  } catch (_) {
    return null;
  }
}

/**
 * 返回收藏接口中的实时总数。
 *
 * 登录资料里的 album_favorites 是登录时的快照，收藏操作后可能仍然是旧值。
 * 收藏列表接口的 total 才是当前账号的数量；count 在部分版本只是页大小。
 * 不同 JM 线路会把数字编码成字符串，因此这里统一做有限、非负的数值解析。没有可靠总数时返回 null，
 * 调用方应继续显示资料快照而不是把资料页判定为加载失败。
 */
export function parseFavoriteCount(payload) {
  const data = payload && typeof payload === 'object' && !Array.isArray(payload.data)
    && payload.data && typeof payload.data === 'object' ? payload.data : payload;
  const list = Array.isArray(data?.list) ? data.list : null;
  const listLength = list?.length || 0;
  const firstNumber = (values) => {
    for (const value of values) {
      const number = finiteNonNegative(value);
      if (number !== null) return number;
    }
    return null;
  };

  // JM 的 total 是总收藏数；count 在不少版本中只是当前页大小（例如
  // total=87、count=20），所以必须先取 total，不能在候选值之间盲目取最大值。
  const total = firstNumber([data?.total, payload?.total]);
  if (total !== null) return Math.floor(Math.max(total, listLength));

  const exact = firstNumber([
    data?.album_favorites, data?.favorite_count,
    payload?.album_favorites, payload?.favorite_count,
  ]);
  if (exact !== null) return Math.floor(Math.max(exact, listLength));

  // 老线路可能完全不返回 total。第一页是短页时，列表长度就是准确总数；
  // 满页只能说明“至少一页”，不能把 count=20 误当成总收藏数。
  const sourceCount = finiteNonNegative(data?.source_count);
  if (sourceCount !== null && sourceCount < USER_LIST_PAGE_SIZE) return Math.floor(sourceCount);
  if (list && list.length < USER_LIST_PAGE_SIZE) return list.length;
  const count = firstNumber([data?.count, payload?.count]);
  if (count !== null && (!list || count !== USER_LIST_PAGE_SIZE)) {
    return Math.floor(Math.max(count, listLength));
  }
  return null;
}

/** 历史封面使用作品详情路由；续读是独立的章节链接。 */
export function localHistoryHref(item) {
  const aid = item && typeof item === 'object'
    ? (keyText(item.aid) || keyText(item.AID)) : '';
  return /^\d+$/.test(aid) ? `#/album/${aid}` : '';
}

/** 生成跨页稳定身份；优先使用 JM 号，异常响应才退化到封面/名称组合。 */
export function userListItemKey(item) {
  if (!item || typeof item !== 'object') {
    const value = keyText(item);
    return value ? `value:${value}` : '';
  }
  const id = itemIdText(item);
  if (id) return `id:${id}`;
  const parts = [
    item.name, item.title, item.image, item.cover, item.cover_url, item.coverUrl, item.author,
  ].map(keyText);
  if (parts.some(Boolean)) return `meta:${parts.join('\u001f').toLocaleLowerCase()}`;
  try {
    const raw = JSON.stringify(item);
    return raw && raw !== '{}' ? `raw:${raw.slice(0, 1024)}` : '';
  } catch (_) {
    return '';
  }
}

/** 对一页原始数据去重，并记录已见项；调用方可据 hasNew 检测重复末页。 */
export function dedupeUserListPage(items, seen = new Set()) {
  const unique = [];
  let hasNew = false;
  for (const item of Array.isArray(items) ? items : []) {
    const key = userListItemKey(item);
    // 没有任何可用身份时保留原项，避免误吞掉上游数据；正常 JM 列表都有 ID。
    if (!key) {
      unique.push(item);
      hasNew = true;
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
    hasNew = true;
  }
  return { items: unique, hasNew };
}

const HISTORY_TITLE_FIELDS = [
  'name', 'title', 'album_name', 'albumName', 'album_title', 'albumTitle',
  'comic_name', 'comicName', 'comic_title', 'comicTitle',
];
const HISTORY_AUTHOR_FIELDS = ['author', 'authors', 'artist', 'artists', 'creator', 'writer'];

function historyFieldText(item, fields) {
  if (!item || typeof item !== 'object') return '';
  for (const field of fields) {
    const value = keyText(item[field]);
    if (value) return value;
  }
  return '';
}

function historyAuthorKey(item) {
  return historyFieldText(item, HISTORY_AUTHOR_FIELDS)
    .normalize('NFKC')
    .replace(/[、，,／/|]+/gu, ',')
    .split(',')
    .map((value) => value.replace(/\s+/gu, ' ').trim().toLocaleLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');
}

function historyExplicitSeriesId(item) {
  if (!item || typeof item !== 'object') return '';
  const values = [
    item.series_id?.id, item.seriesId?.id, item.album_id?.id, item.albumId?.id,
    item.series?.id, item.series?.aid, item.album?.id, item.album?.aid,
    item.series_id?.aid, item.seriesId?.aid, item.album_id?.aid, item.albumId?.aid,
    item.series, item.album,
    item.series_id, item.seriesId, item.seriesID,
    item.album_id, item.albumId, item.albumID,
  ];
  for (const value of values) {
    let text = '';
    try {
      text = value && typeof value === 'object'
        ? (keyText(value.id) || keyText(value.aid) || keyText(value.ID) || keyText(value.AID))
        : keyText(value);
    } catch (_) {
      continue;
    }
    // 0 是 JM 在单话作品上使用的“无系列”占位值，不能把所有单话记录
    // 错误地归并到同一组。
    if (text && text !== '0' && text.toLocaleLowerCase() !== 'null') return text;
  }
  return '';
}

const HISTORY_CHAPTER_SUFFIX_RE = /(?:[\s\-—–_＿:：|·,，、]*[（(【\[]?\s*(?:第\s*(?:\d+|[零〇一二三四五六七八九十百千万两]+)\s*(?:话|話|章|回|卷|节|節|集|篇)|(?:chapter|chap|ch|episode|ep|vol|volume)\.?\s*\d+|\d+\s*(?:话|話|章|回|卷|节|節|集|篇))\s*[）)】\]]?)\s*$/iu;
const HISTORY_TRAILING_SEPARATOR_RE = /[\s\-—–_＿:：|·,，、]+$/u;

/** 去掉常见章节后缀，但保留作品本名和作者信息用于安全归并。 */
export function normalizeHistoryTitle(value) {
  let title = keyText(value).normalize('NFKC').replace(/\s+/gu, ' ').trim();
  if (!title) return '';
  // 某些线路会连续附加“第 1 章 · 第 2 话”之类标记，最多迭代几次，
  // 避免异常标题触发无界循环。
  for (let i = 0; i < 4; i++) {
    const next = title.replace(HISTORY_CHAPTER_SUFFIX_RE, '')
      .replace(HISTORY_TRAILING_SEPARATOR_RE, '').trim();
    if (next === title) break;
    title = next;
  }
  return title;
}

/**
 * 生成历史“作品”身份：显式系列/专辑 ID 最可靠；没有时才使用去章节后的
 * 标题和作者组合。不要单独按标题合并，以免同名不同作者的作品互相吞并。
 */
export function canonicalHistoryKey(item) {
  const explicit = historyExplicitSeriesId(item);
  if (explicit) return `series:${explicit}`;
  const title = normalizeHistoryTitle(historyFieldText(item, HISTORY_TITLE_FIELDS));
  const author = historyAuthorKey(item);
  if (title) return `title:${title.toLocaleLowerCase()}${author ? `\u001f${author}` : ''}`;
  const id = itemIdText(item);
  if (id) return `id:${id}`;
  return userListItemKey(item);
}

function historyItemIds(item) {
  const values = item && typeof item === 'object' && Array.isArray(item._historyIds)
    ? item._historyIds : [itemIdText(item)];
  return [...new Set(values.map(keyText).filter((id) => /^\d+$/.test(id)))];
}

/**
 * 将一页已按 ID 去重的历史条目归并为作品组。groups 用 Map 保存跨页状态；
 * 每个代表项的 _historyIds 会累积该作品下所有可删除的云端记录 ID。
 */
export function dedupeHistoryItems(items, groups = new Map()) {
  const state = groups instanceof Map ? groups : new Map();
  const unique = [];
  for (const raw of Array.isArray(items) ? items : []) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    // 没有任何稳定字段的异常对象不能共享同一个“unknown”键，否则会把
    // 多条异常记录吞掉；在当前页内用索引做最后的隔离。
    const key = canonicalHistoryKey(raw) || `unknown:${state.size}:${unique.length}`;
    let representative = state.get(key);
    const ids = [itemIdText(raw)].filter(id => /^\d{1,12}$/.test(id));
    if (representative) {
      const merged = new Set(historyItemIds(representative));
      ids.forEach((id) => merged.add(id));
      representative._historyIds = [...merged];
      continue;
    }
    representative = { ...raw, _historyKey: key, _historyIds: ids };
    state.set(key, representative);
    unique.push(representative);
  }
  return { items: unique, groups: state };
}

/** 统一收藏/历史分页边界；repeated 用于拦截上游循环返回的同一页。 */
export function userListPageHasMore({
  total, page, sourceCount, pageSize = USER_LIST_PAGE_SIZE, repeated = false,
} = {}) {
  if (repeated) return false;
  const currentPage = Math.max(1, Number(page) || 1);
  const size = Math.max(1, Number(pageSize) || USER_LIST_PAGE_SIZE);
  const count = finiteNonNegative(sourceCount);
  // 空页或短页已经是可靠的末页信号，即使上游返回了错误的 total 也停止。
  if (count === 0 || (count !== null && count < size)) return false;
  const knownTotal = finiteNonNegative(total);
  if (knownTotal !== null && knownTotal > 0) return knownTotal > currentPage * size;
  return count !== null && count >= size;
}

function sourcePageMarker(data, items) {
  const supplied = keyText(data?.source_page_key);
  if (supplied) return `server:${supplied}`;
  const keys = (Array.isArray(items) ? items : []).map(userListItemKey).filter(Boolean);
  return keys.length ? `items:${keys.join('|')}` : '';
}

function rememberSourcePage(marker, seenPages) {
  if (!marker) return false;
  const repeated = seenPages.has(marker);
  seenPages.add(marker);
  return repeated;
}

/* ============================== 我的 / 登录 ============================== */

export function userView(root, ctx) {
  const page = h('div', { class: 'page user-page' });
  const content = h('div', { class: 'account-content' });
  page.append(content);
  root.append(page);
  let destroyed = false;
  let loadSeq = 0;
  let loadController = null;
  let favoriteController = null;

  const cancelFavoriteRefresh = () => {
    favoriteController?.abort();
    favoriteController = null;
  };

  const refreshFavoriteCount = async (profile, seq) => {
    const controller = new AbortController();
    cancelFavoriteRefresh();
    favoriteController = controller;
    try {
      const result = await api.favorites('mr', 1, 0, controller.signal);
      const count = parseFavoriteCount(result);
      if (count === null || destroyed || isInactive(ctx) || controller.signal.aborted || seq !== loadSeq) return;
      profile?.updateFavoriteCount?.(count);
    } catch (_) {
      // 收藏列表只是资料页的补充校准；网络/上游失败时保留登录资料快照，
      // 不能让个人页从可用状态退化成错误页。
      /* 保留资料页已经渲染的快照 */
    } finally {
      if (favoriteController === controller) favoriteController = null;
    }
  };

  const load = async () => {
    const seq = ++loadSeq;
    loadController?.abort();
    cancelFavoriteRefresh();
    const controller = new AbortController();
    loadController = controller;
    content.replaceChildren(profileSkeleton());
    try {
      const me = (await api.me(controller.signal)).user;
      if (destroyed || isInactive(ctx) || controller.signal.aborted || seq !== loadSeq) return;
      if (!me) renderLogin(content, ctx, load);
      else {
        const profile = renderProfile(content, me, ctx, load, cancelFavoriteRefresh);
        // 先用 /api/me 的资料快照快速绘制页面，再在后台用第一页收藏数据
        // 校准容量。这样慢线路不会阻塞个人页，也不会覆盖其它资料字段。
        void refreshFavoriteCount(profile, seq);
      }
    } catch (e) {
      if (destroyed || isInactive(ctx) || controller.signal.aborted || isAbort(e) || seq !== loadSeq) return;
      if (e.status === 401 && !e.needAuth) renderLogin(content, ctx, load, true);
      else content.replaceChildren(errorBox('暂时无法读取账号信息', load), guestLinks(e));
    } finally {
      if (loadController === controller) loadController = null;
    }
  };

  const changing = () => content.querySelector('.login-panel button:disabled, .profile-exit:disabled');
  const unsubscribe = navigationState.subscribe(reason => {
    if (destroyed || isInactive(ctx) || changing()) return;
    if (reason === 'unauthorized') {
      // 后台容量校准也可能首先发现会话过期，不能继续展示上一账号。
      if (content.querySelector('.profile-exit')) {
        loadSeq++;
        cancelFavoriteRefresh();
        renderLogin(content, ctx, load, true);
      }
    } else if (['auth', 'source', 'host', 'all'].includes(reason)) load();
  });
  const removePullRefresh = installPullToRefresh(page, () => changing() ? null : load());
  load();
  return () => {
    if (destroyed) return;
    destroyed = true;
    unsubscribe();
    loadSeq++;
    loadController?.abort();
    loadController = null;
    cancelFavoriteRefresh();
    removePullRefresh();
  };
}

function profileSkeleton() {
  return h('div', { class: 'profile-card', role: 'status', 'aria-label': '正在加载用户信息' },
    h('div', { class: 'profile-head' },
      h('div', { class: 'avatar skeleton-block', 'aria-hidden': 'true' }),
      h('div', { class: 'profile-detail' }, h('div', { class: 'skeleton-line short' }), h('div', { class: 'skeleton-line wide' }))),
    h('div', { class: 'skeleton-block profile-placeholder', 'aria-hidden': 'true' }));
}

function guestLinks(error) {
  const restricted = error?.status === 401 || error?.status === 403;
  return h('nav', { class: 'menu-list guest-feedback-entry', 'aria-label': '访客入口' },
    !restricted && menuItem('history', '本机历史', '#/local-history'),
    !restricted && menuItem('download', '离线阅读', '#/downloads'),
    menuItem('message-square', '反馈留言', '#/feedback'),
    !restricted && menuItem('chart', '站点统计与人气', '#/analytics'));
}

function renderLogin(page, ctx, reload, expired = false) {
  const username = h('input', { id: 'jm-login-name', class: 'input', name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' });
  const password = h('input', { id: 'jm-login-password', class: 'input', type: 'password', autocomplete: 'current-password' });
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, '登 录');

  const form = h('form', {
    class: 'card login-panel', 'aria-labelledby': 'login-title',
    onsubmit: async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      if (!username.value.trim() || !password.value) {
        (!username.value.trim() ? username : password).focus();
        return toast('请输入用户名和密码');
      }
      submit.disabled = true;
      submit.textContent = '登录中…';
      try {
        await api.login(username.value.trim(), password.value);
        if (isInactive(ctx)) return;
        toast('登录成功');
        await reload();
      } catch (err) {
        if (!isInactive(ctx) && !isAbort(err)) toast(err.message);
      } finally {
        if (!isInactive(ctx) && submit.isConnected) {
          submit.disabled = false;
          submit.textContent = '登 录';
        }
      }
    },
  },
    h('h1', { id: 'login-title' }, '登录 JM 账号'),
    expired ? h('p', { class: 'account-expired', role: 'status' }, '账号登录已过期，请重新登录。') : null,
    h('div', { class: 'field' }, h('label', { for: username.id }, '用户名'), username),
    h('div', { class: 'field' }, h('label', { for: password.id }, '密码'), password),
    submit,
    h('p', { style: 'font-size:12px;color:var(--text-2);text-align:center;margin-top:14px' },
      '登录后可使用收藏、评论和签到'),
  );

  page.replaceChildren(form, guestLinks());
}

function renderProfile(page, me, ctx, reload, beforeReplace) {
  // 上游 photo 多为裸文件名（如 nopic-Male.gif?v=0），须补齐到 /media/users/。
  const avatarSrc = commentAvatarSrc(me.photo);
  const avatarFallback = Array.from(String(me.username || '友'))[0];
  const avatar = h('div', { class: 'avatar' }, avatarFallback);
  if (avatarSrc) {
    const image = h('img', { src: avatarSrc, alt: '', onerror: () => avatar.replaceChildren(avatarFallback) });
    avatar.replaceChildren(image);
  }
  const exp = Number(me.exp) || 0;
  const next = Number(me.nextLevelExp) || 0;
  const pct = Math.max(0, Math.min(100, Math.round(Number(me.expPercent) || (next ? exp / next * 100 : 0))));
  const initialFavoriteCount = finiteNonNegative(me.album_favorites);
  const favoriteMax = finiteNonNegative(me.album_favorites_max);
  const capacityLabel = (count) => {
    const used = count === null ? '—' : Math.floor(count);
    return favoriteMax > 0 ? `${used}/${Math.floor(favoriteMax)}` : String(used);
  };
  const favoriteCapacity = h('span', { class: 'profile-capacity' }, capacityLabel(initialFavoriteCount));
  const shortcut = (glyph, name, href) => h('a', { href }, icon(glyph, 21), name);
  page.replaceChildren(
    h('section', { class: 'profile-card', 'aria-label': '账号信息' },
      h('div', { class: 'profile-head' },
        avatar,
        h('div', { class: 'profile-detail' },
          h('h1', { class: 'name' }, me.username || '用户 ' + (me.uid || '')),
          h('div', { class: 'sub' }, [me.level_name, me.level && 'Lv.' + me.level].filter(Boolean).join(' '),
            me.coin != null ? h('span', { class: 'ico-t' }, icon('coins', 14), ' ' + me.coin + ' 金币') : null),
          next > 0 ? h('div', { class: 'exp-bar' }, h('i', { style: { width: pct + '%' } })) : null,
          me.exp != null ? h('div', { class: 'sub' }, '经验 ' + exp + (next ? ' / ' + next : '')) : null),
        h('a', { class: 'btn primary daily-link', href: '#/signin' }, icon('calendar-days', 16), '签到'))),
    h('nav', { class: 'profile-shortcuts', 'aria-label': '书架快捷入口' },
      shortcut('refresh-cw', '收藏更新', '#/favorites?o=mp&folder=0'),
      shortcut('history', '本机历史', '#/local-history'),
      shortcut('cloud', '账号历史', '#/watch-history'),
      shortcut('download', '离线阅读', '#/downloads')),
    h('nav', { class: 'menu-list', 'aria-label': '我的账号' },
      menuItem('star', '我的收藏', '#/favorites', favoriteCapacity),
      menuItem('message-square', '我的评论', '#/my-comments'),
      setting.showAiEntry ? menuItem('sparkles', 'AI 对话', '#/ai') : null),
    h('nav', { class: 'menu-list', 'aria-label': '站点与帮助' },
      menuItem('chart', '站点统计与人气', '#/analytics'),
      menuItem('edit-3', '反馈留言', '#/feedback')),
    h('button', {
      class: 'btn block profile-exit', type: 'button',
      onclick: async (event) => {
        const btn = event.currentTarget;
        if (!await confirmDialog({ title: '退出 JM 账号？', trigger: btn, confirmText: '退出登录',
          message: '不会删除本机阅读记录、离线作品，也不会关闭应用锁。' }) || !btn.isConnected || isInactive(ctx)) return;
        btn.disabled = true;
        btn.textContent = '退出中…';
        try {
          await api.logout();
          if (isInactive(ctx)) return;
          toast('已退出登录');
          beforeReplace?.();
          renderLogin(page, ctx, reload);
        } catch (e) {
          if (!isInactive(ctx) && !isAbort(e)) toast(e.message);
        } finally {
          if (!isInactive(ctx) && btn.isConnected) {
            btn.disabled = false;
            btn.textContent = '退出登录';
          }
        }
      },
    }, '退出登录'),
  );

  return {
    updateFavoriteCount: (count) => {
      const normalized = finiteNonNegative(count);
      if (normalized === null || favoriteCapacity.isConnected === false) return;
      favoriteCapacity.textContent = capacityLabel(normalized);
    },
  };
}

function menuItem(ic, label, href, value) {
  return h('a', { href }, icon(ic, 19),
    h('span', { class: 'menu-name' }, label), value || null, icon('chevron-right', 16));
}

/* ============================== 签到 ============================== */

function accountRequired(expired = false) {
  return h('div', { class: 'empty' },
    h('p', null, expired ? '账号登录已过期' : '请先登录 JM 账号'),
    h('a', { class: 'btn primary', href: '#/user' }, '前往登录'));
}

function signedRecord(record) {
  if (!record || typeof record !== 'object') return false;
  const value = record.signed;
  return value === true || value === 1 || value === '1' || String(value).toLowerCase() === 'true';
}

function localDayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function recordDayKey(value, fallbackYear) {
  const raw = String(value || '').trim().replaceAll('/', '-');
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(raw);
  if (!match) match = /^(\d{1,2})-(\d{1,2})$/.exec(raw);
  if (!match) return '';
  if (match.length === 4) {
    const [, year, month, day] = match;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return `${fallbackYear}-${String(match[1]).padStart(2, '0')}-${String(match[2]).padStart(2, '0')}`;
}

function previousDayKey(key) {
  const date = new Date(`${key}T12:00:00`);
  if (Number.isNaN(date.getTime())) return '';
  date.setDate(date.getDate() - 1);
  return localDayKey(date);
}

function signinStreak(records, todayKey, fallbackIndex) {
  const dated = new Map();
  const year = Number(todayKey.slice(0, 4));
  records.forEach((record) => {
    const key = recordDayKey(record.date, year);
    if (key) dated.set(key, record);
  });
  if (dated.size) {
    let count = 0;
    let key = todayKey;
    while (signedRecord(dated.get(key))) {
      count++;
      key = previousDayKey(key);
    }
    return count;
  }
  let index = Number.isInteger(fallbackIndex) ? fallbackIndex : -1;
  if (index < 0 || !signedRecord(records[index])) return 0;
  let count = 0;
  while (index >= 0 && signedRecord(records[index])) { count++; index--; }
  return count;
}

export function signinView(root, ctx) {
  const page = h('div', { class: 'page signin-page settings-page' });
  const content = h('div');
  page.append(content);
  root.append(page);
  let refreshSeq = 0;
  let destroyed = false;
  let loadController = null;

  async function load() {
    const seq = ++refreshSeq;
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    content.replaceChildren(signinSkeleton());
    let me;
    try {
      me = (await api.me(controller.signal)).user;
      if (destroyed || isInactive(ctx) || controller.signal.aborted || seq !== refreshSeq) return;
    } catch (e) {
      if (loadController === controller) loadController = null;
      if (destroyed || isInactive(ctx) || controller.signal.aborted || isAbort(e) || seq !== refreshSeq) return;
      content.replaceChildren(e.status === 401 ? accountRequired(true) : errorBox(e.message, load));
      return;
    }
    if (!me) {
      if (loadController === controller) loadController = null;
      content.replaceChildren(accountRequired());
      return;
    }

    let data;
    try {
      const response = await api.daily(me.uid, controller.signal);
      if (!response || !response.data || typeof response.data !== 'object' || Array.isArray(response.data)) {
        throw new Error('签到数据格式异常');
      }
      data = response.data;
      if (destroyed || isInactive(ctx) || controller.signal.aborted || seq !== refreshSeq) return;
    } catch (e) {
      if (destroyed || isInactive(ctx) || controller.signal.aborted || isAbort(e) || seq !== refreshSeq) return;
      content.replaceChildren(e.status === 401 ? accountRequired(true) : errorBox(e.message, load));
      return;
    } finally {
      if (loadController === controller) loadController = null;
    }

    const flat = (Array.isArray(data.record) ? data.record : []).flat()
      .filter((item) => item && typeof item === 'object' && !Array.isArray(item));
    const now = new Date();
    const todayKey = localDayKey(now);
    const fallbackIndex = now.getDate() - 1;
    // 上游记录不一定从当月 1 号开始，不能直接用 getDate() 作为数组下标。
    // 优先按日期匹配，旧接口未返回日期时再保留原有的下标兼容逻辑。
    const datedToday = flat.find((item) => recordDayKey(item.date, now.getFullYear()) === todayKey);
    const fallbackToday = flat[fallbackIndex];
    const hasRecognizedDates = flat.some((item) => recordDayKey(item.date, now.getFullYear()));
    const todayRecord = datedToday || (!hasRecognizedDates ? fallbackToday : null);
    const isTodaySigned = signedRecord(todayRecord);
    const streakDays = signinStreak(flat, isTodaySigned ? todayKey : previousDayKey(todayKey), fallbackIndex - (isTodaySigned ? 0 : 1));
    const canCheckIn = !isTodaySigned && data.daily_id != null && String(data.daily_id) !== '';
    const grid = h('div', { class: 'sign-grid' });
    flat.forEach((d, i) => {
      const signed = signedRecord(d);
      const isToday = d === todayRecord;
      const key = recordDayKey(d.date, now.getFullYear());
      const day = key ? Number(key.slice(-2)) : i + 1;
      grid.append(h('div', {
        class: 'd' + (signed ? ' signed' : '') + (d.bonus ? ' bonus' : '') + (isToday ? ' today' : ''),
        'aria-label': `${d.date || `第${i + 1}天`}${signed ? '，已签到' : '，未签到'}${isToday ? '，今天' : ''}`,
      },
        h('b', null, String(day)),
        h('span', null, signed ? icon('check', 14) : isToday ? '今天' : d.bonus ? '奖励' : ''),
      ));
    });

    const result = h('div', { role: 'status', class: 'signin-result' });
    const btn = h('button', {
      class: 'btn primary block', type: 'button', disabled: !canCheckIn,
      onclick: async () => {
        if (!canCheckIn || btn.disabled) return;
        btn.disabled = true;
        btn.textContent = '签到中…';
        try {
          const res = await api.dailyCheck(me.uid, data.daily_id);
          if (destroyed || isInactive(ctx) || seq !== refreshSeq) return;
          toast((res.data && res.data.msg) || '已提交签到');
          await load();
        } catch (e) {
          if (destroyed || isInactive(ctx) || seq !== refreshSeq || isAbort(e)) return;
          if (e.status === 401) { content.replaceChildren(accountRequired(true)); return; }
          btn.textContent = '签到结果未确认';
          result.replaceChildren(h('p', null, '请先核对今天的签到状态。'),
            h('button', { class: 'btn', type: 'button', onclick: load }, '刷新状态'));
        }
      },
    }, isTodaySigned ? '今日已签到' : canCheckIn ? '立即签到' : '签到暂不可用');

    content.replaceChildren(
      pageTitle('每日签到'),
      h('div', { class: 'card', style: 'padding:16px' },
        h('div', { class: 'signin-summary' },
          h('div', { class: `signin-status${isTodaySigned ? ' done' : canCheckIn ? ' ready' : ' unavailable'}` },
            h('span', { class: 'signin-status-dot', 'aria-hidden': 'true' }),
            h('div', null,
              h('b', null, isTodaySigned ? '今天已签到' : canCheckIn ? '今天还未签到' : '今天暂时无法签到'),
              h('span', null, data.event_name || '每日签到活动'))),
          h('div', { class: 'signin-streak' },
            h('b', null, String(streakDays)), h('span', null, isTodaySigned ? '连续天数' : '昨日连签'))),
        btn, result,
        data.three_days_coin != null ? h('div', { class: 'signin-reward' }, `连续 3 天可获得 ${data.three_days_coin} 金币`) : null,
        grid,
      ),
    );
  }

  const unsubscribe = navigationState.subscribe(reason => {
    if (destroyed || isInactive(ctx)) return;
    if (reason === 'unauthorized') {
      refreshSeq++;
      loadController?.abort();
      content.replaceChildren(accountRequired(true));
    } else if (['auth', 'source', 'host', 'all'].includes(reason)) load();
  });
  const removePullRefresh = installPullToRefresh(page, load);
  load();
  return () => {
    if (destroyed) return;
    destroyed = true;
    unsubscribe();
    refreshSeq++;
    loadController?.abort();
    loadController = null;
    removePullRefresh();
  };
}

function signinSkeleton() {
  const days = Array.from({ length: 35 }, () => h('div', {
    class: 'd skeleton-block', 'aria-hidden': 'true',
  }));
  return h('div', { role: 'status', 'aria-label': '正在加载签到信息' },
    h('div', { class: 'list-head' }, h('div', { class: 'skeleton-line wide', style: 'width:110px;height:18px' })),
    h('div', { class: 'card', style: 'padding:16px' },
      h('div', { class: 'skeleton-line wide' }),
      h('div', { class: 'sign-grid' }, days),
      h('div', { class: 'skeleton-block', style: 'height:42px;border-radius:10px' })));
}

/* ============================== 收藏 ============================== */

const FAV_ORDERS = [['mr', '收藏时间'], ['mp', '更新时间']];

export function favoritesView(root, params, ctx) {
  const requestedOrder = params.get('o') ?? setting.favoriteOrder;
  const o = FAV_ORDERS.some(([value]) => value === requestedOrder) ? requestedOrder : 'mr';
  const requestedFolder = String(params.get('folder') ?? params.get('folder_id') ?? setting.favoriteFolder ?? '0');
  const folderId = /^\d{1,20}$/.test(requestedFolder) ? requestedFolder : '0';
  if (setting.favoriteOrder !== o || setting.favoriteFolder !== folderId) {
    try { updateSetting({ favoriteOrder: o, favoriteFolder: folderId }); } catch (_) { /* 偏好存储失败不阻断列表 */ }
  }
  // 默认入口只补全当前 URL；让返回键带回确切排序/分组，不额外堆积历史。
  const canonicalParams = new URLSearchParams(params);
  canonicalParams.set('o', o);
  canonicalParams.set('folder', folderId);
  canonicalParams.delete('folder_id');
  if (typeof history !== 'undefined') replaceCurrentRouteHash('#/favorites?' + canonicalParams);
  const cacheKey = navigationState.key(o, folderId);
  const stateKey = `favorite-state:${cacheKey}:${ctx?.entryId ?? 'default'}`;
  const cached = navigationState.get(cacheKey);
  const savedState = ctx?.restoreScroll ? navigationState.get(stateKey)?.value : null;
  let cacheToken = navigationState.token();
  let cacheRevision = cached?.revision;
  let rawPages = Array.isArray(cached?.value?.pages) ? cached.value.pages : [];
  let fetchedAt = cached?.timestamp || Date.now();
  let destroyed = false;
  let hasUpdates = false;
  let visibleCount = 0;
  let backgroundController = new AbortController();
  const inactive = () => destroyed || isInactive(ctx);
  const cancelBackground = () => backgroundController.abort();
  ctx?.signal?.addEventListener('abort', cancelBackground, { once: true });
  const page = h('div', { class: 'page collect-page' });
  const progress = new Map();
  if (!setting.hideRecent) {
    for (const rec of getLocalHistory()) {
      if (rec.aid && !progress.has(String(rec.aid))) progress.set(String(rec.aid), rec);
    }
  }
  let batch = null;
  let loadingAll = null;
  let paused = false;
  let selectionStale = false;
  let filtering = false;
  let emptySourcePage = false;
  let allLoaded = false;
  const updateNotice = h('button', {
    class: 'btn block navigation-update', type: 'button', hidden: true, 'aria-live': 'polite',
    onclick: () => { if (ctx?.refresh) ctx.refresh(); else list?.refresh(); },
  }, '收藏有更新，点击刷新');
  const scopeText = h('span', null, '正在确认收藏同步状态…');
  const scopeHint = h('div', { class: 'favorite-sync hint' }, icon('cloud', 14), scopeText);
  const folderWrap = h('nav', { class: 'favorite-folders', 'aria-label': '收藏夹' });
  const localSearch = h('input', {
    class: 'favorite-search-input', type: 'search', placeholder: '搜索名称、作者或标签',
    'aria-label': '搜索收藏',
  });
  const clearSearch = h('button', {
    class: 'favorite-search-clear', type: 'button', 'aria-label': '清除搜索', hidden: true,
    onclick: () => { localSearch.value = ''; clearSearch.hidden = true; filterCards(); localSearch.focus(); },
  }, icon('x', 15));
  const searchBox = h('div', { class: 'favorite-search' }, icon('search', 17), localSearch, clearSearch);
  const filterPanel = h('section', { class: 'favorite-filter-panel', hidden: true, 'aria-label': '高级筛选' });
  const filterToggle = h('button', {
    class: 'icon-btn favorite-filter-toggle', type: 'button', 'aria-expanded': 'false', 'aria-label': '筛选收藏',
    onclick: () => {
      const expanded = filterToggle.getAttribute('aria-expanded') !== 'true';
      filterToggle.setAttribute('aria-expanded', String(expanded));
      filterPanel.hidden = !expanded;
      filterToggle.classList.toggle('active', expanded);
      if (expanded) { toggleSearch(true); renderFacets(); }
      else if (loadingAll) {
        loadingAll = null;
        paused = true;
        saveSnapshot();
        list.resume();
      }
    },
  }, icon('sliders', 18));
  const manageBar = h('div', { class: 'favorite-folder-actions' });
  const selectionBar = h('div', { class: 'favorite-selection-bar', role: 'status', 'aria-live': 'polite', hidden: true });
  const libraryMeta = h('span', { class: 'favorite-library-meta' }, '正在加载收藏…');
  const filterEmpty = h('div', { class: 'favorite-filter-empty', hidden: true },
    icon('search', 24), h('strong', null, '没有匹配的收藏'), h('span', null, '换个关键词或重置筛选条件试试'));
  const selected = new Set();
  const cards = new Map();
  const selectedTags = new Set();
  const selectedAuthors = new Set();
  const tagCounts = new Map();
  const authorCounts = new Map();
  let filterLogic = 'and';
  let list;
  let facetRenderQueued = false;
  let folders = [['0', '全部']];
  let sessionFolderIds = new Set();
  const seenFavoriteItems = new Set();
  const seenFavoritePages = new Set();
  if (savedState) {
    localSearch.value = savedState.query || '';
    (savedState.tags || []).forEach((value) => selectedTags.add(value));
    (savedState.authors || []).forEach((value) => selectedAuthors.add(value));
    filterLogic = savedState.logic === 'or' ? 'or' : 'and';
    filterPanel.hidden = !savedState.expanded;
    filterToggle.setAttribute('aria-expanded', String(!!savedState.expanded));
    filterToggle.classList.toggle('active', !!savedState.expanded);
  }

  let managing = false;
  const headerTitle = h('h1', { 'aria-live': 'polite' }, '书架');
  const mode = h('button', {
    class: 'favorite-manage tool-action', type: 'button', 'aria-pressed': 'false', disabled: true,
    onclick: () => setManaging(!managing),
  }, '管理');
  const searchToggle = h('button', {
    class: 'favorite-search-toggle icon-btn', type: 'button', 'aria-label': '查找收藏',
    onclick: () => {
      if (managing) return;
      toggleSearch(searchBox.hidden);
      if (!searchBox.hidden) localSearch.focus();
    },
  }, icon('search', 20));
  const libraryNav = libraryHeader(page, ctx, 'favorites', {
    title: headerTitle, actions: h('div', { class: 'library-actions' }, searchToggle, mode),
  });

  const layout = bookViewButton(page, 'favorites');
  const orderSwitch = choiceButton('收藏排序', FAV_ORDERS, o, {
    className: 'favorite-order', href: key => '#/favorites?o=' + key + '&folder=' + encodeURIComponent(folderId),
  });
  const folderTitle = h('span', null, '全部');
  const folderPanel = h('div', { class: 'favorite-folder-panel' }, folderWrap, scopeHint, manageBar);
  const folderStore = h('div', { hidden: true }, folderPanel);
  let folderDialog;
  const folderButton = h('button', {
    class: 'tool-action favorite-folder-button', type: 'button', 'aria-haspopup': 'dialog',
    onclick: () => {
      if (managing || inactive() || folderDialog) return;
      folderDialog = openModal({
        title: '收藏夹', body: folderPanel, className: 'choice-sheet', trigger: folderButton,
        onClose: () => { folderDialog = null; folderStore.append(folderPanel); },
      });
    },
  }, icon('folder', 17), folderTitle, icon('chevron-down', 14));
  const selectVisible = h('button', {
    class: 'favorite-select-visible tool-action', type: 'button',
    onclick: () => {
      if (batch || !managing || selectionStale) return;
      const visible = [...cards.values()].filter(card => !card.hidden && card.dataset.favoriteId);
      const shouldSelect = visible.some(card => !selected.has(card.dataset.favoriteId));
      visible.forEach(card => {
        if (shouldSelect) selected.add(card.dataset.favoriteId); else selected.delete(card.dataset.favoriteId);
      });
      updateSelectionBar();
    },
  }, '选择当前');
  const toolbar = h('div', { class: 'tool-line favorite-toolbar' },
    folderButton, orderSwitch, filterToggle, layout);
  const details = h('div', { class: 'favorite-details' }, searchBox, libraryMeta, filterPanel);
  page.append(toolbar, folderStore, details, selectionBar, filterEmpty, updateNotice);
  root.append(page);
  toggleSearch(!!savedState?.searchOpen || !!localSearch.value || !filterPanel.hidden);

  function toggleSearch(show) {
    searchBox.hidden = !show;
    if (!show) {
      filterPanel.hidden = true;
      filterToggle.setAttribute('aria-expanded', 'false');
      if (loadingAll) {
        loadingAll = null;
        paused = true;
        saveSnapshot();
        list?.resume();
      }
    }
    searchToggle.setAttribute('aria-expanded', String(show));
    searchToggle.setAttribute('aria-label', show ? '收起查找' : '查找收藏');
    searchToggle.replaceChildren(icon(show ? 'x' : 'search', 20));
    libraryMeta.hidden = !show && !localSearch.value && !selectedTags.size && !selectedAuthors.size;
    filterToggle.classList.toggle('active', !filterPanel.hidden || !!selectedTags.size || !!selectedAuthors.size);
    if (localSearch.value || selectedTags.size || selectedAuthors.size) filterCards();
  }

  function setManaging(on) {
    if (batch || (on && (selectionStale || !cards.size))) return;
    if (on && loadingAll) {
      loadingAll = null;
      paused = true;
      saveSnapshot();
      renderFacets();
    }
    managing = on;
    selected.clear();
    page.classList.toggle('is-managing', on);
    document.body.classList.toggle('managing-collection', on);
    mode.setAttribute('aria-pressed', String(on));
    mode.textContent = on ? '完成' : '管理';
    searchToggle.hidden = on;
    details.inert = on;
    for (const button of [folderButton, orderSwitch, filterToggle, layout]) button.disabled = on;
    for (const card of cards.values()) card.querySelector('a').inert = on;
    updateSelectionBar();
    list?.resume();
  }
  const onEscape = event => {
    if (event.defaultPrevented || event.key !== 'Escape' || event.isComposing || event.keyCode === 229
        || document.body.classList.contains('modal-open') || inactive()) return;
    if (managing && !batch) {
      setManaging(false);
      mode.focus({ preventScroll: true });
    } else if (!managing && !searchBox.hidden && !localSearch.value) {
      toggleSearch(false);
      searchToggle.focus({ preventScroll: true });
    }
  };
  window.addEventListener('keydown', onEscape);

  function refreshRoute(nextFolder = folderId) {
    location.hash = `#/favorites?o=${encodeURIComponent(o)}&folder=${encodeURIComponent(nextFolder)}&_r=${Date.now()}`;
  }

  function renderFolders() {
    folderWrap.replaceChildren(...folders.map(([id, name]) => h('a', {
      class: 'choice-row',
      onclick: e => { if (!e.button && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) folderDialog?.close(); },
      href: `#/favorites?o=${encodeURIComponent(o)}&folder=${encodeURIComponent(id)}`,
      'aria-current': String(id) === String(folderId) ? 'page' : null,
    }, sessionFolderIds.has(String(id)) ? `${name}（本会话）` : name)));
    const currentName = folders.find(([id]) => id === String(folderId))?.[1] || '收藏夹';
    folderTitle.textContent = currentName;
    folderButton.title = currentName + ' · ' + scopeText.textContent;
    folderButton.setAttribute('aria-label', '收藏夹：' + folderButton.title);
    folderButton.classList.toggle('session-folder', sessionFolderIds.has(folderId));
    const create = h('button', {
      class: 'favorite-folder-action primary', type: 'button', 'aria-label': '新建收藏夹', title: '新建收藏夹',
      onclick: async () => {
        folderDialog?.close();
        const name = await promptDialog({
          title: '新建收藏夹',
          placeholder: '输入收藏夹名称',
          confirmText: '创建',
        });
        if (inactive() || !name?.trim()) return;
        try {
          const result = await api.favoriteFolder('add', '0', name.trim(), '');
          if (inactive()) return;
          toast(result?.scope === 'cloud' ? '云端收藏夹已创建' : '收藏夹已创建（仅本会话）');
          refreshRoute('0');
        } catch (e) { if (!isAbort(e)) toast(e.message); }
      },
    }, icon('folder-plus', 16), h('span', null, '新建'));
    const rename = h('button', {
      class: 'favorite-folder-action', type: 'button', disabled: folderId === '0', 'aria-label': '重命名收藏夹', title: '重命名收藏夹',
      onclick: async () => {
        folderDialog?.close();
        const name = await promptDialog({
          title: '重命名收藏夹',
          initialValue: currentName,
          placeholder: '输入新的收藏夹名称',
          confirmText: '保存',
        });
        if (inactive() || !name?.trim() || name.trim() === currentName) return;
        try {
          const result = await api.favoriteFolder('edit', folderId, name.trim(), '');
          if (inactive()) return;
          toast(result?.scope === 'cloud' ? '云端收藏夹已重命名' : '收藏夹已重命名（仅本会话）');
          refreshRoute();
        } catch (e) { if (!isAbort(e)) toast(e.message); }
      },
    }, icon('edit-3', 15), '改名');
    const remove = h('button', {
      class: 'favorite-folder-action danger', type: 'button', disabled: folderId === '0', 'aria-label': '删除收藏夹', title: '删除收藏夹',
      onclick: async () => {
        folderDialog?.close();
        const ok = await confirmDialog({
          title: `删除“${currentName}”？`,
          message: '收藏夹内的漫画不会从总收藏中移除。',
          confirmText: '删除收藏夹',
          danger: true,
        });
        if (!ok || inactive()) return;
        try {
          const result = await api.favoriteFolder('del', folderId, '', '');
          if (inactive()) return;
          toast(result?.scope === 'cloud' ? '云端收藏夹已删除' : '收藏夹已删除（仅本会话）');
          refreshRoute('0');
        } catch (e) { if (!isAbort(e)) toast(e.message); }
      },
    }, icon('trash-2', 15), '删除');
    manageBar.replaceChildren(create, rename, remove);
  }


  // 收藏接口是切换而非幂等删除。锁定确认过的 ID；离页、身份变化或结果不明时
  // 不再发下一项，也不重放当前请求。已经发出的写操作仍等它完成。
  async function runBatch(target = null) {
    if (!managing || batch || selectionStale || inactive() || !selected.size) return;
    const ids = [...selected];
    const task = { stop: false };
    batch = task;
    mode.disabled = true;
    loadingAll = null;
    backgroundController.abort();
    const progress = h('span', { class: 'favorite-selection-count' }, `0 / ${ids.length}`);
    const stop = h('button', { class: 'btn', type: 'button', onclick: () => {
      task.stop = true;
      stop.disabled = true;
      stop.textContent = '正在停止…';
    } }, '停止');
    selectionBar.replaceChildren(progress, stop);
    const controls = [selectVisible, ...page.querySelectorAll('input[data-select]')];
    for (const control of controls) if (control && !control.disabled) {
      control.disabled = true;
      control.dataset.batchDisabled = '1';
    }
    const done = [];
    let cloud = 0;
    let uncertain = false;
    try {
      for (const id of ids) {
        if (task.stop || inactive()) break;
        const result = target ? await api.favoriteFolder('move', target[0], '', id) : await api.favorite(id);
        if (inactive()) return;
        if (!target && result?.data?.is_favorite === true) {
          uncertain = true;
          break;
        }
        if (result?.scope === 'cloud') cloud++;
        done.push(id);
        progress.textContent = `${target ? '移动' : '取消收藏'} · ${done.length} / ${ids.length}`;
      }
    } catch (_) {
      uncertain = true;
    } finally {
      batch = null;
    }
    if (inactive()) return;
    for (const control of controls) if (control?.dataset.batchDisabled) {
      control.disabled = false;
      delete control.dataset.batchDisabled;
    }
    if (!target || folderId !== '0') done.forEach(dropFavoriteCard);
    for (const id of done) selected.delete(id);
    if (uncertain) {
      // 切换操作可能已在上游生效，必须重新读取列表才能再次操作。
      selectionStale = true;
      updateNotice.textContent = '操作结果未确认，刷新核对';
      selected.clear();
      for (const control of controls) if (control) control.disabled = true;
    }
    cacheToken = navigationState.token();
    cacheRevision = undefined;
    // 取消收藏可能移动上游分页边界；不要用缩短的旧页拼接新的下一页。
    if (uncertain || (!target && done.length) || (folderId !== '0' && done.length)) {
      rawPages = [];
      showUpdate(uncertain);
    } else saveSnapshot();
    const scope = target && done.length ? `（云端 ${cloud}，本会话 ${done.length - cloud}）` : '';
    toast(`已${target ? '移动' : '取消收藏'} ${done.length}/${ids.length} 项${scope}`
      + (uncertain ? '，结果未确认，请刷新核对' : task.stop ? '，已停止' : ''));
    if (uncertain || !selected.size) setManaging(false);
    else updateSelectionBar();
    filterCards();
    renderFacets();
    list?.resume();
  }

  function updateSelectionBar(sync = true) {
    if (batch) return;
    mode.disabled = !managing && (!cards.size || selectionStale);
    headerTitle.textContent = managing ? '已选 ' + selected.size + ' 项' : '书架';
    selectionBar.hidden = !managing;
    if (sync) cards.forEach((card, id) => {
      const checked = selected.has(id);
      card.classList.toggle('is-selected', checked);
      const box = card.querySelector('input[data-select]');
      if (box) box.checked = checked;
    });
    if (!managing) { selectionBar.replaceChildren(); return; }
    selectVisible.disabled = selectionStale || !visibleCount;
    selectVisible.textContent = visibleCount && selected.size === visibleCount ? '取消全选' : '选择当前';
    if (selectionBar.contains(selectVisible)) {
      for (const action of selectionBar.querySelectorAll('.btn')) action.disabled = !selected.size;
      return;
    }
    const move = h('button', {
      class: 'btn', type: 'button', disabled: !selected.size,
      onclick: async () => {
        if (!folders.some(([id]) => id !== folderId)) return toast('请先在收藏夹菜单新建分组');
        const choices = folders.map(([id, name]) => [id, sessionFolderIds.has(id) ? name + '（本会话）' : name]);
        const target = await chooseFolder(choices, '移动 ' + selected.size + ' 项到…', folderId);
        if (target && !inactive()) await runBatch(target);
      },
    }, '移动');
    const unfavorite = h('button', {
      class: 'btn remove-favorites', type: 'button', disabled: !selected.size,
      onclick: async () => {
        const ok = await confirmDialog({
          title: '批量取消收藏',
          message: '从账号收藏中移除选中的 ' + selected.size + ' 部作品？本机阅读记录和离线内容不变。',
          confirmText: '取消收藏',
          danger: true,
        });
        if (ok && !inactive()) await runBatch();
      },
    }, '取消收藏');
    selectionBar.replaceChildren(selectVisible, h('div', { class: 'favorite-selection-actions' }, move, unfavorite));
  }

  function filterCards(appended) {
    if (inactive()) return;
    const query = localSearch.value.trim().toLocaleLowerCase();
    const tags = [...selectedTags];
    const authors = [...selectedAuthors];
    // 分页只判定新增卡片。改变过滤条件或批量操作完成才重新扫描整库。
    let visible = appended ? visibleCount : 0;
    (appended || cards).forEach((card) => {
      const meta = card._favoriteMeta || { tags: [], authors: [] };
      const facetMatch = (!tags.length && !authors.length) || (filterLogic === 'and'
        ? tags.every((tag) => meta.tags.includes(tag)) && authors.every((name) => meta.authors.includes(name))
        : tags.some((tag) => meta.tags.includes(tag)) || authors.some((name) => meta.authors.includes(name)));
      const hidden = !(facetMatch && (!query || card.dataset.search.includes(query)));
      if (card.hidden !== hidden) card.hidden = hidden;
      if (!card.hidden) visible++;
    });
    visibleCount = visible;
    clearSearch.hidden = !query;
    const hasFilters = !!query || selectedTags.size > 0 || selectedAuthors.size > 0;
    const nowFiltering = hasFilters && visible < cards.size;
    if (nowFiltering !== filtering) {
      filtering = nowFiltering;
      if (!filtering) paused = false;
      list?.resume();
    }
    filterToggle.classList.toggle('active', !filterPanel.hidden || tags.length + authors.length > 0);
    filterEmpty.hidden = !(hasFilters && cards.size > 0 && visible === 0);
    libraryMeta.hidden = searchBox.hidden && !hasFilters;
    const scope = allLoaded ? '全部' : '已加载';
    const summary = searchBox.hidden && query ? '「' + localSearch.value.trim() + '」' : '';
    libraryMeta.textContent = hasFilters
      ? `${summary}${visible} 个匹配结果 · ${scope} ${cards.size} 部`
      : `${allLoaded ? '全部' : '已加载'} ${cards.size} 部`;
    searchToggle.classList.toggle('active', hasFilters);
    if (!managing) mode.disabled = !cards.size || selectionStale;
    else if (appended) updateSelectionBar(false);
  }

  function facetChips(counts, selected, emptyText) {
    const rows = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
    if (!rows.length) return h('span', { class: 'hint' }, emptyText);
    return rows.map(([value, count]) => h('button', {
      class: `chip${selected.has(value) ? ' active' : ''}`, type: 'button',
      onclick: () => { if (selected.has(value)) selected.delete(value); else selected.add(value); renderFacets(); filterCards(); },
    }, `${value} (${count})`));
  }

  function renderFacets() {
    if (inactive()) return;
    facetRenderQueued = false;
    if (filterPanel.hidden) return;
    const logic = h('select', { class: 'input', 'aria-label': '筛选匹配方式', style: 'width:auto;min-width:100px' },
      h('option', { value: 'and', selected: filterLogic === 'and' }, '全部满足'),
      h('option', { value: 'or', selected: filterLogic === 'or' }, '任一满足'));
    logic.onchange = () => { filterLogic = logic.value; filterCards(); };
    filterPanel.replaceChildren(
      h('div', { class: 'favorite-filter-head' },
        h('div', null, h('strong', null, '精细筛选'), h('span', null, '组合标签和作者，快速缩小范围')),
        h('div', { class: 'favorite-filter-actions' }, logic,
          h('button', { class: 'btn', type: 'button', disabled: !!batch || allLoaded || hasUpdates, onclick: async () => {
            if (loadingAll) {
              loadingAll = null;
              paused = true;
              saveSnapshot();
              renderFacets();
              list.resume();
              return;
            }
            const task = {};
            paused = false;
            loadingAll = task;
            renderFacets();
            try {
              const result = await list.loadAll(500, () => loadingAll === task && !inactive());
              if (loadingAll !== task || inactive()) return;
              if (!result.finished && !result.failed) toast('已达到本轮加载上限，可继续加载');
            } finally {
              if (loadingAll === task && !inactive()) {
                loadingAll = null;
                paused = !allLoaded;
                saveSnapshot();
                renderFacets();
                list.resume();
              }
            }
          } }, allLoaded ? '已加载全部' : loadingAll ? '停止加载' : '加载全部'),
          h('button', { class: 'btn ghost', type: 'button', onclick: () => {
            selectedTags.clear(); selectedAuthors.clear(); localSearch.value = ''; renderFacets(); filterCards();
          } }, '重置'))),
      h('div', { class: 'favorite-facet' },
        h('div', { class: 'favorite-facet-label' }, '标签', h('span', null, '可多选')),
        h('div', { class: 'chips favorite-facet-chips' }, facetChips(tagCounts, selectedTags, '加载收藏后显示标签计数'))),
      h('div', { class: 'favorite-facet' },
        h('div', { class: 'favorite-facet-label' }, '作者', h('span', null, '可多选')),
        h('div', { class: 'chips favorite-facet-chips' }, facetChips(authorCounts, selectedAuthors, '加载收藏后显示作者计数'))),
      h('div', { class: 'favorite-filter-note' }, '筛选默认覆盖已加载内容；加载全部后可覆盖整个收藏库。'));
  }

  function scheduleFacetRender() {
    if (filterPanel.hidden || facetRenderQueued || loadingAll) return;
    facetRenderQueued = true;
    queueMicrotask(() => { if (!inactive()) renderFacets(); });
  }

  function dropFavoriteCard(id) {
    const card = cards.get(String(id));
    if (!card) return;
    const meta = card._favoriteMeta || { tags: [], authors: [] };
    meta.tags.forEach((value) => {
      const next = (tagCounts.get(value) || 1) - 1;
      if (next > 0) tagCounts.set(value, next); else tagCounts.delete(value);
    });
    meta.authors.forEach((value) => {
      const next = (authorCounts.get(value) || 1) - 1;
      if (next > 0) authorCounts.set(value, next); else authorCounts.delete(value);
    });
    card.remove();
    cards.delete(String(id));
    scheduleFacetRender();
  }

  function decorateFavorite(item) {
    item = item && typeof item === 'object' ? item : {};
    const id = itemIdText(item);
    const mapKey = id || userListItemKey(item);
    // 即使上游在同一页内重复返回记录，也不能把同一个 DOM 节点再次追加到
    // 网格（append 已存在节点会把它移动到末尾，表现为“重复加载”）。
    if (mapKey && cards.has(mapKey)) return null;
    // 选择框与详情链接是兄弟节点，触屏选择、键盘空格不触发导航。
    const link = comicCard(item);
    link.dataset.favoriteId = id;
    link.inert = managing;
    const rec = progress.get(String(id));
    if (rec && Number.isInteger(rec.page) && rec.page >= 0) {
      const meta = link.querySelector('.card-meta');
      const pos = readingPosition(rec);
      meta.title = '读至 ' + pos.text;
      link.setAttribute('aria-description', meta.title);
      meta.replaceChildren(h('span', { class: 'favorite-at' }, pos.badge),
        h('span', { class: 'favorite-at-full' }, meta.title));
    }
    const card = h('div', { class: 'comic-card-stack' }, link);
    card.dataset.favoriteCard = '1';
    card.dataset.favoriteId = id;
    const authors = (Array.isArray(item.author) ? item.author : [item.author]).map((x) => String(x || '').trim()).filter(Boolean);
    const tags = (Array.isArray(item.tags) ? item.tags : []).map((x) => String(x || '').trim()).filter(Boolean);
    card.dataset.search = [item.name, ...authors, ...tags].filter(Boolean).join(' ').toLocaleLowerCase();
    card._favoriteMeta = { authors, tags };
    const checkbox = h('input', {
      type: 'checkbox', 'data-select': '1', disabled: !id || selectionStale,
      'aria-label': `选择${item.name || id || '该作品'}`,
      class: 'favorite-card-check',
      onclick: (e) => e.stopPropagation(),
      onkeydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); },
      onchange: (e) => {
        if (!managing || batch || selectionStale) return;
        if (e.target.checked) selected.add(id); else selected.delete(id);
        card.classList.toggle('is-selected', e.target.checked);
        updateSelectionBar(false);
      },
    });
    card.append(checkbox);
    if (mapKey) {
      cards.set(mapKey, card);
      tags.forEach((value) => tagCounts.set(value, (tagCounts.get(value) || 0) + 1));
      authors.forEach((value) => authorCounts.set(value, (authorCounts.get(value) || 0) + 1));
      scheduleFacetRender();
    }
    return card;
  }

  localSearch.addEventListener('input', () => {
    filterCards();
  });
  renderFacets();
  renderFolders();
  let foldersHydrated = false;
  function processFavoritePage(p, res) {
    const d = res.data || {};
    if (p === 1) {
      // infiniteList.refresh() 会把页码重置为 0；同步清空跨页状态，避免
      // 刷新后的第一页被误判为旧页而不再显示。
      seenFavoriteItems.clear();
      seenFavoritePages.clear();
      cards.clear();
      selected.clear();
      visibleCount = 0;
      selectionStale = false;
      selectVisible.disabled = false;
      tagCounts.clear();
      authorCounts.clear();
      updateSelectionBar();
    }
    if (!foldersHydrated) {
      foldersHydrated = true;
      sessionFolderIds = new Set((d.session_folder_ids || []).map(String));
      folders = folderEntries(d.folder_list).map(([id, name]) => [id, id === '0' ? '全部' : name]);
      scopeHint.classList.toggle('is-local', res.scope !== 'cloud');
      scopeHint.firstElementChild?.replaceWith(icon(res.scope === 'cloud' ? 'cloud' : 'cloud-off', 14));
      scopeText.textContent = res.scope === 'cloud'
        ? (sessionFolderIds.size
          ? '已连接云端；标注“本会话”的分组暂未同步'
          : '已同步至 JM 账号')
        : '收藏夹分组当前仅保存在本会话';
      renderFolders();
    }
    const rawList = Array.isArray(d.list) ? d.list : [];
    // 服务端在本地收藏夹筛选前记录 source_count/source_page_key，因此即使
    // 当前页没有命中该分组，也能继续读取后续页；重复页则立即收口。
    const repeatedPage = rememberSourcePage(sourcePageMarker(d, rawList), seenFavoritePages);
    const deduped = dedupeUserListPage(rawList, seenFavoriteItems);
    const source = filterComics(deduped.items, setting.blockedTagList || []);
    const declaredCount = finiteNonNegative(d.source_count);
    const sourceCount = Math.max(rawList.length, declaredCount ?? 0);
    allLoaded = !userListPageHasMore({
      total: d.total, page: p, sourceCount,
      repeated: repeatedPage || (rawList.length > 0 && !deduped.hasNew),
    });
    const items = source.map(decorateFavorite).filter(Boolean);
    emptySourcePage = !items.length && !allLoaded;
    filterCards(items);
    return {
      items,
      // 本地收藏夹映射按上游分页后过滤，当前页为空不代表后续页也为空；
      // 但整页均为已见内容或上游重复末页时必须停止，防止无限请求。
      hasMore: !allLoaded,
    };
  }

  function saveSnapshot() {
    if (!rawPages.length || batch || hasUpdates) return;
    const nextRevision = navigationState.save(cacheKey, { pages: rawPages }, {
      token: cacheToken, timestamp: fetchedAt, expectedRevision: cacheRevision,
    });
    if (nextRevision !== null) cacheRevision = nextRevision;
  }

  function showUpdate(stale = true) {
    if (inactive()) return;
    hasUpdates = true;
    // 上游已变化，旧快照仍可浏览；不能用它重复发送非幂等的收藏切换。
    if (stale) {
      selectionStale = true;
      if (managing && !batch) setManaging(false);
      mode.disabled = true;
    }
    updateNotice.hidden = false;
  }

  async function revalidateSnapshot() {
    if (!rawPages.length || Date.now() - fetchedAt < 120_000) return;
    const baseline = rawPages.slice();
    const revision = cacheRevision;
    const token = cacheToken;
    const candidate = [];
    const seen = new Set();
    try {
      // 同一查询的已加载分页整批替换；途中失败或取消，不提交半份快照。
      for (let p = 1; p <= baseline.length; p++) {
        const res = await navigationState.load(`revalidate:${cacheKey}:${p}`,
          (signal) => api.favorites(o, p, folderId, signal), backgroundController.signal);
        if (inactive() || token !== navigationState.token()) return;
        candidate.push(res);
        const d = res.data || {};
        const items = Array.isArray(d.list) ? d.list : [];
        if (!userListPageHasMore({ total: d.total, page: p,
          sourceCount: Math.max(items.length, finiteNonNegative(d.source_count) ?? 0),
          repeated: rememberSourcePage(sourcePageMarker(d, items), seen),
        })) break;
      }
      const nextRevision = navigationState.save(cacheKey, { pages: candidate }, { token, expectedRevision: revision });
      if (nextRevision === null) return;
      if (JSON.stringify(candidate) !== JSON.stringify(baseline)) showUpdate();
      else { cacheRevision = nextRevision; fetchedAt = Date.now(); }
    } catch (error) {
      // 弱网保留原快照；401 由集中失效订阅移除用户态内容。
      if (!inactive() && !isAbort(error) && error.status !== 401) updateNotice.title = '后台更新失败，可下拉重试';
    }
  }

  list = infiniteList(async (p, signal) => {
    const token = cacheToken;
    const res = await navigationState.load(`page:${cacheKey}:${p}`,
      (sharedSignal) => api.favorites(o, p, folderId, sharedSignal), signal);
    if (inactive() || token !== navigationState.token()) {
      const error = new Error('Navigation changed'); error.name = 'AbortError'; throw error;
    }
    if (hasUpdates) throw new Error('收藏有更新，请点击刷新后继续加载');
    const result = processFavoritePage(p, res);
    if (p === 1) { rawPages = []; fetchedAt = Date.now(); }
    rawPages[p - 1] = res;
    // 加载全部时只在完成、停止或离开时序列化，避免每新增一页都复制整库。
    if (!loadingAll) saveSnapshot();
    return result;
  }, {
    initialPages: () => rawPages.map((res, index) => processFavoritePage(index + 1, res)),
    canLoadMore: () => !batch && !hasUpdates && !inactive(),
    canRefresh: () => !managing && !batch,
    // 本地筛选会把哨兵拉到视口中，不得因此自动下载整个收藏库。
    autoLoad: () => !emptySourcePage && !filtering && !batch && !loadingAll && !paused && !hasUpdates,
    onRefresh: () => {
      loadingAll = null;
      paused = false;
      backgroundController.abort();
      backgroundController = new AbortController();
      navigationState.invalidateFavorites();
      cacheToken = navigationState.token();
      cacheRevision = undefined;
      rawPages = [];
      fetchedAt = Date.now();
      hasUpdates = false;
      foldersHydrated = false;
      updateNotice.hidden = true;
      updateNotice.textContent = '收藏有更新，点击刷新';
    },
    empty: () => h('div', { class: 'favorite-empty', style: { gridColumn: '1/-1' } },
      h('div', { class: 'favorite-empty-icon' }, icon('star', 28)),
      h('h3', null, emptySourcePage ? '本页没有匹配作品' : '暂无可显示的收藏'),
      h('p', null, emptySourcePage ? '可以继续加载下一页。' : '试试切换收藏夹或查看屏蔽设置。'),
      h('a', { class: 'btn primary', href: '#/' }, '去首页看看', icon('arrow-right', 15))),
  });
  page.append(list.root);
  const unsubscribe = navigationState.subscribe((reason) => {
    if (inactive()) return;
    if (['unauthorized', 'auth', 'source', 'host', 'all'].includes(reason)) {
      document.body.classList.remove('managing-collection');
      headerTitle.textContent = '书架';
      mode.disabled = true;
      searchToggle.hidden = true;
      folderDialog?.close();
    }
    if (reason === 'unauthorized') {
      destroyed = true;
      list.destroy();
      backgroundController.abort();
      page.classList.remove('is-managing');
      page.replaceChildren(page.children[0], libraryNav,
        h('section', { class: 'empty' }, icon('star', 34),
          h('h2', null, '登录 JM 查看收藏'),
          h('p', null, '如登录会话已失效，请重新登录。本机历史与离线书籍仍可从书架打开。'),
          h('a', { class: 'btn primary', href: '#/user' }, '前往登录')));
    } else if (['auth', 'source', 'host', 'all'].includes(reason)) {
      destroyed = true;
      list.destroy();
      backgroundController.abort();
      page.replaceChildren(loadingBox());
      ctx?.refresh?.();
    } else if (reason === 'favorites') {
      if (batch) cacheToken = navigationState.token();
      else showUpdate();
    }
    else if (reason === 'album') cacheToken = navigationState.token();
  });
  queueMicrotask(() => { if (!inactive()) revalidateSnapshot(); });
  return () => {
    document.body.classList.remove('managing-collection');
    window.removeEventListener('keydown', onEscape);
    folderDialog?.close();
    navigationState.save(stateKey, {
      query: localSearch.value, tags: [...selectedTags], authors: [...selectedAuthors],
      logic: filterLogic, expanded: !filterPanel.hidden, searchOpen: !searchBox.hidden,
    }, { token: cacheToken });
    saveSnapshot();
    destroyed = true;
    unsubscribe();
    ctx?.signal?.removeEventListener('abort', cancelBackground);
    backgroundController.abort();
    list.destroy();
  };
}

/* ============================== 云端阅读历史 ============================== */

// 封面、正文与更多操作是三个同级控件，不能把按钮塞进整卡链接。
function historyAlbumId(item) {
  return [item.album_id, item.albumId, item.album?.id, item.aid, item.AID, item.series_id, item.id]
    .map(keyText).find(id => /^[1-9]\d{0,11}$/.test(id)) || '';
}

// 账号记录只消费上游明确给出的章节，不拿作品 ID 或可删除的历史 ID 猜话号。
function historyRow(item, { local, onRemove }) {
  const aid = local ? keyText(item.aid || item.AID)
    : historyAlbumId(item);
  const photoId = keyText(item.photoId || item.photo_id || item.chapterId || item.chapter_id);
  const name = historyFieldText(item, HISTORY_TITLE_FIELDS) || (aid ? '漫画 ' + aid : '未命名记录');
  const href = localHistoryHref({ aid });
  const offline = local && item.offline;
  const resume = href && /^\d+$/.test(photoId)
    ? (offline ? `#/offline/${aid}/${photoId}` : `#/read/${photoId}?aid=${aid}`) : '';
  const { text, percent } = local ? readingPosition(item) : {
    text: historyFieldText(item, ['chapterName', 'chapter_name', 'photo_name', ...HISTORY_AUTHOR_FIELDS]),
    percent: null,
  };
  const info = [offline ? '离线' : '', fmtTime(item.ts || item.addtime || item.updated_at)].filter(Boolean);
  const cover = h('div', { class: 'local-history-cover' });
  if (navigator.onLine === false) cover.append(icon('book-open', 22));
  else {
    const image = h('img', { loading: 'lazy', decoding: 'async', alt: '', fetchpriority: 'low' });
    cover.append(image);
    installImageRetry(image, imgSrc({ ...item, id: aid, aid }), { lazy: true });
  }
  const album = h('a', { class: 'local-history-album', href: href || null, 'aria-label': '查看' + name + '主页' }, cover);
  const link = h('a', { class: 'history-copy' + (resume ? ' history-resume' : ''),
    href: resume || href || null, 'aria-label': [resume ? '继续阅读' : '查看作品', name, text].filter(Boolean).join('，') },
  h('div', { class: 'history-copy-body' },
    h('div', { class: 'name' }, name),
    text ? h('div', { class: 'foot' }, text) : null,
    percent != null ? h('div', { class: 'continue-progress' }, h('i', { style: { width: percent + '%' } })) : null,
    info.length ? h('div', { class: 'history-time' }, info.join(' · ')) : null),
  resume ? icon('play', 18) : href ? icon('chevron-right', 17) : null);
  const more = onRemove ? h('button', {
    class: 'icon-btn history-more', type: 'button', title: '更多操作', 'aria-haspopup': 'dialog',
    'aria-label': name + '的更多操作', onclick: () => onRemove({ aid, photoId, name, href, resume }, more),
  }, icon('more', 20)) : null;
  return h('div', { class: 'local-history-item' }, album, link, more);
}

function historyActions(record) {
  if (!record?.href) return null;
  return h('div', { class: 'history-actions' },
    record.resume ? h('a', { class: 'choice-row', href: record.resume }, '继续阅读', icon('play', 17)) : null,
    h('a', { class: 'choice-row', href: record.href }, '作品详情', icon('book-open', 17)));
}

export function watchHistoryView(root, ctx) {
  const page = h('div', { class: 'page page-medium history-page watch-history' });
  const records = new Map();
  const groups = new Map();
  const seenItems = new Set();
  const seenPages = new Set();
  let disposed = false;
  let busy = false;
  let uncertain = false;
  let changed = false;
  let autoLoad = true;
  let stopped = false;
  let list;
  const inactive = () => disposed || isInactive(ctx);
  const key = 'watch-history:' + ctx?.entryId;
  const token = navigationState.token();
  const saved = ctx?.restoreScroll && navigationState.get(key, 300_000)?.value;
  const search = h('input', {
    class: 'input', type: 'search', value: saved?.query || '', placeholder: '查找已加载的作品',
    'aria-label': '查找已加载的账号历史', oninput: () => { filter(); list?.resume(); },
  });
  const count = h('span', { role: 'status' });
  const scope = h('div', { class: 'history-scope' });
  const clear = h('button', {
    class: 'tool-action', type: 'button', disabled: true,
    onclick: () => remove([...records.values()], null, clear),
  }, icon('trash-2', 16), '清空已加载');
  const nav = libraryHeader(page, ctx, 'history', { history: 'watch', actions: clear });
  const notice = h('div', { class: 'history-outcome', role: 'status', hidden: true });
  const none = h('div', { class: 'empty', hidden: true }, '已加载的记录没有匹配项');
  page.append(h('div', { class: 'local-history-controls' }, search, count), scope, notice, none);
  root.append(page);

  function filter() {
    const query = search.value.trim().toLocaleLowerCase();
    let visible = 0;
    let canRemove = false;
    for (const record of records.values()) {
      record.card.hidden = !!query && !record.search.includes(query);
      if (!record.card.hidden) visible++;
      if (record.button) {
        record.button.disabled = busy || uncertain;
        canRemove = true;
      }
    }
    search.disabled = busy;
    count.textContent = query ? `${visible} / ${records.size}` : `已载 ${records.size}`;
    none.hidden = !query || !records.size || visible > 0;
    clear.disabled = busy || !canRemove || uncertain;
  }

  // 冻结确认时的记录集合，严格串行。取消、离页、换账号、结果未确认均不再发送下一条。
  async function remove(targets, info, trigger) {
    if (busy || uncertain || inactive()) return;
    const tasks = targets.flatMap(record => historyItemIds(record.item).map(id => ({ id, record })));
    if (!tasks.length) return;
    busy = true;
    stopped = false;
    const ok = await confirmDialog({
      title: info ? info.name : '清空已加载的账号历史？', trigger, body: historyActions(info),
      message: `将删除${info ? '这部作品的' : '已加载的全部'} ${tasks.length} 条账号记录。云端删除失败时仅在本会话隐藏，不影响本机进度。`,
      confirmText: '删除账号记录', danger: true,
    });
    if (inactive()) return;
    if (!ok) { busy = false; filter(); list.resume(); return; }
    filter();
    const progress = h('span');
    const stop = h('button', { class: 'btn', type: 'button', onclick: () => {
      stopped = true;
      stop.disabled = true;
      stop.textContent = '正在停止…';
    } }, '停止');
    notice.hidden = false;
    notice.replaceChildren(progress, stop);
    let cloud = 0;
    let session = 0;
    for (const { id, record } of tasks) {
      if (inactive() || stopped) break;
      progress.textContent = `处理中 · ${cloud + session} / ${tasks.length}`;
      try {
        const result = await api.deleteHistory(id);
        if (inactive()) return;
        if (!result?.ok || !['cloud', 'session'].includes(result.scope)) { uncertain = true; break; }
        if (result.scope === 'cloud') cloud++; else session++;
        record.item._historyIds = historyItemIds(record.item).filter(value => value !== id);
        if (!record.item._historyIds.length) {
          record.card.remove();
          records.delete(record.key);
          groups.delete(record.key);
        }
      } catch (_) {
        uncertain = true;
        break;
      }
    }
    if (inactive()) return;
    changed = true;
    busy = false;
    filter();
    const result = [cloud ? '云端删除 ' + cloud + ' 条' : '', session ? '仅本会话隐藏 ' + session + ' 条' : '',
      stopped ? '已停止' : '', uncertain ? '有未确认结果，请刷新核对' : ''].filter(Boolean).join(' · ');
    const reload = h('button', { class: 'btn', type: 'button', onclick: () => list.refresh() }, '刷新');
    notice.replaceChildren(h('span', null, result), reload);
    reload.focus({ preventScroll: true });
    list.resume();
  }
  function decorate(item) {
    const record = {
      key: item._historyKey, item,
      search: [historyFieldText(item, HISTORY_TITLE_FIELDS), historyAuthorKey(item), 'JM' + historyAlbumId(item)].join(' ').toLocaleLowerCase(),
    };
    record.card = historyRow(item, {
      local: false, onRemove: historyItemIds(item).length ? (info, trigger) => remove([record], info, trigger) : null,
    });
    record.button = record.card.querySelector('.history-more');
    records.set(record.key, record);
    return record.card;
  }
  list = infiniteList(async (p, signal) => {
    const res = await api.history(p, signal);
    if (inactive() || signal.aborted) return { items: [], hasMore: false };
    const d = res.data || {};
    if (p === 1) {
      scope.textContent = res.scope === 'cloud' ? 'JM 账号记录 · 云端删除失败时仅在本会话隐藏'
        : '当前记录仅在本会话中显示或隐藏';
      records.clear();
      groups.clear();
      seenItems.clear();
      seenPages.clear();
    }
    const raw = Array.isArray(d.list) ? d.list : [];
    const repeat = rememberSourcePage(sourcePageMarker(d, raw), seenPages);
    const deduped = dedupeUserListPage(raw, seenItems);
    const source = filterComics(deduped.items, setting.blockedTagList || []);
    const grouped = dedupeHistoryItems(source, groups);
    const items = grouped.items.map(decorate);
    filter();
    autoLoad = !!items.length;
    return { items, hasMore: userListPageHasMore({
      total: d.total, page: p, sourceCount: Math.max(raw.length, finiteNonNegative(d.source_count) ?? 0),
      repeated: repeat || (raw.length > 0 && !deduped.hasNew),
    }) };
  }, {
    canLoadMore: () => !busy && !changed && !inactive(), canRefresh: () => !busy,
    autoLoad: () => autoLoad && !search.value.trim(),
    onRefresh: () => {
      changed = false;
      uncertain = false;
      notice.hidden = true;
      records.clear();
      filter();
    },
    empty: () => h('div', { class: 'empty grid-empty' }, '本页暂无可显示的账号记录',
      h('a', { class: 'btn', href: '#/local-history' }, '查看本机历史')),
  });
  page.append(list.root);
  const unsubscribe = navigationState.subscribe(reason => {
    if (inactive() || !['unauthorized', 'auth', 'source', 'host', 'all'].includes(reason)) return;
    disposed = true;
    list.destroy();
    clear.hidden = true;
    page.replaceChildren(page.children[0], nav, nav.nextElementSibling,
      h('div', { class: 'empty' }, '账号状态已变更', h('a', { class: 'btn primary', href: '#/user' }, '前往登录')));
    if (reason !== 'unauthorized') ctx?.refresh?.();
  });
  return () => {
    if (!disposed) navigationState.save(key, { query: search.value }, { token });
    disposed = true;
    unsubscribe();
    list.destroy();
  };
}

/* ============================== 本地阅读记录 ============================== */

export function localHistoryView(root, ctx) {
  const page = h('div', { class: 'page page-medium history-page' });
  const key = 'local-history:' + ctx?.entryId;
  const token = navigationState.token();
  const saved = ctx?.restoreScroll && navigationState.get(key, 300_000)?.value;
  const step = 30;
  let limit = saved?.limit || step;
  let history = getLocalHistory();
  const search = h('input', {
    class: 'input', type: 'search', placeholder: '搜索名称或 JM 号', 'aria-label': '搜索本地记录',
    value: saved?.query || '', oninput: () => { limit = step; render(); },
  });
  const clear = h('button', {
    class: 'tool-action', type: 'button', onclick: () => remove(null, clear),
  }, icon('trash-2', 16), '清空本机');
  const list = h('div');
  const more = h('button', {
    class: 'btn block', type: 'button', onclick: () => {
      const start = limit;
      limit += step;
      render();
      list.children[start]?.querySelector('a')?.focus({ preventScroll: true });
    },
  });
  const count = h('span', { class: 'hint', role: 'status' });
  const controls = h('div', { class: 'local-history-controls' }, search, count);
  libraryHeader(page, ctx, 'history', { actions: h('div', { class: 'local-history-head' }, clear) });
  page.append(controls, list, more);
  root.append(page);

  async function remove(record, button) {
    const ok = await confirmDialog({
      title: record ? record.name : '清空本机阅读记录？', trigger: button, body: historyActions(record),
      message: record ? '删除本机记录会同时移除本章的阅读进度，不影响账号历史和已下载的图片。'
        : `确定清空本设备上的全部 ${history.length} 条阅读记录和进度吗？此操作不可恢复。`,
      confirmText: record ? '删除本机记录' : '清空全部', danger: true,
    });
    if (!ok || isInactive(ctx)) return;
    try {
      if (record) {
        const row = button.closest('.local-history-item');
        const next = row.nextElementSibling || row.previousElementSibling;
        removeLocalHistory(record.aid, record.photoId);
        history = history.filter(item => keyText(item.aid) !== record.aid || keyText(item.photoId) !== record.photoId);
        render();
        (next?.querySelector('a') || list.querySelector('a') || page.querySelector('.history-source a'))?.focus({ preventScroll: true });
      } else {
        clearLocalHistory();
        search.value = '';
        history = [];
        render();
      }
      toast(record ? '已删除本地记录' : '本地阅读记录已清空');
    } catch (_) { toast('无法更新本地记录，请检查浏览器存储权限'); }
  }

  // 只保留当前显示的节点。筛选时复用交集，不重复取消/重发这部分封面请求。
  let rows = new Map();
  function render() {
    const q = search.value.trim().toLocaleLowerCase();
    const matches = q ? history.filter(item =>
      [item.name, item.chapterName, 'JM' + (item.aid || item.AID)].join(' ').toLocaleLowerCase().includes(q)) : history;
    const next = new Map();
    for (const item of matches.slice(0, limit)) next.set(item, rows.get(item) || historyRow(item, { local: true, onRemove: remove }));
    rows = next;
    list.replaceChildren(...rows.values());
    clear.hidden = controls.hidden = !history.length;
    count.textContent = q ? `${matches.length} / ${history.length}` : `${history.length} 条`;
    more.hidden = matches.length <= limit;
    if (!more.hidden) more.textContent = `显示更多（还有 ${matches.length - limit} 条）`;
    if (!matches.length) list.append(h('div', { class: 'empty' },
      h('div', { class: 'big' }, icon('smartphone', 40)), q ? '没有匹配的记录' : '还没有阅读记录'));
  }

  render();
  return () => {
    if (history.length) navigationState.save(key, { query: search.value, limit }, { token });
  };
}

/* ============================== 我的评论 ============================== */

export function myCommentsView(root, params, ctx) {
  const page = h('div', { class: 'page page-medium' });
  const content = h('div');
  page.append(content);
  root.append(page);
  let destroyed = false;
  let obs = null;
  let requestController = null;
  let generation = 0;
  let pageIdx = 0;
  let loading = false;
  let finished = false;
  let uid = '';
  let listWrap = null;
  let sentinel = null;

  const buildCommentNodes = (list) => list.map((c) => {
    const aid = String(c.AID || c.aid || '');
    const canOpen = /^\d+$/.test(aid);
    return h(canOpen ? 'a' : 'article', {
      class: 'comment-item', href: canOpen ? '#/album/' + aid : null,
    },
      h('div', { class: 'body' },
        h('div', { class: 'name' }, `《${c.name || '漫画 ' + aid}》`),
        h('div', { class: 'content' }, commentContentText(c.content)),
        h('div', { class: 'foot' }, fmtTime(c.addtime))),
    );
  });

  const loadNext = async (seq = generation) => {
    if (destroyed || seq !== generation || loading || finished || !uid || isInactive(ctx)) return;
    loading = true;
    obs?.disconnect();
    const nextPage = pageIdx + 1;
    const controller = new AbortController();
    requestController = controller;
    let observeAgain = false;
    if (nextPage === 1) listWrap.replaceChildren(commentListSkeleton());
    else sentinel.replaceChildren(h('div', { class: 'loading-more' }, h('div', { class: 'spinner-sm' })));
    try {
      const res = await api.userComments(uid, nextPage, controller.signal);
      if (destroyed || seq !== generation || isInactive(ctx) || controller.signal.aborted) return;
      const d = res && res.data && typeof res.data === 'object' && !Array.isArray(res.data) ? res.data : {};
      const list = (Array.isArray(d.list) ? d.list : [])
        .filter((item) => item && typeof item === 'object' && !Array.isArray(item));
      if (nextPage === 1 && !list.length) {
        listWrap.replaceChildren(h('div', { class: 'empty' }, h('div', { class: 'big' }, icon('message-square', 40)), '还没有发表过评论'));
        sentinel.replaceChildren();
        finished = true;
        return;
      }
      const nodes = buildCommentNodes(list);
      if (nextPage === 1) listWrap.replaceChildren(...nodes);
      else listWrap.append(...nodes);
      // 只有完整追加成功后才推进页码；失败重试仍请求同一页，不会跳页或重复已有页。
      pageIdx = nextPage;
      sentinel.replaceChildren();
      if (commentPageHasMore({ total: d.total, page: nextPage, itemCount: list.length })) observeAgain = true;
      else finished = true;
    } catch (e) {
      if (!destroyed && seq === generation && !isInactive(ctx) && !controller.signal.aborted && !isAbort(e)) {
        if (e.status === 401) { content.replaceChildren(accountRequired(true)); return; }
        const retry = () => { if (!destroyed && seq === generation && !loading) loadNext(seq); };
        if (nextPage === 1) listWrap.replaceChildren(errorBox(e.message, retry));
        else sentinel.replaceChildren(errorBox(e.message, retry));
      }
    } finally {
      if (requestController === controller) requestController = null;
      if (seq === generation) {
        loading = false;
        if (observeAgain && !destroyed && !finished && !isInactive(ctx)) {
          if (obs) obs.observe(sentinel);
          else sentinel.replaceChildren(h('button', { class: 'btn block', type: 'button', onclick: () => loadNext(seq) }, '加载更多'));
        }
      }
    }
  };

  const reload = async () => {
    const seq = ++generation;
    requestController?.abort();
    requestController = null;
    obs?.disconnect();
    obs = null;
    pageIdx = 0;
    loading = false;
    finished = false;
    uid = String(params.get('uid') || '');
    content.replaceChildren(
      pageTitle('我的评论'),
      commentListSkeleton(),
    );

    if (!uid) {
      const controller = new AbortController();
      requestController = controller;
      try {
        const me = (await api.me(controller.signal)).user;
        if (destroyed || seq !== generation || isInactive(ctx) || controller.signal.aborted) return;
        if (!me) { content.replaceChildren(accountRequired()); return; }
        uid = String(me.uid || '');
      } catch (e) {
        if (destroyed || seq !== generation || isInactive(ctx) || controller.signal.aborted || isAbort(e)) return;
        content.replaceChildren(e.status === 401 ? accountRequired(true) : errorBox(e.message, reload));
        return;
      } finally {
        if (requestController === controller) requestController = null;
      }
    }

    if (destroyed || seq !== generation || isInactive(ctx)) return;
    if (!uid) { content.replaceChildren(errorBox('暂无可用的账号编号', reload)); return; }
    listWrap = h('div');
    sentinel = h('div');
    content.replaceChildren(pageTitle('我的评论'), listWrap, sentinel);
    if (typeof IntersectionObserver === 'function') obs = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadNext(seq);
    }, { rootMargin: '300px' });
    await loadNext(seq);
  };

  const unsubscribe = navigationState.subscribe(reason => {
    if (destroyed || isInactive(ctx)) return;
    if (reason === 'unauthorized') {
      generation++;
      requestController?.abort();
      obs?.disconnect();
      content.replaceChildren(accountRequired(true));
    } else if (['auth', 'source', 'host', 'all'].includes(reason)) reload();
  });
  const removePullRefresh = installPullToRefresh(page, reload);
  reload();

  return () => {
    if (destroyed) return;
    destroyed = true;
    unsubscribe();
    generation++;
    if (obs) obs.disconnect();
    obs = null;
    if (requestController) requestController.abort();
    requestController = null;
    removePullRefresh();
  };
}

function commentListSkeleton(count = 4) {
  return h('div', { role: 'status', 'aria-label': '正在加载评论' },
    Array.from({ length: count }, () => h('div', { class: 'comment-item', 'aria-hidden': 'true' },
      h('div', { class: 'body' },
        h('div', { class: 'skeleton-line short' }),
        h('div', { class: 'skeleton-line wide', style: 'height:13px;margin-top:12px' }),
        h('div', { class: 'skeleton-line short' })))));
}

/* ============================== 设置 ============================== */

// 同一个偏好目录服务设置和旧的 #/advanced 链接。离线时仅线路选择依赖网络。
export function settingsView(root, ctx, legacy = false) {
  const page = h('div', { class: 'page settings-page preferences-page' }, pageTitle('设置'));
  const key = 'preferences:' + ctx?.entryId;
  const token = navigationState.token();
  const opened = new Set(ctx?.restoreScroll ? navigationState.get(key, 300_000)?.value || [] : []);
  const panels = [];
  function section(name, ...rows) {
    return h('section', { class: 'setting-group' }, h('h2', null, name), ...rows);
  }
  function panel(name, ...rows) {
    const details = h('details', { class: 'setting-group disclosure' },
      h('summary', null, name, icon('chevron-down', 17)), ...rows);
    details.open = legacy || opened.has(name);
    panels.push([name, details]);
    return details;
  }
  function link(label, href, value = '') {
    return h('a', { class: 'pref-item', href },
      h('span', { class: 'pref-name' }, label),
      value ? h('span', { class: 'choice-value' }, value) : null, icon('chevron-right', 16));
  }
  function choice(label, field, choices, mapValue = value => value) {
    const current = String(setting[field]);
    return choiceButton(label, choices, current, {
      className: 'pref-item', showLabel: true, onChange: value => {
        const before = setting[field];
        try { updateSetting({ [field]: mapValue(value) }); }
        catch (_) {
          setting[field] = before;
          toast('未能保存偏好，请检查本机存储');
          return false;
        }
      },
    });
  }
  function toggle(...args) {
    const row = toggleRow(...args);
    row.classList.add('pref-item');
    return row;
  }
  const recommendation = toggle('首页偏好推荐', 'preferenceRecommendEnabled', '关闭后不为推荐读取收藏。');
  const source = choice('推荐来源', 'recommendSource', [['builtin', '收藏标签'], ['network', '账号网络首页']]);
  source.hidden = !setting.preferenceRecommendEnabled;
  recommendation.addEventListener('change', () => { source.hidden = !setting.preferenceRecommendEnabled; });
  const host = h('div', { class: 'host-config' });
  const foot = h('div', { class: 'settings-footnote' });
  const palette = PALETTES.find(([value]) => setting.palette === value)?.[1] || '默认';
  const hiddenTags = Array.isArray(setting.blockedTagList) ? setting.blockedTagList.length : 0;

  page.append(h('div', { class: 'preferences' },
    section('阅读',
      choice('默认阅读模式', 'readMode', [
        ['scroll', '连续滚动'], ['page', '向右翻页'], ['pageReverse', '向左翻页（RTL）'], ['tap', '纯点击翻页'],
      ]),
      choice('翻页适配', 'pageFit', [['contain', '完整显示'], ['width', '适配宽度']]),
      choice('桌面长卷宽度', 'scrollWidth', [
        ['narrow', '紧凑 · 720 px'], ['standard', '标准 · 880 px'], ['wide', '宽栏 · 1100 px'], ['full', '铺满窗口'],
      ]),
      choice('阅读预加载', 'prefetchCount', [1, 3, 5, 8].map(n => [String(n), n + ' 页']), Number)),
    section('外观',
      choice('主题', 'theme', [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']]),
      link('配色与网格列数', '#/palette', palette)),
    section('内容',
      link('标签屏蔽与排除模板', '#/blocked-tags', hiddenTags ? '全局 ' + hiddenTags + ' 个' : ''),
      recommendation, source),
    section('隐私',
      toggle('隐藏最近记录', 'hideRecent', '隐藏首页续读和最近搜索，不删除记录。'),
      link('应用锁与隐私伪装', '#/security', setting.appLockEnabled ? '已上锁' : ''),
      h('button', { type: 'button', class: 'pref-item pref-clear', onclick: async event => {
        const count = getLocalHistory().length;
        if (!await confirmDialog({
          title: '清空本机阅读记录？', trigger: event.currentTarget,
          message: `将清空本设备的 ${count} 条阅读记录和章节进度。不会删除账号历史或离线作品，清空后不可恢复。`,
          confirmText: '清空本机', danger: true,
        }) || isInactive(ctx)) return;
        try { clearLocalHistory(); toast('本机阅读记录已清空'); }
        catch (_) { toast('未能全部清空，请核对本机历史'); }
      } }, '清空本机阅读记录')),
    section('设备与数据',
      link('离线阅读与下载', '#/downloads'),
      link('存储与缓存', '#/cache'),
      link('备份与恢复', '#/backup')),
    panel('工具与快捷操作',
      link('识别漫画编号', '#/extract'),
      toggle('粘贴时检测编号', 'clipboardAutoDetectEnabled', '不会主动读取系统剪贴板。'),
      toggle('自动签到', 'autoSignInEnabled', '登录后启动时检查当天状态。'),
      link('AI 对话', '#/ai'), link('对话人格', '#/personas'),
      toggle('在“我的”显示 AI', 'showAiEntry')),
    panel('图片与线路',
      choice('图片分流', 'shunt', [1, 2, 3, 4].map(n => [String(n), '线路 ' + n])),
      choice('正文图片', 'imageDirect', [['auto', '直连优先'], ['off', '仅服务器代理']]),
      h('p', { class: 'pref-note' }, '直连时图片 CDN 可看到你的 IP，失败后自动改用服务器代理。'),
      host),
    section('帮助与维护',
      link('反馈留言', '#/feedback'),
      link('关于与更新', '#/about'),
      link('网络诊断', '#/network', '维护'),
      link('运行日志', '#/logs', '维护')),
  ), foot);
  root.append(page);

  async function loadHosts() {
    foot.replaceChildren();
    host.replaceChildren(h('p', { class: 'pref-note', role: 'status' }, '正在读取线路…'));
    try {
      const cfg = await api.config(ctx?.signal);
      if (isInactive(ctx)) return;
      let current = cfg.currentApiHost || '';
      const options = [['', '自动'], ...(Array.isArray(cfg.apiHosts) ? cfg.apiHosts : [])
        .filter(value => typeof value === 'string' && value)
        .map(value => [value, value.replace(/^https?:\/\/(www\.)?/, '')])];
      if (current && !options.some(([value]) => current === value)) options.push([current, current]);
      const select = h('select', { class: 'input', 'aria-label': 'API 域名', disabled: !!cfg.apiHostLocked },
        options.map(([v, label]) => h('option', { value: v, selected: v === current }, label)));
      const note = h('p', { class: 'pref-note', role: 'status' }, cfg.apiHostLocked
        ? '服务器已固定 API 域名。' : '切换只影响本浏览器，接口故障时会尝试备用线路。');
      select.addEventListener('change', async () => {
        if (select.disabled || select.value === current) return;
        select.disabled = true;
        try {
          await api.setApiHost(select.value, ctx?.signal);
          if (isInactive(ctx)) return;
          current = select.value;
          note.textContent = current ? 'API 域名已切换，仅对本浏览器生效。' : '已恢复自动线路。';
        } catch (e) {
          if (isInactive(ctx) || isAbort(e)) return;
          select.value = current;
          note.textContent = '未确认切换结果，请重新读取当前线路。';
          note.append(h('button', { class: 'btn', type: 'button', onclick: loadHosts }, '重新读取'));
          return;
        }
        select.disabled = !!cfg.apiHostLocked;
      });
      host.replaceChildren(h('label', { class: 'pref-item' }, h('span', { class: 'pref-name' }, 'API 域名'), select), note);
      foot.textContent = 'JM Web' + (cfg.apiVersion ? ' · API v' + cfg.apiVersion : '');
      foot.append(h('br'), '仅供学习研究，请在 24 小时内自觉评估使用风险');
    } catch (e) {
      if (isInactive(ctx) || isAbort(e)) return;
      host.replaceChildren();
      foot.replaceChildren(errorBox('无法读取线路，本机偏好仍可设置。', loadHosts));
    }
  }
  loadHosts();
  return () => navigationState.save(key, panels.filter(([, node]) => node.open).map(([name]) => name), { token });
}