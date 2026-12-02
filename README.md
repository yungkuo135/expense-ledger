# Expense Ledger（記帳本）

以原生 HTML、CSS 與 JavaScript
製作的個人消費記帳工具。支援現金記帳、政府電子發票與信用卡 CSV
匯入、重複偵測、發票／信用卡對帳、分類學習、批次回滾，以及 JSON 備份與還原。
資料工具另有每月信用卡帳單清單；永豐、富邦、國泰與台新會在每月 27 日尚未匯入時
顯示提醒，匯入成功後自動標記完成，也可將個別銀行標記為本月略過。

> [!IMPORTANT]
> 此 repository 僅存放程式碼。真實帳務
> CSV、本機儲存狀態與備份檔可能包含敏感財務資料，請勿提交到 Git。

## 本機執行

需求：[Deno 2](https://docs.deno.com/runtime/)

```bash
deno task dev
```

正式雲端帳本請開啟 `http://127.0.0.1:8000/` 並登入。終端機另外顯示的
`http://127.0.0.1:8000/?storage=file` 僅供本機測試，會將測試狀態寫入
`test-fixtures/private/state`；整個 `test-fixtures/private` 目錄已由
`.gitignore` 排除。

一般模式使用 Supabase 雲端帳本；未登入時不會載入或顯示帳務資料。

## 外食與常用記帳

- 記一筆現金時，選「餐飲」即可勾選「外食」。已記錄或匯入的餐飲可在交易詳情逐筆標記。
- 每月統計的「其中外食」沿用分帳後的支出，點擊可查看該月明細。舊記錄可手動補標。
- 點「常用記帳」旁的「管理」，可將表單目前的分類、外食與備註存成捷徑，也可以勾選帶入金額。
  套用後日期預設為今天，確認內容後再按「記一筆現金」。

## 安裝到手機

正式部署使用 HTTPS 後，可透過手機瀏覽器的「加入主畫面」安裝為 PWA。PWA 會快取
應用程式的靜態外殼，但帳務資料仍只讀寫 Supabase；離線時不可新增、編輯、匯入或
還原資料。`?storage=file` 測試模式不使用 Service Worker。 Manifest、Service
Worker 與靜態快取使用相對 scope，可部署在 GitHub Pages 的 `/expense-ledger/` 等
repository 子路徑。

## 每日電子發票同步（macOS）

本機 Playwright 自動化會查詢最近 3 天；跨月時拆成各月份個別查詢，下載財政部
「載具消費明細」CSV，再透過正式 Expense Ledger 的既有預覽、去重、對帳及批次
紀錄流程匯入。手機條碼登入含圖形驗證碼，因此每次執行仍需在開啟的 Chrome 視窗
手動登入；登入後的查詢、下載與匯入會自動完成。
若財政部入口暫時跳回首頁或錯誤頁，腳本會自動重試開啟查詢頁一次；若仍需登入，
會通知使用者並等待手動完成。等待期間請保持自動化 Chrome 視窗開啟。

```bash
deno task invoice:auto
deno task invoice:schedule:install
deno task invoice:schedule:status
```

第二個指令安裝每天 09:00（台灣本機時間）的 macOS LaunchAgent。若排程時間電腦
關機，下一次登入 macOS 時會補跑；離線超過 3 天時會拆成多個不超過 3 天且不跨月
的區間補齊。同一天成功執行後，其餘排程觸發會自動略過。 第一次匯入若 Expense
Ledger 的 Supabase session 不存在，也需在同一個自動化 Chrome
視窗登入一次。瀏覽器 profile、CSV 與同步狀態位於 ignored 的
`test-fixtures/private/automation`，不得提交到 Git。LaunchAgent 執行記錄寫入
`~/Library/Logs/ExpenseLedger`，避免 macOS 對 Documents 的檔案存取限制影響排程診斷。
`invoice:schedule:status` 會顯示 LaunchAgent 載入狀態、最近退出碼、log 更新時間與
最近成功同步時間，不會啟動同步。排程 log 會記錄 LaunchAgent 是否派送工作、程式
開始／結束時間、退出碼及錯誤摘要；若 LaunchAgent 無法啟動 shell，請查看 macOS
Console 的 unified log。修改排程記錄方式後，需重新執行 `invoice:schedule:install`
才會更新已安裝的 LaunchAgent。
腳本不保存手機條碼帳密，也不會辨識或繞過圖形驗證碼。 排程執行結束後會保留自動化
Chrome 視窗，方便查看結果；下次排程會重用該視窗。
不需要時可自行關閉，下次排程仍會重新開啟。

發票匯入完成後會自動顯示「本次新增發票消費」，包含跨月新增項目、發票張數、
品項數及計入支出金額；略過的重複發票不列入。可點開詳情調整分類或分帳，
若有尚未分類的品項，也可直接前往「待處理」的 AI 輔助分類。
按「清除全部」返回完整清單，也可在「匯入 → 最近匯入」點「查看新增消費」
重新開啟尚未復原的批次。此功能也適用手動匯入，沿用既有批次資料，不需 migration。

## 測試

```bash
deno task test
```

公開測試不需要私人帳務資料。若本機存在 `test-fixtures/private` 下的測試 CSV
與預期結果，測試套件會額外執行真實資料的匯入與對帳回歸測試。

## 資料安全

- `test-fixtures/private/`、`.env*`、日誌與建置輸出不會納入版本控制。
- 提交前請執行 `git status --short --ignored`，確認帳務檔案顯示為 ignored。
- 瀏覽器端只能使用可公開的 Supabase Project URL 與 publishable key，禁止將
  service-role key、資料庫密碼或其他 secret 放進前端程式碼。
- 建議定期使用應用程式內的「匯出完整備份」，並將備份保存在 repository 之外。

## 專案結構

```text
index.html        應用程式入口
css/              畫面樣式
js/               儲存、匯入、對帳與 UI 邏輯
scripts/          本機開發伺服器與測試資料輔助工具
tests/            Deno 測試
docs/             專案狀態、技術決策與後續待辦
```

## 專案交接文件

- [目前狀態](docs/PROJECT_STATUS.md)
- [技術決策](docs/DECISIONS.md)
- [後續待辦](docs/BACKLOG.md)

開始新的開發對話前，請先閱讀上述文件、`AGENTS.md` 與 `git status`。

## 發展方向

目前仍是單頁原生 JavaScript 應用程式，以 Supabase Auth 與 PostgreSQL
支援同一使用者跨裝置使用，同時保留既有 JSON 備份格式與匯入／對帳行為。

## Supabase 雲端模式（第一階段）

雲端模式以相容既有 storage key/value 格式為優先，Supabase
是正式帳本的唯一資料來源。瀏覽器過去留下的 localStorage 不會自動刪除，
但應用程式不再讀寫它。

1. 在 Supabase SQL Editor 執行
   `supabase/migrations/202608280001_create_ledger_storage.sql`。
2. 將 Project URL 與 `sb_publishable_...` 填入
   `js/supabase-config.js`。這兩項是瀏覽器可公開設定；禁止填入
   secret、service-role key 或資料庫密碼。
3. 先在 Supabase Authentication 建立個人帳號，完成後關閉新使用者註冊。
4. 以 `deno task dev` 啟動後，在帳號登入畫面登入；登入後右上方會顯示
   「雲端已同步」。
5. 若需將既有本機帳本遷移到全新的空白雲端，可先匯出完整 JSON
   備份，再於雲端模式使用「還原備份」。
6. 既有 Supabase 環境升級信用卡帳單清單功能時，需執行一次
   `supabase/migrations/202609230001_allow_credit_card_import_plan.sql`，讓
   `ledger_storage` 接受新的清單 storage key；全新環境則依序執行所有 migration。
7. 既有 Supabase 環境升級常用範本時，需執行
   `supabase/migrations/202612020001_allow_cash_entry_templates.sql`，讓
   `ledger_storage` 接受常用範本的 storage key。

資料表已啟用 Row Level Security；登入者只能讀寫 `user_id` 等於自己 Auth ID
的資料。JSON 還原會依紀錄 ID 合併，不會清空既有帳本。

## 授權

目前未附開源授權。除非另行加入 LICENSE，程式碼著作權仍由作者保留。
