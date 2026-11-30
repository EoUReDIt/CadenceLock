import { Check, CheckCircle2, CircleDashed, RotateCcw } from 'lucide-react';
import { DECISION_CARDS } from '../data/blueprintData';
import type { DecisionCardId, PipelineConfig } from '../engine/types';

interface DecisionCardsViewProps {
  config: PipelineConfig;
  approvals: Record<DecisionCardId, { approved: boolean; approvedAt?: string }>;
  onSelectOption: (cardId: DecisionCardId, value: string) => void;
  onApproveCard: (cardId: DecisionCardId) => void;
  onReviseCard: (cardId: DecisionCardId) => void;
  onApproveAllRecommended: () => void;
  onProceedToStudio: () => void;
}

function getSelectedValue(cardId: DecisionCardId, config: PipelineConfig): string {
  switch (cardId) {
    case 'synthesis_architecture':
      return config.architecture;
    case 'inference_tier':
      return config.inferenceTier;
    case 'encoding_target':
      return config.exportProfile;
    case 'mastering_profile':
      return config.masteringTarget;
    case 'reference_cleaning':
      return config.cleaningMode;
  }
}

export function DecisionCardsView({
  config,
  approvals,
  onSelectOption,
  onApproveCard,
  onReviseCard,
  onApproveAllRecommended,
  onProceedToStudio,
}: DecisionCardsViewProps) {
  const approvedCount = Object.values(approvals).filter((a) => a.approved).length;
  const totalCount = DECISION_CARDS.length;
  const allApproved = approvedCount === totalCount;

  return (
    <div className="space-y-8">
      {/* Header summary strip */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between pb-6 border-b border-slate-200">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-slate-500">
            Architecture Governance · {approvedCount} of {totalCount} decisions approved
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Decisions, Approvals & Pipeline Choices
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Every selection below directly configures the live CadenceLock narration engine, backpressure queue caps, mastering corridor, and verification gates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onApproveAllRecommended}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Approve All Recommended
          </button>
          <button
            type="button"
            onClick={onProceedToStudio}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Open Narration Studio
          </button>
        </div>
      </div>

      {/* Live configuration readout strip (unboxed structured stat row) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-6 py-4 px-5 bg-white border border-slate-200 rounded-xl">
        <div>
          <p className="text-xs text-slate-500">Synthesis Engine</p>
          <p className="mt-1 text-sm font-semibold text-slate-900 truncate">
            {config.architecture === 'golden_narrator_vc' ? 'Golden Narrator + VC' : 'Stateless TTS'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Compute Tier</p>
          <p className="mt-1 text-sm font-semibold text-slate-900 truncate">
            {config.inferenceTier === 'webgpu_browser'
              ? 'Browser WebGPU'
              : config.inferenceTier === 'local_daemon'
                ? 'Local Daemon'
                : 'WASM SIMD'}{' '}
            <span className="font-normal text-slate-500">(planned)</span>
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Queue Cap / Target</p>
          <p className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900">
            {config.backpressureThreshold} frames ·{' '}
            {config.exportProfile === 'desktop_m4b_256k'
              ? '.m4b'
              : config.exportProfile === 'standard_mp4_192k'
                ? '.mp4'
                : config.exportProfile === 'universal_mp3_192k'
                  ? '.mp3'
                  : config.exportProfile === 'mobile_m4a_128k'
                    ? '.m4a'
                    : '.wav'}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Loudness Corridor</p>
          <p className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900">
            {config.targetLufs} LUFS · {config.truePeakLimitDbtp} dBTP
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Approval Gate</p>
          <p
            className={`mt-1 text-sm font-semibold flex items-center gap-1.5 ${
              allApproved ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {allApproved ? (
              <>
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Locked & Active</span>
              </>
            ) : (
              <>
                <CircleDashed className="w-4 h-4 shrink-0" />
                <span>{totalCount - approvedCount} Pending</span>
              </>
            )}
          </p>
        </div>
      </div>

      {/* Decision Cards Grid — Single-elevation cards with hairline separation */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {DECISION_CARDS.map((card) => {
          const selectedValue = getSelectedValue(card.id, config);
          const approvalState = approvals[card.id];
          const isApproved = approvalState?.approved;

          return (
            <section
              key={card.id}
              className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs text-slate-500">{card.stepRef}</p>
                    <h2 className="text-lg font-semibold text-slate-900">{card.title}</h2>
                  </div>

                  <div
                    className={`flex items-center gap-1.5 text-xs font-medium shrink-0 pt-0.5 ${
                      isApproved ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {isApproved ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>Approved</span>
                      </>
                    ) : (
                      <>
                        <CircleDashed className="w-4 h-4 shrink-0" />
                        <span>Needs Approval</span>
                      </>
                    )}
                  </div>
                </div>

                <p className="text-sm text-slate-600 leading-relaxed">{card.rationale}</p>

                {/* Options list (flat selectable rows separated by hairlines — no nested cards) */}
                <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                  {card.options.map((opt) => {
                    const active = selectedValue === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onSelectOption(card.id, opt.value)}
                        className={`w-full text-left py-3.5 px-3 transition-colors flex items-start gap-3 cursor-pointer ${
                          active ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            active
                              ? 'border-blue-700 bg-blue-700 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                          aria-hidden="true"
                        >
                          {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span
                              className={`text-sm font-medium ${
                                active ? 'text-slate-950' : 'text-slate-800'
                              }`}
                            >
                              {opt.label}
                            </span>
                            {opt.recommended && (
                              <span className="text-xs font-medium text-blue-700">
                                · Recommended
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">{opt.summary}</p>
                          <p className="text-xs font-mono text-slate-500">{opt.specs}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Card footer action bar */}
              <div className="flex items-center justify-between gap-4 pt-1">
                <span className="text-xs text-slate-500 font-mono tabular-nums">
                  {isApproved && approvalState.approvedAt
                    ? `Approved at ${approvalState.approvedAt}`
                    : 'Select an option and approve to lock'}
                </span>

                <div className="flex items-center gap-2 shrink-0">
                  {isApproved ? (
                    <button
                      type="button"
                      onClick={() => onReviseCard(card.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Revise</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onApproveCard(card.id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve & Apply</span>
                    </button>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
