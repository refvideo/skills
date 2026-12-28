#!/usr/bin/env node
// Shared, dependency-free market client. Keep the two standalone packages in sync.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants, existsSync, realpathSync } from 'node:fs';
import { lstat, mkdir, open, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const site = 'https://refvideo.com';
const folder = join(homedir(), '.refvideo');
const stateFile = join(folder, 'skill-session.json');
const validToken = /^rv_skill_[a-zA-Z0-9_-]{43}$/;
const validKey = /^rv_live_[a-zA-Z0-9_-]{12,256}$/;
const validApproval = /^\d{10}\.[0-9a-f]{64}\.[0-9a-f]{64}$/;
const now = () => Math.floor(Date.now() / 1000);
const output = data => console.log(JSON.stringify(data));
const urlFor = lang => site + (lang === 'zh' ? '/zh' : '/') + '?creator=1&from=skill';
const privatePath = stat => !stat.isSymbolicLink() && (process.platform === 'win32' ||
  (stat.uid === process.getuid() && (stat.mode & 0o077) === 0));

async function readSession() {
  try {
    const dir = await lstat(folder);
    if (!dir.isDirectory() || !privatePath(dir)) throw Error();
    const handle = await open(stateFile, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 2048 || !privatePath(info)) throw Error();
      const data = JSON.parse(await handle.readFile('utf8'));
      if (!validToken.test(data.token) || !(data.approval === null || validApproval.test(data.approval))) throw Error();
      return data;
    } finally { await handle.close(); }
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw Error('session');
  }
}

async function storeSession(data) {
  await mkdir(folder, { mode: 0o700, recursive: true });
  const dir = await lstat(folder);
  if (!dir.isDirectory() || !privatePath(dir)) throw Error();
  const tmp = join(folder, randomUUID() + '.tmp');
  const handle = await open(tmp, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(data)); } finally { await handle.close(); }
  await rename(tmp, stateFile);
}

export async function skillToken() {
  const device = await readSession();
  const key = device?.token || process.env.REFVIDEO_API_KEY?.trim();
  return (await check(device, key)).connected ? key : '';
}

async function check(session, key = session?.token || process.env.REFVIDEO_API_KEY?.trim()) {
  // Keep the selected device identity even if it expires. Don't switch to a different account.
  if (!session && (!key || !validKey.test(key))) return {connected:false};
  const res = await fetch(site + (session ? '/api/skill/status' : '/mcp'), {
    headers: { authorization:'Bearer ' + key, 'x-refvideo-client':'skill' },
    credentials:'omit', redirect:'error', signal:AbortSignal.timeout(12000),
  });
  if (res.status === 401 || res.status === 403) return { connected: false };
  if (!res.ok) throw Error('network');
  if (!session) {
    // A legacy Free tier header alone cannot distinguish a valid key from a guest.
    const tier = res.headers.get('x-refvideo-tier');
    const status = await res.json().catch(() => null);
    if (status?.authenticated !== true && !(status?.authenticated === undefined && tier === 'pro')) {
      return {connected:false};
    }
    return {connected:true, isPro:(status?.tier ?? tier) === 'pro', via:'environment'};
  }
  const status = await res.json();
  if (!status.ok || status.connected !== true || typeof status.isPro !== 'boolean') throw Error('network');
  // Discard a consumed approval so disconnecting immediately can be followed by a fresh login.
  if (session.approval) await storeSession({ token: session.token, approval: null });
  return { connected: true, isPro: status.isPro, via: 'device' };
}

async function start() {
  const res = await fetch(site + '/api/skill/start', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw Error('network');
  const { ok, token, approval } = await res.json();
  if (!ok || !validToken.test(token) || !validApproval.test(approval)) throw Error('network');
  const pending = { token, approval };
  await storeSession(pending);
  return pending;
}

async function run([action = 'welcome', ...args]) {
  if (action === 'search' || action === 'get') {
    const { catalog } = await import('./catalog.mjs');
    const token = await skillToken();
    return catalog([action, ...args], token);
  }
  const force = action === 'connect' && args.includes('--new');
  if (force) args = args.filter(a => a !== '--new');
  const zh = args[0] === '--lang' && args[1] === 'zh';
  if (!['welcome','connect','status'].includes(action) ||
      (args.length && !(args.length === 2 && args[0] === '--lang' && ['zh','en'].includes(args[1])))) {
    output({ok:false, usage:'refvideo.mjs welcome|connect|status [--lang zh|en], search|get --out <new-folder> ...'});
    return 2;
  }
  if (action === 'welcome') {
    output({ok:true, site, message:zh
      ? '登录 RefVideo 后，就可以搜索动效参考、用免费参考制作视频。'
      : 'Sign in to RefVideo to search for motion references and create videos with Free references.',
    next:'node scripts/refvideo.mjs connect' + (zh ? ' --lang zh' : '')});
    return 0;
  }
  let session = await readSession();
  const status = await check(session);
  if (status.connected) {
    output({ok:true, ...status});
    return 0;
  }
  const pending = session?.approval && Number(session.approval.slice(0,10)) > now();
  if (action === 'status') {
    output({ok:true, connected:false, pending:Boolean(pending), next:'connect'});
    return 0;
  }
  if (!pending || force) session = await start();
  const [expires, hash] = session.approval.split('.');
  const code = (hash.slice(0,4) + '-' + hash.slice(4,8)).toUpperCase();
  output({ ok:true, connected:false, code, expiresAt:Number(expires),
    url:urlFor(zh ? 'zh' : 'en') + '#rv-connect=' + session.approval,
    next:zh ? '在官网登录，核对设备码并确认连接。回到这里回复「继续」。'
      : 'Sign in on RefVideo, match the device code and approve. Reply “continue” here.' });
  return 0;
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await run(process.argv.slice(2)); }
  catch {
    output({ok:false,error:'unavailable',hint:'Check RefVideo connectivity and private session storage.'});
    process.exitCode = 1;
  }
}
