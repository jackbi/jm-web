'use strict';

// node test/library-browser.test.js [--webkit]
// 只使用回环站点、临时浏览器与合成记录，覆盖入口之间的状态，而不只检查文案。
const assert = require('node:assert/strict');
const { withSite } = require('./browse-browser.test');

async function home({ createTab, state, origin }) {
  const tab = await createTab();
  await tab.addInitScript(() => {
    if (location.protocol !== 'http:') return;
    const local = JSON.parse(localStorage.getItem('jmw_local_history') || '[]');
    if (local[0]) local[0].chapterName = '第 91 话 · 测试';
    localStorage.setItem('jmw_local_history', JSON.stringify(local));
    localStorage.setItem('jmw_search_history', JSON.stringify(['仅供本机展示']));
  });
  const calls = name => state.requests.filter(x => x.endpoint === name).length;
  await tab.goto(origin + '/#/');
  const resume = tab.locator('.continue-card');
  await resume.first().waitFor();
  const featured = tab.locator('.home-content > .hscroll').first();
  await featured.locator('a').first().waitFor();
  assert.equal(calls('favorites'), 0);
  assert(await resume.first().evaluate(el => el.offsetWidth >= innerWidth - 40 && el.offsetTop < 95));
  assert.match(await resume.first().textContent(), /第 91 话.*8 \/ 28/);
  assert.match(await resume.first().getAttribute('href'), /read\/7091\?aid=100/);
  assert.equal(await tab.locator('.swiper').count(), 0);
  const before = calls('home');
  await tab.locator('.continue-next').click();
  await tab.locator('.continue-next').filter({ hasText: '2 / ' }).waitFor();
  const anchor = await featured.boundingBox();
  await tab.locator('.shelf-shuffle').click();
  await tab.waitForFunction(() => document.querySelector('.home-content > .hscroll').scrollLeft > 300);
  assert.equal(calls('home'), before, '换批只动局部，不能重新请求首页');
  assert.equal((await featured.boundingBox()).y, anchor.y);
  state.chapterAid = '101';
  await resume.nth(1).click();
  await tab.waitForURL('**/#/read/7092?aid=101');
  await tab.locator('.pages img').first().waitFor();
  await tab.goBack();
  await tab.waitForFunction(() => {
    const rail = document.querySelector('.continue-strip');
    const book = rail?.querySelector('[data-aid="101"]');
    return book && Math.abs(rail.getBoundingClientRect().left - book.getBoundingClientRect().left) < 1;
  });
  state.chapterAid = '';
  await tab.setViewportSize({ width: 1280, height: 800 });
  const count = await resume.evaluateAll(nodes => nodes.filter(el => {
    const b = el.getBoundingClientRect();
    const container = el.parentElement.getBoundingClientRect();
    return b.left >= container.left - 1 && b.right <= container.right + 1;
  }).length);
  assert.equal(count, 3);
  await tab.context().close();

  const hidden = await createTab();
  await hidden.addInitScript(() => {
    if (location.protocol !== 'http:') return;
    localStorage.setItem('jmw_setting', JSON.stringify({
      onboardingCompleted: true, hideRecent: true, preferenceRecommendEnabled: false,
    }));
    localStorage.setItem('jmw_search_history', JSON.stringify(['仅供本机展示']));
    localStorage.setItem('jmw_local_history', JSON.stringify([{ aid: '6', photoId: '12', name: '未公开', page: 1 }]));
  });
  await hidden.goto(origin + '/#/');
  await hidden.locator('.swiper .slide.on').waitFor();
  assert.equal(await hidden.locator('.continue-card').count(), 0);
  await hidden.goto(origin + '/#/search');
  await hidden.locator('.search-paths').waitFor();
  assert(!await hidden.getByText('仅供本机展示').count());
  await hidden.goto(origin + '/#/local-history');
  await hidden.locator('.local-history-item').getByText('未公开').waitFor();
  assert.equal(await hidden.evaluate(() => JSON.parse(localStorage.jmw_search_history).length), 1);
  await hidden.context().close();
  console.log('首页续读、换批零重取、三卡断点、隐藏不删除与无记录轮播通过');
}

async function discovery({ createTab, origin }) {
  const tab = await createTab();
  await tab.route('**/api/categories', r => r.fulfill({ json: { data: {
    categories: [{ type: 'slug', id: '0', name: '旅行', slug: 'trip', sub_categories: [{ name: '河畔', slug: 'river' }] }],
    blocks: [{ content: ['夏日', '海边'] }],
  } } }));
  await tab.goto(origin + '/#/category');
  const list = tab.locator('.rank-preview .comic-card:not(.skeleton-card)');
  await list.first().waitFor();
  assert.equal(await list.count(), 6);
  await tab.locator('.rank-choices button').nth(2).click();
  await tab.locator('summary').filter({ hasText: '细分分类' }).click();
  await tab.getByRole('link', { name: '河畔' }).click();
  await tab.locator('.browse-collection .grid a').first().waitFor();
  assert.match(tab.url(), /c=trip_river/);
  await tab.locator('.book-layout').click();
  await tab.locator('.browse-collection.book-rows').waitFor();
  await tab.goBack();
  await tab.locator('details[open]').getByRole('link', { name: '河畔' }).waitFor();
  assert.equal(await tab.locator('.rank-choices button[aria-pressed="true"]').getAttribute('data-order'), 'mv');
  await tab.route('**/api/week', r => r.fulfill({ json: { data: {
    categories: [{id: 0, title: '本期'}, {id: '1', title: '上期'}],
    type: Array.from({ length: 7 }, (_, i) => ({id: i, title: '分类' + i})),
  } } }));
  let doneOld;
  const old = new Promise(resolve => { doneOld = resolve; });
  await tab.route('**/api/week_filter?*', async r => {
    const query = new URL(r.request().url()).searchParams;
    const type = query.get('type');
    if (type === '1') await old;
    const id = query.get('id') + type;
    await r.fulfill({ json: { data: { total: 40, list: [{ id: '6' + id, name: '作品' + id }] } } });
  });
  await tab.goto(origin + '/#/week');
  await tab.getByText('作品00').waitFor();
  const start = tab.waitForRequest(req => req.url().includes('week_filter') && req.url().includes('type=1'));
  await tab.locator('.week-types button').nth(1).click();
  await start;
  await tab.locator('.week-types button').last().click();
  await tab.getByText('作品06').waitFor();
  doneOld();
  await tab.locator('#week-period').selectOption('1');
  await tab.getByText('作品16').waitFor();
  await tab.locator('.pager button').last().click();
  await tab.getByText('作品16').waitFor();
  assert.match(tab.url(), /week\?id=1&type=6&page=2/);
  assert.equal(await tab.getByText('作品01').count(), 0);
  assert.equal(await tab.locator('.week-types [aria-pressed="true"]').textContent(), '分类6');
  await tab.context().close();
  console.log('子分类深链与返回、排行维度、每周 7 类与零编号、跨期慢响应隔离通过');
}

async function run(engine) {
  await withSite(engine, async site => {
    await home(site);
    await discovery(site);
  });
}

if (require.main === module) {
  const pw = require('playwright');
  run(process.argv.includes('--webkit') ? pw.webkit : pw.chromium)
    .catch(error => { console.error(error); process.exitCode = 1; });
}
