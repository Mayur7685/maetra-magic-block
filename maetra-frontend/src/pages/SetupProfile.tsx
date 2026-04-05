import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Navbar } from "@/components/Navbar";
import { useAuth } from "@/context/AuthContext";
import { useWallet } from "@solana/wallet-adapter-react";
import { api } from "@/lib/api";

type Role = "CREATOR" | "SUBSCRIBER";

export default function SetupProfilePage() {
  const [step, setStep] = useState<1 | 2>(1);
  const [role, setRole] = useState<Role | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const navigate = useNavigate();
  const { token, refreshUser } = useAuth();
  const { connected: isConnected, publicKey } = useWallet();
  const address = publicKey?.toBase58();

  const handleRoleNext = () => {
    if (!role) return;
    setStep(2);
  };

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!token || !role) return navigate("/login");
    setError("");
    setLoading(true);
    try {
      await api.profile.update(token, { displayName: displayName || undefined, role });
      if (isConnected && address) {
        await api.profile.connectWallet(token, address);
      }
      await refreshUser();
      // Route based on role
      navigate(role === "CREATOR" ? "/my/verticals" : "/leaderboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update profile");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar variant="app" />
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[700px] h-[400px] bg-lime/5 rounded-full blur-[120px] pointer-events-none" />

      <div className="flex items-center justify-center min-h-screen px-6 pt-20">
        <div className="relative w-full max-w-lg flex flex-col items-center">

          {/* Step indicator */}
          <div className="flex items-center gap-2 mb-10">
            {[1, 2].map((s) => (
              <div key={s} className="flex items-center gap-2">
                <div className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-semibold transition-colors ${
                  step === s ? "bg-lime text-coal" : step > s ? "bg-lime/30 text-lime" : "bg-stone text-muted"
                }`}>
                  {step > s ? (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                  ) : s}
                </div>
                {s < 2 && <div className={`h-px w-8 transition-colors ${step > s ? "bg-lime/40" : "bg-border"}`} />}
              </div>
            ))}
          </div>

          {/* ── Step 1: Role ── */}
          {step === 1 && (
            <div className="w-full">
              <h1 className="text-xl font-semibold text-foreground text-center mb-2">
                How will you use Maetra?
              </h1>
              <p className="text-sm text-muted text-center mb-10">
                You can always change this later from your profile.
              </p>

              <div className="grid grid-cols-2 gap-4 mb-8">
                {/* Creator card */}
                <button
                  onClick={() => setRole("CREATOR")}
                  className={`relative rounded-[var(--radius-lg)] border-2 p-6 text-left transition-all ${
                    role === "CREATOR"
                      ? "border-lime bg-lime/5"
                      : "border-border bg-surface hover:border-lime/30"
                  }`}
                >
                  {role === "CREATOR" && (
                    <div className="absolute top-3 right-3 h-5 w-5 rounded-full bg-lime flex items-center justify-center">
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                    </div>
                  )}
                  <div className="h-10 w-10 rounded-[var(--radius-md)] bg-lime/15 flex items-center justify-center mb-4">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-lime">
                      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
                    </svg>
                  </div>
                  <p className="text-sm font-semibold text-foreground mb-1">Creator</p>
                  <p className="text-xs text-muted leading-relaxed">
                    Publish alpha, prove performance on-chain, and monetize your edge.
                  </p>
                </button>

                {/* Subscriber card */}
                <button
                  onClick={() => setRole("SUBSCRIBER")}
                  className={`relative rounded-[var(--radius-lg)] border-2 p-6 text-left transition-all ${
                    role === "SUBSCRIBER"
                      ? "border-lime bg-lime/5"
                      : "border-border bg-surface hover:border-lime/30"
                  }`}
                >
                  {role === "SUBSCRIBER" && (
                    <div className="absolute top-3 right-3 h-5 w-5 rounded-full bg-lime flex items-center justify-center">
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                    </div>
                  )}
                  <div className="h-10 w-10 rounded-[var(--radius-md)] bg-stone flex items-center justify-center mb-4">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-muted">
                      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  </div>
                  <p className="text-sm font-semibold text-foreground mb-1">Subscriber</p>
                  <p className="text-xs text-muted leading-relaxed">
                    Discover verified traders, follow their alpha, and access exclusive content.
                  </p>
                </button>
              </div>

              <button
                onClick={handleRoleNext}
                disabled={!role}
                className="w-full rounded-[var(--radius-md)] bg-foreground py-2.5 text-sm font-semibold text-background hover:bg-foreground/90 transition-colors disabled:opacity-40"
              >
                Continue
              </button>
            </div>
          )}

          {/* ── Step 2: Profile details ── */}
          {step === 2 && (
            <form onSubmit={handleSubmit} className="w-full">
              <h1 className="text-xl font-semibold text-foreground text-center mb-2">
                Set up your profile
              </h1>
              <p className="text-sm text-muted text-center mb-10">
                {role === "CREATOR"
                  ? "Creators need a display name so subscribers can find them."
                  : "Add your name so creators know who's reading their alpha."}
              </p>

              {error && (
                <div className="mb-4 rounded-[var(--radius-md)] bg-tangerine/10 border border-tangerine/30 px-4 py-2 text-sm text-tangerine">
                  {error}
                </div>
              )}

              <div className="space-y-4">
                {/* Wallet */}
                <div>
                  <label className="block text-xs text-muted mb-1.5">Solana Wallet</label>
                  {isConnected && address ? (
                    <div className="w-full rounded-[var(--radius-md)] border border-lime/30 bg-lime/5 px-4 py-2.5 flex items-center gap-2">
                      <div className="h-2 w-2 rounded-full bg-lime shrink-0" />
                      <span className="text-sm text-foreground font-mono truncate">
                        {address.slice(0, 12)}...{address.slice(-6)}
                      </span>
                    </div>
                  ) : (
                    <div className="w-full rounded-[var(--radius-md)] border border-border bg-surface px-4 py-2.5 text-sm text-muted">
                      Connect wallet using the button in the navbar
                    </div>
                  )}
                </div>

                {/* Display name */}
                <div>
                  <label className="block text-xs text-muted mb-1.5">
                    Display name <span className="text-muted/50">optional</span>
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Alpha Trader"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full rounded-[var(--radius-md)] border border-border bg-surface px-4 py-2.5 text-sm text-foreground placeholder:text-muted/50 outline-none focus:border-lime/50 transition-colors"
                  />
                </div>

                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="rounded-[var(--radius-md)] border border-border px-5 py-2.5 text-sm font-medium text-muted hover:text-foreground transition-colors"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 rounded-[var(--radius-md)] bg-foreground py-2.5 text-sm font-semibold text-background hover:bg-foreground/90 transition-colors disabled:opacity-50"
                  >
                    {loading ? "Saving..." : role === "CREATOR" ? "Go to My Verticals" : "Explore Leaderboard"}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
