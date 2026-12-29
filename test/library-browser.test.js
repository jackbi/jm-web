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

async function accountHistory({ createTab, origin }) {
  const tab = await createTab();
  const open = () => tab.goto(origin + '/#/watch-history');
  const items = [
    { id:'181', album_id:'100', photo_id:'7091', name:'海岛 第 1 话' },
    { id:'182', album_id:'100', photo_id:'7092', name:'海岛 第 2 话' },
    { id:'183', name:'长夜', _historyIds:['789'] },
    { id:'184', name:'旅行' },
  ];
  let delay;
  const writes = [];
  await tab.route('**/api/history?*', r => r.fulfill({ json: { scope:'cloud', data:{ list: items, total:4 } } }));
  await tab.route('**/api/history/delete', async r => {
    const {id} = r.request().postDataJSON();
    writes.push(id);
    if (delay) await delay;
    if (id === '183') return r.fulfill({status: 504, json:{error:'timeout'}});
    await r.fulfill({ json: { ok:true, scope:id === '181' ? 'session' : 'cloud' } });
  });
  await open();
  const rows = tab.locator('.watch-history .local-history-item');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 3);
  assert.equal(await rows.first().locator('.local-history-album').getAttribute('href'), '#/album/100');
  assert.equal(await rows.first().locator('.history-resume').getAttribute('href'), '#/read/7091?aid=100');
  assert.equal(await rows.nth(1).locator('.history-resume').count(), 0, '只有记录 ID 不能推断话号');
  assert.equal(await tab.locator('.local-history-item a button').count(), 0);
  const search = tab.locator('.local-history-controls input');
  await search.fill('长夜');
  assert.equal(await tab.locator('.local-history-item:visible').count(), 1);
  await search.fill('');
  const baseline = await tab.evaluate(() => localStorage.jmw_local_history);
  const clear = tab.getByText('清空已加载', {exact:true});
  await clear.click();
  await tab.locator('.jmw-modal-actions .danger').click();
  const outcome = tab.locator('.history-outcome');
  await outcome.getByRole('button',{name:'刷新',exact:true}).waitFor();
  assert.match(await outcome.textContent(), /云端删除 1 条.*仅本会话隐藏 1 条.*未确认/);
  assert.deepEqual(writes, ['181','182','183']);
  assert(await clear.isDisabled());
  assert.equal(await tab.evaluate(() => localStorage.jmw_local_history), baseline);
  await outcome.getByRole('button',{name:'刷新',exact:true}).click();
  await rows.first().waitFor();
  let release;
  delay = new Promise(resolve => { release = resolve; });
  await clear.click();
  await tab.locator('.jmw-modal-actions .danger').click();
  await outcome.getByText('停止').waitFor();
  await tab.locator('.history-source a[href="#/local-history"]').click();
  await tab.locator('.history-page:not(.watch-history) .history-resume').first().waitFor();
  release();
  await tab.waitForTimeout(120);
  assert.deepEqual(writes, ['181','182','183','181'], '离开后不可续发已确认队列的下一条');
  await tab.context().close();
  console.log('账号历史分组、独立续读、确认范围、云端与会话分流、结果未知和离页停止通过');
}

async function run(engine) {
  await withSite(engine, async site => {
    await home(site);
    await discovery(site);
    await accountHistory(site);
  });
}

if (require.main === module) {
  const pw = require('playwright');
  run(process.argv.includes('--webkit') ? pw.webkit : pw.chromium)
    .catch(error => { console.error(error); process.exitCode = 1; });
}
