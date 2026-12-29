'use strict';
// 在新的合成会话内分别测“只知道页码”、显式偏移和快速跳页。诊断脚本：打印观察值，不把旧缺陷当成预期结果。
const {withSite}=require('../../test/browse-browser.test.js');
const pw=require(process.env.JMW_PW||'playwright');
const engine=process.argv.includes('--webkit')?pw.webkit:pw.chromium;
const runs=process.argv.includes('--repeat')?3:1;
const guard=process.argv.includes('--guard');
const trial=guard||process.argv.includes('--trial');

// 两个独立的单因素试验，只对当前回环标签页生效，不改项目文件，不承担修复职责。
// 无按键组：只调整初始锚点。按键组：只在处理 Home / End 时取消旧定时器。
function probe(changeAnchor){
  let js=require('node:fs').readFileSync(require.resolve('../../public/js/reader.js'),'utf8');
  function replace(a,b){
    if(js.split(a).length!==2)throw Error('基线实现已变化，请重新审阅观察点：'+a);
    js=js.replace(a,b);
  }
  if(changeAnchor){
    replace('pageOffset: 0, explicit: true','pageOffset: .5, explicit: true');
    replace('Number(rec.pageOffset) || 0','Number.isFinite(rec.pageOffset) ? rec.pageOffset : .5');
  }else{
    const line="pages.scrollTop = e.key === 'Home' ? 0 : pages.scrollHeight;";
    replace(line,'clearTimeout(restoreTimer); restoreTimer = null; '+line);
  }
  if(guard){
    // 在上述试验上只再改变“恢复期锚点”的归属。目标是验证位置和页码同时稳定；
    // 只针对固定样本几何，不是跨模式、触摸、键盘等所有中断路径的完整实现。
    replace('let restoreTimer = null;',`let restoreTimer = null;
      let initialAnchor = null;
      function alignInitialPage() {
        if (!initialAnchor || state.mode !== 'scroll' || state.destroyed) return false;
        const slot = scrollSlots[initialAnchor.index];
        if (!slot) return false;
        pages.scrollTop = Math.max(0, slot.offsetTop + slot.offsetHeight * initialAnchor.offset - pages.clientHeight / 2);
        initialAnchor.top = pages.scrollTop;
        return true;
      }
      function ownsPosition() {
        if (initialAnchor && Math.abs(pages.scrollTop - initialAnchor.top) > 1) initialAnchor = null;
        return !!initialAnchor;
      }`);
    replace('pages.scrollTop = Math.max(0, slot.offsetTop + slot.offsetHeight * safeOffset - pages.clientHeight / 2);',
      'initialAnchor = { index: idx, offset: safeOffset }; alignInitialPage();');
    replace('const nextTop = snapshot.anchor.getBoundingClientRect().top;',
      'if (ownsPosition() && alignInitialPage()) return; const nextTop = snapshot.anchor.getBoundingClientRect().top;');
    replace('const bestSlot = nearestReaderSlot(scrollSlots, center);',
      'const bestSlot = ownsPosition() ? scrollSlots[initialAnchor.index] : nearestReaderSlot(scrollSlots, center);');
  }
  return js;
}

withSite(engine,async({state,origin,createTab})=>{
  state.imageCount=28;
  const rows=[];
  for (const [source,delay] of [
    ['history',null],['explicit',null],['previous',null],['progress:0',null],['progress:.5',null],['progress:1',null],
    ...Array.from({length:runs},()=>[['progress:.5',0],['progress:.5',180]]).flat()
  ]){
    const t=await createTab(390,844);
    let applied=false;
    if(trial){
      const body=probe(delay==null);
      await t.route(url=>url.origin===origin&&url.pathname==='/js/reader.js',route=>{
        applied=true;
        return route.fulfill({body,contentType:'text/javascript; charset=utf-8'});
      });
    }
    await t.goto(origin+'/#/category');
    await t.waitForSelector('.category-grid');
    await t.evaluate(source=>{
      localStorage.jmw_setting=JSON.stringify({...JSON.parse(localStorage.jmw_setting),readMode:'scroll'});
      if(source.startsWith('progress:'))localStorage.jmw_reader_progress=JSON.stringify({
        '100:7091':{aid:'100',photoId:'7091',page:7,pageOffset:Number(source.split(':')[1]),total:28,mode:'scroll'}
      });
    },source);
    await t.reload();
    await t.waitForSelector('.category-grid');
    await t.evaluate(source=>{
      const watch=new MutationObserver(()=>{
        const pad=document.querySelector('.pages');
        if(!pad?.querySelector('.slot'))return;
        watch.disconnect();
        const current=()=>document.querySelector('.r-center')?.textContent;
        const entry={mounted:performance.now(),initial:current(),endAt:null};
        window.__timing=entry;
        window.addEventListener('keydown',e=>{
          if(e.key==='End')entry.endAt=Math.round(performance.now()-entry.mounted);
        },{capture:true,once:true});
        pad.addEventListener('scroll',()=>{
          if(pad.scrollTop+pad.clientHeight>=pad.scrollHeight-1)entry.reachedBottom=true;
        });
      });
      watch.observe(document.body,{subtree:true,childList:true});
      location.hash='#/read/7091?aid=100'+(source==='explicit'?'&page=7':'');
    },source);
    await t.waitForFunction(()=>!!window.__timing);
    if(source==='previous'){
      await t.waitForSelector('.pages img');
      await t.waitForSelector('.r-topbar [aria-label="打开章节目录"]:not([disabled])',{state:'attached'});
      await t.locator('.r-fab').click();
      await t.locator('.r-topbar [aria-label="打开阅读设置"]').click();
      await t.evaluate(()=>{
        const watch=new MutationObserver(()=>{
          if(location.hash.startsWith('#/read/7090')&&document.querySelector('.r-center')?.textContent==='28 / 28'){
            window.__timing.initial='28 / 28';watch.disconnect();
          }
        });
        watch.observe(document.body,{subtree:true,childList:true,characterData:true});
      });
      await t.locator('.r-chapter-btn').filter({hasText:'上一章'}).click();
      await t.waitForURL('**/#/read/7090?aid=100');
    }
    if(delay!=null){
      if(delay)await t.waitForTimeout(delay);
      await t.keyboard.press('End');
    }
    const key=source==='previous'?'100:7090':'100:7091';
    await t.waitForFunction(k=>JSON.parse(localStorage.jmw_reader_progress||'{}')[k]?.ts>0,key);
    const data=await t.evaluate(key=>{
      const r=window.__timing,rec=JSON.parse(localStorage.jmw_reader_progress)[key];
      const slot=document.querySelectorAll('.pages .slot')[rec.page],pad=document.querySelector('.pages');
      const measured=(pad.scrollTop+pad.clientHeight/2-slot.offsetTop)/slot.offsetHeight;
      return {initial:r.initial,End_ms:r.endAt,hitBottom:!!r.reachedBottom,measured:Number(measured.toFixed(3)),
        final:document.querySelector('.r-center')?.textContent,writtenPage:rec.page+1,offset:Number(rec.pageOffset.toFixed(3))};
    },key);
    if(trial&&!applied)throw Error('未命中回环样本，不能作为对照');
    rows.push({source,...data});
    await t.context().close();
  }
  console.log(engine.name()+(guard?' guard':trial?' trial':' baseline')+': CSS viewport 390x844, page numbers start at 1');console.table(rows);
}).catch(err=>{console.error(err);process.exitCode=1});
