#!/usr/bin/env bash
# deploy.sh — Build and deploy all Maetra programs to devnet.
#
# Usage:
#   ./scripts/deploy.sh [--cluster <localnet|devnet|mainnet-beta>]
#
# Defaults to devnet. Requires:
#   - Solana CLI installed and configured
#   - ANCHOR_WALLET env var or ~/.config/solana/id.json with sufficient SOL

set -euo pipefail

CLUSTER="${1:-devnet}"
if [[ "$1" == "--cluster" && -n "${2:-}" ]]; then
  CLUSTER="$2"
fi

echo "==> Building programs..."
anchor build

echo "==> Deploying to $CLUSTER..."

anchor deploy \
  --provider.cluster "$CLUSTER" \
  --program-name maetra_content

anchor deploy \
  --provider.cluster "$CLUSTER" \
  --program-name maetra_key_escrow

anchor deploy \
  --provider.cluster "$CLUSTER" \
  --program-name maetra_subscription

anchor deploy \
  --provider.cluster "$CLUSTER" \
  --program-name maetra_trust

echo ""
echo "==> All programs deployed to $CLUSTER."
echo ""
echo "Program IDs (update Anchor.toml [programs.$CLUSTER] if they changed):"
anchor keys list
