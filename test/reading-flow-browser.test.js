'use strict';

// node test/reading-flow-browser.test.js [--webkit]
// 在实际路由、样式、版本化模块下验证阅读意图以及容易被自动滚屏掩盖的不可达控件。
const assert = require('node:assert/strict');
const { withSite } = require('./browse-browser.test');

async function visibleControl(target) {
  await target.waitFor({ state: 'visible' });
  const result = await target.evaluate(el => {
    const b = el.getBoundingClientRect();
    const at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    const ok = b.left >= -1 && b.top >= -1 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1;
    if (ok && el.contains(at)) return true;
    return [b.left, b.top, b.right, b.bottom, at?.className];
  });
  assert.equal(result, true, String(target) + ' 不可达: ' + JSON.stringify(result));
}

async function resume({ state, origin, createTab }) {
  const cases = [
    { name: '仅本机历史' }, { name: '指定页', query: '&page=7' },
    ...[0, .5, 1].map(offset => ({ name: '精确位置 ' + offset, offset })),
    { name: '从头', query: '&page=0', offset: .5, expected: 1 },
    { name: '上一章', previous: true, expected: 28 },
    { name: '刚进入就按 End', key: 'End', offset: .5, expected: 28 },
    { name: '刚进入就按 Home', key: 'Home', offset: .5, expected: 1 },
    { name: '原生滚动接管', native: true, expected: 13 },
    { name: '混合页旋转', mixed: true, offset: .26 },
    { name: '长页指定页', mixed: true, query: '&page=7' },
  ];
  state.imageCount = 28;
  for (const c of cases) {
    const tab = await createTab();
    if (c.mixed) {
      const png = Buffer.from(await tab.evaluate(() => {
        const cv = document.createElement('canvas');
        cv.width = 120;
        cv.height = 950;
        return cv.toDataURL().split(',')[1];
      }), 'base64');
      await tab.route(url => url.pathname === '/api/img' && url.searchParams.get('u')?.endsWith('/8.png'),
        route => route.fulfill({ contentType: 'image/png', body: png }));
    }
    await tab.goto(origin + '/#/category');
    await tab.locator('.category-grid').waitFor();
    await tab.evaluate(({ offset }) => {
      localStorage.jmw_setting = JSON.stringify({ ...JSON.parse(localStorage.jmw_setting), readMode: 'scroll' });
      if (offset != null) localStorage.jmw_reader_progress = JSON.stringify({
        '100:7091': { page: 7, pageOffset: offset, total: 28, mode: 'scroll' },
      });
    }, c);
    await tab.reload();
    await tab.locator('.category-grid').waitFor();
    await tab.evaluate(({ key, query, native }) => {
      const observer = new MutationObserver(() => {
        const pages = document.querySelector('.pages');
        if (!pages?.querySelector('.slot')) return;
        observer.disconnect();
        if (key) window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        if (native) {
          const slot = pages.querySelector('[data-idx="12"]');
          pages.scrollTop = slot.offsetTop + (slot.offsetHeight - pages.clientHeight) / 2;
        }
      });
      observer.observe(document.body, { subtree: true, childList: true });
      location.hash = '#/read/7091?aid=100' + (query || '');
    }, c);
    if (c.previous) {
      await tab.locator('.r-fab').click();
      await tab.locator('.r-topbar [aria-label="打开阅读设置"]').click();
      await tab.locator('.r-chapter-btn').filter({ hasText: '上一章' }).click();
      await tab.waitForURL('**/#/read/7090?aid=100');
    }
    const id = c.previous ? '100:7090' : '100:7091';
    if (c.mixed) {
      await tab.waitForFunction(() => document.querySelector('.pages [data-idx="7"] img')?.naturalHeight === 950);
      await tab.setViewportSize({ width: 667, height: 320 });
    }
    await tab.waitForFunction(k => JSON.parse(localStorage.jmw_reader_progress || '{}')[k]?.ts > 0, id);
    const result = await tab.evaluate(k => {
      const rec = JSON.parse(localStorage.jmw_reader_progress)[k];
      const pages = document.querySelector('.pages');
      const slot = pages.querySelectorAll('.slot')[rec.page];
      return {
        page: rec.page + 1, offset: rec.pageOffset, label: document.querySelector('.r-center').textContent,
        measured: (pages.scrollTop + pages.clientHeight / 2 - slot.offsetTop) / slot.offsetHeight,
        top: pages.scrollTop - slot.offsetTop,
      };
    }, id);
    const expected = c.expected || 8;
    assert.equal(result.page, expected, c.name + ' ' + JSON.stringify(result));
    assert.equal(result.label, expected + ' / 28', c.name);
    if (!c.expected && !c.query) {
      assert(Math.abs(result.measured - (c.offset ?? .5)) < .004, c.name + ' ' + JSON.stringify(result));
      assert(Math.abs(result.offset - result.measured) < .004, c.name);
    }
    if (c.mixed && c.query) assert(Math.abs(result.top) < 2, '只有页码时不能跳过长页开头');
    await tab.context().close();
  }
  state.imageCount = 3;
  console.log(cases.length + ' 组长卷恢复、首尾、边界、接管及旋转的可见位置与落盘通过');
}

async function forms({ createTab, origin }) {
  const tab = await createTab();
  await tab.route('**/api/me*', route => route.fulfill({ json: { user: null } }));
  await tab.goto(origin + '/#/user');
  await tab.locator('.login-panel').waitFor();
  const fields = tab.locator('.login-panel input');
  assert.deepEqual(await fields.evaluateAll(els => els.map(e => e.labels.length)), [1, 1]);
  for (const i of [0, 1]) {
    await tab.locator('.login-panel label').nth(i).click();
    assert(await fields.nth(i).evaluate(el => el === document.activeElement));
  }
  await tab.route('**/api/ai/config*', route => route.fulfill({ json: { enabled: true, searchEnabled: true } }));
  await tab.goto(origin + '/#/ai');
  await tab.locator('.ai-input').waitFor();
  for (const [width, height] of [[390, 844], [320, 580], [667, 300], [812, 375], [1024, 640]]) {
    await tab.setViewportSize({ width, height });
    await tab.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    for (const sel of ['.ai-back-link', '.ai-input', '.ai-composer-actions .primary']) {
      await visibleControl(tab.locator(sel));
    }
  }
  const sends = await tab.evaluate(() => {
    const input = document.querySelector('.ai-input');
    const send = document.querySelector('.ai-composer-actions .primary');
    let clicks = 0;
    send.addEventListener('click', e => { e.stopImmediatePropagation(); clicks++; }, true);
    input.value = '测试';
    return [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }, {}].map(opts => {
      clicks = 0;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ...opts }));
      return clicks;
    });
  });
  assert.deepEqual(sends, [0, 0, 0, 1]);
  await tab.context().close();
  console.log('登录标签、AI 控件实际命中和输入法组合状态通过');
}

async function run(engine) {
  await withSite(engine, async site => {
    await resume(site);
    await forms(site);
  });
}

if (require.main === module) {
  const pw = require('playwright');
  run(process.argv.includes('--webkit') ? pw.webkit : pw.chromium)
    .catch(error => { console.error(error); process.exitCode = 1; });
}
