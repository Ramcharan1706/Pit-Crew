import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDatabaseUrls } from '../src/lib/config';

const pooled = 'postgresql://pitcrew:secret@ep-example-pooler.us-east-1.aws.neon.tech/pitcrew?sslmode=require';
const direct = 'postgresql://pitcrew:secret@ep-example.us-east-1.aws.neon.tech/pitcrew?sslmode=require';

test('production requires paired pooled and direct Neon URLs with TLS', () => {
  assert.doesNotThrow(() => validateDatabaseUrls(pooled, direct, true));
  assert.doesNotThrow(() => validateDatabaseUrls(`"${pooled}"`, `'${direct}'`, true));
  assert.throws(
    () => validateDatabaseUrls('postgresql://role:secret#bad@host/db', direct, true),
    error => error instanceof Error &&
      error.message.includes('without surrounding quotes') &&
      !error.message.includes('secret'),
  );
  assert.throws(() => validateDatabaseUrls(direct, direct, true), /pooled Neon DATABASE_URL/);
  assert.throws(() => validateDatabaseUrls(pooled, pooled, true), /direct, non-pooled DIRECT_URL/);
  assert.throws(() => validateDatabaseUrls(pooled, direct.replace('ep-example.', 'ep-other.'), true), /same Neon project/);
  assert.throws(() => validateDatabaseUrls(pooled.replace('?sslmode=require', ''), direct, true), /require TLS/);
});

test('local and test deployments accept a direct PostgreSQL URL for both connections', () => {
  assert.doesNotThrow(() => validateDatabaseUrls(
    'postgresql://postgres:local@127.0.0.1:5432/pitcrew_test',
    'postgresql://postgres:local@127.0.0.1:5432/pitcrew_test',
    false,
  ));
  assert.doesNotThrow(() => validateDatabaseUrls(
    'postgresql://postgres@127.0.0.1:5432/pitcrew_test',
    'postgresql://postgres@127.0.0.1:5432/pitcrew_test',
    false,
  ));
});
