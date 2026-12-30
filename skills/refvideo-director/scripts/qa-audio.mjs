#!/usr/bin/env node
// Node >=18, ffmpeg + ffprobe. The sibling inspector supplies shared measurements.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { inspectAudio, alignAudio } from './inspect-motion.mjs';

const usage = `node qa-audio.mjs --render <final.mp4> --out <dir> [--ref <ref.mp4>]
  [--expect required|silent|auto] [--motion <qa_motion_report.json>] [--hits 3.7,8,12]
node qa-audio.mjs --music <track> --out <dir> [--hit 3.7 --duration 14]
All times in seconds. Positive deltas mean sound after picture.`;

export function evaluateSound(audio, reference, expect, times = []) {
  const failures = [], warnings = [];
  const audible = audio.has_audio && !audio.silent;
  if (expect === 'required' && !audible) failures.push(audio.has_audio ? 'SILENT_TRACK' : 'MISSING_TRACK');
  if (expect === 'silent' && audible) failures.push('UNEXPECTED_AUDIO');
  if (expect === 'auto' && !audible) warnings.push('CONFIRM_SILENCE');
  if (audible) {
    if (audio.true_peak_dbtp == null) warnings.push('PEAK_UNAVAILABLE');
    else if (audio.true_peak_dbtp >= 0) warnings.push('POSSIBLE_CLIPPING');
    if (audio.analysis_peak_dbfs < -60) warnings.push('VERY_LOW_SIGNAL');
    const end = audio.duration + audio.offset_s;
    if (audio.video_duration_s && Math.abs(end - audio.video_duration_s) > 0.25) warnings.push('CHECK_AUDIO_END');
    if (audio.tail_dbfs > -26) warnings.push('CHECK_ABRUPT_END');
    if (audio.silences.some(([a,b]) => b-a > Math.max(1, audio.duration * 0.2))) warnings.push('CHECK_LONG_SILENCE');
    if (reference?.loudness_lufs != null && audio.loudness_lufs != null &&
        Math.abs(audio.loudness_lufs - reference.loudness_lufs) > 6) warnings.push('LOUDNESS_DIFF');
  }
  if (reference?.error) warnings.push('REFERENCE_UNAVAILABLE');
  return {
    verdict: failures.length ? 'FAIL' : warnings.length ? 'WARN' : 'PASS', failures, warnings,
    expect, audio, reference_lufs: reference?.loudness_lufs ?? null,
    // Distances are descriptive. A musical cue or a deliberate pause need not coincide with a cut.
    alignment: alignAudio(audio, times),
  };
}

// Try offsets that put a measured beat on a chosen picture hit. Prefer an
// energy lift with usable audio under the opening. Never move the picture.
export function fitMusic(audio, hit, duration) {
  const energy = t => audio.energy_curve[Math.max(0,Math.floor(t*10))]?.dbfs ?? -120;
  const options = [];
  for (const beat of audio.beats) {
    const start = Math.round((beat-hit)*1000)/1000;
    if (start < 0 || start+duration > audio.duration+0.001) continue;
    const lift = energy(beat+0.05)-energy(beat-0.25);
    const score = Math.max(-20, Math.min(20, lift)) + energy(beat+0.05) * 0.5 + Math.max(-60, energy(start+0.05)) * 0.25;
    options.push({ start_s: start, hit_s: hit, source_beat_s: beat, score: Number(score.toFixed(2)) });
  }
  return options.sort((a,b)=>b.score-a.score).slice(0,5);
}

function run() {
  const names = ['out','render','ref','expect','motion','hits','music','hit','duration'];
  const options = Object.fromEntries(names.map(name => [name, { type: 'string' }]));
  const { values: v } = parseArgs({ options: { ...options, help: {type:'boolean',short:'h'} } });
  if (v.help) { console.log(usage); return; }
  const expect = v.expect ?? 'auto';
  if (!v.out || !!v.render === !!v.music || !['required','silent','auto'].includes(expect)) throw new Error(usage);
  fs.mkdirSync(v.out, { recursive: true });
  const out = path.join(v.out, v.music ? 'music_profile.json' : 'qa_audio_report.json');
  fs.rmSync(out, {force:true});
  const save = obj => fs.writeFileSync(out, JSON.stringify(obj,null,2));
  let audio;
  try {
    audio = inspectAudio(v.render || v.music);
  } catch (err) {
    save({verdict:'FAIL', failures:['AUDIO_PROBE_OR_DECODE_ERROR'], error:err.message});
    throw err;
  }
  if (v.music) {
    if (!audio.has_audio || audio.silent) throw new Error('No audible music track');
    if (v.hit != null || v.duration != null) {
      const h = Number(v.hit), d = Number(v.duration);
      if (!v.hit?.trim() || !Number.isFinite(d) || !(h >= 0 && h < d)) throw new Error(usage);
      audio.candidates = fitMusic(audio,h,d);
    }
    save(audio);
    console.log('Music profile:',out,'| offsets:',audio.candidates ?? 'not requested');
    return;
  }
  let ref;
  if (v.ref) {
    try { ref = inspectAudio(v.ref); }
    catch (err) { ref = {error:err.message}; console.warn(err.message); }
  }
  const times = v.hits == null ? [] : v.hits.split(',').map(s => s.trim() ? Number(s) : NaN);
  if (v.motion) {
    const motion = JSON.parse(fs.readFileSync(v.motion,'utf8'));
    if (!Array.isArray(motion.render_seams)) throw new Error('Expected qa_motion_report.json with render_seams');
    times.push(...motion.render_seams.map(s => s.t_peak));
  }
  if (times.some(t => !Number.isFinite(t) || t<0 || (audio.video_duration_s && t>audio.video_duration_s+0.05))) {
    throw new Error('Invalid time or motion report from another render');
  }
  const result = evaluateSound(audio,ref,expect,[...new Set(times)].sort((a,b)=>a-b));
  save(result);
  console.log('Audio QA:',result.verdict,...result.failures,...result.warnings,'|',out);
  if (result.verdict === 'FAIL') process.exitCode = 1;
}

if (process.argv[1] && fs.existsSync(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { run(); } catch (err) { console.error(err.message); process.exitCode = 2; }
}
