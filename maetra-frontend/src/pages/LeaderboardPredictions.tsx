import { Navbar } from "@/components/Navbar";
import { VerticalLeaderboard } from "@/components/VerticalLeaderboard";

export default function LeaderboardPredictionsPage() {
  return (
    <div className="min-h-screen bg-background">
      <Navbar variant="app" />
      <main className="mx-auto max-w-7xl px-4 sm:px-6 pt-24 pb-16">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-foreground">Prediction Markets Leaderboard</h1>
          <p className="mt-1 text-sm text-muted">
            Calibrated probability accuracy — Brier score &amp; early-entry bonus via Polymarket
          </p>
        </div>
        <VerticalLeaderboard vertical="prediction" />
      </main>
    </div>
  );
}
