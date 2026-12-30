const test = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'test-jwt-secret';
process.env.INGEST_TOKEN = 'test-ingest-token';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';

const prismaPath = require.resolve('../src/config/prisma');
require.cache[prismaPath] = {
  id: prismaPath,
  filename: prismaPath,
  loaded: true,
  exports: {
    system_settings: { findFirst: async () => null },
    users: {
      // Login looks up by email (no such user); the auth middlewares look up by id
      findUnique: async ({ where }) => (where.user_id ? { user_id: where.user_id, password_changed_at: null } : null),
      update: async () => ({}),
    },
  },
};

const app = require('../src/app');

test('security limits', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const post = (path, body, headers) =>
    fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  await t.test('new users need 12 characters', async () => {
    const token = jwt.sign({ user_id: 'u1' }, process.env.JWT_SECRET);
    const res = await post('/users', { name: 'A', email: 'a@b.co', password: 'short' }, { Authorization: `Bearer ${token}` });
    assert.strictEqual(res.status, 400);
    assert.match((await res.json()).message, /at least 12/);
  });

  await t.test('the 11th failed login is blocked', async () => {
    const attempt = () => post('/auth/login', { email: 'a@b.co', password: 'x' });
    for (let i = 0; i < 10; i++) assert.strictEqual((await attempt()).status, 401);
    const blocked = await attempt();
    assert.strictEqual(blocked.status, 429);
    assert.match((await blocked.json()).message, /Too many attempts/);
  });
});
