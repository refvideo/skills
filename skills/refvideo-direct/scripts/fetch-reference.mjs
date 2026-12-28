#!/usr/bin/env node
// Node 18.3+, ffmpeg and ffprobe. Only the first request may carry a credential.
import { spawnSync } from 'node:child_process';
import { createWriteStream, realpathSync } from 'node:fs';
import { link, lstat, mkdir, mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const usage = 'node fetch-reference.mjs --slug <reference> --out <new.mp4> [--ticket-stdin]';
const maxBytes = 256 * 1024 * 1024;
class DownloadError extends Error {}
class LoginRequired extends DownloadError {}
const fail = message => { throw new DownloadError(message); };

async function authorization(useTicket) {
  if (useTicket) {
    if (process.stdin.isTTY) fail('Pass the short study ticket on private stdin, never on the command line.');
    let input = '';
    process.stdin.setEncoding('utf8');
    for await (const part of process.stdin) {
      input += part;
      if (input.length > 512) fail('Invalid study ticket. Call get_ref again.');
    }
    const ticket = input.trim();
    if (!/^rv_study_[a-zA-Z0-9._-]+$/.test(ticket)) fail('Invalid study ticket. Call get_ref again.');
    return 'Bearer ' + ticket;
  }
  const key = await (await import('./refvideo.mjs')).skillToken();
  if (!key) throw new LoginRequired('Connect your RefVideo account with node scripts/refvideo.mjs connect and retry.');
  return 'Bearer ' + key;
}

function httpError(res, useTicket) {
  const retry = res.headers.get('retry-after') || '';
  const delay = /^\d{1,8}$/.test(retry) ? ' in ' + retry + ' seconds' : ' later';
  if (res.status === 401) throw new LoginRequired(useTicket
    ? 'HTTP 401. Study ticket expired or invalid. Call get_ref again for this reference.'
    : 'HTTP 401. Reconnect with node scripts/refvideo.mjs connect and retry.');
  const advice = {
    402: 'Pro access required. Check your membership or search_refs with access="free".',
    403: 'Access blocked. Check network access to RefVideo or contact support.',
    404: 'Study video unavailable. Check the slug or choose another reference.',
    429: 'Rate limit reached. Retry' + delay + '.',
  };
  fail('HTTP ' + res.status + '. ' + (advice[res.status] || 'Could not fetch the reference. Try again later.'));
}

async function requestVideo(slug, auth, useTicket) {
  const options = { redirect: 'manual', signal: AbortSignal.timeout(120000) };
  const url = 'https://refvideo.com/api/v1/refs/' + slug + '/video/direct.mp4';
  let response = await fetch(url, {...options, headers:{authorization:auth, 'x-refvideo-client':'skill'}});
  if ([301,302,303,307,308].includes(response.status)) {
    await response.body?.cancel();
    const location = response.headers.get('location');
    let target;
    try { target = new URL(location); } catch { fail('Invalid video redirect. Retry get_ref.'); }
    if (target.origin !== 'https://cdn.refvideo.com' || target.username || target.password ||
        !/^\/refs\/[a-zA-Z0-9_-]+\/playback\.mp4$/.test(target.pathname)) {
      fail('Unexpected video redirect. Retry get_ref.');
    }
    // Do not forward the MCP key or temporary ticket, even to our CDN.
    response = await fetch(target.href, options);
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    httpError(response, useTicket);
  }
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!response.body || (type && type !== 'video/mp4' && type !== 'application/octet-stream')) {
    await response.body?.cancel();
    fail('Expected an MP4 video. No output saved.');
  }
  return response.body;
}

function check(tool, args) {
  // Only pass the executable search path to the video tools. Never print raw process errors.
  const env = {PATH: process.env.PATH};
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  const result = spawnSync(tool, args, {env, timeout: 30000, stdio: ['ignore','pipe','ignore']});
  if (result.error?.code === 'ENOENT') fail('Install ffmpeg and ffprobe, then retry.');
  if (result.status !== 0) fail(tool + ' could not validate the MP4. No output saved.');
  return result.stdout;
}

function validate(file) {
  const input = ['-v','error','-protocol_whitelist','file','-f','mov','-i',file];
  const stream = check('ffprobe', [...input,'-select_streams','V:0','-show_entries','stream=codec_type','-of','csv=p=0']);
  if (stream.toString().trim() !== 'video') fail('No playable video stream. No output saved.');
  const frame = check('ffmpeg', ['-nostdin',...input,'-map','0:V:0','-frames:v','1','-vf','scale=2:2',
    '-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  if (frame.length !== 12) fail('Could not decode the first video frame. No output saved.');
}

async function download(slug, out, useTicket) {
  const dest = resolve(out);
  const folder = dirname(dest);
  // Fail before consuming a read whenever the file is already there, including dangling links.
  try { await lstat(dest); fail('Output exists. Choose a new .mp4 path.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const auth = await authorization(useTicket);
  await mkdir(folder, {recursive: true});
  const staging = await mkdtemp(join(folder, '.refvideo-'));
  const file = join(staging, 'study.mp4');
  try {
    const body = await requestVideo(slug, auth, useTicket);
    let seen = 0;
    const sizeLimit = new Transform({
      transform(chunk, encoding, next) {
        seen += chunk.length;
        next(seen > maxBytes ? new DownloadError('Study video exceeds 256 MiB. No output saved.') : null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(body), sizeLimit, createWriteStream(file, {flags:'wx', mode:0o600}));
    validate(file);
    // Atomic create on the same filesystem. rename() could overwrite a concurrent writer.
    await link(file, dest);
  } finally {
    await unlink(file).catch(() => {});
    await rmdir(staging).catch(() => {});
  }
}

export async function main(args = process.argv.slice(2)) {
  let v;
  try {
    ({values: v} = parseArgs({args, options: {
      slug:{type:'string'},out:{type:'string'},'ticket-stdin':{type:'boolean'},help:{type:'boolean',short:'h'},
    }}));
  } catch { console.error(usage); return 2; }
  if (v.help) { console.log(usage); return 0; }
  if (!v.slug || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(v.slug) || !/\.mp4$/i.test(v.out || '')) {
    console.error(usage); return 2;
  }
  try {
    await download(v.slug, v.out, v['ticket-stdin']);
    console.log('Reference saved. Verified video stream and decoded the first frame.');
    return 0;
  } catch (error) {
    if (error instanceof DownloadError) console.error(error.message);
    else if (error.code === 'EEXIST') console.error('Output exists. Choose a new .mp4 path.');
    else console.error('Download failed. Check network access, disk space and the output directory.');
    return error instanceof LoginRequired ? 3 : 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
