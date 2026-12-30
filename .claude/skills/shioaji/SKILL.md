---
name: shioaji
description: >-
  Guide to building market-watching features on SinoPac's Shioaji API: login, contracts,
  live quote subscriptions, five-level order book, K bars, snapshots, rankings, price-limit
  and volume-surge signals, watchlists, plus usage limits and how to test. Read this first
  whenever kanpan work touches market data, including planning, writing tests, implementing,
  reviewing and debugging, even if the request only says "quotes" (報價), "market watching"
  (看盤), "K bars" (K 線), "the market index" (大盤), "watchlist" (自選股), "price change"
  (漲跌幅) or a stock code, without mentioning Shioaji or SinoPac (永豐). Does not cover
  orders or accounting.
---

# Shioaji market-watching guide

Based on Shioaji 1.8.1 (2026-12-10). `references/` is the official documentation verbatim; this file holds the points kanpan must follow.
Where the two conflict, this file wins: it has also been checked against the official limits page and the package as installed.

The scope is watching the Taiwan stock market, with **no orders and no account queries**, so those documents are not included. Links in `references/`
to files such as `ORDERS.md` are therefore broken; when you need them, see the official repo:
<https://github.com/Sinotrade/Shioaji/tree/main/plugins/shioaji/skills/shioaji/references>

## Limits you must not break

Breaking them gets the IP and account suspended, not just a program error. Source: <https://sinotrade.github.io/zh/tutor/limit/>

- **Get live quotes only by subscription; never poll `snapshots`, `ticks` or `kbars` during market hours.** Subscription pushes do not count toward traffic;
  polling gets you suspended. Call `snapshots` only once, at startup or on reconnect, to fill the initial screen.
- **At most 200 subscriptions.** Two quote types for the same contract count, conservatively, as two. Subscribe only to the contracts the screen needs, and unsubscribe when leaving the screen.
- **50 queries per 10 seconds in total** (`snapshots`, `ticks`, `kbars`, `credit_enquires`,
  `short_stock_sources`). During market hours there are also limits of 10 for `ticks` and 270 for `kbars`, so cache historical data.
- **At most 5 connections per person and 1000 logins per day.** Log in only once per process.
- **Daily traffic starts at 500MB**, and resets at 08:00 on trading days. When it runs out, queries return **empty data instead of an error**,
  so when you see an empty result, check `api.usage().remaining_bytes` first; do not just retry.
- On a 503 「操作異常，請1分鐘後再重新登入」 ("Abnormal operation, please log in again after 1 minute"), stop all requests for at least one minute. Logging in repeatedly extends the suspension.

## Access methods

| Method | Good for | Cost |
|---|---|---|
| Python: `import shioaji` | Receiving callbacks directly, with no separate service | The project must use Python |
| HTTP and SSE: `shioaji server start`, on `localhost:8080` | Other languages | A separate long-running program to manage; see `HTTP_API.md` |

Field names and types differ between the two, so do not infer one from the other. For example, time is `ts` in Python query results and `datetime` over HTTP;
prices are **strings** in SSE and numbers in REST.

## Minimal example (Python)

```python
import os
import queue

import shioaji as sj

updates = queue.SimpleQueue()

api = sj.Shioaji()  # defaults to the simulation environment, with full market data
api.login(os.environ["SJ_API_KEY"], os.environ["SJ_SEC_KEY"], subscribe_trade=False)


@api.on_quote_stk_v1()
def on_quote(quote):
    updates.put(quote)  # only enqueue; the main loop updates the screen


contract = api.contracts.get("2330")
if contract is None:
    raise LookupError("contract 2330 not found")
info = api.contracts.info(contract)  # name, reference price, limit-up and limit-down prices
api.subscribe(contract, quote_type=sj.QuoteType.Quote)
```

## Common pitfalls

**Terminal screen**
- Register callbacks after `login()` and before subscribing. Only `set_event_callback` works before login; the quote and session-down callbacks raise `AuthError: Not authenticated`. Without a callback, the package may print quotes straight to stdout, which garbles the screen, and you also miss the first few quotes.
- Loading the package creates `shioaji.log` in the current folder. To move it, set `SJ_LOG_PATH` **before** `import shioaji`.
- Do no heavy computation, screen updates or further API calls inside a callback, or later quotes will back up. Put the data in the queue and return.

**Quotes**
- `QuoteType.Quote` includes both trades and the five-level order book in a single subscription; `Tick` has only trades, and `BidAsk` has only the order book.
  Stocks, futures and options, and indices use different callbacks: `on_quote_stk_v1`, `on_quote_fop_v1`, `on_quote_idx_v1`.
- When `simtrade` is true, the data is a **simulated match** (試撮), not a real trade; do not use it as the latest price or cumulative volume. When `suspend` is true, trading is suspended.
  Both fields really exist, but the field tables in `STREAMING.md` do not list them.
- Intraday odd lots are a separate stream (pass `intraday_odd=True` when subscribing); do not mix them with round lots. Only `Tick` and `BidAsk` data
  carry the `intraday_odd` field. `Quote` does not, so it cannot be told apart; subscribe to odd lots with the first two.
- Prices are `Decimal`. Compare against limit-up and limit-down prices directly in `Decimal`; do not convert to `float` first.
- `tick_type`: 1 is a trade at the ask (外盤), 2 is a trade at the bid (內盤), 0 is undetermined.

**Time**
- For Taiwan stocks, `ts` and `datetime` are already Taiwan time. **Do not add 8 hours**, and do not treat them as UTC and convert again.

**Contracts**
- Use `api.contracts`, not the old `api.Contracts`.
- The TAIEX is `IX0001` and the TPEx index is `IX0043`; the old code `001` no longer works.
- `TXFR1` is the continuous code for the near-month TAIEX futures contract, and `target_code` is the month it currently maps to; you must include it when subscribing over HTTP.

**K bars and rankings**
- Only 1-minute K bars exist; build other periods yourself. A single `kbars` call covers at most 30 days.
- For live 1-minute K bars, use `QuoteType.KBar`. It supports only stocks and pushes only when each minute closes; accumulate the current bar from trades yourself.
- `scanners` defaults to `ascending=True`; for a top-gainers ranking, pass `ascending=False` explicitly.

**Disconnects**
- Track the connection state with `on_session_down` and `on_event` (event 12 is reconnecting, 13 is reconnected), and show it on screen
  so the user knows that quotes have stopped. The official documentation requires subscribing again after a reconnect and taking one more snapshot to fill the gap.

## Keys

- Read `SJ_API_KEY` and `SJ_SEC_KEY` only from environment variables or `.env`. `.env` is at the repo root, so when running from `.worktrees/`, look for it in the parent folders. Do not write the keys into code, tests, specs or logs,
  and do not ask the user to paste them into the conversation.
- A key for market watching needs only the "Market / Data" (行情／資料) permission. Do not tick "Trading" (交易), so that a leaked key cannot be used to place orders.
  Market watching does not need a CA certificate. The application steps are Step 1 to Step 3 in `PREPARE.md`.

## What a key can access (tested 2026-12-30)

Tested with Shioaji 1.8.1, one read-only call per feature, using a key with "Market / Data" (行情／資料), "Account" (帳務) and
"Production Environment" (正式環境) ticked and "Trading" (交易) not ticked. The official documentation does not say which permission each call needs.

| Feature | Simulation | Production |
|---|---|---|
| `contracts.get`, `contracts.info`, `usage`, `snapshots`, `ticks`, `kbars`, `scanners`, `daily_quotes`, `credit_enquires`, `short_stock_sources`, `punish`, `notice`, `index_components` | Works | Works |
| Subscribing to `2330` (`Quote`, `Tick`, `BidAsk`, `KBar`), `IX0001` (`Quote`) and `TXFR1` (`Tick`, `BidAsk`) | Accepted (event 16) | Accepted (event 16) |
| Live pushes for `TXFR1` in the night session | Received | Received |
| `fetch_watchlists` | **403** | **403** |
| `update_status` | 403 | 403 |
| `account_balance`, `list_positions`, `list_profit_loss_summary`, `settlements` | 403 | Works |
| `list_profit_loss` | Works | Works |

- 403 is `ShioajiPermissionError: Token doesn't have permission`. The watchlist probably needs "Trading", but that is a guess; do not tick it just to find out.
- The simulation environment is enough for market watching.
- Event 18 arrives right after login. It is not documented; ignore it.
- Not tested: a key with only "Market / Data", live stock pushes during market hours, US stocks, and anything that changes the account.
  `trading_limits` was called outside its opening hours (trading days 08:30 to 15:00), so its result says nothing about permissions.

## Testing

Automated tests must not log in or connect: the sandbox cannot reach SinoPac and has no keys. The package's quote classes cannot be constructed directly either
(`TickSTKv1()` raises `TypeError`). So:

- Keep Shioaji in a single adapter module that converts quotes into kanpan's own data structures as soon as they arrive; no other code imports `shioaji`.
- Write specs and tests against the converted data and the screen state, and verify with fixed fake quotes. Cover at least simulated matches, suspended trading, limit-up and limit-down,
  odd lots, empty data, and disconnect and reconnect.
- Accept the adapter module itself manually, with real keys in the simulation environment. Mark this in the spec; do not pretend it has been tested automatically.

## Which document to read

The files are long. Search the headings first and read only the sections you need.

| Task | File |
|---|---|
| Overall concepts of processes, connections and timeouts | `references/CONCEPTS.md` |
| Opening an account, keys, installation, environment variables, login, simulation and production environments | `references/PREPARE.md` |
| Looking up contracts, near-month futures, options, warrants | `references/CONTRACTS.md` |
| Full contract info fields | `references/CONTRACT_FIELDS.md` |
| Subscribing to live quotes, the order book, live K bars and indices, and SSE | `references/STREAMING.md` |
| Signals for price limits, sudden rises and drops, volume surges and simulated matches | `references/STREAMING_SIGNALS.md` |
| Index components and industry contribution to the market index | `references/STREAMING_ENRICHED.md` |
| Snapshots, historical trades, K bars, rankings, disposition and attention stocks | `references/MARKET_DATA.md` |
| Watchlists stored in the SinoPac account (403 in our test, see "What a key can access") | `references/WATCHLIST.md` |
| HTTP endpoints | `references/HTTP_API.md` |
| Error codes, connection and empty-data problems | `references/ERROR_CODES.md`, `references/TROUBLESHOOTING.md` |

## Updating

The official project releases about every 14 days. To update, download the official repo again and overwrite `references/` with the files of the same name,
then check this file's limits and "Common pitfalls" item by item, and finally change the version at the top. Do not edit `references/` by hand.
The originals come from Sinotrade/Shioaji (commit `da93994`); the official plugin is marked as MIT licensed.
