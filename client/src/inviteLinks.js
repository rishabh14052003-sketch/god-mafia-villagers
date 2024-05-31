function localOnly(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) ||
    host === '[::1]' || host === '[::]' || host === '0.0.0.0';
}

function roomLink(base, roomId) {
  const url = new URL(base);
  url.username = '';
  url.password = '';
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', roomId);
  return url.href;
}

export function inviteLinks(pageUrl, roomId, lanHosts = [], publicBase = process.env.REACT_APP_INVITE_BASE_URL) {
  if (publicBase) {
    try {
      const base = new URL(publicBase);
      if (['https:', 'http:'].includes(base.protocol) && !localOnly(base.hostname)) {
        return [roomLink(base, roomId)];
      }
    } catch {
      // Fall back to the address of the running game.
    }
  }
  const page = new URL(pageUrl);
  if (!localOnly(page.hostname)) return [roomLink(page, roomId)];
  return lanHosts.map(host => {
    const url = new URL(page);
    url.hostname = host;
    return roomLink(url, roomId);
  });
}
