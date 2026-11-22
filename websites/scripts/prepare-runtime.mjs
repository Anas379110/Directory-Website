import { cp, mkdir, readFile, readdir, lstat, stat as fileStat, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

function permittedPublicValues(config) {
  if (config === undefined) return [];
  if (!config || typeof config !== 'object' || Array.isArray(config) ||
      Object.keys(config).some(key => !['supabaseUrl', 'supabaseAnonKey'].includes(key))) {
    throw new Error('Invalid public configuration fields');
  }
  const { supabaseUrl, supabaseAnonKey } = config;
  if (typeof supabaseUrl !== 'string' || !/^https:\/\/[a-z0-9]{15,}\.supabase\.(?:co|in)$/.test(supabaseUrl) ||
      typeof supabaseAnonKey !== 'string' || supabaseAnonKey.length > 4096) throw new Error('Invalid public configuration');
  let publicKey = /^sb_publishable_[A-Za-z0-9_-]{8,}$/.test(supabaseAnonKey);
  if (!publicKey && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(supabaseAnonKey)) {
    try {
      const payload = JSON.parse(Buffer.from(supabaseAnonKey.split('.')[1], 'base64url').toString('utf8'));
      const project = new URL(supabaseUrl).hostname.split('.')[0];
      publicKey = payload.role === 'anon' && (payload.ref === undefined || payload.ref === project);
    } catch { /* A malformed or elevated JWT is not an allowed public key. */ }
  }
  if (!publicKey) throw new Error('Only an intended publishable or anon-role key is permitted');
  return [supabaseUrl, supabaseAnonKey];
}

// Local-only packager. Never authenticates, uploads, or reads a project's .env.
// An explicit public configuration permits only the two values designed for client use.
export async function prepareRuntime(buildRoot, destination, options = {}) {
  const allowedPublic = permittedPublicValues(options.publicConfiguration);
  const root = path.resolve(buildRoot);
  const out = path.resolve(destination);
  if (out === root || out.startsWith(root + path.sep)) throw new Error('Destination must be outside the build tree');
  try { await lstat(out); throw new Error('Destination must not exist'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const selections = [['.next/standalone', ''], ['.next/static', '.next/static'], ['public', 'public']];
  const files = [];
  const problems = [];
  for (const [source, target] of selections) {
    const base = path.join(root, source);
    const allowedBase = await realpath(base);
    async function walk(dir, rel = '', ancestors = []) {
      const resolvedDir = await realpath(dir);
      if (ancestors.includes(resolvedDir)) { problems.push(rel + ': symlink cycle'); return; }
      const chain = [...ancestors, resolvedDir];
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const local = path.join(dir, entry.name);
        const relative = path.join(rel, entry.name);
        const output = path.join(target, relative).split(path.sep).join('/');
        let stat = await lstat(local);
        if (stat.isSymbolicLink()) {
          const resolved = await realpath(local);
          if (!resolved.startsWith(allowedBase + path.sep)) { problems.push(output + ': symlink forbidden outside selected output'); continue; }
          stat = await fileStat(local);
        }
        if (stat.isDirectory()) { await walk(local, relative, chain); continue; }
        if (!stat.isFile()) { problems.push(output + ': non-regular file'); continue; }
        if (/^(\.env(?:\..*)?|.*\.(?:pem|key)|mock-session.*|.*\.log)$/i.test(entry.name)) problems.push(output + ': forbidden filename');
        const data = await readFile(local);
        const text = allowedPublic.reduce((value, allowed) => value.split(allowed).join('[INTENDED_PUBLIC_VALUE]'), data.toString('utf8'));
        if (/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/.test(text)) problems.push(output + ': private key');
        if (/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(text)) problems.push(output + ': JWT-like credential');
        if (/postgres(?:ql)?:\/\/[^\s"'<>]+@/.test(text)) problems.push(output + ': database credential URI');
        if (/https:\/\/[a-z0-9]{15,}\.supabase\.(?:co|in)\b/i.test(text)) problems.push(output + ': real Supabase project endpoint');
        if (/sb_secret_[A-Za-z0-9_-]+/.test(text)) problems.push(output + ': server secret key');
        files.push({ source: local, path: output, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') });
      }
    }
    await walk(base);
  }
  if (!files.some(x => x.path === 'server.js')) problems.push('Standalone server.js missing');
  const names = new Set();
  for (const file of files) { if (names.has(file.path)) problems.push(file.path + ': duplicate output'); names.add(file.path); }
  if (problems.length) throw new Error('Runtime packaging refused:\n' + problems.join('\n'));
  await mkdir(out);
  for (const file of files) {
    const dest = path.join(out, file.path);
    await mkdir(path.dirname(dest), { recursive: true });
    await cp(file.source, dest, { errorOnExist: true, force: false, dereference: true });
    const copied = await readFile(dest);
    if (createHash('sha256').update(copied).digest('hex') !== file.sha256) throw new Error('Artifact changed while copying; discard incomplete destination');
  }
  const manifest = files.map(file => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 })).sort((a, b) => a.path.localeCompare(b.path));
  const report = { schema: 1, localOnly: true, deployAuthorized: false, files: files.length, bytes: files.reduce((n, f) => n + f.bytes, 0), sourceSelections: selections.map(x => x[0]), intendedPublicConfiguration: allowedPublic.length ? ['Supabase endpoint', 'publishable or anon-role key'] : [], credentialScan: 'No configured credential patterns matched after excluding explicitly approved client-public values. This is not a guarantee against every secret format.', start: 'HOSTNAME=0.0.0.0 PORT=<assigned-port> node server.js', runtimeEnvironment: allowedPublic.length ? ['DIRECTORY_WRITE_PAUSED=true', 'DIRECTORY_VERIFICATION_MODE=true', 'NEXT_PUBLIC_SITE_URL=<assigned HTTPS origin>', 'NEXT_PUBLIC_SUPABASE_URL=<intended public endpoint>', 'NEXT_PUBLIC_SUPABASE_ANON_KEY=<intended public key>'] : ['DIRECTORY_WRITE_PAUSED=true'], manifest };
  await writeFile(path.join(out, 'runtime-manifest.json'), JSON.stringify(report, null, 2) + '\n');
  return { ...report, manifest: undefined };
}
if (process.argv[1] && import.meta.url === new URL('file://' + path.resolve(process.argv[1])).href) {
  if (![4,5].includes(process.argv.length)) { console.error('Usage: node scripts/prepare-runtime.mjs BUILD_ROOT NEW_DESTINATION [PUBLIC_CONFIG_JSON]'); process.exitCode = 2; }
  else { try {
    let publicConfiguration;
    if (process.argv[4]) {
      try { publicConfiguration = JSON.parse(await readFile(process.argv[4], 'utf8')); }
      catch { throw new Error('Cannot read valid public configuration JSON'); }
    }
    console.log(JSON.stringify(await prepareRuntime(process.argv[2], process.argv[3], { publicConfiguration }), null, 2));
  } catch (e) { console.error(e.message); process.exitCode = 1; } }
}
