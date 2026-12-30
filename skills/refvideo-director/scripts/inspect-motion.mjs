#!/usr/bin/env node
/**
 * RefVideo Direct — Zero-Dependency Adaptive Motion & Seam Inspector (Node.js >= 18 + ffmpeg)
 * Zero npm packages, zero Python required. Runs standalone locally or via curl.
 *
 * Duration-Aware Hybrid Mode (`--mode auto`, default):
 *   - duration <= 16.5s (90%+ of RefVideo refs):
 *       Full-coverage 10fps 5x5 timestamped contact sheets (zero blind gaps, ~450-550 KB total)
 *       + 20fps 6x6 active-block motion telemetry (smooth_ratio, dead_frame_pct, seam list).
 *   - duration > 16.5s (long launch/promo videos):
 *       1 compact macro overview + Adaptive 10fps Seam-Centered Burst Sheets
 *       (1 ROW = 1 detected transition seam, capped <= 5 total images) + telemetry.
 *
 * Usage:
 *   node inspect-motion.mjs <video.mp4> --out <dir> [--mode auto|full|seams]
 */

import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function parseArgs(argv) {
  const args = { video: null, out: null, mode: 'auto' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && argv[i + 1]) {
      args.out = argv[++i];
    } else if (a === '--mode' && argv[i + 1]) {
      args.mode = argv[++i];
    } else if (a === '-h' || a === '--help') {
      console.log('Usage: node inspect-motion.mjs <video.mp4> --out <dir> [--mode auto|full|seams]');
      process.exit(0);
    } else if (!a.startsWith('-') && !args.video) {
      args.video = a;
    }
  }
  if (!args.video || !args.out || !['auto', 'full', 'seams'].includes(args.mode)) {
    console.error('Usage: node inspect-motion.mjs <video.mp4> --out <dir> [--mode auto|full|seams]');
    process.exit(1);
  }
  return args;
}

function roundN(v, digits = 3) {
  const m = 10 ** digits;
  return Math.round(v * m) / m;
}

function probeVideo(videoPath) {
  const out = execFileSync(
    'ffprobe',
    [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,r_frame_rate,nb_frames,duration',
      '-show_entries', 'format=duration',
      '-of', 'json',
      videoPath,
    ],
    { encoding: 'utf8' }
  );
  const data = JSON.parse(out);
  const st = data.streams[0];
  const dur = Number(st.duration || (data.format && data.format.duration) || 0);
  const [numStr, denStr = '1'] = String(st.r_frame_rate || '30/1').split('/');
  const fps = Number(numStr) / Math.max(1, Number(denStr));
  return {
    width: Number(st.width),
    height: Number(st.height),
    fps: roundN(fps, 3),
    duration: roundN(dur, 3),
  };
}

function extractMotionCurve(videoPath, sampleFps = 20, w = 96, h = 54, grid = 6) {
  const raw = execFileSync(
    'ffmpeg',
    [
      '-v', 'error',
      '-i', videoPath,
      '-vf', `fps=${sampleFps},scale=${w}:${h}:flags=area,format=gray`,
      '-f', 'rawvideo',
      'pipe:1',
    ],
    { maxBuffer: 128 * 1024 * 1024 }
  );

  const frameSize = w * h;
  const nFrames = Math.floor(raw.length / frameSize);
  if (nFrames < 2) return [];

  const bw = Math.floor(w / grid);
  const bh = Math.floor(h / grid);
  const cellIndices = [];
  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const idxs = new Int32Array(bw * bh);
      let k = 0;
      for (let y = gy * bh; y < (gy + 1) * bh; y++) {
        const rowOff = y * w;
        for (let x = gx * bw; x < (gx + 1) * bw; x++) {
          idxs[k++] = rowOff + x;
        }
      }
      cellIndices.push(idxs);
    }
  }

  let prevSum = 0;
  for (let p = 0; p < frameSize; p++) prevSum += raw[p];
  let prevMean = prevSum / frameSize;

  const diffs = new Uint8Array(frameSize);
  const cellMads = new Float64Array(cellIndices.length);
  const curve = [];

  for (let i = 1; i < nFrames; i++) {
    const off0 = (i - 1) * frameSize;
    const off1 = i * frameSize;
    let diffSum = 0;
    let curSum = 0;
    for (let p = 0; p < frameSize; p++) {
      const b = raw[off1 + p];
      const d = Math.abs(raw[off0 + p] - b);
      diffs[p] = d;
      diffSum += d;
      curSum += b;
    }
    const fullMad = diffSum / frameSize;
    const curMean = curSum / frameSize;
    const lumaDelta = Math.abs(curMean - prevMean);
    prevMean = curMean;

    for (let c = 0; c < cellIndices.length; c++) {
      const idxs = cellIndices[c];
      let s = 0;
      for (let j = 0; j < idxs.length; j++) s += diffs[idxs[j]];
      cellMads[c] = s / idxs.length;
    }

    // Extract top-3 active grid cells
    let m1 = -1, m2 = -1, m3 = -1;
    for (let c = 0; c < cellMads.length; c++) {
      const v = cellMads[c];
      if (v >= m1) { m3 = m2; m2 = m1; m1 = v; }
      else if (v >= m2) { m3 = m2; m2 = v; }
      else if (v > m3) { m3 = v; }
    }
    const top3Mad = (m1 + m2 + m3) / 3.0;

    curve.push({
      t: roundN(i / sampleFps, 3),
      full_mad: roundN(fullMad, 3),
      active_block_mad: roundN(top3Mad, 3),
      max_block_mad: roundN(m1, 3),
      luma_delta: roundN(lumaDelta, 3),
    });
  }
  return curve;
}

function detectSeamsAndHolds(curve, duration, sampleFps = 20) {
  if (!curve.length) return { seams: [], deadHolds: [], stats: {} };

  const act = curve.map((c) => c.active_block_mad);
  const sig = curve.map((c) => c.active_block_mad + 0.8 * c.full_mad + 0.8 * c.luma_delta);
  const sortedAct = [...act].sort((a, b) => a - b);
  const sortedSig = [...sig].sort((a, b) => a - b);
  const n = sortedAct.length;

  const p25 = sortedSig[Math.floor(n * 0.25)];
  const p50 = sortedSig[Math.floor(n * 0.50)];
  const p75 = sortedSig[Math.floor(n * 0.75)];
  const p90 = sortedSig[Math.floor(n * 0.90)];
  const actP50 = sortedAct[Math.floor(n * 0.50)];
  const actP90 = sortedAct[Math.floor(n * 0.90)];

  let peakThresh = Math.max(5.0, p50 + 0.50 * (p90 - p50), p75 * 1.10);
  if (p50 > 14.0) peakThresh = Math.max(16.0, p50 * 1.20);

  const winHalf = Math.max(4, Math.floor(1.0 * sampleFps));
  const prom = new Array(sig.length);
  for (let i = 0; i < sig.length; i++) {
    const lo = Math.max(0, i - winHalf);
    const hi = Math.min(sig.length, i + winHalf + 1);
    const loc = sig.slice(lo, hi).sort((a, b) => a - b);
    const locMed = loc[Math.floor(loc.length / 2)];
    prom[i] = Math.max(0.0, sig[i] - locMed * 0.60);
  }

  const candidates = [];
  for (let i = 0; i < curve.length; i++) {
    const rawV = sig[i];
    const isLocalMax =
      rawV >= (i > 0 ? sig[i - 1] : 0) &&
      rawV >= (i + 1 < sig.length ? sig[i + 1] : 0);
    const prevV = i > 0 ? sig[i - 1] : 0;
    const jumpRatio = (rawV + 1.0) / (prevV + 1.0);
    if (
      isLocalMax &&
      ((rawV >= Math.max(5.0, p25 * 1.35) && prom[i] >= Math.max(3.5, p50 * 0.30)) ||
        rawV >= peakThresh ||
        (rawV >= 7.0 && jumpRatio >= 2.5))
    ) {
      const score = prom[i] * (1.0 + 0.15 * Math.log1p(rawV));
      candidates.push({ idx: i, score, rawV });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const nmsGap = Math.floor(0.40 * sampleFps);
  const nmsIdxs = [];
  for (const cand of candidates) {
    if (nmsIdxs.every((s) => Math.abs(cand.idx - s) >= nmsGap)) {
      nmsIdxs.push(cand.idx);
    }
  }
  nmsIdxs.sort((a, b) => a - b);

  const maxSeams = Math.min(20, Math.max(12, Math.round(duration * 1.25)));
  let selectedIdxs = nmsIdxs;
  if (nmsIdxs.length > maxSeams) {
    const scoreMap = new Map(candidates.map((c) => [c.idx, c.score]));
    const nBuckets = Math.max(8, Math.min(14, Math.round(duration / 1.1)));
    const bucketLen = Math.max(1, curve.length / nBuckets);
    const chosen = new Set();
    for (let b = 0; b < nBuckets; b++) {
      const bLo = b * bucketLen;
      const bHi = (b + 1) * bucketLen;
      const inB = nmsIdxs.filter((i) => i >= bLo && i < bHi);
      if (inB.length) {
        let best = inB[0];
        for (const i of inB) {
          if ((scoreMap.get(i) || 0) > (scoreMap.get(best) || 0)) best = i;
        }
        chosen.add(best);
      }
    }
    const byScore = [...nmsIdxs].sort((a, b) => (scoreMap.get(b) || 0) - (scoreMap.get(a) || 0));
    for (const i of byScore) {
      if (chosen.size >= maxSeams) break;
      chosen.add(i);
    }
    selectedIdxs = [...chosen].sort((a, b) => a - b);
  }

  const seams = selectedIdxs.map((idx, pos) => {
    const peakVal = act[idx];
    const envFloor = Math.max(2.5, peakVal * 0.28);
    let l = idx;
    const maxL = Math.floor(0.45 * sampleFps);
    while (l > 0 && act[l - 1] >= envFloor && idx - l < maxL) l--;
    let r = idx;
    const maxR = Math.floor(0.55 * sampleFps);
    while (r + 1 < act.length && act[r + 1] >= envFloor && r - idx < maxR) r++;

    const envMs = Math.round(((r - l + 1) / sampleFps) * 1000);
    const nbrs = [idx - 2, idx - 1, idx + 1, idx + 2]
      .filter((j) => j >= 0 && j < act.length)
      .map((j) => act[j]);
    const meanNbr = nbrs.reduce((a, b) => a + b, 0) / Math.max(1, nbrs.length);
    const sharpness = roundN(peakVal / Math.max(0.5, meanNbr), 2);

    let kind = 'smooth-transition';
    if (sharpness >= 2.8 && envMs <= 120) kind = 'snap-cut';
    else if (envMs >= 550) kind = 'sustained-motion';

    return {
      id: pos + 1,
      t_peak: curve[idx].t,
      t_start: Math.max(0.0, roundN(curve[l].t - 0.10, 2)),
      t_end: Math.min(duration, roundN(curve[r].t + 0.15, 2)),
      envelope_ms: envMs,
      peak_active_mad: roundN(peakVal, 2),
      peak_full_mad: curve[idx].full_mad,
      luma_delta: curve[idx].luma_delta,
      sharpness,
      kind,
    };
  });

  const deadHolds = [];
  let runStart = null;
  for (let i = 0; i < curve.length; i++) {
    const isDead = curve[i].active_block_mad < 0.75 && curve[i].max_block_mad < 1.8;
    if (isDead && runStart === null) {
      runStart = i;
    } else if (!isDead && runStart !== null) {
      const durS = (i - runStart) / sampleFps;
      if (durS >= 0.35) {
        deadHolds.push({
          t_start: curve[runStart].t,
          t_end: curve[i - 1].t,
          duration_s: roundN(durS, 2),
        });
      }
      runStart = null;
    }
  }
  if (runStart !== null) {
    const durS = (curve.length - runStart) / sampleFps;
    if (durS >= 0.35) {
      deadHolds.push({
        t_start: curve[runStart].t,
        t_end: curve[curve.length - 1].t,
        duration_s: roundN(durS, 2),
      });
    }
  }

  const totalDead = curve.filter((c) => c.active_block_mad < 0.75 && c.max_block_mad < 1.8).length;
  const smoothCount = seams.filter((s) => s.kind !== 'snap-cut').length;
  const snapCount = seams.length - smoothCount;
  const stats = {
    duration_s: duration,
    sample_fps: sampleFps,
    median_active_mad: roundN(actP50, 2),
    p90_active_mad: roundN(actP90, 2),
    dead_frame_pct: roundN((100.0 * totalDead) / Math.max(1, curve.length), 1),
    dead_holds_gt_350ms: deadHolds.length,
    longest_dead_hold_s: deadHolds.reduce((m, h) => Math.max(m, h.duration_s), 0.0),
    seam_count: seams.length,
    smooth_seam_count: smoothCount,
    snap_cut_count: snapCount,
    smooth_ratio: roundN(smoothCount / Math.max(1, seams.length), 2),
  };
  return { seams, deadHolds, stats };
}

function tsExprForStart(startSec) {
  const s = startSec.toFixed(3);
  return `%{eif\\:trunc(round((t+${s})*10)/10)\\:d\\:2}.%{eif\\:mod(round((t+${s})*10),10)\\:d}s`;
}

function renderFull10fpsSheets(videoPath, outDir, duration, width, height, fps = 10) {
  const chunkS = 25.0 / fps; // 2.5s per 5x5 sheet
  const nSheets = Math.max(1, Math.ceil(duration / chunkS));
  const tileW = width >= height ? 224 : 184;
  const sheets = [];

  for (let idx = 0; idx < nSheets; idx++) {
    const st = roundN(idx * chunkS, 3);
    const endT = Math.min(duration, roundN(st + chunkS, 3));
    if (endT - st < 0.08) continue;
    const outPath = path.join(outDir, `full_${fps}fps_${String(idx + 1).padStart(2, '0')}.jpg`);
    const vf =
      `fps=${fps},` +
      `scale=${tileW}:-2:flags=lanczos,` +
      `drawtext=text='${tsExprForStart(st)}':x=4:y=4:fontsize=12:fontcolor=white:box=1:boxcolor=black@0.78:boxborderw=2,` +
      `tile=5x5:margin=2:padding=2:color=0x111111`;

    execFileSync('ffmpeg', [
      '-v', 'error', '-y',
      '-ss', st.toFixed(3),
      '-t', chunkS.toFixed(3),
      '-i', videoPath,
      '-vf', vf,
      '-frames:v', '1',
      '-q:v', '5',
      outPath,
    ]);
    sheets.push({
      path: outPath,
      window: `${st.toFixed(1)}s..${endT.toFixed(1)}s`,
      bytes: fs.statSync(outPath).size,
    });
  }
  return sheets;
}

function renderMacroOverview(videoPath, outPath, duration, width, height) {
  const fps = duration <= 35.0 ? 1.0 : 0.5;
  const nFrames = Math.max(1, Math.ceil(duration * fps));
  const cols = 5;
  const rows = Math.max(1, Math.ceil(nFrames / cols));
  const tileW = width >= height ? 280 : 220;
  const vf =
    `fps=${fps},` +
    `scale=${tileW}:-2:flags=lanczos,` +
    `drawtext=text='%{pts\\:hms}':x=6:y=6:fontsize=14:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=3,` +
    `tile=${cols}x${rows}:margin=2:padding=2:color=0x111111`;
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-i', videoPath,
    '-vf', vf,
    '-frames:v', '1',
    '-q:v', '4',
    outPath,
  ]);
  return { path: outPath, fps, grid: `${cols}x${rows}`, bytes: fs.statSync(outPath).size };
}

function renderSeamBurstSheets(videoPath, seams, outDir, duration, width, height, burstFps = 10, framesPerSeam = 7, rowsPerSheet = 5) {
  if (!seams.length) return [];
  const tileW = width >= height ? 224 : 184;
  let tileH = Math.round((tileW * height) / width);
  if (tileH % 2 === 1) tileH += 1;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'refvideo-seams-'));
  const sheets = [];
  try {
    const rowImgs = [];
    for (const seam of seams) {
      const halfSpan = ((framesPerSeam - 1) / 2.0) / burstFps;
      let startT = Math.max(0.0, seam.t_peak - halfSpan);
      if (startT + framesPerSeam / burstFps > duration) {
        startT = Math.max(0.0, duration - framesPerSeam / burstFps);
      }
      const rowPath = path.join(tmpDir, `row_${String(seam.id).padStart(2, '0')}.png`);
      const tag = `S${String(seam.id).padStart(2, '0')}`;
      const vf =
        `fps=${burstFps},` +
        `scale=${tileW}:${tileH}:flags=lanczos,` +
        `drawtext=text='${tag} ${tsExprForStart(startT)}':x=5:y=5:fontsize=13:fontcolor=white:box=1:boxcolor=black@0.78:boxborderw=2,` +
        `tile=${framesPerSeam}x1:margin=2:padding=2:color=0x161618`;
      execFileSync('ffmpeg', [
        '-v', 'error', '-y',
        '-ss', startT.toFixed(3),
        '-i', videoPath,
        '-frames:v', String(framesPerSeam),
        '-vf', vf,
        '-frames:v', '1',
        rowPath,
      ]);
      rowImgs.push({ id: seam.id, rowPath });
    }

    for (let chunkIdx = 0; chunkIdx < rowImgs.length; chunkIdx += rowsPerSheet) {
      const chunk = rowImgs.slice(chunkIdx, chunkIdx + rowsPerSheet);
      const sheetNum = Math.floor(chunkIdx / rowsPerSheet) + 1;
      const outPath = path.join(outDir, `seams_10fps_${String(sheetNum).padStart(2, '0')}.jpg`);
      if (chunk.length === 1) {
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', chunk[0].rowPath, '-q:v', '5', outPath]);
      } else {
        const ffArgs = ['-v', 'error', '-y'];
        for (const item of chunk) ffArgs.push('-i', item.rowPath);
        ffArgs.push('-filter_complex', `vstack=inputs=${chunk.length}`, '-q:v', '5', outPath);
        execFileSync('ffmpeg', ffArgs);
      }
      sheets.push({
        path: outPath,
        seams: chunk.map((c) => c.id),
        bytes: fs.statSync(outPath).size,
      });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return sheets;
}

// Audio time is relative to the first picture. Keep the two channels separate
// for transient detection so opposite-phase stereo cannot disappear in a downmix.
const HZ = 12000;
const HOP = HZ / 100;
const db = x => roundN(20 * Math.log10(Math.max(x, 1e-6)), 2);

function pulseGrid(events, duration) {
  const none = { bpm: null, beat_confidence: 0, beats: [] };
  if (events.length < 5 || duration < 2) return none;
  // Score periodicity of measured attacks at 10 ms resolution. Require
  // repeated support across the clip. Never extrapolate through quiet passages.
  const a = new Float32Array(Math.ceil(duration * 100) + 6);
  for (const { t, strength } of events) {
    for (let k = -2; k <= 2; k++) {
      const i = Math.round(t * 100) + k;
      if (i >= 0) a[i] = Math.sqrt(strength) * (1 - Math.abs(k) / 3);
    }
  }
  let norm = 0;
  for (const x of a) norm += x * x;
  let best = 0, lag = 0;
  for (let j = 30; j <= 100; j++) {
    let corr = 0;
    for (let i = j; i < a.length; i++) corr += a[i] * a[i - j];
    const score = corr / (norm || 1);
    if (score > best) { best = score; lag = j; }
  }
  if (best < 0.32) return { ...none, beat_confidence: roundN(best) };
  // Follow local maxima to accommodate drift. Keep only supported beats.
  const period = lag / 100;
  const hits = [];
  for (const e of events) {
    const last = hits.at(-1);
    if (!last) { hits.push(e); continue; }
    const dt = e.t - last.t;
    if (dt < period * 0.7) {
      if (hits.length === 1 && e.strength > last.strength) hits[0] = e;
      continue;
    }
    if (Math.abs(dt / period - Math.round(dt / period)) <= 0.13 || dt > 2.5 * period) hits.push(e);
  }
  const gaps = hits.slice(1).map((e,i) => e.t - hits[i].t).filter(x => Math.abs(x / period - 1) <= 0.13);
  if (gaps.length < 4 || gaps.length * period < duration * 0.42) return none;
  const bpm = roundN(60 * gaps.length / gaps.reduce((n, x) => n + x, 0), 1);
  return { bpm, beat_confidence: roundN(best), beats: hits.map(e => e.t) };
}

export function analyzePcm(pcm, offset = 0) {
  const frames = Math.floor(pcm.length / 4);
  if (!frames) throw new Error('Audio decoded to zero samples');
  const levels = [], novelty = [], silences = [], energy_curve = [];
  let peak = 0, prev = 0, quiet = null, recent = 0;
  const at = i => roundN(offset + i / 100);
  for (let start = 0; start < frames; start += HOP) {
    let power = 0, high = 0;
    const end = Math.min(frames, start + HOP);
    for (let k = start * 4; k < end * 4; k += 2) {
      const x = pcm.readInt16LE(k) / 32768;
      power += x*x;
      peak = Math.max(peak, Math.abs(x));
      if (k >= 4) high += (x - pcm.readInt16LE(k-4) / 32768) ** 2;
    }
    const count = (end - start) * 2;
    const rms = Math.sqrt(power / count);
    const activity = rms + Math.sqrt(high / count);
    novelty.push(Math.max(0, activity - prev));
    prev = activity;
    const i = levels.length;
    levels.push(rms);
    recent += power;
    if (i % 10 === 9 || end === frames) {
      energy_curve.push({ t: at(i - i % 10), dbfs: db(Math.sqrt(recent / (2 * (end - (i - i%10) * HOP)))) });
      recent = 0;
    }
    if (rms < 0.001 && quiet === null) quiet = i;
    if (quiet !== null && (rms >= 0.001 || end === frames)) {
      const stop = rms >= 0.001 ? i : i + 1;
      if (stop - quiet >= 25) silences.push([at(quiet), at(stop)]);
      quiet = null;
    }
  }
  const events = [];
  let max = 0;
  for (const x of novelty) max = Math.max(max, x);
  for (let i = 0; i < novelty.length; i++) {
    const x = novelty[i];
    if (x < Math.max(0.002, max * 0.05) || x < (novelty[i-1] || 0) || x <= (novelty[i+1] || 0)) continue;
    const local = novelty.slice(Math.max(0,i-12),i+13);
    if (x < 2.5 * local.reduce((s,v) => s+v,0) / local.length) continue;
    const e = { t: i / 100, strength: roundN(x / max) };
    if (events.length && e.t - events.at(-1).t < 0.075) {
      if (e.strength > events.at(-1).strength) events[events.length-1] = e;
    } else events.push(e);
  }
  const duration = roundN(frames / HZ);
  const grid = pulseGrid(events, duration);
  return { duration, offset_s: offset, silent: peak === 0, analysis_peak_dbfs: db(peak),
    tail_dbfs: db(levels.at(-1)), ...grid, beats: grid.beats.map(t => roundN(t+offset)),
    onsets: events.map(e => ({ ...e, t: roundN(e.t+offset) })), energy_curve, silences };
}

export function inspectAudio(file) {
  const probe = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_entries',
    'stream=codec_type,start_time,duration:format=duration','-of','json',file], { encoding: 'utf8' }));
  const video = probe.streams.find(s => s.codec_type === 'video');
  const audio = probe.streams.find(s => s.codec_type === 'audio');
  const base = { has_audio: !!audio, video_duration_s: Number(video?.duration || probe.format?.duration) || null,
    bpm: null, beat_confidence: 0, beats: [], onsets: [], silences: [], energy_curve: [] };
  if (!audio) return base;
  const offset = video ? roundN((Number(audio.start_time)||0) - (Number(video.start_time)||0)) : 0;
  // Meter at native rate before converting the analysis copy to signed 16-bit stereo.
  const proc = spawnSync('ffmpeg', ['-hide_banner','-nostats','-nostdin','-xerror','-i',file,
    '-map','0:a:0','-af','ebur128=peak=true:framelog=verbose','-ac','2','-ar',String(HZ),
    '-f','s16le','pipe:1'], { maxBuffer: 128 * 1024 * 1024 });
  if (proc.error) throw proc.error;
  if (proc.status !== 0) throw new Error(proc.stderr.toString().slice(-500) || 'Audio decode failed');
  const log = proc.stderr.toString().split('Summary:').at(-1);
  const meter = re => { const value = re.exec(log); return value ? Number(value[1]) : null; };
  const true_peak_dbtp = meter(/Peak:\s*([+-]?[0-9.]+)\s*dB/i);
  const features = analyzePcm(proc.stdout, offset);
  // Very quiet or high-frequency signals can vanish in a low-rate analysis copy.
  const silent = features.silent && true_peak_dbtp == null && /Peak:\s*-inf/i.test(log);
  return { ...base, ...features, silent, true_peak_dbtp,
    loudness_lufs: silent ? null : meter(/\bI:\s*(-?[0-9.]+)\s*LUFS/i) };
}

export function alignAudio(profile, times) {
  const onsetTimes = profile.onsets.map(e => e.t);
  function delta(list, t) {
    if (!list.length) return null;
    let lo = 0, hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid] < t) lo = mid + 1; else hi = mid;
    }
    const near = lo && (lo === list.length || t - list[lo-1] < list[lo] - t) ? list[lo-1] : list[lo];
    return Math.round((near - t) * 1000);
  }
  return times.map(t => ({ t, beat_delta_ms: delta(profile.beats, t), onset_delta_ms: delta(onsetTimes, t) }));
}

// Full-width tracks share a single time origin. The strip covers eight equal
// windows so a motion spike or silence can be traced back to its picture.
function rhythmOverview(file, out, duration, curve, seams, audio) {
  const W = 1440, H = 460, x0 = 128, span = 1280;
  const pixels = Buffer.alloc(W * H * 3);
  const x = t => x0 + Math.round(t * span / duration);
  function rect(left, top, w, h, rgb) {
    for (let y = top; y < top+h; y++) for (let i = left; i < left+w; i++)
      pixels.writeUIntBE(rgb, (y * W + i) * 3, 3);
  }
  rect(0,0,W,H,0x111924);
  const labels = [];
  const label = (s,left,top) => labels.push(`drawtext=text='${s}':x=${left}:y=${top}:fontsize=16:fontcolor=white`);
  label('FRAMES', 20, 62);
  for (let i=0; i<=8; i++) {
    const t = i * duration / 8;
    rect(x(t),145,1,300,0x344255);
    label(t.toFixed(2)+'s',x(t)-24,115);
  }
  for (const [s,y] of [['MOTION',162],['CUTS',215],['ENERGY',264],['ATTACKS',322],['BEATS',363],['QUIET',410]]) label(s,20,y);
  const bar = (t,y,h,color,w=2) => {
    if (t >= 0 && t <= duration) rect(x(t),y-h,w,h,color);
  };
  const maxMotion = curve.reduce((n,r)=>Math.max(n,r.active_block_mad),1);
  for (const p of curve) bar(p.t,200,Math.ceil(52*p.active_block_mad/maxMotion),0x65cace,Math.max(1,Math.min(10,Math.ceil(span/(duration*20)))));
  for (const s of seams) bar(s.t_peak,236,24,0xf5c766);
  for (const e of audio.energy_curve) bar(e.t,300,Math.round(52*Math.max(0,1+e.dbfs/60)),0x8da7ff,Math.max(1,Math.min(15,Math.ceil(span/(duration*10)))));
  for (const e of audio.onsets) bar(e.t,346,Math.ceil(e.strength*31),0xffa694);
  for (const t of audio.beats) bar(t,388,24,0xb8e994);
  for (const [a,b] of audio.silences) {
    const l = x(Math.max(a,0)), r = x(Math.min(b,duration));
    if (r > l) rect(l,411,r-l,12,0x72859c);
  }
  if (!audio.has_audio || audio.silent || audio.error) label(audio.error ? 'AUDIO UNAVAILABLE' : audio.silent ? 'SILENT' : 'NO AUDIO',143,262);
  else if (!audio.beats.length) label('No reliable pulse',143,361);
  const filter = `[1:v:0]setpts=PTS-STARTPTS,fps=8/${duration},scale=158:88:force_original_aspect_ratio=decrease,pad=160:90:(ow-iw)/2:(oh-ih)/2,tile=8x1[strip];[0:v][strip]overlay=128:14:shortest=1,${labels.join(',')}[img]`;
  execFileSync('ffmpeg',['-y','-v','error','-f','rawvideo','-pix_fmt','rgb24','-s',W+'x'+H,'-i','pipe:0','-i',file,
    '-filter_complex',filter,'-map','[img]','-frames:v','1','-update','1',out],{input:pixels});
  if (!fs.existsSync(out) || !fs.statSync(out).size) throw new Error('Rhythm overview not produced');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(args.out, { recursive: true });

  const meta = probeVideo(args.video);
  const curve = extractMotionCurve(args.video, 20);
  const { seams, deadHolds, stats } = detectSeamsAndHolds(curve, meta.duration, 20);

  const resolvedMode = args.mode === 'auto' ? (meta.duration <= 16.5 ? 'full' : 'seams') : args.mode;
  const artifacts = { mode: resolvedMode };

  if (resolvedMode === 'full') {
    artifacts.full_sheets = renderFull10fpsSheets(args.video, args.out, meta.duration, meta.width, meta.height, 10);
  } else {
    artifacts.macro = renderMacroOverview(args.video, path.join(args.out, 'macro_overview.jpg'), meta.duration, meta.width, meta.height);
    artifacts.seam_sheets = renderSeamBurstSheets(args.video, seams, args.out, meta.duration, meta.width, meta.height);
  }

  const profilePath = path.join(args.out, 'audio_profile.json');
  const overviewPath = path.join(args.out, 'rhythm_overview.png');
  fs.rmSync(overviewPath, { force: true });
  let sound;
  try {
    sound = inspectAudio(args.video);
  } catch (err) {
    sound = { has_audio: null, error: err.message, onsets: [], beats: [], energy_curve: [], silences: [] };
    console.warn('Audio inspection failed:', err.message);
    process.exitCode = 2;
  }
  sound.seam_alignment = alignAudio(sound, seams.map(s => s.t_peak));
  fs.writeFileSync(profilePath, JSON.stringify(sound, null, 2));
  artifacts.audio_profile = profilePath;
  try {
    rhythmOverview(args.video, overviewPath, meta.duration, curve, seams, sound);
    artifacts.rhythm_overview = overviewPath;
  } catch (err) {
    console.warn('Rhythm image unavailable. Review audio_profile.json instead:', err.message);
  }
  console.log(`Audio: ${sound.error ? 'unknown' : !sound.has_audio ? 'absent' : sound.silent ? 'silent' : sound.bpm ? sound.bpm + ' BPM estimate' : 'no stable beat'} | ${profilePath}`);

  const report = {
    video: args.video,
    meta,
    stats,
    seams,
    dead_holds: deadHolds,
    artifacts,
  };
  fs.writeFileSync(path.join(args.out, 'motion_profile.json'), JSON.stringify(report, null, 2));

  console.log(
    `=== Motion Profile (${resolvedMode.toUpperCase()} mode): ${path.basename(args.video)} (${meta.width}x${meta.height} @ ${meta.fps}fps, ${meta.duration}s) ===`
  );
  console.log(
    `Telemetry: smooth_ratio=${stats.smooth_ratio} (${stats.smooth_seam_count} smooth / ${stats.snap_cut_count} snap-cut) | ` +
    `dead_frame_pct=${stats.dead_frame_pct}% (${stats.dead_holds_gt_350ms} holds >=0.35s, max=${stats.longest_dead_hold_s}s) | ` +
    `median_active_mad=${stats.median_active_mad}`
  );
  if (resolvedMode === 'full') {
    const totalKb = Math.floor(artifacts.full_sheets.reduce((s, x) => s + x.bytes, 0) / 1024);
    console.log(`Generated ${artifacts.full_sheets.length} full-coverage 10fps sheets (${totalKb} KB total):`);
    for (const sh of artifacts.full_sheets) {
      console.log(`  - ${sh.path}  [${sh.window}]  (${Math.floor(sh.bytes / 1024)} KB)`);
    }
  } else {
    console.log(`Macro sheet: ${artifacts.macro.path} (${artifacts.macro.grid}, ${Math.floor(artifacts.macro.bytes / 1024)} KB)`);
    for (const sh of artifacts.seam_sheets) {
      console.log(`Seam sheet:  ${sh.path} (seams [${sh.seams.join(', ')}], ${Math.floor(sh.bytes / 1024)} KB)`);
    }
  }
  console.log('\nDetected Transition Seams:');
  for (const s of seams) {
    console.log(
      `  S${String(s.id).padStart(2, '0')}  t=${s.t_peak.toFixed(2).padStart(5)}s  ` +
      `[${s.t_start.toFixed(2).padStart(5)}s..${s.t_end.toFixed(2).padStart(5)}s]  ` +
      `env=${String(s.envelope_ms).padStart(3)}ms  sharp=${s.sharpness.toFixed(2).padStart(4)}  ` +
      `actMAD=${s.peak_active_mad.toFixed(1).padStart(5)}  -> ${s.kind}`
    );
  }
}

// qa-audio imports the same analyzer without starting the video inspector.
if (process.argv[1] && fs.existsSync(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
