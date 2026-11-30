import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPitchYin, pitchShiftPreservingDuration, stabilizePitchBaseline } from '../src/engine/dsp.ts';
import { runVoiceDriftVerification } from '../src/engine/verification.ts';
import { DEFAULT_PIPELINE_CONFIG } from '../src/data/blueprintData.ts';
import type { PipelineConfig } from '../src/engine/types.ts';

const SR = 48000;

/** Harmonic voiced test signal with slight vibrato, like the synthesized narration. */
function voice(f0: number, sec: number): Float32Array {
  const out = new Float32Array(Math.floor(sec * SR));
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (f0 + 2 * Math.sin(2 * Math.PI * 0.7 * t))) / SR;
    out[i] = 0.3 * Math.sin(phase) + 0.15 * Math.sin(2 * phase) + 0.08 * Math.sin(3 * phase);
  }
  return out;
}

function rms(a: Float32Array, from: number, to: number): number {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, to - from));
}

describe('pitchShiftPreservingDuration (BUG-08)', () => {
  for (const [from, factor] of [[170, 0.86], [140, 1.07], [120, 1.16]] as const) {
    test(`${from} Hz × ${factor} lands on ${(from * factor).toFixed(1)} Hz with the same length`, () => {
      const src = voice(from, 1.5);
      const out = pitchShiftPreservingDuration(src, SR, factor);
      assert.equal(out.length, src.length);
      const f0 = detectPitchYin(out, SR).medianF0Hz;
      assert.ok(Math.abs(f0 - from * factor) < 2.5, `measured ${f0} Hz, expected ${from * factor}`);
    });
  }

  test('does not fade the start or leave a silent tail', () => {
    const src = voice(170, 1);
    const out = pitchShiftPreservingDuration(src, SR, 0.86);
    const edge = Math.floor(0.006 * SR);
    const body = rms(src, 0, src.length);
    assert.ok(rms(out, 0, edge) > 0.6 * body, `start rms ${rms(out, 0, edge)} vs ${body}`);
    assert.ok(rms(out, out.length - edge, out.length) > 0.6 * body, 'tail is not silent');
  });

  test('factor 1 returns the signal unchanged', () => {
    const src = voice(150, 0.5);
    assert.equal(pitchShiftPreservingDuration(src, SR, 1), src);
  });
});

describe('stabilizePitchBaseline (BUG-08)', () => {
  test('moves a drifting chunk toward the anchor instead of away from it', () => {
    const { measuredF0Hz } = stabilizePitchBaseline(voice(170, 1.5), SR, 140, 8);
    // ratio is clamped to 0.86, so 170 Hz can only come down to ~146 Hz
    assert.ok(Math.abs(measuredF0Hz - 170 * 0.86) < 2.5, `measured ${measuredF0Hz}`);
  });

  test('pulls a moderate drift back inside the corridor', () => {
    const { measuredF0Hz } = stabilizePitchBaseline(voice(150, 1.5), SR, 140, 8);
    assert.ok(Math.abs(measuredF0Hz - 140) < 3, `measured ${measuredF0Hz}`);
  });
});

describe('voice-drift gate with Architecture B (BUG-08)', () => {
  test('stateless anchored TTS keeps every chunk within ±8 Hz of the anchor', () => {
    const config = { ...DEFAULT_PIPELINE_CONFIG, architecture: 'stateless_anchored_tts' } as PipelineConfig;
    const report = runVoiceDriftVerification(null, config, 24);
    const f0Gate = report.gates.find((g) => g.name === 'F0 Pitch Baseline Stability');
    assert.ok(f0Gate?.passed, `F0 gate measured ${f0Gate?.measured}`);
  });
});
