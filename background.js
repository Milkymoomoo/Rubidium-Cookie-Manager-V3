importScripts('cookie-util.js');

const LOG_KEY = 'cookieLog';

let writeChain = Promise.resolve();

function enqueue(task) {
  const run = writeChain.then(task, task);
  writeChain = run.then(() => {}, () => {});
  return run;
}

async function readLog() {
  const data = await chrome.storage.local.get(LOG_KEY);
  const log = data[LOG_KEY];
  if (!log || typeof log !== 'object' || Array.isArray(log)) return {};
  return log;
}

async function writeLog(log) {
  await chrome.storage.local.set({ [LOG_KEY]: log });
}

function upsert(log, cookie, countSet) {
  const id = cookieId(cookie);
  const prev = log[id];
  const now = Date.now();
  log[id] = {
    id,
    name: cookie.name,
    domain: cookie.domain || '',
    path: cookie.path || '/',
    secure: !!cookie.secure,
    httpOnly: !!cookie.httpOnly,
    sameSite: cookie.sameSite || '',
    storeId: cookie.storeId || '0',
    partitionKey: normalizePartition(cookie.partitionKey),
    firstSeen: prev?.firstSeen || now,
    lastSeen: countSet || !prev ? now : (prev.lastSeen || now),
    blocked: !!prev?.blocked,
    seenCount: prev ? (prev.seenCount || 1) + (countSet ? 1 : 0) : 1
  };
  return log[id];
}

async function getAllCookies() {
  try {
    const stores = await chrome.cookies.getAllCookieStores();
    if (!stores || stores.length === 0) return await chrome.cookies.getAll({});
    const groups = await Promise.all(stores.map(store => chrome.cookies.getAll({ storeId: store.id })));
    return groups.flat();
  } catch (error) {
    console.error('Error listing cookie stores:', error);
    return await chrome.cookies.getAll({});
  }
}

async function removeCookie(cookie) {
  const details = removalDetails(cookie);
  if (!details) return;
  try {
    await chrome.cookies.remove(details);
  } catch (error) {
    console.error('Auto-reject failed for', cookie.domain, cookie.name, error);
  }
}

async function sweepBlocked(log, cookies) {
  const hits = cookies.filter(cookie => log[cookieId(cookie)]?.blocked);
  await Promise.allSettled(hits.map(removeCookie));
}

// seed: true only on first install. Later startups, popup opens, and
// service-worker restarts must not put cleared entries back just because
// those cookies are still in the browser.
async function seedAndSweep({ seed = false } = {}) {
  const cookies = await getAllCookies();
  const log = await readLog();
  let changed = false;
  if (seed) {
    cookies.forEach(cookie => {
      if (!cookie || cookie.domain == null || cookie.name == null) return;
      if (!log[cookieId(cookie)]) {
        upsert(log, cookie, false);
        changed = true;
      }
    });
    if (changed) await writeLog(log);
  }
  await sweepBlocked(log, cookies);
}

async function handleChange(info) {
  const cookie = info?.cookie;
  if (!cookie || cookie.domain == null || cookie.name == null) return;

  const log = await readLog();
  const id = cookieId(cookie);
  // A deletion of something we already logged should stay in the history.
  if (info.removed && log[id]) return;

  const entry = upsert(log, cookie, !info.removed);
  await writeLog(log);
  if (!info.removed && entry.blocked) await removeCookie(cookie);
}

async function setBlocked(id, blocked) {
  const log = await readLog();
  const entry = log[id];
  if (!entry) return null;
  entry.blocked = !!blocked;
  log[id] = entry;
  await writeLog(log);
  if (entry.blocked) {
    const cookies = await getAllCookies();
    await Promise.allSettled(cookies.filter(cookie => cookieId(cookie) === id).map(removeCookie));
  }
  return entry;
}

// mode 'off' keeps only Auto-reject (blocked) entries.
// mode 'all' removes every log entry, including Auto-reject rules.
async function clearLog(mode) {
  if (mode === 'all') {
    await writeLog({});
    return {};
  }
  if (mode !== 'off') {
    throw new Error('Unknown clear mode');
  }
  const log = await readLog();
  const kept = {};
  Object.keys(log).forEach(id => {
    const entry = log[id];
    if (entry && typeof entry === 'object' && entry.blocked) {
      kept[id] = entry;
    }
  });
  await writeLog(kept);
  return kept;
}

chrome.cookies.onChanged.addListener(info => {
  enqueue(() => handleChange(info));
});

chrome.runtime.onStartup.addListener(() => {
  enqueue(() => seedAndSweep({ seed: false }));
});

chrome.runtime.onInstalled.addListener(details => {
  enqueue(() => seedAndSweep({ seed: details?.reason === 'install' }));
});

function reply(sendResponse, payload) {
  try {
    sendResponse(payload);
  } catch (error) {
    // The popup can close before the log write finishes.
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'getLog') {
    enqueue(async () => {
      await seedAndSweep({ seed: false });
      return readLog();
    }).then(
      log => reply(sendResponse, { ok: true, log }),
      error => reply(sendResponse, { ok: false, error: String(error) })
    );
    return true;
  }

  if (msg.type === 'setBlocked') {
    if (typeof msg.id !== 'string') {
      reply(sendResponse, { ok: false, error: 'Missing cookie id' });
      return true;
    }
    enqueue(() => setBlocked(msg.id, !!msg.blocked)).then(
      entry => reply(sendResponse, { ok: !!entry, entry }),
      error => reply(sendResponse, { ok: false, error: String(error) })
    );
    return true;
  }

  if (msg.type === 'clearLog') {
    if (msg.mode !== 'off' && msg.mode !== 'all') {
      reply(sendResponse, { ok: false, error: 'Unknown clear mode' });
      return true;
    }
    enqueue(() => clearLog(msg.mode)).then(
      log => reply(sendResponse, { ok: true, log }),
      error => reply(sendResponse, { ok: false, error: String(error) })
    );
    return true;
  }
});

enqueue(() => seedAndSweep({ seed: false }));
