#!/usr/bin/env node
/**
 * RefVideo Direct — Zero-Dependency Standalone Motion-Health QA Gate (Node.js >= 18 + ffmpeg)
 * Supports BOTH modes:
 *   --mode remake (default): 1:1 timestamped seam parity against reference
 *   --mode adapt           : Cross-domain generalization QA! Evaluates distributional
 *                            Motion-Fingerprint parity (smooth_ratio, dead_frame_pct,
 *                            transition tempo) across ANY new duration or beat count,
 *                            and renders `qa_adapt_seams.jpg` (2 REF grammar rows +
 *                            up to 6 of the NEW render's own 10fps transition seams).
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function parseArgs(argv) {
  const args = { ref: null, render: null, out: null, mode: 'remake' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ref' && argv[i + 1]) args.ref = argv[++i];
    else if (a === '--render' && argv[i + 1]) args.render = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--mode' && argv[i + 1]) args.mode = argv[++i];
    else if (a === '-h' || a === '--help') {
      console.log('Usage: node qa-motion.mjs --ref <ref.mp4> --render <out.mp4> --out <dir> [--mode remake|adapt]');
      process.exit(0);
    }
  }
  if (!args.ref || !args.render || !args.out || !['remake', 'adapt'].includes(args.mode)) {
    console.error('Usage: node qa-motion.mjs --ref <ref.mp4> --render <out.mp4> --out <dir> [--mode remake|adapt]');
    process.exit(1);
  }
  return args;
}

function roundN(v, digits = 3) {
  const m = 10 ** digits;
  return Math.round(v * m) / m;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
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
        for (let x = gx * bw; x < (gx + 1) * bw; x++) idxs[k++] = rowOff + x;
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

    let m1 = -1, m2 = -1, m3 = -1;
    for (let c = 0; c < cellMads.length; c++) {
      const v = cellMads[c];
      if (v >= m1) { m3 = m2; m2 = m1; m1 = v; }
      else if (v >= m2) { m3 = m2; m2 = v; }
      else if (v > m3) { m3 = v; }
    }
    curve.push({
      t: roundN(i / sampleFps, 3),
      full_mad: roundN(fullMad, 3),
      active_block_mad: roundN((m1 + m2 + m3) / 3.0, 3),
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
      candidates.push({ idx: i, score: prom[i] * (1.0 + 0.15 * Math.log1p(rawV)), rawV });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const nmsGap = Math.floor(0.40 * sampleFps);
  const nmsIdxs = [];
  for (const cand of candidates) {
    if (nmsIdxs.every((s) => Math.abs(cand.idx - s) >= nmsGap)) nmsIdxs.push(cand.idx);
  }
  nmsIdxs.sort((a, b) => a - b);

  const maxSeams = Math.min(20, Math.max(8, Math.round(duration * 1.25)));
  let selectedIdxs = nmsIdxs;
  if (nmsIdxs.length > maxSeams) {
    const scoreMap = new Map(candidates.map((c) => [c.idx, c.score]));
    const nBuckets = Math.max(6, Math.min(14, Math.round(duration / 1.1)));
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
    median_envelope_ms: Math.round(median(seams.map((s) => s.envelope_ms))),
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

function renderOneRow(src, st, label, dst, color, tileW = 224, tileH = 140, nFrames = 7, burstFps = 10) {
  const s = st.toFixed(3);
  const tsExpr = `%{eif\\:trunc(round((t+${s})*10)/10)\\:d\\:2}.%{eif\\:mod(round((t+${s})*10),10)\\:d}s`;
  const vf =
    `fps=${burstFps},` +
    `scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,` +
    `pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2:color=black,` +
    `drawtext=text='${label} ${tsExpr}':x=4:y=4:fontsize=12:fontcolor=white:box=1:boxcolor=black@0.78:boxborderw=2,` +
    `tile=${nFrames}x1:margin=2:padding=2:color=${color}`;
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-ss', s,
    '-i', src,
    '-frames:v', String(nFrames),
    '-vf', vf,
    '-frames:v', '1',
    dst,
  ]);
}

function buildRemakeCompareSheet(refPath, outVid, refSeams, outDir, refDur, outDur, maxSeams = 6) {
  if (!refSeams.length) return [];
  const step = Math.max(1.0, refSeams.length / maxSeams);
  const chosen = [];
  for (let i = 0; i < Math.min(maxSeams, refSeams.length); i++) {
    chosen.push(refSeams[Math.floor(i * step)]);
  }
  const nFrames = 7;
  const burstFps = 10;
  const halfSpan = ((nFrames - 1) / 2.0) / burstFps;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'refvideo-qa-'));
  try {
    const pairPaths = [];
    for (const seam of chosen) {
      const tRef = Math.max(0.0, Math.min(Math.max(0.0, refDur - nFrames / burstFps), seam.t_peak - halfSpan));
      const normT = seam.t_peak / Math.max(0.01, refDur);
      const tOut = Math.max(0.0, Math.min(Math.max(0.0, outDur - nFrames / burstFps), normT * outDur - halfSpan));
      const sid = String(seam.id).padStart(2, '0');
      const rImg = path.join(tmpDir, `ref_${sid}.png`);
      const oImg = path.join(tmpDir, `out_${sid}.png`);
      const pImg = path.join(tmpDir, `pair_${sid}.png`);
      renderOneRow(refPath, tRef, `REF S${sid}`, rImg, '0x0a2e1f');
      renderOneRow(outVid, tOut, `OUT S${sid}`, oImg, '0x2e120a');
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', rImg, '-i', oImg, '-filter_complex', 'vstack=inputs=2', pImg]);
      pairPaths.push(pImg);
    }
    const outSheet = path.join(outDir, 'qa_seam_compare.jpg');
    const ffArgs = ['-v', 'error', '-y'];
    for (const p of pairPaths) ffArgs.push('-i', p);
    if (pairPaths.length === 1) ffArgs.push('-q:v', '4', outSheet);
    else ffArgs.push('-filter_complex', `vstack=inputs=${pairPaths.length}`, '-q:v', '4', outSheet);
    execFileSync('ffmpeg', ffArgs);
    return [outSheet];
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function buildAdaptOwnSeamsSheet(refPath, outVid, refSeams, outSeams, outDir, refDur, outDur) {
  /**
   * Generalization QA sheet:
   *   - Top 2 rows: 2 representative smooth grammar seams from REF (green border)
   *   - Bottom up to 6 rows: the NEW render's OWN detected transition seams at 10fps (blue/teal border)
   * Works cleanly regardless of new duration, scene count, or narrative order!
   */
  const nFrames = 7;
  const burstFps = 10;
  const halfSpan = ((nFrames - 1) / 2.0) / burstFps;

  const pickEven = (arr, k) => {
    if (!arr.length) return [];
    const step = Math.max(1.0, arr.length / k);
    const res = [];
    for (let i = 0; i < Math.min(k, arr.length); i++) res.push(arr[Math.floor(i * step)]);
    return res;
  };
  const smoothRefs = refSeams.filter((s) => s.kind !== 'snap-cut');
  const refSample = pickEven(smoothRefs.length ? smoothRefs : refSeams, 2);
  const outSample = pickEven(outSeams, 6);
  if (!outSample.length) return [];

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'refvideo-qa-adapt-'));
  try {
    const rows = [];
    refSample.forEach((s, idx) => {
      const t = Math.max(0.0, Math.min(Math.max(0.0, refDur - nFrames / burstFps), s.t_peak - halfSpan));
      const p = path.join(tmpDir, `ref_g${idx}.png`);
      renderOneRow(refPath, t, `REF-GRAMMAR #${idx + 1}`, p, '0x0a2e1f');
      rows.push(p);
    });
    outSample.forEach((s, idx) => {
      const t = Math.max(0.0, Math.min(Math.max(0.0, outDur - nFrames / burstFps), s.t_peak - halfSpan));
      const p = path.join(tmpDir, `out_s${idx}.png`);
      const tag = s.kind === 'snap-cut' ? `OUT S${String(s.id).padStart(2, '0')} [SNAP]` : `OUT S${String(s.id).padStart(2, '0')}`;
      const col = s.kind === 'snap-cut' ? '0x3b1111' : '0x10253b';
      renderOneRow(outVid, t, tag, p, col);
      rows.push(p);
    });

    const outSheet = path.join(outDir, 'qa_adapt_seams.jpg');
    const ffArgs = ['-v', 'error', '-y'];
    for (const r of rows) ffArgs.push('-i', r);
    if (rows.length === 1) ffArgs.push('-q:v', '4', outSheet);
    else ffArgs.push('-filter_complex', `vstack=inputs=${rows.length}`, '-q:v', '4', outSheet);
    execFileSync('ffmpeg', ffArgs);
    return [outSheet];
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(args.out, { recursive: true });

  const refMeta = probeVideo(args.ref);
  const outMeta = probeVideo(args.render);

  const refCurve = extractMotionCurve(args.ref, 20);
  const outCurve = extractMotionCurve(args.render, 20);

  const { seams: refSeams, stats: refStats } = detectSeamsAndHolds(refCurve, refMeta.duration, 20);
  const { seams: outSeams, deadHolds: outHolds, stats: outStats } = detectSeamsAndHolds(outCurve, outMeta.duration, 20);

  const flags = [];
  const deadDelta = outStats.dead_frame_pct - refStats.dead_frame_pct;
  const maxDeadAllowed = args.mode === 'adapt'
    ? Math.max(20.0, refStats.dead_frame_pct + 15.0)
    : Math.max(15.0, refStats.dead_frame_pct + 12.0);
  const maxHoldAllowed = args.mode === 'adapt'
    ? Math.max(1.35, refStats.longest_dead_hold_s + 0.70) // allows a clean 1.2s closing lockup on new product launches
    : Math.max(0.85, refStats.longest_dead_hold_s + 0.45);

  if (outStats.dead_frame_pct > maxDeadAllowed) {
    flags.push(
      `FAIL_FROZEN_FRAMES: Render is frozen ${outStats.dead_frame_pct}% of the time ` +
      `(ref=${refStats.dead_frame_pct}%, +${deadDelta.toFixed(1)}pp). Holds >=0.35s: ${JSON.stringify(outHolds)}`
    );
  } else if (outStats.longest_dead_hold_s > maxHoldAllowed) {
    flags.push(
      `WARN_LONG_HOLD: Render freezes for ${outStats.longest_dead_hold_s}s ` +
      `(ref max=${refStats.longest_dead_hold_s}s). Holds: ${JSON.stringify(outHolds)}`
    );
  }

  if (refStats.smooth_ratio >= 0.65 && outStats.smooth_ratio < refStats.smooth_ratio - 0.25) {
    flags.push(
      `FAIL_HARD_CUT_DEGRADATION: Ref smooth_ratio=${refStats.smooth_ratio} ` +
      `(${refStats.smooth_seam_count}/${refStats.seam_count} smooth), ` +
      `but render dropped to ${outStats.smooth_ratio} (${outStats.snap_cut_count} snap-cuts detected).`
    );
  }

  if (refStats.median_active_mad > 3.0 && outStats.median_active_mad < refStats.median_active_mad * 0.35) {
    flags.push(
      `WARN_STIFF_MOTION: Render median active motion=${outStats.median_active_mad} ` +
      `is <35% of ref (${refStats.median_active_mad}) — likely missing continuous drift/secondary motion.`
    );
  }

  const compareSheets = args.mode === 'adapt'
    ? buildAdaptOwnSeamsSheet(args.ref, args.render, refSeams, outSeams, args.out, refMeta.duration, outMeta.duration)
    : buildRemakeCompareSheet(args.ref, args.render, refSeams, args.out, refMeta.duration, outMeta.duration);

  const verdict = flags.some((f) => f.startsWith('FAIL_')) ? 'FAIL' : (flags.length ? 'WARN' : 'PASS');
  const result = {
    mode: args.mode,
    verdict,
    flags,
    ref_stats: refStats,
    render_stats: outStats,
    render_dead_holds: outHolds,
    render_seams: outSeams,
    compare_sheets: compareSheets,
  };
  fs.writeFileSync(path.join(args.out, 'qa_motion_report.json'), JSON.stringify(result, null, 2));
  if (result.verdict === 'FAIL') process.exitCode = 1;

  console.log(`=== Motion QA (${args.mode.toUpperCase()}) Verdict: ${verdict} ===`);
  console.log(
    `  REF   : dur=${refStats.duration_s}s | dead=${refStats.dead_frame_pct.toFixed(1).padStart(4)}% (maxHold=${refStats.longest_dead_hold_s}s) | ` +
    `seams=${refStats.seam_count} (smooth=${refStats.smooth_seam_count}, snap=${refStats.snap_cut_count}, ratio=${refStats.smooth_ratio}) | medEnv=${refStats.median_envelope_ms}ms | medAct=${refStats.median_active_mad}`
  );
  console.log(
    `  RENDER: dur=${outStats.duration_s}s | dead=${outStats.dead_frame_pct.toFixed(1).padStart(4)}% (maxHold=${outStats.longest_dead_hold_s}s) | ` +
    `seams=${outStats.seam_count} (smooth=${outStats.smooth_seam_count}, snap=${outStats.snap_cut_count}, ratio=${outStats.smooth_ratio}) | medEnv=${outStats.median_envelope_ms}ms | medAct=${outStats.median_active_mad}`
  );
  for (const fl of flags) console.log(`  [!] ${fl}`);
  if (compareSheets.length) console.log(`  QA seam sheet: ${compareSheets[0]}`);
}

if (process.argv[1] && fs.existsSync(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
