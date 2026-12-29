'use strict';

// 在真实 SPA（含 import map 与 CSP）上检查 32 条路由；全程回环地址、原创样张和合成账户。
// node test/routes-browser.test.js [--webkit] [--capture]。只有 --capture 会写入文档截图。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { withSite } = require('./browse-browser.test');
const { books, initial, episode, cover, comic, uri } = require('../docs/ux-audit-2026-12-29/art');

const pages = [
  ['', '.continue-card'],
  ['search', '.search-input-wrap'],
  ['search?q=旅行', '.grid a.comic-card'],
  ['category', 'a.category-tile'],
  ['category/list?c=cat1', '.browse-collection .grid a'],
  ['promote/list?id=1', '.browse-collection .grid a'],
  ['week', '.week-page .grid a'],
  ['album/100', '.chapter-item.is-current'],
  ['read/7091?aid=100', '.r-page-media img'],
  ['favorites', '.grid a.comic-card'],
  ['local-history', '.local-history-item'],
  ['watch-history', '.watch-history .local-history-item'],
  ['downloads', '.offline-album'],
  ['offline/103/7022', '.r-page-media img'],
  ['user', '.profile-card'],
  ['signin', '.sign-grid'],
  ['my-comments', '.comment-item'],
  ['settings', '.preferences-page'],
  ['advanced', '.preferences .disclosure[open] a[href="#/ai"]'],
  ['palette', 'select[aria-label="配色预设"]'],
  ['blocked-tags', '.tag-editor'],
  ['security', '.lock-pattern'],
  ['backup', '.backup-page'],
  ['cache', '.storage-summary strong'],
  ['ai', '.ai-input'],
  ['personas', '.persona-page'],
  ['extract', '#extract-input'],
  ['analytics', '.analytics-metrics'],
  ['popular?days=7', '.analytics-ranking'],
  ['feedback', '.fb-entry'],
  ['about', '.device-status'],
  ['network', '#personal-source'],
  ['logs', '.log-counts'],
];
// 防止以后增加路由后总数仍显示通过。路由表是正则字面量，无需执行客户端代码。
const app = fs.readFileSync(path.resolve(__dirname,'../public/js/app.js'),'utf8');
const routes = [...app.matchAll(/\bre:\s*\/(\^.*?\$)\//g)].map(m=>new RegExp(m[1]));
assert.equal(routes.length,32);
for (const re of routes) assert(pages.some(([route])=>re.test('/'+route.split('?')[0])), String(re)+' 缺少样本');
const viewports = [
  [320, 568, 'light'], [390, 844, 'light'], [667, 300, 'dark'],
  [812, 375, 'light'], [640, 400, 'dark'], [1024, 768, 'light'], [1366, 800, 'dark'],
];
const data = books.map(b => ({
  id:String(b.id + 100), name:b.title, author:b.author, category:{title:b.type}, tags:b.tags,
}));
const series = Array.from({length:158},(_,i)=>({
  id:String(7001+i), sort:i+1, name:'第 ' + (i+1) + ' 话 · ' + episode(0,i+1),
}));
const history = initial.map(([id,ch,p])=>({
  aid:String(100+id), photoId:String(7000+ch), page:p-1, total:28, name:books[id].title,
  chapterName:'第 ' + ch + ' 话 · ' + episode(id,ch),
}));
function fixture(state) {
  const original = state.handleApi;
  const covers = books.map(b=>cover(b.id));
  const home = [[1,2,3,7,9,11],[4,5,6,8,10,7],[7,8,9,10,11,0]].map((ids,i)=>({
    id:i+1, type:'promote', title:['本周精选','最新上架','热门连载'][i], content:ids.map(n=>data[n]),
  }));
  const stats = {
    available:true, persistenceOk:true, days:7, generatedAt:Date.UTC(2026,11,29), startedAt:Date.UTC(2026,1,3),
    totals:{users:1384,accounts:932,anonymous:452,pageViews:25629,comicUsers:923,comics:174},
    trend:[284,456,381,699,401,469,356].map((users,i)=>({date:'2026-12-'+(23+i),users,accounts:176+i*2,pageViews:2405+i*142})),
    ranking:data.map((book,i)=>({aid:book.id,title:book.name,users:863-i*75,views:2307-i*120})), page:1,pageSize:20,total:38,
  };
  const records = history.map((item,n)=>({
    id:'19'+n, name:item.name, album_id:item.aid, photo_id:n%2 ? undefined : item.photoId, photo_name:item.chapterName,
  }));
  const responses = {
    me:{user:{id:'1',uid:'1',username:'青川',level:8,coin:125,exp:8150,nextLevelExp:10000,album_favorites_max:200}},
    home:{data:home},
    favorites:{data:{list:data,total:data.length,folder_list:{0:'全部',1:'想看'}}},
    history:{scope:'cloud',data:{list:records,total:records.length}},
    daily:{data:{daily_id:1,record:Array.from({length:31},(_,i)=>({date:'2026-12-'+(i+1),signed:i>=9&&i<28,bonus:!(i%3)})),three_days_coin:15}},
    user_comments:{data:{list:[{aid:'100',name:books[0].title,content:'这张明信片寄到了吗？'}],total:1}},
    album:{data:{...data[0],description:books[0].intro,series,series_id:'1',likes:632,total_views:135694,comment_total:42,related_list:data.slice(1)}},
    chapter:{data:{aid:'100',speed:'1',images:Array.from({length:28},(_,i)=>({name:(i+1)+'.png',url:'https://example.invalid/media/'+(i+1)+'.png'}))},translation:{available:false}},
    week_filter:{data:{list:data.filter((_,i)=>i%2),total:6}},
    config:{apiHosts:[],dataSources:{builtin:{hosts:2},mixed:{hosts:3},network:{available:true}},translation:{available:false}},
    'ai/config':{enabled:true,searchEnabled:true},
    logs:{logs:[{level:'info',time:'2026-12-29T00:16:45Z',message:'本地测试'}]},
    doh:{restricted:true,opsLogin:true},
    update:{currentVersion:'1.0.0',status:'manual',available:false},
    analytics:stats,
    feedback:{items:['书架里收藏的内容希望可以批量整理，分成几个新组。','下次能不能记住上次选择的主题？',
      '想在断网的时候也能看下载好的作品。'].map((text,i)=>({
      text,id:'item'+i,nickname:['晚星','青川','安'][i],category:i===1?'问题反馈':'功能建议',createdAt:'2026-12-29T02:12:04Z',
      reply:i===1?'在设置里切换主题后会自动记住，刷新页面也能保留。':'',resolved:i===1,
    })),page:1,hasMore:false},
  };
  state.handleApi = (url,res) => {
    const key = url.pathname.slice(5);
    if (key === 'img' && url.searchParams.has('path')) {
      const i = Number(url.searchParams.get('path').match(/\d+/)?.[0])-100;
      res.writeHead(200,{'Content-Type':'image/svg+xml'});
      res.end(covers[i] || covers[0]); return true;
    }
    const body = key === 'search' ? {
      data:{content:url.searchParams.get('page')>1 ? [] : data.filter((_,i)=>[books[i].type,...books[i].tags].includes('旅行'))},
    } : responses[key];
    if (!body) return original(url,res);
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify(body));
    return true;
  };
}

async function seed({items,poster,frame}) {
  const off = await import('/js/offline.js');
  localStorage.jmw_local_history = JSON.stringify(items);
  const blob = await fetch(frame).then(r=>r.blob());
  const photoId = '7022', aid = '103';
  try {
    await off.putOfflineImage({aid,photoId,index:0,decoded:true,width:390,height:646,blob});
  } catch (error) {
    if (error.name !== 'OfflineBlobStorageError') throw error;
    await off.putOfflineAlbum({aid,name:items[1].name});
    await off.putOfflineChapter({aid,photoId,name:items[1].chapterName,complete:false,imageCount:1});
    return false;
  }
  await off.putOfflineAlbum({aid,name:items[1].name,coverBlob:await fetch(poster).then(r=>r.blob())});
  await off.putOfflineChapter({aid,photoId,name:items[1].chapterName,complete:true,imageCount:1,totalBytes:blob.size});
  return true;
}

async function settle(tab) {
  await tab.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  });
}

function audit() {
  const issues = [];
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
    && !el.closest('[inert], [aria-hidden=true], [hidden]');
  const within = (el, tolerance = 1) => {
    const r = el.getBoundingClientRect();
    return r.left >= -tolerance && r.right <= innerWidth + tolerance;
  };
  const describe = el=>el.id || el.className || el.getAttribute('aria-label') || el.tagName;
  const root = getComputedStyle(document.documentElement);
  const safe = key => parseFloat(root.getPropertyValue('--safe-'+key)) || 0;
  const inset = [safe('left'),safe('right'),safe('top'),safe('bottom')];
  const page = document.querySelector('.page:not(.ai-page)');
  if (page) {
    const box = page.getBoundingClientRect(), style = getComputedStyle(page);
    if (box.left + parseFloat(style.paddingLeft) < inset[0] - 1 || box.right - parseFloat(style.paddingRight) > innerWidth - inset[1]+1)
      issues.push('cutout ' + describe(page));
  }
  const containers = ['html','body','#topbar','#tabbar','#main','.page','.grid','.setting-group','.setting-item','.album-read',
    '.chapter-range','.signin-summary','.download-center','.r-topbar','.r-bottom','.ai-toolbar','.ai-main',
    '.log-actions','.profile-card','.fb-entry','.analytics-ranking','.history-page','.search-form','.favorite-controls'];
  for (const el of document.querySelectorAll(containers.join(','))) {
    if (visible(el) && el.clientWidth && el.scrollWidth > el.clientWidth + 1) {
      issues.push('overflow ' + describe(el) + ' ' + el.scrollWidth + '/' + el.clientWidth);
    }
  }
  for (const el of document.querySelectorAll('button,summary,a[href],select,input,textarea')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const label = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.title ||
      [...el.labels||[]].some(x=>x.textContent.trim()) || el.querySelector('img[alt]:not([alt=""])') ||
      (!/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.textContent.trim());
    if (!label) issues.push('unnamed ' + describe(el));
    if (el.closest('#topbar,#tabbar,.ai-toolbar,.ai-composer,.r-topbar,.r-bottom')) {
      if (!within(el) || r.top < inset[2] - 1 || r.bottom > innerHeight - inset[3] + 1 ||
          r.left < inset[0]-1 || r.right > innerWidth-inset[1]+1) issues.push('offscreen ' + describe(el));
      const at = document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      if (!el.disabled && !el.contains(at) && !el.closest('label')?.contains(at)) issues.push('covered ' + describe(el));
    }
    if (el.matches('.search-input-clear,.history-more,.album-read,.album-directory,.route-back,.r-fab') &&
        (r.height < 43.9 || r.width < 43.9)) issues.push('small touch target ' + describe(el));
    if (r.height < 24 && r.width < 24 && !el.closest('label') && !el.matches('.visually-hidden')) {
      issues.push('tiny ' + describe(el));
    }
  }
  if (document.querySelectorAll('.route-back:not([hidden])').length > 1) issues.push('duplicate back');
  const allIds = [...document.querySelectorAll('[id]')].map(el=>el.id).filter(Boolean);
  if (allIds.length !== new Set(allIds).size) issues.push('duplicate id');
  return [...new Set(issues)];
}

// 布局压力测试而非系统字号仿真：将已经计算的字号各自放大一次，
// 不成倍叠加继承；恢复精确的内联值后再离开当前路由。
async function resizeText(tab, floor) {
  await tab.evaluate(min => {
    const nodes = [...document.querySelectorAll('body,body *')].filter(el =>
      el instanceof HTMLElement && el.getClientRects().length > 0 && !el.matches('img,canvas,video'));
    const values = nodes.map(el=>parseFloat(getComputedStyle(el).fontSize));
    const restore = nodes.map(el=>[el,el.style.fontSize,el.style.getPropertyPriority('font-size')]);
    window.resetTestFonts = () => {
      for (const [el,value,priority] of restore) el.style.setProperty('font-size', value, priority);
      delete window.resetTestFonts;
    };
    nodes.forEach((el,i) => el.style.setProperty('font-size',
      (min ? Math.max(min,values[i]) : values[i]*2)+'px','important'));
  },floor);
  try {
    await settle(tab);
    return await tab.evaluate(audit);
  } finally {
    await tab.evaluate(()=>window.resetTestFonts());
  }
}

async function capture(tab, images, name) {
  await tab.evaluate(async () => {
    await Promise.allSettled([...document.images].filter(img => {
      const b = img.getBoundingClientRect();
      return img.src && b.top < innerHeight && b.left < innerWidth;
    }).map(el=>el.decode()));
  });
  await settle(tab);
  images[name] = await tab.screenshot({animations:'disabled'});
}
async function board(site, images, title, keys) {
  const file = path.join(__dirname,'..','docs','ux-rollout-2026-12-29',title+'.jpg');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tab = await site.createTab(1620, 868, {isMobile:false});
  await tab.setContent('<body style="display:flex;gap:12px;padding:12px;margin:0;background:#c2c9d2">' +
    keys.map(k=>'<img src="data:image/png;base64,'+images[k].toString('base64')+'">').join(''));
  await tab.screenshot({type:'jpeg',quality:89,path:file});
  await tab.context().close();
}

async function examine(site, engine, captureProof) {
  const { state, origin, createTab } = site;
  fixture(state);
  const art = await createTab();
  state.png = Buffer.from(await art.evaluate(async src => {
    const img = new Image(); img.src = src; await img.decode();
    const canvas = document.createElement('canvas'); canvas.width=390; canvas.height=646;
    canvas.getContext('2d').drawImage(img,0,0,390,646);
    return canvas.toDataURL().split(',')[1];
  },uri(comic(0,8))), 'base64');
  await art.context().close();
  const defects = new Set(), images = {};
  const fixtureErrors = [];
  let restricted = 0;
  for (const [width,height,colorScheme] of viewports) {
    const coarse = width === 1024 || (width < 900 && width !== 640);
    const tab = await createTab(width,height,{
      colorScheme, isMobile:coarse, hasTouch:coarse, deviceScaleFactor:width === 640 ? 2 : 1,
      ...(width === 640 && engine.name() === 'chromium' ? {forcedColors:'active'} : {}),
    });
    await tab.route('**/healthz',r=>r.fulfill({json:{ok:true}}));
    tab.on('console',event=>{if (event.type()==='error') fixtureErrors.push([width,event.text().slice(0,160)]);});
    await tab.goto(origin + '/#/search');
    await tab.locator('.search-input-wrap').waitFor();
    const blobs = await tab.evaluate(seed,{items:history,poster:uri(cover(3)),frame:'data:image/png;base64,'+state.png.toString('base64')});
    if (!blobs) {
      assert.equal(engine.name(),'webkit');
      restricted++;
    }
    const saving = captureProof && width === 390;
    if (width === 812) await tab.addStyleTag({ content: ':root{--safe-left:44px;--safe-right:44px;--safe-bottom:21px}' });
    if (width === 1024) await tab.addStyleTag({ content: ':root{--safe-top:24px;--safe-bottom:20px}' });
    for (const [route,selector] of pages) {
      let chapterReads = 0;
      const checkReads = req => { if (/\/api\/(chapter|img|album)\?/.test(req.url())) chapterReads++; };
      if (route.startsWith('offline/')) tab.on('request',checkReads);
      await tab.goto(origin + '/#/' + route, {waitUntil:'domcontentloaded'});
      const target = !blobs && route.startsWith('offline/') ? '.r-failure' : selector;
      await tab.locator(target).first().waitFor();
      if (route.startsWith('read/') || route.startsWith('offline/') && blobs) {
        await tab.locator('.r-fab').click();
        await tab.locator('.r-topbar[aria-hidden="false"]').waitFor();
      }
      await settle(tab);
      const findings = await tab.evaluate(audit);
      if (route === 'favorites') {
        const progress = await tab.locator('.card-meta').first().evaluate(el=>({
          short:el.innerText, full:el.title, overflow:el.scrollWidth-el.clientWidth,
        }));
        if (progress.overflow > 1 || !/91.*8.*页/.test(progress.short) || !/风从海上来/.test(progress.full))
          findings.push('favorite progress ' + JSON.stringify(progress));
      }
      for (const item of findings) defects.add(width+' '+(route || 'home')+' '+item);
      if (route.startsWith('offline/')) {
        assert.equal(chapterReads,0,'离线页不应向网络请求正文或元数据');
        tab.off('request',checkReads);
      }
      if (saving && ['','search?q=旅行','favorites','album/100','read/7091?aid=100','downloads','user','settings','analytics','feedback','week'].includes(route)) {
        await capture(tab, images, route || 'home');
        if (route.startsWith('read/')) {
          await tab.getByLabel('打开章节目录').click();
          await tab.locator('.r-drawer .cur').waitFor();
          await capture(tab,images,'drawer');
          await tab.keyboard.press('Escape');
          await tab.locator('.r-drawer.on').waitFor({state:'hidden'});
        }
      }
      if (width === 320 || width === 390 || width === 667) {
        for (const n of width===320 ? [0,20] : [0]) {
          const enlarged = await resizeText(tab,n);
          for (const issue of enlarged) defects.add(width+' '+(route || 'home')+' '+(n?'min20':'200%')+' '+issue);
        }
      }
    }
    await tab.context().close();
    console.log(width + ' × ' + height, colorScheme, blobs ? '离线原件' : '受限降级', '累计异常',defects.size);
  }
  assert.deepEqual(fixtureErrors,[]);
  assert.deepEqual([...defects],[]);
  if (captureProof) {
    await board(site,images,'discover',['home','search?q=旅行','week','favorites']);
    await board(site,images,'read',['album/100','read/7091?aid=100','drawer','downloads']);
    await board(site,images,'account',['user','settings','analytics','feedback']);
  }
  console.log(routes.length,'路由及搜索结果 ×',viewports.length,'组，布局、标签、关键控制、控制台和离线范围通过，受限窗口',restricted);
}

if (require.main === module) {
  const engine = process.argv.includes('--webkit') ? require('playwright').webkit : require('playwright').chromium;
  withSite(engine,site=>examine(site,engine,engine.name()==='chromium' && process.argv.includes('--capture')))
    .catch(error=>{console.error(error);process.exitCode=1;});
}
