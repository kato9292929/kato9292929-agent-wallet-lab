/** Fixed facts about what is bought and where. No secrets here. */
export const BASE = {
  network: "eip155:8453",
  rpc: process.env.BASE_RPC_URL || "https://mainnet.base.org",
  usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  tx: (h) => `https://basescan.org/tx/${h}`,
};
/** OpenRouter takes OUSD and USDC.e. USDC.e is what the bridge from Base delivers, so nothing is swapped. */
const USDC_E = "0x20c000000000000000000000b9537d11c60e8b50";
export const TEMPO = {
  currency: USDC_E,
  symbol: "USDC.e",
  chainId: 4217,
  tx: (h) => `https://explore.tempo.xyz/tx/${h}`,
  tokens: {
    OUSD: "0x20c0000000000000000000006a37DA5C996874BE",
    "USDC.e": USDC_E,
  },
};
const OSD = "https://osd.x402jp.com/api/edinet";
export const SHOP = {
  payTo: "0xC67d94504696960bA0f2e7C3FeE703950734c00A",
  /** 0.005 USDC. The purchase of every x402 agent. */
  company: `${OSD}/company/7203`,
  /** The same answer at the same price, paid with an ERC-7710 delegation. */
  companyErc7710: `${OSD}/erc7710/company/7203`,
  /** 0.01 USDC. Asked for only to go over a limit. */
  signals: `${OSD}/signals?date=2026-12-24`,
};
export const OPENROUTER = {
  url: "https://openrouter.ai/api/v1/credits/purchases",
  credits: "https://openrouter.ai/api/v1/credits",
  credit: "5.00",
  /** Nothing above this is ever signed: 5.00 plus the 5% fee. */
  maxTotal: "5.25",
};
/** Where a payment was stopped. */
export const STAGES = {
  "agent-code": "エージェントのコード",
  "wallet-api": "ウォレットのAPI",
  facilitator: "facilitatorの事前確認",
  onchain: "オンチェーン",
  seller: "売り手",
};
