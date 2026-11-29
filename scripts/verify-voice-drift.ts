import { runVoiceDriftVerification } from '../src/engine/verification';
import type { PipelineConfig } from '../src/engine/types';

const defaultConfig: PipelineConfig = {
  architecture: 'golden_narrator_vc',
  inferenceTier: 'webgpu_browser',
  exportProfile: 'desktop_m4b_256k',
  masteringTarget: 'audiobook_18lufs',
  cleaningMode: 'speaking_isolation',
  targetLufs: -18,
  truePeakLimitDbtp: -1.5,
  f0LockMaxDriftHz: 8,
  crossfadeMs: 30,
  comfortNoiseDbfs: -60,
  enableDeEsser: true,
  backpressureThreshold: 32,
  localDaemonUrl: 'http://127.0.0.1:8080',
};

const report = runVoiceDriftVerification(null, defaultConfig, 100);

console.log('=== CadenceLock Deterministic Gate: verify:voice-drift ===');
console.log(`Chunks tested: ${report.totalChunksTested}`);
console.log(`Canonical Anchor F0: ${report.anchorF0Hz} Hz`);
for (const gate of report.gates) {
  console.log(`[${gate.passed ? 'PASS' : 'FAIL'}] ${gate.name}: ${gate.measured} (threshold ${gate.threshold})`);
}

if (!report.passed) {
  console.error('Voice drift verification failed.');
  process.exit(1);
}
console.log('All zero-drift narration gates passed.');
