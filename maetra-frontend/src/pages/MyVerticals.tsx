/**
 * MyVerticals — creator's multi-vertical performance dashboard.
 *
 * Tabs: Trading | DeFi Yield
 * Each tab shows:
 *   - Connected data sources + last sync time
 *   - Cached metric breakdown
 *   - Sync Now button
 *   - Upload Score (ProofSubmitButton) to push scores on-chain + publish to leaderboard
 */

import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Navbar } from "@/components/Navbar";
import { useAuth } from "@/context/AuthContext";
import { ProofSubmitButton } from "@/components/ProofSubmitButton";
type VerticalKey = "trading" | "defi-yield" | "prediction";
import { api, type VerticalSource } from "@/lib/api";
import { useMaetraPrograms, Vertical, type VerticalValue } from "@/hooks/useMaetraPrograms";
import { DELEGATION_PROGRAM_ID } from "@/lib/per-client";
import { deriveScoreAccountPDA } from "@/lib/programs";

type VerticalTab = "trading" | "defi-yield" | "prediction";

interface SyncStatus {
  lastSyncAt: string | null;
  computedAt: string | null;
  isStale: boolean;
}

interface VerticalState {
  sources: VerticalSource[];
  syncStatus: SyncStatus | null;
  scorePreview: Record<string, unknown> | null;
  syncing: boolean;
  loading: boolean;
}

const INITIAL_STATE: VerticalState = {
  sources: [],
  syncStatus: null,
  scorePreview: null,
  syncing: false,
  loading: true,
};

// Raw inputs that will be submitted to the on-chain program.
// Scores (trustScore / yieldScore / oracleScore) are NOT shown here —
// they are computed by the Anchor program and become authoritative only
// after the opt-into-leaderboard transaction is confirmed.
const METRIC_LABELS: Record<string, Record<string, string>> = {
  "trading": {
    winRate:          "Win Rate (%)",
    winStreak:        "Win Streak",
    tradeCount:       "Trades",
    totalPnlUsd:      "Total PnL (USD)",
    positionsOpened:  "Positions Opened",
    positionsClosed:  "Positions Closed",
  },
  "defi-yield": {
    riskAdjApyBps:    "Risk-Adj APY (bps)",
    rawApyBps:        "Raw APY (bps)",
    ilDragBps:        "IL Drag (bps)",
    diversityScore:   "Diversity Score",
    positionCount:    "Positions",
    totalValueUsd:    "Total Value (USD)",
  },
  "prediction": {
    brierInverse:     "Brier Inverse (0–100)",
    resolvedCount:    "Resolved Positions",
    winRateBps:       "Win Rate (bps)",
    earlyBonusBps:    "Early Entry Bonus (bps)",
    roiBps:           "ROI (bps)",
    settledPnlUsd:    "Settled PnL (USD)",
    avgProbAccuracy:  "Avg Probability Accuracy",
  },
};

const WEIGHT_CLASS_LABEL = ["Lightweight", "Middleweight", "Heavyweight"];

function formatMetricValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (key === "weightClass") return WEIGHT_CLASS_LABEL[value as number] ?? String(value);
  if (typeof value === "number") return value.toLocaleString();
  return String(value);
}

function timeAgo(isoStr: string | null): string {
  if (!isoStr) return "never";
  const ms = Date.now() - new Date(isoStr).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const VERTICAL_ENUM_MAP: Record<VerticalTab, VerticalValue> = {
  "trading":    Vertical.Trading,
  "defi-yield": Vertical.DefiYield,
  "prediction": Vertical.Prediction,
};

const DELEGATION_PROGRAM = DELEGATION_PROGRAM_ID.toBase58();

export default function MyVerticalsPage() {
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const [tab, setTab] = useState<VerticalTab>("trading");
  const [states, setStates] = useState<Record<VerticalTab, VerticalState>>({
    "trading":    { ...INITIAL_STATE },
    "defi-yield": { ...INITIAL_STATE },
    "prediction": { ...INITIAL_STATE },
  });

  const { connection, publicKey, connected: walletConnected } = useMaetraPrograms();

  // TEE delegation status — read-only indicator, setup is automatic on first Upload Score
  const [teeStatus, setTeeStatus] = useState<Record<VerticalTab, "unknown" | "delegated" | "not-delegated">>({
    "trading":    "unknown",
    "defi-yield": "unknown",
    "prediction": "unknown",
  });

  const patchState = (v: VerticalTab, patch: Partial<VerticalState>) =>
    setStates((prev) => ({ ...prev, [v]: { ...prev[v], ...patch } }));

  const checkTeeStatus = useCallback(async (v: VerticalTab) => {
    if (!publicKey) return;
    const verticalEnum = VERTICAL_ENUM_MAP[v];
    const [scorePda] = deriveScoreAccountPDA(publicKey, verticalEnum);
    try {
      const scoreInfo = await connection.getAccountInfo(scorePda);
      const delegated = !!scoreInfo && scoreInfo.owner.toBase58() === DELEGATION_PROGRAM;
      setTeeStatus((prev) => ({ ...prev, [v]: delegated ? "delegated" : "not-delegated" }));
    } catch {
      setTeeStatus((prev) => ({ ...prev, [v]: "not-delegated" }));
    }
  }, [publicKey, connection]);

  // Load sources + sync status for a tab on first visit
  const loadVertical = async (v: VerticalTab) => {
    if (!token) return;
    if (!states[v].loading && states[v].sources.length > 0) return; // already loaded
    patchState(v, { loading: true });
    try {
      const [sourcesRes, statusRes] = await Promise.allSettled([
        api.verticals.listSources(token, v),
        api.verticals.syncStatus(token, v),
      ]);
      const sources = sourcesRes.status === "fulfilled" ? sourcesRes.value.sources : [];
      const syncStatus = statusRes.status === "fulfilled" ? statusRes.value : null;

      // Try to load cached proof inputs for score preview
      let scorePreview: Record<string, unknown> | null = null;
      if (syncStatus && !syncStatus.isStale) {
        try {
          const pi = await api.verticals.proofInputs(token, v);
          scorePreview = pi.scorePreview ?? null;
        } catch {
          // stale or missing — ignore
        }
      }

      patchState(v, { sources, syncStatus, scorePreview, loading: false });
    } catch {
      patchState(v, { loading: false });
    }
  };

  useEffect(() => {
    if (token) loadVertical(tab);
    if (publicKey) checkTeeStatus(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, token, publicKey]);

  const handleSync = async (v: VerticalTab, demo = false) => {
    if (!token) return;
    patchState(v, { syncing: true });
    try {
      if (demo) {
        await api.verticals.demoSync(token, v);
      } else {
        await api.verticals.sync(token, v);
      }
      const statusRes = await api.verticals.syncStatus(token, v);
      let scorePreview: Record<string, unknown> | null = null;
      try {
        const pi = await api.verticals.proofInputs(token, v);
        scorePreview = pi.scorePreview ?? null;
      } catch { /* stale */ }
      patchState(v, { syncStatus: statusRes, scorePreview, syncing: false });
    } catch {
      patchState(v, { syncing: false });
    }
  };

  const current = states[tab];

  return (
    <div className="min-h-screen bg-background">
      <Navbar variant="app" />
      <main className="mx-auto max-w-4xl px-4 sm:px-6 pt-24 pb-16">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-foreground">My Verticals</h1>
          <p className="text-sm text-muted mt-1">
            Manage and prove your on-chain performance across trading, DeFi, and prediction markets
          </p>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mb-8 border-b border-border">
          {(["trading", "defi-yield", "prediction"] as VerticalTab[]).map((v) => (
            <button
              key={v}
              onClick={() => setTab(v)}
              className={`px-4 py-2.5 text-sm font-medium transition-colors border-b-2 -mb-px ${
                tab === v
                  ? "border-lime text-foreground"
                  : "border-transparent text-muted hover:text-foreground"
              }`}
            >
              {v === "trading" ? "Trading" : v === "defi-yield" ? "DeFi Yield" : "Predictions"}
            </button>
          ))}
        </div>

        {current.loading ? (
          <div className="flex items-center justify-center h-48">
            <span className="text-sm text-muted">Loading…</span>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Data sources row */}
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">Data Sources</h2>
                  <p className="text-xs text-muted mt-0.5">
                    {current.sources.length === 0
                      ? "No sources connected"
                      : `${current.sources.length} source${current.sources.length > 1 ? "s" : ""} connected`}
                  </p>
                </div>
                <button
                  onClick={() => navigate(`/my/verticals/setup/${tab}`)}
                  className="rounded-[var(--radius-md)] border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-stone transition-colors"
                >
                  Manage
                </button>
              </div>
              {current.sources.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {current.sources.map((src) => (
                    <li
                      key={src.id}
                      className="flex items-center gap-1.5 rounded-full bg-stone px-3 py-1 text-xs text-foreground"
                    >
                      <span className="capitalize">{src.sourceType}</span>
                      <span className="text-muted font-mono truncate max-w-[120px]">
                        {src.identifier.slice(0, 8)}…
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Sync status + button */}
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">Data Sync</h2>
                  <div className="flex items-center gap-3 mt-1">
                    <span className="text-xs text-muted">
                      Last sync: {timeAgo(current.syncStatus?.lastSyncAt ?? null)}
                    </span>
                    {current.syncStatus?.isStale && (
                      <span className="text-[10px] font-medium bg-lemon/15 text-lemon px-2 py-0.5 rounded-full">
                        stale &gt;24h
                      </span>
                    )}
                    {current.syncStatus && !current.syncStatus.isStale && (
                      <span className="text-[10px] font-medium bg-lime/15 text-lime px-2 py-0.5 rounded-full">
                        fresh
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {/* Demo button — always available, loads synthetic metrics */}
                  <button
                    onClick={() => handleSync(tab, true)}
                    disabled={current.syncing}
                    className="rounded-[var(--radius-md)] border border-lemon/40 bg-lemon/10 px-3 py-1.5 text-xs font-medium text-lemon hover:bg-lemon/20 transition-colors disabled:opacity-50"
                    title="Load synthetic demo metrics — no real data source needed"
                  >
                    {current.syncing ? "Loading…" : "Demo"}
                  </button>
                  <button
                    onClick={() => handleSync(tab, false)}
                    disabled={current.syncing || current.sources.length === 0}
                    className="rounded-[var(--radius-md)] border border-border px-4 py-1.5 text-xs font-medium text-foreground hover:bg-stone transition-colors disabled:opacity-50"
                  >
                    {current.syncing ? "Syncing…" : "Sync Now"}
                  </button>
                </div>
              </div>
            </div>

            {/* Metric breakdown */}
            {current.scorePreview && (
              <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-sm font-semibold text-foreground">Proof Inputs</h2>
                  <span className="text-[10px] text-muted bg-stone px-2 py-0.5 rounded-full">
                    score computed on-chain
                  </span>
                </div>
                <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {Object.entries(METRIC_LABELS[tab] ?? {}).map(([key, label]) => {
                    const val = (current.scorePreview as Record<string, unknown>)?.[key];
                    if (val === undefined) return null;
                    return (
                      <div key={key}>
                        <dt className="text-[11px] text-muted mb-0.5">{label}</dt>
                        <dd className="text-sm font-semibold text-foreground">
                          {formatMetricValue(key, val)}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </div>
            )}

            {/* TEE status indicator — setup is automatic on first Upload Score */}
            {walletConnected && teeStatus[tab] === "delegated" && (
              <div className="rounded-[var(--radius-lg)] border border-lime/30 bg-lime/5 px-4 py-3 flex items-center gap-2">
                <span className="text-[10px] font-medium bg-lime/20 text-lime px-2 py-0.5 rounded-full">TEE Active</span>
                <p className="text-xs text-muted">Raw inputs computed inside Intel TDX — never committed to base-layer Solana.</p>
              </div>
            )}

            {/* Upload Score */}
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <h2 className="text-sm font-semibold text-foreground mb-1">Publish to Leaderboard</h2>
              <p className="text-xs text-muted mb-4">
                Submits your score to the{" "}
                {tab === "trading" ? "Trading" : tab === "defi-yield" ? "DeFi Yield" : "Predictions"} leaderboard.
                TEE setup runs automatically on first use — raw metrics stay private inside Intel TDX, only the derived score is committed to Solana.
              </p>
              <ProofSubmitButton
                vertical={tab as VerticalKey}
                disabled={
                  !current.syncStatus ||
                  current.syncStatus.isStale
                }
              />
              {(!current.syncStatus || current.syncStatus.isStale) && (
                <p className="mt-2 text-xs text-muted">
                  Run sync (or Demo) to load fresh metrics before publishing
                </p>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
