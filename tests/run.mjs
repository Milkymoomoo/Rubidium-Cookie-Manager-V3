import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM, VirtualConsole } from 'jsdom';

const EXT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const utilSrc = fs.readFileSync(path.join(EXT, 'cookie-util.js'), 'utf8');
const backgroundSrc = fs.readFileSync(path.join(EXT, 'background.js'), 'utf8');
const popupSrc = fs.readFileSync(path.join(EXT, 'popup.js'), 'utf8');
const popupHtml = fs.readFileSync(path.join(EXT, 'popup.html'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));

const utils = (() => {
  const ctx = vm.createContext({ console });
  vm.runInContext(utilSrc, ctx, { filename: 'cookie-util.js' });
  return ctx;
})();

function makeCookie(overrides = {}) {
  return {
    name: 'session',
    value: 'abc',
    domain: '.example.com',
    path: '/',
    secure: true,
    httpOnly: false,
    sameSite: 'lax',
    storeId: '0',
    expirationDate: Date.now() / 1000 + 86400,
    ...overrides
  };
}

function makeEntry(cookie, extras = {}) {
  const now = extras.firstSeen || 1_700_000_000_000;
  return {
    id: utils.cookieId(cookie),
    name: cookie.name,
    domain: cookie.domain || '',
    path: cookie.path || '/',
    secure: !!cookie.secure,
    httpOnly: !!cookie.httpOnly,
    sameSite: cookie.sameSite || '',
    storeId: cookie.storeId || '0',
    partitionKey: utils.normalizePartition(cookie.partitionKey),
    firstSeen: now,
    lastSeen: extras.lastSeen || now,
    blocked: !!extras.blocked,
    seenCount: extras.seenCount || 1
  };
}

function storageSize(log) {
  return Buffer.byteLength(JSON.stringify(log ?? {}), 'utf8');
}

function createChrome({ log = {}, cookies = [] } = {}) {
  const store = { cookieLog: structuredClone(log) };
  const jar = cookies.map((cookie) => ({ ...cookie }));
  const listeners = {
    message: [],
    storage: [],
    cookiesChanged: [],
    installed: [],
    startup: []
  };

  function notifyStorage(oldValue, newValue) {
    const changes = { cookieLog: { oldValue, newValue } };
    for (const fn of listeners.storage) fn(changes, 'local');
  }

  const chrome = {
    storage: {
      local: {
        async get(key) {
          if (typeof key === 'string') return { [key]: store[key] };
          return { ...store };
        },
        async set(obj) {
          const oldValue = store.cookieLog;
          Object.assign(store, structuredClone(obj));
          if (Object.prototype.hasOwnProperty.call(obj, 'cookieLog')) {
            notifyStorage(oldValue, store.cookieLog);
          }
        }
      },
      onChanged: {
        addListener(fn) { listeners.storage.push(fn); }
      }
    },
    cookies: {
      async getAll(filter = {}) {
        // Mirror Chromium: no storeId means the current store, modelled as "0";
        // partitioned cookies are omitted unless partitionKey is in the filter.
        // An empty partitionKey object means every partition, plus unpartitioned
        // cookies, matching Chrome 119+ / recent Brave.
        const filterStore = Object.prototype.hasOwnProperty.call(filter, 'storeId')
          ? filter.storeId
          : '0';
        const hasPartitionFilter = Object.prototype.hasOwnProperty.call(filter, 'partitionKey');
        const partitionFilter = hasPartitionFilter ? filter.partitionKey : null;
        return jar.filter((cookie) => {
          const storeId = cookie.storeId || '0';
          if (filterStore && storeId !== filterStore) return false;
          const partitioned = !!utils.normalizePartition(cookie.partitionKey);
          if (!hasPartitionFilter) return !partitioned;
          if (partitionFilter && typeof partitionFilter === 'object' && partitionFilter.topLevelSite) {
            const top = utils.normalizePartition(cookie.partitionKey)?.topLevelSite;
            return top === partitionFilter.topLevelSite;
          }
          return true;
        });
      },
      async getAllCookieStores() {
        const ids = new Set(jar.map((cookie) => cookie.storeId || '0'));
        if (ids.size === 0) ids.add('0');
        return [...ids].map((id) => ({ id }));
      },
      async remove(details) {
        let url;
        try {
          url = new URL(details.url);
        } catch (error) {
          return { url: details.url, name: details.name, removed: false };
        }
        const host = url.hostname;
        const path = url.pathname || '/';
        const wantPart = details.partitionKey
          ? JSON.stringify(utils.normalizePartition(details.partitionKey))
          : null;
        const before = jar.length;
        for (let i = jar.length - 1; i >= 0; i -= 1) {
          const cookie = jar[i];
          const cookieHost = String(cookie.domain || '').replace(/^\./, '');
          const cookiePath = cookie.path || '/';
          if (cookie.name !== details.name) continue;
          if (cookieHost !== host) continue;
          if (cookiePath !== path) continue;
          if (details.storeId && (cookie.storeId || '0') !== details.storeId) continue;
          const havePart = JSON.stringify(utils.normalizePartition(cookie.partitionKey));
          if (wantPart) {
            if (havePart !== wantPart) continue;
          } else if (utils.normalizePartition(cookie.partitionKey)) {
            continue;
          }
          if (cookie.secure && url.protocol !== 'https:') continue;
          jar.splice(i, 1);
        }
        return { url: details.url, name: details.name, removed: jar.length !== before };
      },
      onChanged: {
        addListener(fn) { listeners.cookiesChanged.push(fn); }
      }
    },
    runtime: {
      onStartup: { addListener(fn) { listeners.startup.push(fn); } },
      onInstalled: { addListener(fn) { listeners.installed.push(fn); } },
      onMessage: { addListener(fn) { listeners.message.push(fn); } },
      sendMessage(msg) {
        return new Promise((resolve) => {
          let settled = false;
          const sendResponse = (payload) => {
            if (settled) return;
            settled = true;
            resolve(payload);
          };
          let keepChannel = false;
          for (const fn of listeners.message) {
            if (fn(msg, {}, sendResponse) === true) keepChannel = true;
          }
          if (!keepChannel && !settled) {
            settled = true;
            resolve(undefined);
          }
        });
      }
    }
  };

  chrome._listeners = listeners;
  return { chrome, store, jar, listeners };
}

function loadBackground(chrome) {
  const context = vm.createContext({
    chrome,
    console,
    Date,
    JSON,
    Object,
    Array,
    Promise,
    Map,
    Set,
    importScripts: (...files) => {
      for (const file of files) {
        const code = fs.readFileSync(path.join(EXT, file), 'utf8');
        vm.runInContext(code, context, { filename: file });
      }
    }
  });
  vm.runInContext(backgroundSrc, context, { filename: 'background.js' });
  return context;
}

async function send(chrome, msg) {
  return chrome.runtime.sendMessage(msg);
}

async function getLog(chrome) {
  const response = await send(chrome, { type: 'getLog' });
  if (!response?.ok) throw new Error(response?.error || 'getLog failed');
  return response.log;
}

function fireCookieChange(listeners, cookie, removed = false) {
  for (const fn of listeners.cookiesChanged) fn({ cookie, removed });
}

function fireInstalled(listeners, reason) {
  for (const fn of listeners.installed) fn({ reason });
}

function fireStartup(listeners) {
  for (const fn of listeners.startup) fn();
}

function openPopup(chrome) {
  const storageStart = chrome._listeners ? chrome._listeners.storage.length : 0;
  const cookieStart = chrome._listeners ? chrome._listeners.cookiesChanged.length : 0;
  const html = popupHtml.replace(/<script[\s\S]*?<\/script>/g, '');
  const virtualConsole = new VirtualConsole();
  virtualConsole.sendTo(console, { omitJSDOMErrors: true });
  const scriptErrors = [];
  virtualConsole.on('jsdomError', (error) => {
    scriptErrors.push(error);
    console.error('JSDOM error:', error);
  });
  const dom = new JSDOM(html, {
    url: 'https://example.org/popup.html',
    pretendToBeVisual: true,
    runScripts: 'dangerously',
    virtualConsole
  });
  const { window } = dom;
  const consoleErrors = [];
  const nativeError = window.console.error.bind(window.console);
  window.console.error = (...args) => {
    consoleErrors.push(args.map(String).join(' '));
    nativeError(...args);
  };
  window.chrome = chrome;
  const utilScript = window.document.createElement('script');
  utilScript.textContent = utilSrc;
  window.document.head.appendChild(utilScript);
  const popupScript = window.document.createElement('script');
  popupScript.textContent = popupSrc;
  window.document.body.appendChild(popupScript);
  return {
    window,
    document: window.document,
    consoleErrors,
    scriptErrors,
    close: () => {
      if (chrome._listeners) {
        chrome._listeners.storage.splice(storageStart);
        chrome._listeners.cookiesChanged.splice(cookieStart);
      }
      dom.window.close();
    }
  };
}

function confirmIsOpen(document) {
  const bar = document.getElementById('log-confirm');
  return !!bar && bar.hidden === false;
}

function confirmMessage(document) {
  return document.getElementById('log-confirm-text')?.textContent || '';
}

function hijackClearMessage(chrome, behavior) {
  const inner = chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage = (msg) => {
    if (msg?.type === 'clearLog') {
      if (behavior === 'undefined') return Promise.resolve(undefined);
      if (behavior === 'reject') return Promise.reject(new Error('Service worker unavailable'));
      if (behavior === 'not-ok') return Promise.resolve({ ok: false, error: 'Unknown message' });
    }
    return inner(msg);
  };
}

function clearConsoleErrors(entries) {
  return (entries || []).filter((line) => /Error clearing cookie log|Could not clear the cookie log/i.test(line));
}

async function waitFor(predicate, label, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function waitReady(document) {
  await waitFor(() => {
    const count = document.getElementById('log-count')?.textContent || '';
    return count.includes('logged');
  }, 'log to become ready');
}

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    const message = detail ? `${name} — ${detail}` : name;
    failures.push(message);
    console.log(`  FAIL  ${message}`);
  }
}

function sameIds(log, cookiesOrEntries, field = 'id') {
  const ids = new Set(Object.keys(log));
  const expected = new Set(cookiesOrEntries.map((item) => item[field] || utils.cookieId(item)));
  if (ids.size !== expected.size) return false;
  for (const id of expected) if (!ids.has(id)) return false;
  return true;
}

const cSession = makeCookie({ name: 'session', domain: '.example.com' });
const cPref = makeCookie({ name: 'prefs', domain: 'shop.example.org', secure: false });
const cTrack = makeCookie({ name: 'tracker', domain: '.news.example.net' });
const cKeep = makeCookie({ name: 'keep_me', domain: '.example.com' });
const eSession = makeEntry(cSession, { blocked: false, seenCount: 4 });
const ePref = makeEntry(cPref, { blocked: false, seenCount: 2 });
const eTrack = makeEntry(cTrack, { blocked: true, seenCount: 9 });
const eKeep = makeEntry(cKeep, { blocked: true, seenCount: 3 });

async function testManifestAndSyntax() {
  console.log('\n== Manifest and syntax ==');
  check('manifest_version is 3', manifest.manifest_version === 3);
  check('version is 1.4', manifest.version === '1.4');
  check('cookies permission', manifest.permissions.includes('cookies'));
  check('storage permission', manifest.permissions.includes('storage'));
  check('service worker is background.js', manifest.background?.service_worker === 'background.js');
  check('popup is popup.html', manifest.action?.default_popup === 'popup.html');
  check('popup.html has Clear entries that are off', popupHtml.includes('Clear entries that are off'));
  check('popup.html has Clear all logs', popupHtml.includes('Clear all logs'));
  check('popup.html buttons are type=button',
    popupHtml.includes('id="clear-off-logs" type="button"') &&
    popupHtml.includes('id="clear-all-logs" type="button"'));
  check('popup.html has a hidden inline confirmation bar',
    popupHtml.includes('id="log-confirm"') &&
    /id="log-confirm"[^>]*hidden/.test(popupHtml) &&
    popupHtml.includes('id="log-confirm-ok"') &&
    popupHtml.includes('id="log-confirm-cancel"') &&
    popupHtml.includes('Confirm') &&
    popupHtml.includes('Cancel'));
  check('popup.js never uses window.confirm', !/window\.confirm/.test(popupSrc));
  check('description is plain English and mentions the log',
    /cookie log/i.test(manifest.description) && !/[A-Za-z]:\\/i.test(manifest.description));
}

async function testClearOffAndAll() {
  console.log('\n== Clear off and clear all (storage + API) ==');
  const log = {
    [eSession.id]: eSession,
    [ePref.id]: ePref,
    [eTrack.id]: eTrack,
    [eKeep.id]: eKeep
  };
  const { chrome, store, jar } = createChrome({
    log,
    cookies: [cSession, cPref, cTrack, cKeep]
  });
  loadBackground(chrome);

  const before = await getLog(chrome);
  check('preloaded four entries', Object.keys(before).length === 4);

  const off = await send(chrome, { type: 'clearLog', mode: 'off' });
  check('clear off returns ok', off.ok === true);
  check('clear off keeps only Auto-reject entries', sameIds(off.log, [eTrack, eKeep]));
  check('clear off writes the same set to storage', sameIds(store.cookieLog, [eTrack, eKeep]));
  check('kept entries stay blocked', off.log[eTrack.id].blocked && off.log[eKeep.id].blocked);
  check('kept seenCount is unchanged', off.log[eTrack.id].seenCount === 9 && off.log[eKeep.id].seenCount === 3);
  check('cleared entries are gone from storage', !store.cookieLog[eSession.id] && !store.cookieLog[ePref.id]);
  check('clear off leaves cookies that are not auto-rejected in the jar',
    jar.some((cookie) => cookie.name === 'session') && jar.some((cookie) => cookie.name === 'prefs'));
  check('auto-reject still sweeps blocked cookies after clear off',
    !jar.some((cookie) => cookie.name === 'tracker') && !jar.some((cookie) => cookie.name === 'keep_me'));

  const afterGet = await getLog(chrome);
  check('getLog after clear off does not reseed live cookies', sameIds(afterGet, [eTrack, eKeep]));

  const all = await send(chrome, { type: 'clearLog', mode: 'all' });
  check('clear all returns ok', all.ok === true);
  check('clear all returns an empty object', Object.keys(all.log).length === 0);
  check('clear all empties storage', Object.keys(store.cookieLog).length === 0);
  const afterAll = await getLog(chrome);
  check('getLog after clear all does not reseed live cookies', Object.keys(afterAll).length === 0);
  check('clear all does not delete cookies that were not auto-rejected',
    jar.some((cookie) => cookie.name === 'session') && jar.some((cookie) => cookie.name === 'prefs'));
}

async function testEdgeCases() {
  console.log('\n== Edge cases ==');

  {
    const { chrome, store } = createChrome({ log: {}, cookies: [cSession] });
    loadBackground(chrome);
    const off = await send(chrome, { type: 'clearLog', mode: 'off' });
    const all = await send(chrome, { type: 'clearLog', mode: 'all' });
    check('clear off on an empty log is ok', off.ok && Object.keys(off.log).length === 0);
    check('clear all on an empty log is ok', all.ok && Object.keys(all.log).length === 0);
    check('empty log stays empty in storage', Object.keys(store.cookieLog).length === 0);
    const got = await getLog(chrome);
    check('getLog does not seed a live cookie into an empty log', Object.keys(got).length === 0);
  }

  {
    const log = { [eTrack.id]: eTrack, [eKeep.id]: eKeep };
    const { chrome, store } = createChrome({ log, cookies: [cTrack, cKeep] });
    loadBackground(chrome);
    const off = await send(chrome, { type: 'clearLog', mode: 'off' });
    check('clear off when every entry is on keeps them all', sameIds(off.log, [eTrack, eKeep]));
    check('storage still has both auto-reject entries', sameIds(store.cookieLog, [eTrack, eKeep]));
  }

  {
    const log = { [eSession.id]: eSession, [ePref.id]: ePref };
    const { chrome, store } = createChrome({ log, cookies: [cSession, cPref] });
    loadBackground(chrome);
    const off = await send(chrome, { type: 'clearLog', mode: 'off' });
    check('clear off when none are on empties the log', Object.keys(off.log).length === 0);
    check('storage is emptied when none are on', Object.keys(store.cookieLog).length === 0);
  }

  {
    const { chrome } = createChrome({ log: { [eSession.id]: eSession } });
    loadBackground(chrome);
    const bad = await send(chrome, { type: 'clearLog', mode: 'nope' });
    check('unknown clear mode is rejected', bad.ok === false && /unknown clear mode/i.test(bad.error));
    const missing = await send(chrome, { type: 'setBlocked', blocked: true });
    check('setBlocked without id is rejected', missing.ok === false);
  }
}

async function testSeedAndNewEntries() {
  console.log('\n== Seeding, startup, and new entries after a clear ==');

  const { chrome, store, jar, listeners } = createChrome({
    log: { [eTrack.id]: eTrack, [eSession.id]: eSession },
    cookies: [cSession, cPref, cTrack]
  });
  loadBackground(chrome);
  await send(chrome, { type: 'clearLog', mode: 'off' });

  fireStartup(listeners);
  const afterStartup = await getLog(chrome);
  check('onStartup does not put cleared entries back', sameIds(afterStartup, [eTrack]));

  fireInstalled(listeners, 'update');
  const afterUpdate = await getLog(chrome);
  check('onInstalled(update) does not reseed', sameIds(afterUpdate, [eTrack]));

  fireCookieChange(listeners, cPref, false);
  const afterNew = await getLog(chrome);
  const prefId = utils.cookieId(cPref);
  check('a newly set cookie is logged after a clear', !!afterNew[prefId]);
  check('auto-reject entries remain after a new cookie is logged', afterNew[eTrack.id]?.blocked === true);
  check('the new entry starts with Auto-reject off', afterNew[prefId].blocked === false);
  check('the new entry uses the live cookie name and domain',
    afterNew[prefId].name === 'prefs' && afterNew[prefId].domain === 'shop.example.org');

  // Auto-reject should still delete a returning blocked cookie.
  const blockedStill = makeCookie({ name: 'tracker', domain: '.news.example.net', value: 'back' });
  jar.push(blockedStill);
  fireCookieChange(listeners, blockedStill, false);
  await getLog(chrome);
  check('auto-reject still removes a returning blocked cookie',
    !jar.some((cookie) => cookie.name === 'tracker'));

  // A fresh background against the same storage (reload persistence).
  const reloaded = createChrome({ log: store.cookieLog, cookies: jar });
  loadBackground(reloaded.chrome);
  const persisted = await getLog(reloaded.chrome);
  check('cleared state persists across a service-worker reload',
    persisted[eTrack.id]?.blocked === true && !persisted[eSession.id] && !!persisted[prefId]);

  // First install still seeds current cookies.
  const first = createChrome({ log: {}, cookies: [cSession, cPref] });
  loadBackground(first.chrome);
  fireInstalled(first.listeners, 'install');
  const seeded = await getLog(first.chrome);
  check('onInstalled(install) seeds current cookies',
    sameIds(seeded, [cSession, cPref], 'unused') || (
      !!seeded[utils.cookieId(cSession)] && !!seeded[utils.cookieId(cPref)] && Object.keys(seeded).length === 2
    ));
}

async function testLargeLog() {
  console.log('\n== Large log (2,000+ entries) ==');
  const log = {};
  const cookies = [];
  const kept = [];
  for (let i = 0; i < 2500; i += 1) {
    const blocked = i % 10 === 0;
    const cookie = makeCookie({
      name: `c_${i}`,
      domain: `site${i}.example.com`,
      value: `v${i}`
    });
    const entry = makeEntry(cookie, { blocked, seenCount: 1 + (i % 5) });
    log[entry.id] = entry;
    if (i < 200) cookies.push(cookie);
    if (blocked) kept.push(entry);
  }
  const beforeSize = storageSize(log);
  const { chrome, store } = createChrome({ log, cookies });
  loadBackground(chrome);
  const t0 = Date.now();
  const off = await send(chrome, { type: 'clearLog', mode: 'off' });
  const elapsed = Date.now() - t0;
  const afterSize = storageSize(store.cookieLog);
  check('2,500-entry clear off succeeds', off.ok === true);
  check(`kept all 250 auto-reject entries (got ${Object.keys(off.log).length})`, Object.keys(off.log).length === 250);
  check('every kept entry is blocked', Object.values(off.log).every((entry) => entry.blocked));
  check('every blocked id was preserved', kept.every((entry) => off.log[entry.id]?.blocked));
  check('storage payload shrank after clear off', afterSize < beforeSize && afterSize < beforeSize / 5);
  check(`clear off on 2,500 entries finished in ${elapsed}ms (limit 2000ms)`, elapsed < 2000);
  console.log(`       storage ${beforeSize} -> ${afterSize} bytes in ${elapsed}ms`);

  const t1 = Date.now();
  const all = await send(chrome, { type: 'clearLog', mode: 'all' });
  const elapsedAll = Date.now() - t1;
  const emptySize = storageSize(store.cookieLog);
  check('clear all empties a large log', all.ok && Object.keys(store.cookieLog).length === 0);
  check('clear all shrinks storage to an empty object', emptySize <= storageSize({}));
  check(`clear all on 250 remaining entries finished in ${elapsedAll}ms (limit 2000ms)`, elapsedAll < 2000);
}

async function testPopupUi() {
  console.log('\n== Popup UI and persistence ==');
  const log = {
    [eSession.id]: eSession,
    [ePref.id]: ePref,
    [eTrack.id]: eTrack,
    [eKeep.id]: eKeep
  };
  const { chrome, store } = createChrome({
    log,
    cookies: [cSession, cPref, cTrack, cKeep]
  });
  loadBackground(chrome);
  const popup = openPopup(chrome);
  const { document, window } = popup;

  await waitReady(document);
  check('count shows four logged and two auto-rejected',
    document.getElementById('log-count').textContent === '4 logged · 2 auto-rejected');
  check('both clear buttons start enabled',
    document.getElementById('clear-off-logs').disabled === false &&
    document.getElementById('clear-all-logs').disabled === false);
  check('auto-reject badge shows 2', document.getElementById('log-badge').textContent === '2');
  check('four log rows are rendered', document.querySelectorAll('.log-item').length === 4);
  check('two rows are marked blocked', document.querySelectorAll('.log-item.blocked').length === 2);

  document.getElementById('log-search').value = 'shop.example.org';
  document.getElementById('log-search').dispatchEvent(new window.Event('input', { bubbles: true }));
  check('search can hide other rows without deleting them',
    document.querySelectorAll('.log-item').length === 1 &&
    document.getElementById('log-count').textContent.includes('1 match'));

  document.getElementById('clear-off-logs').click();
  check('clicking clear off opens an inline confirmation', confirmIsOpen(document));
  check('confirm text describes clearing entries that are off',
    /Auto-reject switch is off/i.test(confirmMessage(document)));
  check('confirm mentions the whole log, not just the search', /whole log/i.test(confirmMessage(document)));
  check('the log is unchanged until Confirm is clicked',
    document.getElementById('log-count').textContent.includes('1 match') &&
    Object.keys(store.cookieLog).length === 4);
  check('the clear buttons are hidden while the confirmation is open',
    document.getElementById('log-actions').hidden === true);
  document.getElementById('log-confirm-ok').click();
  await waitFor(
    () => (document.getElementById('log-count').textContent || '').includes('2 logged · 2 auto-rejected'),
    'clear off to update the count'
  );
  check('the confirmation bar closes after a confirmed clear', confirmIsOpen(document) === false);
  check('the clear buttons return after a confirmed clear',
    document.getElementById('log-actions').hidden === false);
  check('clear off still works while a search filter is active',
    document.getElementById('log-count').textContent === '0 match · 2 logged · 2 auto-rejected');
  document.getElementById('log-search').value = '';
  document.getElementById('log-search').dispatchEvent(new window.Event('input', { bubbles: true }));
  check('after clear off, only auto-reject rows remain in the UI',
    document.querySelectorAll('.log-item').length === 2 &&
    document.querySelectorAll('.log-item.blocked').length === 2);
  check('count updates after clear off',
    document.getElementById('log-count').textContent === '2 logged · 2 auto-rejected');
  check('clear-off button disables when nothing off remains',
    document.getElementById('clear-off-logs').disabled === true);
  check('clear-all button stays enabled after a partial clear',
    document.getElementById('clear-all-logs').disabled === false);
  check('storage only has auto-reject entries after the UI clear', sameIds(store.cookieLog, [eTrack, eKeep]));
  check('main cookie list is still populated', document.querySelectorAll('.cookie-item').length === 4);

  // A cancelled confirm must not change anything.
  const beforeCancel = structuredClone(store.cookieLog);
  document.getElementById('clear-all-logs').click();
  check('clicking clear all opens an inline confirmation', confirmIsOpen(document));
  check('confirm for clear all mentions turning off Auto-reject',
    /turns off Auto-reject/i.test(confirmMessage(document)));
  document.getElementById('log-confirm-cancel').click();
  check('cancelled confirmation closes the bar', confirmIsOpen(document) === false);
  check('cancelled confirmation brings the clear buttons back',
    document.getElementById('log-actions').hidden === false);
  check('cancelled clear all leaves storage unchanged',
    JSON.stringify(store.cookieLog) === JSON.stringify(beforeCancel));
  check('cancelled clear all leaves the list unchanged',
    document.querySelectorAll('.log-item').length === 2);

  document.getElementById('clear-all-logs').click();
  check('confirm can be opened again after a cancel', confirmIsOpen(document));
  document.getElementById('log-confirm-ok').click();
  await waitFor(() => document.querySelector('.log-empty'), 'clear all to empty the list');
  check('clear all shows the empty-log message',
    document.querySelector('.log-empty')?.textContent === 'No cookies have been logged yet.');
  check('count is zero after clear all',
    document.getElementById('log-count').textContent === '0 logged · 0 auto-rejected');
  check('both clear buttons disable on an empty log',
    document.getElementById('clear-off-logs').disabled === true &&
    document.getElementById('clear-all-logs').disabled === true);
  check('badge hides when no auto-reject entries remain',
    document.getElementById('log-badge').hidden === true);
  check('storage is empty after clear all from the UI', Object.keys(store.cookieLog).length === 0);
  check('the service-worker clear path logs no clear errors',
    clearConsoleErrors(popup.consoleErrors).length === 0, popup.consoleErrors.join(' | '));

  // Reload the popup against the same storage: it must stay empty.
  popup.close();
  const reloaded = openPopup(chrome);
  await waitReady(reloaded.document);
  check('reopened popup still has an empty log',
    reloaded.document.querySelector('.log-empty')?.textContent === 'No cookies have been logged yet.' &&
    reloaded.document.getElementById('log-count').textContent === '0 logged · 0 auto-rejected');
  check('reopened popup keeps clear buttons disabled',
    reloaded.document.getElementById('clear-off-logs').disabled === true &&
    reloaded.document.getElementById('clear-all-logs').disabled === true);
  reloaded.close();

  // New entries still log cleanly after a clear, and the buttons come back.
  const fresh = createChrome({ log: {}, cookies: [] });
  loadBackground(fresh.chrome);
  const ui = openPopup(fresh.chrome);
  await waitReady(ui.document);
  fireCookieChange(fresh.listeners, cSession, false);
  await waitFor(
    () => ui.document.querySelectorAll('.log-item').length === 1,
    'new cookie to appear in the log after a clear'
  );
  check('a new cookie appears in the UI after a clear',
    ui.document.querySelectorAll('.log-item').length === 1);
  check('clear all enables again after a new entry is logged',
    ui.document.getElementById('clear-all-logs').disabled === false);
  check('the new row is not auto-rejected',
    ui.document.querySelectorAll('.log-item.blocked').length === 0);
  ui.close();
}

async function testExistingBehavior() {
  console.log('\n== Existing cookie and toggle behavior ==');
  const log = { [eSession.id]: eSession, [eTrack.id]: eTrack };
  const { chrome, store, jar } = createChrome({
    log,
    cookies: [cSession, cTrack]
  });
  loadBackground(chrome);
  const popup = openPopup(chrome);
  await waitReady(popup.document);

  const sessionRow = [...popup.document.querySelectorAll('.log-item')]
    .find((row) => row.querySelector('.log-name')?.textContent.includes('session'));
  const toggle = sessionRow.querySelector('.reject-switch');
  check('session starts with Auto-reject off', toggle.checked === false);
  toggle.checked = true;
  toggle.dispatchEvent(new popup.window.Event('change', { bubbles: true }));
  await waitFor(() => store.cookieLog[eSession.id]?.blocked === true, 'toggle to persist');
  check('toggling Auto-reject on updates storage', store.cookieLog[eSession.id].blocked === true);
  check('toggling Auto-reject removes that live cookie',
    !jar.some((cookie) => cookie.name === 'session'));

  await waitFor(() => {
    const names = [...popup.document.querySelectorAll('.cookie-item span')].map((el) => el.textContent);
    return !names.some((name) => name.includes('session'));
  }, 'session cookie to leave the main list');
  const remaining = [...popup.document.querySelectorAll('.cookie-item span')].map((el) => el.textContent);
  check('main cookie list drops the auto-rejected session cookie',
    !remaining.some((name) => name.includes('session')));

  const search = popup.document.getElementById('search');
  const unfiltered = popup.document.querySelectorAll('.cookie-item').length;
  search.value = 'does-not-match';
  search.dispatchEvent(new popup.window.Event('input', { bubbles: true }));
  check('main search still filters the cookie list',
    popup.document.querySelectorAll('.cookie-item').length === 0);
  search.value = '';
  search.dispatchEvent(new popup.window.Event('input', { bubbles: true }));
  check('clearing the main search restores the unfiltered list',
    popup.document.querySelectorAll('.cookie-item').length === unfiltered);
  popup.close();
}

async function testClearFallback() {
  console.log('\n== Service worker fallback ==');

  async function runFallback(behavior, label) {
    const log = {
      [eSession.id]: eSession,
      [ePref.id]: ePref,
      [eTrack.id]: eTrack,
      [eKeep.id]: eKeep
    };
    const { chrome, store } = createChrome({
      log,
      cookies: [cSession, cPref, cTrack, cKeep]
    });
    loadBackground(chrome);
    hijackClearMessage(chrome, behavior);
    const popup = openPopup(chrome);
    await waitReady(popup.document);
    check(`${label}: the log loaded through the service worker`,
      popup.document.getElementById('log-count').textContent === '4 logged · 2 auto-rejected');

    popup.document.getElementById('clear-off-logs').click();
    check(`${label}: confirmation appears before the fallback clear`, confirmIsOpen(popup.document));
    popup.document.getElementById('log-confirm-ok').click();
    await waitFor(
      () => popup.document.querySelectorAll('.log-item').length === 2,
      `${label}: fallback clear off to update the list`
    );
    check(`${label}: clear off keeps only Auto-reject entries`,
      sameIds(store.cookieLog, [eTrack, eKeep]) &&
      popup.document.querySelectorAll('.log-item.blocked').length === 2);
    check(`${label}: count updates after the fallback clear off`,
      popup.document.getElementById('log-count').textContent === '2 logged · 2 auto-rejected');

    popup.document.getElementById('clear-all-logs').click();
    popup.document.getElementById('log-confirm-ok').click();
    await waitFor(
      () => popup.document.querySelector('.log-empty'),
      `${label}: fallback clear all to empty the list`
    );
    check(`${label}: clear all empties storage through the fallback`,
      Object.keys(store.cookieLog).length === 0);
    check(`${label}: the empty-log message is shown`,
      popup.document.querySelector('.log-empty')?.textContent === 'No cookies have been logged yet.');
    check(`${label}: logs no clear errors`,
      clearConsoleErrors(popup.consoleErrors).length === 0, popup.consoleErrors.join(' | '));
    popup.close();
  }

  await runFallback('undefined', 'sendMessage returns undefined');
  await runFallback('reject', 'sendMessage rejects');
  await runFallback('not-ok', 'sendMessage returns not ok');
}


async function testCookieUrlsAndListingHelpers() {
  console.log('\n== Cookie URLs, partitions, and live listing ==');

  const domainCookie = makeCookie({ name: 'sid', domain: '.example.com', path: '/', secure: true, storeId: '0' });
  const hostOnly = makeCookie({ name: 'host_pref', domain: 'www.example.com', path: '/account', secure: false, storeId: '0' });
  const partitioned = makeCookie({
    name: 'chips',
    domain: '.cdn.example.net',
    path: '/',
    secure: true,
    storeId: '0',
    partitionKey: { topLevelSite: 'https://news.example.net', hasCrossSiteAncestor: true }
  });
  const otherStore = makeCookie({ name: 'profile', domain: '.example.com', path: '/', secure: true, storeId: '1' });

  const domainDetails = utils.removalDetails(domainCookie);
  const hostDetails = utils.removalDetails(hostOnly);
  const partDetails = utils.removalDetails(partitioned);
  const otherDetails = utils.removalDetails(otherStore);

  check('domain cookie URL strips the leading dot and uses https',
    domainDetails.url === 'https://example.com/' && domainDetails.name === 'sid' && domainDetails.storeId === '0');
  check('host-only cookie URL keeps the bare host, http, and path',
    hostDetails.url === 'http://www.example.com/account' && !hostDetails.url.includes('.www.'));
  check('partitioned cookie removal keeps the partitionKey',
    partDetails.partitionKey?.topLevelSite === 'https://news.example.net' &&
    partDetails.partitionKey?.hasCrossSiteAncestor === true);
  check('cookie ids differ across store and partition',
    utils.cookieId(domainCookie) !== utils.cookieId(otherStore) &&
    utils.cookieId(domainCookie) !== utils.cookieId(partitioned));

  const allowed = makeCookie({ name: 'allowed', domain: '.shop.example.org', secure: false });
  const blocked = makeCookie({ name: 'tracker', domain: '.ads.example.net' });
  const blockedEntry = makeEntry(blocked, { blocked: true, seenCount: 2 });

  const { chrome, store, jar, listeners } = createChrome({
    log: { [blockedEntry.id]: blockedEntry },
    cookies: [allowed, blocked, hostOnly, partitioned, otherStore]
  });
  loadBackground(chrome);

  const listed = await getLog(chrome);
  check('blocked cookie is removed by the left-side gate',
    !jar.some((cookie) => cookie.name === 'tracker'));
  check('allowed cookie is left in the jar',
    jar.some((cookie) => cookie.name === 'allowed'));
  check('partitioned and other-store cookies are left in the jar',
    jar.some((cookie) => cookie.name === 'chips') && jar.some((cookie) => cookie.name === 'profile'));
  check('the blocked cookie stays in the log', listed[blockedEntry.id]?.blocked === true);
  check('getLog does not add unblocked live cookies that were never logged',
    !listed[utils.cookieId(allowed)] && !listed[utils.cookieId(hostOnly)]);

  // A newly set allowed cookie must persist and be logged with Auto-reject off.
  const fresh = makeCookie({ name: 'fresh', domain: '.shop.example.org', value: 'ok', secure: false });
  jar.push(fresh);
  fireCookieChange(listeners, fresh, false);
  await waitFor(() => store.cookieLog[utils.cookieId(fresh)], 'new allowed cookie to be logged');
  check('a new allowed cookie stays in the jar', jar.some((cookie) => cookie.name === 'fresh'));
  check('a new allowed cookie is logged with Auto-reject off',
    store.cookieLog[utils.cookieId(fresh)]?.blocked === false);

  const popup = openPopup(chrome);
  await waitReady(popup.document);

  const names = [...popup.document.querySelectorAll('.cookie-item span')].map((el) => el.textContent);
  const itemCount = popup.document.querySelectorAll('.cookie-item').length;
  check('right-hand list shows allowed, host-only, partitioned, other-store, and new cookies',
    itemCount >= 5 &&
    names.some((name) => name.includes('allowed')) &&
    names.some((name) => name.includes('host_pref')) &&
    names.some((name) => name.includes('chips')) &&
    names.some((name) => name.includes('profile')) &&
    names.some((name) => name.includes('fresh')));
  check('right-hand list does not show the blocked cookie',
    !names.some((name) => name.includes('tracker')));

  // Manual delete of the host-only cookie must use the correct URL and leave others.
  const hostBox = [...popup.document.querySelectorAll('.cookie-item')].find((row) =>
    row.querySelector('span')?.textContent.includes('host_pref')
  )?.querySelector('input[type="checkbox"]');
  check('host-only cookie has a delete checkbox with a removal URL',
    !!hostBox && JSON.parse(hostBox.value).url === 'http://www.example.com/account');
  hostBox.checked = true;
  popup.document.getElementById('delete-selected').click();
  await waitFor(
    () => !jar.some((cookie) => cookie.name === 'host_pref'),
    'manual delete of the host-only cookie'
  );
  check('manual delete removes only the selected host-only cookie',
    !jar.some((cookie) => cookie.name === 'host_pref') &&
    jar.some((cookie) => cookie.name === 'allowed') &&
    jar.some((cookie) => cookie.name === 'chips') &&
    jar.some((cookie) => cookie.name === 'profile') &&
    jar.some((cookie) => cookie.name === 'fresh'));

  await waitFor(() => {
    const live = [...popup.document.querySelectorAll('.cookie-item span')].map((el) => el.textContent);
    return !live.some((name) => name.includes('host_pref'));
  }, 'right-hand list to drop the deleted cookie');

  const beforeClear = jar.map((cookie) => `${cookie.storeId}:${cookie.name}`).sort().join(',');
  popup.document.getElementById('clear-all-logs').click();
  popup.document.getElementById('log-confirm-ok').click();
  await waitFor(() => popup.document.querySelector('.log-empty'), 'clear all logs to empty the left panel');
  const afterClear = jar.map((cookie) => `${cookie.storeId}:${cookie.name}`).sort().join(',');
  check('clearing the log does not delete cookies still stored in the browser', afterClear === beforeClear);

  const stillListed = [...popup.document.querySelectorAll('.cookie-item span')].map((el) => el.textContent);
  check('right-hand list still shows stored cookies after the log is cleared',
    stillListed.some((name) => name.includes('allowed')) &&
    stillListed.some((name) => name.includes('chips')) &&
    stillListed.some((name) => name.includes('profile')) &&
    stillListed.some((name) => name.includes('fresh')));
  popup.close();
}

async function testNoPersonalDataInSources() {
  console.log('\n== Source hygiene ==');
  const files = fs.readdirSync(EXT).filter((name) => !name.startsWith('.'));
  let dirty = [];
  for (const name of files) {
    const full = path.join(EXT, name);
    if (!fs.statSync(full).isFile()) continue;
    const text = fs.readFileSync(full, 'utf8');
    if (/[A-Za-z]:\\Users\\/i.test(text) || /[A-Za-z]:\\(?!Windows\\)[A-Za-z0-9_ .\\-]+\\/i.test(text) && /Users\\|Documents\\|Downloads\\/i.test(text)) {
      dirty.push(name);
    }
    if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text) && name !== 'LICENSE.md') {
      dirty.push('email:' + name);
    }
  }
  check('extension sources have no local paths or personal emails', dirty.length === 0, dirty.join(', '));
}

async function main() {
  console.log('Rubidium Cookie Manager 1.4 — verification suite');
  await testManifestAndSyntax();
  await testClearOffAndAll();
  await testEdgeCases();
  await testSeedAndNewEntries();
  await testLargeLog();
  await testPopupUi();
  await testExistingBehavior();
  await testClearFallback();
  await testCookieUrlsAndListingHelpers();
  await testNoPersonalDataInSources();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length) {
    console.log('Failures:');
    for (const item of failures) console.log(' -', item);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('\nSuite crashed:', error);
  process.exit(1);
});
