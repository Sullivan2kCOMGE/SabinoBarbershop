import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';

const project = resolve(import.meta.dirname, '..');
async function getPort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  return port;
}

test('registro, aprovação e transferência de posse', { timeout: 20000 }, async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'forj-admin-test-'));
  const port = await getPort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: project, env: { ...process.env, PORT: String(port), FORJ_DB_PATH: join(folder, 'accounts.sqlite'), FORJ_DISABLE_WHATSAPP: '1' }, stdio: 'ignore'
  });
  t.after(async () => {
    if (child.exitCode === null) { child.kill(); await Promise.race([once(child, 'exit'), new Promise((done) => setTimeout(done, 1200))]); }
    await rm(folder, { recursive: true, force: true });
  });
  for (let i = 0; i < 30; i++) {
    try { if ((await fetch(`${base}/api/setup-status`)).ok) break; } catch {}
    await new Promise((done) => setTimeout(done, 100));
  }
  const headers = { Origin: base, 'X-Forj-Request': '1', 'Content-Type': 'application/json' };
  const setup = await fetch(`${base}/api/setup`, { method: 'POST', headers, body: JSON.stringify({ name: 'Dono Inicial', username: 'dono.inicial', password: 'SenhaDono12345!' }) });
  assert.equal(setup.status, 201);
  const ownerCookie = setup.headers.get('set-cookie').split(';', 1)[0];
  const ownerHeaders = { ...headers, Cookie: ownerCookie };
  assert.equal((await fetch(`${base}/api/admin/me`, { headers: { Cookie: ownerCookie } }).then((r) => r.json())).admin.role, 'owner');
  const register = (name, username) => fetch(`${base}/api/register`, { method: 'POST', headers, body: JSON.stringify({ name, username, password: 'SenhaBarbeiro123!' }) });
  assert.equal((await register('Barbeiro Um', 'barbeiro.um')).status, 202);
  let pending = await fetch(`${base}/api/admin/accounts`, { headers: { Cookie: ownerCookie } }).then((r) => r.json());
  assert.equal(pending.requests.length, 1);
  const approvedOne = await fetch(`${base}/api/admin/registrations`, { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ requestId: pending.requests[0].id }) });
  assert.equal(approvedOne.status, 201);
  const barberOne = await approvedOne.json();
  const loginOne = await fetch(`${base}/api/login`, { method: 'POST', headers, body: JSON.stringify({ username: 'barbeiro.um', password: 'SenhaBarbeiro123!' }) });
  assert.equal(loginOne.status, 200);
  const barberCookie = loginOne.headers.get('set-cookie').split(';', 1)[0];
  assert.equal((await fetch(`${base}/api/admin/me`, { headers: { Cookie: barberCookie } }).then((r) => r.json())).admin.role, 'barber');
  assert.equal((await fetch(`${base}/api/admin/accounts`, { headers: { Cookie: barberCookie } })).status, 403);
  assert.equal((await register('Barbeiro Dois', 'barbeiro.dois')).status, 202);
  pending = await fetch(`${base}/api/admin/accounts`, { headers: { Cookie: ownerCookie } }).then((r) => r.json());
  const approvedTwo = await fetch(`${base}/api/admin/registrations`, { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ requestId: pending.requests[0].id }) });
  assert.equal(approvedTwo.status, 201);
  const barberTwo = await approvedTwo.json();
  const loginTwo = await fetch(`${base}/api/login`, { method: 'POST', headers, body: JSON.stringify({ username: 'barbeiro.dois', password: 'SenhaBarbeiro123!' }) });
  assert.equal(loginTwo.status, 200);
  const barberTwoCookie = loginTwo.headers.get('set-cookie').split(';', 1)[0];
  const transfer = await fetch(`${base}/api/admin/ownership-transfer`, { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ targetAdminId: barberTwo.id, currentPassword: 'SenhaDono12345!' }) });
  assert.equal(transfer.status, 200);
  assert.equal((await fetch(`${base}/api/admin/me`, { headers: { Cookie: ownerCookie } })).status, 401);
  assert.equal((await fetch(`${base}/api/admin/me`, { headers: { Cookie: barberTwoCookie } }).then((r) => r.json())).admin.role, 'owner');
  assert.equal((await fetch(`${base}/api/admin/accounts/me`, { method: 'DELETE', headers: { ...headers, Cookie: barberTwoCookie }, body: JSON.stringify({ password: 'SenhaBarbeiro123!' }) })).status, 409);
  const deleteBarber = await fetch(`${base}/api/admin/accounts/${barberOne.id}`, { method: 'DELETE', headers: { ...headers, Cookie: barberTwoCookie }, body: JSON.stringify({}) });
  assert.equal(deleteBarber.status, 200);
  assert.equal((await fetch(`${base}/api/login`, { method: 'POST', headers, body: JSON.stringify({ username: 'barbeiro.um', password: 'SenhaBarbeiro123!' }) })).status, 401);
});
