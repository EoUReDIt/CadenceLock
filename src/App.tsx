import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  AudioWaveform,
  CheckSquare,
  ListChecks,
  Menu,
  ShieldCheck,
  X,
} from 'lucide-react';
import { DEFAULT_PIPELINE_CONFIG } from './data/blueprintData';
import { rebuildAnchorWithCleaning } from './engine/dsp';
import type {
  CanonicalAnchor,
  DecisionCardId,
  ExportProfile,
  FallbackVerificationReport,
  InferenceTier,
  MasteringTarget,
  PipelineConfig,
  ReferenceCleaningMode,
  RuntimeDiagnosticEvent,
  SynthesisArchitecture,
  VoiceDriftVerificationReport,
} from './engine/types';
import { NarrationStudioView } from './components/NarrationStudioView';
import { useSynthesisSession } from './components/useSynthesisSession';

// Secondary workspaces are code-split so the studio (the landing view) loads first.
const DecisionCardsView = lazy(() =>
  import('./components/DecisionCardsView').then((m) => ({ default: m.DecisionCardsView }))
);
const ActionPlanView = lazy(() =>
  import('./components/ActionPlanView').then((m) => ({ default: m.ActionPlanView }))
);
const VerificationSuiteView = lazy(() =>
  import('./components/VerificationSuiteView').then((m) => ({ default: m.VerificationSuiteView }))
);
const BugTriageView = lazy(() =>
  import('./components/BugTriageView').then((m) => ({ default: m.BugTriageView }))
);

type WorkspaceTab = 'studio' | 'decisions' | 'plan' | 'verification' | 'bugs';

const NAV_ITEMS: { id: WorkspaceTab; label: string; breadcrumb: string; icon: typeof AudioWaveform }[] = [
  { id: 'studio', label: 'Narration Studio', breadcrumb: 'Narration Studio', icon: AudioWaveform },
  { id: 'decisions', label: 'Decisions & Approvals', breadcrumb: 'Decisions & Approvals', icon: CheckSquare },
  { id: 'plan', label: 'Action Plan', breadcrumb: 'Action Plan', icon: ListChecks },
  { id: 'verification', label: 'Verification Suite', breadcrumb: 'Verification Suite', icon: ShieldCheck },
  { id: 'bugs', label: 'Bug Triage & Fixes', breadcrumb: 'Bug Triage & Fixes', icon: AlertOctagon },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('studio');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [config, setConfig] = useState<PipelineConfig>(DEFAULT_PIPELINE_CONFIG);
  const [approvals, setApprovals] = useState<
    Record<DecisionCardId, { approved: boolean; approvedAt?: string }>
  >({
    synthesis_architecture: { approved: true, approvedAt: 'Default Recommended' },
    inference_tier: { approved: true, approvedAt: 'Default Recommended' },
    encoding_target: { approved: false },
    mastering_profile: { approved: false },
    reference_cleaning: { approved: false },
  });

  const [anchor, setAnchor] = useState<CanonicalAnchor | null>(null);
  const [driftReport, setDriftReport] = useState<VoiceDriftVerificationReport | null>(null);
  const [fallbackReport, setFallbackReport] = useState<FallbackVerificationReport | null>(null);
  const [runtimeEvents, setRuntimeEvents] = useState<RuntimeDiagnosticEvent[]>([]);

  // Re-clean the live anchor when the Reference Pre-Cleaning decision changes, so the studio
  // and verification gates use the approved mode instead of the one it was extracted with.
  const appliedCleaningMode = useRef(config.cleaningMode);
  useEffect(() => {
    if (appliedCleaningMode.current === config.cleaningMode) return;
    appliedCleaningMode.current = config.cleaningMode;
    setAnchor((prev) => (prev ? rebuildAnchorWithCleaning(prev, config.cleaningMode) : prev));
  }, [config.cleaningMode]);

  const handleSelectOption = useCallback((cardId: DecisionCardId, value: string) => {
    setConfig((prev) => {
      switch (cardId) {
        case 'synthesis_architecture':
          return { ...prev, architecture: value as SynthesisArchitecture };
        case 'inference_tier':
          return { ...prev, inferenceTier: value as InferenceTier };
        case 'encoding_target': {
          const profile = value as ExportProfile;
          return {
            ...prev,
            exportProfile: profile,
            backpressureThreshold: profile === 'mobile_m4a_128k' ? 12 : 32,
          };
        }
        case 'mastering_profile': {
          const target = value as MasteringTarget;
          return {
            ...prev,
            masteringTarget: target,
            targetLufs: target === 'podcast_16lufs' ? -16 : -18,
            f0LockMaxDriftHz: target === 'podcast_16lufs' ? 6 : 8,
          };
        }
        case 'reference_cleaning':
          return { ...prev, cleaningMode: value as ReferenceCleaningMode };
      }
    });
    // Mark card needing approval after modification
    setApprovals((prev) => ({
      ...prev,
      [cardId]: { approved: false },
    }));
  }, []);

  const handleApproveCard = useCallback((cardId: DecisionCardId) => {
    setApprovals((prev) => ({
      ...prev,
      [cardId]: { approved: true, approvedAt: new Date().toLocaleTimeString() },
    }));
  }, []);

  const handleReviseCard = useCallback((cardId: DecisionCardId) => {
    setApprovals((prev) => ({
      ...prev,
      [cardId]: { approved: false },
    }));
  }, []);

  const handleApproveAllRecommended = useCallback(() => {
    const now = new Date().toLocaleTimeString();
    setConfig(DEFAULT_PIPELINE_CONFIG);
    setApprovals({
      synthesis_architecture: { approved: true, approvedAt: now },
      inference_tier: { approved: true, approvedAt: now },
      encoding_target: { approved: true, approvedAt: now },
      mastering_profile: { approved: true, approvedAt: now },
      reference_cleaning: { approved: true, approvedAt: now },
    });
  }, []);

  const handleDiagnosticEvent = useCallback((event: RuntimeDiagnosticEvent) => {
    setRuntimeEvents((prev) => [event, ...prev].slice(0, 25));
  }, []);

  // Owned here (not in the studio) so a synthesis run and its results survive tab switches.
  const synthesisSession = useSynthesisSession(config, anchor, handleDiagnosticEvent);

  const activeNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];
  const approvedCount = Object.values(approvals).filter((a) => a.approved).length;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-20">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <button
            type="button"
            onClick={() => setActiveTab('studio')}
            className="text-lg font-bold tracking-tight text-slate-900 font-display whitespace-nowrap cursor-pointer"
          >
            CadenceLock
          </button>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1" aria-label="Workspace navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-slate-100 text-slate-950'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-blue-700' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>

                {item.id === 'decisions' && approvedCount < 5 && (
                  <span className="text-xs font-mono tabular-nums text-amber-700 shrink-0">
                    {approvedCount}/5
                  </span>
                )}
                {item.id === 'bugs' && runtimeEvents.length > 0 && (
                  <span className="text-xs font-mono tabular-nums text-red-700 shrink-0">
                    {runtimeEvents.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-5 border-t border-slate-200 space-y-2 text-xs text-slate-500">
          <p className="font-medium text-slate-800">Active Pipeline Profile</p>
          <p className="leading-relaxed">
            {config.architecture === 'golden_narrator_vc'
              ? 'Golden Narrator + VC'
              : 'Stateless Anchor TTS'}{' '}
            · {config.targetLufs} LUFS · Queue {config.backpressureThreshold}
          </p>
          <p className="font-mono tabular-nums text-slate-600">
            Decisions {approvedCount}/5 · Anchor {anchor ? `${anchor.medianF0Hz} Hz` : 'Pending'}
          </p>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-slate-200 z-50">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-lg font-bold tracking-tight text-slate-900 font-display">
                CadenceLock
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      isActive
                        ? 'bg-slate-100 text-slate-950'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-blue-700' : 'text-slate-400'
                      }`}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        {/* Top Bar Contract: Breadcrumb on left, 1 primary action on right */}
        <header className="h-16 bg-white border-b border-slate-200 px-5 lg:px-8 flex items-center justify-between gap-6 sticky top-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-500 whitespace-nowrap">CadenceLock</span>
              <span className="text-slate-300" aria-hidden="true">/</span>
              <span className="font-semibold text-slate-900 truncate">{activeNav.breadcrumb}</span>
            </nav>
          </div>

          <div className="shrink-0">
            {activeTab === 'verification' ? (
              <button
                type="button"
                onClick={() => setActiveTab('studio')}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Return to Studio
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('verification')}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Run Verification Suite
              </button>
            )}
          </div>
        </header>

        {/* Active Workspace Viewport */}
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-5 py-7 lg:px-8 lg:py-8">
          <Suspense
            fallback={<p className="text-sm text-slate-500 py-10 text-center">Loading workspace…</p>}
          >
          {activeTab === 'studio' && (
            <NarrationStudioView
              config={config}
              anchor={anchor}
              onAnchorChange={setAnchor}
              onSelectExportProfile={(profile) => handleSelectOption('encoding_target', profile)}
              onDiagnosticEvent={handleDiagnosticEvent}
              onOpenDecisions={() => setActiveTab('decisions')}
              session={synthesisSession}
            />
          )}

          {activeTab === 'decisions' && (
            <DecisionCardsView
              config={config}
              approvals={approvals}
              onSelectOption={handleSelectOption}
              onApproveCard={handleApproveCard}
              onReviseCard={handleReviseCard}
              onApproveAllRecommended={handleApproveAllRecommended}
              onProceedToStudio={() => setActiveTab('studio')}
            />
          )}

          {activeTab === 'plan' && (
            <ActionPlanView onNavigate={(tab) => setActiveTab(tab)} />
          )}

          {activeTab === 'verification' && (
            <VerificationSuiteView
              anchor={anchor}
              config={config}
              driftReport={driftReport}
              fallbackReport={fallbackReport}
              onDriftReport={setDriftReport}
              onFallbackReport={setFallbackReport}
            />
          )}

          {activeTab === 'bugs' && (
            <BugTriageView
              runtimeEvents={runtimeEvents}
              onClearEvents={() => setRuntimeEvents([])}
            />
          )}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
