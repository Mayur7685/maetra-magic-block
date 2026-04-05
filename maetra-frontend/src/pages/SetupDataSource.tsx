/**
 * SetupDataSource — add / remove data sources for any vertical.
 *
 * Route: /my/verticals/setup/:vertical
 *   vertical = "trading" | "defi-yield" | "prediction"
 */

import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Navbar } from "@/components/Navbar";
import { useAuth } from "@/context/AuthContext";
import { api, type VerticalSource } from "@/lib/api";

type VerticalParam = "trading" | "defi-yield" | "prediction";

const VERTICAL_LABELS: Record<VerticalParam, string> = {
  "trading":    "Trading",
  "defi-yield": "DeFi Yield",
  "prediction": "Prediction Markets",
};

// Source types per vertical, with field labels
const SOURCE_CONFIGS: Record<VerticalParam, Array<{
  sourceType: string;
  label: string;
  identifierLabel: string;
  identifierPlaceholder: string;
  secretLabel?: string;
  secretPlaceholder?: string;
}>> = {
  "trading": [
    {
      sourceType: "hyperliquid",
      label: "Hyperliquid",
      identifierLabel: "Wallet Address",
      identifierPlaceholder: "0x... (EVM address or Solana pubkey)",
    },
  ],
  "defi-yield": [
    {
      sourceType: "kamino",
      label: "Kamino Finance",
      identifierLabel: "Solana Wallet Address",
      identifierPlaceholder: "Your Solana public key (base58)",
    },
    {
      sourceType: "raydium",
      label: "Raydium CLMM",
      identifierLabel: "Solana Wallet Address",
      identifierPlaceholder: "Your Solana public key (base58)",
    },
  ],
  "prediction": [
    {
      sourceType: "polymarket",
      label: "Polymarket",
      identifierLabel: "EVM Wallet Address",
      identifierPlaceholder: "0x... (Polygon wallet address)",
    },
  ],
};

export default function SetupDataSourcePage() {
  const { vertical } = useParams<{ vertical: string }>();
  const navigate = useNavigate();
  const { token } = useAuth();

  const verticalKey = (vertical as VerticalParam) || "trading";
  const verticalLabel = VERTICAL_LABELS[verticalKey] ?? verticalKey;
  const sourceConfigs = SOURCE_CONFIGS[verticalKey] ?? [];

  const [sources, setSources] = useState<VerticalSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(true);

  const [selectedType, setSelectedType] = useState(sourceConfigs[0]?.sourceType ?? "");
  const [identifier, setIdentifier] = useState("");
  const [secret, setSecret] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const selectedConfig = sourceConfigs.find((c) => c.sourceType === selectedType);

  useEffect(() => {
    if (!token) return;
    setLoadingSources(true);
    api.verticals
      .listSources(token, verticalKey)
      .then((d) => setSources(d.sources))
      .catch(() => setSources([]))
      .finally(() => setLoadingSources(false));
  }, [token, verticalKey]);

  const handleAdd = async () => {
    if (!token || !identifier.trim() || !selectedType) return;
    setAdding(true);
    setAddError(null);
    try {
      const { source } = await api.verticals.addSource(token, verticalKey, {
        sourceType: selectedType,
        identifier: identifier.trim(),
        ...(secret.trim() && { secret: secret.trim() }),
      });
      setSources((prev) => [...prev, source]);
      setIdentifier("");
      setSecret("");
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Failed to add source");
    }
    setAdding(false);
  };

  const handleRemove = async (sourceId: string) => {
    if (!token) return;
    setRemoving(sourceId);
    try {
      await api.verticals.removeSource(token, verticalKey, sourceId);
      setSources((prev) => prev.filter((s) => s.id !== sourceId));
    } catch {
      // ignore
    }
    setRemoving(null);
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar variant="app" />
      <main className="mx-auto max-w-2xl px-4 sm:px-6 pt-24 pb-16">
        {/* Header */}
        <div className="flex items-center gap-3 mb-8">
          <button
            onClick={() => navigate("/my/verticals")}
            className="text-muted hover:text-foreground transition-colors"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <div>
            <h1 className="text-xl font-bold text-foreground">
              {verticalLabel} Data Sources
            </h1>
            <p className="text-sm text-muted mt-0.5">
              Connect read-only data sources to prove your {verticalLabel.toLowerCase()} performance
            </p>
          </div>
        </div>

        {/* Connected sources */}
        <section className="mb-8">
          <h2 className="text-sm font-semibold text-foreground mb-3">Connected</h2>
          {loadingSources ? (
            <p className="text-sm text-muted">Loading…</p>
          ) : sources.length === 0 ? (
            <p className="text-sm text-muted">No data sources connected yet</p>
          ) : (
            <ul className="space-y-2">
              {sources.map((src) => (
                <li
                  key={src.id}
                  className="flex items-center justify-between rounded-[var(--radius-lg)] border border-border bg-surface px-4 py-3"
                >
                  <div>
                    <span className="text-sm font-medium text-foreground capitalize">{src.sourceType}</span>
                    <span className="ml-2 text-xs text-muted font-mono truncate max-w-[200px]">
                      {src.identifier}
                    </span>
                  </div>
                  <button
                    onClick={() => handleRemove(src.id)}
                    disabled={removing === src.id}
                    className="text-xs text-muted hover:text-pomelo transition-colors disabled:opacity-50"
                  >
                    {removing === src.id ? "removing…" : "remove"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Add new source */}
        <section className="rounded-[var(--radius-lg)] border border-border bg-surface p-6">
          <h2 className="text-sm font-semibold text-foreground mb-4">Add Data Source</h2>

          {/* Source type selector */}
          {sourceConfigs.length > 1 && (
            <div className="mb-4">
              <label className="text-xs font-medium text-muted mb-1.5 block">Source</label>
              <div className="flex gap-2 flex-wrap">
                {sourceConfigs.map((cfg) => (
                  <button
                    key={cfg.sourceType}
                    onClick={() => setSelectedType(cfg.sourceType)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      selectedType === cfg.sourceType
                        ? "bg-lime/15 text-lime"
                        : "bg-stone text-muted hover:text-foreground"
                    }`}
                  >
                    {cfg.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Identifier field */}
          <div className="mb-4">
            <label className="text-xs font-medium text-muted mb-1.5 block">
              {selectedConfig?.identifierLabel ?? "Identifier"}
            </label>
            <input
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={selectedConfig?.identifierPlaceholder ?? ""}
              className="w-full rounded-[var(--radius-md)] border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted focus:outline-none focus:border-lime/50 font-mono"
            />
          </div>

          {/* Secret field (if needed) */}
          {selectedConfig?.secretLabel && (
            <div className="mb-4">
              <label className="text-xs font-medium text-muted mb-1.5 block">
                {selectedConfig.secretLabel}
              </label>
              <input
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={selectedConfig.secretPlaceholder ?? ""}
                className="w-full rounded-[var(--radius-md)] border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted focus:outline-none focus:border-lime/50 font-mono"
              />
              <p className="mt-1 text-[11px] text-muted">
                Stored AES-256 encrypted — never returned in API responses
              </p>
            </div>
          )}

          {addError && (
            <p className="mb-3 text-xs text-pomelo">{addError}</p>
          )}

          <button
            onClick={handleAdd}
            disabled={adding || !identifier.trim()}
            className="rounded-[var(--radius-md)] bg-lime px-5 py-2 text-sm font-semibold text-coal hover:bg-lime/85 transition-colors disabled:opacity-50"
          >
            {adding ? "Connecting…" : "Connect Source"}
          </button>
        </section>

        {/* Privacy note */}
        <p className="mt-6 text-[11px] text-muted text-center">
          Only read-only access required. API secrets are encrypted before storage and never logged.
          Raw metrics stay private — only your score is published on-chain after you opt in.
        </p>
      </main>
    </div>
  );
}
