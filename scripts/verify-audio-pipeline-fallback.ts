import { runPipelineFallbackVerification } from '../src/engine/verification';

async function main() {
  const report = await runPipelineFallbackVerification(150);

  console.log('=== CadenceLock Deterministic Gate: verify:audio-pipeline-fallback ===');
  console.log(`Pooled AudioData cycles: ${report.cyclesTested}`);
  for (const gate of report.gates) {
    console.log(`[${gate.passed ? 'PASS' : 'FAIL'}] ${gate.name}: ${gate.measured} (threshold ${gate.threshold})`);
  }

  if (!report.passed) {
    console.error('Audio pipeline fallback verification failed.');
    process.exit(1);
  }
  console.log('All memory-discipline and fallback recovery gates passed.');
}

void main();
