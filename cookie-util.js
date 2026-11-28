function getRootDomain(domain) {
  const parts = String(domain || '').replace(/^\./, '').split('.');
  if (parts.length > 2) {
    return parts.slice(-2).join('.');
  }
  return parts.join('.');
}

function truncate(str, maxLen = 40) {
  const text = String(str ?? '');
  if (text.length <= maxLen) return text;
  return text.substring(0, 20) + '...' + text.substring(text.length - 17);
}

// Key order is fixed so the same cookie always hashes to the same log id.
function normalizePartition(partitionKey) {
  if (!partitionKey) return null;
  if (typeof partitionKey === 'string') return partitionKey;
  if (typeof partitionKey !== 'object') return null;
  const norm = {};
  if (typeof partitionKey.topLevelSite === 'string') norm.topLevelSite = partitionKey.topLevelSite;
  if (typeof partitionKey.hasCrossSiteAncestor === 'boolean') {
    norm.hasCrossSiteAncestor = partitionKey.hasCrossSiteAncestor;
  }
  return Object.keys(norm).length ? norm : null;
}

function cookieId(cookie) {
  return JSON.stringify([
    cookie.storeId || '0',
    cookie.domain || '',
    cookie.path || '/',
    cookie.name,
    normalizePartition(cookie.partitionKey)
  ]);
}

// Domain cookies are stored as ".example.com". The removal URL has to use a
// real host, with no leading dot. Host-only cookies already use a bare host
// such as "www.example.com"; both forms become the same kind of URL here.
function buildCookieUrl(cookie) {
  const host = String(cookie.domain || '').replace(/^\./, '');
  if (!host) return '';
  const protocol = cookie.secure ? 'https' : 'http';
  let path = cookie.path || '/';
  if (!String(path).startsWith('/')) path = `/${path}`;
  return `${protocol}://${host}${path}`;
}

function removalDetails(cookie) {
  if (!cookie || cookie.name == null) return null;
  const url = buildCookieUrl(cookie);
  if (!url) return null;
  const details = { url, name: cookie.name };
  if (cookie.storeId) details.storeId = cookie.storeId;
  if (cookie.partitionKey && (typeof cookie.partitionKey === 'object' || typeof cookie.partitionKey === 'string')) {
    details.partitionKey = cookie.partitionKey;
  }
  return details;
}

function isUsableCookie(cookie) {
  return !!cookie && cookie.domain != null && cookie.name != null;
}

function dedupeCookies(cookies) {
  const seen = new Set();
  const unique = [];
  for (const cookie of cookies) {
    if (!isUsableCookie(cookie)) continue;
    const id = cookieId(cookie);
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(cookie);
  }
  return unique;
}

function storeIdsFrom(stores) {
  if (!Array.isArray(stores) || stores.length === 0) return [];
  const ids = [];
  const seen = new Set();
  for (const store of stores) {
    const id = store?.id;
    if (id == null || id === '' || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function listingFilters(storeIds) {
  const filters = [];
  const bases = storeIds.length ? storeIds.map((storeId) => ({ storeId })) : [{}];
  for (const base of bases) {
    filters.push({ ...base });
    // Chrome 119+ and recent Brave: an empty partitionKey lists every
    // partition. Some builds also return unpartitioned cookies here; others
    // reject the call. The results are merged and de-duplicated either way.
    filters.push({ ...base, partitionKey: {} });
  }
  // A store-less pass covers a missed or empty store list.
  if (storeIds.length) {
    filters.push({});
    filters.push({ partitionKey: {} });
  }
  return filters;
}

// List every cookie the browser will tell this extension about: every store,
// and partitioned cookies when the cookies API supports partitionKey.
async function getAllCookies() {
  let stores = [];
  try {
    stores = await chrome.cookies.getAllCookieStores();
  } catch (error) {
    console.error('Error listing cookie stores:', error);
  }

  const results = await Promise.allSettled(
    listingFilters(storeIdsFrom(stores)).map((filter) => chrome.cookies.getAll(filter))
  );

  const collected = [];
  for (const result of results) {
    if (result.status === 'fulfilled' && Array.isArray(result.value)) {
      collected.push(...result.value);
    } else if (result.status === 'rejected' && result.reason) {
      // Unsupported partitionKey filters are expected on older browsers.
      // Other listing failures still leave any cookies already collected.
      if (!/partition/i.test(String(result.reason))) {
        console.error('Error listing cookies:', result.reason);
      }
    }
  }

  return dedupeCookies(collected);
}
