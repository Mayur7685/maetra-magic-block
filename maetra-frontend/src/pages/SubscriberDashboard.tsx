/**
 * SubscriberDashboard — My Page view for users with role="SUBSCRIBER".
 *
 * Layout:
 *   Top: profile header (avatar, name, wallet)
 *   Left col: profile info + settings + become-creator CTA
 *   Right col: active subscriptions + alpha feed from those creators
 */

import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Navbar } from "@/components/Navbar";
import { useAuth } from "@/context/AuthContext";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { api, type Post } from "@/lib/api";
import {
  getLocalSubscriptions,
  removeLocalSubscription,
  type LocalSubscription,
} from "@/lib/subscriptionStore";
import { useMaetraPrograms } from "@/hooks/useMaetraPrograms";
import { useTxToast } from "@/context/TxToastContext";

function timeAgo(iso: string) {
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.floor(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export default function SubscriberDashboard() {
  const { user, token, loading: authLoading, refreshUser } = useAuth();
  const navigate = useNavigate();
  const { connected, publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const { removeSubscription, blindIdFor } = useMaetraPrograms();

  const [subs, setSubs] = useState<LocalSubscription[]>([]);
  const [feed, setFeed] = useState<(Post & { creatorUsername: string })[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const { showTx } = useTxToast();

  // Profile edit
  const [editingBio, setEditingBio] = useState(false);
  const [bio, setBio] = useState(user?.bio ?? "");
  const [savingBio, setSavingBio] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) navigate("/login");
  }, [authLoading, user, navigate]);

  useEffect(() => {
    const loaded = getLocalSubscriptions();
    setSubs(loaded);

    if (!token || loaded.length === 0) return;

    // Fetch recent posts from all subscribed creators
    setFeedLoading(true);
    Promise.allSettled(
      loaded.map((s) =>
        s.creatorUsername
          ? api.posts.creatorPosts(token, s.creatorUsername, s.blindId)
              .then((d) => d.posts.map((p) => ({ ...p, creatorUsername: s.creatorUsername! })))
          : Promise.resolve([])
      )
    )
      .then((results) => {
        const all = results
          .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
          .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
          .slice(0, 20);
        setFeed(all);
      })
      .finally(() => setFeedLoading(false));
  }, [token, authLoading]);

  const handleCancel = async (sub: LocalSubscription) => {
    if (!token) return;
    setCancelling(sub.creatorId);
    try {
      const blindId = connected
        ? await blindIdFor(sub.creatorSolanaAddress)
        : sub.blindId;
      if (connected && sub.creatorSolanaAddress) {
        const sig = await removeSubscription(sub.creatorSolanaAddress).catch(() => null);
        if (sig) showTx(sig, "Subscription cancelled");
      }
      await api.subscriptions.cancel(token, sub.creatorId, blindId);
      removeLocalSubscription(sub.creatorId);
      setSubs(getLocalSubscriptions());
      setFeed((prev) => prev.filter((p) => p.creatorUsername !== sub.creatorUsername));
    } catch (err) {
      console.error("[Cancel]", err);
    }
    setCancelling(null);
  };

  const saveBio = async () => {
    if (!token) return;
    setSavingBio(true);
    try {
      await api.profile.update(token, { bio });
      await refreshUser();
      setEditingBio(false);
    } finally {
      setSavingBio(false);
    }
  };

  if (authLoading || !user) return null;

  const address = publicKey?.toBase58();

  return (
    <div className="min-h-screen bg-background">
      <Navbar variant="app" />

      <main className="mx-auto max-w-7xl px-4 sm:px-6 pt-24 pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-8 items-start">

          {/* ── Left column ───────────────────────────────────────────────── */}
          <div className="space-y-5">

            {/* Profile */}
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <div className="flex items-center gap-3">
                <div className="h-12 w-12 rounded-full bg-stone flex items-center justify-center text-lg font-semibold text-foreground shrink-0">
                  {(user.displayName || user.username || user.email)[0].toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-foreground truncate">
                      {user.displayName || user.username || "Anonymous"}
                    </span>
                    <span className="inline-flex items-center rounded-full bg-stone px-2 py-0.5 text-[10px] font-medium text-muted">
                      Subscriber
                    </span>
                  </div>
                  {user.xHandle && <p className="text-xs text-muted mt-0.5">@{user.xHandle}</p>}
                </div>
              </div>
            </div>

            {/* Wallet */}
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <p className="text-xs font-medium text-muted mb-3">Solana Wallet</p>
              {connected && address ? (
                <div className="flex items-center gap-2">
                  <div className="h-2 w-2 rounded-full bg-lime shrink-0" />
                  <span className="text-sm font-mono text-foreground truncate">
                    {address.slice(0, 10)}…{address.slice(-6)}
                  </span>
                </div>
              ) : (
                <button
                  onClick={() => setVisible(true)}
                  className="w-full rounded-[var(--radius-md)] bg-lime px-4 py-2 text-sm font-semibold text-coal hover:bg-lime/85 transition-colors"
                >
                  Connect Wallet
                </button>
              )}
            </div>

            {/* Bio */}
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <div className="flex items-center justify-between mb-3">
                <p className="text-xs font-medium text-muted">Bio</p>
                {!editingBio && (
                  <button
                    onClick={() => { setBio(user.bio ?? ""); setEditingBio(true); }}
                    className="text-muted hover:text-foreground transition-colors"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                    </svg>
                  </button>
                )}
              </div>
              {editingBio ? (
                <div>
                  <textarea
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    rows={3}
                    placeholder="Tell creators about yourself..."
                    className="w-full rounded-[var(--radius-md)] border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted/50 outline-none focus:border-lime/50 resize-none mb-2"
                  />
                  <div className="flex gap-2">
                    <button onClick={() => setEditingBio(false)} className="text-xs text-muted hover:text-foreground">Cancel</button>
                    <button onClick={saveBio} disabled={savingBio} className="text-xs text-lime hover:text-lime/80 disabled:opacity-50">
                      {savingBio ? "Saving…" : "Save"}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted leading-relaxed">
                  {user.bio || <span className="text-muted/50 italic">No bio yet</span>}
                </p>
              )}
            </div>

            {/* Become a Creator CTA */}
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <span className="inline-flex items-center rounded-full bg-lime/10 px-2 py-0.5 text-[10px] font-medium text-lime mb-3">
                Unlock Creator Mode
              </span>
              <p className="text-sm font-semibold text-foreground mb-1">Share your alpha</p>
              <p className="text-xs text-muted leading-relaxed mb-4">
                Publish encrypted posts, prove your performance on-chain, and earn from subscriptions.
              </p>
              <button
                onClick={async () => {
                  if (!token) return;
                  await api.profile.update(token, { role: "CREATOR" });
                  await refreshUser();
                  navigate("/my/verticals");
                }}
                className="w-full rounded-[var(--radius-md)] bg-lime px-4 py-2 text-sm font-semibold text-coal hover:bg-lime/85 transition-colors"
              >
                Switch to Creator
              </button>
            </div>

          </div>

          {/* ── Right column ──────────────────────────────────────────────── */}
          <div className="space-y-8">

            {/* Active subscriptions */}
            <section>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-foreground">
                  Active Subscriptions
                  {subs.length > 0 && (
                    <span className="ml-2 text-xs font-normal text-muted">({subs.length})</span>
                  )}
                </h2>
                <button
                  onClick={() => navigate("/leaderboard")}
                  className="text-xs text-lime hover:text-lime/80 transition-colors"
                >
                  Discover creators →
                </button>
              </div>

              {subs.length === 0 ? (
                <div className="rounded-[var(--radius-lg)] border border-dashed border-border p-10 text-center">
                  <p className="text-sm text-muted mb-1">No active subscriptions</p>
                  <p className="text-xs text-muted/50 mb-4">Browse the leaderboard and subscribe to top traders.</p>
                  <button
                    onClick={() => navigate("/leaderboard")}
                    className="rounded-[var(--radius-md)] border border-border px-5 py-2 text-sm text-foreground hover:bg-surface transition-colors"
                  >
                    Browse Leaderboard
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {subs.map((sub) => (
                    <div
                      key={sub.creatorId}
                      className="rounded-[var(--radius-lg)] border border-border bg-surface p-4"
                    >
                      <div className="flex items-center gap-3 mb-3">
                        <div
                          className="h-10 w-10 rounded-full bg-stone flex items-center justify-center text-sm font-semibold text-foreground cursor-pointer hover:ring-2 hover:ring-lime/30 transition-all shrink-0"
                          onClick={() => navigate(`/creator/${sub.creatorUsername}`)}
                        >
                          {(sub.creatorDisplayName || sub.creatorUsername || "?")[0].toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p
                            className="text-sm font-semibold text-foreground truncate cursor-pointer hover:text-lime transition-colors"
                            onClick={() => navigate(`/creator/${sub.creatorUsername}`)}
                          >
                            {sub.creatorDisplayName || sub.creatorUsername}
                          </p>
                          <p className="text-xs text-muted">
                            {sub.priceUsdc
                              ? `$${(Number(BigInt(sub.priceUsdc)) / 1e6).toFixed(2)} USDC / mo`
                              : "Free"}
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => navigate(`/creator/${sub.creatorUsername}`)}
                          className="flex-1 rounded-[var(--radius-md)] bg-lime/10 text-lime text-xs font-medium py-1.5 hover:bg-lime/20 transition-colors"
                        >
                          View Alpha
                        </button>
                        <button
                          onClick={() => handleCancel(sub)}
                          disabled={cancelling === sub.creatorId}
                          className="rounded-[var(--radius-md)] border border-border px-3 text-xs text-muted hover:text-foreground transition-colors disabled:opacity-50"
                        >
                          {cancelling === sub.creatorId ? "…" : "Cancel"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Alpha feed */}
            {subs.length > 0 && (
              <section>
                <h2 className="text-sm font-semibold text-foreground mb-4">Recent Alpha</h2>
                {feedLoading ? (
                  <p className="text-sm text-muted">Loading posts…</p>
                ) : feed.length === 0 ? (
                  <div className="rounded-[var(--radius-lg)] border border-dashed border-border p-8 text-center">
                    <p className="text-sm text-muted">No posts yet from your subscriptions</p>
                    <p className="text-xs text-muted/50 mt-1">Check back soon — creators publish encrypted alpha here.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {feed.map((post) => (
                      <article
                        key={post.id}
                        className="rounded-[var(--radius-lg)] border border-border bg-surface p-5 cursor-pointer hover:border-lime/20 transition-colors"
                        onClick={() => navigate(`/creator/${post.creatorUsername}`)}
                      >
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <div className="h-7 w-7 rounded-full bg-stone flex items-center justify-center text-xs font-semibold text-foreground">
                              {post.creatorUsername[0].toUpperCase()}
                            </div>
                            <span className="text-xs font-medium text-foreground">{post.creatorUsername}</span>
                          </div>
                          <span className="text-xs text-muted">{timeAgo(post.publishedAt)}</span>
                        </div>
                        <h3 className="text-sm font-semibold text-foreground mb-1.5">{post.title}</h3>
                        <p className="text-xs text-muted line-clamp-2 leading-relaxed">
                          {post.contentEncrypted
                            ? "🔒 Encrypted — open creator profile to decrypt"
                            : "No content"}
                        </p>
                        {post.chainPostId && (
                          <span className="mt-2 inline-flex items-center gap-1 text-[10px] text-lime/70 font-medium">
                            <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="10"/></svg>
                            on-chain #{post.chainPostId}
                          </span>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
