'use strict';

// 可选：node test/browse-benchmark.js <受信的旧版 public/ 和 lib/ 所在目录>
// 浏览器只访问本地合成站点。并排测量，不以单台机器的时钟结果作为 CI 断言。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { withSite } = require('./browse-browser.test');

// 服务端实际生成的 HTML、静态模块闭包、经典脚本与样式表。这里测量可压缩字节，
// 不包含缓存、协议头、API、图片、SW 预缓存或按路由延后加载的文件。
async function startup(publicDir, create) {
  const assets = create({ publicDir });
  const load = (read, key) => {
    const file = path.join(publicDir, key);
    return read(file,fs.statSync(file));
  };
  const index = await load(assets.loadIndex, 'index.html');
  const files = new Set([...index.body.toString().matchAll(/(?:src|href)="(\/(?:js|css)\/[^"?]+\.(?:js|css))\?v=/g)]
    .map(m => m[1]));
  const stats = { modules:0, styles:0, bytes:0, brotli:0 };
  assert(files.has('/js/app.js') && files.has('/css/app.css'));
  for (const key of ['/', ...files]) {
    const entry = key === '/' ? index : await load(assets.load, key);
    stats.bytes += entry.body.length;
    stats.brotli += (await assets.encodedBody(entry,'br') || entry.body).length;
    if (key.endsWith('.js')) stats.modules++;
    if (key.endsWith('.css')) stats.styles++;
  }
  return stats;
}

async function run(chromium, previousRoot) {
  if (!previousRoot) throw new Error('需要旧版目录，见 docs/ux-review-2026-12-23.md');
  const previous = {
    publicDir: path.resolve(previousRoot, 'public'),
    staticAssets: require(path.resolve(previousRoot, 'lib/static-assets.js')).createStaticAssets,
  };
  async function measure(legacy) {
    const samples = [], firstPage = [];
    await withSite(chromium, async ({ state, createTab, origin }) => {
      state.legacy = legacy;
      state.chapterAid = '307'; // 第三页第 8 项
      for (const key of ['me', 'home', 'search', 'album', 'chapter', 'config', 'comments', 'favorites']) {
        state.delay[key] = 400;
      }
      for (let i = 0; i < 5; i++) {
        const tab = await createTab();
        const cards = tab.locator('.grid a.comic-card');
        const elements = tab.locator('#main *');
        await tab.goto(origin + '/#/');
        await tab.locator('.home-content > .hscroll:not(.continue-strip) a').first().waitFor();
        await tab.waitForTimeout(190);
        const home = await elements.count();
        await tab.goto(origin + '/#/search?q=sea');
        await cards.first().waitFor();
        for (const page of [2, 3]) {
          await tab.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          await cards.nth(page * 20 - 1).waitFor();
        }
        const book = cards.nth(47);
        await book.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await tab.waitForTimeout(150);
        const y = await tab.evaluate(() => scrollY);
        state.requests.length = 0;
        await book.click();
        await tab.locator('.album-hero').waitFor();
        await tab.waitForTimeout(750); // 包含详情预热
        const album = await elements.count();
        const action = tab.locator('.action-bar .primary');
        await action.evaluate(el=>el.addEventListener('click',()=>{window.openedAt = performance.now();},{capture:true,once:true}));
        await action.click();
        await tab.waitForFunction(() => !!document.querySelector('.r-page-media img')?.naturalWidth);
        firstPage.push(await tab.evaluate(()=>Math.round(performance.now() - window.openedAt)));
        await tab.waitForTimeout(150);
        await tab.goBack();
        await tab.locator('.album-hero').waitFor();
        await tab.waitForTimeout(160);
        const ms = await tab.evaluate(original => new Promise(resolve => {
          const start = performance.now();
          history.back();
          function frame() {
            const elapsed = performance.now() - start;
            if (location.hash.includes('/search') && document.querySelectorAll('.grid a.comic-card').length >= 60
                && Math.abs(original - scrollY) < 3) return resolve(Math.round(elapsed));
            if (elapsed > 5000) return resolve(null);
            requestAnimationFrame(frame);
          }
          requestAnimationFrame(frame);
        }), y);
        assert.notEqual(ms, null, '5 秒内未恢复列表与滚动位置');
        await tab.waitForTimeout(180);
        const restored = await tab.evaluate(() => scrollY);
        assert(Math.abs(restored - y) < 3, '位置恢复后发生漂移');
        const requests = state.requests.filter(r => !['img', 'analytics/event'].includes(r.endpoint))
          .map(r => r.endpoint === 'search' ? 'search?p=' + r.p : r.endpoint);
        if (!legacy) assert(!state.requests.some(r => r.endpoint === 'search' && r.p <= 3),
          '从详情返回不应重复请求已载入的搜索分页');
        samples.push(ms);
        console.log(JSON.stringify({ legacy, i, home, album, y, restored, ms, requests }));
        await tab.context().close();
      }
    }, legacy ? previous : undefined);
    const median = list => [...list].sort((a,b)=>a-b)[2];
    return { samples, medianMs:median(samples), firstPage, firstPageMedianMs:median(firstPage) };
  }
  const [baseline, candidate] = await Promise.all([measure(true), measure(false)]);
  console.log({ baseline, candidate });
  console.log('static startup', {
    baseline: await startup(previous.publicDir, previous.staticAssets),
    candidate: await startup(path.resolve(__dirname, '../public'), require('../lib/static-assets').createStaticAssets),
  });
}

module.exports = run;
if (require.main === module) {
  run(require('playwright').chromium, process.argv[2]).catch(e => { console.error(e); process.exitCode = 1; });
}
