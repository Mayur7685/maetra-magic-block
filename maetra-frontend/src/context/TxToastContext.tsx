/**
 * TxToastContext — global transaction confirmation toast.
 *
 * Usage:
 *   const { showTx } = useTxToast();
 *   showTx(txSignature, "Subscribed");   // optional label
 */

import { createContext, useCallback, useContext, useRef, useState, ReactNode } from "react";

const EXPLORER_CLUSTER = (import.meta.env.VITE_SOLANA_RPC_URL as string || "").includes("devnet")
  ? "devnet"
  : "mainnet-beta";

interface TxToast {
  sig: string;
  label?: string;
  isTee?: boolean;
  id: number;
}

interface TxToastCtx {
  /** isTee = true: TEE transaction — no Solana explorer link (lives on TEE network, not base layer) */
  showTx: (sig: string, label?: string, isTee?: boolean) => void;
}

const Ctx = createContext<TxToastCtx>({ showTx: () => {} });

export function useTxToast() {
  return useContext(Ctx);
}

export function TxToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<TxToast[]>([]);
  const counter = useRef(0);

  const showTx = useCallback((sig: string, label?: string, isTee?: boolean) => {
    if (!sig) return;
    const id = ++counter.current;
    setToasts((prev) => [...prev, { sig, label, isTee, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 6000);
  }, []);

  const dismiss = (id: number) =>
    setToasts((prev) => prev.filter((t) => t.id !== id));

  return (
    <Ctx.Provider value={{ showTx }}>
      {children}

      {/* Toast stack — bottom-right */}
      <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-3 pointer-events-none">
        {toasts.map((t) => (
          <TxCard key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
        ))}
      </div>
    </Ctx.Provider>
  );
}

function TxCard({ toast, onDismiss }: { toast: TxToast; onDismiss: () => void }) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard.writeText(toast.sig).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const short = `${toast.sig.slice(0, 6)}…${toast.sig.slice(-6)}`;
  const explorerUrl = toast.isTee
    ? null
    : `https://explorer.solana.com/tx/${toast.sig}?cluster=${EXPLORER_CLUSTER}`;

  return (
    <div
      className="pointer-events-auto w-[320px] rounded-[var(--radius-lg)] border border-border bg-surface shadow-medium overflow-hidden"
      style={{ animation: "slideInRight 200ms ease" }}
    >
      {/* Progress bar — drains over 6 s */}
      <div className="h-[2px] bg-border">
        <div
          className="h-full bg-lime origin-left"
          style={{ animation: "drainWidth 6s linear forwards" }}
        />
      </div>

      <div className="p-4">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            {/* Checkmark circle */}
            <div className="h-7 w-7 rounded-full bg-lime/15 flex items-center justify-center shrink-0">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-lime">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
            <div>
              <p className="text-xs font-semibold text-foreground">Transaction Confirmed</p>
              {toast.label && <p className="text-[11px] text-muted">{toast.label}</p>}
            </div>
          </div>

          {/* Close */}
          <button onClick={onDismiss} className="text-muted hover:text-foreground transition-colors mt-0.5 shrink-0">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        {/* Sig row */}
        <div className="flex items-center gap-2 mb-3">
          <span className="font-mono text-[11px] text-muted flex-1 truncate">{short}</span>
          <button
            onClick={copy}
            className="text-muted hover:text-foreground transition-colors shrink-0"
            title="Copy signature"
          >
            {copied ? (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-lime">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
              </svg>
            )}
          </button>
        </div>

        {/* Explorer link — hidden for TEE txns (TEE network, not Solana base layer) */}
        {explorerUrl ? (
          <a
            href={explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-lime/80 hover:text-lime transition-colors"
          >
            View on Solana Explorer
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
              <polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
            </svg>
          </a>
        ) : (
          <p className="text-[11px] text-muted">Processed inside Intel TDX — score committed to Solana</p>
        )}
      </div>

      <style>{`
        @keyframes slideInRight {
          from { opacity: 0; transform: translateX(24px); }
          to   { opacity: 1; transform: translateX(0); }
        }
        @keyframes drainWidth {
          from { transform: scaleX(1); }
          to   { transform: scaleX(0); }
        }
      `}</style>
    </div>
  );
}
