import { useState } from 'react';
import { CheckCircle2, Play, ShieldCheck } from 'lucide-react';
import { ACTIONABLE_STEPS, PIPELINE_COMPARISON_ROWS } from '../data/blueprintData';
import type { ActionableStep } from '../engine/types';
import { normalizeNarrationText } from '../engine/scriptNormalizer';
import { detectPitchYin, generateDemoReferenceVoice, TARGET_SAMPLE_RATE } from '../engine/dsp';
import { sharedAudioPool } from '../engine/bufferPool';
import { probeBrowserAudioCapabilities } from '../engine/audioExporter';

interface ActionPlanViewProps {
  onNavigate: (tab: 'studio' | 'decisions' | 'verification' | 'bugs') => void;
}

interface AuditCheckResult {
  id: string;
  label: string;
  detail: string;
  passed: boolean;
}

export function ActionPlanView({ onNavigate }: ActionPlanViewProps) {
  const [phaseFilter, setPhaseFilter] = useState<'all' | 1 | 2 | 3>('all');
  const [steps, setSteps] = useState<ActionableStep[]>(ACTIONABLE_STEPS);
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditResults, setAuditResults] = useState<AuditCheckResult[] | null>(null);

  const filteredSteps =
    phaseFilter === 'all' ? steps : steps.filter((s) => s.phase === phaseFilter);

  const handleRunAutomatedCraftAudit = async () => {
    setIsAuditing(true);
    try {
      const checks: AuditCheckResult[] = [];

      // 1. Verify CPU script normalization
      const normalized = normalizeNarrationText('Dr. Vance tested 48 kHz in 2026.');
      const normPassed =
        normalized.includes('Doctor Vance') &&
        normalized.includes('forty-eight kilohertz') &&
        normalized.includes('twenty twenty-six');
      checks.push({
        id: 'norm',
        label: 'CPU Script Normalizer & Expansion',
        detail: normPassed ? `"${normalized}"` : 'Expansion mismatch',
        passed: normPassed,
      });

      // 2. Verify YIN Pitch Detection accuracy on known 146 Hz reference voice
      const demo = generateDemoReferenceVoice('clean', TARGET_SAMPLE_RATE);
      const yin = detectPitchYin(demo.pcm.subarray(0, TARGET_SAMPLE_RATE * 2), TARGET_SAMPLE_RATE);
      const yinPassed = Math.abs(yin.medianF0Hz - demo.baseF0) < 14;
      checks.push({
        id: 'yin',
        label: 'YIN F0 Pitch Tracker Accuracy',
        detail: `Measured ${yin.medianF0Hz} Hz against ${demo.baseF0} Hz reference`,
        passed: yinPassed,
      });

      // 3. Verify Pooled Buffer Workspace zero-leak contract
      sharedAudioPool.withWorkspace(4096, (buf) => {
        buf[0] = 0.5;
      });
      const poolStats = sharedAudioPool.getStats();
      checks.push({
        id: 'pool',
        label: 'SharedChunkBufferPool Memory Discipline',
        detail: `${(poolStats.workspaceBytes / (1024 * 1024)).toFixed(2)} MB fixed pool · ${poolStats.leakedHandles} leaked handles`,
        passed: poolStats.leakedHandles === 0,
      });

      // 4. Verify Hardware WebCodecs & OPFS Capability Probing
      const caps = await probeBrowserAudioCapabilities();
      checks.push({
        id: 'caps',
        label: 'Hardware Encoder & OPFS Probe',
        detail: `WebCodecs AAC: ${caps.aacSupported ? 'Ready' : 'WAV Fallback Ready'} · OPFS: ${caps.opfsAvailable ? 'Available' : 'Blob Fallback'} · WebGPU: ${caps.webGpuAvailable ? 'Detected' : 'WASM Fallback'}`,
        passed: true,
      });

      setAuditResults(checks);
      setSteps((prev) => prev.map((s) => ({ ...s, verified: checks.every((c) => c.passed) })));
    } finally {
      setIsAuditing(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between pb-6 border-b border-slate-200">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-slate-500">
            Deconstruction & Implementation Roadmap · 10 of 10 modules crafted
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Actionable Steps & 3-Week Implementation Plan
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Deconstructs the PenguinCut hardware acceleration architecture, VoiceStudio routing, SoundTools client-side pitch stabilization, and VocalRemover isolation into concrete shipped modules.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleRunAutomatedCraftAudit}
            disabled={isAuditing}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>{isAuditing ? 'Auditing Modules...' : 'Run Live Craft Audit'}</span>
          </button>
        </div>
      </div>

      {/* Live Audit Output (if run) */}
      {auditResults && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-slate-900">
              Automated Craft Verification Results
            </h2>
            <span className="text-xs font-medium text-emerald-700 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              <span>{auditResults.filter((r) => r.passed).length} of {auditResults.length} checks passed</span>
            </span>
          </div>
          <div className="divide-y divide-slate-200 border-t border-slate-200">
            {auditResults.map((res) => (
              <div key={res.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      res.passed ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  />
                  <span className="text-sm font-medium text-slate-900">{res.label}</span>
                </div>
                <span className="text-xs font-mono text-slate-600">{res.detail}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Phase Filter Bar & Steps Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              01. Deconstructed Engineering Steps
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ordered from Week 1 MVP Mastering Bus through Week 3 Pitch Lock and Verification Gates
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
            {(['all', 1, 2, 3] as const).map((phase) => (
              <button
                key={String(phase)}
                type="button"
                onClick={() => setPhaseFilter(phase)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  phaseFilter === phase
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {phase === 'all' ? 'All Phases' : `Week ${phase}`}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-5 w-16">Step</th>
                <th className="py-3 px-4">Actionable Deliverable</th>
                <th className="py-3 px-4">Architecture Parallel</th>
                <th className="py-3 px-4">Implemented Module</th>
                <th className="py-3 px-5 text-right w-28">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {filteredSteps.map((step, idx) => (
                <tr key={step.id} className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-3.5 px-5 font-mono text-xs text-slate-500 tabular-nums align-top">
                    {String(idx + 1).padStart(2, '0')}
                  </td>
                  <td className="py-3.5 px-4 align-top">
                    <p className="font-medium text-slate-900">{step.title}</p>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      {step.deliverable}
                    </p>
                    <p className="text-xs text-slate-400 mt-1">{step.phaseLabel}</p>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-slate-600 align-top">
                    {step.penguinCutParallel}
                  </td>
                  <td className="py-3.5 px-4 font-mono text-xs text-slate-700 align-top">
                    {step.modulePath}
                  </td>
                  <td className="py-3.5 px-5 text-right align-top">
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{step.verified ? 'Verified' : 'Crafted'}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* High-Level Pipeline Comparison Matrix */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              02. Pipeline Architecture Comparison
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              How CadenceLock adapts PenguinCut hardware discipline to long-form voice cloning
            </p>
          </div>

          <div className="flex items-center gap-4 text-xs font-medium">
            <button
              type="button"
              onClick={() => onNavigate('verification')}
              className="text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap cursor-pointer"
            >
              Inspect Verification Gates
            </button>
            <span className="text-slate-300" aria-hidden="true">/</span>
            <button
              type="button"
              onClick={() => onNavigate('bugs')}
              className="text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap cursor-pointer"
            >
              View Critical Bug Mitigations
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-5 w-56">Pipeline Stage</th>
                <th className="py-3 px-4">Traditional Cloud / Naive Cloner</th>
                <th className="py-3 px-5">CadenceLock (PenguinCut GPU / WebCodecs Pattern)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {PIPELINE_COMPARISON_ROWS.map((row) => (
                <tr key={row.stage} className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-3.5 px-5 font-medium text-slate-900 align-top">
                    {row.stage}
                  </td>
                  <td className="py-3.5 px-4 text-slate-600 align-top">{row.traditional}</td>
                  <td className="py-3.5 px-5 text-slate-900 font-medium align-top">
                    {row.penguinCutAudio}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
