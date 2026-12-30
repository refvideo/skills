#!/usr/bin/env node
// Shared, dependency-free market client. Keep the two standalone packages in sync.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { constants, existsSync, realpathSync } from 'node:fs';
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const site = 'https://refvideo.com';
const folder = join(homedir(), '.refvideo');
const stateFile = join(folder, 'skill-session.json');
const pageFile = join(folder, 'skill-connect.html');
const clientId = 'refvideo-skill';
const scope = 'refs:read';
const authorizationEndpoint = site + '/oauth/authorize';
const tokenEndpoint = site + '/oauth/token';
const deviceEndpoint = site + '/oauth/device';
const validRefresh = /^rv_refresh_[a-zA-Z0-9_-]{43}$/;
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
      if (data.refreshToken !== undefined &&
          (data.approval !== null || !validRefresh.test(data.refreshToken) || !Number.isSafeInteger(data.expiresAt))) throw Error();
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
  return (await check(device, key)).connected ? device?.token ?? key : '';
}

async function check(session, key = session?.token || process.env.REFVIDEO_API_KEY?.trim(), renew = true) {
  if (renew && session?.refreshToken && session.expiresAt <= now() + 60) return refresh(session);
  // Keep the selected device identity even if it expires. Don't switch to a different account.
  if (!session && (!key || !validKey.test(key))) return {connected:false};
  const res = await fetch(site + (session ? '/api/skill/status' : '/mcp'), {
    headers: { authorization:'Bearer ' + key, 'x-refvideo-client':'skill' },
    credentials:'omit', redirect:'error', signal:AbortSignal.timeout(12000),
  });
  if (res.status === 401 && renew && session?.refreshToken) return refresh(session);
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
    await clearPage();
    await storeSession({ token: session.token, approval: null });
  }
  return { connected: true, isPro: status.isPro, via: session.refreshToken ? 'oauth' : 'device' };
}

const clearPage = () => storePrivate(pageFile, '<!doctype html><meta charset="utf-8"><title>RefVideo</title><p>RefVideo · Connected / 已连接</p>');

// Client secrets, authorization codes and tokens never pass through the OS opener.
async function available(device = false) {
  try {
    const res = await fetch(site + '/.well-known/oauth-authorization-server', {
      credentials:'omit', redirect:'error', signal:AbortSignal.timeout(5000),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data.issuer === site && data.token_endpoint === tokenEndpoint &&
      (device ? data.device_authorization_endpoint === deviceEndpoint : data.authorization_endpoint === authorizationEndpoint);
  } catch { return false; }
}

async function form(endpoint, fields) {
  const res = await fetch(endpoint, {
    method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:clientId, ...fields}), credentials:'omit',
    redirect:'error', signal:AbortSignal.timeout(12000),
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 429 && data?.error === 'slow_down') {
      return {error:'slow_down',retryAfter:Number(res.headers.get('retry-after')) || 0};
    }
    if ([400,401,403].includes(res.status) && typeof data?.error === 'string') return {error:data.error};
    throw Error('network');
  }
  return data;
}

function fromGrant(data) {
  if (data?.token_type?.toLowerCase() !== 'bearer' || !validToken.test(data.access_token) ||
      !validRefresh.test(data.refresh_token) || !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0) throw Error('grant');
  return {token:data.access_token, refreshToken:data.refresh_token, expiresAt:now()+data.expires_in, approval:null};
}

// The two installed Skills can refresh at the same time. Only one process may
// use the rotating refresh token. Followers reuse the newly written session.
async function refresh(session) {
  const lock = join(folder, 'refresh-' + createHash('sha256').update(session.token).digest('hex') + '.lock');
  for (let attempt = 0; attempt < 150; attempt++) {
    const current = await readSession();
    if (!current?.refreshToken || !session.id || current.id !== session.id) return {connected:false};
    if (current.token !== session.token) return check(Object.assign(session,current), current.token, false);
    let handle;
    try { handle = await open(lock,'wx',0o600); }
    catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const info = await lstat(lock).catch(() => null);
      if (info?.isFile() && privatePath(info) && Date.now() - info.mtimeMs > 60000) await unlink(lock).catch(()=>{});
      await delay(100);
      continue;
    }
    try {
      if ((await readSession())?.token !== session.token) continue;
      const data = await form(tokenEndpoint,{grant_type:'refresh_token', refresh_token:session.refreshToken});
      if (data.error === 'invalid_grant') return {connected:false};
      if ((await readSession())?.token !== session.token) return {connected:false};
      Object.assign(session,fromGrant(data));
      await storeSession(session);
      return check(session, session.token, false);
    } finally {
      await handle.close();
      await unlink(lock);
    }
  }
  throw Error('refresh');
}

async function acceptGrant(data, previous) {
  const session = { ...fromGrant(data), id:randomUUID() };
  const status = await check(session, session.token, false);
  if (!status.connected || (await readSession())?.token !== previous?.token) throw Error('session');
  if (previous?.approval) await clearPage();
  await storeSession(session);
  return {ok:true,...status};
}

const denied = () => ({ok:false, connected:false, error:'access_denied'});
const legacy = {fallback:true};
const timedOut = {fallback:true,manual:true};

// Fixed local copy only. Drop the one-use callback query from the visible URL
// and browser history before displaying anything. No subresource requests.
function resultPage(res,zh,status,connected=false,gift=false) {
  const nonce = randomBytes(16).toString('hex');
  const title = connected ? (zh ? '连接成功' : 'Connected') : (zh ? '未完成连接' : 'Not connected');
  let message = zh ? '请回到原对话重试。' : 'Return to your chat and try again.';
  if (connected) {
    message = zh ? '可以关闭此页面，回到原对话。' : 'You can close this page and return to your chat.';
    if (gift) message = (zh ? '7 天 Pro 已生效。' : 'Your 7 days of Pro are active. ') + message;
  } else if (status===200) message = zh ? '已取消授权，可以关闭此页面。' : 'Authorization cancelled. You can close this page.';
  res.writeHead(status, {
    'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store',
    'Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Connection:'close',
  });
  res.end(`<!doctype html><html lang="${zh?'zh-CN':'en'}"><meta charset="utf-8">
<script nonce="${nonce}">history.replaceState(null,'','/complete')</script>
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · RefVideo</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{display:grid;min-height:100vh;min-height:100dvh;place-items:center;margin:0;background:#f6f6f4;color:#151515;font:16px/1.6 system-ui,sans-serif}
main{width:min(440px,92vw);padding:clamp(22px,7vw,38px);border:1px solid #e2e2df;border-radius:20px;background:white}
b{letter-spacing:-.04em;font-size:19px}h1{font-size:26px;letter-spacing:-.03em;margin:32px 0 6px}p{margin:0;color:#525252}
span{display:inline-grid;place-content:center;margin-right:12px;border-radius:50%;width:32px;height:32px;background:#171717;color:white;font:20px system-ui}
</style><main><b>RefVideo <i>Skill</i></b><h1><span aria-hidden="true">${connected?'✓':'×'}</span>${title}</h1><p>${message}</p></main></html>`);
}

// Use only an ephemeral IPv4 loopback listener for this invocation. A wrong
// path, authority, state or duplicate parameter cannot consume the login.
async function browserLogin(zh, wait, previous) {
  if (!await available()) return legacy;
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const server = createServer({headersTimeout:5000,requestTimeout:10000});
  server.setTimeout(10000);
  try {
    server.listen(0, '127.0.0.1');
    await once(server,'listening');
  } catch { return legacy; }
  const host = '127.0.0.1:' + server.address().port;
  const redirect = 'http://' + host + '/callback';
  const request = new URL(authorizationEndpoint);
  request.search = new URLSearchParams({
    client_id:clientId, redirect_uri:redirect, scope, response_type:'code', state,
    code_challenge:createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method:'S256', lang:zh ? 'zh' : 'en', rv_callback_until:String(now()+wait-(wait>10?3:0)),
  });
  let timer;
  try {
    return await new Promise((resolve,reject) => {
      let used = false;
      server.on('error',reject);
      server.on('request', async (req,res) => {
        if (used || req.method !== 'GET' || req.headers.host !== host || !req.url.startsWith('/callback?')) {
          return resultPage(res,zh,400);
        }
        const params = new URLSearchParams(req.url.slice('/callback?'.length));
        const code = params.get('code');
        if (params.getAll('state').length !== 1 || params.get('state') !== state ||
            (params.has('iss') && (params.getAll('iss').length !== 1 || params.get('iss') !== site)) ||
            params.getAll('code').length + params.getAll('error').length !== 1 ||
            (params.has('code') && !/^[a-zA-Z0-9_-]{43,2048}$/.test(code))) return resultPage(res,zh,400);
        used = true;
        clearTimeout(timer);
        if (params.has('error')) {
          resultPage(res,zh,200);
          return resolve(denied());
        }
        try {
          const data = await form(tokenEndpoint,{
            grant_type:'authorization_code', redirect_uri:redirect, code, code_verifier:verifier,
          });
          const result = await acceptGrant(data,previous);
          resultPage(res,zh,200,true,data.welcome_active===true && result.isPro===true);
          resolve(result);
        } catch (err) {
          resultPage(res,zh,400);
          reject(err);
        }
      });
      if (!openBrowser(request.href)) { used=true; return resolve(timedOut); }
      timer = setTimeout(()=>{ used=true; resolve(timedOut); },wait*1000);
    });
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections?.();
  }
}

function hasDesktop() {
  if (process.env.SSH_CONNECTION || process.env.SSH_TTY) return false;
  return process.platform==='darwin' || (process.platform==='win32' && !!process.env.SystemRoot) ||
    (process.platform==='linux' && !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY));
}

// The short code is visible only to a person running this in a private
// terminal. Never put it in JSON, a URL, a browser command or the chat.
async function deviceLogin(zh,previous) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !process.stderr.isTTY ||
      process.env.CODEX_THREAD_ID || process.env.CLAUDECODE || process.env.CURSOR_AGENT) {
    return {ok:false, connected:false, error:'private_terminal_required',
      next:zh ? '请在本人的私有终端运行 node scripts/refvideo.mjs connect --device --lang zh，或使用宿主的原生 MCP 连接。'
        : 'Run node scripts/refvideo.mjs connect --device in your own private terminal or use your host’s native MCP connection.'};
  }
  if (!await available(true)) return timedOut;
  const grant = await form(deviceEndpoint,{scope});
  if (grant.verification_uri !== deviceEndpoint || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(grant.user_code) ||
      !/^[A-Za-z0-9_-]{43}$/.test(grant.device_code) ||
      !Number.isSafeInteger(grant.expires_in) || grant.expires_in <= 0 || grant.expires_in > 600) throw Error('grant');
  const until = now()+grant.expires_in;
  let interval = grant.interval ?? 5;
  if (!Number.isSafeInteger(interval) || interval < 1 || interval > 600) throw Error('grant');
  process.stderr.write((zh ? '请自行打开验证页并输入设备码，勿分享给他人或 AI。' :
    'Open the verification page and enter your code. Do not share it with anyone or paste it into chat.') +
    '\n' + deviceEndpoint + '\n' + grant.user_code + '\n');
  while (now()<until) {
    await delay(Math.min(until-now(),interval)*1000);
    if (now()>=until) break;
    const data = await form(tokenEndpoint,{
      grant_type:'urn:ietf:params:oauth:grant-type:device_code', device_code:grant.device_code,
    });
    if (!data.error) return acceptGrant(data,previous);
    if (data.error === 'access_denied') return denied();
    if (data.error === 'expired_token') break;
    if (data.error === 'slow_down') interval=Math.max(interval+5,data.retryAfter || 0);
    else if (data.error !== 'authorization_pending') throw Error('grant');
  }
  return {ok:false,connected:false,error:'expired_token'};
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
  return !manual && hasDesktop() && openBrowser(pageFile);
}

function openBrowser(target) {
  // No shell, user-supplied command, API keys or inherited debug hooks.
  const env = {};
  for (const key of ['HOME','USER','LOGNAME','DISPLAY','WAYLAND_DISPLAY','XAUTHORITY','XDG_RUNTIME_DIR',
    'XDG_CURRENT_DESKTOP','DBUS_SESSION_BUS_ADDRESS','LANG','TMPDIR','SystemRoot','USERPROFILE','LOCALAPPDATA','TEMP']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  let app, args;
  if (process.platform === 'darwin') {
    app='/usr/bin/open'; args=[target];
  } else if (process.platform === 'linux' && (env.DISPLAY || env.WAYLAND_DISPLAY)) {
    app='/usr/bin/xdg-open'; args=[target]; env.PATH='/usr/local/bin:/usr/bin:/bin';
  } else if (process.platform === 'win32' && env.SystemRoot) {
    app=join(env.SystemRoot,'System32','rundll32.exe'); args=['url.dll,FileProtocolHandler',target === pageFile ? pathToFileURL(pageFile).href : target];
  } else return false;
  return spawnSync(app,args,{env,stdio:'ignore',timeout:6000,shell:false}).status === 0;
}

async function run([action = 'welcome', ...args]) {
  if (action === 'search' || action === 'get' || action === 'use-cases') {
    const { catalog } = await import('./catalog.mjs');
    const token = await skillToken();
    return catalog([action, ...args], token);
  }
  const force = action === 'connect' && args.includes('--new');
  const manual = action === 'connect' && args.includes('--no-open');
  const device = action === 'connect' && args.includes('--device');
  const waitIndex = action === 'connect' ? args.indexOf('--wait') : -1;
  const wait = waitIndex < 0 ? 120 : Number(args.splice(waitIndex,2)[1]);
  if (force || manual || device) args = args.filter(a => !['--new','--no-open','--device'].includes(a));
  const zh = args[0] === '--lang' && args[1] === 'zh';
  if (!['welcome','connect','status'].includes(action) || (device && manual) || !Number.isInteger(wait) || wait < 1 || wait > 600 ||
      (args.length && !(args.length === 2 && args[0] === '--lang' && ['zh','en'].includes(args[1])))) {
    output({ok:false, usage:'refvideo.mjs welcome|connect|status|use-cases [--lang zh|en] (connect: --new, --wait <1..600 seconds>, --device | --no-open), search|get --out <new-folder> ...'});
    return 2;
  }
  if (action === 'welcome') {
    output({ok:true, site, message:zh
      ? '你想做什么样的视频？可以发产品链接、截图或参考片，也可以先看看几种风格。在线找参考时需要登录 RefVideo。'
      : 'What video would you like to make? Share a product link, screenshots or a reference video, or explore a few styles. Sign in to search RefVideo online.',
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
  let noOpen = manual;
  const remote = device || !hasDesktop();
  if (!manual && (remote || !pending || force)) {
    const result = remote ? await deviceLogin(zh,session) : await browserLogin(zh,wait,session);
    if (!result.fallback) {
      output(result);
      return result.ok ? 0 : 3;
    }
    noOpen = !!result.manual;
    // Another process may have completed sign-in while this one was waiting.
    if ((await readSession())?.token !== session?.token) throw Error('session');
  }
  if (!pending || force || Number(session.approval.slice(0,10)) <= now()) session = await start();
  const opened = await prepareBrowser(session.approval,zh,noOpen);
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
