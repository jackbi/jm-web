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

async function entry({ createTab, origin }) {
  const tab = await createTab(640, 320);
  let gate = true, submitted = 0, authCount = 0;
  await tab.addInitScript(() => {
    if (!sessionStorage.initialized) {
      sessionStorage.initialized = 'true';
      localStorage.jmw_setting = JSON.stringify({ clipboardAutoDetectEnabled: false, hideRecent: false });
    }
  });
  await tab.route('**/api/me', r => gate
    ? r.fulfill({status:401,json:{needAuth:true}})
    : r.fulfill({json:{user:null}}));
  await tab.route('**/api/auth', async r => {
    authCount++;
    if (authCount === 1) return r.fulfill({json:{}});
    gate = false;
    await r.fulfill({json:{ok:true}});
  });
  await tab.route('**/api/home**', r => { submitted++; return r.continue(); });
  await tab.goto(origin + '/#/');
  const password = tab.locator('#password-gate-input');
  const onboarding = tab.locator('.onboarding-overlay');
  await password.waitFor();
  assert(!await password.evaluate(el => document.activeElement === el));
  assert.equal(await onboarding.count(),0);
  assert.equal(await tab.locator('.continue-card').count(),0);
  await password.fill('test-secret');
  await password.press('Enter');
  await tab.locator('#password-gate-error').filter({hasText:'未确认'}).waitFor();
  assert.equal(await tab.locator('.continue-card').count(),0);
  assert.equal(await onboarding.count(),0);
  await password.press('Enter');
  await onboarding.waitFor();
  assert.equal(await password.count(),0);
  assert.equal(await onboarding.locator('input, select').count(),0);
  assert.equal(submitted,0);
  assert.equal(authCount,2);
  assert.equal(await tab.locator('.continue-card').count(),0);
  await tab.keyboard.press('Tab');
  assert(await onboarding.locator('button').evaluate(el => {
    const b = el.getBoundingClientRect();
    return el === document.activeElement && b.top >= 0 && b.bottom <= innerHeight;
  }));
  await tab.keyboard.press('Enter');
  await tab.locator('.continue-card').first().waitFor();
  const settings = await tab.evaluate(() => JSON.parse(localStorage.jmw_setting));
  assert(settings.onboardingCompleted && settings.nsfwWarningDismissed);
  assert(!settings.clipboardAutoDetectEnabled && !settings.autoSignInEnabled);
  await tab.evaluate(() => {
    for (let i = 0; i < 3; i++) window.dispatchEvent(new Event('jmw-access-required'));
  });
  await password.waitFor();
  assert.equal(await password.count(),1);
  assert.equal(await tab.locator('.continue-card').count(),0);
  await password.fill('test-secret');
  await password.press('Enter');
  await tab.locator('.continue-card').first().waitFor();
  assert.equal(await onboarding.count(),0);
  assert.equal(authCount,3);
  await tab.context().close();
  console.log('横屏门禁、首次必要确认、验证前无历史、并发失效只重开一个口令层通过');
}

async function operations({ createTab, origin }) {
  const tab = await createTab(320,600);
  const key = 'owner-in-memory';
  const access = [];
  let change = 0, probe = 0, clear = 0, reads = 0, healthy = false;
  const doh = { current:'a', providers:[{id:'a',name:'A'},{id:'custom',name:'自定义'}], enabled:false };
  await tab.route('**/api/**', r => {
    const req = r.request();
    const url = new URL(req.url());
    const secret = req.headers()['x-jmw-ops'];
    const auth = secret === key;
    const respond = (json,status=200) => r.fulfill({json,status});
    const deny = () => respond({opsLogin:true},403);
    if (secret || url.href.includes(key)) access.push([url.pathname,auth,url.href.includes(key)]);
    switch (url.pathname.slice(5)) {
      case 'config': return respond({ dataSources:{ builtin:{hosts:2},mixed:{hosts:4},network:{available:false} } });
      case 'doh':
        if (!auth) return secret ? deny() : respond({restricted:true,opsLogin:true});
        if (req.method()==='GET') return respond(doh);
        change++;
        if (change === 1) return respond({});
        return respond({...doh,enabled:true});
      case 'doh/test':
        probe++;
        return respond({ms:65,addresses:['192.0.2.1']});
      case 'logs':
        if (!auth) return deny();
        if (req.method() === 'DELETE') { clear++; return respond(clear === 1 ? {} : {ok:true}); }
        reads++;
        return respond({ logs:['info','warn','error'].map((level,index) => ({
          time: new Date(1234567890000 + index).toISOString(), level, message:'line-' + index,
        })) });
      case 'update':
        return respond({currentVersion:'1.2.3',latestVersion:'1.3.0',available:healthy,status:healthy?'available':'unavailable',
          url:'https://example.invalid/not-an-update'});
      default: return r.continue();
    }
  });
  await tab.route('**/healthz', r => r.fulfill({status:healthy?200:503,json:{ok:healthy}}));
  const login = async () => {
    const form = tab.locator('.ops-auth');
    await form.locator('input').fill(key);
    await form.locator('button').click();
  };
  await tab.goto(origin + '/#/network');
  const select = tab.locator('#personal-source');
  await select.selectOption('mixed');
  assert.equal(await tab.evaluate(() => JSON.parse(localStorage.jmw_setting).dataSource),'mixed');
  assert.equal(await tab.locator('.ops-settings').count(),0);
  assert.equal(change,0);
  await tab.locator('.ops-details summary').click();
  await login();
  const test = tab.getByText('保存并测速');
  await test.click();
  const status = tab.locator('.ops-page .operation-status');
  await status.filter({hasText:'保存结果未确认'}).waitFor();
  assert(await test.isDisabled());
  assert.equal(probe,0);
  await tab.getByRole('button',{name:'重新读取'}).click();
  await test.click();
  await status.filter({hasText:'解析成功'}).waitFor();
  assert.deepEqual([change,probe],[2,1]);
  await tab.getByText('退出管理').click();
  await tab.locator('.ops-details summary').waitFor();
  assert.equal(await tab.locator('.ops-settings').count(),0);
  assert.equal(await select.inputValue(),'mixed');
  await tab.goto(origin + '/#/logs?limit=35');
  await login();
  const summary = tab.locator('.log-counts b');
  await summary.first().waitFor();
  assert.deepEqual(await summary.allTextContents(),['3','1','1']);
  const pre = tab.locator('.log-viewer');
  assert(!await pre.isVisible());
  await tab.locator('.log-detail summary').click();
  await tab.getByLabel('日志级别').selectOption('warn');
  assert.match(await pre.innerText(),/line-1/);
  assert.doesNotMatch(await pre.innerText(),/line-[02]/);
  const wipe = tab.getByRole('button',{name:'清空运行日志'});
  await wipe.click();
  await tab.keyboard.press('Escape');
  assert.equal(clear,0);
  await wipe.click();
  await tab.getByRole('button',{name:'全部清空'}).click();
  await status.filter({hasText:'清空结果未确认'}).waitFor();
  assert(await wipe.isDisabled());
  assert.equal(clear,1);
  await tab.locator('.log-summary').getByRole('button',{name:'刷新'}).click();
  await wipe.click();
  await tab.getByRole('button',{name:'全部清空'}).click();
  await status.filter({hasText:'已清空'}).waitFor();
  assert.equal(reads,2);
  assert.deepEqual(await summary.allTextContents(),['0','0','0']);
  await tab.getByText('退出管理').click();
  await tab.locator('.ops-auth').waitFor();
  assert.equal(await tab.locator('.log-summary').count(),0);
  await tab.evaluate(() => {
    window.promptCount = 0;
    const event = new Event('beforeinstallprompt',{cancelable:true});
    event.prompt = async () => { window.promptCount++; };
    event.userChoice = Promise.resolve({outcome:'dismissed'});
    window.dispatchEvent(event);
  });
  await tab.goto(origin + '/#/about');
  await tab.getByText('健康检查失败（503）').waitFor();
  await tab.getByText('JM Web 1.2.3',{exact:true}).waitFor();
  await tab.getByText('未能检查更新').waitFor();
  assert.equal(await tab.evaluate(()=>window.promptCount),0);
  const add = tab.locator('.device-status button').filter({hasText:'安装到设备'});
  await add.click();
  await add.waitFor({state:'hidden'});
  assert.equal(await tab.evaluate(()=>window.promptCount),1);
  await tab.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));
  await tab.getByText('已安装到本机').waitFor();
  healthy = true;
  await tab.getByText('重新检查').click();
  await tab.getByText('服务运行正常').waitFor();
  await tab.getByText('发现新版本 1.3.0').waitFor();
  assert.equal(await tab.locator('.about-page a[target]').count(),0);
  assert(access.length > 5 && access.every(([path,valid,url]) =>
    ['/api/logs','/api/doh','/api/doh/test'].includes(path) && valid && !url));
  assert(!await tab.evaluate(k=>[localStorage,sessionStorage].some(s=>JSON.stringify(s).includes(k)),key));
  assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await tab.context().close();
  console.log('本机线路与全站权限、保存不明不连测、日志汇总筛选与清空核对、独立健康、安装手势与更新状态通过');
}

async function extract({createTab,origin}) {
  const tab = await createTab(320,625);
  await tab.addInitScript(() => {
    window.reads = 0;
    Object.defineProperty(navigator,'clipboard',{value:{readText:async () => {
      window.reads++;
      return 'JM1234 album/1234 photo/4567 12345678901234';
    }}});
  });
  await tab.goto(origin + '/#/extract');
  const field = tab.locator('#extract-input');
  await field.fill('JM0987');
  assert.equal(await tab.evaluate(()=>window.reads),0);
  assert.equal(await tab.locator('.extract-results a').count(),0);
  await tab.getByRole('button',{name:'识别编号',exact:true}).click();
  const ids = () => tab.locator('.extract-results a').evaluateAll(els=>els.map(el=>el.hash));
  assert.deepEqual(await ids(),['#/album/0987']);
  await field.fill('无');
  assert.deepEqual(await ids(),[]);
  await tab.getByText('粘贴并识别').click();
  await tab.locator('.extract-results a').last().waitFor();
  assert.deepEqual(await ids(),['#/album/1234','#/album/4567']);
  assert.equal(await tab.evaluate(()=>window.reads),1);
  await tab.context().close();
  console.log('显式粘贴、编号去重、超长数字不拆分与结果失效通过');
}

async function assistant({createTab,origin,state}) {
  // 用真正的本地分块响应而非等待整段回复后 fulfill，覆盖停止、部分内容和路由销毁。
  const original = state.handleApi;
  let enabled = false, outcome = 'ok', paused = null;
  const chats = [], lookups = [];
  const chunk = text => 'data: ' + JSON.stringify({choices:[{delta:{content:text}}]}) + '\r\n\r\n';
  const done = 'data: [DONE]\n\n';
  state.handleApi = (url,res) => {
    if (url.pathname === '/api/ai/config') {
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({enabled,searchEnabled:true,searxngConfigured:false}));
      return true;
    }
    if (!['/api/ai/chat','/api/ai/search'].includes(url.pathname)) return original(url,res);
    let body = '';
    res.req.setEncoding('utf8');
    res.req.on('data', block=>{ body+=block; });
    res.req.on('end',()=>{
      const request = JSON.parse(body);
      if (url.pathname.endsWith('/search')) {
        lookups.push(request);
        res.writeHead(200,{'Content-Type':'application/json'});
        res.end(JSON.stringify({results:[{url:'javascript:alert(1)',title:'引用',content:'摘录'}]}));
        return;
      }
      chats.push(request);
      res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store'});
      if (outcome === 'ok') res.end(chunk('**第一段**') + chunk('，回答 ' + chats.length) + done);
      else if (outcome === 'empty') res.end(done);
      else {
        paused = res;
        res.write(chunk('测试分段\n'.repeat(160) + '还在生成'));
      }
    });
    return true;
  };
  const tab = await createTab(320,612);
  const input = tab.locator('.ai-input');
  const preferences = tab.locator('.ai-preferences');
  const info = tab.locator('.ai-note:not(.ai-storage)');
  const stop = tab.getByRole('button',{name:'停止',exact:true});
  const latest = tab.locator('.ai-message.assistant .ai-message-body').last();
  const stored = () => tab.evaluate(()=>JSON.parse(localStorage.jmw_ai_sessions || '[]'));
  try {
    await tab.goto(origin + '/#/ai');
    await tab.getByText('AI 服务尚未配置').waitFor();
    assert.equal(await input.count(),0);
    assert.deepEqual(await stored(),[]);
    enabled = true;
    await tab.getByText('重新检查').click();
    await preferences.click();
    await tab.getByText('管理人格').click();
    await tab.getByText('新建人格').click();
    const form = tab.locator('#persona-editor');
    await form.getByLabel('名称').fill('向导');
    await form.getByLabel('自定义提示').fill('按顺序回答');
    await tab.getByText('保存人格').click();
    await tab.locator('.persona-row').waitFor();
    await tab.goBack();
    await preferences.click();
    await tab.getByRole('combobox',{name:'对话人格'}).selectOption({label:'向导'});
    await tab.getByText('深度思考').click();
    await tab.getByText('搜索来源与范围').click();
    await tab.getByLabel('结果条数').fill('8');
    await tab.getByLabel('结果条数').blur();
    await tab.keyboard.press('Escape');
    assert(await preferences.evaluate(el=>el===document.activeElement));
    await input.fill('今天的问题');
    await input.press('Enter');
    await latest.locator('strong').waitFor();
    assert.equal(await latest.innerText(),'第一段，回答 1');
    assert.equal(chats[0].persona.name,'向导');
    assert(chats[0].think);
    assert.equal(lookups[0].resultCount,8);
    assert.equal(await tab.locator('.ai-citations a').count(),0);
    assert.equal(await tab.locator('.ai-citations li').count(),1);
    await tab.locator('.ai-message.user').getByText('编辑').click();
    await tab.locator('.jmw-modal-textarea').fill('重新提问');
    await tab.getByRole('button',{name:'保存并重新生成'}).click();
    await latest.filter({hasText:'回答 2'}).waitFor();
    assert.equal(lookups.length,1);
    await tab.getByLabel('上一个分支').click();
    await latest.filter({hasText:'回答 1'}).waitFor();
    await tab.getByLabel('下一个分支').click();
    await latest.filter({hasText:'回答 2'}).waitFor();
    const branches = (await stored())[0].messages[0].branches;
    assert.deepEqual(branches.map(b => b.followingMessages.length),[1,0], '活动分支不应递归重复保存后文');
    await input.fill('待发送内容');
    await tab.locator('.ai-mobile-new').click();
    assert.equal(await input.inputValue(),'');
    await tab.locator('.ai-mobile-menu').click();
    await tab.locator('.ai-session').getByText('今天的问题').click();
    assert.equal(await input.inputValue(),'待发送内容');
    assert(!(await tab.evaluate(()=>localStorage.jmw_ai_sessions.includes('待发送内容'))));
    outcome = 'slow';
    await input.fill('需要较长回答');
    await input.press('Enter');
    await latest.filter({hasText:'还在生成'}).waitFor();
    await tab.setViewportSize({width:640,height:320});
    await tab.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert(await stop.evaluate(el=>{
      const r = el.getBoundingClientRect();
      return r.top>=0 && r.bottom<=innerHeight && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }));
    const conversation = tab.locator('.ai-conversation');
    await conversation.evaluate(el => {
      el.scrollTop = 0; window.savedFirst = el.firstElementChild;
    });
    await tab.locator('.ai-latest').waitFor();
    paused.write(chunk('新增结束段'));
    await latest.filter({hasText:'新增结束段'}).waitFor();
    assert(await conversation.evaluate(el=>el.scrollTop < 5 && window.savedFirst === el.firstElementChild));
    await stop.click();
    await info.filter({hasText:'已停止生成'}).waitFor();
    assert((await stored())[0].messages.at(-1).interrupted);
    assert(await conversation.evaluate(el=>el.scrollTop < 5));
    await tab.locator('.ai-latest').click();
    await tab.locator('.ai-latest').waitFor({state:'hidden'});
    if (paused && !paused.destroyed) paused.end(done);
    outcome = 'empty';
    await tab.getByText('重新生成',{exact:true}).click();
    await info.filter({hasText:'没有收到回复'}).waitFor();
    assert((await stored())[0].messages.at(-1).content.includes('新增结束段'));
    assert.equal(chats.length,4);
    await tab.locator('.ai-mobile-menu').click();
    await tab.locator('.ai-session-delete').first().click();
    await tab.keyboard.press('Escape');
    assert.equal((await stored()).length,1);
    await tab.locator('.ai-session-delete').first().click();
    await tab.getByRole('button',{name:'删除对话',exact:true}).click();
    await tab.locator('.ai-empty-state').waitFor();
    assert.deepEqual(await stored(),[]);
    await tab.keyboard.press('Escape');
    await tab.locator('.ai-sidebar').waitFor({state:'hidden'});
    await input.fill('离开路由');
    outcome = 'slow';
    await input.press('Enter');
    await latest.filter({hasText:'还在生成'}).waitFor();
    await tab.goto(origin + '/#/settings');
    await tab.locator('.setting-group').first().waitFor();
    if (paused && !paused.destroyed) paused.end(chunk('离开后不应写入') + done);
    assert.equal((await stored())[0].messages.length,1);
    assert(!await tab.locator('body').evaluate(b=>b.classList.contains('in-chat')));
  } finally {
    if (paused && !paused.destroyed && !paused.writableEnded) paused.end();
    state.handleApi = original;
    await tab.context().close();
  }
  console.log('AI 未配置只读、人格、设置、搜索、分支与草稿隔离、真实分块、上翻、停止、重试与离开清理通过');
}

async function run(engine) {
  await withSite(engine, async site => {
    await statistics(site);
    await messages(site);
    await entry(site);
    await operations(site);
    await extract(site);
    await assistant(site);
  });
}
if (require.main === module) {
  const pw = require('playwright');
  run(process.argv.includes('--webkit') ? pw.webkit : pw.chromium)
    .catch(error => { console.error(error); process.exitCode = 1; });
}
