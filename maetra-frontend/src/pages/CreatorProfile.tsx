
import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Navbar } from "@/components/Navbar";
import { useAuth } from "@/context/AuthContext";
import { useMaetraPrograms } from "@/hooks/useMaetraPrograms";
import { api, CreatorProfile, Post } from "@/lib/api";
import {
  getLocalKeypair,
  importPrivateKey,
  importPublicKey,
  unwrapCEKAsSubscriber,
  aesDecrypt,
  getLocalCEK,
  storeCEKLocally,
  exportKeyToJWK,
  importCEK,
} from "@/lib/crypto";
import { addLocalSubscription, removeLocalSubscription, getLocalSubscriptions } from "@/lib/subscriptionStore";
import { useTxToast } from "@/context/TxToastContext";

const USDC_DECIMALS = 6;

const WEIGHT_STYLES: Record<string, string> = {
  Heavyweight: "bg-pomelo/15 text-pomelo",
  Middleweight: "bg-lemon/15 text-lemon",
  Lightweight: "bg-lime/15 text-lime",
};

export default function CreatorProfilePage() {
  const params = useParams();
  const navigate = useNavigate();
  const { token, user: currentUser } = useAuth();
  const username = params.username as string;
  const isOwnProfile = currentUser?.username === username;

  const [creator, setCreator] = useState<CreatorProfile | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [hasAccess, setHasAccess] = useState(false);
  const [loading, setLoading] = useState(true);
  const [subscribing, setSubscribing] = useState(false);
  const [decryptedContent, setDecryptedContent] = useState<Record<string, string>>({});
  const [subscribeError, setSubscribeError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const { showTx } = useTxToast();

  const {
    subscribe,
    removeSubscription,
    blindIdFor,
    verifyPostIntegrity,
    connected: walletConnected,
  } = useMaetraPrograms();
  const txPending = false;
  const txError: string | null = null;

  // per-post verification state: null = unchecked, true/false = result
  const [verifyState, setVerifyState] = useState<Record<string, boolean | null | "checking">>({});

  /** Decrypt posts using subscriber's CEK (fetched via ECDH key exchange). */
  const decryptSubscriberPosts = async (
    creatorId: string,
    postsToDecrypt: Post[],
    creatorSolanaAddress?: string | null,
  ) => {
    if (!token) return;
    const keypair = getLocalKeypair();
    if (!keypair) return;

    let cek: CryptoKey | null = null;

    const cachedJwk = getLocalCEK(creatorId);
    if (cachedJwk) {
      cek = await importCEK(cachedJwk);
    } else {
      try {
        // Derive blindId using the creator's Solana address (required for privacy-preserving lookup)
        const blindId = creatorSolanaAddress
          ? await blindIdFor(creatorSolanaAddress)
          : null;
        if (!blindId) return;

        const { encryptedCek, creatorPublicKey } = await api.keys.subscriberKey(token, creatorId, blindId);
        if (!encryptedCek || !creatorPublicKey) return; // CEK not yet granted
        const subPrivKey = await importPrivateKey(keypair.privateKeyJwk);
        const creatorPubKey = await importPublicKey(creatorPublicKey);
        cek = await unwrapCEKAsSubscriber(encryptedCek, subPrivKey, creatorPubKey);
        const jwk = await exportKeyToJWK(cek);
        storeCEKLocally(creatorId, jwk);
      } catch {
        return;
      }
    }

    if (!cek) return;
    const decrypted: Record<string, string> = {};
    for (const post of postsToDecrypt) {
      if (!post.contentEncrypted) continue;
      try {
        decrypted[post.id] = await aesDecrypt(cek, post.contentEncrypted);
      } catch {
        decrypted[post.id] = post.contentEncrypted;
      }
    }
    setDecryptedContent((prev) => ({ ...prev, ...decrypted }));
  };

  useEffect(() => {
    if (!username) return;

    const fetchCreator = api.leaderboard.creator(username)
      .then((data) => setCreator(data.creator))
      .catch(() => {});

    const localBlindId = getLocalSubscriptions().find((s) => s.creatorUsername === username)?.blindId;
    const fetchPosts = token
      ? api.posts.creatorPosts(token, username, localBlindId)
          .then((data) => {
            setPosts(data.posts);
            setHasAccess(data.hasAccess);
            if (data.hasAccess && data.posts.length > 0) {
              const creatorId = data.posts[0]?.creatorId;
              if (creatorId) decryptSubscriberPosts(creatorId, data.posts, creator?.solanaAddress);
            }
          })
          .catch(() => {})
      : Promise.resolve();

    Promise.all([fetchCreator, fetchPosts]).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username, token]);

  const handleSubscribe = async () => {
    if (!token || !creator) return navigate("/login");
    if (!walletConnected) return;
    if (!creator.solanaAddress) return setSubscribeError("Creator has no wallet connected");
    setSubscribing(true);
    setSubscribeError(null);
    try {
      // Derive blind_id locally — nonce never leaves the browser
      const blindId = await blindIdFor(creator.solanaAddress);

      const priceRaw = BigInt(creator.subscriptionPriceUsdc || "0");
      let txSig: string | undefined;

      // For paid or free: record subscription on-chain with blind_id
      txSig = await subscribe(creator.solanaAddress, Number(priceRaw));
      if (txSig) showTx(txSig, "Subscribed");

      // Include subscriber's ECDH public key so creator can wrap the CEK for them
      const keypair = getLocalKeypair();
      const subscriberEcdhPub = keypair?.publicKeyJwk ?? undefined;

      // Register with backend (blindId replaces subscriber identity)
      await api.subscriptions.subscribe(token, creator.id, blindId, txSig, subscriberEcdhPub);

      // Save subscription locally (backend has no subscriber FK — this is the source of truth)
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30);
      addLocalSubscription({
        creatorId: creator.id,
        creatorSolanaAddress: creator.solanaAddress!,
        creatorUsername: creator.username,
        creatorDisplayName: creator.displayName,
        blindId,
        priceUsdc: creator.subscriptionPriceUsdc ?? null,
        startedAt: new Date().toISOString(),
        expiresAt: expiresAt.toISOString(),
        txSig,
      });

      const data = await api.posts.creatorPosts(token, username, blindId);
      setPosts(data.posts);
      setHasAccess(data.hasAccess);
      if (data.hasAccess && data.posts.length > 0) {
        decryptSubscriberPosts(creator.id, data.posts, creator.solanaAddress);
      }
    } catch (err) {
      console.error("[Subscribe] Error:", err);
      setSubscribeError(err instanceof Error ? err.message : "Subscription failed");
    }
    setSubscribing(false);
  };

  const handleCancel = async () => {
    if (!token || !creator || !creator.solanaAddress) return;
    setCancelling(true);
    try {
      const blindId = await blindIdFor(creator.solanaAddress);
      // Remove on-chain record (if wallet connected)
      if (walletConnected) {
        const cancelSig = await removeSubscription(creator.solanaAddress).catch(() => null);
        if (cancelSig) showTx(cancelSig, "Subscription cancelled");
      }
      await api.subscriptions.cancel(token, creator.id, blindId);
      removeLocalSubscription(creator.id);
      setHasAccess(false);
      setPosts([]);
      setDecryptedContent({});
    } catch (err) {
      console.error("[Cancel] Error:", err);
    }
    setCancelling(false);
  };

  const handleVerify = async (post: Post) => {
    if (!creator?.solanaAddress || !post.chainPostId || !post.contentEncrypted) return;
    setVerifyState((prev) => ({ ...prev, [post.id]: "checking" }));
    const ok = await verifyPostIntegrity(post.contentEncrypted, creator.solanaAddress, post.chainPostId);
    setVerifyState((prev) => ({ ...prev, [post.id]: ok }));
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar variant="app" />
        <div className="flex items-center justify-center pt-32">
          <p className="text-muted text-sm">Loading...</p>
        </div>
      </div>
    );
  }

  if (!creator) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar variant="app" />
        <div className="flex items-center justify-center pt-32">
          <p className="text-muted">Creator not found</p>
        </div>
      </div>
    );
  }

  const priceRaw   = BigInt(creator.subscriptionPriceUsdc || "0");
  const priceUsdc  = priceRaw > 0n ? (Number(priceRaw) / 10 ** USDC_DECIMALS).toFixed(2) : null;

  return (
    <div className="min-h-screen bg-background">
      <Navbar variant="app" />

      <main className="mx-auto max-w-7xl px-4 sm:px-6 pt-24 pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-8 items-start">

          {/* ── Left column ── */}
          <div className="space-y-5 lg:sticky lg:top-24">

            {/* Profile card */}
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <div className="flex items-center gap-3 mb-4">
                <div className="h-12 w-12 rounded-full bg-stone flex items-center justify-center text-lg font-semibold text-foreground shrink-0">
                  {(creator.displayName || creator.username || "?")[0].toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="font-semibold text-foreground truncate">{creator.displayName || creator.username}</p>
                  {creator.xHandle && (
                    <p className="text-xs text-muted flex items-center gap-1 mt-0.5">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                      </svg>
                      {creator.xHandle}
                    </p>
                  )}
                </div>
              </div>
              <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${WEIGHT_STYLES[creator.weightClass] || WEIGHT_STYLES.Lightweight}`}>
                {creator.weightClass}
              </span>
            </div>

            {/* Stats */}
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <p className="text-xs font-medium text-muted mb-3">This Month</p>
              <div className="grid grid-cols-3 gap-4">
                <div><p className="text-[11px] text-muted">Win rate</p><p className="text-sm font-semibold text-lime">{creator.winRate}%</p></div>
                <div><p className="text-[11px] text-muted">Win streak</p><p className="text-sm font-semibold text-foreground">{creator.winStreak}</p></div>
                <div><p className="text-[11px] text-muted">Trust score</p><p className="text-sm font-semibold text-foreground">{creator.trustScore}</p></div>
                <div><p className="text-[11px] text-muted">Trades</p><p className="text-sm font-semibold text-foreground">{creator.tradeCount}</p></div>
                <div><p className="text-[11px] text-muted">Pos. opened</p><p className="text-sm font-semibold text-foreground">{creator.positionsOpened}</p></div>
                <div><p className="text-[11px] text-muted">Pos. closed</p><p className="text-sm font-semibold text-foreground">{creator.positionsClosed}</p></div>
              </div>
            </div>

            {/* Bio + price */}
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-5">
              <p className="text-xs font-medium text-muted mb-2">Bio</p>
              <p className="text-xs text-muted leading-relaxed whitespace-pre-line mb-4">{creator.bio || "No bio yet"}</p>
              <p className="text-xs font-medium text-foreground">
                {priceUsdc ? `$${priceUsdc} USDC / month` : "Free"}
              </p>
            </div>

            {/* Cancel — only for active subscribers, never own profile */}
            {hasAccess && !isOwnProfile && (
              <button
                onClick={handleCancel}
                disabled={cancelling}
                className="w-full rounded-[var(--radius-md)] border border-tangerine/30 py-2 text-xs text-tangerine hover:bg-tangerine/10 disabled:opacity-50"
              >
                {cancelling ? "Cancelling..." : "Cancel Subscription"}
              </button>
            )}

          </div>

        {/* ── Right column ── */}
        <div className="min-w-0">
          {(hasAccess || isOwnProfile) ? (
            posts.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-64 text-center">
                <p className="text-muted">No posts published yet</p>
                {isOwnProfile && (
                  <button
                    onClick={() => navigate("/my-page")}
                    className="mt-4 text-xs text-lime hover:text-lime/80 transition-colors"
                  >
                    Go to My Page to create a post →
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-6">
                {posts.map((post) => (
                  <article key={post.id} className="rounded-[var(--radius-lg)] border border-border bg-surface p-6">
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center gap-3">
                        <div className="h-8 w-8 rounded-full bg-stone flex items-center justify-center text-sm font-semibold text-foreground">
                          {(creator.displayName || creator.username || "?")[0].toUpperCase()}
                        </div>
                        <span className="text-sm font-medium text-foreground">{creator.displayName || creator.username}</span>
                        {post.chainPostId && (
                          <span className="text-[10px] font-medium bg-lime/15 text-lime px-2 py-0.5 rounded-full">
                            on-chain #{post.chainPostId}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-muted">Published: {new Date(post.publishedAt).toLocaleDateString()}</span>
                        {post.chainPostId && post.contentEncrypted && (
                          <button
                            onClick={() => handleVerify(post)}
                            disabled={verifyState[post.id] === "checking"}
                            className="text-[10px] font-medium text-muted hover:text-foreground transition-colors disabled:opacity-50"
                            title="Verify this post's integrity against the on-chain hash"
                          >
                            {verifyState[post.id] === "checking"
                              ? "verifying…"
                              : verifyState[post.id] === true
                              ? "✓ verified"
                              : verifyState[post.id] === false
                              ? "✗ tampered"
                              : "verify"}
                          </button>
                        )}
                      </div>
                    </div>
                    <h2 className="text-lg font-semibold text-foreground mb-3">{post.title}</h2>
                    <p className="text-sm text-muted leading-relaxed whitespace-pre-line">{decryptedContent[post.id] ?? post.contentEncrypted}</p>
                  </article>
                ))}
              </div>
            )
          ) : (
            <div className="flex items-center justify-center h-full min-h-[400px]">
              <div className="text-center">
                <div className="h-16 w-16 rounded-full bg-stone flex items-center justify-center text-2xl font-semibold text-foreground mx-auto mb-4">
                  {(creator.displayName || creator.username || "?")[0].toUpperCase()}
                </div>
                <h2 className="text-lg font-semibold text-foreground mb-2">{creator.displayName || creator.username}</h2>
                <p className="text-sm text-muted mb-6 max-w-xs">{creator.bio || "Subscribe to unlock this creator's alpha content"}</p>
                <button
                  onClick={handleSubscribe}
                  disabled={subscribing || txPending || !walletConnected}
                  className="rounded-[var(--radius-lg)] bg-lime px-6 py-3 text-sm font-semibold text-coal hover:bg-lime/85 transition-colors flex items-center gap-2 mx-auto disabled:opacity-50"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                  {!walletConnected
                    ? "Connect wallet to subscribe"
                    : txPending
                    ? "Signing transaction..."
                    : subscribing
                    ? "Subscribing..."
                    : `Unlock Alpha${priceUsdc ? ` for $${priceUsdc} USDC` : ""}`}
                </button>
                {(txError || subscribeError) && <p className="text-xs text-tangerine mt-2">{txError || subscribeError}</p>}
              </div>
            </div>
          )}
        </div>
        </div>
      </main>
    </div>
  );
}
