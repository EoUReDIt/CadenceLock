import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPitchYin } from '../src/engine/dsp.ts';

const SR = 48000;

function tone(f0: number, harmonics: boolean, vibratoHz = 0): Float32Array {
  const out = new Float32Array(SR);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    phase += (2 * Math.PI * (f0 + vibratoHz * Math.sin((2 * Math.PI * 0.7 * i) / SR))) / SR;
    out[i] = harmonics
      ? 0.3 * Math.sin(phase) + 0.15 * Math.sin(2 * phase) + 0.08 * Math.sin(3 * phase)
      : 0.3 * Math.sin(phase);
  }
  return out;
}

describe('detectPitchYin accuracy (BUG-09)', () => {
  for (const f0 of [80, 100, 120, 130, 140, 170, 220, 300]) {
    test(`reads ${f0} Hz within 1% (sine, harmonic, and with ±2 Hz vibrato)`, () => {
      for (const [label, pcm] of [
        ['sine', tone(f0, false)],
        ['harmonic', tone(f0, true)],
        ['vibrato', tone(f0, true, 2)],
      ] as const) {
        const measured = detectPitchYin(pcm, SR).medianF0Hz;
        // One second of 0.7 Hz vibrato is under one cycle, so its true median is off-centre:
        // allow the vibrato depth (±2 Hz) there, and 1% for steady tones.
        const tolerance = label === 'vibrato' ? 2 : f0 * 0.01;
        assert.ok(Math.abs(measured - f0) < tolerance, `${label}: measured ${measured} Hz for ${f0} Hz`);
      }
    });
  }
});
