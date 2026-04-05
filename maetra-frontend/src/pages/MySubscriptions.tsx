import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Navbar } from "@/components/Navbar";
import { useAuth } from "@/context/AuthContext";
import { useAuth as _useAuth } from "@/context/AuthContext";
import { useMaetraPrograms } from "@/hooks/useMaetraPrograms";
import { api } from "@/lib/api";
import {
  getLocalSubscriptions,
  removeLocalSubscription,
  type LocalSubscription,
} from "@/lib/subscriptionStore";

export default function MySubscriptionsPage() {
  const { user, token, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { removeSubscription, blindIdFor, connected: walletConnected } = useMaetraPrograms();

  // Subscriptions live in localStorage (privacy model: no subscriber FK in backend)
  const [subs, setSubs] = useState<LocalSubscription[]>([]);
  const [cancelling, setCancelling] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) navigate("/login");
  }, [authLoading, user, navigate]);

  useEffect(() => {
    setSubs(getLocalSubscriptions());
  }, []);

  const handleCancel = async (sub: LocalSubscription) => {
    if (!token) return;
    setCancelling(sub.creatorId);
    try {
      // Derive blindId (same nonce in localStorage)
      const blindId = walletConnected
        ? await blindIdFor(sub.creatorSolanaAddress)
        : sub.blindId; // fall back to stored blindId

      // Remove on-chain record
      if (walletConnected && sub.creatorSolanaAddress) {
        await removeSubscription(sub.creatorSolanaAddress).catch(() => {});
      }

      // Cancel in backend
      await api.subscriptions.cancel(token, sub.creatorId, blindId);

      // Remove from local store
      removeLocalSubscription(sub.creatorId);
      setSubs(getLocalSubscriptions());
    } catch (err) {
      console.error("[Cancel] Error:", err);
    }
    setCancelling(null);
  };

  if (authLoading || !user) return null;

  return (
    <div className="min-h-screen bg-background">
      <Navbar variant="app" />

      <div className="max-w-2xl mx-auto px-6 pt-28 pb-16">
        <h1 className="text-2xl font-bold text-foreground text-center mb-8">
          My Subscriptions
        </h1>

        {subs.length === 0 ? (
          <div className="text-center py-16">
            <p className="text-muted">No active subscriptions</p>
            <p className="text-xs text-muted/50 mt-2">
              Browse the leaderboard and subscribe to creators to see them here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {subs.map((sub) => (
              <div
                key={sub.creatorId}
                className="flex items-center justify-between rounded-[var(--radius-lg)] border border-border bg-surface px-6 py-4"
              >
                <div className="flex items-center gap-4">
                  <div className="h-11 w-11 rounded-full bg-stone flex items-center justify-center text-sm font-semibold text-foreground">
                    {(sub.creatorDisplayName || sub.creatorUsername || "?")[0].toUpperCase()}
                  </div>
                  <div>
                    <p
                      className="text-sm font-semibold text-foreground cursor-pointer hover:text-lime transition-colors"
                      onClick={() => navigate(`/creator/${sub.creatorUsername}`)}
                    >
                      {sub.creatorDisplayName || sub.creatorUsername}
                    </p>
                    <p className="text-xs text-muted">
                      {sub.priceUsdc ? `$${(Number(BigInt(sub.priceUsdc)) / 1e6).toFixed(2)} USDC` : "Free"} / month
                      {sub.expiresAt && <> &middot; Expires: {new Date(sub.expiresAt).toLocaleDateString()}</>}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => handleCancel(sub)}
                  disabled={cancelling === sub.creatorId}
                  className="rounded-[var(--radius-md)] border border-border px-5 py-2 text-sm text-muted hover:text-foreground hover:border-foreground/30 transition-colors disabled:opacity-50"
                >
                  {cancelling === sub.creatorId ? "Cancelling..." : "Cancel"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
