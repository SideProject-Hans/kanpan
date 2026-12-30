---
name: shioaji
description: >-
  永豐金 Shioaji API 的看盤開發指南：登入、商品檔、即時報價訂閱、五檔、K 棒、快照、
  排行、漲跌停與爆量訊號、自選股，以及使用限制與測試方式。只要 kanpan 的工作碰到
  行情資料就先讀這份，包括規劃、寫測試、實作、審查與除錯，即使需求只說「報價」、
  「看盤」、「K 線」、「大盤」、「自選股」、「漲跌幅」或某個股票代碼，沒有提到
  Shioaji 或永豐。不含下單與帳務。
---

# Shioaji 看盤指南

依據 Shioaji 1.8.1（2026-12-10）。`references/` 是官方文件原文，本檔是 kanpan 要遵守的重點。
兩者衝突時以本檔為準：本檔另外對照過官方限制頁與實際安裝的套件。

範圍是台股看盤，**不下單、不查帳務**，所以沒有收錄那些文件，`references/` 內指向
`ORDERS.md` 等檔案的連結會失效，需要時到官方 repo 看：
<https://github.com/Sinotrade/Shioaji/tree/main/plugins/shioaji/skills/shioaji/references>

## 不能違反的限制

違反的後果是停用 IP 與帳號，不只是程式出錯。來源：<https://sinotrade.github.io/zh/tutor/limit/>

- **即時報價只能用訂閱，盤中不可輪詢 `snapshots`、`ticks`、`kbars`。** 訂閱推播不計流量；
  輪詢會被停權。`snapshots` 只在啟動或重連時取一次，用來填滿初始畫面。
- **訂閱上限 200 個。** 同一檔訂兩種報價，保守算成兩個。只訂閱畫面需要的商品，離開畫面就取消。
- **查詢合計每 10 秒 50 次**（`snapshots`、`ticks`、`kbars`、`credit_enquires`、
  `short_stock_sources`）。盤中另限 `ticks` 10 次、`kbars` 270 次，歷史資料要快取。
- **每人最多 5 條連線、每天登入 1000 次。** 一個行程只登入一次。
- **每日流量 500MB 起**，開盤日 08:00 重置。用完時查詢回傳**空資料而不是錯誤**，
  所以看到空結果先查 `api.usage().remaining_bytes`，不要直接重試。
- 收到 503「操作異常，請1分鐘後再重新登入」時，停止所有請求至少一分鐘。反覆登入會延長停用。

## 存取方式

| 方式 | 適合 | 代價 |
|---|---|---|
| Python：`import shioaji` | 直接收回調，不需要另外的服務 | 專案要用 Python |
| HTTP 與 SSE：`shioaji server start`，在 `localhost:8080` | 其他語言 | 要另外管理一個常駐程式，看 `HTTP_API.md` |

兩者的欄位名稱與型別不同，不可互相推測。例如時間在 Python 查詢結果是 `ts`、HTTP 是 `datetime`；
SSE 的價格是**字串**，REST 的價格是數字。

## 最小範例（Python）

```python
import os
import queue

import shioaji as sj

updates = queue.SimpleQueue()

api = sj.Shioaji()  # 預設是模擬環境，行情功能完整
api.login(os.environ["SJ_API_KEY"], os.environ["SJ_SEC_KEY"], subscribe_trade=False)


@api.on_quote_stk_v1()
def on_quote(quote):
    updates.put(quote)  # 只放進佇列，畫面由主迴圈更新


contract = api.contracts.get("2330")
if contract is None:
    raise LookupError("找不到商品 2330")
info = api.contracts.info(contract)  # 名稱、參考價、漲跌停價
api.subscribe(contract, quote_type=sj.QuoteType.Quote)
```

## 容易出錯的地方

**終端機畫面**
- 先註冊回調再訂閱。沒有回調時，套件可能把報價直接印到 stdout，會弄亂畫面，也會漏掉最早的幾筆。
- 載入套件後會在目前資料夾產生 `shioaji.log`。要換位置，得在 `import shioaji` **之前**設定 `SJ_LOG_PATH`。
- 回調裡不要做重運算、畫面更新或再呼叫 API，否則後面的報價會塞住。放進佇列就返回。

**報價**
- `QuoteType.Quote` 一次包含成交與五檔，只要一個訂閱；`Tick` 只有成交，`BidAsk` 只有五檔。
  股票、期權、指數的回調不同：`on_quote_stk_v1`、`on_quote_fop_v1`、`on_quote_idx_v1`。
- `simtrade` 為真是**試撮**，不是真的成交，不可當成最新價或累計成交量；`suspend` 為真是暫停交易。
  這兩個欄位實際存在，但 `STREAMING.md` 的欄位表沒有列。
- 盤中零股是另一條資料流（訂閱時傳 `intraday_odd=True`），不要和整股混在一起。只有 `Tick` 與 `BidAsk` 的資料
  帶 `intraday_odd` 欄位，`Quote` 沒有、無法分辨，所以零股要用前兩者訂閱。
- 價格是 `Decimal`。比較漲跌停時直接用 `Decimal`，不要先轉 `float`。
- `tick_type`：1 是外盤，2 是內盤，0 是無法判定。

**時間**
- 台股的 `ts` 與 `datetime` 已經是台灣時間，**不要加 8 小時**，也不要當成 UTC 再轉換。

**商品**
- 用 `api.contracts`，不要用舊的 `api.Contracts`。
- 加權指數是 `IX0001`，櫃買指數是 `IX0043`；舊代碼 `001` 已失效。
- `TXFR1` 是台指期近月的連續代碼，`target_code` 是目前對應的月份；用 HTTP 訂閱時必須帶上它。

**K 棒與排行**
- 只有 1 分 K，其他週期要自己合成。`kbars` 單次最多 30 天。
- 即時 1 分 K 用 `QuoteType.KBar`，只支援股票，每分鐘收線才推送；當下這根要用成交自己累計。
- `scanners` 預設 `ascending=True`，漲幅排行要明確傳 `ascending=False`。

**斷線**
- 用 `on_session_down` 與 `on_event` 掌握連線狀態（事件 12 是重連中，13 是已重連），並顯示在畫面上，
  讓使用者知道報價停了。官方文件要求重連後重新訂閱，並重取一次快照補上空缺。

## 金鑰

- 只從環境變數或 `.env` 讀 `SJ_API_KEY`、`SJ_SEC_KEY`。`.env` 放在 repo 根目錄，從 `.worktrees/` 執行時要往上層找。不要寫進程式、測試、規格或紀錄，
  也不要請使用者貼到對話裡。
- 看盤的金鑰只需要勾「行情／資料」權限，不要勾「交易」，外洩時才不會被拿去下單。
  看盤不需要 CA 憑證。申請步驟在 `PREPARE.md` 的 Step 1 到 Step 3。

## 測試

自動測試不可登入或連線：沙箱連不到永豐，也沒有金鑰。套件的報價類別也不能自行建立
（`TickSTKv1()` 會丟出 `TypeError`）。所以：

- 把 Shioaji 集中在一個轉接模組，收到報價就轉成 kanpan 自己的資料結構，其他程式都不 import `shioaji`。
- 規格與測試針對轉換後的資料與畫面狀態，用固定的假報價驗證，至少涵蓋試撮、暫停交易、漲跌停、
  零股、空資料與斷線重連。
- 轉接模組本身用真的金鑰在模擬環境人工驗收，在規格裡標明，不要假裝已經自動測試過。

## 要看哪份文件

檔案都很長，先用標題搜尋，只讀需要的章節。

| 要做的事 | 檔案 |
|---|---|
| 行程、連線、逾時的整體觀念 | `references/CONCEPTS.md` |
| 開戶、金鑰、安裝、環境變數、登入、模擬與正式環境 | `references/PREPARE.md` |
| 查商品、期貨近月、選擇權、權證 | `references/CONTRACTS.md` |
| 商品資訊的完整欄位 | `references/CONTRACT_FIELDS.md` |
| 訂閱即時報價、五檔、即時 K 棒、指數，以及 SSE | `references/STREAMING.md` |
| 漲跌停、急拉急殺、爆量、試撮訊號 | `references/STREAMING_SIGNALS.md` |
| 成分股、產業對大盤的貢獻 | `references/STREAMING_ENRICHED.md` |
| 快照、歷史成交、K 棒、排行、處置股與注意股 | `references/MARKET_DATA.md` |
| 永豐帳戶裡的自選股清單 | `references/WATCHLIST.md` |
| HTTP 端點 | `references/HTTP_API.md` |
| 錯誤代碼、連線與空資料問題 | `references/ERROR_CODES.md`、`references/TROUBLESHOOTING.md` |

## 更新

官方每 14 天左右發版。更新時重新下載官方 repo，用同名檔案覆蓋 `references/`，
再逐項核對本檔的限制與「容易出錯的地方」，最後改掉開頭的版本。`references/` 不要手動修改。
原文出自 Sinotrade/Shioaji（commit `da93994`），官方 plugin 標示為 MIT 授權。
