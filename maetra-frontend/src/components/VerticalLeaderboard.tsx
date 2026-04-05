/**
 * VerticalLeaderboard — ranked table + stats sidebar for any vertical.
 * Big bold design: prominent scores, top-3 gold treatment, spacious rows.
 */

import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { api, type VerticalLeaderboardEntry } from "@/lib/api";

type VerticalKey = "trading" | "defi-yield" | "prediction";
type Period = "7D" | "30D" | "90D";

interface Props {
  vertical: VerticalKey;
  period?: Period;
}

// ── per-vertical config ────────────────────────────────────────────────────

interface ColDef {
  label: string;
  value: (d: Record<string, unknown>) => string;
  highlight?: boolean;
}

interface SidebarStat {
  label: string;
  value: (score: number, d: Record<string, unknown>) => string;
  highlight?: boolean;
}

interface VerticalConfig {
  scoreLabel: string;
  emptyHint: string;
  cols: ColDef[];
  sidebarStats: SidebarStat[];
}

const pct = (v: unknown) => v != null ? `${Number(v).toFixed(1)}%` : "—";
const bps = (v: unknown) => v != null ? `${Number(v)} bps` : "—";
const num = (v: unknown) => v != null ? String(Math.round(Number(v))) : "—";
const usd = (v: unknown) => v != null ? `$${Number(v).toLocaleString(undefined, { maximumFractionDigits: 0 })}` : "—";

const VERTICAL_CONFIG: Record<VerticalKey, VerticalConfig> = {
  trading: {
    scoreLabel: "Trust Score",
    emptyHint: "Connect Hyperliquid and run a demo sync to appear here.",
    cols: [
      { label: "Win Rate",   value: (d) => pct(d.winRate),   highlight: true },
      { label: "Win Streak", value: (d) => num(d.winStreak)                  },
      { label: "Trades",     value: (d) => num(d.tradeCount)                 },
    ],
    sidebarStats: [
      { label: "Trust Score",  value: (s)    => String(Math.round(s)),      highlight: true },
      { label: "Win Rate",     value: (_, d) => pct(d.winRate),             highlight: true },
      { label: "Win Streak",   value: (_, d) => num(d.winStreak)                            },
      { label: "Trades",       value: (_, d) => num(d.tradeCount)                           },
      { label: "Pos. Opened",  value: (_, d) => num(d.positionsOpened)                      },
      { label: "Pos. Closed",  value: (_, d) => num(d.positionsClosed)                      },
      { label: "Total PnL",    value: (_, d) => usd(d.totalPnlUsd)                          },
    ],
  },
  "defi-yield": {
    scoreLabel: "Yield Score",
    emptyHint: "Connect Kamino / Raydium and sync your LP positions to appear here.",
    cols: [
      { label: "Risk APY",  value: (d) => bps(d.riskAdjApyBps), highlight: true },
      { label: "IL Drag",   value: (d) => bps(d.ilDragBps)                       },
      { label: "Positions", value: (d) => num(d.positionCount)                   },
    ],
    sidebarStats: [
      { label: "Yield Score",  value: (s)    => String(Math.round(s)),      highlight: true },
      { label: "Risk Adj APY", value: (_, d) => bps(d.riskAdjApyBps),      highlight: true },
      { label: "Raw APY",      value: (_, d) => bps(d.rawApyBps)                            },
      { label: "IL Drag",      value: (_, d) => bps(d.ilDragBps)                            },
      { label: "Diversity",    value: (_, d) => num(d.diversityScore)                       },
      { label: "Positions",    value: (_, d) => num(d.positionCount)                        },
      { label: "Total Value",  value: (_, d) => usd(d.totalValueUsd)                        },
    ],
  },
  prediction: {
    scoreLabel: "Oracle Score",
    emptyHint: "Connect Polymarket and sync your prediction history to appear here.",
    cols: [
      { label: "Win Rate",   value: (d) => pct(Number(d.winRateBps ?? 0) / 100), highlight: true },
      { label: "Brier Inv.", value: (d) => num(d.brierInverse)                                    },
      { label: "Resolved",   value: (d) => num(d.resolvedCount)                                   },
    ],
    sidebarStats: [
      { label: "Oracle Score", value: (s)    => String(Math.round(s)),                   highlight: true },
      { label: "Brier Inv.",   value: (_, d) => num(d.brierInverse),                     highlight: true },
      { label: "Win Rate",     value: (_, d) => pct(Number(d.winRateBps ?? 0) / 100)                    },
      { label: "Early Bonus",  value: (_, d) => bps(d.earlyBonusBps)                                    },
      { label: "ROI",          value: (_, d) => bps(d.roiBps)                                           },
      { label: "Resolved",     value: (_, d) => num(d.resolvedCount)                                    },
      { label: "Settled PnL",  value: (_, d) => usd(d.settledPnlUsd)                                    },
    ],
  },
};

const WEIGHT_STYLES: Record<string, string> = {
  Heavyweight:  "bg-pomelo/15 text-pomelo",
  Middleweight: "bg-lemon/15 text-lemon",
  Lightweight:  "bg-lime/15 text-lime",
};

// Rank number styles — minimal, no emojis
function rankStyle(place: number): string {
  if (place === 1) return "text-lime font-bold";
  if (place === 2) return "text-foreground/80 font-semibold";
  if (place === 3) return "text-foreground/60 font-semibold";
  return "text-muted";
}

const TIME_FILTERS: Period[] = ["7D", "30D", "90D"];

// ── component ──────────────────────────────────────────────────────────────

export function VerticalLeaderboard({ vertical, period: initialPeriod = "30D" }: Props) {
  const navigate = useNavigate();
  const [period, setPeriod]     = useState<Period>(initialPeriod);
  const [entries, setEntries]   = useState<VerticalLeaderboardEntry[]>([]);
  const [selected, setSelected] = useState<VerticalLeaderboardEntry | null>(null);
  const [loading, setLoading]   = useState(true);

  const cfg = VERTICAL_CONFIG[vertical];

  useEffect(() => {
    setLoading(true);
    api.verticals.leaderboard(vertical, { period })
      .then((d) => {
        setEntries(d.leaderboard);
        setSelected(d.leaderboard[0] ?? null);
      })
      .catch(() => setEntries([]))
      .finally(() => setLoading(false));
  }, [vertical, period]);

  const detail = (e: VerticalLeaderboardEntry) =>
    (e.scoreDetail ?? {}) as Record<string, unknown>;

  return (
    <div className="flex gap-8 items-start">

      {/* ── Main table ───────────────────────────────────────────────────── */}
      <div className="flex-1 min-w-0">

        {/* Period selector */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex rounded-[var(--radius-md)] border border-border overflow-hidden">
            {TIME_FILTERS.map((f, i) => (
              <button
                key={f}
                onClick={() => setPeriod(f)}
                className={`px-5 py-2 text-sm font-medium transition-colors ${
                  period === f ? "bg-lime text-coal" : "text-muted hover:text-foreground"
                } ${i !== 0 ? "border-l border-border" : ""}`}
              >
                {f}
              </button>
            ))}
          </div>
          {selected && (
            <p className="text-xs text-muted hidden sm:block">
              Click a row to view details
            </p>
          )}
        </div>

        {/* ── Desktop table ── */}
        <div className="hidden lg:block rounded-[var(--radius-lg)] border border-border bg-surface overflow-hidden">

          {/* Header */}
          <div className="grid grid-cols-[64px_1fr_120px_120px_120px_140px_140px] items-center px-6 py-3 border-b border-border bg-stone/50">
            <span className="text-xs text-muted font-medium uppercase tracking-wide">#</span>
            <span className="text-xs text-muted font-medium uppercase tracking-wide">Trader</span>
            {cfg.cols.map((c) => (
              <span key={c.label} className="text-xs text-muted font-medium uppercase tracking-wide text-right">
                {c.label}
              </span>
            ))}
            <span className="text-xs text-muted font-medium uppercase tracking-wide text-right">
              {cfg.scoreLabel}
            </span>
            <span className="text-xs text-muted font-medium uppercase tracking-wide text-center">Class</span>
          </div>

          {loading ? (
            <div className="px-6 py-16 text-center text-muted text-sm">Loading…</div>
          ) : entries.length === 0 ? (
            <div className="px-6 py-16 text-center space-y-2">
              <p className="text-foreground text-sm font-medium">No entries yet</p>
              <p className="text-muted/60 text-xs max-w-sm mx-auto">{cfg.emptyHint}</p>
            </div>
          ) : (
            entries.map((entry) => {
              const isSelected = selected?.userId === entry.userId;
              return (
                <div
                  key={entry.userId}
                  onClick={() => setSelected(entry)}
                  className={`grid grid-cols-[64px_1fr_120px_120px_120px_140px_140px] items-center px-6 py-5 border-b border-border/40 cursor-pointer transition-all ${
                    isSelected
                      ? "bg-lime/5 border-l-2 border-l-lime"
                      : "hover:bg-stone/50 border-l-2 border-l-transparent"
                  }`}
                >
                  {/* Rank */}
                  <span className={`text-sm tabular-nums ${rankStyle(entry.place)}`}>
                    {entry.place}
                  </span>

                  {/* Trader */}
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-10 w-10 rounded-full bg-stone flex items-center justify-center text-sm font-semibold text-foreground shrink-0">
                      {(entry.displayName || entry.username || "?")[0].toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p
                        className="text-sm font-semibold text-foreground truncate hover:text-lime transition-colors cursor-pointer"
                        onClick={(e) => { e.stopPropagation(); navigate(`/creator/${entry.username}`); }}
                      >
                        {entry.displayName || entry.username}
                      </p>
                      <div className="flex items-center gap-2 mt-0.5">
                        {entry.xHandle && (
                          <p className="text-xs text-muted/60 truncate">@{entry.xHandle}</p>
                        )}
                        {entry.hasAlpha && (
                          <span className="rounded-full bg-lime/10 px-1.5 py-0.5 text-[10px] text-lime font-medium shrink-0">
                            Alpha
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Extra cols */}
                  {cfg.cols.map((c) => (
                    <span
                      key={c.label}
                      className={`text-sm font-medium text-right ${c.highlight ? "text-lime" : "text-foreground"}`}
                    >
                      {c.value(detail(entry))}
                    </span>
                  ))}

                  {/* Score — big and bold */}
                  <span className="text-right">
                    <span className="text-xl font-bold text-foreground">
                      {Math.round(entry.score)}
                    </span>
                  </span>

                  {/* Weight class */}
                  <div className="flex justify-center">
                    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${WEIGHT_STYLES[entry.weightClass] ?? WEIGHT_STYLES.Lightweight}`}>
                      {entry.weightClass}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* ── Mobile cards ── */}
        <div className="lg:hidden space-y-3">
          {loading ? (
            <div className="py-16 text-center text-muted text-sm">Loading…</div>
          ) : entries.length === 0 ? (
            <div className="py-16 text-center space-y-2">
              <p className="text-foreground text-sm font-medium">No entries yet</p>
              <p className="text-muted/60 text-xs">{cfg.emptyHint}</p>
            </div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.userId}
                onClick={() => navigate(`/creator/${entry.username}`)}
                className="rounded-[var(--radius-lg)] border border-border bg-surface p-5 cursor-pointer hover:border-lime/30 transition-colors"
              >
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <span className={`text-sm tabular-nums w-5 text-center ${rankStyle(entry.place)}`}>
                      {entry.place}
                    </span>
                    <div className="h-10 w-10 rounded-full bg-stone flex items-center justify-center text-sm font-semibold text-foreground">
                      {(entry.displayName || entry.username || "?")[0].toUpperCase()}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-foreground">{entry.displayName || entry.username}</p>
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${WEIGHT_STYLES[entry.weightClass] ?? WEIGHT_STYLES.Lightweight}`}>
                        {entry.weightClass}
                      </span>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-2xl font-bold text-foreground">{Math.round(entry.score)}</p>
                    <p className="text-[10px] text-muted">{cfg.scoreLabel}</p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3 pt-3 border-t border-border/40">
                  {cfg.cols.map((c) => (
                    <div key={c.label}>
                      <p className="text-[10px] text-muted mb-0.5">{c.label}</p>
                      <p className={`text-sm font-semibold ${c.highlight ? "text-lime" : "text-foreground"}`}>
                        {c.value(detail(entry))}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* ── Sidebar (desktop only) ───────────────────────────────────────── */}
      {selected && !loading && (
        <div className="hidden lg:flex flex-col w-80 shrink-0 rounded-[var(--radius-lg)] border border-border bg-surface p-6 sticky top-24 self-start">

          {/* Header */}
          <div className="flex items-center gap-3 mb-4">
            <div className="h-14 w-14 rounded-full bg-stone flex items-center justify-center text-xl font-bold text-foreground shrink-0">
              {(selected.displayName || selected.username || "?")[0].toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="font-bold text-foreground text-base truncate">
                {selected.displayName || selected.username}
              </p>
              {selected.xHandle && (
                <p className="text-xs text-muted/70">@{selected.xHandle}</p>
              )}
              <span className={`mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${WEIGHT_STYLES[selected.weightClass] ?? WEIGHT_STYLES.Lightweight}`}>
                {selected.weightClass}
              </span>
            </div>
          </div>

          {/* Score hero */}
          <div className="rounded-[var(--radius-md)] bg-lime/10 border border-lime/20 px-4 py-4 mb-5 text-center">
            <p className="text-xs text-lime/70 font-medium uppercase tracking-wide mb-1">{cfg.scoreLabel}</p>
            <p className="text-4xl font-black text-lime">{Math.round(selected.score)}</p>
          </div>

          {/* Stats grid */}
          <p className="text-[10px] font-medium text-muted uppercase tracking-wider mb-3">
            Stats ({period})
          </p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-4 mb-6">
            {cfg.sidebarStats.slice(1).map((s) => (
              <div key={s.label}>
                <p className="text-[10px] text-muted mb-0.5">{s.label}</p>
                <p className={`text-sm font-semibold ${s.highlight ? "text-lime" : "text-foreground"}`}>
                  {s.value(selected.score, detail(selected))}
                </p>
              </div>
            ))}
          </div>

          <button
            onClick={() => navigate(`/creator/${selected.username}`)}
            className="w-full rounded-[var(--radius-md)] bg-lime py-3 text-sm font-bold text-coal hover:bg-lime/85 transition-colors"
          >
            View Profile →
          </button>
        </div>
      )}
    </div>
  );
}
