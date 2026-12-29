'use strict';

// 从本仓库的真实 SPA 与隔离原型复测几何位置。仅 --capture 时覆写本目录 baseline 下的样本截图。
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const pw = require(process.env.JMW_PW || 'playwright');
const {withSite} = require('../../test/browse-browser.test.js');
const {books, extended, initial, episode, cover, comic, uri} = require('./art.js');
const webkit = process.argv.includes('--webkit');
const capture = !webkit && process.argv.includes('--capture');
const file = pathToFileURL(path.join(__dirname,'index.html')).href;
const engine = webkit ? pw.webkit : pw.chromium;
const fixture = (id) => {
  const b=books[id];
  return {id:String(id+100),name:b.title,author:b.author,category:{title:b.type},tags:b.tags};
};
const series=Array.from({length:158},(_,i)=>({id:String(7001+i),sort:i+1,name:'第 '+(i+1)+' 话 · '+episode(0,i+1)}));
const source = books.map(b=>fixture(b.id));
const samples = books.filter(b=>[b.type,...b.tags].includes('旅行')).map(b=>fixture(b.id));
const fave = {list:source,total:source.length,folder_list:{0:'全部',1:'想看'}};
const historyItems=initial.map(([id,ch,p])=>({aid:String(100+id),photoId:String(7000+ch),page:p-1,total:28,name:books[id].title}));
const home = [[1,2,3,7,9,11],[4,5,6,8,10,7],[7,8,9,10,11,0]].map((ids,i)=>({
  id:i+1,type:'promote',title:['本周精选','最新上架','热门连载'][i],content:ids.map(fixture)
}));
function setData(state) {
  const original=state.handleApi;
  state.imageCount=28;
  const images = books.map(b=>cover(b.id));
  state.handleApi=(url,res)=>{
    const key=url.pathname.slice(5);
    if(key==='img'&&url.searchParams.has('path')){
      const i=Number(url.searchParams.get('path').match(/\d+/)?.[0])-100;
      res.writeHead(200,{'Content-Type':'image/svg+xml'});
      res.end(images[i]||images[0]);return true;
    }
    const json = {
      home:{data:home}, me:{user:state.guest?null:{id:'1',username:'青川'}},
      album:{data:{...source[0],description:books[0].intro,series,series_id:'1',likes:632,total_views:135694,
        comment_total:42,related_list:source.slice(1)}},
      favorites:{data:fave},search:{data:{content:url.searchParams.get('page')>1?[]:samples}},
      week_filter:{data:{list:source.filter((_,i)=>i%2),total:6}},
    }[key];
    if(!json)return original(url,res);
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(json));return true;
  };
}

async function settled(tab){
  await tab.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const pics=Array.from(document.images).filter(i=>i.src&&i.getBoundingClientRect().top<innerHeight&&i.getBoundingClientRect().left<innerWidth);
    await Promise.allSettled(pics.map(i=>i.decode()));
  });
}
async function y(tab,selector){
  const el=tab.locator(selector).first();
  await el.waitFor({state:'attached'});
  return el.evaluate(e=>Math.round(e.getBoundingClientRect().top));
}
async function visible(tab,selector,bar){
  return tab.evaluate(([cards,footer])=>{
    const limit=document.querySelector(footer).getBoundingClientRect().top;
    return Array.from(document.querySelectorAll(cards)).filter(el=>{
      const r=el.getBoundingClientRect();
      return r.width>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=limit
        &&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }).length;
  },[selector,bar]);
}
async function snap(tab,name){
  if(!capture)return;
  await tab.screenshot({type:'jpeg',quality:93,path:path.join(__dirname,'baseline',name+'.jpg'),animations:'disabled'});
}
// 只在回环样本模拟配置可用，拦下发送按钮，不调用生成接口。
async function checkChat({state,origin,createTab}){
  const pass=state.handleApi;
  let nonConfig=0;
  state.handleApi=(url,res)=>{
    if(url.pathname==='/api/ai/config'){
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({enabled:true,searchEnabled:true}));return true;
    }
    if(url.pathname.startsWith('/api/ai/'))nonConfig++;
    return pass(url,res);
  };
  const tab=await createTab(667,300,{colorScheme:'light'});
  await tab.goto(origin+'/#/ai');
  await tab.waitForSelector('.ai-composer-actions button.primary:enabled');
  await settled(tab);
  const box=async()=>tab.evaluate(()=>{
    const info=sel=>{
      const el=document.querySelector(sel),r=el.getBoundingClientRect();
      const ok=el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      return [Math.round(r.y),Math.round(r.bottom),ok];
    };
    return {back:info('.ai-back-link'),input:info('.ai-input'),send:info('.ai-composer-actions button.primary'),frame:info('.ai-main')};
  });
  await snap(tab,'chat');
  const old=await box();
  const ime=async guarded=>tab.evaluate(guarded=>{
    const field=document.querySelector('.ai-input'),button=document.querySelector('.ai-composer-actions button.primary');
    let attempts=0;
    const save=field.onkeydown;
    const catchIntent=e=>{e.preventDefault();e.stopImmediatePropagation();attempts++};
    button.addEventListener('click',catchIntent,true);
    if(guarded)field.onkeydown=e=>{if(!e.isComposing&&e.keyCode!==229)save.call(field,e)};
    const results=[];
    for(const extra of [{isComposing:true},{keyCode:229},{shiftKey:true},{}]){
      attempts=0;
      const evt=new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...extra});
      field.dispatchEvent(evt);
      results.push(extra.keyCode&&evt.keyCode!==229?null:attempts);
    }
    field.onkeydown=save;button.removeEventListener('click',catchIntent,true);
    return results;
  },guarded);
  const baseCount=await ime(false),guardedCount=await ime(true);
  await tab.addStyleTag({content:`/* 短屏会话暂用自己的返回入口，不再叠加全站两条导航。仅在 .ai-main 存在时启用。 */
.ai-main{grid-template-columns:minmax(0,1fr)}
@media(max-width:899px) and (max-height:500px){
  body:has(.ai-main) :is(#topbar,#tabbar){display:none}
  #main:has(.ai-main){padding:0}
  .ai-page{height:100dvh;padding:var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);gap:6px}
  .ai-main{border-radius:0;border:0;min-width:0}
  .ai-toolbar{flex-direction:column;padding:3px 12px 5px;align-items:stretch;gap:2px}
  .ai-toolbar-title,.ai-toolbar-controls{flex:none}
  .ai-toolbar-copy small,.ai-composer-hint,.ai-input-label{display:none}
  .ai-toolbar-controls{flex-wrap:nowrap;overflow-x:auto;justify-content:start;scrollbar-width:none}
  .ai-toolbar-controls>*{flex:none}
  .ai-toolbar :is(.icon-btn,.ai-back-link,.btn,.input,summary,label){min-height:44px;align-items:center}
  .ai-toolbar .icon-btn{min-width:44px}
  .ai-search-settings-grid{position:fixed;top:auto;right:10px;bottom:62px;left:10px;max-height:65dvh;width:auto;overflow:auto}
  .ai-composer{padding:6px 12px}
  .ai-composer-inner{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center;padding:4px 5px 4px 10px;border-color:var(--line-strong)}
  .ai-input{height:44px;min-height:44px;line-height:1.4;font-size:16px;padding:10px 4px}
  .ai-composer-actions{margin:0}
  .ai-composer-actions .btn{min-height:44px;min-width:48px}
  .ai-empty-state{padding:5px}
  .ai-empty-kicker{display:none}
  .ai-empty-state h2{font-size:20px}
  .ai-conversation{min-height:0;padding:5px 10px}
}
@media(min-width:761px) and (max-width:899px) and (max-height:500px){.ai-page{grid-template-columns:218px minmax(0,1fr)}}`});
  await tab.evaluate(()=>document.querySelector('.ai-input').setAttribute('aria-label','消息'));
  await settled(tab);
  const now=await box();
  await snap(tab,'chat-trial');
  console.log('667x300 [top,bottom,center hit]',old,now);
  console.log('Send intent [composing,229,Shift,Enter]',baseCount,guardedCount);
  for(const [width,height]of [[320,580],[360,740],[390,844],[430,900],[568,320],[667,300],[760,390],[761,375],[812,375],[899,420]]){
    await tab.setViewportSize({width,height});await settled(tab);
    const m=await box();
    for(const k of ['back','input','send'])assert(m[k][2],width+' '+k+' '+JSON.stringify(m));
  }
  await tab.context().close();
  state.handleApi=pass;
  assert.equal(nonConfig,0);
  assert.equal(guardedCount[0],0);
  assert.equal(guardedCount[3],1);
}
async function main({state,origin,createTab}){
  await checkChat({state,origin,createTab});
  setData(state);
  const tab=await createTab(390,844,{colorScheme:'light'});
  const report={}, density={};
  // 固定列数复测，分开内容排列与封面大小的影响；恢复原值后才做下一项。
  async function countAt(t,key,current,cols) {
    const grid=await t.locator(current?'.grid':'.books').first();
    const previous=await grid.evaluate((el,n)=>{
      const old=el.style.gridTemplateColumns;
      el.style.gridTemplateColumns='repeat('+n+', minmax(0,1fr))';
      return old;
    },cols);
    await settled(t);
    const count=current?await visible(t,'.grid a.comic-card','#tabbar'):await visible(t,'.books .book','.dock');
    density[key]??={};
    density[key][(current?'current':'proposal')+cols]=count;
    await grid.evaluate((el,old)=>{el.style.gridTemplateColumns=old},previous);
    await settled(t);
  }
  // 做一张完全本地的测试正文，交给原测试站点的图片接口。
  await tab.setViewportSize({width:390,height:646});
  await tab.evaluate(async src=>{
    const viewport=document.createElement('meta');
    viewport.name='viewport';viewport.content='width=device-width,initial-scale=1';document.head.append(viewport);
    const img=new Image();
    img.src=src;
    await img.decode();
    document.body.style.margin='0';document.body.append(img);
  },uri(comic(0,8)));
  await settled(tab);
  state.png=await tab.screenshot();
  await tab.setViewportSize({width:390,height:844});
  await tab.goto(origin+'/#/search');
  await tab.evaluate(items=>localStorage.jmw_local_history=JSON.stringify(items),historyItems);
  const navigate=async (dest,sel)=>{
    await tab.goto(dest);
    await tab.locator(sel).first().waitFor({state:'attached'});
    await settled(tab);
  };
  const before=async(name,hash,sel)=>{
    await navigate(origin+'/#/'+hash,sel);
    await settled(tab);
    await snap(tab,name);
  };
  await before('home','','.swiper .slide.on');
  report.home=[await y(tab,'.continue-card')];
  await before('category','category','.category-grid');
  await before('week','week','.grid a');
  report.week=[await y(tab,'.grid a')];
  await before('result','search?q=旅行','.grid a');
  report.search=[await y(tab,'.grid a')];
  report.searchCards=[await visible(tab,'.grid a.comic-card','#tabbar')];
  for(const n of [2,3])await countAt(tab,'search',true,n);
  await before('shelf','favorites?o=mp&folder=0','.grid a');
  report.shelf=[await y(tab,'.grid a')];
  report.shelfCards=[await visible(tab,'.grid a.comic-card','#tabbar')];
  for(const n of [2,3])await countAt(tab,'shelf',true,n);
  await tab.locator('.favorite-card-check').first().check();
  await settled(tab);
  report.select=[await y(tab,'.grid a')];
  await snap(tab,'manage');
  await before('recent','local-history','.local-history-item');
  await before('detail','album/100','.chapter-item.is-current');
  report.cta=[await y(tab,'.album-read')];
  report.firstEpisode=[await y(tab,'.chapter-item')];
  report.episode91=[await y(tab,'.chapter-item.is-current')];
  if(capture){
    const desktop=await createTab(1366,800,{colorScheme:'light'});
    await desktop.goto(origin+'/#/album/100');
    await desktop.locator('.chapter-item.is-current').first().waitFor();
    await settled(desktop);
    await snap(desktop,'desktop');
    await desktop.context().close();
  }
  await before('user','user','.profile-card');
  await before('settings','settings','.setting-group');
  if(capture){
    // 只写临时上下文，退出即丢弃；下载区的阅读上限和解码不属于本次几何检查。
    await tab.goto(origin+'/#/user');
    await tab.waitForSelector('.user-page');
    await tab.evaluate(async entries=>{
      const off=await import('/js/offline.js');
      for (const [aid,name,ids] of entries){
        const coverBlob=await (await fetch('/api/img?path=/media/albums/'+aid+'_3x4.jpg')).blob();
        await off.putOfflineAlbum({aid,name,coverBlob});
        for(const sort of ids){
          const blob=await (await fetch('/api/img?u=fixture')).blob();
          const photoId=String(7000+sort);
          await off.putOfflineChapter({aid,photoId,complete:true,imageCount:28,name:'第 '+sort+' 话',sort,totalBytes:blob.size*28});
          for (let index=0;index<28;index++)await off.putOfflineImage({aid,photoId,index,width:390,height:646,decoded:true,blob});
        }
      }
    },[['103',books[3].title,[22]],['100',books[0].title,[90,91,92]]]);
    await before('offline','downloads','.offline-album');
    await before('local','offline/100/7091','.r-page-media img');
    await tab.locator('.r-fab').click();
    await tab.locator('.r-topbar button').first().waitFor();
    await settled(tab);
    await snap(tab,'reader');
    await tab.evaluate(()=>{
      const prefs=JSON.parse(localStorage.jmw_setting);
      localStorage.jmw_setting=JSON.stringify({...prefs,readMode:'scroll'});
    });
    await tab.reload();
    await tab.waitForSelector('.pages img');
    // 等待默认长卷恢复位置后再前往章尾，避免 80 ms 的恢复计时器把读者拉回。
    await tab.waitForFunction(()=>document.querySelector('.pages')?.scrollTop>0);
    await settled(tab);
    await tab.keyboard.press('End');
    await tab.waitForFunction(()=>document.querySelector('.r-center')?.textContent==='28 / 28');
    await tab.waitForFunction(()=>document.querySelectorAll('.pages .slot')[27]?.querySelector('img')?.naturalWidth>0);
    await tab.evaluate(()=>{const pages=document.querySelector('.pages');pages.scrollTop=pages.scrollHeight});
    await settled(tab);
    await tab.waitForFunction(()=>document.querySelector('.r-scroll-footer')?.getBoundingClientRect().bottom<=innerHeight+1);
    await snap(tab,'end');
  }
  await before('ai','ai','.ai-input');
  const widths = () => tab.evaluate(()=>['.ai-main','.ai-toolbar','.ai-input','.ai-back-link'].map(sel=>{
    const elem=document.querySelector(sel),r=elem.getBoundingClientRect();
    return [r.width,r.right].map(Math.round);
  }));
  const aiBefore=await widths();
  await tab.addStyleTag({content:'.ai-main{grid-template-columns:minmax(0,1fr)}'});
  await settled(tab);
  const aiAfter=await widths();
  await snap(tab,'ai-trial');
  assert(aiAfter[3][1]<=390);
  console.log('AI [width,right] for .ai-main, toolbar, input, back:',aiBefore,aiAfter);

  // 压力样本：只换作品副题，不修改封面、排序和位置。
  const originals=fave.list;
  fave.list=source.map((b,i)=>({...b,name:extended[i]||b.name}));
  const stress=await createTab(390,844,{colorScheme:'light'});
  await stress.goto(origin+'/#/favorites?o=mp&folder=0');
  await stress.getByText(extended[0],{exact:true}).first().waitFor({state:'attached'});
  await settled(stress);
  await snap(stress,'titles');
  await stress.context().close();
  fave.list=originals;
  // 登录：只在临时浏览器验证标签是否关联，不输入、不提交账号。
  state.guest=true;
  const login=await createTab(390,844,{colorScheme:'light'});
  await login.goto(origin+'/#/user');
  await login.waitForSelector('.login-panel');
  await settled(login);
  await snap(login,'guest');
  const labels=async()=>login.evaluate(()=>Array.from(document.querySelectorAll('.login-panel input'),el=>el.labels.length));
  const labelsBefore=await labels();
  const loginTop=await y(login,'.login-panel');
  await login.locator('.login-panel label').first().click();
  const focusBefore=await login.evaluate(()=>document.activeElement===document.querySelector('.login-panel input'));
  await login.addStyleTag({content:`
    .login-intro{display:none}
    .user-page>.login-panel{margin-top:14px!important;border-radius:16px;box-shadow:none}
    .login-panel h2{text-align:left!important;margin-bottom:22px!important}
    .login-panel label{cursor:text}
    .login-panel .field .input{min-height:46px}
    .guest-feedback-entry{margin-top:18px}
  `});
  await login.evaluate(()=>document.querySelectorAll('.login-panel .field').forEach((row,i)=>{
    row.querySelector('input').id='demo-login-'+i;
    row.querySelector('label').htmlFor='demo-login-'+i;
  }));
  await settled(login);
  await snap(login,'guest-trial');
  await login.locator('.login-panel label').first().click();
  const labelsAfter=await labels();
  const focusAfter=await login.evaluate(()=>document.activeElement===document.querySelector('.login-panel input'));
  console.log('login label count, focus, top',labelsBefore,focusBefore,loginTop,labelsAfter,focusAfter,await y(login,'.login-panel'));
  assert.deepEqual(labelsAfter,[1,1]);
  assert(focusAfter);
  await login.context().close();
  state.guest=false;
  await tab.context().close();

  const baselineReader=await createTab(390,844,{colorScheme:'light'});
  await baselineReader.goto(origin+'/#/read/7091?aid=100');
  await baselineReader.locator('.r-page-media img').first().waitFor();
  await baselineReader.locator('.r-fab').click();
  await baselineReader.locator('.r-topbar [aria-label="打开阅读设置"]').click();
  await baselineReader.locator('[aria-label="跳转页码"]').waitFor();
  report.slider=[await y(baselineReader,'[aria-label="跳转页码"]')];
  await baselineReader.context().close();
  const demo=await createTab(390,844,{colorScheme:'light'});
  for(const [hash,selectors] of [
    ['home',{home:'.resume'}],['week',{week:'.books .book'}], ['search/旅行',{search:'.books .book'}],
    ['shelf',{shelf:'.books .book'}],['manage/example',{select:'.books .book'}],
    ['book/0',{cta:'.start',firstEpisode:'.ep',episode91:'.ep[aria-current]'}],['tools/0',{slider:'.scrub'}],
  ]){
    await demo.goto(file+'#'+hash);
    for(const [key,sel] of Object.entries(selectors)){
      await demo.locator(sel).first().waitFor({state:'attached'});
      await settled(demo);
      report[key].push(await y(demo,sel));
      if(key==='search'||key==='shelf'){
        report[key+'Cards'].push(await visible(demo,'.books .book','.dock'));
        for(const n of [2,3])await countAt(demo,key,false,n);
      }
    }
  }
  console.table(Object.fromEntries(Object.entries(report).map(([k,[current,prototype]])=>[k,{current,prototype}])));
  console.table(density);
  assert.equal(report.select[1],report.shelf[1]);
  assert(report.episode91[1]+46<782);
  await demo.context().close();
}
withSite(engine,main).catch(err=>{console.error(err);process.exitCode=1});
