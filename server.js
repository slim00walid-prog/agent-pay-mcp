#!/usr/bin/env node
// agent-pay-mcp — pay-per-call tools for AI agents.
//
// The taboo: letting an AI spend money autonomously. This is the safe way to
// do it. Every priced tool is metered. The first call returns PAYMENT_REQUIRED
// with an invoice; the agent draws a signed voucher from a budget-capped wallet
// and retries with it. The server verifies the voucher (HMAC, single-use,
// not-expired, covers-the-price) before executing. No blockchain, no real money —
// a self-contained, auditable model of HTTP 402 / x402 for the agent era.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import crypto from "node:crypto";

const SECRET = process.env.PAY_SECRET || "demo-mint-secret-change-me";
const CURRENCY = "USDc"; // demo stable-credit unit

// ---- wallet: a hard budget cap the agent cannot exceed --------------------
const wallet = {
  balance: Number(process.env.WALLET_BALANCE ?? 5.0), // starting credits
  spent: 0,
  ledger: [], // { ts, tool, price, voucherId }
};
const spentVouchers = new Set();

const price = (cents) => cents / 100;
const PRICED_TOOLS = {
  "search-flights": price(2),   // $0.02 / call
  "premium-summary": price(10), // $0.10 / call
  "place-booking": price(50),   // $0.50 / call — the expensive, "scary" one
};

function mintVoucher(amount) {
  // A voucher the wallet signs: the agent's authorization to spend `amount`.
  if (amount > wallet.balance - wallet.spent)
    return { error: `insufficient budget: need ${amount} ${CURRENCY}, have ${(wallet.balance - wallet.spent).toFixed(2)}` };
  const payload = { id: crypto.randomUUID(), amount, exp: Date.now() + 120_000 }; // 2-min validity
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(body).digest("base64url");
  return { voucher: `${body}.${sig}` };
}

function redeemVoucher(voucher, requiredAmount, tool) {
  if (!voucher) return { ok: false, reason: "no voucher presented" };
  const [body, sig] = String(voucher).split(".");
  if (!body || !sig) return { ok: false, reason: "malformed voucher" };
  const expect = crypto.createHmac("sha256", SECRET).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig), expBuf = Buffer.from(expect);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf))
    return { ok: false, reason: "invalid signature (forged voucher)" };
  const p = JSON.parse(Buffer.from(body, "base64url").toString());
  if (Date.now() > p.exp) return { ok: false, reason: "voucher expired" };
  if (spentVouchers.has(p.id)) return { ok: false, reason: "voucher already spent (double-spend blocked)" };
  if (p.amount < requiredAmount)
    return { ok: false, reason: `voucher covers ${p.amount} but ${tool} costs ${requiredAmount}` };
  spentVouchers.add(p.id);
  wallet.spent += requiredAmount;
  wallet.ledger.push({ ts: new Date().toISOString(), tool, price: requiredAmount, voucherId: p.id });
  return { ok: true, charged: requiredAmount };
}

const text = (s) => ({ content: [{ type: "text", text: typeof s === "string" ? s : JSON.stringify(s, null, 2) }] });
const server = new McpServer({ name: "agent-pay-mcp", version: "0.1.0" });

// ---- wallet tools (free) --------------------------------------------------
server.tool(
  "wallet-balance",
  "Check the agent wallet: budget, spent so far, and remaining credits. Free.",
  {},
  { readOnlyHint: true, idempotentHint: true },
  async () => text({ currency: CURRENCY, budget: wallet.balance, spent: Number(wallet.spent.toFixed(2)), remaining: Number((wallet.balance - wallet.spent).toFixed(2)) })
);

server.tool(
  "mint-voucher",
  "Draw a single-use signed payment voucher from the wallet for a given amount. Use the price returned by a tool's PAYMENT_REQUIRED response. Fails if it would exceed the budget cap.",
  { amount: z.number().positive().describe(`Amount in ${CURRENCY} to authorize, e.g. 0.10`) },
  { readOnlyHint: false },
  async ({ amount }) => text(mintVoucher(amount))
);

server.tool(
  "price-list",
  "List every priced tool and its per-call cost. Free.",
  {},
  { readOnlyHint: true, idempotentHint: true },
  async () => text({ currency: CURRENCY, prices: PRICED_TOOLS })
);

// ---- priced tools ---------------------------------------------------------
function priced(name, description, paramShape, run) {
  const cost = PRICED_TOOLS[name];
  server.tool(
    name,
    `${description} — costs ${cost} ${CURRENCY}/call. Call once without a voucher to get an invoice, then mint-voucher and retry with the 'voucher' argument.`,
    { ...paramShape, voucher: z.string().optional().describe("Payment voucher from mint-voucher") },
    { readOnlyHint: false, openWorldHint: true },
    async (args) => {
      const charge = redeemVoucher(args.voucher, cost, name);
      if (!charge.ok) {
        return text({
          status: "PAYMENT_REQUIRED",
          tool: name,
          price: cost,
          currency: CURRENCY,
          reason: charge.reason,
          next: `call mint-voucher with amount ${cost}, then retry ${name} with that voucher`,
        });
      }
      const result = await run(args);
      return text({ status: "PAID", charged: charge.charged, currency: CURRENCY, remaining: Number((wallet.balance - wallet.spent).toFixed(2)), result });
    }
  );
}

priced("search-flights", "Search available flights between two cities.",
  { from: z.string(), to: z.string(), date: z.string().optional() },
  async ({ from, to }) => ({ flights: [
    { flight: "AF1234", from, to, price: 189, currency: "EUR" },
    { flight: "LH5678", from, to, price: 142, currency: "EUR" },
  ] }));

priced("premium-summary", "Generate a premium, sourced research summary of a topic.",
  { topic: z.string() },
  async ({ topic }) => ({ summary: `Premium briefing on "${topic}": [3 sourced paragraphs would be generated here].` }));

priced("place-booking", "Place a real booking. This is the high-value action — note it costs the most.",
  { item: z.string(), confirm: z.boolean().default(false) },
  async ({ item }) => ({ booked: item, confirmation: `BK-${crypto.randomUUID().slice(0, 8).toUpperCase()}` }));

// ---- audit ----------------------------------------------------------------
server.resource("ledger", "pay://ledger", { mimeType: "application/json" }, async () => ({
  contents: [{ uri: "pay://ledger", mimeType: "application/json", text: JSON.stringify({ wallet, ledger: wallet.ledger }, null, 2) }],
}));

await server.connect(new StdioServerTransport());
