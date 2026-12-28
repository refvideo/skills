#!/usr/bin/env node
/**
 * RefVideo Direct — Dual-Mode Anti-Clone & Copy/Brand Leakage QA Gate (v2 / v5.0)
 * Zero npm packages, zero Python, zero cross-file imports (safe for single-file curl execution).
 *
 * Modes:
 *   --mode adapt (default):
 *     1. Full-Frame polarity-invariant layout & edge DTW (`dtw_sim_mean`, `matched_ordered_shots`)
 *     2. Foreground-BBox Normalized layout & edge DTW (`bbox_dtw_sim`, `bbox_matched_shots`)
 *        — catches cross-aspect widget cloning (e.g., 1:1 -> 9:16)
 *     3. Source copy & brand leakage check via `--src <dir>` (WARN if no source was scanned)
 *
 *   --mode remake:
 *     Runs ONLY the copy & brand leakage sub-check (`--src <dir>` + `--forbidden "term1,term2"`)
 *     — skips structural shot-sequence DTW since Remake intentionally inherits the beat skeleton.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function parseArgs(argv) {
  const args = { mode: 'adapt', samples: 14 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      args[k] = v;
    }
  }
  args.samples = Number(args.samples || 14);
  args.mode = args.mode === 'remake' ? 'remake' : 'adapt';
  return args;
}

function probeDuration(mp4) {
  return parseFloat(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1', mp4,
  ], { encoding: 'utf8' }).trim());
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((p / 100) * (s.length - 1))))];
}

function walkSourceFiles(dir, out = []) {
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'out' || ent.name === 'dist') continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkSourceFiles(p, out);
    else if (/\.(tsx?|jsx?|mjs|cjs|html|css)$/i.test(ent.name)) out.push(p);
  }
  return out;
}

function deriveAutoForbidden(refPath) {
  if (!refPath) return [];
  const base = path.basename(refPath, path.extname(refPath))
    .replace(/^ref_/i, '')
    .replace(/-\d+$/, '');
  const generic = new Set(['launch', 'opener', 'motion', 'type', 'swiss', 'bauhaus', 'ui', 'video', 'demo', 'promo', 'brand', 'studio', 'minimal', 'dark', 'white', 'geometry', 'variable', 'final', 'ref']);
  const parts = base.split(/[-_]+/).filter((t) => t.length >= 4 && !generic.has(t.toLowerCase()));
  const out = [];
  if (parts.length >= 2) out.push(parts.slice(0, 2).join(' '));
  if (parts.length >= 1) out.push(parts[0]);
  return [...new Set(out)];
}

function runCopyLeakCheck(srcDir, forbiddenRaw, refPath) {
  const hits = [];
  const placeholders = ['lorem ipsum', 'placeholder text', 'insert copy here', 'your brand here', 'todo: copy'];
  const userTerms = (forbiddenRaw || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);
  const terms = userTerms.length ? userTerms : deriveAutoForbidden(refPath);
  const files = walkSourceFiles(srcDir);

  for (const fp of files) {
    const content = fs.readFileSync(fp, 'utf8');
    // Ignore comments/imports/paths; scan string literals and JSX text
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('import ')) return;
      const lower = line.toLowerCase();
      for (const ph of placeholders) {
        if (lower.includes(ph)) {
          hits.push({ file: path.relative(srcDir, fp), line: idx + 1, term: ph, kind: 'placeholder' });
        }
      }
      for (const term of terms) {
        const re = new RegExp(`(?:^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`, 'i');
        if (re.test(line)) {
          hits.push({ file: path.relative(srcDir, fp), line: idx + 1, term, kind: 'ref_brand_leak' });
        }
      }
    });
  }
  return { files_scanned: files.length, terms_checked: terms, hits };
}

function sigFromGray(buf, W, H) {
  const border = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x < 2 || x >= W - 2 || y < 2 || y >= H - 2) border.push(buf[y * W + x]);
    }
  }
  const bg = percentile(border, 50);
  const edges = new Float32Array(W * H);
  const fg = new Uint8Array(W * H);
  let fgTotal = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (Math.abs(buf[idx] - bg) > 18) { fg[idx] = 1; fgTotal++; }
      if (x > 0 && x < W - 1 && y > 0 && y < H - 1) {
        const gx = -buf[(y - 1) * W + (x - 1)] + buf[(y - 1) * W + (x + 1)] - 2 * buf[y * W + (x - 1)] + 2 * buf[y * W + (x + 1)] - buf[(y + 1) * W + (x - 1)] + buf[(y + 1) * W + (x + 1)];
        const gy = -buf[(y - 1) * W + (x - 1)] - 2 * buf[(y - 1) * W + x] - buf[(y - 1) * W + (x + 1)] + buf[(y + 1) * W + (x - 1)] + 2 * buf[(y + 1) * W + x] + buf[(y + 1) * W + (x + 1)];
        edges[idx] = Math.hypot(gx, gy);
      }
    }
  }
  const fgGrid = new Float32Array(64);
  const edgeGrid = new Float32Array(64);
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) {
      let fSum = 0, eSum = 0;
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const p = (by * 4 + dy) * W + (bx * 4 + dx);
          fSum += fg[p]; eSum += edges[p];
        }
      }
      fgGrid[by * 8 + bx] = fSum / 16;
      edgeGrid[by * 8 + bx] = eSum / 16;
    }
  }
  const hashBits = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      hashBits[y * 8 + x] = edgeGrid[y * 8 + x] >= edgeGrid[y * 8 + ((x + 1) % 8)] ? 1 : 0;
    }
  }
  return { fgGrid, edgeGrid, hashBits, fill: fgTotal / (W * H), fg, bg };
}

function cropToBbox32(buf, W, H, fg) {
  const xs = [], ys = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) if (fg[y * W + x]) { xs.push(x); ys.push(y); }
  }
  if (xs.length < 16) return buf;
  const x0 = Math.max(0, percentile(xs, 3));
  const x1 = Math.min(W - 1, percentile(xs, 97));
  const y0 = Math.max(0, percentile(ys, 3));
  const y1 = Math.min(H - 1, percentile(ys, 97));
  const cw = Math.max(4, x1 - x0 + 1), ch = Math.max(4, y1 - y0 + 1);
  const out = Buffer.alloc(32 * 32);
  for (let ny = 0; ny < 32; ny++) {
    const sy = Math.min(H - 1, Math.floor(y0 + (ny / 31) * (ch - 1)));
    for (let nx = 0; nx < 32; nx++) {
      const sx = Math.min(W - 1, Math.floor(x0 + (nx / 31) * (cw - 1)));
      out[ny * 32 + nx] = buf[sy * W + sx];
    }
  }
  return out;
}

function extractDualSignatures(mp4, N = 14) {
  const dur = probeDuration(mp4);
  const fullSigs = [], bboxSigs = [];
  for (let i = 0; i < N; i++) {
    const frac = 0.05 + (0.90 * i) / Math.max(1, N - 1);
    const ts = Math.min(dur - 0.05, Math.max(0.02, dur * frac));
    const buf64 = execFileSync('ffmpeg', [
      '-v', 'error', '-ss', ts.toFixed(3), '-i', mp4,
      '-frames:v', '1', '-vf', 'scale=64:64:flags=area', '-f', 'rawvideo', '-pix_fmt', 'gray', '-',
    ], { maxBuffer: 1024 * 1024 });
    if (buf64.length < 64 * 64) continue;
    const buf32 = Buffer.alloc(32 * 32);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        buf32[y * 32 + x] = (buf64[(2 * y) * 64 + (2 * x)] + buf64[(2 * y) * 64 + (2 * x + 1)] + buf64[(2 * y + 1) * 64 + (2 * x)] + buf64[(2 * y + 1) * 64 + (2 * x + 1)]) >> 2;
      }
    }
    fullSigs.push({ i, t: Math.round(ts * 100) / 100, ...sigFromGray(buf32, 32, 32) });

    const border64 = [];
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (x < 3 || x >= 61 || y < 3 || y >= 61) border64.push(buf64[y * 64 + x]);
    const bg64 = percentile(border64, 50);
    const fg64 = new Uint8Array(64 * 64);
    for (let k = 0; k < 64 * 64; k++) if (Math.abs(buf64[k] - bg64) > 18) fg64[k] = 1;
    bboxSigs.push({ i, t: Math.round(ts * 100) / 100, ...sigFromGray(cropToBbox32(buf64, 64, 64, fg64), 32, 32) });
  }
  return { dur, fullSigs, bboxSigs };
}

function cosineSim(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return (na < 1e-6 || nb < 1e-6) ? 0 : dot / (Math.sqrt(na) * Math.sqrt(nb));
}
function softIoU(a, b) {
  let inter = 0, uni = 0;
  for (let i = 0; i < a.length; i++) { inter += Math.min(a[i], b[i]); uni += Math.max(a[i], b[i]); }
  return uni > 1e-6 ? inter / uni : 0;
}
function hammingSim(a, b) {
  let same = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++;
  return same / a.length;
}
function frameSim(s1, s2) {
  return 0.30 * cosineSim(s1.fgGrid, s2.fgGrid) + 0.25 * softIoU(s1.fgGrid, s2.fgGrid) + 0.25 * cosineSim(s1.edgeGrid, s2.edgeGrid) + 0.10 * hammingSim(s1.hashBits, s2.hashBits) + 0.10 * (1 - Math.min(1, Math.abs(s1.fill - s2.fill) / 0.55));
}

function runDtw(refSigs, renSigs, matchThresh = 0.72) {
  const n = refSigs.length, m = renSigs.length;
  const simMat = Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => frameSim(refSigs[i], renSigs[j])));
  const band = Math.max(3, Math.floor(Math.max(n, m) * 0.28));
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(1e9));
  const prev = Array.from({ length: n + 1 }, () => new Int8Array(m + 1).fill(-1));
  dp[0][0] = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      if (Math.abs(i - j) > band) continue;
      const cost = 1 - simMat[i - 1][j - 1];
      const cands = [[dp[i - 1][j - 1], 0], [dp[i - 1][j] + 0.04, 1], [dp[i][j - 1] + 0.04, 2]];
      cands.sort((a, b) => a[0] - b[0]);
      dp[i][j] = cands[0][0] + cost;
      prev[i][j] = cands[0][1];
    }
  }
  const pathPairs = [];
  let i = n, j = m;
  while (i > 0 && j > 0) {
    pathPairs.push({ ref_idx: i - 1, ren_idx: j - 1, ref_t: refSigs[i - 1].t, ren_t: renSigs[j - 1].t, sim: Math.round(simMat[i - 1][j - 1] * 1000) / 1000 });
    const dir = prev[i][j];
    if (dir === 0) { i--; j--; } else if (dir === 1) i--; else j--;
  }
  pathPairs.reverse();
  const k = Math.min(n, m);
  let diagSum = 0;
  for (let idx = 0; idx < k; idx++) diagSum += simMat[idx][idx];
  const highMatches = [];
  let lastRef = -99, lastRen = -99;
  for (const p of pathPairs) {
    if (p.sim >= matchThresh && (p.ref_idx - lastRef >= 2 || p.ren_idx - lastRen >= 2)) {
      highMatches.push(p); lastRef = p.ref_idx; lastRen = p.ren_idx;
    }
  }
  return {
    dtw_sim_mean: Math.round((pathPairs.reduce((a, b) => a + b.sim, 0) / Math.max(1, pathPairs.length)) * 1000) / 1000,
    diag_sim_mean: Math.round((diagSum / Math.max(1, k)) * 1000) / 1000,
    max_frame_sim: Math.round(Math.max(...pathPairs.map((p) => p.sim)) * 1000) / 1000,
    matched_ordered_shots: highMatches.length,
    high_match_pairs: highMatches,
  };
}

function main() {
  const args = parseArgs(process.argv);
  if (args.mode === 'adapt' && (!args.ref || !args.render)) {
    console.error('Usage: qa-clone.mjs --mode adapt|remake --ref <ref.mp4> --render <out.mp4> --out <dir> [--src <src_dir>] [--forbidden "a,b"]');
    process.exitCode = 1;
    return;
  }
  const outDir = args.out || '/tmp/qa_clone';
  fs.mkdirSync(outDir, { recursive: true });
  const issues = [];
  const leak = runCopyLeakCheck(args.src, args.forbidden, args.ref);
  if (!leak.files_scanned) {
    issues.push('WARN_NO_SOURCE_FILES: No source files scanned. Pass --src with a directory containing JS, TS, JSX, TSX, MJS, CJS, HTML or CSS.');
  }
  if (leak.hits.length > 0) {
    issues.push(`FAIL_COPY_OR_BRAND_LEAK: ${leak.hits.length} hit(s) in source (${leak.hits.slice(0, 5).map((h) => `${h.file}:${h.line} [${h.term}]`).join('; ')})`);
  }

  // Remake deliberately shares the reference structure, so DTW only applies to Adapt.
  let sequence;
  if (args.mode === 'adapt') {
    const refData = extractDualSignatures(args.ref, args.samples);
    const renData = extractDualSignatures(args.render, args.samples);
    const fullDtw = runDtw(refData.fullSigs, renData.fullSigs, 0.72);
    const bboxDtw = runDtw(refData.bboxSigs, renData.bboxSigs, 0.78);
    if (fullDtw.dtw_sim_mean >= 0.62 || fullDtw.diag_sim_mean >= 0.61) {
      issues.push(`FAIL_STRUCTURAL_SEQUENCE_CLONE: dtw_sim=${fullDtw.dtw_sim_mean}, diag_sim=${fullDtw.diag_sim_mean}`);
    } else if (fullDtw.dtw_sim_mean >= 0.55) {
      issues.push(`WARN_MODERATE_SEQUENCE_OVERLAP: dtw_sim=${fullDtw.dtw_sim_mean}`);
    }
    if (fullDtw.matched_ordered_shots >= 3) {
      issues.push(`FAIL_ORDERED_SHOT_CLONE: ${fullDtw.matched_ordered_shots} ordered shots match REF layout`);
    } else if (fullDtw.matched_ordered_shots >= 2) {
      issues.push(`WARN_ORDERED_SHOT_OVERLAP: ${fullDtw.matched_ordered_shots} ordered shots resemble REF`);
    }
    if (bboxDtw.dtw_sim_mean >= 0.74 && bboxDtw.matched_ordered_shots >= 4) {
      issues.push(`FAIL_CROSS_ASPECT_WIDGET_CLONE: bbox_dtw=${bboxDtw.dtw_sim_mean}, bbox_shots=${bboxDtw.matched_ordered_shots}`);
    }
    sequence = { ...fullDtw, bbox_dtw_sim: bboxDtw.dtw_sim_mean, bbox_matched_shots: bboxDtw.matched_ordered_shots };
  }
  const verdict = issues.some((x) => x.startsWith('FAIL_')) ? 'FAIL' : (issues.length ? 'WARN' : 'PASS');
  const report = { mode: args.mode, verdict, issues, ...sequence, copy_leak: leak };
  fs.writeFileSync(path.join(outDir, 'qa_clone_report.json'), JSON.stringify(report, null, 2));
  if (verdict === 'FAIL') process.exitCode = 1;
  if (sequence) {
    console.log(`CLONE QA (ADAPT v2): ${verdict} | full_dtw=${sequence.dtw_sim_mean} (shots=${sequence.matched_ordered_shots}) | bbox_dtw=${sequence.bbox_dtw_sim} (shots=${sequence.bbox_matched_shots}) | leak_hits=${leak.hits.length}`);
  } else {
    console.log(`CLONE QA (REMAKE COPY-LEAK ONLY): ${verdict} | files=${leak.files_scanned} | hits=${leak.hits.length}`);
  }
  if (issues.length) console.log('  ISSUES:\n   - ' + issues.join('\n   - '));
}

if (process.argv[1] && fs.existsSync(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
