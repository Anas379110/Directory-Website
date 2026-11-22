import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, access, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareRuntime } from './prepare-runtime.mjs';
async function fixture() {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'directory-package-'));
  const root = path.join(parent, 'build');
  for (const p of ['.next/standalone', '.next/static', 'public']) await mkdir(path.join(root, p), { recursive: true });
  await writeFile(path.join(root, '.next/standalone/server.js'), 'console.log("safe fixture")');
  await writeFile(path.join(root, '.next/static/app.js'), '/* static */');
  await writeFile(path.join(root, 'public/robots.txt'), 'Disallow: /');
  return { root, out: path.join(parent, 'artifact') };
}
test('allowlist and manifest, root secrets and source are excluded', async () => {
  const { root, out } = await fixture();
  await writeFile(path.join(root, '.env'), 'fixture outside allowlist');
  await writeFile(path.join(root, 'private-notes.md'), 'not included');
  const report = await prepareRuntime(root, out);
  assert.equal(report.files, 3);
  assert.equal(report.deployAuthorized, false);
  const manifest = JSON.parse(await readFile(path.join(out, 'runtime-manifest.json')));
  assert.equal(manifest.manifest.length, 3);
  assert.ok(manifest.manifest.every(x => /^[a-f0-9]{64}$/.test(x.sha256)));
  await assert.rejects(access(path.join(out, '.env')));
  await assert.rejects(access(path.join(out, 'private-notes.md')));
});
for (const [name, content] of [
  ['.env.production', 'fixture'],
  ['leak.js', 'postgres://fixture:fixture@db.invalid/db'],
  ['project.js', 'https://abcdefghijklmnopqrst.supabase.co'],
  ['key.js', '-----BEGIN PRIVATE KEY-----'],
]) test('refuses unsafe included artifact: ' + name, async () => {
  const { root, out } = await fixture();
  await writeFile(path.join(root, '.next/standalone', name), content);
  await assert.rejects(prepareRuntime(root, out), /refused/);
  await assert.rejects(access(out));
});
test('refuses symlinks rather than following files outside the allowlist', async () => {
  const { root, out } = await fixture();
  await symlink('/etc/passwd', path.join(root, '.next/standalone/escape'));
  await assert.rejects(prepareRuntime(root, out), /symlink forbidden/);
  await assert.rejects(access(out));
});
test('never overwrites an existing destination', async () => {
  const { root, out } = await fixture();
  await mkdir(out); await writeFile(path.join(out, 'retained.txt'), 'keep');
  await assert.rejects(prepareRuntime(root, out), /must not exist/);
  assert.equal(await readFile(path.join(out, 'retained.txt'), 'utf8'), 'keep');
});
test('refuses destination inside build tree', async () => {
  const { root } = await fixture();
  await assert.rejects(prepareRuntime(root, path.join(root, 'out')), /outside/);
});

test('internal generated dependency symlinks are scanned and flattened', async () => {
  const { root, out } = await fixture();
  await writeFile(path.join(root, '.next/standalone/dependency.js'), 'export default 1');
  await symlink('dependency.js', path.join(root, '.next/standalone/alias.js'));
  await prepareRuntime(root, out);
  assert.equal(await readFile(path.join(out, 'alias.js'), 'utf8'), 'export default 1');
});
test('internal symlink cycle is refused before creating destination', async () => {
  const { root, out } = await fixture();
  await mkdir(path.join(root, '.next/standalone/cycle'));
  await symlink('../cycle', path.join(root, '.next/standalone/cycle/again'));
  await assert.rejects(prepareRuntime(root, out), /symlink cycle/);
  await assert.rejects(access(out));
});

const endpoint = 'https://abcdefghijklmnopqrst.supabase.co';
const anon = 'sb_publishable_examplepublic12345';
test('explicit client-public configuration permits its endpoint and publishable key only', async () => {
  const { root, out } = await fixture();
  await writeFile(path.join(root, '.next/static/config.js'), JSON.stringify({ endpoint, anon }));
  const result = await prepareRuntime(root, out, { publicConfiguration: { supabaseUrl: endpoint, supabaseAnonKey: anon } });
  assert.equal(result.intendedPublicConfiguration.length, 2);
  assert.ok(!JSON.stringify(result).includes(anon));
});
test('configured-public mode still rejects a different project endpoint', async () => {
  const { root, out } = await fixture();
  await writeFile(path.join(root, '.next/static/leak.js'), 'https://differentprojectabcd.supabase.co');
  await assert.rejects(prepareRuntime(root, out, { publicConfiguration: { supabaseUrl: endpoint, supabaseAnonKey: anon } }), /refused/);
  await assert.rejects(access(out));
});
test('configured-public mode still rejects an actual server-secret pattern', async () => {
  const { root, out } = await fixture();
  await writeFile(path.join(root, '.next/static/leak.js'), 'sb_secret_servervalue123456789');
  await assert.rejects(prepareRuntime(root, out, { publicConfiguration: { supabaseUrl: endpoint, supabaseAnonKey: anon } }), /refused/);
  await assert.rejects(access(out));
});
const jwt = role => Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ role, ref: 'abcdefghijklmnopqrst' })).toString('base64url') + '.fixture';
test('a legacy anon-role public JWT is allowed only when explicitly configured', async () => {
  const { root, out } = await fixture(); const key = jwt('anon');
  await writeFile(path.join(root, '.next/static/config.js'), key);
  await prepareRuntime(root, out, { publicConfiguration: { supabaseUrl: endpoint, supabaseAnonKey: key } });
});
for (const key of ['sb_secret_elevated123456789', jwt('service_role')]) test('never permits an elevated key as client-public configuration', async () => {
  const { root, out } = await fixture();
  await assert.rejects(prepareRuntime(root, out, { publicConfiguration: { supabaseUrl: endpoint, supabaseAnonKey: key } }), /Only an intended/);
  await assert.rejects(access(out));
});
test('unknown configuration fields cannot whitelist raw server secrets', async () => {
  const { root, out } = await fixture();
  await assert.rejects(prepareRuntime(root, out, { publicConfiguration: { supabaseUrl: endpoint, supabaseAnonKey: anon, extraSecret: 'fixture' } }), /Invalid public configuration fields/);
});
