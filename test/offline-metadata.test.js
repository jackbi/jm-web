'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

(async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'offline.js'), 'utf8');
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(source + '\nexport { transactionDone };').toString('base64')}`;
  const { buildRestoreRequests, precacheOfflineShell, transactionDone } = await import(moduleUrl);

  assert.equal(await precacheOfflineShell(), false,
    '无 Service Worker 支持时应正常返回不可预缓存，而非解引用 null');

  // 请求的 error 会先于 transaction.abort 冒泡，此时 tx.error 仍可为空。
  for (const [name, message, expected] of [
    ['UnknownError', 'Error preparing Blob/File data to be stored in object store', 'OfflineBlobStorageError'],
    ['QuotaExceededError', 'Quota exhausted', 'QuotaExceededError'],
    ['UnknownError', 'unrelated failure', 'UnknownError'],
  ]) {
    const transaction = { error: null };
    const done = transactionDone(transaction);
    transaction.onerror({ target: { error: new DOMException(message, name) } });
    await assert.rejects(done, error => error.name === expected);
  }

  const requests = buildRestoreRequests([
    { aid: '10', request: { chapterIds: ['101'] } },
    { aid: '10', request: { chapterIds: ['102', '101'] } },
    { aid: '20', request: { chapterIds: null } },
    { aid: '21', request: { chapterIds: 'not-an-array' } },
    { aid: 'bad', request: { chapterIds: null } },
  ], [
    { aid: '10', name: '选章' },
    { aid: '20', name: '整本' },
    { aid: '30', name: '只剩目录' },
  ], [
    { aid: '10', photoId: '102' },
    { aid: '30', photoId: '301' },
    { aid: '30', photoId: '302' },
    { aid: '30', photoId: 'invalid' },
  ]);

  assert.deepStrictEqual(requests, [
    { aid: '10', name: '选章', chapterIds: ['101', '102'] },
    { aid: '20', name: '整本', chapterIds: null },
    { aid: '30', name: '只剩目录', chapterIds: ['301', '302'] },
  ]);

  const fullWins = buildRestoreRequests([
    { aid: 40, request: { chapterIds: ['401'] } },
    { aid: 40, request: { chapterIds: null } },
    { aid: 40, request: { chapterIds: ['402'] } },
    { aid: 50, request: {} },
  ], [], []);
  assert.deepStrictEqual(fullWins, [{ aid: '40', name: '', chapterIds: null }]);

  // 模拟旧设备：只迁移业务数据，不能迁移运行标志、验证材料或改变本机锁策略。
  const local = new Map([
    ['jmw_setting', JSON.stringify({ theme:'dark', appLockEnabled:true, appLockMode:'pattern',
      appLockRequiredMethods:['pattern'], onboardingCompleted:true, unknownField:'omit' })],
    ['jmw_lock_credential', 'test-only'],
    ['jmw_webauthn_credential', 'test-only'],
    ['jmw_boot_seen', '1'],
    ['jmw_local_history', '[]'],
    ['jmw_search_history', '["abc"]'],
    ['jmw_reader_progress', '{}'],
    ['jmw_future_secret', 'test-only'],
  ]);
  global.localStorage = {
    get length() { return local.size; },
    key: i => [...local.keys()][i],
    getItem: key => local.get(key) ?? null,
    setItem: (key, val) => local.set(key, val),
    removeItem: key => local.delete(key),
  };
  const store = await import('../public/js/store.js');
  const exported = store.exportLocalState();
  assert.deepStrictEqual(Object.keys(exported).sort(), ['jmw_local_history','jmw_reader_progress','jmw_search_history','jmw_setting']);
  const portable = JSON.parse(exported.jmw_setting);
  assert.strictEqual(portable.theme, 'dark');
  for (const name of ['appLockEnabled','appLockMode','appLockRequiredMethods','onboardingCompleted','unknownField']) {
    assert.ok(!(name in portable), name);
  }
  const legacy = {
    jmw_setting: JSON.stringify({ theme:'light', appLockEnabled:false, appLockMode:'pin', appLockRequiredMethods:[], onboardingCompleted:false }),
    jmw_search_history:'["updated"]', jmw_lock_credential:'changed', jmw_future_secret:'changed',
  };
  const before = [...local];
  assert.deepEqual(store.previewLocalState(legacy).sort(), ['搜索历史','设置'].sort());
  assert.deepEqual([...local],before);
  assert.throws(() => store.importLocalState({...legacy, jmw_local_history:'{}'}));
  assert.deepEqual([...local],before,'格式检查前不能写入');
  const save = global.localStorage.setItem;
  global.localStorage.setItem = (key, value) => {
    if (key === 'jmw_setting') throw new Error('quota');
    save(key, value);
  };
  assert.throws(() => store.importLocalState(legacy));
  assert.deepEqual([...local],before,'跨键写入失败要恢复原值');
  global.localStorage.setItem = save;
  store.importLocalState(legacy);
  assert.strictEqual(local.get('jmw_search_history'), '["updated"]');
  const settings = JSON.parse(local.get('jmw_setting'));
  assert.equal(settings.theme,'light');
  assert.equal(settings.appLockEnabled,true);
  assert.equal(settings.appLockMode,'pattern');
  assert.deepEqual(settings.appLockRequiredMethods,['pattern']);
  assert.equal(settings.onboardingCompleted,true);
  assert.equal(local.get('jmw_lock_credential'), 'test-only');
  assert.equal(local.get('jmw_future_secret'), 'test-only');
  console.log('portable backup, preview, local lock and write rollback pass');

  console.log('offline metadata restore intent all pass');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
