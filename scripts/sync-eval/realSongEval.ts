/**
 * Audio-alignment check on a real recording (no Gemini key needed).
 *
 *   ffmpeg -i song.oga -ac 2 -ar 44100 -f f32le song.f32
 *   npx tsx scripts/sync-eval/realSongEval.ts song.f32 scripts/sync-eval/gt_navy_anthem_lines.json
 *
 * The truth file lists the lyric lines with their start times (see README for how they were made).
 * Every prior-error scenario is run through finalizeSyncedLines without (before) and with (after)
 * the audio alignment.
 */
import fs from 'node:fs';
import { analyzeVocalActivity } from '../../src/utils/vocalAlign.ts';
import { finalizeSyncedLines } from '../../src/utils/syncPipeline.ts';
import { corruptPriors } from '../../src/utils/__fixtures__/synthSong.ts';
const raw = new Float32Array(fs.readFileSync(process.argv[2]).buffer.slice(0));
const n = raw.length / 2; const L = new Float32Array(n), R = new Float32Array(n);
for (let i = 0; i < n; i++) { L[i] = raw[2*i]; R[i] = raw[2*i+1]; }
const sr = 44100; const dur = n / sr;
const gt = JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) as Array<{text:string,start:number,end:number}>;
const t0 = performance.now();
const vocal = analyzeVocalActivity([L, R], sr);
console.log('dur', dur.toFixed(1), 'analysis ms', Math.round(performance.now()-t0), 'units', vocal.units.length, 'voiced', vocal.voicedSec.toFixed(1));
console.log('first units', vocal.units.slice(0,8).map(u=>`${u.start.toFixed(2)}-${u.end.toFixed(2)}(${u.strength})`).join(' '));
const truth = gt.map(l=>l.start);
for (const sc of ['exact','drift5','drift10','drift15','offset+3','offset-3','drift10_offset-3','missing30','jitter1s','shuffled','even','none'] as any[]) {
  const pri = corruptPriors(truth, sc, 9);
  const rawLines = gt.map((l,i)=>({ text: l.text, start: Number.isFinite(pri[i])?pri[i]:undefined, end: Number.isFinite(pri[i])?pri[i]+(l.end-l.start):undefined }));
  const b = finalizeSyncedLines({ rawLines, durationSec: dur, revealLeadMs: 0 });
  const a = finalizeSyncedLines({ rawLines, durationSec: dur, revealLeadMs: 0, vocal });
  const e = (ls:any[]) => truth.map((t,i)=>Math.abs(ls[i].start-t));
  const eb = e(b.lines), ea = e(a.lines);
  const m = (x:number[]) => (x.reduce((p,q)=>p+q,0)/x.length).toFixed(2);
  const w = (x:number[]) => x.filter(v=>v<=0.3).length + '/' + x.length;
  console.log(sc.padEnd(18), 'before', m(eb), w(eb), ' after', m(ea), w(ea), ' starts', a.lines.map(l=>l.start.toFixed(1)).join(','), a.report.audioAlign?.priorFit ? 'fit' : 'nofit', JSON.stringify(a.report.audioAlign?.debug), a.report.audioAlign?.reason ?? '');
}
console.log('truth ', truth.map(t=>t.toFixed(1)).join(','));
