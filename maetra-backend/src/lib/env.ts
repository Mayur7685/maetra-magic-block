import dotenv from "dotenv";
dotenv.config();

export const env = {
  DATABASE_URL: process.env.DATABASE_URL!,
  JWT_SECRET: process.env.JWT_SECRET || "maetra-dev-secret",
  CONTENT_ENCRYPTION_KEY: process.env.CONTENT_ENCRYPTION_KEY || "maetra-content-key-change-in-production",
  PORT: parseInt(process.env.PORT || "3001", 10),
  // Solana
  SOLANA_RPC_URL: process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com",
  MAGICBLOCK_PER_URL: process.env.MAGICBLOCK_PER_URL || process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com",
  // API secret encryption for stored CEX API keys (Phase 6)
  API_SECRET_ENCRYPTION_KEY: process.env.API_SECRET_ENCRYPTION_KEY || "dev-key-change-in-production-32b",
};
