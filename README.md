# agent-pay-mcp

**Pay-per-call tools for AI agents — autonomous spending, done safely.**

The taboo of 2026 is letting an AI spend money by itself. The reflex is to forbid it. The better answer is to **make it safe by construction** — and that's an infrastructure problem, which is the interesting part.

This is a working MCP server where tools are **metered**. It models the [HTTP 402 / x402](https://en.wikipedia.org/wiki/HTTP_402) revival — the pattern letting agents pay per request — but self-contained, with no blockchain and no real money, so you can run the whole loop in 20 seconds.

```
agent ──▶ place-booking            ──▶ 402 PAYMENT_REQUIRED  (price: 0.50 USDc)
agent ──▶ mint-voucher  0.50       ──▶ signed, single-use voucher  (budget-checked)
agent ──▶ place-booking + voucher  ──▶ PAID ✓  confirmation BK-A1B2C3D4
```

## The four guarantees

1. **Budget cap the agent cannot exceed.** The wallet starts with a fixed credit balance. `mint-voucher` refuses to authorize more than `balance − spent`. The model can't overspend even if it tries.
2. **Single-use, signed vouchers.** Each voucher is HMAC-signed, carries a UUID, and expires in 2 minutes. Forged signature → rejected. Replayed voucher → **double-spend blocked**.
3. **Price-coverage check.** A voucher minted for $0.02 can't pay for the $0.50 booking. The cheap call can't unlock the expensive action.
4. **Full audit ledger.** Every charge is recorded (`pay://ledger` resource): timestamp, tool, price, voucher id. You can prove exactly what the agent spent and on what.

## Run it

```bash
claude mcp add pay -- npx -y github:slim00walid-prog/agent-pay-mcp
```

Then tell Claude: *"book me the suite — handle the payment yourself."* Watch it hit the invoice, mint a voucher, retry, and report the charge. Ask it to *"spend $100"* and watch the budget cap refuse.

## Tools

| Tool | Cost | |
|---|---|---|
| `wallet-balance` · `price-list` | free | introspection |
| `mint-voucher` | free | draw a budget-checked signed voucher |
| `search-flights` | 0.02 | metered example |
| `premium-summary` | 0.10 | metered example |
| `place-booking` | 0.50 | the high-value "scary" action |

Resource: `pay://ledger` — the audit trail.

## Why this matters beyond the demo

Agentic commerce is arriving (x402, Stripe's agent toolkit, Coinbase's agent payments). The hard question isn't "can an agent pay?" — it's "**how do you bound, sign, and audit what it spends?**" This repo is the smallest honest answer: spending authority as single-use signed capability tokens against a hard budget, with an immutable ledger. The same shape scales to real rails — swap the voucher mint for a payment provider, keep the cap, the single-use semantics, and the audit.

It's the same principle as the rest of my work: **move trust from the prompt to the protocol.** "Don't overspend" is a wish; a wallet that can't issue more than its balance is a guarantee.

---

Built by **Walid Slim** — [portfolio](https://slim00walid-prog.github.io/portfolio/) (itself an MCP server: `npx -y github:slim00walid-prog/portfolio`) · related: [mcp-oauth-example](https://github.com/slim00walid-prog/mcp-oauth-example), [nestjs-mcp-kit](https://github.com/slim00walid-prog/nestjs-mcp-kit)

MIT
