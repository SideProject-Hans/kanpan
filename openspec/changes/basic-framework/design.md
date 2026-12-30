# 看盤基本框架：設計

## Goals

- 打通「找金鑰 → 登入 → 讀自選股 → 訂閱 → 更新畫面」整條路，行為照 `specs/market-connection` 和 `specs/watchlist-quotes`。
- 只有 `kanpan/shioaji_feed.py` 會 import `shioaji`。畫面測試用假的 feed，轉接測試用假的 `shioaji` 模組，都不連線。
- 啟動時一次訂閱全部股票，之後不取消，所以 200 檔上限在挑選股票時就保證了，不需要追蹤訂閱狀態。

## Non-goals

- 五檔、K 線、大盤指數、排行、警示、盤中零股、下單、帳務、編輯自選股、設定檔、佈景主題。
- 跨日執行、自動重新登入、自動重試。每天要重新啟動。
- 用時間或試撮推測快照的真假。快照一律標成未確認。
- 從環境變數讀金鑰。需求只要求 `.env`。

## Public interface

啟動方式：在 repo 或 worktree 根目錄執行 `python -m kanpan`。

### `kanpan/market.py`：資料結構

都是 `@dataclass(frozen=True)`，欄位順序如下：

```python
class WatchItem:            # 自選股清單裡的一項，尚未過濾
    code: str
    security_type: str      # "STK"、"FUT"、"OPT"、"IND"、"WRT"
    region: str = "TW"      # "TW"、"US"

class Watchlist:
    name: str
    items: tuple[WatchItem, ...]

class Stock:                # 商品資料；沒有值一律是 None，不用 0
    code: str
    name: str
    reference: Decimal | None
    limit_up: Decimal | None
    limit_down: Decimal | None
    suspended: bool = False

class Quote:                # 即時報價和快照共用
    code: str
    price: Decimal | None              # None 表示沒有成交價
    total_volume: int | None           # 張；None 表示不知道
    reference: Decimal | None = None   # 只有快照使用：快照自己的參考價
    simulated: bool = False            # 試撮
    suspended: bool | None = None      # None 表示來源沒有提供（快照）
```

### feed 物件

`KanpanApp` 使用的行情來源，正式的實作是 `ShioajiFeed`。畫面測試自己寫一個有相同方法的假物件，記錄呼叫，並保留三個 callback 供測試推送。

| 方法 | 說明 |
|---|---|
| `connect(on_quote, on_connection, on_subscription_rejected) -> None` | 登入一次。`on_quote(quote: Quote)` 是即時報價；`on_connection(up: bool)` 是斷線（`False`）或恢復（`True`）；`on_subscription_rejected()` 是事後的拒絕通知 |
| `watchlists() -> list[Watchlist]` | 讀取全部自選股清單 |
| `stock(code: str) -> Stock \| None` | 台股股票的商品資料，查無資料是 `None` |
| `subscribe(code: str) -> None` | 訂閱一檔，代號一定先用 `stock()` 查過 |
| `snapshots(codes: list[str]) -> list[Quote]` | 一次取全部，可以少傳幾檔 |
| `close() -> None` | 登出 |

每個方法都會阻塞，失敗時可以拋任何 `Exception`。App 以位置參數在背景執行緒呼叫，除了 `close()` 以外不會同時呼叫兩個方法。callback 可以從任何執行緒呼叫，App 依收到的順序處理。

### `kanpan/credentials.py`

`load_credentials(start: Path) -> tuple[str, str]`：從 `start` 往上找 `.env`，回傳 `(api_key, secret_key)`。沒有金鑰時拋 `MissingCredentials`，`.env` 讀不到時拋 `UnreadableEnvFile`。

### `kanpan/errors.py`

- `MissingCredentials`、`UnreadableEnvFile`、`QuotaExceeded`：都繼承 `Exception`，不帶參數就能建立。
- `is_banned(error: Exception) -> bool`：`str(error)` 含有 `操作異常`。
- `explain(error: Exception, login: bool = False) -> str`：回傳原因和下一步，絕不放進原始錯誤內容。由上而下第一個符合的生效：

| 條件 | 文字 |
|---|---|
| `is_banned(error)` | 永豐回報操作異常。請至少等 1 分鐘再重新啟動，不要連續重試；仍然出現時請聯絡永豐客服。 |
| `MissingCredentials` | 找不到永豐 API 金鑰。請在 .env 寫入 SJ_API_KEY 和 SJ_SEC_KEY，再重新啟動。 |
| `UnreadableEnvFile` | 讀不到 .env。請確認檔案可以讀取，並以 UTF-8 編碼儲存，再重新啟動。 |
| `QuotaExceeded` | 今日流量已用完，交易日早上 8 點重置。 |
| 內建的 `ConnectionError`、`TimeoutError`（含子類別） | 連不上永豐，或等候逾時。請檢查網路，稍後再重新啟動。 |
| 其他，`login=True` | 請檢查金鑰是否正確、金鑰的權限、IP 限制和期限，再重新啟動（{類別名稱}）。 |
| 其他 | 發生未預期的錯誤（{類別名稱}）。請稍後再重新啟動。 |

### `kanpan/app.py`

`KanpanApp(feed, clock=time.monotonic, sleep=time.sleep)`，繼承 `textual.app.App`。`clock()` 和 `sleep(秒數)` 只用在訂閱頻率，都在背景執行緒呼叫。

按鍵：`n` 下一份清單、`q` 離開，都顯示在 `Footer`；方向鍵、PageUp、PageDown 捲動報價表。還沒有清單時按 `n` 沒有作用。

| id | widget | 內容 |
|---|---|---|
| `#title` | `Static` | `{清單名稱}（{第幾份}/{總份數}）`；還沒有清單時是空字串 |
| `#quotes` | `DataTable` | row key 是股票代號；column key 依序是 `code`、`name`、`price`、`change`、`change_pct`、`volume`，標題是代號、名稱、成交價、漲跌、漲跌幅、總量 |
| `#notice` | `Static` | 畫面說明；多項用換行隔開，沒有時是空字串 |
| `#legend` | `Static` | 固定是 `* 未確認：來自快照，可能是試撮或前一個交易日的價格` |
| `#status` | `Static` | 連線狀態 |

- `Static` 的文字用 `str(widget.content)` 讀取。
- 每個儲存格都是 `rich.text.Text`，用 `table.get_cell(代號, 欄位 key)` 取得，`.plain` 是文字，`.style` 是下表的字串。`code` 和 `name` 不指定樣式。

| 報價 | `price`、`change`、`change_pct` 的 `.style` | `volume` 的 `.style` |
|---|---|---|
| 已確認：上漲、下跌、平盤或沒有漲跌 | `"red"`、`"green"`、`""` | `""` |
| 已確認：漲停、跌停 | `"white on red"`、`"white on green"` | `""` |
| 未確認：上漲、下跌、平盤或沒有漲跌 | `"dim red"`、`"dim green"`、`"dim"` | `"dim"` |
| 沒有成交價 | `""` | `""` |

`#status` 的文字，由上而下第一個符合的生效：

| 狀態 | 文字 |
|---|---|
| 發生過 `操作異常` | `已停止連線：請至少等 1 分鐘再重新啟動` |
| 登入、讀取自選股或讀取商品資料失敗，或零份清單 | `啟動失敗` |
| 斷線 | `連線中斷：報價已停止更新，等待重新連線（久未恢復請重新啟動）` |
| 還沒讀完自選股和商品資料 | `登入中…` |
| 所有清單都沒有可顯示的股票 | `已連線，沒有股票可更新` |
| 載入工作正在進行，或正在排隊 | `載入報價中…` |
| 最近一次載入全部訂閱失敗 | `報價未更新` |
| 其他 | `即時更新中` |

`#notice` 的文字，依序列出符合的項目：

1. 啟動失敗：`登入失敗：`、`讀取自選股失敗：`或`讀取商品資料失敗：`，加上 `explain()`（登入失敗時 `login=True`）。
2. 零份清單：`讀不到自選股清單。可能是還沒有建立自選股，也可能是永豐系統暫時異常。請先在永豐 App 確認，稍後再重新啟動。`
3. `這份清單沒有可顯示的股票。`
4. `略過 {n} 檔：不是台股股票，或查無商品資料。` 只算目前這份清單。
5. `{n} 檔沒有顯示：所有清單合計最多 200 檔。` 只算目前這份清單。
6. `{n} 檔訂閱失敗，不會更新：` 加上第一個錯誤的 `explain()`。合計所有清單，每次載入重新計算。訂閱時的 `操作異常` 改用 `訂閱失敗：` 加上 `explain()`。
7. `取得初始報價失敗：` 加上 `explain()`。每次載入重新計算。
8. `永豐拒絕了部分訂閱，有些股票可能不會更新。請重新啟動。` 保留到程式結束。

`KanpanApp.idle -> bool`（唯讀 property）：沒有進行中或排隊的背景工作，而且收到的通知都已套用到畫面時是 `True`。從建立物件起到啟動流程結束（成功或失敗）是 `False`。只在程式執行中有意義，離開後不要使用。

`KanpanApp.feed_thread: threading.Thread`：除了 `close()` 以外，唯一會呼叫 feed 的背景執行緒，畫面啟動時開始執行。按 `q` 後，它做完進行中的那一個動作就結束，不需要畫面還在執行。

**測試怎麼等待**

- 重複 `await pilot.pause(0.05)` 直到 `app.idle` 是 `True`，並設逾時上限當作失敗。這時不會再有新的呼叫，直到下一個按鍵或 callback，所以「沒有增加呼叫」可以直接檢查呼叫記錄。
- 測試用 `threading.Event` 擋住某個呼叫時 `idle` 一直是 `False`，改成等假物件記錄到該呼叫，或等狀態列、儲存格符合預期。
- 擋住快照時推送即時成交，要先等成交價出現在畫面，再放行快照。
- 程式結束後才放行的呼叫（登入、訂閱、`sleep`）：放行後 `app.feed_thread.join(逾時上限)`，確認 `is_alive()` 是 `False`，再檢查呼叫記錄。
- 畫面測試一律給假時鐘，超過 50 檔的情境才不會真的等待。假的 `sleep(秒數)` 一定要把時間往前推，因為 App 會重新計算還要等多久。要停在「正在等待頻率限制」時，讓假的 `sleep` 先記錄呼叫、等一個 `threading.Event`，放行後才推進時間。
- 舊快照在恢復連線後才回來的情境：送出恢復通知後，等狀態列變成 `載入報價中…` 再放行舊快照。
- 畫面測試用 `size=(100, 30)`。捲動有動畫，而且下一頁從目前位置起算，所以每按一次 PageDown 就 `await pilot.wait_for_scheduled_animations()`，最後檢查 `table.scroll_offset.y == table.max_scroll_y` 而且大於 0。
- 「程序 5 秒內結束」用 `subprocess` 執行一段小程式：`KanpanApp(假 feed).run(headless=True, auto_pilot=...)`，等到指定狀態後印出 `time.time()` 再按 `q`，父程序比對結束時間。

### `kanpan/shioaji_feed.py`

`ShioajiFeed()`，方法如上面的 feed 物件。金鑰用 `load_credentials(Path.cwd())` 讀取。

載入這個模組不會 import `shioaji`，`connect()` 裡才會。測試用 `monkeypatch.setitem(sys.modules, "shioaji", 假模組)`，並切換到放有假 `.env` 的暫存資料夾。輸入是永豐套件、結果是畫面或訂閱時間的情境，用 `KanpanApp(ShioajiFeed(), clock, sleep)` 搭配假模組。

假模組另外提供會記錄呼叫的 `subscribe_trade()`、`unsubscribe_trade()`、`set_order_callback()`、`on_order()`，測試確認都沒有被呼叫。轉接只使用下列功能，假模組照這份清單提供：

| 用途 | 呼叫方式 |
|---|---|
| 建立 | `sj.Shioaji(simulation=True)` |
| 登入前設定 callback | `set_on_quote_stk_v1_callback(cb)`、`set_event_callback(cb)`、`set_session_down_callback(cb)` |
| 登入、登出 | `login(api_key, secret_key, subscribe_trade=False)`、`logout()` |
| 自選股 | `fetch_watchlists()`；讀 `name` 和 `contracts`，每一項讀 `code`、`security_type`、`region` |
| 商品 | `contracts.get(code, region="TW", security_type="STK")`、`contracts.info(contract)`；讀 `name`、`reference`、`limit_up`、`limit_down`、`trading_suspended` |
| 訂閱 | `subscribe(contract, quote_type=sj.QuoteType.Quote)` |
| 快照、用量 | `snapshots(contracts)`，讀 `code`、`close`、`change_price`、`total_volume`；`usage().remaining_bytes` |
| 錯誤 | `sj.MarketDataQueryUsageLimitError`、`sj.MarketDataQueryTimeoutError`；假模組裡兩者都直接繼承 `Exception` |

即時報價 callback 的參數是一個物件，讀 `code`、`close`、`total_volume`、`simtrade`、`suspend`。事件 callback 的參數是 `(resp_code, event_code, info, event)`，連線中斷 callback 沒有參數。

## Approach

### 執行緒

- 一條 `daemon=True` 的背景執行緒從 `queue.Queue` 依序取工作，啟動和載入都是工作，第一個工作在 `__init__` 放入。不用 `asyncio.to_thread` 或 Textual 的 thread worker，因為它們的執行緒會讓程式離開時等登入結束。
- 按 `q` 時先設定離開旗標，再放入一個結束用的項目，閒置中的背景執行緒才會醒來結束。
- callback 和工作的結果都放進同一個 `queue.SimpleQueue`，由 `set_interval(0.1, ...)` 一次取完，依序套用，再更新有變動的列。推送很密集時也只是每 0.1 秒更新一次畫面。
- `idle` 是先看工作佇列的 `unfinished_tasks == 0`，再看結果佇列是空的。工作先放結果再呼叫 `task_done()`，所以不會漏看。
- 背景工作捕捉所有 `Exception`，只把例外物件交給畫面，由 `explain()` 轉成文字。沒捕捉到的例外會讓 Textual 印出含區域變數的 traceback，可能洩漏金鑰。

### 啟動與載入

1. 啟動工作：`connect()`、`watchlists()`，再對每個不重複的 `STK`／`TW` 代號呼叫 `stock()`。商品檔第一次查詢後在本機快取，所以清單超過 200 檔時也全部查，才算得出正確的檔數。
2. 依清單順序挑出前 200 檔，畫出第一份清單。
3. 載入工作：依序 `subscribe()` 每一檔，再呼叫一次 `snapshots()`。先訂閱再取快照，訂閱前的成交才不會漏掉。沒有股票時不建立載入工作。
4. 斷線時把連線代數加一，載入工作發現代數改變就停止。連線狀態和代數在 `on_connection` 裡立刻更新，不等畫面處理；更新和放入結果佇列由同一個 `Lock` 保護，因為通知可能來自不同執行緒。恢復時，如果清單已讀完就放入新的載入工作；啟動途中斷線則等清單讀完而且連線正常才放入。每個代數最多一次載入，所以快照也最多一次。

- 每次呼叫 feed 以前都檢查是否已按 `q` 或發生過 `操作異常`，是就結束工作。載入工作另外檢查代數。
- 訂閱頻率由載入工作控制。App 用一個 `collections.deque(maxlen=50)` 記住送出時間，各次載入共用，所以恢復連線後的重新訂閱也算在內。滿了而且最舊的一次不到 5 秒就 `sleep` 補足；每次 `sleep` 返回後，先做完上一項的全部檢查，再重算還要不要等，通過才記錄時間並呼叫 `subscribe()`。
- 訂閱失敗只記下錯誤並繼續，全部失敗也照樣取快照；`snapshots()` 一律傳入挑選出的全部代號。`操作異常` 除外，它會停止所有要求。
- 發生 `操作異常` 時背景執行緒立刻設定停止旗標，不等畫面處理。

### 報價狀態

- 每檔股票只存目前顯示的 `Quote`、是否已確認、是否暫停交易，不分清單，所以按 `n` 只需要重畫。
- `live` 是這次連線已收到真實成交的代號，恢復連線時清空。快照只套用到不在 `live` 裡的代號。
- 畫面依佇列順序處理斷線和恢復，兩者之間的即時報價整筆丟掉，包括暫停交易標示。快照的結果或錯誤帶著載入工作的代數，和畫面已處理到的代數不同就丟掉；`操作異常` 不受此限。
- 即時報價：試撮直接丟掉，否則先更新暫停交易；是真實成交就寫入並加入 `live`；不是真實成交時，只有還沒有成交價的股票才更新總量，成交價維持 `—`；已有成交價的股票，成交價和總量都不變。
- 已確認的漲跌用 `Stock.reference`，未確認的用 `Quote.reference`。計算全程用 `Decimal`，四捨五入用 `ROUND_HALF_UP`。

### 畫面

- `DataTable` 用 `cursor_type="none"`，否則游標會蓋掉漲跌顏色；這時方向鍵和 PageDown 會直接捲動。更新儲存格用 `update_width=True`，名稱加上「（暫停交易）」才不會被截斷。
- `#title` 等 `Static` 用 `markup=False`，清單名稱裡的 `[` 才會原樣顯示。
- `ENABLE_COMMAND_PALETTE = False`，因為它只提供這次不做的佈景主題等功能。
- 覆寫 `action_quit`：設定離開旗標；當下已經登入成功過而且沒有停止旗標時，用另一條 daemon 執行緒呼叫 `close()`，`join(3)` 後 `exit()`。離開時畫面停住最多 3 秒，換來不必處理重複按 `q`。

### 永豐轉接

- `connect()` 先讀金鑰，再 import、建立物件、設定 callback，最後登入。沒有先設定 callback 時，套件會把報價印到畫面上。
- 事件代碼 1、2、12 和連線中斷 callback 對應 `on_connection(False)`；0、13 對應 `on_connection(True)`；4 對應 `on_subscription_rejected()`；其他忽略。同一次斷線可能通知兩次，App 已經斷線時忽略第二次。
- 商品資料的 `name` 是 `None` 時用代號，`trading_suspended` 是 `None` 時當作 `False`。
- 價格是 `None`、空字串或 0 時轉成 `None`，其他用 `Decimal(str(value))`。
- 快照的 `reference` 是 `close - change_price`，兩者來自同一筆快照，所以畫面算出的漲跌就是快照附的 `change_price`，不檢查它和價格是否屬於同一個交易日。`close` 是 `None` 或 0、`change_price` 是 `None` 時是 `None`。不看 `change_type`，因為 `change_price` 本身帶正負號。
- `subscribe()` 直接呼叫套件，不等待；頻率由 App 的載入工作控制。
- `snapshots()` 把 `MarketDataQueryUsageLimitError` 改拋 `QuotaExceeded`、`MarketDataQueryTimeoutError` 改拋內建的 `TimeoutError`。結果是空的才查 `usage()`，剩餘流量小於等於 0 時拋 `QuotaExceeded`。

### 已查證的版本與用法

- 已安裝的 `shioaji` 1.8.1 型別檔：上表的方法、`QuoteSTKv1` 的 `simtrade` 和 `suspend`、`Snapshot` 沒有 `simtrade`、`StockInfo` 的欄位，其中 `name` 和 `trading_suspended` 可能是 `None`；`MarketDataQueryTimeoutError` 不繼承內建的 `TimeoutError`。
- [官方快照文件](https://sinotrade.github.io/tutor/market_data/snapshot/)的下跌範例是 `change_price=-25`，所以帶正負號；單次上限寫 500 檔，這裡最多 200 檔。
- [官方事件文件](https://sinotrade.github.io/tutor/callback/event_cb/)：事件代碼 0、1、2、4、12、13、16 的意義。
- 訂閱每 5 秒 50 次：`.claude/skills/shioaji/references/STREAMING.md` 的 Rate Limiting。
- `contracts.get()` 的 `region`、`security_type`：`references/CONTRACTS.md`。
- Textual 8.2.8 原始碼與官方文件：`DataTable` 的 key 與捲動、`Static.content`、`set_interval`、`run_test`、`run(headless, auto_pilot)`。

## Files to change

全部是新檔案：

- `kanpan/__init__.py`：空檔案。
- `kanpan/__main__.py`：`KanpanApp(ShioajiFeed()).run()`，放在 `if __name__ == "__main__":` 底下。
- `kanpan/market.py`、`kanpan/credentials.py`、`kanpan/errors.py`、`kanpan/app.py`、`kanpan/shioaji_feed.py`。
- `tests/`：由 test 關卡撰寫。

## New packages and domains to connect to

沒有新套件，也不需要在沙箱開放新網域。`.env` 只需要幾行解析，不為此加入 `python-dotenv`。程式實際執行時會連到永豐的伺服器，自動測試不會。

## Acceptance commands

在 worktree 根目錄執行；macOS 把 `.venv/Scripts/python.exe` 換成 `.venv/bin/python`：

```
npm run spec:check
.venv/Scripts/python.exe -m pytest
.venv/Scripts/python.exe -c "import sys, kanpan.app, kanpan.shioaji_feed; assert 'shioaji' not in sys.modules"
```

`[manual]` 項目用 `.venv/Scripts/python.exe -m kanpan` 驗收，需要 `.env`。

## Open questions

沒有會擋住實作的問題。以下請使用者在核准規格時看過：

- 固定使用模擬環境。如果 PM 的試驗發現模擬環境讀不到自選股，要不要改連正式環境需要使用者決定。
- 金鑰只從 `.env` 讀取，不看環境變數。
- 訂閱 200 檔約需 15 秒，快照在訂閱之後才取，所以這段期間還沒有成交的股票會先顯示 `—`。

以下由 PM 驗收時確認：

- 開盤前的快照，`close` 和 `change_price` 是否屬於同一個交易日，官方文件沒有寫明，由 `[manual]` 非交易時間的情境確認。和永豐 App 不符時由 PM 回頭改規格。
- 恢復連線時套件是否一定送出事件 13，由關閉網路的 `[manual]` 情境確認。
- 自動測試用假的 feed 確認 5 秒內離開。真實套件自己的執行緒會不會拖住程序，由 Windows 和 macOS 的 `[manual]` 情境確認。
