import { useState } from "react";
import { LeaderboardPreview } from "./LeaderboardPreview";

const TABS = ["Leaderboard", "Post", "Monetize", "Share", "Subscribe", "How It Works"] as const;

function AppChrome({ active }: { active: "leaderboard" | "subscriptions" | "mypage" }) {
  return (
    <div className="flex items-center justify-between border-b border-border px-6 py-3">
      <div className="flex items-center gap-6">
        <div className="flex items-center gap-2">
          <div className="h-5 w-5 rounded-full bg-lime flex items-center justify-center">
            <div className="h-1.5 w-1.5 rounded-full bg-coal" />
          </div>
          <span className="text-sm font-semibold text-foreground">maetra</span>
        </div>
        <span className={`text-sm ${active === "leaderboard" ? "font-medium text-foreground" : "text-muted"}`}>Leaderboard</span>
        <span className={`text-sm ${active === "subscriptions" ? "font-medium text-foreground" : "text-muted"}`}>My Subscriptions</span>
        <span className={`text-sm ${active === "mypage" ? "font-medium text-foreground" : "text-muted"}`}>My Page</span>
      </div>
      <div className="rounded-[var(--radius-sm)] border border-border px-3 py-1 text-xs text-muted font-mono">
        7xKp…3nRq
      </div>
    </div>
  );
}

function PostPreview() {
  return (
    <div className="rounded-[var(--radius-lg)] border border-border bg-surface overflow-hidden">
      <AppChrome active="mypage" />
      <div className="flex">
        {/* Left sidebar */}
        <div className="w-56 border-r border-border p-5">
          <div className="flex items-center gap-2 mb-3">
            <div className="h-9 w-9 rounded-full bg-stone flex items-center justify-center text-xs font-semibold text-foreground">M</div>
            <div>
              <p className="text-sm font-semibold text-foreground">MrMiyagi</p>
              <p className="text-xs text-muted">@mrmiyagi__</p>
            </div>
          </div>
          <span className="inline-flex rounded-full bg-lemon/15 text-lemon px-2 py-0.5 text-xs font-medium">Middleweight</span>
          <div className="flex gap-1 mt-2">
            <span className="rounded-full bg-lime/15 text-lime px-2 py-0.5 text-[10px] font-medium">Trading</span>
            <span className="rounded-full bg-lemon/15 text-lemon px-2 py-0.5 text-[10px] font-medium">DeFi</span>
          </div>
          <div className="mt-4 flex gap-2">
            <div className="flex-1 rounded-[var(--radius-sm)] border border-border py-1.5 text-center text-[10px] text-muted">Draft</div>
            <div className="flex-1 rounded-[var(--radius-sm)] bg-foreground py-1.5 text-center text-[10px] font-medium text-background">Publish</div>
          </div>
        </div>

        {/* Post content */}
        <div className="flex-1 p-6">
          <div className="rounded-[var(--radius-md)] border border-border bg-background/30 p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <div className="h-7 w-7 rounded-full bg-stone flex items-center justify-center text-[10px] font-semibold text-foreground">M</div>
                <span className="text-sm font-medium text-foreground">MrMiyagi</span>
                <span className="text-[10px] font-medium bg-lime/15 text-lime px-2 py-0.5 rounded-full">on-chain #12</span>
              </div>
              <span className="text-xs text-muted">Published: 03/05/2025</span>
            </div>
            <h3 className="text-base font-semibold text-foreground mb-2">SOL perpetuals are coiling — here's my setup</h3>
            <p className="text-xs text-muted leading-relaxed">
              After weeks of consolidation between $140–$155, SOL perp OI is quietly building again on Drift and Jupiter. Funding rates just flipped slightly negative — historically a precursor to a squeeze...
            </p>
            <p className="text-xs text-muted leading-relaxed mt-2">
              My bias is long above $158 with a target at $175. Stop below the weekly low at $136. This post is hashed and verified on-chain — you can always audit it later.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-lime">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
              </svg>
              <span className="text-[10px] text-lime font-medium">Content hash committed to Solana</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function MonetizePreview() {
  return (
    <div className="rounded-[var(--radius-lg)] border border-border bg-surface overflow-hidden">
      <AppChrome active="mypage" />

      <div className="flex items-center justify-center py-10">
        <div className="w-80">
          <h3 className="text-lg font-semibold text-foreground text-center mb-1">Subscription offering</h3>
          <p className="text-xs text-muted text-center mb-6">Subscribers pay USDC directly to your Solana wallet</p>

          <div className="space-y-4">
            <div>
              <label className="block text-xs text-muted mb-1.5">What alpha do you share?</label>
              <div className="rounded-[var(--radius-md)] border border-border bg-background/50 px-3 py-2.5 text-xs text-foreground">
                SOL perp setups + DeFi yield plays, weekly
              </div>
            </div>

            <div>
              <label className="block text-xs text-muted mb-1.5">Subscription price (USDC / month)</label>
              <div className="flex gap-2 mb-2">
                <div className="flex-1 rounded-[var(--radius-sm)] border border-border py-2 text-center text-xs text-muted">$5</div>
                <div className="flex-1 rounded-[var(--radius-sm)] border border-lime/40 bg-lime/10 py-2 text-center text-xs text-lime font-medium">$10</div>
                <div className="flex-1 rounded-[var(--radius-sm)] border border-border py-2 text-center text-xs text-muted">Other</div>
              </div>
            </div>

            <div>
              <label className="block text-xs text-muted mb-1.5">Solana wallet (receives USDC payments)</label>
              <div className="rounded-[var(--radius-md)] border border-lime/30 bg-lime/5 px-3 py-2 text-xs text-foreground font-mono truncate flex items-center gap-2">
                <div className="h-1.5 w-1.5 rounded-full bg-lime shrink-0" />
                7xKp3mN...3nRq
              </div>
            </div>

            <div>
              <label className="block text-xs text-muted mb-1.5">Privacy</label>
              <div className="rounded-[var(--radius-md)] border border-border bg-background/50 px-3 py-2.5 flex items-center gap-2">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-lime shrink-0">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
                <span className="text-xs text-muted">Subscriber wallets stored only as blind hashes — you never see who subscribed</span>
              </div>
            </div>

            <div className="rounded-[var(--radius-md)] bg-foreground py-2.5 text-center text-sm font-semibold text-background cursor-pointer">
              Save &amp; Publish On-chain
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function SharePreview() {
  return (
    <div className="rounded-[var(--radius-lg)] border border-border bg-surface overflow-hidden">
      <AppChrome active="mypage" />

      <div className="flex">
        <div className="w-72 border-r border-border p-6">
          <div className="flex items-center gap-3 mb-3">
            <div className="h-12 w-12 rounded-full bg-stone flex items-center justify-center text-lg font-semibold text-foreground">J</div>
            <div>
              <p className="text-sm font-semibold text-foreground">JQK3R</p>
              <p className="text-xs text-muted">@BobyJinda</p>
            </div>
          </div>
          <span className="inline-flex rounded-full bg-lime/15 text-lime px-2.5 py-0.5 text-xs font-medium">Lightweight</span>
          <div className="flex gap-1.5 mt-2">
            <span className="rounded-full bg-lemon/15 text-lemon px-2 py-0.5 text-[10px] font-medium">Predictions</span>
          </div>

          <div className="mt-5">
            <p className="text-[10px] text-muted mb-2">This month (score verified on-chain):</p>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <p className="text-[10px] text-muted">Win rate</p>
                <p className="text-xs font-semibold text-lime">68%</p>
              </div>
              <div>
                <p className="text-[10px] text-muted">Win streak</p>
                <p className="text-xs font-semibold text-foreground">4</p>
              </div>
              <div>
                <p className="text-[10px] text-muted">Trust score</p>
                <p className="text-xs font-semibold text-foreground">2.84</p>
              </div>
              <div>
                <p className="text-[10px] text-muted">Trades</p>
                <p className="text-xs font-semibold text-foreground">47</p>
              </div>
              <div>
                <p className="text-[10px] text-muted">Pos. opened</p>
                <p className="text-xs font-semibold text-foreground">22</p>
              </div>
              <div>
                <p className="text-[10px] text-muted">Pos. closed</p>
                <p className="text-xs font-semibold text-foreground">21</p>
              </div>
            </div>
          </div>

          <div className="mt-4">
            <p className="text-[10px] text-muted mb-1">Bio</p>
            <p className="text-[10px] text-muted leading-relaxed">Prediction markets on Polymarket. High-conviction macro calls. All performance computed inside Intel TDX — raw positions never exposed.</p>
          </div>
        </div>

        {/* Share area */}
        <div className="flex-1 flex items-center justify-center py-12">
          <div className="text-center">
            <div className="h-14 w-14 rounded-full bg-stone flex items-center justify-center text-xl font-semibold text-foreground mx-auto mb-3">J</div>
            <p className="text-sm font-semibold text-foreground mb-1">Share your public profile</p>
            <p className="text-xs text-muted mb-4">Subscribers see your score — never your raw trades</p>
            <div className="rounded-[var(--radius-md)] border border-border bg-background/50 px-4 py-2 text-xs text-muted font-mono mb-3">
              maetra.app/JQK3R
            </div>
            <div className="rounded-[var(--radius-md)] bg-lime px-5 py-2 text-xs font-semibold text-coal inline-block cursor-pointer">
              Copy Link
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function SubscribePreview() {
  return (
    <div className="rounded-[var(--radius-lg)] border border-border bg-surface overflow-hidden">
      <AppChrome active="subscriptions" />

      <div className="px-8 py-8">
        <h3 className="text-lg font-semibold text-foreground text-center mb-1">My Subscriptions</h3>
        <p className="text-xs text-muted text-center mb-6">Your wallet identity is never stored — only a blind hash on-chain</p>
        <div className="max-w-lg mx-auto space-y-3">
          {[
            { name: "MrMiyagi", avatar: "M", price: "$15 USDC", date: "Jun 5, 2025", weight: "Middleweight", wColor: "text-lemon" },
            { name: "heycape_", avatar: "H", price: "$10 USDC", date: "Jul 5, 2025", weight: "Heavyweight", wColor: "text-pomelo" },
            { name: "akshat",   avatar: "A", price: "Free",     date: "—",           weight: "Lightweight", wColor: "text-lime" },
          ].map((sub) => (
            <div key={sub.name} className="flex items-center justify-between rounded-[var(--radius-md)] border border-border bg-background/30 px-5 py-3">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-full bg-stone flex items-center justify-center text-xs font-semibold text-foreground">
                  {sub.avatar}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-foreground">{sub.name}</p>
                    <span className={`text-[10px] font-medium ${sub.wColor}`}>{sub.weight}</span>
                  </div>
                  <p className="text-[10px] text-muted">
                    {sub.price !== "Free" ? `${sub.price} / month · Next charge: ${sub.date}` : "Free access"}
                  </p>
                </div>
              </div>
              <div className="rounded-[var(--radius-sm)] border border-border px-3 py-1 text-xs text-muted cursor-pointer hover:text-foreground transition-colors">
                Cancel
              </div>
            </div>
          ))}
        </div>

        <div className="mt-5 rounded-[var(--radius-md)] border border-lime/20 bg-lime/5 px-4 py-3 max-w-lg mx-auto flex items-start gap-2">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-lime mt-0.5 shrink-0">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <p className="text-[10px] text-muted leading-relaxed">
            Subscriptions are recorded on MagicBlock's Ephemeral Rollup using only your blind ID — your Solana wallet never appears on Solana base layer.
          </p>
        </div>
      </div>
    </div>
  );
}

function HowItWorksPreview() {
  return (
    <div className="rounded-[var(--radius-lg)] border border-border bg-surface overflow-hidden">
      <div className="flex items-center justify-between border-b border-border px-6 py-3">
        <div className="flex items-center gap-2">
          <div className="h-5 w-5 rounded-full bg-lime flex items-center justify-center">
            <div className="h-1.5 w-1.5 rounded-full bg-coal" />
          </div>
          <span className="text-sm font-semibold text-foreground">maetra</span>
        </div>
        <span className="text-xs text-muted">Powered by Solana + MagicBlock</span>
      </div>

      <div className="px-8 py-10">
        <h3 className="text-lg font-semibold text-foreground text-center mb-8">How Maetra Works</h3>
        <div className="grid grid-cols-3 gap-6 max-w-2xl mx-auto">
          {[
            {
              step: "1",
              title: "Prove Performance",
              desc: "Connect your exchange or wallet. Maetra syncs your trade metrics and sends raw inputs to an Intel TDX TEE via MagicBlock. Your raw data is computed privately inside the enclave — only the derived score is committed to Solana.",
              color: "bg-lime/15 text-lime",
            },
            {
              step: "2",
              title: "Build Reputation",
              desc: "Your Trust Score, Win Rate, and Weight Class are computed inside the TEE and written to a ScoreAccount PDA on Solana base layer. The on-chain score is public and verifiable — the inputs that produced it are not.",
              color: "bg-lemon/15 text-lemon",
            },
            {
              step: "3",
              title: "Monetize Alpha",
              desc: "Set a USDC subscription price. Subscribers pay directly to your Solana wallet. Subscription records are stored on MagicBlock's Ephemeral Rollup using only a blind ID hash — subscriber identity never touches Solana base layer.",
              color: "bg-pomelo/15 text-pomelo",
            },
          ].map((item) => (
            <div key={item.step} className="text-center">
              <div className={`h-10 w-10 rounded-full ${item.color} flex items-center justify-center text-sm font-bold mx-auto mb-3`}>
                {item.step}
              </div>
              <h4 className="text-sm font-semibold text-foreground mb-2">{item.title}</h4>
              <p className="text-xs text-muted leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>

        {/* Tech stack badges */}
        <div className="mt-8 max-w-lg mx-auto space-y-3">
          <div className="rounded-[var(--radius-md)] border border-border bg-background/30 p-4">
            <div className="flex items-center gap-3 mb-2">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-lime">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
              </svg>
              <span className="text-xs font-semibold text-foreground">MagicBlock Intel TDX — Private Score Computation</span>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              Raw trading inputs (win rate, PnL, trade count) are passed as instruction args to a TEE validator. They're processed privately inside Intel TDX and discarded — only the score is committed to Solana via <code className="font-mono text-lime">commit_accounts</code>.
            </p>
          </div>
          <div className="rounded-[var(--radius-md)] border border-border bg-background/30 p-4">
            <div className="flex items-center gap-3 mb-2">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-lemon">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              <span className="text-xs font-semibold text-foreground">MagicBlock Ephemeral Rollup — Private Subscriptions</span>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              Subscription records are written to the ER using a <code className="font-mono text-lemon">blind_id</code> (SHA-256 hash). Subscriber wallets appear only inside the rollup — never on Solana base layer. Post content is AES-256 encrypted; servers store only ciphertext.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function FeatureTabs() {
  const [activeTab, setActiveTab] = useState<string>("Leaderboard");

  return (
    <div className="w-full max-w-5xl mx-auto">
      {/* Tab buttons */}
      <div className="flex rounded-[var(--radius-lg)] border border-border bg-surface overflow-hidden mb-8">
        {TABS.map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`flex-1 py-3 text-sm font-medium transition-all ${
              activeTab === tab
                ? "bg-lime text-coal rounded-[var(--radius-md)] m-1"
                : "text-muted hover:text-foreground"
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {activeTab === "Leaderboard"   && <LeaderboardPreview />}
      {activeTab === "Post"          && <PostPreview />}
      {activeTab === "Monetize"      && <MonetizePreview />}
      {activeTab === "Share"         && <SharePreview />}
      {activeTab === "Subscribe"     && <SubscribePreview />}
      {activeTab === "How It Works"  && <HowItWorksPreview />}
    </div>
  );
}
