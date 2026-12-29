'use strict';

// node test/tools-browser.test.js [--webkit]。访客和站长均使用回环站点预设的合成响应。
const assert = require('node:assert/strict');
const { withSite } = require('./browse-browser.test');

async function statistics({createTab,origin}) {
  const tab = await createTab(320,660);
  let outcome = 'ok';
  const queries = [];
  await tab.route('**/api/analytics?*', r => {
    const q = new URL(r.request().url()).searchParams;
    const days = +q.get('days'), page = +q.get('page');
    queries.push([days,page]);
    if (outcome === 'error') return r.fulfill({status:503,json:{error:'error'}});
    const trend = Array.from({length:days},(_,i) => ({
      date:'2026-11-' + String(i+1).padStart(2,'0'), users:32+i, accounts:21, pageViews:52+i,
    }));
    return r.fulfill({json:{available:true,limited:outcome==='limited',persistenceOk:true,
      totals:{users:90,pageViews:128,accounts:70,anonymous:20,comicUsers:32,comics:21},
      ranking:outcome==='empty'?[]:[{aid:'100',title:'测试'.repeat(50), users:101,views:302}],
      trend, startedAt: Date.UTC(2026,9,29),generatedAt:Date.UTC(2026,10,30),page,pageSize:20,total:21}});
  });
  await tab.goto(origin + '/#/analytics?days=30');
  const columns = tab.locator('.analytics-column');
  await columns.last().waitFor();
  assert.equal(await columns.count(),30);
  await columns.last().focus();
  await tab.keyboard.press('Home');
  assert(await columns.first().evaluate(el=>el===document.activeElement));
  await tab.keyboard.press('ArrowRight');
  assert.equal(await columns.nth(1).getAttribute('aria-pressed'),'true');
  await tab.locator('.analytics-chart-switch').last().click();
  assert.equal(await columns.nth(1).getAttribute('aria-pressed'),'true');
  await tab.locator('.analytics-daily summary').click();
  assert.equal(await tab.locator('.analytics-daily tbody tr').count(),30);
  assert(await tab.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(queries,[[30,1]], '图表交互不查询服务端');
  await tab.locator('.analytics-tabs a').last().click();
  await tab.locator('.analytics-ranking').waitFor();
  assert.equal(await tab.locator('.analytics-periods .active').getAttribute('href'), '#/popular?days=30');
  await tab.locator('.analytics-pagination a').click();
  await tab.locator('.analytics-rank-number').filter({hasText:/^21$/}).waitFor();
  assert.deepEqual(queries.at(-1),[30,2]);
  outcome = 'limited';
  await tab.locator('.analytics-tabs a').first().click();
  await tab.locator('.analytics-warning').waitFor();
  assert.equal(await columns.count(),30);
  outcome = 'error';
  await tab.locator('.analytics-periods a').first().click();
  await tab.locator('.analytics-content .error-box').waitFor();
  outcome = 'empty';
  await tab.locator('.analytics-content .error-box button').click();
  await tab.locator('.analytics-metrics').waitFor();
  assert.equal(await columns.count(),0);
  await tab.locator('.analytics-tabs a').last().click();
  await tab.locator('.analytics-empty').waitFor();
  assert.equal(await tab.locator('.analytics-periods .active').getAttribute('href'),'#/popular?days=1');
  await tab.context().close();
  console.log('统计日期键盘、数值表、分页与跨视图时间、部分数据、失败重试和空态通过');
}

async function messages({createTab,origin}) {
  const tab = await createTab();
  let committed = false;
  const privateMarker = 'owner-fixture';
  const item = {id:'1',nickname:'示例',createdAt:'2026-10-01T00:00:00Z',text:'公开记录',reply:'',category:'其他'};
  const writes = [], access = [];
  await tab.route('**/api/feedback**', async r => {
    const req = r.request();
    const url = new URL(req.url());
    const admin = req.headers()['x-feedback-admin'];
    const managed = url.pathname.endsWith('/manage') || url.searchParams.get('filter') === 'pending';
    access.push([managed, admin === privateMarker, url.href.includes(privateMarker)]);
    if (managed && admin !== privateMarker) return r.fulfill({status:403,json:{error:'denied'}});
    if (req.method() === 'POST') {
      const body = req.postDataJSON();
      writes.push(body);
      if (managed) return r.fulfill({json:body.action === 'resolve' ? {} : {ok:true}});
      if (writes.length === 1) return r.fulfill({status:504,json:{error:'timeout'}});
      return r.fulfill({status:201,json:{id:'2',...body}});
    }
    const more = committed ? [{...item,id:'2',text:'检查发帖'}] : [];
    return r.fulfill({json:{items:[...more,item],page:1,hasMore:false}});
  });
  await tab.goto(origin + '/#/feedback');
  const text = tab.locator('#fb-message');
  const send = tab.locator('.fb-compose button[type=submit]');
  const write = tab.locator('.fb-write');
  const admin = tab.locator('.fb-admin');
  await tab.locator('.fb-entry').first().waitFor();
  assert(!await text.isVisible());
  assert.equal(await tab.locator('.fb-tools').count(),0);
  await write.click();
  await text.fill('检查发帖');
  await send.click();
  await tab.locator('.fb-reconcile').waitFor();
  assert(await send.isDisabled());
  await text.press('Escape');
  await tab.locator('#tabbar a[href="#/category"]').click();
  await tab.locator('.category-grid').waitFor();
  await tab.goBack();
  await write.click();
  assert.equal(await text.inputValue(),'检查发帖');
  assert(await send.isDisabled());
  committed = true;
  await tab.getByText('核对最新留言').click();
  await tab.locator('.fb-error').filter({hasText:'已找到相同内容'}).waitFor();
  assert(await send.isDisabled());
  assert.equal(writes.length,1);
  await text.fill('不同的第二条');
  await send.click();
  await text.waitFor({state:'hidden'});
  assert.deepEqual(writes[1],{category:'其他',nickname:'',text:'不同的第二条'});
  assert.equal(await text.inputValue(),'');
  await admin.click();
  const pass = tab.locator('.fb-auth input');
  await pass.fill(privateMarker);
  await tab.locator('.fb-auth button').click();
  await tab.locator('.fb-tools').first().waitFor();
  assert.equal(await pass.inputValue(),'');
  await tab.getByText('写回复').first().click();
  const edit = tab.getByLabel('站长公开回复');
  await edit.fill('示例回复');
  await tab.getByText('保存回复').click();
  await edit.waitFor({state:'detached'});
  assert.deepEqual(writes.at(-1),{id:'2',action:'reply',text:'示例回复'});
  await tab.getByText('标记已解决').first().click();
  const uncertain = tab.locator('.fb-entry[data-unknown]');
  await uncertain.waitFor();
  assert(await uncertain.getByText('标记已解决').isDisabled());
  await uncertain.getByText('刷新核对').click();
  await uncertain.waitFor({state:'detached'});
  assert.equal(writes.filter(w=>w.action==='resolve').length,1);
  await admin.click();
  await tab.locator('.fb-tools').first().waitFor({state:'detached'});
  assert(access.every(([managed,valid,url]) => managed === valid && !url));
  assert(!await tab.evaluate(marker => JSON.stringify(localStorage).includes(marker),privateMarker));
  await tab.context().close();
  console.log('浏览优先、结果未知阻止重发、草稿跨返回、独立站长验证及口令不进入公共 GET/存储通过');
}

async function run(engine) {
  await withSite(engine, async site => {
    await statistics(site);
    await messages(site);
  });
}
if (require.main === module) {
  const pw = require('playwright');
  run(process.argv.includes('--webkit') ? pw.webkit : pw.chromium)
    .catch(error => { console.error(error); process.exitCode = 1; });
}
