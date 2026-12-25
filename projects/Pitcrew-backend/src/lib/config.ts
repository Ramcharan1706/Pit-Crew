function parseDatabaseUrl(value: string, name: string, requirePassword: boolean): URL {
  const trimmed = value.trim();
  const unquoted = trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
    ? trimmed.slice(1, -1).trim()
    : trimmed;
  let url: URL;
  try {
    url = new URL(unquoted);
  } catch {
    throw new Error(`${name} must be a valid PostgreSQL connection URL. Copy the full Neon URI without surrounding quotes and percent-encode special characters in credentials.`);
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname || !url.username || (requirePassword && !url.password) || url.pathname.length < 2) {
    throw new Error(`${name} must include a PostgreSQL host, database, and username${requirePassword ? ' and password' : ''}`);
  }
  return url;
}

export function validateDatabaseUrls(databaseValue: string, directValue: string, production: boolean): void {
  const database = parseDatabaseUrl(databaseValue, 'DATABASE_URL', production);
  const direct = parseDatabaseUrl(directValue, 'DIRECT_URL', production);
  if (!production) return;

  const secure = (url: URL) => ['require', 'verify-ca', 'verify-full'].includes(url.searchParams.get('sslmode') ?? '');
  if (!secure(database) || !secure(direct)) {
    throw new Error('DATABASE_URL and DIRECT_URL must require TLS in production');
  }

  const pooledHost = database.hostname;
  if (!pooledHost.includes('-pooler.') || direct.hostname.includes('-pooler.')) {
    throw new Error('Use a pooled Neon DATABASE_URL and a direct, non-pooled DIRECT_URL in production');
  }
  if (pooledHost.replace('-pooler.', '.') !== direct.hostname ||
      database.pathname !== direct.pathname ||
      database.username !== direct.username) {
    throw new Error('DATABASE_URL and DIRECT_URL must target the same Neon project, database, and role');
  }
}
