#!/usr/bin/env node
/**
 * RefVideo Direct — Unified Visual Grammar & Aesthetic QA Gate (v3.1 / v5.0)
 * Zero npm packages, zero Python, zero cross-file imports (safe for single-file curl execution).
 *
 * Modes:
 *   1. Extract single-reference Visual Grammar profile:
 *        node qa-visual.mjs --extract <ref.mp4> --out <dir>
 *   2. Compute 3-reference intersection bounds (Adapt mode recommended):
 *        node qa-visual.mjs --intersect <primary.mp4>,<aux1.mp4>,<aux2.mp4> --out <dir>
 *   3. Remake mode (default, v4.3 parity preserved):
 *        node qa-visual.mjs --mode remake --ref <ref.mp4> --render <out.mp4> --out <dir>
 *      Evaluates remake parity + writes 8-timestamp synced `synced_compare_sheet.jpg`.
 *   4. Adapt mode (v3.1: NO fg_fill_pct_median upper ceiling; replaced by visible_elements
 *      ceiling + >=85% primary headline height floor + fill floor + hero width floor + stage/chroma lock):
 *        node qa-visual.mjs --mode adapt --render <out.mp4> --bounds <multi_ref_v3_1_bounds.json> --out <dir>
 *      Single-ref no-MCP fallback (±25% corridor around primary ref):
 *        node qa-visual.mjs --mode adapt --render <out.mp4> --ref <primary.mp4> --out <dir>
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function parseArgs(argv) {
  const args = { mode: 'remake' };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      args[k] = v;
    }
  }
  return args;
}

function probeVideo(mp4) {
  const out = execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,duration',
    '-show_entries', 'format=duration',
    '-of', 'json', mp4,
  ], { encoding: 'utf8' });
  const j = JSON.parse(out);
  const st = (j.streams && j.streams[0]) || {};
  const dur = parseFloat(st.duration || (j.format && j.format.duration) || '0');
  const w = Number(st.width || 1280);
  const h = Number(st.height || 720);
  if (!Number.isFinite(dur) || dur <= 0) throw new Error(`Invalid duration for ${mp4}`);
  return { duration: dur, width: w, height: h };
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((p / 100) * (s.length - 1))))];
}

function round(v, n = 1) {
  const f = 10 ** n;
  return Math.round(v * f) / f;
}

function countVisibleElements(fgMask, lumas, W, H) {
  const rx = Math.max(2, Math.round(W * 0.018));
  const ry = Math.max(1, Math.round(H * 0.010));
  const totalPx = W * H;

  const tmp = new Uint8Array(totalPx);
  for (let y = 0; y < H; y++) {
    const rowOff = y * W;
    let run = 0;
    for (let x = 0; x < Math.min(W, rx + 1); x++) run += fgMask[rowOff + x];
    for (let x = 0; x < W; x++) {
      if (run > 0) tmp[rowOff + x] = 1;
      const outX = x - rx;
      const inX = x + rx + 1;
      if (outX >= 0) run -= fgMask[rowOff + outX];
      if (inX < W) run += fgMask[rowOff + inX];
    }
  }

  const dil = new Uint8Array(totalPx);
  for (let x = 0; x < W; x++) {
    let run = 0;
    for (let y = 0; y < Math.min(H, ry + 1); y++) run += tmp[y * W + x];
    for (let y = 0; y < H; y++) {
      if (run > 0) dil[y * W + x] = 1;
      const outY = y - ry;
      const inY = y + ry + 1;
      if (outY >= 0) run -= tmp[outY * W + x];
      if (inY < H) run += tmp[inY * W + x];
    }
  }

  const visited = new Uint8Array(totalPx);
  const minRealPx = Math.max(10, Math.round(totalPx * 0.0014));
  const queue = new Int32Array(totalPx);
  let clusters = 0;

  for (let i = 0; i < totalPx; i++) {
    if (!dil[i] || visited[i]) continue;
    let head = 0, tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    let realFg = 0;
    let xMin = W, xMax = 0, yMin = H, yMax = 0;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % W;
      const cy = (cur - cx) / W;
      if (fgMask[cur]) {
        realFg++;
        if (cx < xMin) xMin = cx;
        if (cx > xMax) xMax = cx;
        if (cy < yMin) yMin = cy;
        if (cy > yMax) yMax = cy;
      }
      if (cx > 0) { const n = cur - 1; if (dil[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; } }
      if (cx + 1 < W) { const n = cur + 1; if (dil[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; } }
      if (cy > 0) { const n = cur - W; if (dil[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; } }
      if (cy + 1 < H) { const n = cur + W; if (dil[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; } }
    }
    if (realFg < minRealPx) continue;

    // Anti-percolation check: break apart giant wall-to-wall clutter blobs into internal edge bands
    const blobAreaPct = (realFg / totalPx) * 100;
    if (blobAreaPct > 38) {
      const rowActive = new Uint8Array(H);
      for (let y = Math.max(1, yMin); y <= Math.min(H - 2, yMax); y++) {
        let edges = 0;
        const off = y * W;
        for (let x = Math.max(1, xMin); x <= Math.min(W - 2, xMax); x++) {
          if (Math.abs(lumas[off + x + 1] - lumas[off + x - 1]) > 35) edges++;
        }
        if (edges >= Math.max(8, Math.round((xMax - xMin + 1) * 0.08))) rowActive[y] = 1;
      }
      let subBands = 0, y = yMin;
      while (y <= yMax) {
        if (!rowActive[y]) { y++; continue; }
        const y0 = y;
        while (y <= yMax && rowActive[y]) y++;
        if (y - y0 >= 2) subBands++;
      }
      clusters += Math.max(1, subBands);
    } else {
      clusters++;
    }
  }
  return clusters;
}

function analyzeHeadlineHeights(mp4, sampleFps = 2) {
  const info = probeVideo(mp4);
  const aspect = info.width / Math.max(1, info.height);
  const H = aspect >= 1 ? 240 : 360;
  const W = Math.max(160, Math.round(H * aspect) & ~1);

  const raw = execFileSync('ffmpeg', [
    '-v', 'error', '-i', mp4,
    '-vf', `fps=${sampleFps},scale=${W}:${H}:flags=lanczos`,
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-',
  ], { maxBuffer: 64 * 1024 * 1024 });

  const frameBytes = W * H;
  const nFrames = Math.floor(raw.length / frameBytes);
  const maxBandHPerFrame = [];
  const textBandsCountPerFrame = [];

  for (let f = 0; f < nFrames; f++) {
    const base = f * frameBytes;
    const isStrokeRow = new Uint8Array(H);
    const minTransitions = Math.max(6, Math.round(W * 0.022));

    for (let y = 2; y < H - 2; y++) {
      const off = base + y * W;
      let transitions = 0;
      let lastSign = 0;
      for (let x = 2; x < W - 2; x++) {
        const d = raw[off + x + 1] - raw[off + x - 1];
        if (Math.abs(d) >= 34) {
          const sign = d > 0 ? 1 : -1;
          if (sign !== lastSign) {
            transitions++;
            lastSign = sign;
          }
        }
      }
      if (transitions >= minTransitions) isStrokeRow[y] = 1;
    }

    for (let y = 1; y < H - 1; y++) {
      if (!isStrokeRow[y] && isStrokeRow[y - 1] && isStrokeRow[y + 1]) isStrokeRow[y] = 1;
    }

    let bestBandPct = 0;
    let bandCount = 0;
    let y = 0;
    while (y < H) {
      if (!isStrokeRow[y]) { y++; continue; }
      const y0 = y;
      while (y < H && isStrokeRow[y]) y++;
      const bandH = y - y0;
      const pct = (bandH / H) * 100;
      if (pct >= 2.2 && pct <= 45.0) {
        bandCount++;
        if (pct > bestBandPct) bestBandPct = pct;
      }
    }
    textBandsCountPerFrame.push(bandCount);
    if (bestBandPct > 0) maxBandHPerFrame.push(round(bestBandPct, 2));
  }

  return {
    text_frames_detected: maxBandHPerFrame.length,
    hero_type_h_pct_median: round(percentile(maxBandHPerFrame, 50), 2),
    hero_type_h_pct_p75: round(percentile(maxBandHPerFrame, 75), 2),
    hero_type_h_pct_p90: round(percentile(maxBandHPerFrame, 90), 2),
    text_bands_median: round(percentile(textBandsCountPerFrame, 50), 1),
    text_bands_p90: round(percentile(textBandsCountPerFrame, 90), 1),
  };
}

function analyzeVideoVisuals(mp4, sampleFps = 2) {
  const info = probeVideo(mp4);
  const aspect = info.width / Math.max(1, info.height);
  const W = aspect >= 1 ? 200 : Math.max(96, Math.round(160 * aspect) & ~1);
  const H = aspect >= 1 ? Math.max(96, Math.round(200 / aspect) & ~1) : 200;

  const raw = execFileSync('ffmpeg', [
    '-v', 'error', '-i', mp4,
    '-vf', `fps=${sampleFps},scale=${W}:${H}:flags=area`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], { maxBuffer: 64 * 1024 * 1024 });

  const frameBytes = W * H * 3;
  const nFrames = Math.floor(raw.length / frameBytes);
  const perFrame = [];

  for (let f = 0; f < nFrames; f++) {
    const base = f * frameBytes;
    const bR = [], bG = [], bB = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < 4 || x >= W - 4 || y < 4 || y >= H - 4) {
          const idx = base + (y * W + x) * 3;
          bR.push(raw[idx]); bG.push(raw[idx + 1]); bB.push(raw[idx + 2]);
        }
      }
    }
    const bgR = percentile(bR, 50), bgG = percentile(bG, 50), bgB = percentile(bB, 50);

    const lumas = new Float32Array(W * H);
    const fgMask = new Uint8Array(W * H);
    const fgXs = [], fgYs = [], fgSats = [];
    let fgCount = 0, vividCount = 0;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        const idx = base + p * 3;
        const r = raw[idx], g = raw[idx + 1], b = raw[idx + 2];
        lumas[p] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const maxc = Math.max(r, g, b), minc = Math.min(r, g, b);
        const sat = maxc > 0 ? (maxc - minc) / maxc : 0;
        const val = maxc / 255;
        if (Math.hypot(r - bgR, g - bgG, b - bgB) > 22) {
          fgMask[p] = 1;
          fgCount++; fgXs.push(x); fgYs.push(y); fgSats.push(sat);
        }
        if (sat > 0.38 && val > 0.22) vividCount++;
      }
    }

    const fillPct = (fgCount / (W * H)) * 100;
    const vividPct = (vividCount / (W * H)) * 100;
    const visibleElements = countVisibleElements(fgMask, lumas, W, H);

    let spanW = 0, spanH = 0, xMin = 0, xMax = W - 1, yMin = 0, yMax = H - 1;
    if (fgXs.length >= 25) {
      xMin = percentile(fgXs, 5); xMax = percentile(fgXs, 95);
      yMin = percentile(fgYs, 5); yMax = percentile(fgYs, 95);
      spanW = ((xMax - xMin + 1) / W) * 100;
      spanH = ((yMax - yMin + 1) / H) * 100;
    }

    let gradSum = 0, gradN = 0;
    for (let y = Math.max(1, Math.floor(yMin)); y <= Math.min(H - 2, Math.ceil(yMax)); y++) {
      for (let x = Math.max(1, Math.floor(xMin)); x <= Math.min(W - 2, Math.ceil(xMax)); x++) {
        const tl = lumas[(y - 1) * W + (x - 1)], tc = lumas[(y - 1) * W + x], tr = lumas[(y - 1) * W + (x + 1)];
        const ml = lumas[y * W + (x - 1)], mr = lumas[y * W + (x + 1)];
        const bl = lumas[(y + 1) * W + (x - 1)], bc = lumas[(y + 1) * W + x], br = lumas[(y + 1) * W + (x + 1)];
        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        gradSum += Math.hypot(gx, gy) / 4;
        gradN++;
      }
    }

    const lumaArr = Array.from(lumas);
    perFrame.push({
      t: round(f / sampleFps, 2),
      fg_fill_pct: round(fillPct, 1),
      whitespace_pct: round(100 - fillPct, 1),
      visible_elements: visibleElements,
      hero_span_w_pct: round(spanW, 1),
      hero_span_h_pct: round(spanH, 1),
      edge_richness: round(gradN > 0 ? gradSum / gradN : 0, 1),
      luma_range: round(percentile(lumaArr, 98) - percentile(lumaArr, 2), 1),
      fg_sat_p90: round(fgSats.length ? percentile(fgSats, 90) * 100 : 0, 1),
      vivid_pixel_pct: round(vividPct, 1),
      bg_luma: round(0.2126 * bgR + 0.7152 * bgG + 0.0722 * bgB, 1),
    });
  }

  const typeInfo = analyzeHeadlineHeights(mp4, sampleFps);
  const active = perFrame.filter((x) => x.fg_fill_pct >= 0.5);
  const src = active.length ? active : perFrame;
  const fgMed = round(percentile(src.map((x) => x.fg_fill_pct), 50), 1);

  return {
    summary: {
      duration_s: round(info.duration, 2),
      resolution: `${info.width}x${info.height}`,
      frames_sampled: nFrames,
      active_frame_pct: round((active.length / Math.max(1, nFrames)) * 100, 1),
      fg_fill_pct_median: fgMed,
      whitespace_pct_median: round(100 - fgMed, 1),
      fg_fill_pct_p90: round(percentile(src.map((x) => x.fg_fill_pct), 90), 1),
      visible_elements_median: round(percentile(src.map((x) => x.visible_elements), 50), 1),
      visible_elements_p90: round(percentile(src.map((x) => x.visible_elements), 90), 1),
      text_bands_median: typeInfo.text_bands_median,
      text_bands_p90: typeInfo.text_bands_p90,
      hero_type_h_pct_median: typeInfo.hero_type_h_pct_median,
      hero_type_h_pct_p75: typeInfo.hero_type_h_pct_p75,
      hero_type_h_pct_p90: typeInfo.hero_type_h_pct_p90,
      hero_span_w_median: round(percentile(src.map((x) => x.hero_span_w_pct), 50), 1),
      hero_span_w_p90: round(percentile(src.map((x) => x.hero_span_w_pct), 90), 1),
      hero_span_h_median: round(percentile(src.map((x) => x.hero_span_h_pct), 50), 1),
      hero_span_h_p90: round(percentile(src.map((x) => x.hero_span_h_pct), 90), 1),
      edge_richness_median: round(percentile(src.map((x) => x.edge_richness), 50), 1),
      luma_range_median: round(percentile(src.map((x) => x.luma_range), 50), 1),
      luma_range_p10: round(percentile(src.map((x) => x.luma_range), 10), 1),
      fg_sat_p90_median: round(percentile(src.map((x) => x.fg_sat_p90), 50), 1),
      vivid_pixel_pct_median: round(percentile(src.map((x) => x.vivid_pixel_pct), 50), 1),
      vivid_pixel_pct_p90: round(percentile(src.map((x) => x.vivid_pixel_pct), 90), 1),
      bg_luma_median: round(percentile(perFrame.map((x) => x.bg_luma), 50), 1),
      bg_luma_p10: round(percentile(perFrame.map((x) => x.bg_luma), 10), 1),
      bg_luma_p90: round(percentile(perFrame.map((x) => x.bg_luma), 90), 1),
    },
    perFrame,
  };
}

function tileDimsForAspect(width, height) {
  const aspect = width / Math.max(1, height);
  if (aspect < 0.8) return { tileW: 196, tileH: 348 };
  if (aspect < 1.2) return { tileW: 256, tileH: 256 };
  return { tileW: 320, tileH: 180 };
}

function build8FrameSheet(mp4, label, borderHex, outPath, forceDims = null) {
  const info = probeVideo(mp4);
  const { tileW, tileH } = forceDims || tileDimsForAspect(info.width, info.height);
  const fracs = [0.06, 0.16, 0.27, 0.39, 0.51, 0.64, 0.77, 0.90];
  const inputs = [], fcParts = [];
  for (let i = 0; i < fracs.length; i++) {
    const ts = Math.min(info.duration - 0.08, Math.max(0.02, info.duration * fracs[i]));
    inputs.push('-ss', ts.toFixed(2), '-i', mp4);
    fcParts.push(
      `[${i}:v]scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2:color=black,` +
      `drawtext=expansion=none:text='${label} ${ts.toFixed(1)}s':x=6:y=6:fontsize=12:fontcolor=white:box=1:boxcolor=black@0.78:boxborderw=2[f${i}]`
    );
  }
  const stack = `[f0][f1][f2][f3]hstack=inputs=4[r1];[f4][f5][f6][f7]hstack=inputs=4[r2];[r1][r2]vstack=inputs=2,pad=iw+8:ih+8:4:4:color=${borderHex}[outv]`;
  const isJpg = outPath.toLowerCase().endsWith('.jpg') || outPath.toLowerCase().endsWith('.jpeg');
  const outArgs = isJpg ? ['-q:v', '3', outPath] : [outPath];
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', [...fcParts, stack].join(';'), '-map', '[outv]', '-frames:v', '1', ...outArgs]);
}

/**
 * Remake mode parity evaluation (preserves v4.3.0 GA behavior unchanged).
 */
function evaluateRemakeParity(refS, renS) {
  const issues = [];
  const fillRatio = refS.fg_fill_pct_median > 0 ? renS.fg_fill_pct_median / refS.fg_fill_pct_median : 1;
  const p90FillRatio = refS.fg_fill_pct_p90 > 0 ? renS.fg_fill_pct_p90 / refS.fg_fill_pct_p90 : 1;
  const spanWRatio = refS.hero_span_w_p90 > 0 ? renS.hero_span_w_p90 / refS.hero_span_w_p90 : 1;
  const spanHRatio = refS.hero_span_h_p90 > 0 ? renS.hero_span_h_p90 / refS.hero_span_h_p90 : 1;
  const edgeRatio = refS.edge_richness_median > 0 ? renS.edge_richness_median / refS.edge_richness_median : 1;
  const lumaRatio = refS.luma_range_median > 0 ? renS.luma_range_median / refS.luma_range_median : 1;
  const vividRatio = refS.vivid_pixel_pct_p90 > 0 ? renS.vivid_pixel_pct_p90 / refS.vivid_pixel_pct_p90 : 1;

  if (fillRatio < 0.55 && renS.fg_fill_pct_median < 14) {
    issues.push(`FAIL_UNDERSCALED_FILL: render median fill ${renS.fg_fill_pct_median}% vs REF ${refS.fg_fill_pct_median}% (tiny element in void)`);
  }
  if (p90FillRatio < 0.55) {
    issues.push(`FAIL_WEAK_PEAK_SCALE: render p90 fill ${renS.fg_fill_pct_p90}% vs REF ${refS.fg_fill_pct_p90}% (missing macro hero framing)`);
  } else if (p90FillRatio < 0.72) {
    issues.push(`WARN_MODERATE_PEAK_SCALE: render p90 fill ${renS.fg_fill_pct_p90}% vs REF ${refS.fg_fill_pct_p90}%`);
  }
  if (spanWRatio < 0.78 || spanHRatio < 0.72) {
    issues.push(`WARN_TIMID_FRAMING: render p90 hero span ${renS.hero_span_w_p90}%W x ${renS.hero_span_h_p90}%H vs REF ${refS.hero_span_w_p90}%W x ${refS.hero_span_h_p90}%H`);
  }
  if (renS.luma_range_median < Math.min(130, refS.luma_range_median * 0.75)) {
    issues.push(`FAIL_LOW_CONTRAST: render median luma range ${renS.luma_range_median} vs REF ${refS.luma_range_median} (muddy/dim)`);
  }
  if (refS.vivid_pixel_pct_p90 >= 2.5 && renS.vivid_pixel_pct_p90 < refS.vivid_pixel_pct_p90 * 0.45) {
    issues.push(`WARN_WASHED_CHROMA: render p90 vivid pixels ${renS.vivid_pixel_pct_p90}% vs REF ${refS.vivid_pixel_pct_p90}% (accents washed out)`);
  }
  if (edgeRatio < 0.65) {
    issues.push(`WARN_FLAT_SURFACE: render edge richness ${renS.edge_richness_median} vs REF ${refS.edge_richness_median} (flat sparse geometry)`);
  }

  const hasFail = issues.some((x) => x.startsWith('FAIL_'));
  const hasWarn = issues.some((x) => x.startsWith('WARN_'));
  return {
    verdict: hasFail ? 'FAIL' : (hasWarn ? 'WARN' : 'PASS'),
    ratios: {
      fill_median_ratio: round(fillRatio, 2),
      fill_p90_ratio: round(p90FillRatio, 2),
      span_w_p90_ratio: round(spanWRatio, 2),
      span_h_p90_ratio: round(spanHRatio, 2),
      edge_ratio: round(edgeRatio, 2),
      luma_ratio: round(lumaRatio, 2),
      vivid_p90_ratio: round(vividRatio, 2),
    },
    issues,
  };
}

/**
 * Adapt v3.1 intersection bounds (3-ref intersection OR single-ref ±25% fallback).
 */
function computeIntersectionBounds(refEntries) {
  const isSingleRefFallback = refEntries.length === 1;
  const vals = (k) => refEntries.map((r) => r.summary[k]);
  const med = (arr) => percentile(arr, 50);

  const p = refEntries[0].summary;
  const fgMedArr = vals('fg_fill_pct_median');
  const fgP90Arr = vals('fg_fill_pct_p90');
  const elemMedArr = vals('visible_elements_median');
  const elemP90Arr = vals('visible_elements_p90');
  const tbMedArr = vals('text_bands_median');
  const tbP90Arr = vals('text_bands_p90');
  const typeP75Arr = vals('hero_type_h_pct_p75').filter((v) => v > 0);
  const spanWArr = vals('hero_span_w_p90');
  const vividP90Arr = vals('vivid_pixel_pct_p90');
  const vividMedArr = vals('vivid_pixel_pct_median');
  const bgLumaArr = vals('bg_luma_median');
  const lumaRangeArr = vals('luma_range_median');
  const edgeArr = vals('edge_richness_median');

  // 1. Fill FLOOR ONLY (NO upper ceiling on fg_fill_pct_median in v3.1)
  const fgMedMin = isSingleRefFallback
    ? round(Math.max(5.5, p.fg_fill_pct_median * 0.75), 1)
    : round(Math.max(5.5, Math.min(p.fg_fill_pct_median, med(fgMedArr)) * 0.65), 1);
  const fgP90Min = isSingleRefFallback
    ? round(Math.max(20.0, p.fg_fill_pct_p90 * 0.75), 1)
    : round(Math.max(20.0, Math.min(p.fg_fill_pct_p90, med(fgP90Arr)) * 0.60), 1);

  // 2. Constraint #1: Max simultaneously visible elements & text bands per screen
  const elemRefCore = isSingleRefFallback
    ? p.visible_elements_median * 1.25
    : Math.max(p.visible_elements_median, med(elemMedArr));
  const maxElemMed = Math.max(2, Math.min(3, Math.ceil(elemRefCore + (p.vivid_pixel_pct_p90 >= 40 ? 0.5 : 0))));
  const maxElemP90 = Math.max(maxElemMed + 1, Math.min(4, Math.ceil(Math.max(p.visible_elements_p90, med(elemP90Arr)))));
  const maxTextBandsMed = Math.max(2, Math.min(3, Math.ceil(Math.max(p.text_bands_median, med(tbMedArr)))));
  const maxTextBandsP90 = Math.max(maxTextBandsMed + 1, Math.min(5, Math.ceil(Math.max(p.text_bands_p90, med(tbP90Arr)))));

  // 3. Constraint #2: Primary headline height floor (>= 85% of 3-ref intersection; ±25% on single-ref fallback)
  const refTypeCore = typeP75Arr.length
    ? Math.min(p.hero_type_h_pct_p75 || med(typeP75Arr), med(typeP75Arr))
    : 7.0;
  const minHeroTypeHPct = isSingleRefFallback
    ? round(Math.max(5.0, refTypeCore * 0.75), 2)
    : round(Math.max(5.0, refTypeCore * 0.85), 2);

  // Hero horizontal span floor (pushes hero/micro-widget toward upper ref span)
  const heroSpanWUpper = round(Math.max(...spanWArr), 1);
  const heroSpanWMin = isSingleRefFallback
    ? round(Math.max(66.0, p.hero_span_w_p90 * 0.75), 1)
    : (p.hero_span_w_p90 <= 75
        ? round(Math.max(70.0, p.hero_span_w_p90 * 0.98), 1)
        : round(Math.min(p.hero_span_w_p90, med(spanWArr)) * 0.88, 1));

  // 4. Chromatic restraint & stage tone lock
  const vividMedCore = Math.max(p.vivid_pixel_pct_median, med(vividMedArr));
  const vividP90Core = Math.max(p.vivid_pixel_pct_p90, med(vividP90Arr));
  const vividP90Low = vividP90Core >= 25 ? round(Math.min(p.vivid_pixel_pct_p90, med(vividP90Arr)) * 0.45, 1) : 0;
  const vividP90High = vividP90Core <= 12 ? round(Math.max(vividP90Core * 2.2, 8.0), 1) : 100;

  let bgLow, bgHigh;
  if (p.bg_luma_median >= 180) {
    bgLow = 185; bgHigh = 255;
  } else if (p.bg_luma_median <= 70) {
    bgLow = Math.max(8, Math.round(Math.min(p.bg_luma_median, med(bgLumaArr)) - 18));
    bgHigh = Math.min(80, Math.round(Math.max(p.bg_luma_median, med(bgLumaArr)) + 28));
  } else {
    bgLow = 0; bgHigh = 255;
  }

  const lumaFloor = round(Math.min(140, Math.max(p.luma_range_median * 0.80, med(lumaRangeArr) * 0.82)), 1);

  return {
    version: 'v3.1',
    fallback_single_ref: isSingleRefFallback,
    policy: isSingleRefFallback
      ? 'Single-ref ±25% fallback (no MCP aux refs); style-inheritance stability may be lower.'
      : '3-ref intersection: NO fg_fill_pct_median ceiling; visible_elements ceiling + >=85% primary headline size floor + fill floor.',
    source_refs: refEntries.map((r) => ({ slug: r.slug, role: r.role, summary: r.summary })),
    bounds: {
      fg_fill_pct_median_min: fgMedMin,
      fg_fill_pct_p90_min: fgP90Min,
      visible_elements_median_max: maxElemMed,
      visible_elements_p90_max: maxElemP90,
      text_bands_median_max: maxTextBandsMed,
      text_bands_p90_max: maxTextBandsP90,
      hero_type_h_pct_ref_intersection: round(refTypeCore, 2),
      hero_type_h_pct_min_85: minHeroTypeHPct,
      hero_type_px_min_720p: Math.round((minHeroTypeHPct / 100) * 720),
      hero_span_w_p90_min: heroSpanWMin,
      hero_span_w_p90_ref_upper: heroSpanWUpper,
      vivid_pixel_pct_p90: [vividP90Low, vividP90High],
      vivid_pixel_pct_median_max: vividMedCore <= 5 ? round(Math.max(vividMedCore * 2.5, 4.5), 1) : 100,
      bg_luma_median: [bgLow, bgHigh],
      bg_luma_p10_min: Math.min(...vals('bg_luma_p10')) >= 170 ? 165 : 0,
      bg_luma_p90_max: Math.max(...vals('bg_luma_p90')) <= 80 ? 95 : 255,
      luma_range_median_min: lumaFloor,
      edge_richness_median: [round(Math.min(p.edge_richness_median, med(edgeArr)) * 0.55, 1), round(Math.max(p.edge_richness_median, med(edgeArr)) * 1.95 + 10, 1)],
    },
  };
}

function evaluateAdaptBounds(renS, boundsObj) {
  const b = boundsObj.bounds;
  const issues = [];

  if (renS.fg_fill_pct_median < b.fg_fill_pct_median_min) {
    issues.push(`FAIL_UNDERSCALED_FILL: median fill ${renS.fg_fill_pct_median}% < floor ${b.fg_fill_pct_median_min}%`);
  }
  if (renS.fg_fill_pct_p90 < b.fg_fill_pct_p90_min) {
    issues.push(`FAIL_WEAK_PEAK_SCALE: p90 fill ${renS.fg_fill_pct_p90}% < floor ${b.fg_fill_pct_p90_min}%`);
  }
  if (renS.visible_elements_median > b.visible_elements_median_max) {
    issues.push(`FAIL_TOO_MANY_ELEMENTS: median visible elements ${renS.visible_elements_median} > ceiling ${b.visible_elements_median_max}`);
  }
  if (renS.visible_elements_p90 > b.visible_elements_p90_max) {
    issues.push(`FAIL_TOO_MANY_ELEMENTS_PEAK: p90 visible elements ${renS.visible_elements_p90} > peak ceiling ${b.visible_elements_p90_max}`);
  }
  if (b.text_bands_median_max && renS.text_bands_median > b.text_bands_median_max) {
    issues.push(`FAIL_TOO_MANY_TEXT_BANDS: median text bands ${renS.text_bands_median} > ceiling ${b.text_bands_median_max}`);
  }
  if (renS.hero_type_h_pct_p75 < b.hero_type_h_pct_min_85) {
    issues.push(`FAIL_UNDERSIZED_HEADLINE: primary headline height p75 ${renS.hero_type_h_pct_p75}%H < 85% floor ${b.hero_type_h_pct_min_85}%H (ref intersection=${b.hero_type_h_pct_ref_intersection}%H)`);
  }
  if (b.hero_span_w_p90_min && renS.hero_span_w_p90 < b.hero_span_w_p90_min) {
    issues.push(`FAIL_UNDERSIZED_HERO_WIDTH: hero horizontal span p90 ${renS.hero_span_w_p90}% < floor ${b.hero_span_w_p90_min}% (ref upper=${b.hero_span_w_p90_ref_upper}%)`);
  }
  if (renS.vivid_pixel_pct_p90 < b.vivid_pixel_pct_p90[0]) {
    issues.push(`FAIL_WASHED_CHROMA: p90 vivid ${renS.vivid_pixel_pct_p90}% < floor ${b.vivid_pixel_pct_p90[0]}%`);
  }
  if (renS.vivid_pixel_pct_p90 > b.vivid_pixel_pct_p90[1]) {
    issues.push(`FAIL_OVER_SATURATED_DRIFT: p90 vivid ${renS.vivid_pixel_pct_p90}% > ceiling ${b.vivid_pixel_pct_p90[1]}%`);
  }
  if (renS.vivid_pixel_pct_median > b.vivid_pixel_pct_median_max) {
    issues.push(`WARN_HIGH_MEDIAN_CHROMA: median vivid ${renS.vivid_pixel_pct_median}% > ${b.vivid_pixel_pct_median_max}%`);
  }
  if (renS.bg_luma_median < b.bg_luma_median[0] || renS.bg_luma_median > b.bg_luma_median[1]) {
    issues.push(`FAIL_STAGE_TONE_DRIFT: bg_luma ${renS.bg_luma_median} outside [${b.bg_luma_median[0]}, ${b.bg_luma_median[1]}]`);
  }
  if (b.bg_luma_p10_min > 0 && renS.bg_luma_p10 < b.bg_luma_p10_min) {
    issues.push(`FAIL_STAGE_POLARITY_FLIP: bg_luma_p10 ${renS.bg_luma_p10} < ${b.bg_luma_p10_min}`);
  }
  if (b.bg_luma_p90_max < 255 && renS.bg_luma_p90 > b.bg_luma_p90_max) {
    issues.push(`FAIL_STAGE_POLARITY_FLIP: bg_luma_p90 ${renS.bg_luma_p90} > ${b.bg_luma_p90_max}`);
  }
  if (renS.luma_range_median < b.luma_range_median_min) {
    issues.push(`FAIL_LOW_CONTRAST_MUDDY_TYPE: luma_range ${renS.luma_range_median} < floor ${b.luma_range_median_min}`);
  }
  if (renS.edge_richness_median < b.edge_richness_median[0]) {
    issues.push(`WARN_FLAT_SURFACE: edge richness ${renS.edge_richness_median} < ${b.edge_richness_median[0]}`);
  }

  const verdict = issues.some((x) => x.startsWith('FAIL_')) ? 'FAIL' : (issues.some((x) => x.startsWith('WARN_')) ? 'WARN' : 'PASS');
  return { verdict, issues };
}

function main() {
  const args = parseArgs(process.argv);
  const mode = args.mode === 'adapt' || args.bounds ? 'adapt' : 'remake';
  const outDir = args.out || '/tmp/qa_visual';
  fs.mkdirSync(outDir, { recursive: true });

  if (args.extract) {
    const res = analyzeVideoVisuals(args.extract);
    const sheetPath = path.join(outDir, 'ref_visual_keyframes.jpg');
    build8FrameSheet(args.extract, 'REF', '0x10402a', sheetPath);
    fs.writeFileSync(path.join(outDir, 'visual_grammar.json'), JSON.stringify(res, null, 2));
    console.log('=== REF VISUAL GRAMMAR PROFILE ===');
    console.log(JSON.stringify(res.summary, null, 2));
  } else if (args.intersect) {
    const paths = args.intersect.split(',').map((s) => s.trim()).filter(Boolean);
    const entries = paths.map((p, idx) => ({
      slug: path.basename(p, path.extname(p)),
      role: idx === 0 ? 'primary' : `aux_${idx}`,
      ...analyzeVideoVisuals(p),
    }));
    const inter = computeIntersectionBounds(entries);
    fs.writeFileSync(path.join(outDir, 'multi_ref_v3_1_bounds.json'), JSON.stringify(inter, null, 2));
    console.log('=== 3-REF INTERSECTION V-LAYER BOUNDS (v3.1) ===');
    for (const r of inter.source_refs) {
      const s = r.summary;
      console.log(
        `  [${r.role.padEnd(7)}] ${r.slug.padEnd(28)} | elem=${s.visible_elements_median}/${s.visible_elements_p90} | tb=${s.text_bands_median}/${s.text_bands_p90}` +
        ` | typeH=${s.hero_type_h_pct_p75}%H | fill=${s.fg_fill_pct_median}%/${s.fg_fill_pct_p90}%` +
        ` | spanW=${s.hero_span_w_p90}% | vivid=${s.vivid_pixel_pct_p90}% | bg=${s.bg_luma_median} | lumaR=${s.luma_range_median}`
      );
    }
    console.log('  BOUNDS:', JSON.stringify(inter.bounds));
  } else if (mode === 'adapt' && args.render && (args.bounds || args.ref)) {
    const ren = analyzeVideoVisuals(args.render);
    let boundsObj;
    if (args.bounds) {
      boundsObj = JSON.parse(fs.readFileSync(args.bounds, 'utf8'));
    } else {
      const refA = analyzeVideoVisuals(args.ref);
      boundsObj = computeIntersectionBounds([{ slug: path.basename(args.ref, path.extname(args.ref)), role: 'primary', ...refA }]);
      console.log('  NOTE: Single-reference ±25% fallback active (no --bounds intersection file provided).');
    }
    const res = evaluateAdaptBounds(ren.summary, boundsObj);
    const sheetOut = path.join(outDir, 'render_visual_overview.jpg');
    build8FrameSheet(args.render, args['render-label'] || 'OUT', '0x1d3557', sheetOut);
    const report = {
      mode: 'adapt-v3.1',
      verdict: res.verdict,
      fallback_single_ref: Boolean(boundsObj.fallback_single_ref),
      issues: res.issues,
      bounds: boundsObj.bounds,
      render_visual: ren.summary,
      visual_sheet: sheetOut,
    };
    fs.writeFileSync(path.join(outDir, 'qa_visual_report.json'), JSON.stringify(report, null, 2));
    if (report.verdict === 'FAIL') process.exitCode = 1;
    const s = ren.summary;
    console.log(`VISUAL QA (ADAPT v3.1): ${res.verdict}`);
    console.log(
      `  RENDER: elem=${s.visible_elements_median}/${s.visible_elements_p90} | tb=${s.text_bands_median}/${s.text_bands_p90}` +
      ` | typeH=${s.hero_type_h_pct_p75}%H | fill=${s.fg_fill_pct_median}%/${s.fg_fill_pct_p90}%` +
      ` | spanW=${s.hero_span_w_p90}% | vivid=${s.vivid_pixel_pct_p90}% | bg=${s.bg_luma_median} | lumaR=${s.luma_range_median}`
    );
    console.log(`  SHEET : ${sheetOut}`);
    if (res.issues.length) console.log('  ISSUES:\n   - ' + res.issues.join('\n   - '));
  } else if (args.ref && args.render) {
    // Remake mode (v4.3.0 GA behavior preserved intact)
    const refRes = analyzeVideoVisuals(args.ref);
    const renRes = analyzeVideoVisuals(args.render);
    const parity = evaluateRemakeParity(refRes.summary, renRes.summary);
    const refLabel = args['ref-label'] || 'REF';
    const renLabel = args['render-label'] || 'OUT';
    const rPng = path.join(outDir, '_ref.png');
    const oPng = path.join(outDir, '_out.png');
    const sheetOut = path.join(outDir, 'synced_compare_sheet.jpg');
    const renInfo = probeVideo(args.render);
    const dims = tileDimsForAspect(renInfo.width, renInfo.height);
    build8FrameSheet(args.ref, refLabel, '0x10402a', rPng, dims);
    build8FrameSheet(args.render, renLabel, '0x3b1d52', oPng, dims);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', rPng, '-i', oPng, '-filter_complex', 'vstack=inputs=2', '-q:v', '3', sheetOut]);
    fs.rmSync(rPng, { force: true });
    fs.rmSync(oPng, { force: true });

    const report = {
      mode: 'remake',
      verdict: parity.verdict,
      issues: parity.issues,
      ratios: parity.ratios,
      ref_visual: refRes.summary,
      render_visual: renRes.summary,
      visual_sheet: sheetOut,
    };
    fs.writeFileSync(path.join(outDir, 'qa_visual_report.json'), JSON.stringify(report, null, 2));
    if (report.verdict === 'FAIL') process.exitCode = 1;
    console.log(`VISUAL QA (REMAKE): ${report.verdict}`);
    console.log(`  REF   : fill(med/p90)=${refRes.summary.fg_fill_pct_median}%/${refRes.summary.fg_fill_pct_p90}% | spanP90=${refRes.summary.hero_span_w_p90}%W x ${refRes.summary.hero_span_h_p90}%H | edge=${refRes.summary.edge_richness_median} | luma=${refRes.summary.luma_range_median} | vividP90=${refRes.summary.vivid_pixel_pct_p90}%`);
    console.log(`  RENDER: fill(med/p90)=${renRes.summary.fg_fill_pct_median}%/${renRes.summary.fg_fill_pct_p90}% | spanP90=${renRes.summary.hero_span_w_p90}%W x ${renRes.summary.hero_span_h_p90}%H | edge=${renRes.summary.edge_richness_median} | luma=${renRes.summary.luma_range_median} | vividP90=${renRes.summary.vivid_pixel_pct_p90}%`);
    console.log(`  SHEET : ${sheetOut}`);
    if (report.issues.length) console.log('  ISSUES:\n   - ' + report.issues.join('\n   - '));
  } else {
    console.error(
      'Usage:\n' +
      '  node qa-visual.mjs --extract <ref.mp4> --out <dir>\n' +
      '  node qa-visual.mjs --intersect <ref1.mp4>,<ref2.mp4>,<ref3.mp4> --out <dir>\n' +
      '  node qa-visual.mjs --mode remake --ref <ref.mp4> --render <out.mp4> --out <dir>\n' +
      '  node qa-visual.mjs --mode adapt --render <out.mp4> --bounds <multi_ref_v3_1_bounds.json> --out <dir>'
    );
    process.exit(1);
  }
}

if (process.argv[1] && fs.existsSync(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
