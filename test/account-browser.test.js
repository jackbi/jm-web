'use strict';

// node test/account-browser.test.js [--webkit]。只用临时浏览器、回环地址与合成账号。
const assert = require('node:assert/strict');
const { withSite } = require('./browse-browser.test');

async function account({ createTab, origin }) {
  const tab = await createTab();
  let signed = false;
  let signedIn = false;
  let writes = 0;
  let expire = false;
  let staleRefreshes = 0;
  const user = { uid:'1', id:'1', username:'本机样本', exp:45, nextLevelExp:100,
    album_favorites:13, album_favorites_max:500 };
  await tab.route('**/api/me', r => r.fulfill({json:{user:signedIn ? user : null}}));
  await tab.route('**/api/login', r => {
    signedIn = true;
    return r.fulfill({json:{data:user}});
  });
  await tab.route('**/api/favorites?*', r => {
    if (!expire) return r.fulfill({json:{data:{total:46,list:[]}}});
    staleRefreshes++;
    return r.fulfill({status:401, json:{error:'expired'}});
  });
  const date = await tab.evaluate(() => {
    const d = new Date();
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-');
  });
  await tab.route('**/api/daily?*', r => r.fulfill({ json:{ data:{
    daily_id:'1', record:[{date, signed}], event_name:'测试'.repeat(70),
  }}}));
  await tab.route('**/api/daily_chk', r => {
    writes++; signed = true;
    return r.fulfill({status:504,json:{error:'timeout'}});
  });
  await tab.route('**/api/user_comments?*', r => r.fulfill({json:{data:{total:1,list:[{
    aid:'100', name:'测试作品', content:'本机评论',
  }]}}}));
  await tab.goto(origin + '/#/user');
  await tab.locator('.login-panel').waitFor();
  for (const route of ['local-history','downloads','feedback','analytics']) {
    assert.equal(await tab.locator('.guest-feedback-entry a[href="#/' + route + '"]').count(), 1);
  }
  await tab.getByLabel('用户名', {exact:true}).fill('sample');
  await tab.getByLabel('密码', {exact:true}).fill('sample');
  await tab.locator('.login-panel button').click();
  await tab.locator('.profile-capacity').filter({hasText:'46/500'}).waitFor();
  assert.equal(await tab.locator('.profile-shortcuts a').count(), 4);
  assert.equal(await tab.locator('.profile-shortcuts a').first().getAttribute('href'), '#/favorites?o=mp&folder=0');
  assert.equal(await tab.locator('.user-page a[href="#/favorites"]').count(), 1);
  await tab.locator('.daily-link').click();
  const check = tab.locator('.signin-page .primary');
  await check.waitFor();
  assert.equal(await tab.locator('.sign-grid .today').count(), 1);
  assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await check.click();
  await tab.locator('.signin-result button').waitFor();
  assert(await check.isDisabled());
  await tab.locator('.signin-result button').click();
  await tab.locator('.sign-grid .today.signed').waitFor();
  assert.equal(writes, 1, '不能在签到结果未知时重发');
  await tab.locator('#topbar .route-back').click();
  await tab.locator('.user-page a[href="#/my-comments"]').click();
  await tab.locator('a.comment-item[href="#/album/100"]').waitFor();
  await tab.goBack();
  await tab.locator('.profile-exit').click();
  await tab.locator('.jmw-modal').waitFor();
  await tab.keyboard.press('Escape');
  assert(await tab.locator('.profile-exit').isVisible());
  expire = true;
  await tab.locator('#topbar a[href="#/settings"]').click();
  await tab.locator('.preferences-page').waitFor();
  await tab.goBack();
  await tab.locator('.account-expired').waitFor();
  await tab.waitForTimeout(160);
  assert.equal(staleRefreshes, 1, '账号失效时不应循环重取旧资料');
  assert.equal(await tab.locator('.profile-head').count(), 0);
  await tab.context().close();
  console.log('访客与账号、收藏校准、评论链接、签到超时核对和过期清屏通过');
}

async function preferences({createTab,origin}) {
  const tab = await createTab(360,680);
  await tab.route('**/api/config', r => r.fulfill({json:{
    apiVersion:'1', currentApiHost:'', apiHosts:['https://example.invalid'],
  }}));
  let hostChanges = 0;
  await tab.route('**/api/config/api-host', r => {
    hostChanges++;
    return r.fulfill({status:504,json:{error:'timeout'}});
  });
  const go = hash => tab.goto(origin + '/#/' + hash);
  const settings = () => tab.evaluate(() => JSON.parse(localStorage.jmw_setting));
  await go('settings');
  const theme = tab.getByRole('button', {name:/^主题：/});
  await theme.click();
  await tab.locator('.choice-sheet .choice-row').getByText('深色').click();
  assert.equal((await settings()).theme, 'dark');
  assert.equal(await tab.locator('html').getAttribute('data-theme'), 'dark');
  assert.equal(await theme.locator('.choice-value').textContent(), '深色');
  await theme.click();
  assert.equal(await tab.locator('.choice-row[aria-current=true]').textContent(), '深色');
  await tab.keyboard.press('Escape');
  const rec = tab.getByLabel('首页偏好推荐', {exact:true});
  await rec.check();
  await tab.getByRole('button',{name:/推荐来源/}).click();
  await tab.locator('.choice-row').getByText('账号网络首页').click();
  await rec.uncheck();
  assert.equal((await settings()).recommendSource, 'network');
  const local = await tab.evaluate(() => localStorage.jmw_local_history);
  await tab.getByLabel('隐藏最近记录', {exact:true}).check();
  await tab.locator('.pref-clear').click();
  await tab.locator('.jmw-modal').waitFor();
  await tab.keyboard.press('Escape');
  await go('');
  await tab.locator('.home-content .swiper').waitFor();
  assert.equal(await tab.locator('.continue-card').count(),0);
  assert.equal(await tab.evaluate(() => localStorage.jmw_local_history), local);
  await go('advanced');
  await tab.locator('.preferences-page').waitFor();
  await tab.getByLabel('在“我的”显示 AI', {exact:true}).check();
  const host = tab.locator('.host-config select');
  await host.selectOption({index:1});
  await tab.locator('.host-config button').waitFor();
  assert.equal(await host.inputValue(), '');
  assert(await host.isDisabled());
  await tab.locator('.host-config button').click();
  await tab.waitForFunction(() => document.querySelector('.host-config select')?.disabled === false);
  assert.equal(hostChanges,1,'受影响的读取不能重发设置请求');
  await tab.locator('.pref-item[href="#/palette"]').click();
  await tab.locator('#palette-choice').selectOption('forest');
  await tab.locator('.preferences .pref-item').nth(1).click();
  await tab.locator('.choice-row').getByText('3 列').click();
  assert.equal((await settings()).collectGridColumns,3);
  assert.equal((await settings()).palette,'forest');
  await tab.locator('.route-back').click();
  await tab.locator('.preferences-page').waitFor();
  // 切换域名时会清来源轨迹，直达子页返回统一的设置页。
  const tools = tab.locator('.preferences details').filter({hasText:'工具与快捷操作'});
  if (!await tools.evaluate(el => el.open)) await tools.locator('summary').click();
  await tab.locator('.pref-item[href="#/blocked-tags"]').click();
  const field = tab.getByLabel('全局屏蔽', {exact:true});
  await field.fill('景色');
  await field.evaluate(input => input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', isComposing:true, bubbles:true})));
  assert.equal(await field.inputValue(),'景色');
  await field.press('Enter');
  assert.deepEqual((await settings()).blockedTagList,['景色']);
  await tab.getByLabel('模板名', {exact:true}).fill('仅搜索');
  await tab.getByLabel('模板标签', {exact:true}).fill('甲，乙');
  await tab.getByText('保存模板').click();
  assert.deepEqual((await settings()).blockedTagTemplateList[0].tags,['甲','乙']);
  assert.deepEqual((await settings()).blockedTagList,['景色']);
  await tab.setViewportSize({width:1100,height:700});
  assert.equal(await tab.getByRole('button',{name:/返回上一页/}).count(),1);
  await tab.locator('.route-back').click();
  await tab.locator('.preferences-page').waitFor();
  assert.equal(await tab.locator('.pref-item[href="#/ai"]:visible').count(),1);
  for (const route of ['extract','cache','backup','security','network','logs','personas','about']) {
    assert.equal(await tab.locator('.preferences-page a[href="#/'+route+'"]').count(),1,route);
  }
  await tab.context().close();
  console.log('主题同步、推荐开关、隐藏不删除、线路失败核对、深链、网格、标签模板与输入法通过');
}

async function device({createTab,origin}) {
  const tab = await createTab(390,740);
  const go = hash => tab.goto(origin + '/#/' + hash);
  const setting = () => tab.evaluate(() => JSON.parse(localStorage.jmw_setting));
  await go('security');
  const input = tab.getByLabel('新的 PIN 或口令');
  const save = tab.getByRole('button',{name:'保存并启用',exact:true});
  const modal = tab.locator('.jmw-modal');
  await input.fill('sample-local');
  await save.click();
  await modal.locator('input').fill('not-matched');
  await modal.locator('.btn.primary').click();
  assert(!((await setting()).appLockEnabled));
  await save.click();
  await modal.locator('input').fill('sample-local');
  await modal.locator('.btn.primary').click();
  await tab.waitForFunction(() => JSON.parse(localStorage.jmw_setting).appLockEnabled === true);
  await go('backup');
  const choose = tab.locator('.backup-page input[type=file]');
  const restore = tab.getByRole('button',{name:'预览恢复范围'});
  const file = { format:'jmw-backup', version:2, local:{
    jmw_setting:JSON.stringify({theme:'dark',appLockEnabled:false,onboardingCompleted:false}),
    jmw_search_history:'["synthetic"]',
  } };
  await choose.setInputFiles({ name:'local.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(file)) });
  await restore.click();
  await modal.locator('.danger').waitFor();
  assert.notEqual((await setting()).theme,'dark','预览前不允许写入');
  await tab.keyboard.press('Escape');
  await tab.getByText(/已取消，未写入/).waitFor();
  assert.notEqual((await setting()).theme,'dark');
  await restore.click();
  await modal.locator('.danger').click();
  await tab.locator('.operation-status .btn').waitFor();
  const options = await setting();
  assert.equal(options.theme,'dark');
  assert(options.appLockEnabled && options.onboardingCompleted);
  await tab.reload();
  const lock = tab.locator('.local-lock-overlay');
  await lock.waitFor();
  await tab.setViewportSize({width:667,height:320});
  const recovery = lock.getByRole('button',{name:/清除本机全部数据/});
  await recovery.click();
  const field = modal.locator('input');
  await field.focus();
  await tab.keyboard.type('cancel-only');
  assert.equal(await field.inputValue(),'cancel-only','灾难恢复对话框须能接收实体键盘输入');
  await tab.keyboard.press('Escape');
  await modal.waitFor({state:'detached'});
  assert(await lock.isVisible());
  assert.equal(await tab.evaluate(() => JSON.parse(localStorage.jmw_search_history)[0]),'synthetic');
  await lock.locator('input').fill('sample-local');
  await lock.locator('input').press('Enter');
  await lock.waitFor({state:'hidden'});
  await tab.locator('.backup-page').waitFor();
  await tab.locator('.backup-page .btn.primary').click();
  await modal.getByText('导出未加密备份？').waitFor();
  await tab.keyboard.press('Escape');
  await tab.getByText('已取消导出').waitFor();
  await tab.context().close();
  console.log('凭据二次确认、恢复预览取消、旧备份不覆盖本机锁、横屏锁定与恢复键盘通过');
}

async function run(engine) {
  await withSite(engine, async site => {
    await account(site);
    await preferences(site);
    await device(site);
  });
}

if (require.main === module) {
  const pw = require('playwright');
  run(process.argv.includes('--webkit') ? pw.webkit : pw.chromium)
    .catch(error => { console.error(error); process.exitCode = 1; });
}
