/**
 * ProofSubmitButton — full "Upload Score" flow for any vertical.
 *
 * Flow:
 *  1. GET /api/verticals/:vertical/proof-inputs  (check metrics fresh)
 *  2. submitPerformance(vertical, inputs)         (on-chain tx via wallet)
 *  3. optIntoLeaderboard(vertical)               (on-chain tx via wallet)
 *  4. POST /api/leaderboard/:vertical/publish    (backend writes entry)
 */

import { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useMaetraPrograms, Vertical, type VerticalValue } from "@/hooks/useMaetraPrograms";
import { useTxToast } from "@/context/TxToastContext";
import { api } from "@/lib/api";

type VerticalKey = "trading" | "defi-yield" | "prediction";

const VERTICAL_ENUM: Record<VerticalKey, VerticalValue> = {
  "trading":     Vertical.Trading,
  "defi-yield":  Vertical.DefiYield,
  "prediction":  Vertical.Prediction,
};

interface Props {
  vertical: VerticalKey;
  onSuccess?: (txSig: string) => void;
  className?: string;
  disabled?: boolean;
}

type Step = "idle" | "fetching" | "setting-up" | "submitting" | "opting" | "publishing" | "done";

const STEP_LABELS: Record<Step, string> = {
  idle:         "Upload Score",
  fetching:     "Fetching metrics...",
  "setting-up": "Setting up TEE...",
  submitting:   "Signing submit tx...",
  opting:       "Signing opt-in tx...",
  publishing:   "Publishing...",
  done:         "Score published!",
};

export function ProofSubmitButton({ vertical, onSuccess, className, disabled: externalDisabled }: Props) {
  const { token } = useAuth();
  const { submitPerformance, optIntoLeaderboard, connected } = useMaetraPrograms();
  const { showTx } = useTxToast();
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);

  const verticalEnum = VERTICAL_ENUM[vertical];
  const busy = step !== "idle" && step !== "done";

  const handleClick = async () => {
    if (!token) { setError("Not logged in"); return; }
    if (!connected) { setError("Connect your wallet first"); return; }
    setError(null);
    setStep("fetching");

    try {
      // 1. Fetch proof inputs
      const { proofInputs } = await api.verticals.proofInputs(token, vertical);

      // 2. Submit performance on-chain (auto-runs TEE setup on first use)
      setStep("setting-up");
      const submitSig = await submitPerformance(verticalEnum, proofInputs, () => setStep("submitting"));
      showTx(submitSig, "Score computed in TEE", true);

      // 3. Opt into leaderboard — score is now written to LeaderboardEntry PDA on-chain
      setStep("opting");
      const optSig = await optIntoLeaderboard(verticalEnum);
      showTx(optSig, "Leaderboard opt-in confirmed");

      // 4. Publish to backend — reads on-chain score from LeaderboardEntry PDA
      setStep("publishing");
      await api.verticals.publishScore(token, vertical, submitSig, optSig);

      setStep("done");
      onSuccess?.(submitSig);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
      setStep("idle");
    }
  };

  return (
    <div className={className}>
      <button
        onClick={handleClick}
        disabled={busy || step === "done" || !connected || !!externalDisabled}
        className="w-full rounded-[var(--radius-md)] bg-lime py-2.5 px-4 text-sm font-semibold text-coal hover:bg-lime/85 transition-colors disabled:opacity-50"
      >
        {STEP_LABELS[step]}
      </button>
      {error && (
        <p className="mt-2 text-xs text-tangerine">
          {error}
          {error.toLowerCase().includes("stale") && (
            <span className="block mt-0.5 text-muted">Run Sync (or Demo Sync) above, then try again.</span>
          )}
        </p>
      )}
      {!connected && (
        <p className="mt-1 text-xs text-muted">Connect wallet to upload score</p>
      )}
    </div>
  );
}
