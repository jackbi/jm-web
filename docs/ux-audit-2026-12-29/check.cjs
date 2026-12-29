'use strict';
// 原型专用，直接打开本目录文件，不访问真实站点，不调用 Service Worker。
const path=require('node:path'),{pathToFileURL}=require('node:url'),assert=require('node:assert/strict');
const pw=require(process.env.JMW_PW||'playwright'),engine=process.argv.includes('--webkit')?pw.webkit:pw.chromium;
const folder=__dirname;
const url=pathToFileURL(path.join(folder,'index.html')).href;
const sizes=[[320,580],[360,740],[390,844],[430,900],[667,300],[812,375],[900,680],[1366,800]];
const pages=['home','category','week','list/旅行','new','rank','search','search/旅行','search/未找到这本书','book/0','book/2','shelf','manage/example','recent','offline','me','tools/0','local/0/91','appearance','read/0','localpage/0/91','localtools/0/91','localend/0/91'];
const testOnly=process.argv.includes('--flow');
const issues=[];
let scans=0;
async function sketch(browser,w,h){
 const t=await browser.newPage({viewport:{width:w,height:h},isMobile:w<900,hasTouch:w<900,colorScheme:[360,812,1366].includes(w)?'dark':'light',
   reducedMotion:'reduce',serviceWorkers:'block'});
 t.setDefaultTimeout(5200);
 t.on('pageerror',e=>issues.push([w,'runtime',e.stack||e.message]));
 t.on('console',m=>{if(m.type()==='error')issues.push([w,'console',m.text().slice(0,180)])});
 t.on('request',r=>{if(!/^(file|data):/.test(r.url()))issues.push([w,'unexpected',r.url()])});
 return t;
}
const ready=async t=>{await t.evaluate(async()=>{
 await document.fonts.ready;
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
})};
async function layout(browser,w,h){
 const t=await sketch(browser,w,h);
 await t.goto(url+'#home');
 if(w===390)await t.addStyleTag({content:':root{--top:47px;--base:34px}'});
 for(const slug of pages){
   await t.goto(url+'#'+slug);
   await t.locator('#content').waitFor({state:'attached'});
   await ready(t);
   const bad=await t.evaluate(()=>{
    const out=[];
    const r=document.documentElement;
    if(r.scrollWidth>innerWidth+1)out.push('root x: '+r.scrollWidth);
    if(document.activeElement.tagName==='INPUT')out.push('auto focus');
    for(const el of document.querySelectorAll('a,button,select,input,main,dialog,.sheet-body,.page-title,.shelf-filter,.bottom,.hero,.book-actions,.entry,.line-option,.query,.reader-actions,.reader-foot,.bulk')){
      const rect=el.getBoundingClientRect();
      if(!rect.width||!rect.height||el.closest('[hidden],[inert],.sr,.skip,.resume-tray')||getComputedStyle(el).visibility==='hidden')continue;
      const cls=el.className||el.tagName;
      if(rect.left< -1||rect.right>innerWidth+1)out.push('x: '+cls+' '+Math.round(rect.left)+'..'+Math.round(rect.right));
      if(el.clientWidth&&el.scrollWidth>el.clientWidth+2&&!el.matches('input,main,select'))out.push('scroll '+cls+' '+el.scrollWidth+'/'+el.clientWidth);
      if(el.matches('a,button,select')&&!el.disabled&&Math.min(rect.width,rect.height)<43.8)out.push('target '+cls+' '+Math.round(rect.width)+'x'+Math.round(rect.height));
    }
    if(innerWidth===390&&location.hash==='#book/0'){
     const item=document.querySelector('.ep[aria-current]'),rect=item.getBoundingClientRect(),dock=document.querySelector('.dock').getBoundingClientRect();
     if(rect.bottom>dock.top+1)out.push('episode '+Math.round(rect.bottom)+' dock '+dock.top);
    }
    if(location.hash==='#tools/0'){
      for(const el of document.querySelectorAll('.reader-head button,.reader-actions button,.scrub')){
       const r=el.getBoundingClientRect();
       if(!el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))out.push('cannot hit '+el.className);
      }
    }
    if(document.querySelectorAll('.query input').length>1)out.push('duplicate form');
    return [...new Set(out)];
   });
   scans++;if(bad.length)issues.push([w,slug,bad]);
 }
 await t.close();
}
async function chain(browser){
 const t=await sketch(browser,390,844);
 const click=sel=>t.locator(sel).first().click();
 const btn=name=>t.getByRole('button',{name,exact:true}).first().click();
 const at=async hash=>{await t.waitForFunction(k=>decodeURIComponent(location.hash)==='#'+k,hash);await ready(t)};
 const hit=async sel=>assert(await t.locator(sel).first().evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}),sel+' 不可点击');
 const go=async hash=>{await t.goto(url+'#'+hash);await at(hash)};
 await go('home');
 await click('.home-query input');
 await t.locator('.query input').fill('旅行');
 await t.keyboard.press('Enter');
 await at('search/旅行');
 assert.equal(await t.locator('.book').count(),8);
 await t.locator('.query input').fill('旅行草稿');
 for(const width of [1140,375,390]){
   await t.setViewportSize({width,height:844});await ready(t);
   assert.equal(await t.locator('.query input').inputValue(),'旅行草稿','跨断点丢草稿');
 }
 await btn('排除标签');await btn('推理');await btn('应用');
 assert.equal(await t.locator('.book').count(),7);
 assert.equal(await t.locator('.query input').inputValue(),'旅行草稿','改筛选丢草稿');
 await btn('恢复显示推理');
 await click('a[href="#book/0"]');await at('book/0');
 assert.equal(await t.locator('.ep').count(),24);
 await hit('.ep[aria-current]');
 await btn('正序');assert.equal((await t.locator('.ep').first().innerText()).trim(),'158');
 await btn('定位');await hit('.ep[aria-current]');
 await btn('显示章节名称');assert((await t.locator('.ep').first().innerText()).includes('话'));
 await btn('切为数字网格');await click('.start');await at('read/0');
 assert.equal(await t.locator('.counter').textContent(),'8 / 28');
 await t.keyboard.press('ArrowRight');assert.equal(await t.locator('.counter').textContent(),'9 / 28');
 await click('.reader-fab');await hit('.reader-head button');
 await btn('目录');assert.equal(await t.locator('dialog[open]').count(),1);
 await t.locator('dialog input[type=search]').fill('101');
 await click('.matches button');assert((await t.locator('.reader-title').innerText()).includes('101'));
 await t.locator('.scrub').focus();await t.keyboard.press('ArrowRight');
 assert.equal(await t.locator('.range-num').textContent(),'2 / 28');
 await btn('设置');await t.locator('dialog[open]').waitFor();await t.keyboard.press('Escape');
 await t.locator('dialog[open]').waitFor({state:'detached'});
 await hit('.reader-head button');await btn('退出阅读器');await at('book/0');
 assert((await t.locator('.start').textContent()).includes('101'));
 await btn('返回上一页');await at('search/旅行');
 assert.equal(await t.locator('.query input').inputValue(),'旅行草稿');
 await click('.dock a[href="#shelf"]');await at('shelf');
 const y=()=>t.locator('.book').first().evaluate(b=>b.getBoundingClientRect().top);
 const initial=await y();
 await btn('管理');await at('manage');
 await click('.selectable');assert.equal(await y(),initial);
 await btn('取消收藏');await btn('取消');assert.equal(await t.locator('.selectable[aria-pressed=true]').count(),1);
 await btn('移动');await btn('想看');await btn('完成');await at('shelf');
 await btn('全部');await btn('想看');assert.equal(await t.locator('.book').count(),4);
 await btn('列表视图');await click('.shelf-tabs a[href="#offline"]');await at('offline');
 await btn('重试');assert.equal(await t.locator('.entry').count(),3);
 await click('.entry .sub');await at('local/0/90');
 await btn('显示阅读工具栏');await btn('下一话');
 assert((await t.locator('.reader-title').textContent()).includes('91'));
 await btn('退出阅读器');await at('offline');
 await click('.dock a[href="#me"]');await at('me');
 await click('.preferences .line-option');await btn('深色');
 assert.equal(await t.locator('html').getAttribute('data-theme'),'dark');
 await click('[role=switch]');await click('.dock a[href="#home"]');await at('home');
 assert.equal(await t.locator('.resume').count(),0);
 await t.close();
 console.log('interaction chain passed');
}
async function edgeCases(browser){
 // 长卷的页码/章尾、强制两列和长标题。真实站点的时序单独见 resume.cjs。
 const t=await sketch(browser,390,844);
 const visit=async suffix=>{await t.goto(url+suffix);await t.waitForSelector('main');await ready(t)};
 const btn=name=>t.getByRole('button',{name,exact:true}).first().click();
 const current=async n=>{
   await t.waitForFunction(k=>document.querySelector('.counter')?.textContent===k+' / 28',n);
   await ready(t);
   assert.equal(await t.locator('.counter').textContent(),n+' / 28');
 };
 await visit('#read/0');
 await t.locator('.tap-surface.flow').waitFor();await current(8);
 await t.keyboard.press('End');await current(28);
 assert(await t.locator('.chapter-end .primary').evaluate(e=>{
    const r=e.getBoundingClientRect();
    return r.y>=0&&r.bottom<=innerHeight&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
 }));
 await t.locator('.chapter-end .primary').click();
 assert((await t.locator('.reader-title').textContent()).includes('92'));
 await current(1);
 await btn('显示阅读工具栏');await btn('上一话');await current(28);
 assert((await t.locator('.reader-title').textContent()).includes('91'));
 await btn('下一话');await current(1);await btn('隐藏工具栏');
 await t.keyboard.press('PageDown');await current(2);
 await btn('显示阅读工具栏');await btn('设置');await btn('单页翻阅');await btn('关闭');
 await current(2);assert.equal(await t.locator('.flow').count(),0);
 await btn('设置');await btn('连续滚动');await t.keyboard.press('Escape');await t.locator('dialog[open]').waitFor({state:'detached'});await current(2);
 await btn('隐藏工具栏');
 await t.locator('.flow').evaluate(e=>{e.scrollTop+=95});await ready(t);
 const saved=await t.locator('.flow').evaluate(e=>e.scrollTop);
 await btn('显示阅读工具栏');await btn('目录');await btn('关闭');await btn('隐藏工具栏');
 assert(Math.abs(saved-await t.locator('.flow').evaluate(e=>e.scrollTop))<2,'开关工具不应滚动正文');
 await t.keyboard.press('Escape');await t.waitForSelector('.book-actions .start');
 await t.locator('.start').click();await current(2);
 assert(Math.abs(saved-await t.locator('.flow').evaluate(e=>e.scrollTop))<2,'同一章的页内位置应可恢复');
 await visit('?roomy#shelf');
 for(const slug of ['shelf','search/旅行']){
   await visit('?roomy#'+slug);
   const n=await t.locator('.books').first().evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length);
   assert.equal(n,2);
   const count=await t.evaluate(()=>Array.from(document.querySelectorAll('.books .book')).filter(b=>b.getBoundingClientRect().bottom<=document.querySelector('.dock').getBoundingClientRect().top).length);
   assert.equal(count,4);
 }
 for(const width of [320,390,900]){
   await t.setViewportSize({width,height:844});await visit('?long#shelf');
   const bounds=()=>t.locator('.books .book').evaluateAll(els=>els.map(e=>Math.round(e.getBoundingClientRect().top+scrollY)));
   const rows=await bounds();
   assert(await t.locator('.vertical .caption strong').evaluateAll(labels=>labels.every(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1)));
   await btn('管理');await t.locator('.selectable').first().click();
   assert.deepEqual(await bounds(),rows,'长标题管理态换行导致位移');
   await btn('完成');await t.waitForSelector('.books a');
   await btn('网格视图');
   assert(await t.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await btn('列表视图');
 }
 // 桌面键盘从表单到面板、关闭回到触发器；中文编辑时不执行快捷键。
 await t.setViewportSize({width:1366,height:800});
 await visit('#search/旅行');
 await t.keyboard.press('/');assert(await t.locator('.query input').evaluate(el=>el===document.activeElement));
 await t.locator('.query input').fill('中文草稿');
 await t.locator('.query input').dispatchEvent('keydown',{key:'Escape',isComposing:true});
 assert.equal(await t.locator('.query input').inputValue(),'中文草稿');
 await t.keyboard.press('Escape');assert.equal(await t.locator('.query input').inputValue(),'');
 const open=t.getByRole('button',{name:'排除标签',exact:true});
 await open.focus();await t.keyboard.press('Enter');
 await t.locator('dialog[open]').waitFor();await t.keyboard.press('Escape');
 await t.locator('dialog[open]').waitFor({state:'detached'});
 assert(await open.evaluate(el=>el===document.activeElement),'Esc 应把焦点还给触发器');
 await t.setViewportSize({width:390,height:844});
 await visit('#home');await t.locator('.phone-landing a[href="#recent"]').click();
 await btn('账号历史');assert.equal(await t.locator('.history-source [aria-pressed="true"]').textContent(),'账号历史');
 await t.locator('.dock a[href="#me"]').click();await t.locator('.personal-stats a[href="#recent/local"]').click();
 assert.equal(await t.locator('.history-source [aria-pressed="true"]').textContent(),'本机历史');
 await visit('#appearance');await btn('深色');
 assert.equal(await t.locator('html').getAttribute('data-theme'),'dark');
 assert.equal(await t.locator('dialog[open]').count(),0,'从对照页直接进入外观，选中主题后不应再次弹出');
 await t.close();
 console.log('long titles, density, scroll, keyboard and focus passed');
}
async function companion(browser){
  // 公开调研链接只检查锚点，不访问外网。检查对照页的本地图和内嵌原型。
  const t=await sketch(browser,1366,800);
  const doc=file=>pathToFileURL(path.join(folder,file)).href;
  const check=async page=>{
    await ready(page);
    await page.evaluate(()=>Promise.all(Array.from(document.images,img=>img.decode())));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'非预期横向溢出：'+page.url());
  };
  await t.goto(doc('review.html')+'#home');
  const buttons=await t.locator('#menu button').all();
  assert.equal(buttons.length,18);
  for(const [i,button] of buttons.entries()){
    await button.click();
    await t.waitForFunction(index=>document.querySelector('#picker')?.selectedIndex===index&&
       document.querySelector('#menu')?.children[index]?.getAttribute('aria-current')==='page',i);
    await check(t);
    const frame=t.locator('#concept iframe');
    if(await frame.count()){
      const inner=t.frameLocator('#concept iframe');
      await inner.locator('main').waitFor();
      assert(await inner.locator('html').evaluate(async root=>{
        await document.fonts.ready;
        await Promise.all(Array.from(document.images,img=>img.decode()));
        return root.scrollWidth<=innerWidth+1;
      }),'案例内部横向溢出：'+i);
    }
  }
  await t.goto(doc('review.html')+'#ai');
  await t.locator('#landscape').click();
  await t.locator('.shortscreen #concept img').waitFor();await check(t);
  await t.goto(doc('review.html')+'#shelf');
  await t.locator('#two').click();
  await t.frameLocator('iframe').locator('html.roomy .book').first().waitFor();
  await t.setViewportSize({width:390,height:844});
  await t.locator('[data-view="before"]').click();
  assert(await t.locator('#before').isVisible());
  await t.locator('[data-view="after"]').click();
  assert(await t.locator('#after').isVisible());await check(t);
  await t.goto(doc('guide.html'));
  for(const width of [320,390,667,1024,1366]){
    await t.setViewportSize({width,height:760});
    for(const b of await t.locator('#samples button').all()){await b.click();await check(t)}
    await t.locator('button.theme').last().click();await check(t);
  }
  await t.locator('#samples button').nth(5).click();
  await t.locator('#cell button').click();
  assert.equal(await t.locator('#samples [aria-pressed=true]').textContent(),'已核对');
  await t.close();
  console.log('guide and 18 comparisons, including landscape chat, passed');
}
(async()=>{
 const browser=await engine.launch(engine===pw.webkit?{proxy:{server:'http://127.0.0.1:1'}}:{args:['--disable-background-networking','--proxy-server=http://127.0.0.1:1']});
 try{
  if(!testOnly&&!process.argv.includes('--pages'))for(const [w,h] of sizes)await layout(browser,w,h);
  console.log(engine.name(),scans+' layout checks; issues:',JSON.stringify(issues));
  if(!process.argv.includes('--pages')){await chain(browser);await edgeCases(browser)}
  if(!testOnly)await companion(browser);
  assert.equal(issues.length,0,JSON.stringify(issues.slice(0,4)));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
