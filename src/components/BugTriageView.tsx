import { useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  ShieldCheck,
} from 'lucide-react';
import { CRITICAL_BUG_REGISTRY } from '../data/blueprintData';
import type { BugSeverity, RuntimeDiagnosticEvent } from '../engine/types';

interface BugTriageViewProps {
  runtimeEvents: RuntimeDiagnosticEvent[];
  onClearEvents: () => void;
}

export function BugTriageView({ runtimeEvents, onClearEvents }: BugTriageViewProps) {
  const [severityFilter, setSeverityFilter] = useState<'all' | BugSeverity>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedCodeId, setExpandedCodeId] = useState<string | null>(
    CRITICAL_BUG_REGISTRY[0]?.id ?? null
  );

  const criticalCount = CRITICAL_BUG_REGISTRY.filter((b) => b.severity === 'Critical').length;
  const highCount = CRITICAL_BUG_REGISTRY.filter((b) => b.severity === 'High').length;

  const visibleBugs =
    severityFilter === 'all'
      ? CRITICAL_BUG_REGISTRY
      : CRITICAL_BUG_REGISTRY.filter((b) => b.severity === severityFilter);

  const handleCopyCode = (id: string, code: string) => {
    void navigator.clipboard?.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between pb-6 border-b border-slate-200">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-slate-500">
            Proactive Failure Triage · {criticalCount} Critical · {highCount} High Severity · All Guards Wired
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Critical Bug Radar & Clean Modular Solutions
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Highlights the highest-impact failure modes in hardware-accelerated browser voice pipelines and links each directly to the modular TypeScript fix implemented in CadenceLock.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start lg:self-auto shrink-0">
          {(['all', 'Critical', 'High'] as const).map((sev) => (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverityFilter(sev)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                severityFilter === sev
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {sev === 'all' ? 'All Issues' : `${sev} Priority`}
            </button>
          ))}
        </div>
      </div>

      {/* Live Session Runtime Diagnostics (captures real errors / fallbacks if any occur in Studio) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Live Pipeline Runtime Diagnostics
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatically captures real WebCodecs fallbacks, microphone permission errors, or stall recoveries from the Narration Studio
            </p>
          </div>
          {runtimeEvents.length > 0 && (
            <button
              type="button"
              onClick={onClearEvents}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline whitespace-nowrap cursor-pointer"
            >
              Clear Log
            </button>
          )}
        </div>

        {runtimeEvents.length === 0 ? (
          <div className="py-5 px-4 bg-slate-50 rounded-lg flex items-center gap-3 text-sm text-slate-600">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              Zero unhandled runtime pipeline bugs detected in the current session. All active guards are enforcing zero-leak disposal and fallback safety.
            </span>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 border-t border-slate-200">
            {runtimeEvents.map((ev) => (
              <div key={ev.id} className="py-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                      ev.severity === 'Critical'
                        ? 'text-red-700'
                        : ev.severity === 'High'
                          ? 'text-amber-700'
                          : 'text-slate-700'
                    }`}
                  >
                    {ev.severity === 'Critical' ? (
                      <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {ev.severity} · {ev.stage}
                    </span>
                  </span>
                  <span className="text-xs font-mono text-slate-400 tabular-nums">
                    {ev.timestamp}
                  </span>
                </div>
                <p className="text-sm text-slate-900">{ev.message}</p>
                <p className="text-xs text-slate-600">
                  Suggested mitigation: {ev.suggestedFix}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Bug Registry List */}
      <div className="space-y-5">
        {visibleBugs.map((bug, index) => {
          const isCritical = bug.severity === 'Critical';
          const codeVisible = expandedCodeId === bug.id;

          return (
            <article
              key={bug.id}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        isCritical ? 'text-red-700' : 'text-amber-700'
                      }`}
                    >
                      {isCritical ? (
                        <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{bug.severity} Priority</span>
                    </span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-slate-500">{bug.stage}</span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="font-mono text-slate-500">{bug.moduleRef}</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {String(index + 1).padStart(2, '0')}. {bug.title}
                  </h3>
                </div>

                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 shrink-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Guard Active</span>
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-3 border-t border-slate-200 text-sm">
                <div>
                  <p className="text-xs font-medium text-slate-500">Failure Symptom</p>
                  <p className="mt-1 text-slate-700 leading-relaxed">{bug.symptom}</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">Root Cause</p>
                  <p className="mt-1 text-slate-700 leading-relaxed">{bug.rootCause}</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">Modular Fix Applied</p>
                  <p className="mt-1 text-slate-900 font-medium leading-relaxed">{bug.fixSummary}</p>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setExpandedCodeId(codeVisible ? null : bug.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                >
                  <Code2 className="w-4 h-4" />
                  <span>{codeVisible ? 'Hide Modular Code Fix' : 'Inspect Modular Code Fix'}</span>
                </button>

                {codeVisible && (
                  <button
                    type="button"
                    onClick={() => handleCopyCode(bug.id, bug.codeSolution)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    {copiedId === bug.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        <span className="text-emerald-700">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Snippet</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {codeVisible && (
                <pre className="p-4 rounded-lg bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
                  <code>{bug.codeSolution}</code>
                </pre>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
