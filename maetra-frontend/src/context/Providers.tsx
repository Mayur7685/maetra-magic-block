import { ReactNode, useEffect } from "react";
import { WalletProvider } from "@/context/WalletContext";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { TxToastProvider } from "@/context/TxToastContext";
import { useWallet } from "@solana/wallet-adapter-react";
import { api } from "@/lib/api";

/** Auto-syncs connected Solana wallet address to the backend on connect. */
function WalletSync({ children }: { children: ReactNode }) {
  const { token, user, refreshUser } = useAuth();
  const { publicKey, connected }     = useWallet();

  useEffect(() => {
    const address = publicKey?.toBase58();
    if (connected && address && token && user && (user as { solanaAddress?: string }).solanaAddress !== address) {
      api.profile.connectWallet(token, address)
        .then(() => refreshUser())
        .catch(() => {});
    }
  }, [connected, publicKey, token, user, refreshUser]);

  return <>{children}</>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <WalletProvider>
      <AuthProvider>
        <TxToastProvider>
          <WalletSync>{children}</WalletSync>
        </TxToastProvider>
      </AuthProvider>
    </WalletProvider>
  );
}
