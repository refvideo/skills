#!/usr/bin/env node
// Shared, dependency-free market client. Keep the two standalone packages in sync.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { constants, existsSync, realpathSync } from 'node:fs';
import { lstat, mkdir, open, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const site = 'https://refvideo.com';
const folder = join(homedir(), '.refvideo');
const stateFile = join(folder, 'skill-session.json');
const pageFile = join(folder, 'skill-connect.html');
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

const storeSession = data => storePrivate(stateFile,JSON.stringify(data));

async function storePrivate(destination, contents) {
  await mkdir(folder, { mode: 0o700, recursive: true });
  const dir = await lstat(folder);
  if (!dir.isDirectory() || !privatePath(dir)) throw Error();
  const tmp = join(folder, randomUUID() + '.tmp');
  const handle = await open(tmp, 'wx', 0o600);
  try { await handle.writeFile(contents); } finally { await handle.close(); }
  await rename(tmp, destination);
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
  if (session.approval) {
    await storePrivate(pageFile, '<!doctype html><meta charset="utf-8"><title>RefVideo</title><p>RefVideo · Connected / 已连接</p>');
    await storeSession({ token: session.token, approval: null });
  }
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

// A file URL lets the OS launch a browser without a signed approval in argv,
// stdout or chat. The local confirmation page never contains the API bearer.
async function prepareBrowser(approval, zh, manual) {
  const [expiry, hash] = approval.split('.');
  const code = (hash.slice(0,4) + '-' + hash.slice(4,8)).toUpperCase();
  const href = urlFor(zh ? 'zh' : 'en') + '#rv-connect=' + approval;
  const text = zh ? [
    '连接这台设备', '在下一页核对这组设备码。只有你本人刚刚发起了连接，且两边显示一致时，才确认授权。',
    '前往 refvideo.com 登录', '确认后回到原对话说「继续」。请勿分享此页面或链接。', '有效至',
  ] : [
    'Connect this device', 'Compare this code with the one on the next page. Approve only if you started this request and the codes match.',
    'Continue to refvideo.com', 'Then reply “Continue” in your chat. Keep this page and link private.', 'Valid until',
  ];
  const until = new Date(Number(expiry)*1000).toTimeString().slice(0,8);
  // All dynamic strings come from fixed copy, constrained syntax or a local time.
  const html = `<!doctype html>
<html lang="${zh?'zh-CN':'en'}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>RefVideo · ${text[0]}</title>
<style>
*{box-sizing:border-box}body{display:grid;min-height:100vh;min-height:100dvh;place-items:center;margin:0;background:#f6f6f4;color:#151515;font:16px/1.6 system-ui,sans-serif}
main{width:min(440px,92vw);padding:clamp(20px,6vw,36px);border:1px solid #e2e2df;border-radius:20px;background:white}
b{letter-spacing:-.04em;font-size:19px}h1{margin:26px 0 0;font-size:26px;letter-spacing:-.035em}p,small{color:#5d5d5d}
section{background:#f5f5f3;text-align:center;padding:14px;border-radius:12px}code{display:block;font:600 clamp(21px,7vw,32px) monospace;letter-spacing:.07em}
a{display:block;margin:20px 0 14px;background:#131313;color:white;padding:13px;text-align:center;font-weight:600;text-decoration:none;border-radius:30px}
</style>
<main><b>RefVideo <i>Skill</i></b><h1>${text[0]}</h1><p>${text[1]}</p>
<section><code>${code}</code><small>${text[4]} ${until}</small></section>
<a href="${href.replace('&','&amp;')}" target="_blank" rel="noopener noreferrer">${text[2]} ↗</a>
<small>${text[3]}</small></main></html>`;
  await storePrivate(pageFile, html);
  if (manual || process.env.SSH_CONNECTION || process.env.SSH_TTY) return false;
  // No shell, user-supplied command, API keys or inherited debug hooks.
  const env = {};
  for (const key of ['HOME','USER','LOGNAME','DISPLAY','WAYLAND_DISPLAY','XAUTHORITY','XDG_RUNTIME_DIR',
    'XDG_CURRENT_DESKTOP','DBUS_SESSION_BUS_ADDRESS','LANG','TMPDIR','SystemRoot','USERPROFILE','LOCALAPPDATA','TEMP']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  let app, args;
  if (process.platform === 'darwin') {
    app='/usr/bin/open'; args=[pageFile];
  } else if (process.platform === 'linux' && (env.DISPLAY || env.WAYLAND_DISPLAY)) {
    app='/usr/bin/xdg-open'; args=[pageFile]; env.PATH='/usr/local/bin:/usr/bin:/bin';
  } else if (process.platform === 'win32' && env.SystemRoot) {
    app=join(env.SystemRoot,'System32','rundll32.exe'); args=['url.dll,FileProtocolHandler',pathToFileURL(pageFile).href];
  } else return false;
  return spawnSync(app,args,{env,stdio:'ignore',timeout:6000,shell:false}).status === 0;
}

async function run([action = 'welcome', ...args]) {
  if (action === 'search' || action === 'get') {
    const { catalog } = await import('./catalog.mjs');
    const token = await skillToken();
    return catalog([action, ...args], token);
  }
  const force = action === 'connect' && args.includes('--new');
  const manual = action === 'connect' && args.includes('--no-open');
  if (force || manual) args = args.filter(a => a !== '--new' && a !== '--no-open');
  const zh = args[0] === '--lang' && args[1] === 'zh';
  if (!['welcome','connect','status'].includes(action) ||
      (args.length && !(args.length === 2 && args[0] === '--lang' && ['zh','en'].includes(args[1])))) {
    output({ok:false, usage:'refvideo.mjs welcome|connect|status [--lang zh|en] (connect: --new, --no-open), search|get --out <new-folder> ...'});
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
  const opened = await prepareBrowser(session.approval,zh,manual);
  output({ok:true, connected:false, pending:true, opened,
    expiresAt:Number(session.approval.slice(0,10)),
    next:opened ? (zh ? '请在浏览器确认连接，然后回到这里说「继续」。' : 'Approve in your browser, then reply “Continue” here.')
      : (zh ? '请在这台设备的浏览器里自行打开 ~/.refvideo/skill-connect.html，确认后回复「继续」。'
        : 'Open ~/.refvideo/skill-connect.html yourself in a browser on this device. After approval, reply “Continue”.') });
  return 0;
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await run(process.argv.slice(2)); }
  catch {
    output({ok:false,error:'unavailable',hint:'Check RefVideo connectivity and private session storage.'});
    process.exitCode = 1;
  }
}
