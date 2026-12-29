// 浏览类页面：首页 / 搜索 / 分类 / 每周必看 / 漫画详情
import {
  api, imgSrc, commentAvatarSrc, commentContentText, commentPageCount, isCommentSpoiler, navigationState,
} from './api.js';
import {
  h, toast, comicCard, comicSkeletons, infiniteList, installPullToRefresh, errorBox, loadingBox,
  installImageRetry, shouldAutoFocusEditable, confirmDialog, openModal, choiceButton, bookViewButton,
} from './ui.js';
import { setting, getLocalHistory, readingPosition, getSearchHistory, addSearchHistory, clearSearchHistory } from './store.js';
import { icon } from './icons.js';
import { trackComic } from './analytics-client.js';
import { replaceCurrentRouteHash, replaceRouteHash, favoritesReturnTarget, returnToFavorites } from './navigation.js';
import { getOfflineChapter, listOfflineChapters, offlineChapterReady } from './offline.js';
import {
  buildSearchQuery, deserializeExcludedTags, filterComics, isComicBlocked,
  normalizeTags, parseSearchSyntax, searchContentWithoutExcludedTags, serializeExcludedTags,
} from './content-filter.js';
import { chooseFolder, copyText, folderEntries } from './content-actions.js';
import { getPreferenceRecommendations } from './recommend.js';

function isAbort(e) { return !!(e && e.name === 'AbortError'); }
function isInactive(ctx) {
  return !!(ctx && (ctx.signal?.aborted || (typeof ctx.isActive === 'function' && !ctx.isActive())));
}

/* ============================== 首页 ============================== */

const promoteFallback = new Map();

function displayBlockTitle(value, fallback = '推荐内容') {
  const title = String(value || '')
    .replace(/右滑看更多|滑看更多|看更多/g, '')
    .replace(/[→]+/g, '')
    .trim();
  return title || fallback;
}

function sectionHeading(title, more, eyebrow = '') {
  const copy = h('div', { class: 'section-title-copy' },
    eyebrow ? h('span', { class: 'eyebrow' }, eyebrow) : null,
    h('h2', null, title),
  );
  const action = more ? h(typeof more === 'function' ? 'button' : 'a', {
    class: 'more', ...(typeof more === 'function' ? { type: 'button', onclick: more } : { href: more }),
    'aria-label': '查看全部' + title,
  }, '全部', icon('chevron-right', 15)) : null;
  return h('div', { class: 'section-title' }, copy, action);
}

// 一整页只用一组观察器。占位卡沿用真实封面比例、行高和用户指定列数，
// 使远处的横条即使还没有创建图片和事件监听，也能直接恢复页面滚动位置。
function homeShelves(cleanups, ctx) {
  const pending = new Map();
  const rails = new Map();
  const key = 'shelves:' + ctx?.entryId;
  const token = navigationState.token();
  const offsets = ctx?.restoreScroll ? navigationState.get(key, 600_000)?.value || {} : {};
  let disposed = false;
  const mount = (strip) => {
    const create = pending.get(strip);
    if (!create || disposed || isInactive(ctx)) return;
    pending.delete(strip);
    observer?.unobserve(strip);
    create();
  };
  const observer = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) mount(entry.target);
    }, { rootMargin: '480px 0px' }) : null;
  const resize = typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
      for (const entry of entries) rails.get(entry.target)?.sync();
    }) : null;
  cleanups.push(() => {
    disposed = true;
    observer?.disconnect();
    resize?.disconnect();
    pending.clear();
    for (const [strip, rail] of rails) {
      offsets[rail.id] = strip.scrollLeft;
      if (rail.id === 'continue' && strip.firstElementChild) {
        const x = strip.scrollLeft + strip.firstElementChild.offsetLeft;
        const aligned = [...strip.children].reduce((a, b) => Math.abs(a.offsetLeft - x) < Math.abs(b.offsetLeft - x) ? a : b);
        offsets.continueAid = aligned.dataset.aid;
      }
      strip.removeEventListener('scroll', rail.sync);
    }
    if (rails.size) navigationState.save(key, offsets, { token });
    rails.clear();
  });
  return (heading, strip, id, items, featured = false) => {
    const move = (direction) => {
      mount(strip);
      strip.scrollBy({ left: direction * Math.max(1, strip.clientWidth * .86),
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    const arrow = (direction, label) => h('button', {
      class: 'shelf-arrow', type: 'button', 'aria-label': label, disabled: true,
      onclick: () => move(direction),
    }, icon(direction < 0 ? 'chevron-left' : 'chevron-right', 17));
    const prev = arrow(-1, '向前滚动书架');
    const next = arrow(1, '向后滚动书架');
    const controls = h('div', { class: 'shelf-controls' }, prev, next);
    // 换批只移动这一栏中已有的卡片，保留滚动位置和其他分类，不额外拉取推荐。
    const shuffle = featured ? h('button', {
      class: 'more shelf-shuffle', type: 'button', hidden: true,
      onclick: () => {
        const step = strip.children[1]?.offsetLeft - strip.firstElementChild.offsetLeft;
        if (!(step > 0)) return;
        const batch = Math.max(1, Math.round(strip.clientWidth / step));
        strip.scrollTo({ left: next.disabled ? 0 : strip.scrollLeft + batch * step,
          behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      },
    }, icon('refresh-cw', 15), '换一批') : null;
    if (shuffle) heading.insertBefore(shuffle, heading.querySelector('.more'));
    heading.append(controls);
    const sync = () => {
      const max = strip.scrollWidth - strip.clientWidth;
      controls.hidden = max <= 2;
      if (shuffle) shuffle.hidden = controls.hidden;
      prev.disabled = strip.scrollLeft <= 2;
      next.disabled = strip.scrollLeft >= max - 2;
    };
    const fill = () => {
      if (items) strip.replaceChildren(...items.map(comicCard));
      rails.set(strip, { id, sync });
      strip.addEventListener('scroll', sync, { passive: true });
      if (id === 'continue' && offsets.continueAid) {
        // 续读刚刚更新后顺序可能改变，优先找回同一本，不把新顺序下的同一像素当作原书。
        const anchor = [...strip.children].find(card => card.dataset.aid === offsets.continueAid);
        if (anchor && !strip.scrollLeft) strip.scrollLeft = anchor.offsetLeft - strip.firstElementChild.offsetLeft;
      } else if (offsets[id]) strip.scrollLeft = offsets[id];
      if (resize) resize.observe(strip);
      else sync();
    };
    if (items && observer) {
      strip.append(h('div', { class: 'comic-card shelf-placeholder', 'aria-hidden': 'true' },
        h('div', { class: 'cover skeleton-block' }), h('div', { class: 'name' }), h('div', { class: 'card-meta' })));
      pending.set(strip, fill);
      observer.observe(strip);
      heading.addEventListener('focusin', () => mount(strip), { once: true });
    } else fill();
  };
}

export function homeView(root, ctx) {
  const cleanups = [];
  let destroyed = false;
  let loadSeq = 0;
  let loadController = null;
  let removePullRefresh = null;
  const clearEffects = () => {
    for (const fn of cleanups.splice(0)) fn();
  };
  const dispose = () => {
    if (destroyed) return;
    destroyed = true;
    loadSeq++;
    loadController?.abort();
    loadController = null;
    removePullRefresh?.();
    removePullRefresh = null;
    clearEffects();
  };
  const page = h('div', { class: 'page home-page' });
  const content = h('div', { class: 'home-content' });
  page.append(content);

  const recentRecords = () => {
    if (setting.hideRecent) return [];
    const seen = new Set();
    return getLocalHistory().filter(item => {
      const aid = String(item.aid || '');
      if (seen.has(aid) || !/^\d+$/.test(aid) || !/^\d+$/.test(item.photoId || aid)) return false;
      seen.add(aid);
      return true;
    }).slice(0, 6);
  };

  const buildContinueStrip = (records, offlineOnly = false) => {
    const strip = h('div', { class: 'hscroll continue-strip', 'aria-label': '继续阅读' });
    for (const it of records) {
      const photoId = it.photoId || it.aid;
      const local = offlineOnly || it.offline;
      const { text, percent } = readingPosition(it, { compact: true });
      const name = it.name || `漫画 ${it.aid}`;
      const href = local ? `#/offline/${it.aid}/${photoId}` : `#/read/${photoId}?aid=${it.aid}`;
      const first = !strip.childElementCount;
      const cover = offlineOnly ? icon('book-open', 48) : h('img', {
        loading: first ? 'eager' : 'lazy', decoding: 'async', fetchpriority: first ? 'high' : 'low', alt: '',
      });
      if (!offlineOnly) installImageRetry(cover, imgSrc(it), { lazy: !first });
      const action = local ? '离线续读' : '继续阅读';
      strip.append(h('a', {
        class: 'comic-card continue-card', href, dataset: { aid: String(it.aid) }, 'aria-label': [action, name, text].filter(Boolean).join('，'),
      }, h('div', { class: 'cover', 'aria-hidden': 'true' }, cover),
        h('div', { class: 'card-copy' },
          h('div', { class: 'name' }, name),
          text ? h('div', { class: 'card-meta' }, text) : null,
          percent != null ? h('div', { class: 'continue-progress' }, h('i', { style: { width: percent + '%' } })) : null,
          h('span', { class: 'cover-action' }, icon('play', 15), action))));
    }
    return strip;
  };

  // 手机只展示一张，点计数也能换到下一本；宽屏保留独立的横向导航。
  const appendRecent = (host, records, offlineOnly = false) => {
    if (!records.length) return null;
    const strip = buildContinueStrip(records, offlineOnly);
    const heading = sectionHeading('继续阅读', offlineOnly ? null : '#/local-history');
    const wrap = h('section', { class: 'continue-section' }, heading, strip);
    if (records.length > 1) {
      let index = 0;
      const count = h('span', null, '1 / ' + records.length);
      const counter = h('button', {
        class: 'continue-next', type: 'button', 'aria-label': '切换下一本续读',
        onclick: () => {
          const target = strip.children[(index + 1) % records.length];
          strip.scrollTo({ left: target.offsetLeft - strip.children[0].offsetLeft,
            behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        },
      }, count, icon('chevron-right', 14));
      strip.addEventListener('scroll', () => {
        const width = strip.children[1].offsetLeft - strip.children[0].offsetLeft;
        if (width <= 0) return;
        const next = Math.max(0, Math.min(records.length - 1, Math.round(strip.scrollLeft / width)));
        if (index !== next) {
          index = next;
          count.textContent = (index + 1) + ' / ' + records.length;
        }
      }, { passive: true });
      wrap.append(counter);
    }
    host.append(wrap);
    return strip;
  };

  const showLoading = () => {
    if (content.children.length) return;
    const resume = globalThis.navigator?.onLine !== false && appendRecent(content, recentRecords());
    content.append(h('div', { class: 'home-loading-grid', role: 'status', 'aria-label': '正在加载首页内容' },
      !resume ? h('div', { class: 'swiper skeleton-block' }) : null,
      h('div', { class: 'hscroll' }, comicSkeletons(6))));
  };

  async function loadHome() {
    const seq = ++loadSeq;
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    showLoading();
    try {
      const res = await api.home(controller.signal);
      if (destroyed || isInactive(ctx) || controller.signal.aborted || seq !== loadSeq) return;
      const homeBlockedTags = normalizeTags([
        ...(setting.blockedTagList || []),
        ...(setting.homeExcludedTags || []),
      ]);
      const blocks = (Array.isArray(res?.data) ? res.data : [])
        .filter(b => b && Array.isArray(b.content) && (!setting.hideRecent || b.type !== 'record'))
        .map((b) => ({ ...b, content: filterComics(b.content || [], homeBlockedTags) }))
        .filter((b) => b.content.length);
      clearEffects();
      const addShelf = homeShelves(cleanups, ctx);
      // 保留首屏已经可以点击的续读卡，不重复创建图片请求或打断正在横滑的手势。
      const continued = content.querySelector('.home-loading-grid') && content.querySelector('.continue-strip');
      if (continued) content.querySelector('.home-loading-grid').remove();
      else content.replaceChildren();
      const strip = continued || appendRecent(content, recentRecords());
      if (strip) addShelf(strip.previousElementSibling, strip, 'continue');

      const featured = blocks[0];
      const firstIsSwiper = !strip && featured?.content.length > 2 && featured.type !== 'record';
      const appendBlock = (block, bi) => {
        const heading = sectionHeading(displayBlockTitle(block.title), blockHref(block));
        if (bi === 0 && firstIsSwiper) {
          content.append(heading, buildSwiper(block.content, cleanups, block.title));
          return;
        }
        const row = h('div', { class: 'hscroll' });
        content.append(heading, row);
        addShelf(heading, row, bi + ':' + (block.id || block.title), block.content, bi === 0);
      };
      if (featured) appendBlock(featured, 0);

      if (setting.preferenceRecommendEnabled) {
        const preferenceHost = h('section', { class: 'preference-recommend', 'aria-live': 'polite' },
          h('div', { class: 'loading-more' }, h('div', { class: 'spinner-sm' }), '正在根据收藏生成推荐…'));
        content.append(preferenceHost);
        const existingIds = new Set(blocks.flatMap((block) => block.content || [])
          .map((item) => String(item?.id ?? item?.aid ?? item?.AID ?? '')).filter(Boolean));
        void getPreferenceRecommendations({
          source: setting.recommendSource === 'network' ? 'network' : 'builtin',
          maxResults: 20,
          signal: controller.signal,
        }).then((recommendation) => {
          if (destroyed || isInactive(ctx) || controller.signal.aborted || seq !== loadSeq) return;
          const recommended = filterComics(recommendation.items || [], homeBlockedTags)
            .filter((item) => {
              const id = String(item?.id ?? item?.aid ?? item?.AID ?? '');
              if (!id || existingIds.has(id)) return false;
              existingIds.add(id); return true;
            });
          if (!recommended.length) {
            preferenceHost.replaceChildren(h('div', { class: 'hint', style: 'padding:8px 2px' },
              '暂时没有可用的偏好推荐；收藏更多带标签的漫画后会自动更新。'));
            return;
          }
          const strip = h('div', { class: 'hscroll' });
          const heading = sectionHeading('猜你喜欢', () => {
            const tag = recommendation.tags?.[0];
            location.hash = tag ? `#/search?q=${encodeURIComponent('+' + tag)}&o=mr` : '#/favorites';
          }, recommendation.source === 'network' ? '账号网络推荐' : '基于收藏标签');
          preferenceHost.replaceChildren(...[
            heading,
            recommendation.tags?.length
              ? h('div', { class: 'hint', style: 'margin:-5px 2px 8px' }, `偏好：${recommendation.tags.slice(0, 5).join(' · ')}`)
              : null,
            strip,
          ].filter(Boolean));
          addShelf(heading, strip, 'preferences', recommended);
        }).catch((error) => {
          if (destroyed || isInactive(ctx) || controller.signal.aborted || isAbort(error) || seq !== loadSeq) return;
          preferenceHost.replaceChildren(h('div', { class: 'hint', style: 'padding:8px 2px' },
            error?.status === 401 ? '登录后可根据收藏生成偏好推荐。' : `偏好推荐暂不可用：${error.message}`));
        });
      }

      blocks.forEach((block, bi) => { if (bi !== 0) appendBlock(block, bi); });
      if (!blocks.length && !setting.preferenceRecommendEnabled) {
        content.append(h('div', { class: 'empty' }, '暂无推荐内容', h('p', null,
          h('a', { class: 'btn', href: '#/category' }, icon('layout-grid', 16), '浏览分类'))));
      }
    } catch (e) {
      if (destroyed || isInactive(ctx) || controller.signal.aborted || isAbort(e) || seq !== loadSeq) return;
      if (content.querySelector('.shelf-controls') && e.status !== 401 && e.status !== 403) {
        toast('刷新失败，保留现有内容');
        return;
      }
      clearEffects();
      content.replaceChildren(errorBox(e.message, loadHome));
      // 不把门禁拒绝当作断网；离线入口不依赖账户、配置或封面请求。
      if (e.status === 401 || e.status === 403 || document.documentElement.dataset.appLocked === '1') return;
      const local = h('div', null, h('a', { class: 'btn primary block', href: '#/downloads' },
        icon('download', 16), '打开离线资料库'));
      content.prepend(local);
      // 历史可能指向已删除的下载；只查近期章节元数据，不拉取图片正文。
      const recent = recentRecords();
      const available = await Promise.all(recent.map(async (it) => {
        if (!/^\d+$/.test(it?.aid) || !/^\d+$/.test(it.photoId || it.aid)) return null;
        const chapter = await getOfflineChapter(it.aid, it.photoId || it.aid).catch(() => null);
        return offlineChapterReady(chapter) ? it : null;
      }));
      if (destroyed || isInactive(ctx) || controller.signal.aborted || seq !== loadSeq
          || document.documentElement.dataset.appLocked === '1' || document.getElementById('app')?.inert) return;
      const ready = available.filter(Boolean);
      if (ready.length) appendRecent(local, ready, true);
    }
  }

  root.append(page);
  removePullRefresh = installPullToRefresh(page, loadHome);
  loadHome();

  // 离开首页时清理轮播定时器，避免在已脱离 DOM 的节点上空转
  return dispose;
}

function blockHref(block) {
  const type = String(block.type || '');
  if (type === 'promote') {
    const id = String(block.id || block.filter_val || '');
    if (id) {
      promoteFallback.set(id, { title: block.title || '首页推荐', content: block.content || [] });
      if (promoteFallback.size > 48) promoteFallback.delete(promoteFallback.keys().next().value);
      return `#/promote/list?id=${encodeURIComponent(id)}&title=${encodeURIComponent(block.title || '首页推荐')}`;
    }
  }
  const category = type === 'category_id' ? block.slug || block.filter_val : type === 'filter' ? block.filter_val : '';
  if (category) {
    return `#/category/list?c=${encodeURIComponent(category)}&o=mr&title=${encodeURIComponent(block.title || '分类更新')}`;
  }
  return `#/search?q=${encodeURIComponent(block.slug || block.title || '')}&o=mr`;
}

export function buildSwiper(items, cleanups = [], contextTitle = '') {
  const swiper = h('div', { class: 'swiper', 'aria-label': '精选内容轮播' });
  const featuredItems = items.slice(0, 6);
  const slideImages = featuredItems.map((item) => imgSrc(item));
  const slidePosters = [];
  let suppressUntil = 0;
  const slides = featuredItems.map((it, i) => {
    const id = String((it && (it.id ?? it.aid ?? it.AID)) || '');
    const canOpen = /^\d+$/.test(id);
    const open = (event) => {
      if (event?.type !== 'keydown' && Date.now() < suppressUntil) { suppressUntil = 0; return; }
      if (canOpen) location.hash = `#/album/${id}`;
    };
    const category = String(it?.category_sub?.title || it?.category?.title || '').trim();
    const author = String(it?.author || '').trim();
    const title = String(it?.name || '精选漫画');
    const posterImg = h('img', {
      alt: '',
      decoding: 'async',
      onerror: () => { posterImg.hidden = true; },
    });
    slidePosters.push(posterImg);
    const s = h('div', {
      class: 'slide' + (i === 0 ? ' on' : ''),
      'aria-roledescription': 'slide',
      'aria-hidden': i === 0 ? 'false' : 'true',
      'aria-label': `${i + 1} / ${Math.min(items.length, 6)}：${title}`,
      ...(canOpen ? {
        role: 'button', tabindex: i === 0 ? '0' : '-1', 'aria-label': `查看${it.name || '漫画'}详情`,
        onclick: open,
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } },
      } : { 'aria-disabled': 'true' }),
    },
      h('div', { class: 'slide-content' },
        h('span', { class: 'slide-kicker' }, category || contextTitle || '精选'),
        h('h2', null, title),
        author ? h('p', null, '作者 · ', author) : null,
        h('span', { class: 'slide-cta' }, '查看详情', icon('arrow-right', 14)),
      ),
      h('div', { class: 'slide-poster', 'aria-hidden': 'true' }, posterImg),
    );
    return s;
  });
  // 背景图不会受 <img loading="lazy"> 控制。只给实际需要显示的 slide
  // 写入 background-image 与前景海报 src，避免首页初次渲染时 6 张大图同时回源。
  const loadSlideBackground = (index) => {
    const slide = slides[index];
    if (!slide || slide.dataset.backgroundReady === 'true') return;
    const source = slideImages[index];
    if (source) {
      slide.style.backgroundImage = `url("${source}")`;
      slidePosters[index]?.setAttribute('src', source);
    }
    slide.dataset.backgroundReady = 'true';
  };
  loadSlideBackground(0);
  const dotButtons = slides.map((_, i) => h('button', {
    class: 'swiper-dot' + (i === 0 ? ' on' : ''),
    type: 'button',
    'aria-label': `切换到第 ${i + 1} 张推荐`,
    'aria-current': i === 0 ? 'true' : 'false',
  }));
  const dots = h('div', { class: 'dots' }, dotButtons);
  const prev = h('button', { class: 'swiper-arrow prev', type: 'button', 'aria-label': '上一张精选内容' }, icon('arrow-left', 17));
  const next = h('button', { class: 'swiper-arrow next', type: 'button', 'aria-label': '下一张精选内容' }, icon('arrow-right', 17));
  const counter = h('span', { class: 'swiper-counter', 'aria-hidden': 'true' }, `1 / ${slides.length}`);
  const controls = h('div', { class: 'swiper-controls' }, prev, dots, counter, next);
  swiper.append(...slides, controls);
  let cur = 0;
  const reducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const show = (nextIndex) => {
    const nextIdx = (nextIndex + slides.length) % slides.length;
    // 目标图先进入加载队列再切换可见态；状态切换后仅预取它的下一张。
    loadSlideBackground(nextIdx);
    slides.forEach((slide, i) => {
      const active = i === nextIdx;
      slide.classList.toggle('on', active);
      slide.setAttribute('aria-hidden', String(!active));
      if (slide.getAttribute('role') === 'button') slide.tabIndex = active ? 0 : -1;
      dots.children[i].classList.toggle('on', active);
      dots.children[i].setAttribute('aria-current', String(active));
    });
    cur = nextIdx;
    counter.textContent = `${cur + 1} / ${slides.length}`;
    if (!globalThis.navigator?.connection?.saveData) loadSlideBackground((nextIdx + 1) % slides.length);
  };
  let visible = typeof IntersectionObserver !== 'function';
  let timer = null;
  let disposed = false;
  const pause = () => { if (timer != null) clearInterval(timer); timer = null; };
  const resume = () => {
    if (!disposed && visible && !document.hidden && !touchTracking && !reducedMotion && !timer
        && !swiper.matches(':hover') && !swiper.contains(document.activeElement)) {
      timer = setInterval(() => show(cur + 1), 5000);
    }
  };
  const resetAutoplay = () => {
    if (timer != null) {
      clearInterval(timer);
      timer = reducedMotion ? null : setInterval(() => show(cur + 1), 5000);
    }
  };
  prev.addEventListener('click', (e) => { e.stopPropagation(); show(cur - 1); resetAutoplay(); });
  next.addEventListener('click', (e) => { e.stopPropagation(); show(cur + 1); resetAutoplay(); });
  dotButtons.forEach((dot, i) => dot.addEventListener('click', (e) => { e.stopPropagation(); show(i); resetAutoplay(); }));

  // 触屏左右横滑切换轮播，同时保持纵向页面滚动顺畅
  let touchStartX = 0;
  let touchStartY = 0;
  let touchDeltaX = 0;
  let touchDeltaY = 0;
  let touchTracking = false;
  const onTouchStart = (e) => {
    suppressUntil = 0;
    if (!e.touches || e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
    touchDeltaX = 0;
    touchDeltaY = 0;
    touchTracking = true;
    pause();
  };
  const onTouchMove = (e) => {
    if (!touchTracking || !e.touches || e.touches.length !== 1) return;
    touchDeltaX = e.touches[0].clientX - touchStartX;
    touchDeltaY = e.touches[0].clientY - touchStartY;
  };
  const onTouchEnd = () => {
    if (!touchTracking) return;
    touchTracking = false;
    if (Math.abs(touchDeltaX) >= 42 && Math.abs(touchDeltaX) > Math.abs(touchDeltaY) * 1.25) {
      suppressUntil = Date.now() + 450;
      show(touchDeltaX < 0 ? cur + 1 : cur - 1);
    }
    resume();
  };
  const onTouchCancel = () => {
    touchTracking = false;
    resume();
  };
  swiper.addEventListener('touchstart', onTouchStart, { passive: true });
  swiper.addEventListener('touchmove', onTouchMove, { passive: true });
  swiper.addEventListener('touchend', onTouchEnd, { passive: true });
  swiper.addEventListener('touchcancel', onTouchCancel, { passive: true });

  swiper.addEventListener('mouseenter', pause);
  swiper.addEventListener('mouseleave', resume);
  swiper.addEventListener('focusin', pause);
  const resumeAfterFocus = (e) => { if (!swiper.contains(e.relatedTarget)) resume(); };
  swiper.addEventListener('focusout', resumeAfterFocus);
  const visibilityChanged = () => {
    if (document.hidden || !visible) pause();
    else resume();
  };
  const visibility = visible ? null : new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    visibilityChanged();
  });
  visibility?.observe(swiper);
  document.addEventListener?.('visibilitychange', visibilityChanged);
  resume();
  cleanups.push(() => {
    disposed = true;
    pause();
    visibility?.disconnect();
    document.removeEventListener?.('visibilitychange', visibilityChanged);
    swiper.removeEventListener('touchstart', onTouchStart);
    swiper.removeEventListener('touchmove', onTouchMove);
    swiper.removeEventListener('touchend', onTouchEnd);
    swiper.removeEventListener('touchcancel', onTouchCancel);
    swiper.removeEventListener('mouseenter', pause);
    swiper.removeEventListener('mouseleave', resume);
    swiper.removeEventListener('focusin', pause);
    swiper.removeEventListener('focusout', resumeAfterFocus);
  });
  return swiper;
}

/* ============================== 搜索 ============================== */

const ORDERS = [
  ['mr', '最新'], ['mv', '最多收藏'], ['mp', '最多图片'], ['tf', '最多爱心'],
];

const CATEGORY_ORDERS = [
  ['', '最新'], ['tf', '最多爱心'], ['mv', '总排行'],
  ['mv_m', '月排行'], ['mv_w', '周排行'], ['mv_t', '日排行'],
];

// 返回搜索/分类/推荐列表时，直接重放同一个历史条目的连续分页，不串行回源。
// 仅保留卡片展示字段，沿用 navigationState 的内存、认证世代和淘汰上限。
function browseList(ctx, filters, load, { count, empty } = {}) {
  const key = 'browse:' + ctx?.entryId;
  const query = JSON.stringify([filters, setting.blockedTagList]);
  const token = navigationState.token();
  const snapshot = ctx?.restoreScroll ? navigationState.get(key, 5 * 60_000) : null;
  const pages = snapshot?.value.query === query ? snapshot.value.pages : [];
  let timestamp = pages.length ? snapshot.timestamp : 0;
  let changed = false;
  const seen = new Set();
  let autoLoad = true;
  let filtered = false;
  function renderPage({ items, hasMore, excluded }) {
    filtered = !!excluded;
    const visible = items.filter((item) => {
      const id = String(item?.id ?? item?.aid ?? item?.AID ?? '');
      if (!/^\d+$/.test(id)) return false;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    // 上游可能重复末页，或整页被本地排除。不能由空哨兵无限请求，
    // 也不能据此断定后面没有结果；保留手动继续按钮。
    if (count) count.textContent = (hasMore ? '已载 ' : '') + seen.size + ' 部';
    autoLoad = visible.length > 0;
    return { items: visible.map(comicCard), hasMore };
  }
  const list = infiniteList(async (p, signal) => {
    const result = await load(p, signal);
    if (signal.aborted || isInactive(ctx)) return { items: [], hasMore: false };
    if (p === 1) {
      pages.length = 0;
      seen.clear();
      timestamp = Date.now();
    }
    if (pages.length === p - 1 && p <= 20 && result.cacheable !== false) {
      const items = result.items.filter(Boolean).map((item) => ({
        id: item.id ?? item.aid ?? item.AID, name: item.name, author: item.author,
        image: imgSrc(item), category: item.category_sub?.title || item.category?.title || item.category,
      }));
      pages.push({ items, hasMore: result.hasMore, excluded: result.excluded });
      changed = true;
    }
    return renderPage(result);
  }, {
    initialPages: () => pages.map(renderPage),
    autoLoad: () => autoLoad,
    empty: () => empty?.(filtered) || (filtered
      ? h('div', { class: 'empty grid-empty' }, '本页内容已被屏蔽', h('a', { class: 'btn', href: '#/blocked-tags' }, '查看设置'))
      : null),
  });
  return {
    root: list.root,
    destroy() {
      list.destroy();
      if (changed && pages.length && ctx?.entryId != null) {
        navigationState.save(key, { query, pages }, { token, timestamp });
      }
    },
  };
}

export function searchView(root, params, ctx, desktopSlot) {
  const rawQuery = params.get('q') || '';
  const parsedQuery = parseSearchSyntax(rawQuery);
  const q = searchContentWithoutExcludedTags(rawQuery);
  let o = params.get('o') || 'mr';
  let excludedTags = normalizeTags([
    ...parsedQuery.excludes,
    ...deserializeExcludedTags(params.get('exclude')),
  ]);
  const page = h('div', { class: 'page search-page search-results' });
  // 手机端进入/恢复空搜索页时不由脚本打开编辑会话，避免 iOS WebKit
  // 持续显示“粘贴”菜单；用户主动点输入框后仍可正常输入。
  let autoFocusPending = (!ctx || ctx.navigationType !== 'history') && shouldAutoFocusEditable();

  const navigateSearch = (value, nextExcluded = excludedTags, order = o) => {
    const parsed = parseSearchSyntax(value);
    const visible = searchContentWithoutExcludedTags(value);
    const excluded = normalizeTags([...nextExcluded, ...parsed.excludes]);
    if (!visible) return;
    location.hash = searchHref(visible, order, excluded);
  };

  // 筛选项只重绘自己的区域：输入框保留未提交的文字、选区及输入法状态。
  const searchBar = buildSearchBar(q, (v) => navigateSearch(v, excludedTags, q ? o : 'mr'));
  const filters = h('div');
  page.append(searchBar, filters);
  root.append(page);
  // 同一个表单常驻顶栏。触屏旋转、跨断点、切换条件都不重建输入框或丢失中文组合状态。
  const draftKey = 'search-draft:' + ctx?.entryId;
  const draftToken = navigationState.token();
  const draft = ctx?.restoreScroll && !setting.hideRecent ? navigationState.get(draftKey, 300_000)?.value : null;
  const input = searchBar.searchInput;
  if (draft && draft.q === q) {
    input.value = draft.value;
    input.dispatchEvent(new Event('input'));
    input.setSelectionRange(draft.start, draft.end);
    if (!q) excludedTags = normalizeTags(draft.tags);
  }
  if (desktopSlot) desktopSlot.append(searchBar);
  ctx?.signal?.addEventListener('abort', () => {
    if (!setting.hideRecent && ctx?.entryId != null && input.value.length <= 2048) {
      navigationState.save(draftKey, {
        q, value: input.value, start: input.selectionStart, end: input.selectionEnd, tags: excludedTags,
      }, { token: draftToken });
    }
    searchBar.remove();
  }, { once: true });

  const changeExclusions = tags => {
    if (isInactive(ctx)) return;
    excludedTags = tags;
    if (q) {
      replaceCurrentRouteHash(searchHref(q, o, tags));
      renderResults();
    } else renderLanding();
    filters.querySelector('.search-exclude-toggle')?.focus({ preventScroll: true });
  };
  function renderLanding() {
    if (autoFocusPending) {
      autoFocusPending = false;
      requestAnimationFrame(() => {
        if (searchBar.isConnected && !ctx?.signal?.aborted) searchBar.searchInput?.focus({ preventScroll: true });
      });
    }
    const editor = searchExclusions(excludedTags, changeExclusions);
    filters.replaceChildren(
      h('div', { class: 'tool-line' }, h('h1', { class: 'search-heading' }, '找作品'), editor.button),
      editor.tags,
    );
    const hist = setting.hideRecent ? [] : getSearchHistory();
    if (hist.length) {
      const clear = async () => {
        if (!await confirmDialog({ title: '清空最近搜索？', message: '仅删除这台设备上的搜索记录。', danger: true })) return;
        if (isInactive(ctx)) return;
        clearSearchHistory();
        renderLanding();
      };
      filters.append(sectionHeading('最近搜索'),
        h('div', { class: 'history-tags' }, hist.map(t =>
          h('a', { class: 'chip', href: searchHref(t, 'mr', excludedTags) }, t))));
      filters.querySelector('.section-title').append(h('button', { class: 'more', type: 'button', onclick: clear }, icon('trash-2', 16), '清空'));
    }
    filters.append(h('div', { class: 'search-paths' }, [
      ['#/category', 'layout-grid', '浏览分类'], ['#/week', 'calendar-days', '每周必看'], ['#/popular', 'chart', '本站人气'],
    ].map(([href, symbol, text]) => h('a', { href }, icon(symbol, 21), text))),
    h('div', { class: 'hint search-tips' }, '支持作者、编号、+标签 和 -排除标签'));
  }
  if (!q) {
    renderLanding();
    return;
  }

  addSearchHistory(q);
  let list;
  const fetchPage = async (p, signal) => {
    const allExcludedTags = normalizeTags([...(setting.blockedTagList || []), ...excludedTags]);
    const res = await api.search(buildSearchQuery(q, allExcludedTags), o, p, signal);
    const data = res.data || {};
    if (data.redirect_aid && /^\d+$/.test(String(data.redirect_aid)) && p === 1) {
      // 数字 ID 也要尊重排除标签；详情请求失败时保持原有直达行为。
      let blocked = false;
      if (allExcludedTags.length) {
        try {
          const detail = await api.cachedAlbum(data.redirect_aid, signal);
          blocked = isComicBlocked(detail.data || {}, allExcludedTags);
        } catch (e) {
          if (isAbort(e)) throw e;
        }
      }
      if (signal.aborted || isInactive(ctx)) return { items: [], hasMore: false };
      if (blocked) toast('该漫画命中排除标签，已隐藏');
      else replaceRouteHash(`#/album/${data.redirect_aid}`);
      return { items: [], hasMore: false, excluded: blocked, cacheable: false };
    }
    const source = Array.isArray(data.content) ? data.content : [];
    const items = filterComics(source, allExcludedTags);
    return {
      items, excluded: source.length > 0 && !items.length,
      hasMore: source.length >= 20,
    };
  };
  const layout = bookViewButton(page, 'search');
  const renderResults = () => {
    list?.destroy();
    const editor = searchExclusions(excludedTags, changeExclusions);
    const order = choiceButton('排序', ORDERS, o, { onChange: next => {
      o = next;
      replaceCurrentRouteHash(searchHref(q, o, excludedTags));
      renderResults();
      filters.querySelector('.search-sort')?.focus({ preventScroll: true });
    }, className: 'search-sort' });
    const count = h('span', { class: 'result-count', role: 'status' });
    list = browseList(ctx, ['search', q, o, excludedTags], fetchPage, {
      count,
      empty: filtered => h('div', { class: 'empty grid-empty' }, icon('search', 36),
        h('strong', null, filtered ? '这一页的作品已被过滤' : '没有找到匹配作品'),
        excludedTags.length ? h('button', { class: 'btn', type: 'button', onclick: () => changeExclusions([]) }, '清除本次排除')
          : filtered ? h('a', { class: 'btn', href: '#/blocked-tags' }, '查看屏蔽设置')
            : h('a', { class: 'btn', href: '#/category' }, '去分类看看')),
    });
    filters.replaceChildren(
      h('div', { class: 'tool-line result-tools' }, order, editor.button, count, layout),
      editor.tags, list.root);
  };
  renderResults();
  return () => list.destroy();
}

function buildSearchBar(value, onSubmit) {
  const clearBtn = h('button', {
    class: 'search-input-clear', type: 'button', hidden: !value,
    title: '清空输入', 'aria-label': '清空输入',
  }, icon('x', 16));
  const input = h('input', {
    class: 'input', 'aria-label': '搜索漫画、作者、标签或编号', enterkeyhint: 'search',
    placeholder: '搜索漫画、作者或编号',
    value,
    oninput: () => { clearBtn.hidden = !input.value; },
    onkeydown: (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (input.value) clearBtn.click();
      else input.blur();
    },
  });
  clearBtn.addEventListener('click', () => {
    input.value = '';
    clearBtn.hidden = true;
    input.focus();
  });
  let composing = false;
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; });
  const form = h('form', { class: 'search-form', role: 'search', onsubmit: e => {
    e.preventDefault();
    if (!composing && input.value.trim()) onSubmit(input.value.trim());
  } },
    h('div', { class: 'search-input-wrap' }, input, clearBtn),
    h('button', { class: 'btn primary', type: 'submit' }, '搜索'));
  const bar = h('div', { class: 'search-bar' }, form);
  bar.searchInput = input;
  return bar;
}

function searchHref(q, order, excludedTags) {
  const encodedExcluded = serializeExcludedTags(excludedTags);
  return `#/search?q=${encodeURIComponent(q)}&o=${encodeURIComponent(order || 'mr')}`
    + (encodedExcluded ? `&exclude=${encodeURIComponent(encodedExcluded)}` : '');
}

function searchExclusions(active, onChange) {
  const removeTag = (tags, value) => tags.filter(item => item !== value);
  const chips = (tags, remove) => tags.map(value => h('button', {
    class: 'chip active', type: 'button', 'aria-label': '移除排除标签 ' + value, title: '移除 ' + value,
    onclick: () => remove(value),
  }, value, icon('x', 14)));
  const global = normalizeTags(setting.blockedTagList);
  const edit = event => {
    let draft = active.slice();
    const input = h('input', { class: 'input', 'aria-label': '添加排除标签', placeholder: '空格或逗号分隔', enterkeyhint: 'done' });
    const selected = h('div', { class: 'history-tags' });
    const show = () => selected.replaceChildren(...chips(draft, value => {
      draft = removeTag(draft, value);
      show();
    }));
    const add = () => {
      draft = normalizeTags([...draft, ...input.value.split(/[\s,，、/|]+/)]);
      input.value = '';
      show();
    };
    const form = h('form', { class: 'search-exclude-head', onsubmit: event => { event.preventDefault(); add(); } },
      input, h('button', { class: 'btn', type: 'submit' }, '添加'));
    show();
    const templates = (Array.isArray(setting.blockedTagTemplateList) ? setting.blockedTagTemplateList : [])
      .map((template, index) => ({
        name: String(template?.name || '排除模板 ' + (index + 1)),
        tags: normalizeTags(template?.tagList || template?.tags),
      })).filter(template => template.tags.length);
    const apply = h('button', { type: 'button', class: 'btn primary', onclick: () => {
      add();
      dialog.close();
      if (serializeExcludedTags(active) !== serializeExcludedTags(draft)) onChange(draft);
    } }, '应用');
    const dialog = openModal({
      title: '排除标签', initialFocus: input, trigger: event.currentTarget,
      body: h('div', { class: 'search-exclude-card' }, form, selected,
        templates.length ? h('div', { class: 'history-tags' }, templates.map(template => h('button', {
          class: 'chip', type: 'button', title: template.tags.join('、'),
          onclick: () => { draft = normalizeTags([...draft, ...template.tags]); show(); },
        }, template.name))) : null,
        global.length ? h('a', { class: 'tool-action', href: '#/blocked-tags' }, '全局屏蔽 ' + global.length + ' 项', icon('chevron-right', 15)) : null),
      actions: [h('button', { class: 'btn ghost', type: 'button', onclick: () => {
        input.value = ''; draft = []; show();
      } }, '清空'), apply],
    });
  };
  const button = h('button', {
    class: 'tool-action search-exclude-toggle' + (active.length ? ' active' : ''),
    type: 'button', 'aria-haspopup': 'dialog', onclick: edit,
  }, icon('sliders', 17), active.length ? '排除 ' + active.length : '排除标签');
  const tags = h('div', { class: 'chips search-exclusions', 'aria-label': '已排除' },
    chips(active, value => onChange(removeTag(active, value))));
  return { button, tags };
}

/* ============================== 分类 ============================== */

function categoryHref(slug, order = '', title = '分类作品') {
  return `#/category/list?c=${encodeURIComponent(slug || '')}&o=${encodeURIComponent(order)}&title=${encodeURIComponent(title)}`;
}

function revealChoice(row, item) {
  if (!item || !row.isConnected) return;
  const left = item.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
  if (left < row.scrollLeft || left + item.offsetWidth > row.scrollLeft + row.clientWidth) {
    row.scrollLeft = left - (row.clientWidth - item.offsetWidth) / 2;
  }
}

export function categoryView(root, ctx) {
  const page = h('div', { class: 'page category-page' });
  const content = h('div');
  page.append(h('h1', { class: 'browse-title' }, '分类'), content);
  root.append(page);
  let destroyed = false;
  let loadController;
  let preview;
  let observer;
  const key = 'category-selection:' + ctx?.entryId;
  const token = navigationState.token();
  const saved = ctx?.restoreScroll && navigationState.get(key, 300_000)?.value;
  const opened = new Set(saved?.opened || []);
  let order = CATEGORY_ORDERS.some(([value]) => value === saved?.order) ? saved.order : '';
  const disclosure = (name, label, children) => h('details', {
    class: 'disclosure', open: opened.has(name),
    ontoggle: e => { if (e.currentTarget.open) opened.add(name); else opened.delete(name); },
  }, h('summary', null, label, icon('chevron-down', 18)), children);
  const link = (cat, child) => {
    const slug = [cat.slug, child?.slug].filter(Boolean).join('_');
    const title = [cat.name, child?.name || child?.slug].filter(Boolean).join(' · ') || '分类作品';
    return cat.type === 'slug' || String(cat.id) === '0'
      ? categoryHref(slug, '', title) : searchHref(title, 'mr', []);
  };

  // 排行只是当前筛选的前一屏；其他维度不会预取，失败也不影响分类入口。
  function ranking() {
    const more = h('a', { class: 'more' }, '全部', icon('chevron-right', 15));
    const tabs = h('div', { class: 'chips rank-choices', 'aria-label': '分类排行维度' });
    const list = h('div', { class: 'rank-preview' });
    const group = h('section', { class: 'category-ranking' },
      h('div', { class: 'section-title' }, h('h2', null, '分类排行'), more), tabs, list);
    const sync = () => {
      more.href = categoryHref('', order, '分类排行');
      for (const button of tabs.children) {
        const active = button.dataset.order === order;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
        if (active) revealChoice(tabs, button);
      }
    };
    async function show() {
      observer?.disconnect();
      preview?.abort();
      const controller = new AbortController();
      preview = controller;
      sync();
      list.replaceChildren(h('div', { class: 'grid', 'aria-label': '正在加载排行' }, comicSkeletons(6)));
      try {
        const result = await api.categoryFilter('', order, 1, controller.signal);
        if (destroyed || isInactive(ctx) || controller.signal.aborted || preview !== controller) return;
        const raw = Array.isArray(result?.data?.content) ? result.data.content : [];
        const items = filterComics(raw, setting.blockedTagList || []).slice(0, 6);
        list.replaceChildren(items.length ? h('div', { class: 'grid' }, items.map(comicCard))
          : h('div', { class: 'empty' }, raw.length ? '本页作品已被屏蔽' : '这个维度暂时没有作品',
            h('a', { class: 'btn', href: more.getAttribute('href') }, '查看完整列表')));
      } catch (error) {
        if (destroyed || isInactive(ctx) || controller.signal.aborted || isAbort(error)) return;
        list.replaceChildren(errorBox(error.message, show));
      }
    }
    tabs.append(...CATEGORY_ORDERS.map(([value, label]) => h('button', {
      class: 'chip', type: 'button', dataset: { order: value }, onclick: () => {
        if (order === value) return;
        order = value;
        show();
      },
    }, label.replace('排行', '榜'))));
    content.append(group);
    sync();
    if (typeof IntersectionObserver === 'function') {
      const watch = new IntersectionObserver(entries => {
        if (watch !== observer || destroyed || !group.isConnected || !entries.some(e => e.isIntersecting)) return;
        show();
      }, { rootMargin: '100px 0px' });
      observer = watch;
      watch.observe(group);
    } else show();
  }

  const load = async () => {
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    const refreshing = !!content.querySelector('.category-ranking');
    if (!refreshing) content.replaceChildren(h('div', { class: 'category-grid', 'aria-label': '正在加载分类' },
      Array.from({ length: 6 }, () => h('div', { class: 'category-tile skeleton-block', 'aria-hidden': 'true' }))));
    try {
      const res = await api.categories(controller.signal);
      if (destroyed || isInactive(ctx) || controller.signal.aborted) return;
      const data = res.data || {};
      const cats = (Array.isArray(data.categories) ? data.categories : []).filter(c => c && c.name);
      preview?.abort();
      observer?.disconnect();
      content.replaceChildren();
      if (cats.length) {
        const symbols = ['layout-grid', 'book-open', 'star', 'calendar-days', 'smartphone', 'search'];
        content.append(h('div', { class: 'category-grid' }, cats.map((cat, i) => h('a', {
          class: 'category-tile', href: link(cat),
        }, h('span', { class: 'category-icon' }, icon(symbols[i % symbols.length], 22)),
        h('span', { class: 'category-name' }, String(cat.name),
          cat.total_albums ? h('small', null, fmt(cat.total_albums) + ' 部') : null),
        icon('chevron-right', 16)))));
        const sections = [];
        for (const cat of cats) {
          const children = cat.sub_categories || cat.subCategories;
          if (!Array.isArray(children) || !children.length || !(cat.type === 'slug' || String(cat.id) === '0')) continue;
          sections.push(h('section', null, h('h3', null, String(cat.name)),
            h('div', { class: 'chips tag-cloud' }, h('a', { class: 'chip', href: link(cat) }, '全部'),
              children.filter(c => c?.slug).map(child => h('a', {
                class: 'chip', href: link(cat, child),
              }, String(child.name || child.slug))))));
        }
        if (sections.length) content.append(disclosure('children', '细分分类', sections));
      }
      const tags = normalizeTags((Array.isArray(data.blocks) ? data.blocks : []).flatMap(b =>
        Array.isArray(b?.content) ? b.content.map(t => typeof t === 'string' ? t : t?.name).filter(Boolean) : []));
      if (tags.length) content.append(disclosure('tags', '热门标签',
        h('div', { class: 'chips tag-cloud' }, tags.map(t => h('a', { class: 'chip', href: searchHref(t, 'mr', []) }, t)))));
      ranking();
    } catch (error) {
      if (destroyed || isInactive(ctx) || controller.signal.aborted || isAbort(error)) return;
      if (refreshing && error.status !== 401 && error.status !== 403) toast('刷新失败，保留原分类');
      else content.replaceChildren(errorBox(error.message, load));
    }
  };
  const removePullRefresh = installPullToRefresh(page, load);
  load();
  return () => {
    destroyed = true;
    navigationState.save(key, { order, opened: [...opened] }, { token });
    loadController?.abort();
    preview?.abort();
    observer?.disconnect();
    removePullRefresh();
  };
}

export function categoryListView(root, params, ctx) {
  const c = params.get('c') || '';
  const requested = params.get('o') || '';
  const o = CATEGORY_ORDERS.some(([value]) => value === requested) ? requested : '';
  const title = params.get('title') || '分类作品';
  const page = h('div', { class: 'page search-page browse-collection' });
  const count = h('span', { class: 'browse-count', role: 'status' });
  page.append(h('h1', { class: 'browse-title' }, title),
    h('div', { class: 'tool-line' },
      choiceButton('分类排序', CATEGORY_ORDERS, o, { href: value => categoryHref(c, value, title) }),
      count, bookViewButton(page, 'category')));
  root.append(page);
  const list = browseList(ctx, ['category', c, o], async (p, signal) => {
    const res = await api.categoryFilter(c, o, p, signal);
    const source = Array.isArray(res.data?.content) ? res.data.content : [];
    const items = filterComics(source, setting.blockedTagList || []);
    return { items, hasMore: source.length >= 20, excluded: source.length > 0 && !items.length };
  }, { count });
  page.append(list.root);
  return list.destroy;
}

/* ============================== 首页推广列表 ============================== */

export function promoteListView(root, params, ctx) {
  const id = params.get('id') || '';
  const fallback = promoteFallback.get(id);
  const title = params.get('title') || (fallback && fallback.title) || '首页推荐';
  const page = h('div', { class: 'page search-page browse-collection' });
  const count = h('span', { class: 'browse-count', role: 'status' });
  page.append(h('h1', { class: 'browse-title' }, title),
    h('div', { class: 'tool-line' }, h('span', { class: 'browse-source' }, '专题作品'), count, bookViewButton(page, 'promote')));
  root.append(page);

  if (!id) {
    page.append(errorBox('缺少推荐分类 ID'));
    return;
  }

  let fallbackUsed = false;
  const list = browseList(ctx, ['promote', id], async (p, signal) => {
    try {
      const res = await api.promoteList(id, p, signal);
      const data = res.data || {};
      const content = data.content || data.list || [];
      const visible = filterComics(content, setting.blockedTagList || []);
      const total = Number(data.total) || 0;
      return {
        items: visible,
        hasMore: total ? p * 20 < total : content.length >= 20,
        excluded: content.length > 0 && !visible.length,
      };
    } catch (e) {
      // 旧版后端尚无 promote_list 时，至少展示首页已取得的这一组内容。
      if (!fallbackUsed && p === 1 && fallback && fallback.content.length && !isAbort(e)
          && e.status !== 401 && e.status !== 403) {
        fallbackUsed = true;
        toast('完整列表暂不可用，已显示首页缓存内容');
        const visibleFallback = filterComics(fallback.content, setting.blockedTagList || []);
        return { items: visibleFallback, hasMore: false, excluded: !visibleFallback.length, cacheable: false };
      }
      throw e;
    }
  }, { count });
  page.append(list.root);
  return list.destroy;
}

/* ============================== 每周必看 ============================== */

export function weekView(root, params, ctx) {
  const page = h('div', { class: 'page week-page search-page' });
  const content = h('div', null, loadingBox());
  page.append(content);
  root.append(page);
  let destroyed = false;
  let loadController = null;
  let loadSeq = 0;
  let reloadCurrent = null;
  const removePullRefresh = installPullToRefresh(page, () => reloadCurrent?.() || Promise.resolve());

  const dispose = () => {
    if (destroyed) return;
    destroyed = true;
    removePullRefresh();
    if (loadController) loadController.abort();
    loadController = null;
  };

  (async () => {
    try {
      const res = await api.week(ctx && ctx.signal);
      if (destroyed || isInactive(ctx)) return;
      const data = res.data || {};
      const categories = (Array.isArray(data.categories) ? data.categories : []).filter(c => c?.id != null);
      const types = (Array.isArray(data.type) ? data.type : []).filter(t => t?.id != null);
      const choice = (values, requested) => String(values.find(item => String(item.id) === requested)?.id ?? values[0]?.id ?? '');
      let curCat = choice(categories, params.get('id'));
      let curType = choice(types, params.get('type'));
      const periodSelect = h('select', {
        class: 'input', id: 'week-period', 'aria-label': '选择周榜期数', hidden: categories.length === 0,
      }, categories.map((c, i) => h('option', {
        value: String(c.id), selected: String(c.id) === curCat,
      }, weekLabel(c, i))));
      const typeChips = h('div', { class: 'chips week-types', 'aria-label': '每周类型' },
        types.map(t => h('button', {
          class: 'chip', type: 'button', dataset: { value: String(t.id) },
          onclick: () => {
            if (curType === String(t.id)) return;
            curType = String(t.id);
            renderTypes();
            load(1);
          },
        }, String(t.title || t.name || t.id))));
      const listWrap = h('div');
      const pagerWrap = h('div');
      content.replaceChildren(
        h('h1', { class: 'browse-title' }, '每周必看'),
        h('div', { class: 'week-toolbar' }, typeChips, periodSelect, bookViewButton(page, 'week')),
        listWrap, pagerWrap,
      );
      function renderTypes() {
        for (const button of typeChips.children) {
          const active = button.dataset.value === curType;
          button.classList.toggle('active', active);
          button.setAttribute('aria-pressed', String(active));
          if (active) revealChoice(typeChips, button);
        }
      }
      periodSelect.addEventListener('change', () => {
        curCat = periodSelect.value;
        load(1);
      });

      async function load(p = 1, refresh = false) {
        if (destroyed || isInactive(ctx)) return;
        const retain = refresh && listWrap.querySelector('.grid a');
        reloadCurrent = () => load(p, true);
        const seq = ++loadSeq;
        if (loadController) loadController.abort();
        const controller = new AbortController();
        loadController = controller;
        if (!retain) {
          listWrap.replaceChildren(h('div', { class: 'grid', 'aria-label': '正在加载每周必看' }, comicSkeletons()));
          pagerWrap.replaceChildren();
        }
        replaceCurrentRouteHash(`#/week?id=${encodeURIComponent(curCat)}&type=${encodeURIComponent(curType)}`
          + (p > 1 ? '&page=' + p : ''));
        try {
          const r = await api.weekFilter(curCat, curType, p, controller.signal);
          if (destroyed || isInactive(ctx) || controller.signal.aborted || seq !== loadSeq) return;
          const d = r.data || {};
          const rawItems = Array.isArray(d.list) ? d.list : [];
          pagerWrap.replaceChildren();
          const items = filterComics(rawItems, setting.blockedTagList || []);
          listWrap.replaceChildren(items.length ? h('div', { class: 'grid' }, items.map(comicCard))
            : h('div', { class: 'empty' }, h('div', { class: 'big' }, icon('calendar-days', 40)),
              rawItems.length ? '本页作品已被筛选条件隐藏' : '该期暂无内容',
              rawItems.length ? h('a', { class: 'btn', href: '#/blocked-tags' }, '查看屏蔽设置') : null,
              p > 1 ? h('button', { class: 'btn', type: 'button', onclick: () => load(1) }, '回到第一页') : null));
          const total = Number(d.total) || 0;
          const pages = Math.max(1, Math.ceil(total / 20));
          if (pages > 1) {
            const { pager } = await import('./ui.js');
            if (destroyed || isInactive(ctx) || controller.signal.aborted || seq !== loadSeq) return;
            pagerWrap.replaceChildren(pager({
              page: p,
              total: pages,
              onChange: (np) => {
                load(np);
                listWrap.scrollIntoView({ block: 'start' });
              },
            }));
          }
        } catch (e) {
          if (destroyed || isInactive(ctx) || controller.signal.aborted || isAbort(e) || seq !== loadSeq) return;
          if (retain && e.status !== 401 && e.status !== 403) toast('刷新失败，保留原列表');
          else listWrap.replaceChildren(errorBox(e.message, () => load(p)));
        } finally {
          if (loadController === controller) loadController = null;
        }
      }

      renderTypes();
      const pageNo = Number(params.get('page'));
      load(Number.isSafeInteger(pageNo) && pageNo > 0 && pageNo <= 10000 ? pageNo : 1);
    } catch (e) {
      if (destroyed || isInactive(ctx) || isAbort(e)) return;
      content.replaceChildren(errorBox(e.message, () => ctx?.refresh?.()));
    }
  })();

  return dispose;
}

function weekLabel(c, index) {
  const title = String(c.title || '').trim();
  const time = String(c.time || '').trim();
  return title || time || (c.id != null && String(c.id) ? `第 ${c.id} 期` : `第 ${index + 1} 期`);
}

/* ============================== 漫画详情 ============================== */

/**
 * 详情页渲染后，在空闲时预取最可能阅读的章节（本地历史的续读章节，否则第一章）。
 * 服务端会把章节清单缓存 10 分钟，点击“开始/继续阅读”时即可命中，省去一次
 * 数秒的上游请求。离线续读、省流量模式或页面已离开时不预取；失败静默忽略。
 */
function prefetchLikelyChapter(id, series, localRec, ctx) {
  if (localRec?.offline || ctx?.restoreScroll) return;
  const localPhotoId = String(localRec?.photoId || '');
  const firstId = String(series[0]?.id || '');
  const target = /^\d+$/.test(localPhotoId) ? localPhotoId : (/^\d+$/.test(firstId) ? firstId : String(id));
  if (!/^\d+$/.test(target)) return;
  const shunt = ['1', '2', '3', '4'].includes(String(setting.shunt)) ? String(setting.shunt) : '1';
  const timer = setTimeout(() => {
    if (isInactive(ctx) || document.hidden) return;
    // 服务端缓存加载独立于单个请求，离开详情即可取消浏览器侧等待。
    api.prefetchChapter(target, shunt, ctx?.signal).catch(() => {});
  }, 600);
  ctx?.signal?.addEventListener('abort', () => clearTimeout(timer), { once: true });
}

export async function albumView(root, id, ctx) {
  const page = h('div', { class: 'page album-body' });
  const loading = loadingBox('正在获取详情…');
  page.append(loading);
  root.append(page);
  const pendingChecks = new Set();
  const refreshNotice = h('button', {
    class: 'btn block navigation-update', type: 'button', hidden: true, 'aria-live': 'polite',
    onclick: () => {
      if (refreshBtn.hidden) return toast('请先完成选章，再刷新详情');
      if (pendingChecks.size) refreshBtn.click();
      else ctx?.refresh?.();
    },
  }, '章节或详情有更新，点击刷新');

  let data;
  let analyticsProof;
  try {
    const res = await api.cachedAlbum(id, ctx && ctx.signal, {
      onUpdate: () => { if (!isInactive(ctx)) refreshNotice.hidden = false; },
    });
    if (isInactive(ctx)) return;
    data = res && res.data;
    analyticsProof = res?.analyticsProof;
  } catch (e) {
    if (isInactive(ctx)) return;
    if (isAbort(e)) { ctx?.refresh?.(); return; }
    page.replaceChildren(errorBox(e.message, () => ctx?.refresh?.()));
    return;
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    page.replaceChildren(errorBox('详情数据格式异常，请稍后重试', () => ctx?.refresh?.()));
    return;
  }

  // 上游 author 可能为数组或字符串
  const safeText = (value, fallback = '') => (typeof value === 'string' || typeof value === 'number'
    ? String(value).trim() : fallback);
  const authors = (Array.isArray(data.author) ? data.author : [data.author]).map((item) => safeText(item)).filter(Boolean);
  const category = safeText(data.category_sub?.title || data.category?.title
    || (typeof data.category === 'string' ? data.category : ''));
  const albumName = safeText(data.name) || `漫画 ${id}`;
  const description = safeText(data.description);
  const tags = [...(Array.isArray(data.tags) ? data.tags : []),
    ...(Array.isArray(data.actors) ? data.actors : []),
    ...(Array.isArray(data.works) ? data.works : [])].map((item) => safeText(item)).filter(Boolean);
  const series = (Array.isArray(data.series) ? data.series : [])
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .slice().sort((a, b) => Number(a.sort) - Number(b.sort));
  const relatedList = (Array.isArray(data.related_list) ? data.related_list : [])
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item));
  const multiChapter = series.length > 1 || (series.length > 0 && Number(data.series_id) > 0);
  const localRec = getLocalHistory().find((it) => String(it.aid || it.AID) === String(id));
  const localPhotoId = String(localRec?.photoId || '');
  const firstId = String(series.find((item) => /^\d+$/.test(item.id))?.id || id);
  const lastIndex = series.findIndex((item) => String(item.id) === localPhotoId);
  const canContinue = /^\d+$/.test(localPhotoId) && (localRec.offline || !multiChapter || lastIndex >= 0)
    && (localPhotoId !== firstId || localRec.page > 0 || localRec.offline);
  const commentsTitle = h('h2', { class: 'section-title comments-heading', tabindex: '-1' }, `评论 (${fmt(data.comment_total)})`);

  const coverSrc = imgSrc({
    id,
    image: data.image,
    cover: data.cover,
    cover_url: data.cover_url,
    coverUrl: data.coverUrl,
  });
  const coverImage = h('img', { alt: albumName, fetchpriority: 'high' });
  const title = h('h1', null, albumName);
  const more = h('button', {
    class: 'icon-btn album-more', type: 'button', 'aria-label': '更多作品操作', 'aria-haspopup': 'dialog',
    onclick: openMore,
  }, icon('more', 22));
  const context = h('div', { class: 'album-context' }, h('span', null, '作品详情'), more);
  const heading = h('div', { class: 'album-title' }, title, ctx?.header ? ctx.header(context) : context);
  const chapterHeading = h('div', { class: 'section-title chapter-section-title', tabindex: '-1' });
  const locateDirectory = () => {
    chapterHeading.scrollIntoView({ block: 'start' });
    chapterHeading.focus({ preventScroll: true });
  };
  const chapterNumbers = directoryNumbers(series);
  const chapterNumber = chapterNumbers[lastIndex];
  const likeBtn = h('button', { class: 'like', type: 'button', onclick: onLike });
  const hero = h('div', { class: 'album-hero' },
    h('div', { class: 'cover' }, coverImage),
    h('div', { class: 'info' },
      heading,
      authors.length ? h('div', { class: 'album-authors' }, authors.map(name =>
        h('a', { href: searchHref(name, 'mr', []) }, name, icon('chevron-right', 13)))) : null,
      h('div', { class: 'meta' },
        category ? h('span', null, category) : null,
        multiChapter ? h('button', { class: 'album-directory', type: 'button', onclick: locateDirectory,
          'aria-label': '查看目录，共 ' + series.length + ' 话' }, '全 ' + series.length + ' 话', icon('chevron-down', 13)) : '全一话'),
      h('div', { class: 'stats' },
        h('span', { title: '阅读量', 'aria-label': '阅读量 ' + fmt(data.total_views) }, icon('eye', 15), fmt(data.total_views)),
        likeBtn,
        h('button', { class: 'hero-comments', type: 'button', 'aria-label': '查看评论 ' + fmt(data.comment_total),
          onclick: () => {
            loadComments();
            commentsTitle.scrollIntoView({ block: 'start' });
            commentsTitle.focus({ preventScroll: true });
          },
        }, icon('message-square', 15), fmt(data.comment_total)))));
  installImageRetry(coverImage, coverSrc, { maxRetries: 2 });

  const body = h('section', { class: 'album-summary' }, hero);
  const overview = h('div', { class: 'album-overview' }, body);
  const favBtn = h('button', { class: 'btn fav', type: 'button', onclick: onFav });
  function renderLikeBtn() {
    likeBtn.classList.toggle('on', !!data.liked);
    likeBtn.setAttribute('aria-pressed', String(!!data.liked));
    likeBtn.setAttribute('aria-label', (data.liked ? '取消点赞，' : '点赞，') + fmt(data.likes));
    likeBtn.replaceChildren(icon('heart', 15), fmt(data.likes));
  }
  function renderFavBtn() {
    favBtn.classList.toggle('on', !!data.is_favorite);
    favBtn.setAttribute('aria-pressed', String(!!data.is_favorite));
    favBtn.replaceChildren(icon('star', 20), data.is_favorite ? '已收藏' : '收藏');
  }
  renderLikeBtn();
  renderFavBtn();
  const startHref = `#/read/${firstId}?aid=${id}`;
  const readHref = !canContinue ? startHref : localRec.offline
    ? `#/offline/${id}/${localPhotoId}` : `#/read/${localPhotoId}?aid=${id}`;
  const lastPage = Math.max(0, Number.parseInt(localRec?.page, 10) || 0) + 1;
  const position = (multiChapter && chapterNumber ? chapterNumber + ' 话 ' : '') + '第 ' + lastPage + ' 页';
  const readBtn = h('a', { class: 'btn primary album-read', href: readHref,
    'aria-label': canContinue ? (localRec.offline ? '继续离线阅读，' : '继续阅读，') + position : '开始阅读' },
    icon('play', 16), !canContinue ? '开始阅读' : localRec.offline ? '离线续读' : '续读',
    canContinue ? h('span', { class: 'read-position' }, position) : null);
  let directory;
  let optionsDialog;
  const targetPhoto = canContinue && lastIndex >= 0 ? localPhotoId : firstId;
  const downloaded = new Set();
  const downloadBtn = h('button', {
    class: 'btn album-download', type: 'button', 'aria-label': '离线缓存', 'aria-haspopup': 'dialog',
    onclick: openDownloads,
  }, icon('download', 20), '离线');

  // 只读本书的本机元数据，不参与首屏等待，不在浏览详情时加载图片 Blob。
  function syncDownloads() {
    if (typeof indexedDB === 'undefined' || isInactive(ctx)) return;
    listOfflineChapters(id).then(chapters => {
      if (isInactive(ctx) || !body.isConnected) return;
      downloaded.clear();
      for (const chapter of chapters) {
        if (offlineChapterReady(chapter)) downloaded.add(String(chapter.photoId));
      }
      directory?.syncDownloaded();
      const saved = downloaded.has(targetPhoto);
      downloadBtn.classList.toggle('on', saved);
      downloadBtn.replaceChildren(icon(saved ? 'check' : 'download', 20), saved ? '已下载' : '离线');
      downloadBtn.setAttribute('aria-label', saved ? '本话已下载，查看离线选项' : '离线缓存');
    }).catch(() => {});
  }
  async function download(chapterIds) {
    if (downloadBtn.disabled || isInactive(ctx)) return;
    optionsDialog?.close();
    if (!chapterIds && series.length > 1 && !await confirmDialog({
      title: '下载整本？', message: `将检查全部 ${series.length} 话，补齐未下载的图片。大文件可能占用较多流量和本机空间。`,
      confirmText: '整本下载',
    })) return;
    if (isInactive(ctx) || !downloadBtn.isConnected) return;
    downloadBtn.disabled = true;
    downloadBtn.setAttribute('aria-busy', 'true');
    try {
      const { queueAlbumDownload } = await import('./downloads.js');
      if (isInactive(ctx)) return;
      await queueAlbumDownload(id, { album: data, chapterIds, shunt: setting.shunt, concurrency: 3 });
      if (isInactive(ctx)) return;
      toast('已加入离线下载队列');
      location.hash = '#/downloads';
    } catch (error) {
      if (!isInactive(ctx)) toast(error.message || '创建下载任务失败');
    } finally {
      downloadBtn.disabled = false;
      downloadBtn.removeAttribute('aria-busy');
    }
  }
  function openDownloads() {
    if (optionsDialog || downloadBtn.disabled || isInactive(ctx)) return;
    const current = canContinue && lastIndex >= 0 ? lastIndex : 0;
    const target = multiChapter ? chapterName(series[current], current) : albumName;
    optionsDialog = openModal({ title: '离线阅读', className: 'choice-sheet', trigger: downloadBtn,
      body: [
        downloaded.has(targetPhoto) ? h('a', { class: 'choice-row', href: `#/offline/${id}/${targetPhoto}` },
          '打开本机副本 · ' + target, icon('book-open', 18)) : null,
        h('button', { class: 'choice-row', type: 'button', onclick: () => download([targetPhoto]) },
          (downloaded.has(targetPhoto) ? '检查并补齐' : '下载') + ' · ' + target, icon('download', 18)),
        directory ? h('button', { class: 'choice-row', type: 'button', onclick: () => {
          optionsDialog?.close();
          directory.select();
          locateDirectory();
        } }, '按章节选择', icon('check-square', 18)) : null,
        series.length > 1 ? h('button', { class: 'choice-row', type: 'button', onclick: () => download() },
          `下载整本 · ${series.length} 话`, icon('book', 18)) : null,
        h('a', { class: 'choice-row', href: '#/downloads' }, '我的离线书架', icon('library', 18)),
      ], onClose: () => { optionsDialog = null; },
    });
  }

  prefetchLikelyChapter(id, series, canContinue ? localRec : null, ctx);

  const refreshBtn = h('button', {
    class: 'choice-row', type: 'button',
    onclick: async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = '刷新中…';
      try {
        const latest = await api.cachedAlbum(id, ctx?.signal, { force: true });
        if (isInactive(ctx)) return;
        if (JSON.stringify(latest.data) === JSON.stringify(data)) {
          refreshNotice.hidden = true;
          refreshNotice.textContent = '章节或详情有更新，点击刷新';
          pendingChecks.forEach(button => { button.disabled = false; });
          pendingChecks.clear();
          toast('暂无变化');
        } else if (refreshBtn.hidden) {
          // 等待请求时已进入跨组选章，不能重建页面丢掉选择。
          refreshNotice.hidden = false;
          toast('章节已更新，完成选章后可刷新');
        } else ctx?.refresh?.();
      } catch (error) { if (!isInactive(ctx) && !isAbort(error)) toast(error.message); }
      finally {
        if (!isInactive(ctx)) {
          refreshBtn.disabled = false;
          refreshBtn.textContent = '刷新章节';
        }
      }
    },
  }, '刷新章节');
  const copyId = h('button', { class: 'choice-row', type: 'button', title: '复制 JM 号',
    onclick: async () => {
      try { await copyText(`JM${id}`); toast(`已复制 JM${id}`); }
      catch (e) { toast(e.message); }
    },
  }, `复制 JM${id}`, icon('check-square', 17));
  const extra = h('div', { class: 'album-secondary' },
    favoritesReturnTarget()
      ? h('button', { class: 'choice-row', type: 'button', onclick: returnToFavorites }, '返回收藏', icon('library', 17))
      : null,
    canContinue ? h('a', { class: 'choice-row', href: startHref + '&page=0' }, '从头阅读', icon('play', 17)) : null,
    copyId, refreshBtn,
    h('a', { class: 'choice-row', href: '#/search' }, '搜索其他作品', icon('search', 17)));
  const moreStore = h('div', { hidden: true }, extra);
  function openMore() {
    if (optionsDialog || isInactive(ctx)) return;
    optionsDialog = openModal({ title: '作品操作', body: extra, className: 'choice-sheet', trigger: more,
      onClose: () => { moreStore.append(extra); optionsDialog = null; } });
  }
  body.append(h('div', { class: 'action-bar' }, readBtn, favBtn, downloadBtn), moreStore);

  // 简介
  if (description) {
    const desc = h('div', { class: 'desc clamp' }, description);
    let expanded = false;
    const toggle = h('button', {
      class: 'desc-toggle', type: 'button', 'aria-expanded': 'false',
      onclick: () => {
        expanded = !expanded;
        desc.classList.toggle('clamp', !expanded);
        toggle.textContent = expanded ? '收起' : '展开全部';
        toggle.setAttribute('aria-expanded', String(expanded));
      },
    }, '展开全部');
    body.append(desc, toggle);
    if (typeof requestAnimationFrame === 'function') {
      const checkClamp = () => {
        if (isInactive(ctx) || expanded || !desc.isConnected) return;
        toggle.hidden = desc.clientHeight > 0 && desc.scrollHeight <= desc.clientHeight + 2;
      };
      if (typeof ResizeObserver === 'function') {
        const resize = new ResizeObserver(checkClamp);
        resize.observe(desc);
        ctx?.signal?.addEventListener('abort', () => resize.disconnect(), { once: true });
      } else requestAnimationFrame(checkClamp);
    }
  }

  // 标签
  if (tags.length) {
    const tagLine = h('div', { class: 'tag-line', 'aria-label': '作品标签' });
    tags.forEach((t) => tagLine.append(h('a', {
      class: 'tag',
      href: `#/search?q=${encodeURIComponent(t)}&o=mr`,
    }, t)));
    body.append(tagLine);
  }

  // 章节、相关推荐与评论保持独立，左右分栏只影响首段布局。
  if (multiChapter) {
    directory = appendDirectory(overview, chapterHeading, {
      ctx, id, data, series, lastIndex, refreshBtn, chapterNumbers, downloaded, localRec,
    });
  }
  page.replaceChildren(refreshNotice, overview);
  syncDownloads();

  const visibleRelated = filterComics(relatedList, setting.blockedTagList || []);
  if (visibleRelated.length) {
    const strip = h('div', { class: 'hscroll' });
    visibleRelated.forEach((it) => strip.append(comicCard(it)));
    page.append(h('h2', { class: 'section-title' }, '相关推荐'), strip);
  }
  const composerWrap = h('div', { class: 'comment-composer' });
  const commentWrap = h('div');
  page.append(commentsTitle, composerWrap, commentWrap);
  trackComic(analyticsProof, ctx?.signal);

  // 用户可能直接进入阅读器，评论和发表权限不应与章节争抢首屏网络。
  let commentObserver;
  let started = false;
  const loadComments = () => {
    if (started || isInactive(ctx) || !commentWrap.isConnected) return;
    started = true;
    commentObserver?.disconnect();
    const commentsCtl = buildComments(commentWrap, id, ctx);
    buildComposer(composerWrap, id, () => commentsCtl.reload(), ctx);
  };
  if (typeof IntersectionObserver === 'function') {
    commentObserver = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadComments();
    }, { rootMargin: '0px' });
    commentObserver.observe(commentsTitle);
  } else loadComments();
  const unsubscribe = navigationState.subscribe((reason) => {
    if (isInactive(ctx)) return;
    if (['unauthorized', 'auth', 'source', 'host', 'all'].includes(reason)) {
      more.disabled = true;
      optionsDialog?.close();
    }
    if (reason === 'unauthorized') page.replaceChildren(errorBox('登录会话已失效，请重新登录'));
    else if (['auth', 'source', 'host', 'all'].includes(reason)) {
      page.replaceChildren(loadingBox());
      ctx?.refresh?.();
    }
  });
  ctx?.signal?.addEventListener('abort', unsubscribe, { once: true });

  // 上游点赞和收藏均为非幂等切换；写入超时不猜测结果，也不诱导重复提交。
  function mutationError(error, button) {
    if (isInactive(ctx) || !button.isConnected) return;
    if (!error.status || error.status === 408 || error.status >= 500) {
      pendingChecks.add(button);
      refreshNotice.textContent = '操作结果未确认，刷新核对';
      refreshNotice.hidden = false;
      toast('操作结果未确认，请刷新核对');
    } else toast(error.message);
  }

  async function onLike() {
    if (likeBtn.disabled) return;
    likeBtn.disabled = true;
    likeBtn.setAttribute('aria-busy', 'true');
    try {
      const res = await api.like(id);
      if (isInactive(ctx)) return;
      const d = res.data || {};
      data.liked = d.liked ?? !data.liked;
      if (typeof d.total_likes === 'number') data.likes = d.total_likes;
      renderLikeBtn();
      toast(data.liked ? '已点赞' : '已取消点赞');
    } catch (e) {
      mutationError(e, likeBtn);
    } finally {
      if (!isInactive(ctx)) {
        likeBtn.disabled = pendingChecks.has(likeBtn);
        likeBtn.removeAttribute('aria-busy');
      }
    }
  }

  async function onFav() {
    if (favBtn.disabled) return;
    favBtn.disabled = true;
    favBtn.setAttribute('aria-busy', 'true');
    let sent = false;
    let confirmed = false;
    try {
      let selectedFolder = ['0', '默认收藏夹'];
      if (!data.is_favorite) {
        try {
          const favoritePage = await api.favorites('mr', 1, 0, ctx && ctx.signal);
          if (isInactive(ctx)) return;
          const entries = folderEntries(favoritePage.data?.folder_list);
          if (entries.length > 1) {
            const choice = await chooseFolder(entries, '收藏到…');
            if (!choice || isInactive(ctx)) return;
            selectedFolder = choice;
          }
        } catch (e) {
          // 只兼容旧后端没有该接口；权限/网络失败不能静默执行一次收藏切换。
          if (e.status !== 404 && e.status !== 405) throw e;
        }
      }
      if (isInactive(ctx) || !favBtn.isConnected) return;
      sent = true;
      const res = await api.favorite(id);
      confirmed = true;
      if (isInactive(ctx) || !favBtn.isConnected) return;
      const d = res.data || {};
      data.is_favorite = d.is_favorite ?? !data.is_favorite;
      renderFavBtn();
      if (data.is_favorite && selectedFolder[0] !== '0') {
        await api.favoriteFolder('move', selectedFolder[0], '', id);
        if (isInactive(ctx)) return;
      }
      toast(data.is_favorite && selectedFolder[0] !== '0'
        ? `已收藏到 ${selectedFolder[1]}`
        : (d.msg || (data.is_favorite ? '收藏成功' : '已取消收藏')));
    } catch (e) {
      if (sent && !confirmed) mutationError(e, favBtn);
      else if (!isInactive(ctx) && !isAbort(e)) toast(confirmed ? '已收藏，移入分组未确认，请到书架核对' : e.message);
    } finally {
      if (!isInactive(ctx)) {
        favBtn.disabled = pendingChecks.has(favBtn);
        favBtn.removeAttribute('aria-busy');
      }
    }
  }
  return () => {
    commentObserver?.disconnect();
    optionsDialog?.close();
    unsubscribe();
    ctx?.signal?.removeEventListener('abort', unsubscribe);
  };
}

// 浏览和批量下载使用两种明确的点击行为。按段挂载避免长连载创建数千个节点，
// 选择集合以章节 ID 为准，翻段、倒序不会串选，也不会在下载时改跳转目标。
// 目录上的数字只来自明确章名或无标题时的有效排序，不用 photoId 猜话数。
// 同号、番外、无序号和不连续的标题保留原文，避免选错章节。
function directoryNumbers(series) {
  const seen = new Map();
  const values = series.map(chapter => {
    const name = String(chapter.name || chapter.title || chapter.effectiveTitle || '').trim();
    if (/番外|外传|外傳|特别|特別|附录|附錄|序章|终章|終章|后记|後記|extra|special/i.test(name)) return null;
    const value = name ? Number(name.match(/^(?:第\s*)?(\d+)\s*(?:[话話章回集]|$)/)?.[1]) : Number(chapter.sort);
    if (!Number.isSafeInteger(value) || value <= 0 || value > 9999) return null;
    seen.set(value, (seen.get(value) || 0) + 1);
    return value;
  });
  return values.map(n => seen.get(n) === 1 ? n : null);
}

function appendDirectory(body, heading, { ctx, id, data, series, lastIndex, refreshBtn, chapterNumbers, downloaded, localRec }) {
  const size = 24;
  const count = Math.ceil(series.length / size);
  const key = 'directory:' + ctx?.entryId + ':' + id;
  const saved = ctx?.restoreScroll && navigationState.get(key, 600_000)?.value;
  let reversed = !!saved?.reversed;
  const indexAt = (n) => reversed ? series.length - 1 - n : n;
  const segmentOfLast = () => lastIndex < 0 ? 0 : Math.floor(indexAt(lastIndex) / size);
  let segment = Math.min(count - 1, saved?.segment ?? segmentOfLast());
  let picking = false;
  let busy = false;
  const selected = new Set();
  const list = h('div', { class: 'chapter-list' });
  let names = !!saved?.names;
  const hasNumbers = chapterNumbers.some(Boolean);
  const sequential = chapterNumbers.every((n, i) => n === i + 1);
  const layout = h('button', {
    class: 'chapter-layout icon-btn', type: 'button',
    onclick: () => { names = !names; change(segment); },
  });
  const sort = h('button', {
    class: 'tool-action', type: 'button', 'aria-pressed': String(reversed),
    onclick: () => {
      reversed = !reversed;
      sort.replaceChildren(icon('sort', 16), reversed ? '倒序' : '正序');
      sort.setAttribute('aria-pressed', String(reversed));
      change(0);
    },
  }, icon('sort', 16), reversed ? '倒序' : '正序');
  const toggle = h('button', {
    class: 'tool-action', type: 'button', 'aria-expanded': 'false',
    onclick: () => {
      if (busy) return;
      picking = !picking;
      refreshBtn.hidden = picking;
      toggle.textContent = picking ? '取消选择' : '选章下载';
      toggle.setAttribute('aria-expanded', String(picking));
      if (!picking) selected.clear();
      render();
    },
  }, '选章下载');
  const last = h('button', {
    class: 'btn ghost last-chapter', type: 'button', 'aria-label': '定位上次阅读的章节',
    onclick: () => {
      if (segment !== segmentOfLast()) change(segmentOfLast());
      const row = list.querySelector('.is-current');
      row?.scrollIntoView({ block: 'center' });
      (row?.querySelector('input') || row)?.focus({ preventScroll: true });
    },
  }, icon('locate', 16), '定位');
  const prev = h('button', { class: 'btn', type: 'button', 'aria-label': '上一组章节',
    onclick: () => change(segment - 1) }, icon('chevron-left', 16));
  const next = h('button', { class: 'btn', type: 'button', 'aria-label': '下一组章节',
    onclick: () => change(segment + 1) }, icon('chevron-right', 16));
  const range = h('select', {
    class: 'input', 'aria-label': '跳转到章节范围', onchange: () => change(Number(range.value)),
  });
  const rangeBar = h('div', { class: 'chapter-range' }, prev, range, next, lastIndex >= 0 ? last : null);
  const status = h('span', { class: 'chapter-selection-count', 'aria-live': 'polite' });
  const selectPage = h('button', {
    type: 'button', class: 'btn ghost',
    onclick: () => {
      const boxes = Array.from(list.querySelectorAll('input'));
      const check = !boxes.every((box) => box.checked);
      for (const box of boxes) {
        box.checked = check;
        if (check) selected.add(box.value); else selected.delete(box.value);
      }
      syncSelection();
    },
  });
  const queue = h('button', {
    type: 'button', class: 'btn primary', disabled: true,
    onclick: async () => {
      if (busy || !selected.size || isInactive(ctx)) return;
      const chapterIds = [...selected];
      busy = true;
      syncSelection();
      try {
        const { queueAlbumDownload } = await import('./downloads.js');
        if (isInactive(ctx)) return;
        await queueAlbumDownload(id, { album: data, chapterIds, shunt: setting.shunt, concurrency: 3 });
        if (isInactive(ctx)) return;
        toast(`已将 ${chapterIds.length} 章加入离线下载队列`);
        location.hash = '#/downloads';
      } catch (error) {
        if (!isInactive(ctx)) toast(error.message || '创建章节下载任务失败');
      } finally {
        busy = false;
        if (!isInactive(ctx)) syncSelection();
      }
    },
  }, icon('download', 15), '下载所选');
  const batch = h('div', { class: 'chapter-batch', hidden: true }, selectPage, status, queue);
  heading.append(h('h2', null, '目录', h('span', null, '共 ' + series.length + ' 话')),
    h('div', { class: 'chapter-download-tools' }, series.length > 1 ? sort : null, toggle, hasNumbers ? layout : null));
  // sticky 选择栏只在章节区内跟随，不遮挡相关推荐和评论。
  const total = Number(localRec?.total);
  const page = Number(localRec?.page) + 1;
  const position = Number.isInteger(page) && page > 0
    ? (Number.isInteger(total) && total >= page ? page + ' / ' + total + ' 页' : '第 ' + page + ' 页') : '';
  const current = lastIndex < 0 ? null : h('button', {
    type: 'button', class: 'chapter-caption', onclick: () => last.click(),
  }, icon('book-open', 15), h('span', null, chapterName(series[lastIndex], lastIndex)),
    position ? h('span', null, position) : null);
  body.append(h('section', { class: 'album-directory-panel' }, heading, count > 1 ? rangeBar : null, batch, list, current));
  function syncDownloaded() {
    for (const row of list.children) {
      const stored = downloaded.has(row.dataset.photoId);
      row.classList.toggle('stored', stored);
      const full = row.title + (stored ? '，已下载' : '');
      (row.querySelector('input') || row).setAttribute('aria-label', full);
    }
  }

  function syncSelection() {
    const boxes = Array.from(list.querySelectorAll('input'));
    const all = boxes.length && boxes.every((box) => box.checked);
    selectPage.textContent = (all ? '取消全选' : '全选') + (count > 1 ? '本组' : '');
    status.textContent = `已选 ${selected.size} 章`;
    queue.disabled = busy || !selected.size;
    selectPage.disabled = busy || !boxes.length;
    toggle.disabled = busy;
    for (const box of boxes) box.disabled = busy;
  }
  function change(target) {
    segment = Math.max(0, Math.min(count - 1, target));
    navigationState.save(key, { segment, reversed, names });
    render();
  }
  function render() {
    if (count > 1) {
      if (range.dataset.order !== String(reversed)) {
        range.dataset.order = String(reversed);
        range.replaceChildren(...Array.from({ length: count }, (_, s) => {
          const start = indexAt(s * size) + 1;
          const end = indexAt(Math.min(series.length, (s + 1) * size) - 1) + 1;
          return h('option', { value: s }, `${start} – ${end} ${sequential ? '话' : '项'}`);
        }));
      }
      range.value = String(segment);
      prev.disabled = segment === 0;
      next.disabled = segment === count - 1;
    }
    batch.hidden = !picking;
    list.classList.toggle('numbered', hasNumbers && !names && !picking);
    layout.hidden = picking;
    layout.title = names ? '按话数显示' : '显示完整章名';
    layout.setAttribute('aria-label', layout.title);
    layout.replaceChildren(icon(names ? 'layout-grid' : 'list', 19));
    const rows = [];
    for (let n = segment * size; n < Math.min(series.length, (segment + 1) * size); n++) {
      const i = indexAt(n);
      const chapter = series[i];
      const chapterId = String(chapter.id || '');
      const label = chapterName(chapter, i);
      const number = !picking && !names && chapterNumbers[i];
      const attrs = {
        class: 'chapter-item' + (i === lastIndex ? ' is-current' : '') + (number ? '' : ' named'),
        title: label, dataset: { photoId: chapterId },
      };
      const title = h('span', null, number ? String(number) : label);
      if (!/^\d+$/.test(chapterId)) {
        rows.push(h('span', { ...attrs, 'aria-disabled': 'true' }, title));
      } else if (!picking) {
        rows.push(h('a', { ...attrs, href: `#/read/${chapterId}?aid=${id}`,
          'aria-current': i === lastIndex ? 'true' : null }, title));
      } else {
        rows.push(h('label', attrs, h('input', {
          type: 'checkbox', value: chapterId, checked: selected.has(chapterId),
          onchange: (event) => {
            if (event.target.checked) selected.add(chapterId); else selected.delete(chapterId);
            syncSelection();
          },
        }), title));
      }
    }
    list.replaceChildren(...rows);
    syncDownloaded();
    if (picking) syncSelection();
  }
  render();
  return { syncDownloaded, select: () => { if (!picking) toggle.click(); } };
}

function chapterName(chapter, index) {
  const name = String((chapter && chapter.name) || '').trim()
    || String((chapter && chapter.title) || '').trim()
    || String((chapter && chapter.effectiveTitle) || '').trim();
  if (name) return name;
  const sort = Number(chapter && chapter.sort);
  return `第 ${Number.isFinite(sort) && sort > 0 ? sort : index + 1} 章`;
}

/** 评论发表框（登录后可见；未登录提示去登录） */
function buildComposer(wrap, aid, reload, ctx) {
  api.me(ctx && ctx.signal).then((me) => {
    if (isInactive(ctx)) return;
    if (!me.user) {
      wrap.append(h('div', { class: 'card', style: 'padding:14px;text-align:center;color:var(--text-2);font-size:13.5px' },
        '登录后即可发表评论 ', h('a', { href: '#/user', style: 'color:var(--primary)' }, '去登录 ›')));
      return;
    }
    const ta = h('textarea', { class: 'input', rows: 3, placeholder: '发表评论…（支持换行）' });
    const spoiler = h('input', { type: 'checkbox', id: 'spoiler-chk' });
    const btn = h('button', { class: 'btn primary', type: 'submit' }, '发表');
    const form = h('form', {
      class: 'card', style: 'padding:14px',
      onsubmit: async (e) => {
        e.preventDefault();
        const content = ta.value.trim();
        if (!content) return toast('请输入评论内容');
        btn.disabled = true;
        btn.textContent = '发表中…';
        try {
          await api.comment(aid, content, spoiler.checked ? '2' : '1');
          if (isInactive(ctx)) return;
          toast('评论已发表');
          ta.value = '';
          reload();
        } catch (err) {
          if (!isInactive(ctx) && !isAbort(err)) toast(err.message);
        } finally {
          if (!isInactive(ctx)) {
            btn.disabled = false;
            btn.textContent = '发表';
          }
        }
      },
    },
      ta,
      h('div', { style: 'display:flex;align-items:center;gap:10px;margin-top:10px' },
        h('label', { for: 'spoiler-chk', style: 'display:flex;align-items:center;gap:6px;font-size:13px;color:var(--text-2);cursor:pointer;flex:1' },
          spoiler, '标记为剧透（默认折叠）'),
        btn),
    );
    wrap.append(form);
  }).catch((e) => { if (!isAbort(e)) { /* 查询登录态失败时静默隐藏发表框 */ } });
}

function buildComments(wrap, aid, ctx) {
  const listWrap = h('div');
  const pagerWrap = h('div');
  wrap.append(listWrap, pagerWrap);
  let loadSeq = 0;

  const load = async (p) => {
    const seq = ++loadSeq;
    listWrap.replaceChildren(loadingBox());
    pagerWrap.replaceChildren();
    try {
      const res = await api.comments(aid, p, ctx && ctx.signal);
      if (isInactive(ctx) || seq !== loadSeq) return;
      const d = res.data || {};
      const list = Array.isArray(d.list) ? d.list : [];
      if (!list.length) {
        listWrap.replaceChildren(h('div', { class: 'empty' }, h('div', { class: 'big' }, icon('message-square', 40)), '还没有评论'));
        return;
      }
      listWrap.replaceChildren(...list.map((comment) => commentItem(comment, {
        aid, reload: () => load(p), ctx, depth: 0,
      })));
      const pages = commentPageCount(d.total);
      if (pages > 1) {
        const { pager } = await import('./ui.js');
        if (isInactive(ctx) || seq !== loadSeq) return;
        pagerWrap.append(pager({ page: p, total: pages, onChange: (np) => { load(np); listWrap.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }));
      }
    } catch (e) {
      if (isInactive(ctx) || isAbort(e) || seq !== loadSeq) return;
      listWrap.replaceChildren(errorBox(e.message, () => load(p)));
    }
  };
  load(1);
  return { reload: () => load(1) };
}

export function commentItem(c, options = {}) {
  c = c && typeof c === 'object' && !Array.isArray(c) ? c : {};
  const { aid = '', reload = () => {}, ctx, depth = 0 } = options;
  const content = h('div', {
    class: 'content' + (isCommentSpoiler(c.spoiler) ? ' spoiler' : ''),
  }, commentContentText(c.content));
  if (content.classList.contains('spoiler')) {
    const reveal = () => {
      content.classList.remove('spoiler');
      content.removeAttribute('role');
      content.removeAttribute('tabindex');
      content.setAttribute('aria-expanded', 'true');
    };
    content.setAttribute('role', 'button');
    content.setAttribute('tabindex', '0');
    content.setAttribute('aria-label', '显示剧透内容');
    content.setAttribute('aria-expanded', 'false');
    content.addEventListener('click', reveal);
    content.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); reveal(); } });
    content.title = '点击显示剧透内容';
  }
  const avatarSrc = commentAvatarSrc(c.photo);
  const cid = String(c.CID ?? c.cid ?? c.id ?? '');
  let likeCount = Number(c.likes) || 0;
  let voted = false;
  const likeBtn = h('button', {
    type: 'button', class: 'comment-action-btn',
    disabled: !cid,
    onclick: async () => {
      if (!cid || voted || likeBtn.disabled) return;
      likeBtn.disabled = true;
      try {
        await api.commentVote(cid, 'up');
        if (isInactive(ctx)) return;
        voted = true;
        likeCount += 1;
        likeBtn.replaceChildren(icon('thumbs-up', 13), String(likeCount));
        likeBtn.classList.add('active');
        toast('评论点赞成功');
      } catch (e) {
        if (!isInactive(ctx) && !isAbort(e)) toast(e.message);
        if (!voted) likeBtn.disabled = false;
      }
    },
  }, icon('thumbs-up', 13), String(likeCount));
  const replyHost = h('div');
  const replyBtn = h('button', {
    type: 'button', class: 'comment-action-btn',
    disabled: !cid || !aid,
    onclick: () => toggleReplyComposer(replyHost, { aid, cid, nickname: c.nickname || c.username, reload, ctx }),
  }, '回复');
  const replies = [c.replys, c.replies, c.children].find(Array.isArray) || [];
  const body = h('div', { class: 'body' },
    h('div', { class: 'head' },
      h('span', { class: 'name' }, c.nickname || c.username || '匿名'),
      h('span', { class: 'time' }, fmtTime(c.addtime)),
    ),
    content,
    h('div', { class: 'foot' }, likeBtn, replyBtn),
    replyHost,
  );
  if (replies.length && depth < 4) {
    const repliesWrap = h('div', {
      style: 'margin-top:7px;margin-left:2px;padding-left:10px;border-left:2px solid var(--line)',
    });
    replies.forEach((reply) => repliesWrap.append(commentItem(reply, {
      aid, reload, ctx, depth: depth + 1,
    })));
    body.append(repliesWrap);
  }
  const displayName = [c.nickname, c.username]
    .find((value) => typeof value === 'string' || typeof value === 'number');
  const avatarFallback = Array.from(String(displayName || '友').trim() || '友')[0];
  const avatar = h('div', { class: 'avatar' }, avatarFallback);
  if (avatarSrc) {
    const image = h('img', { loading: 'lazy', decoding: 'async', fetchpriority: 'low', alt: '' });
    avatar.replaceChildren(image);
    installImageRetry(image, avatarSrc, {
      lazy: true,
      maxRetries: 2,
      onBroken: () => {
        if (avatar.isConnected === false) return;
        avatar.classList.remove('is-broken');
        avatar.replaceChildren(document.createTextNode(avatarFallback));
      },
    });
  }
  const el = h('div', {
    class: 'comment-item',
    ...(depth ? { style: 'padding-top:10px;padding-bottom:10px' } : {}),
  },
    avatar,
    body,
  );
  return el;
}

function toggleReplyComposer(host, { aid, cid, nickname, reload, ctx }) {
  if (host.childElementCount) {
    host.replaceChildren();
    return;
  }
  const ta = h('textarea', {
    class: 'input', rows: 2, maxlength: '1000',
    placeholder: `回复 ${nickname || '这条评论'}…`,
  });
  const spoiler = h('input', { type: 'checkbox' });
  const submit = h('button', { class: 'btn primary', type: 'submit' }, '发送回复');
  const form = h('form', {
    class: 'card', style: 'padding:10px;margin-top:8px',
    onsubmit: async (e) => {
      e.preventDefault();
      const value = ta.value.trim();
      if (!value) return toast('请输入回复内容');
      submit.disabled = true;
      submit.textContent = '发送中…';
      try {
        await api.comment(aid, value, spoiler.checked ? '2' : '1', cid);
        if (isInactive(ctx)) return;
        toast('回复已发表');
        host.replaceChildren();
        reload();
      } catch (err) {
        if (!isInactive(ctx) && !isAbort(err)) toast(err.message);
      } finally {
        if (!isInactive(ctx)) {
          submit.disabled = false;
          submit.textContent = '发送回复';
        }
      }
    },
  },
    ta,
    h('div', { style: 'display:flex;align-items:center;gap:8px;margin-top:8px' },
      h('label', { style: 'display:flex;align-items:center;gap:5px;font-size:12px;color:var(--text-2);flex:1' }, spoiler, '剧透'),
      h('button', { class: 'btn', type: 'button', onclick: () => host.replaceChildren() }, '取消'),
      submit,
    ),
  );
  host.append(form);
  ta.focus();
}

export function fmt(n) {
  n = Number(n) || 0;
  return n >= 10000 ? `${(n / 10000).toFixed(1)}万` : String(n);
}

export function fmtTime(t) {
  if (!t) return '';
  const raw = String(t).trim();
  let d;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) {
    const value = Number(raw);
    // 上游偶尔返回秒级时间戳；本地阅读记录使用 Date.now() 的毫秒值。
    d = new Date(Math.abs(value) < 1e12 ? value * 1000 : value);
  } else {
    d = new Date(raw.replace(/-/g, '/'));
  }
  if (Number.isNaN(d.getTime())) return String(t);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 0) return d.toLocaleDateString('zh-CN');
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`;
  return d.toLocaleDateString('zh-CN');
}
