import { Navbar } from "@/components/Navbar";
import { VerticalLeaderboard } from "@/components/VerticalLeaderboard";

export default function LeaderboardPage() {
  return (
    <div className="min-h-screen bg-background">
      <Navbar variant="app" />
      <main className="mx-auto max-w-7xl px-4 sm:px-6 pt-24 pb-16">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-foreground">Trading Leaderboard</h1>
          <p className="mt-1 text-sm text-muted">
            Verified on-chain performance — win rate, streak &amp; trust score via Hyperliquid
          </p>
        </div>
        <VerticalLeaderboard vertical="trading" />
      </main>
    </div>
  );
}
