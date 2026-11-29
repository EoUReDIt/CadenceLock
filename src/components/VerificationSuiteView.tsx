import { useState } from 'react';
import { CheckCircle2, Copy, Play, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import type {
  CanonicalAnchor,
  FallbackVerificationReport,
  PipelineConfig,
  VoiceDriftVerificationReport,
} from '../engine/types';
import {
  runPipelineFallbackVerification,
  runVoiceDriftVerification,
} from '../engine/verification';

interface VerificationSuiteViewProps {
  anchor: CanonicalAnchor | null;
  config: PipelineConfig;
  driftReport: VoiceDriftVerificationReport | null;
  fallbackReport: FallbackVerificationReport | null;
  onDriftReport: (report: VoiceDriftVerificationReport) => void;
  onFallbackReport: (report: FallbackVerificationReport) => void;
}

export function VerificationSuiteView({
  anchor,
  config,
  driftReport,
  fallbackReport,
  onDriftReport,
  onFallbackReport,
}: VerificationSuiteViewProps) {
  const [sentenceCount, setSentenceCount] = useState<24 | 100>(24);
  const [runningDrift, setRunningDrift] = useState(false);
  const [runningFallback, setRunningFallback] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const handleRunDrift = () => {
    setRunningDrift(true);
    // Defer slightly so UI renders running state cleanly
    setTimeout(() => {
      try {
        const rep = runVoiceDriftVerification(anchor, config, sentenceCount);
        onDriftReport(rep);
      } finally {
        setRunningDrift(false);
      }
    }, 30);
  };

  const handleRunFallback = async () => {
    setRunningFallback(true);
    try {
      const rep = await runPipelineFallbackVerification(120);
      onFallbackReport(rep);
    } finally {
      setRunningFallback(false);
    }
  };

  const handleCopy = (cmd: string) => {
    void navigator.clipboard?.writeText(cmd);
    setCopiedCmd(cmd);
    setTimeout(() => setCopiedCmd(null), 1600);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between pb-6 border-b border-slate-200">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-slate-500">
            Section 7 Deterministic Verification Harness · Anchor: {anchor ? `${anchor.sourceName} (${anchor.medianF0Hz} Hz)` : 'Auto noisy-room stress reference'}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Zero-Drift & Pipeline Fallback Verification Gates
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Executes the exact deterministic checks modeled on PenguinCut’s verification harnesses directly against the active DSP pool, YIN F0 stabilizer, and stall watchdog.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {([24, 100] as const).map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => setSentenceCount(count)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  sentenceCount === count
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {count} Chunks
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleRunDrift}
            disabled={runningDrift}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>{runningDrift ? 'Running Drift Gate...' : 'Run Voice Drift Gate'}</span>
          </button>
        </div>
      </div>

      {/* Two Gate Cards Side-by-Side */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch">
        {/* Gate 1: verify:voice-drift */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-slate-500">npm run verify:voice-drift</p>
                <h2 className="mt-1 text-lg font-semibold text-slate-900">
                  01. Speaker Identity, F0 & Loudness Gate
                </h2>
              </div>

              {driftReport ? (
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 ${
                    driftReport.passed ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {driftReport.passed ? (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Passed</span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="w-4 h-4" />
                      <span>Failed</span>
                    </>
                  )}
                </span>
              ) : (
                <span className="text-xs text-slate-500 shrink-0">Not run yet</span>
              )}
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">
              Synthesizes {sentenceCount} consecutive chunks conditioned strictly on the immutable Canonical Anchor across noisy, expressive, and conversational variants, verifying cosine similarity &ge; 0.85, drift &le; 3%, F0 &le; &plusmn;8 Hz, and loudness &plusmn;0.5 LUFS.
            </p>

            {driftReport ? (
              <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                {driftReport.gates.map((gate) => (
                  <div key={gate.name} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{gate.name}</p>
                      <p className="text-xs text-slate-500 font-mono">Threshold {gate.threshold}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`text-xs font-mono font-semibold tabular-nums flex items-center justify-end gap-1.5 ${
                          gate.passed ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {gate.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{gate.measured}</span>
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center border-t border-b border-slate-200 bg-slate-50/50">
                <p className="text-sm font-medium text-slate-700">No drift telemetry recorded yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  Run the Voice Drift Gate to evaluate timbre centroid cosine similarity and F0 baseline lock.
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={() => handleCopy('npm run verify:voice-drift')}
              className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>
                {copiedCmd === 'npm run verify:voice-drift'
                  ? 'Copied CLI command'
                  : 'Copy CLI command'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleRunDrift}
              disabled={runningDrift}
              className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
            >
              {runningDrift ? 'Evaluating...' : 'Re-Run Drift Gate'}
            </button>
          </div>
        </section>

        {/* Gate 2: verify:audio-pipeline-fallback */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-slate-500">
                  npm run verify:audio-pipeline-fallback
                </p>
                <h2 className="mt-1 text-lg font-semibold text-slate-900">
                  02. Zero-Leak Surface & Stall Fallback Gate
                </h2>
              </div>

              {fallbackReport ? (
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 ${
                    fallbackReport.passed ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {fallbackReport.passed ? (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Passed</span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="w-4 h-4" />
                      <span>Failed</span>
                    </>
                  )}
                </span>
              ) : (
                <span className="text-xs text-slate-500 shrink-0">Not run yet</span>
              )}
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">
              Cycles 1,000 pooled AudioData handles to assert zero surface leaks, injects a deterministic WebGPU session stall to confirm watchdog teardown, and verifies RIFF/WAVE fallback integrity.
            </p>

            {fallbackReport ? (
              <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                {fallbackReport.gates.map((gate) => (
                  <div key={gate.name} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{gate.name}</p>
                      <p className="text-xs text-slate-500 font-mono">Threshold {gate.threshold}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`text-xs font-mono font-semibold tabular-nums flex items-center justify-end gap-1.5 ${
                          gate.passed ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {gate.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{gate.measured}</span>
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center border-t border-b border-slate-200 bg-slate-50/50">
                <p className="text-sm font-medium text-slate-700">No fallback audit recorded yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  Run the Pipeline Fallback Gate to validate zero AudioData leaks and clean stall recovery.
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={() => handleCopy('npm run verify:audio-pipeline-fallback')}
              className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>
                {copiedCmd === 'npm run verify:audio-pipeline-fallback'
                  ? 'Copied CLI command'
                  : 'Copy CLI command'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleRunFallback}
              disabled={runningFallback}
              className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
            >
              {runningFallback ? 'Simulating Stall...' : 'Run Fallback Gate'}
            </button>
          </div>
        </section>
      </div>

      {/* Per-Chunk Drift Telemetry Table */}
      {driftReport && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Per-Chunk Stress Telemetry ({driftReport.totalChunksTested} Chunks)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                Anchor Baseline: {driftReport.anchorF0Hz} Hz · Chunk 1 Sim: {driftReport.chunk1Similarity.toFixed(4)} · Final Chunk Sim: {driftReport.finalChunkSimilarity.toFixed(4)} · Drift: {driftReport.identityDriftPct}%
              </p>
            </div>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              Ran at {driftReport.ranAt}
            </span>
          </div>

          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <tr>
                  <th className="py-2.5 px-5">Chunk</th>
                  <th className="py-2.5 px-4">Source Stress Variant</th>
                  <th className="py-2.5 px-4 text-right">Cosine Sim</th>
                  <th className="py-2.5 px-4 text-right">F0 Median</th>
                  <th className="py-2.5 px-4 text-right">F0 Drift</th>
                  <th className="py-2.5 px-4 text-right">Pace</th>
                  <th className="py-2.5 px-4 text-right">Loudness</th>
                  <th className="py-2.5 px-5 text-right">Gate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs font-mono tabular-nums">
                {driftReport.samples.map((row) => (
                  <tr key={row.chunkNumber} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-5 text-slate-600">#{String(row.chunkNumber).padStart(3, '0')}</td>
                    <td className="py-2.5 px-4 font-sans text-slate-800">{row.sourceVariant}</td>
                    <td className="py-2.5 px-4 text-right text-slate-900">
                      {row.cosineSimilarity.toFixed(4)}
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-700">
                      {row.f0MedianHz.toFixed(1)} Hz
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-700">
                      {row.f0DriftHz >= 0 ? `+${row.f0DriftHz.toFixed(2)}` : row.f0DriftHz.toFixed(2)} Hz
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-700">{row.wpm.toFixed(1)} WPM</td>
                    <td className="py-2.5 px-4 text-right text-slate-700">{row.lufs.toFixed(2)} LUFS</td>
                    <td className="py-2.5 px-5 text-right font-sans font-medium">
                      <span className={row.passed ? 'text-emerald-700' : 'text-red-700'}>
                        {row.passed ? 'Pass' : 'Fail'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
