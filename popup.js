let allCookies = [];
let logById = {};
let logReady = false;
let cookieRefreshTimer = 0;

function formatTime(ms) {
  if (!ms) return 'Unknown';
  try {
    return new Date(ms).toLocaleString();
  } catch (error) {
    return 'Unknown';
  }
}

function showLogError(message) {
  const el = document.getElementById('log-error');
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.textContent = message;
}

function syncDoodle() {
  const doodle = document.getElementById('log-doodle');
  const badge = document.getElementById('log-badge');
  if (!doodle || !badge) return;

  const blockedCount = Object.values(logById).filter(entry => entry.blocked).length;
  const open = document.body.classList.contains('log-open');
  badge.hidden = blockedCount === 0;
  badge.textContent = blockedCount > 99 ? '99+' : String(blockedCount);

  const noun = blockedCount === 1 ? 'cookie' : 'cookies';
  if (open) {
    doodle.title = blockedCount
      ? `Close cookie log, ${blockedCount} ${noun} auto-rejected`
      : 'Close cookie log';
  } else {
    doodle.title = blockedCount
      ? `Open cookie log, ${blockedCount} ${noun} auto-rejected`
      : 'Open cookie log';
  }
}

function setLogOpen(open) {
  const panel = document.getElementById('log-panel');
  const doodle = document.getElementById('log-doodle');
  document.body.classList.toggle('log-open', open);
  panel.setAttribute('aria-hidden', open ? 'false' : 'true');
  panel.inert = !open;
  doodle.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (!open) hideLogConfirm();
  syncDoodle();
}

async function loadCookies() {
  try {
    allCookies = await chrome.cookies.getAll({});
  } catch (error) {
    console.error('Error loading cookies:', error);
    allCookies = [];
  }
  renderCookies();
  renderLog();
}

function renderCookies(filter) {
  const cookieList = document.getElementById('cookie-list');
  if (!cookieList) return;
  if (filter === undefined) {
    filter = document.getElementById('search')?.value || '';
  }

  const previouslyChecked = new Set();
  cookieList.querySelectorAll('.cookie-item input[type="checkbox"]:checked').forEach(box => {
    if (box.value) previouslyChecked.add(box.value);
  });
  const scrollTop = cookieList.scrollTop;
  cookieList.innerHTML = '';

  const groups = {};
  allCookies.forEach(cookie => {
    const dom = getRootDomain(cookie.domain);
    if (!groups[dom]) groups[dom] = [];
    groups[dom].push(cookie);
  });

  const domains = Object.keys(groups).sort();

  domains.forEach(dom => {
    const matchingCookies = groups[dom].filter(cookie => {
      if (!filter) return true;
      const searchLower = filter.toLowerCase();
      return dom.toLowerCase().includes(searchLower) || cookie.name.toLowerCase().includes(searchLower);
    });

    if (matchingCookies.length === 0) return;

    const header = document.createElement('h3');
    const selectAll = document.createElement('input');
    selectAll.type = 'checkbox';
    selectAll.className = 'select-all';
    header.appendChild(selectAll);
    header.appendChild(document.createTextNode(dom));
    cookieList.appendChild(header);

    let visibleCount = 0;
    let checkedCount = 0;
    matchingCookies
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach(cookie => {
        const div = document.createElement('div');
        div.className = 'cookie-item';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        const details = removalDetails(cookie);
        checkbox.value = details ? JSON.stringify(details) : '';
        checkbox.checked = !!checkbox.value && previouslyChecked.has(checkbox.value);
        visibleCount += 1;
        if (checkbox.checked) checkedCount += 1;

        const label = document.createElement('span');
        label.textContent = truncate(cookie.name);
        label.setAttribute('title',
          `Name: ${cookie.name}\n` +
          `Value: ${cookie.value}\n` +
          `Path: ${cookie.path}\n` +
          `Domain: ${cookie.domain}\n` +
          `Secure: ${cookie.secure ? 'Yes' : 'No'}\n` +
          `HttpOnly: ${cookie.httpOnly ? 'Yes' : 'No'}\n` +
          `SameSite: ${cookie.sameSite}\n` +
          `Expires: ${cookie.expirationDate ? new Date(cookie.expirationDate * 1000).toString() : 'Session'}`
        );

        div.appendChild(checkbox);
        div.appendChild(label);
        cookieList.appendChild(div);
      });

    selectAll.checked = visibleCount > 0 && checkedCount === visibleCount;
  });

  cookieList.scrollTop = scrollTop;
}

function entryMeta(entry, live) {
  const bits = [];
  if (entry.domain) bits.push(entry.domain);
  if (entry.path && entry.path !== '/') bits.push(entry.path);
  if (!live) bits.push('not stored');
  return bits.join(' · ');
}

function buildLogTitle(entry, live) {
  const source = live || entry;
  const lines = [
    `Name: ${entry.name}`,
    `Domain: ${entry.domain}`,
    `Path: ${entry.path || '/'}`,
    `Status: ${live ? 'On this browser now' : 'Not stored right now'}`,
    `Auto-reject: ${entry.blocked ? 'On' : 'Off'}`
  ];
  if (live) {
    lines.push(`Value: ${live.value}`);
    lines.push(`Expires: ${live.expirationDate ? new Date(live.expirationDate * 1000).toString() : 'Session'}`);
  }
  lines.push(
    `Secure: ${source.secure ? 'Yes' : 'No'}`,
    `HttpOnly: ${source.httpOnly ? 'Yes' : 'No'}`,
    `SameSite: ${source.sameSite || 'Unknown'}`,
    `First seen: ${formatTime(entry.firstSeen)}`,
    `Last set: ${formatTime(entry.lastSeen)}`,
    `Times set: ${entry.seenCount || 1}`
  );
  return lines.join('\n');
}

const LOG_KEY = 'cookieLog';
const CLEAR_MESSAGE_TIMEOUT_MS = 800;

let pendingClearMode = null;
let clearInFlight = false;

function isLogObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function logStats() {
  const entries = Object.values(logById).filter(entry => entry && typeof entry === 'object');
  const blockedCount = entries.filter(entry => entry.blocked).length;
  return {
    total: entries.length,
    blockedCount,
    offCount: entries.length - blockedCount
  };
}

function setClearButtonsDisabled(disabled) {
  const offBtn = document.getElementById('clear-off-logs');
  const allBtn = document.getElementById('clear-all-logs');
  if (offBtn) offBtn.disabled = disabled;
  if (allBtn) allBtn.disabled = disabled;
}

function syncClearButtons() {
  if (clearInFlight) {
    setClearButtonsDisabled(true);
    return;
  }
  const { total, offCount } = logStats();
  const offBtn = document.getElementById('clear-off-logs');
  const allBtn = document.getElementById('clear-all-logs');
  if (offBtn) offBtn.disabled = !logReady || offCount === 0;
  if (allBtn) allBtn.disabled = !logReady || total === 0;
}

function hideLogConfirm() {
  pendingClearMode = null;
  const bar = document.getElementById('log-confirm');
  const actions = document.getElementById('log-actions');
  if (bar) bar.hidden = true;
  if (actions) actions.hidden = false;
  syncClearButtons();
}

function showLogConfirm(mode) {
  const { total, blockedCount, offCount } = logStats();
  let text = '';
  if (mode === 'off') {
    if (offCount === 0) return;
    text = 'Remove every log entry whose Auto-reject switch is off? ' +
      'Entries with Auto-reject on will stay, and those cookies will still be blocked. ' +
      'This looks at the whole log, not just the current search. This cannot be undone.';
  } else if (mode === 'all') {
    if (total === 0) return;
    const autoNote = blockedCount
      ? ' This also turns off Auto-reject for those cookies.'
      : '';
    text = 'Remove every entry from the cookie log?' + autoNote + ' This cannot be undone.';
  } else {
    return;
  }

  pendingClearMode = mode;
  const bar = document.getElementById('log-confirm');
  const textEl = document.getElementById('log-confirm-text');
  const actions = document.getElementById('log-actions');
  if (textEl) textEl.textContent = text;
  if (actions) actions.hidden = true;
  if (bar) {
    bar.hidden = false;
    const ok = document.getElementById('log-confirm-ok');
    if (ok) ok.focus();
  }
}

function applyClearToLog(log, mode) {
  if (mode === 'all') return {};
  if (mode !== 'off') throw new Error('Unknown clear mode');
  const source = isLogObject(log) ? log : {};
  const kept = {};
  Object.keys(source).forEach(id => {
    const entry = source[id];
    if (entry && typeof entry === 'object' && entry.blocked) {
      kept[id] = entry;
    }
  });
  return kept;
}

async function clearLogViaStorage(mode) {
  const data = await chrome.storage.local.get(LOG_KEY);
  const current = isLogObject(data[LOG_KEY]) ? data[LOG_KEY] : {};
  const kept = applyClearToLog(current, mode);
  await chrome.storage.local.set({ [LOG_KEY]: kept });
  return kept;
}

function withTimeout(promise, ms, message) {
  let timer = 0;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function requestClearFromServiceWorker(mode) {
  if (!chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') return null;
  try {
    const response = await withTimeout(
      chrome.runtime.sendMessage({ type: 'clearLog', mode }),
      CLEAR_MESSAGE_TIMEOUT_MS,
      'Timed out waiting for the service worker'
    );
    if (!response?.ok) return null;
    return isLogObject(response.log) ? response.log : {};
  } catch (error) {
    return null;
  }
}

async function requestClearLog(mode) {
  if (mode !== 'off' && mode !== 'all') return;
  const { total, offCount } = logStats();
  if (mode === 'off' && offCount === 0) return;
  if (mode === 'all' && total === 0) return;
  if (clearInFlight) return;

  clearInFlight = true;
  hideLogConfirm();
  setClearButtonsDisabled(true);

  try {
    let log = await requestClearFromServiceWorker(mode);
    if (log == null) {
      log = await clearLogViaStorage(mode);
    }
    logById = log;
    logReady = true;
    showLogError('');
    renderLog();
  } catch (error) {
    console.error('Error clearing cookie log:', error);
    showLogError('Could not clear the cookie log. Reload the extension and try again.');
    syncClearButtons();
  } finally {
    clearInFlight = false;
    syncClearButtons();
  }
}

function askToClearLog(mode) {
  if (clearInFlight) return;
  showLogConfirm(mode);
}

function onLogConfirmOk() {
  const mode = pendingClearMode;
  if (!mode) return;
  requestClearLog(mode);
}

function onLogConfirmCancel() {
  hideLogConfirm();
}

function renderLog() {
  const list = document.getElementById('log-list');
  if (!list || !logReady) return;

  const scrollTop = list.scrollTop;
  const filter = document.getElementById('log-search')?.value || '';
  const searchLower = filter.toLowerCase();
  list.innerHTML = '';

  const liveById = new Map();
  allCookies.forEach(cookie => {
    if (!cookie || cookie.domain == null || cookie.name == null) return;
    liveById.set(cookieId(cookie), cookie);
  });

  const groups = {};
  Object.values(logById).forEach(entry => {
    if (!entry || typeof entry !== 'object') return;
    const dom = getRootDomain(entry.domain);
    const name = entry.name || '';
    if (searchLower && !dom.toLowerCase().includes(searchLower) && !String(entry.domain || '').toLowerCase().includes(searchLower) && !name.toLowerCase().includes(searchLower)) {
      return;
    }
    if (!groups[dom]) groups[dom] = [];
    groups[dom].push(entry);
  });

  const domains = Object.keys(groups).sort((a, b) => a.localeCompare(b));
  let matchCount = 0;
  const fragment = document.createDocumentFragment();

  domains.forEach(dom => {
    const header = document.createElement('h3');
    header.textContent = dom || '(no domain)';
    fragment.appendChild(header);

    groups[dom]
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
      .forEach(entry => {
        matchCount += 1;
        const live = liveById.get(entry.id) || null;
        const div = document.createElement('div');
        div.className = 'log-item' + (entry.blocked ? ' blocked' : '') + (live ? '' : ' absent');
        div.dataset.id = entry.id;

        const text = document.createElement('div');
        text.className = 'log-text';

        const name = document.createElement('span');
        name.className = 'log-name';
        name.textContent = truncate(entry.name || '(unnamed)', 28);
        name.title = buildLogTitle(entry, live);

        const meta = document.createElement('span');
        meta.className = 'log-meta';
        meta.textContent = entryMeta(entry, live);

        text.appendChild(name);
        text.appendChild(meta);

        const switchLabel = document.createElement('label');
        switchLabel.className = 'switch';

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'reject-switch';
        input.setAttribute('role', 'switch');
        input.checked = !!entry.blocked;
        const rejectLabel = `Auto-reject ${entry.name || 'unnamed cookie'} on ${entry.domain || 'unknown domain'}`;
        input.setAttribute('aria-label', rejectLabel);
        input.title = entry.blocked
          ? 'Auto-reject is on. This cookie is deleted and blocked from coming back.'
          : 'Turn on to delete this cookie and block it from coming back.';

        const slider = document.createElement('span');
        slider.className = 'slider';
        slider.setAttribute('aria-hidden', 'true');

        switchLabel.appendChild(input);
        switchLabel.appendChild(slider);
        div.appendChild(text);
        div.appendChild(switchLabel);
        fragment.appendChild(div);
      });
  });

  if (matchCount === 0) {
    const empty = document.createElement('p');
    empty.className = 'log-empty';
    empty.textContent = filter
      ? 'No logged cookies match that search.'
      : 'No cookies have been logged yet.';
    fragment.appendChild(empty);
  }

  list.appendChild(fragment);
  list.scrollTop = scrollTop;

  const count = document.getElementById('log-count');
  if (count) {
    const entries = Object.values(logById);
    const blockedCount = entries.filter(entry => entry.blocked).length;
    const loggedLabel = `${entries.length} logged · ${blockedCount} auto-rejected`;
    count.textContent = filter ? `${matchCount} match · ${loggedLabel}` : loggedLabel;
  }
  syncDoodle();
  syncClearButtons();
}

async function loadLog() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'getLog' });
    if (!response?.ok) throw new Error(response?.error || 'Could not read the cookie log');
    logById = response.log || {};
    logReady = true;
    showLogError('');
    renderLog();
  } catch (error) {
    console.error('Error loading cookie log:', error);
    if (!logReady) {
      const list = document.getElementById('log-list');
      if (list) {
        list.innerHTML = '';
        const empty = document.createElement('p');
        empty.className = 'log-empty';
        empty.textContent = 'Could not load the cookie log. Reload the extension and open it from the toolbar.';
        list.appendChild(empty);
      }
    }
    syncClearButtons();
  }
}

function scheduleCookieRefresh() {
  clearTimeout(cookieRefreshTimer);
  cookieRefreshTimer = setTimeout(() => {
    loadCookies();
  }, 150);
}

function handleSelectAll(e) {
  if (e.target.classList.contains('select-all')) {
    const checked = e.target.checked;
    let next = e.target.parentElement.nextElementSibling;
    while (next && next.className === 'cookie-item') {
      const cb = next.querySelector('input[type="checkbox"]');
      if (cb) cb.checked = checked;
      next = next.nextElementSibling;
    }
  }
}

async function onLogToggle(e) {
  const input = e.target;
  if (!input.classList || !input.classList.contains('reject-switch')) return;
  const row = input.closest('.log-item');
  const id = row?.dataset.id;
  if (!id) return;

  input.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'setBlocked',
      id,
      blocked: input.checked
    });
    if (!response?.ok) throw new Error(response?.error || 'Could not update auto-reject');
    if (logById[id]) logById[id].blocked = !!input.checked;
    showLogError('');
    renderLog();
    scheduleCookieRefresh();
  } catch (error) {
    console.error('Error updating auto-reject:', error);
    input.checked = !input.checked;
    showLogError('Could not update auto-reject. Reload the extension and try again.');
  } finally {
    input.disabled = false;
  }
}

async function deleteSelectedCookies() {
  const checkboxes = document.querySelectorAll('#cookie-list .cookie-item input[type="checkbox"]:checked');
  const deletePromises = [];

  checkboxes.forEach(checkbox => {
    if (!checkbox.value) return;
    try {
      const details = JSON.parse(checkbox.value);
      if (!details?.url || details.name == null) return;
      deletePromises.push(chrome.cookies.remove(details));
    } catch (e) {
      console.warn('Invalid checkbox value:', e);
    }
  });

  await Promise.allSettled(deletePromises);
  await loadCookies();
}

async function deleteAllCookies() {
  try {
    const cookies = await chrome.cookies.getAll({});
    const deletePromises = cookies.map(cookie => {
      const details = removalDetails(cookie);
      return details ? chrome.cookies.remove(details) : null;
    }).filter(Boolean);

    await Promise.allSettled(deletePromises);
    await loadCookies();
  } catch (error) {
    console.error('Error deleting all cookies:', error);
  }
}

function initPopup() {
  loadCookies();
  loadLog();

  document.getElementById('search').addEventListener('input', (e) => {
    renderCookies(e.target.value);
  });

  document.getElementById('log-search').addEventListener('input', () => {
    renderLog();
  });

  document.getElementById('log-doodle').addEventListener('click', () => {
    setLogOpen(!document.body.classList.contains('log-open'));
  });

  document.getElementById('refresh').addEventListener('click', () => {
    loadCookies();
    loadLog();
  });

  document.getElementById('delete-selected').addEventListener('click', deleteSelectedCookies);

  document.getElementById('delete-all').addEventListener('click', deleteAllCookies);

  document.getElementById('clear-off-logs').addEventListener('click', () => {
    askToClearLog('off');
  });

  document.getElementById('clear-all-logs').addEventListener('click', () => {
    askToClearLog('all');
  });

  document.getElementById('log-confirm-ok').addEventListener('click', onLogConfirmOk);
  document.getElementById('log-confirm-cancel').addEventListener('click', onLogConfirmCancel);

  document.getElementById('cookie-list').addEventListener('change', handleSelectAll);
  document.getElementById('log-list').addEventListener('change', onLogToggle);

  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.cookieLog) return;
      logById = changes.cookieLog.newValue || {};
      logReady = true;
      renderLog();
    });
  }

  if (chrome.cookies?.onChanged) {
    chrome.cookies.onChanged.addListener(() => {
      scheduleCookieRefresh();
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPopup);
} else {
  initPopup();
}
