const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function resolveBackendUrl(value: string | undefined, development: boolean): string {
  const configured = value?.trim();
  if (!configured) {
    if (development) return 'http://localhost:3001';
    throw new Error('VITE_BACKEND_URL is required for production builds. Set it to the HTTPS Render API URL.');
  }

  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error('VITE_BACKEND_URL must be an absolute HTTP(S) URL.');
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('VITE_BACKEND_URL must be an HTTP(S) origin without credentials, path, query, or fragment.');
  }

  const local = LOCAL_HOSTS.has(url.hostname);
  if (!development && (url.protocol !== 'https:' || local)) {
    throw new Error('Production VITE_BACKEND_URL must use the HTTPS Render API URL, not localhost.');
  }
  if (development && url.protocol !== 'https:' && !local) {
    throw new Error('Use HTTPS for remote VITE_BACKEND_URL values; HTTP is allowed only for localhost during development.');
  }

  return url.origin;
}
