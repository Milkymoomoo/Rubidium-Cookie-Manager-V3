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

// Domain cookies are stored as ".example.com". The removal URL has to use a real host.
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
