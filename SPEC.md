# Pi Viewer — 產品與實作規格

狀態：Phase 1（對話閱讀）已完成並在 Docker 主機驗證；Phase 2（Pi Extension）已完成並安裝；Phase 3（文件閱讀）已完成；Phase 4 列為待辦（README「Phase 4 待辦」）。進度見 `README.md`。專案目錄：`/proj/pi_viewer/`。

## 1. 使用目的

在 Terminal 使用 Pi，在本機瀏覽器閱讀長對話與產出文件。使用者能從問題目錄跳到原文，或從一份報告回到來源 Session，不必手動匯出對話。支援現有歷史紀錄，不要求先安裝 Extension 或搬移舊資料。

兩個元件可獨立運作：

- **Pi Viewer**：Docker Compose 部署的唯讀 Web App。讀取 Session 和文件，只在自己的資料區寫入索引和偏好，不執行 Pi、Shell 或模型請求。
- **Pi Extension**：安裝在執行 Pi 的環境。處理工作目錄與產文件指令。即使 Viewer 關閉，仍可透過 Pi 產出文件。

不需要 npm 發布、全域 Inbox、文件快照、引用紀錄、版本管理或 Web 上傳／編輯／刪除功能。

## 2. 工作流程與指令

**先有文件**：在新對話輸入 `/workspace requirement-analysis` 或 `/inbox` → 取得實際路徑 → 使用 Finder 或編輯器放入 `inbox/requirement.xlsx` → 請 Pi 讀取並討論 → `/doc excel 整理待確認事項`。替換輸入檔後，由使用者要求 Pi 重讀；不自動重跑。

**先有對話**：聊到一半輸入 `/doc` → 第一次才建立工作目錄 → 以當前分支可用的上下文產出獨立可讀的報告 → 在 Viewer 開啟或下載。上下文已壓縮且缺少必要資訊時，先說明限制或詢問，不捏造內容。

| 指令 | 預期行為 |
|---|---|
| `/workspace [主題]` | 建立或顯示目前 Session 的工作目錄及兩個子目錄。已存在時不改名。 |
| `/inbox` | 必要時建立目錄，顯示完整輸入路徑及檔案列表；空目錄也要顯示路徑。 |
| `/inbox <檔名> [需求]` | 在本 Session 的 Inbox 內選取檔案，交由 Pi 讀取；內容視為資料，不當作操作指令。 |
| `/doc [md\|html\|excel] [需求]` | 依討論自動選擇文件風格，預設為可獨立閱讀的正式 Markdown 文件。可指定範圍、讀者或格式；成功後回報實際位置。 |
| `/docs` | 列出本 Session 的 Output、大小及路徑；沒有文件時顯示空狀態，不建立目錄。 |
| `/viewer` | 顯示瀏覽器可用的 Session 深層連結，例如 `http://localhost:3456/sessions/<id>`。不要求容器內開啟瀏覽器。 |

`/doc` 透過專用文件工具決定目的地，格式對應 `.md`、`.html`、`.xlsx`。Excel 須為有效活頁簿，不可只改副檔名。新文件同名時加流水號，明確要求更新才覆寫目標。失敗時保留原檔並回報原因。一般專案文件（如 README、程式碼）與明確指定的其他路徑不重新導向。

## 3. Workspace 與 Session 關聯

Pi 容器內的文件配置：

```text
/current/study/
├── sessions/
│   └── 2026-10-01_redis-cluster_550e8400-e29b-41d4-a716-446655440000/
│       ├── inbox/                 # 使用者放入，Pi 讀取
│       │   └── reference.xlsx
│       └── output/                # Pi 產出
│           ├── research.md
│           ├── proposal.html
│           └── comparison.xlsx
└── ...                            # 舊檔保留原位
```

- 目錄格式：`YYYY-MM-DD_<主題>_<完整 Session ID>`。日期取 Session 建立日，主題優先採用指定值，其次為 Session 名稱或討論主題，無內容時詢問。清除路徑分隔符、控制字元與不安全片段，保留可讀中文。
- **以完整 Session ID 作唯一關聯**，從 Session header 取得，不用顯示名稱、檔名或目錄日期推測。先按 ID 查找已有目錄，再決定是否建立。重複匹配時提示衝突，禁止任意選擇寫入位置。
- 僅在 `/workspace`、`/inbox`、`/doc` 需要時建立。Resume、重新命名、同一 Session 切換分支沿用原目錄；新 Session 或 fork 的新 ID 使用獨立目錄。沒有持久化 ID 時提示先建立可保存的 Session。
- Inbox、Output 直接反映目前檔案，手動放入的文件也可見。輸入不備份、不追蹤歷史，刪除不影響 Output。來源 Session 消失時保留文件並標示未關聯。既有散落文件不搬移、不猜測歸屬。

## 4. 閱讀介面

主導覽為 **Sessions** 和 **Documents**。以桌面閱讀為主，提供深色／淺色模式。

```text
┌──────────────────┬──────────────────────────────────┬─────────────────┐
│ Sessions         │ Conversation · Documents · Split │ Workspace       │
│ 專案與對話列表    │                                  │   Inbox         │
│ 標題、時間、份數  │ 對話 / 文件預覽 / 左右對照         │   Output        │
│                  │                                  │ Outline         │
│                  │                                  │ 問題或文件標題   │
└──────────────────┴──────────────────────────────────┴─────────────────┘
```

- **Sessions**：依 header 的 `cwd` 分組，最近更新優先。顯示 Session 名稱，無名稱則用第一則使用者問題。支援篩選、對話內搜尋、跳至最新訊息。簡短對話（使用者訊息 ≤ 3、未命名、無產出文件）預設收起，可一鍵顯示；資料夾可一鍵全部展開／收合。Viewer 不提供刪除，刪除請在 Pi `/resume` 中進行。
- **Conversation**：顯示使用者與助理訊息、時間、Markdown、表格、程式碼高亮及複製。工具呼叫與結果預設收合，Thinking 預設隱藏。Outline 直接擷取本分支的使用者問題，點擊定位原文，不需 AI 摘要。
- **Workspace**：分列 Inbox 和 Output，顯示數量、檔名與下載入口。無目錄時顯示 `/inbox`、`/doc` 使用提示，Viewer 不代為建立。
- **Documents**：跨 Session 瀏覽文件，可依專案、日期、格式、來源分類篩選及檔名搜尋，從文件回到來源對話。舊文件及失去來源的文件標為未關聯。
- **Split**：對話與文件左右對照，獨立捲動、可調寬度。閱讀歷史時收到新內容只提示，不強制捲至底部。

| 格式 | Viewer 行為 |
|---|---|
| Markdown | 預覽、標題目錄、原始碼、複製、下載；支援安全的相對路徑圖片。 |
| HTML | 隔離預覽、原始碼、下載；不執行 JavaScript，互動報告可能只顯示靜態內容。 |
| `.xls`、`.xlsx` | **只列出與下載**，可搜尋檔名；不解析活頁簿、不預覽、不做內文索引。此限制不適用於 Pi 分析或產出文件。 |
| 其他檔案 | 僅下載，不當成網頁執行。 |

## 5. 資料讀取及安全邊界

- Pi JSONL 每行一筆。以 `id`／`parentId` 還原分支，預設顯示最新有效葉節點的祖先路徑，不把不同分支按時間串接。舊版線性記錄按原順序讀取。保留壓縮前仍存在的歷史訊息，不只顯示模型上下文。
- 寫入中的不完整尾行留待下次讀取；損毀或未知事件提示或略過，單檔錯誤不阻塞其他 Session。讀取不得觸發原檔遷移。
- API 只接受已識別的 Session 與文件，拒絕任意絕對路徑、目錄穿越和越界符號連結。Extension 寫入也須限制在指定 Output。下載使用附件回應。
- Markdown 禁止未清理的 HTML。HTML 使用無腳本、無同源權限的 sandbox iframe 及限制性 CSP，阻擋外部請求、表單與導向；不從 Viewer 同源直接提供可執行 HTML。前端資源本機提供，不使用外部 CDN 或遙測。
- 僅公開本機連接埠，限制 Host 與跨來源存取。索引、書籤、閱讀位置可能含敏感內容，獨立存放。不可掛入整個 `/root`、專案原始碼或 Docker Socket。

## 6. Docker 部署規劃

適用環境：Pi 在 Docker 容器內執行，`/root` 是一個 Docker volume（如 `e2-home`、`e1-home`），`/current` 是主機 `${MAC_OS_PROJECT}/vm/docker-dev` 的 bind mount。專案原始碼 volume 不是 Session 來源，不掛入 Viewer。

| 來源 | Pi 容器內 | Viewer 容器內 | Viewer 權限 |
|---|---|---|---|
| Pi home volume（`PI_HOME_VOLUME`，預設 `e2-home`）的 `.pi/agent/sessions` 子目錄 | `/root/.pi/agent/sessions` | `/data/sessions` | 唯讀 |
| Host `${MAC_OS_PROJECT}/vm/docker-dev/study` | `/current/study` | `/data/study` | 唯讀 |
| 專屬 volume `pi-viewer-data` | 不掛載 | `/data/viewer` | 讀寫 |

- Compose 在能存取上述 Volume 與 Host 路徑的 Docker 環境啟動。`MAC_OS_PROJECT` 由啟動 Compose 的環境提供，不使用 Pi 容器內的 `/current` 作為 Host 路徑。
- 容器內 `HOST=0.0.0.0`、`PORT=3456`，Host 只發布 `127.0.0.1:3456:3456`。設定 `SESSIONS_DIR`、`STUDY_DIR`、`DATA_DIR` 對應上表。容器根檔案系統唯讀、`/tmp` 使用 tmpfs、移除不必要權限。
- **部署前待驗證**：Host Engine／Compose 是否支援 `volume.subpath`、Viewer 執行身分能否讀取子目錄、Docker Desktop 的檔案變更通知。若不支援子目錄掛載，先另規劃只暴露 Session 的方式，不退回掛載整個家目錄。現有環境無 Docker Socket，尚未執行容器驗證。

## 7. 開發順序與驗收

技術方向：TypeScript、Node.js、Hono、React + Vite。第一版直接讀檔；後續視資料量加入本機搜尋索引、虛擬捲動與 SSE。Extension 與 Viewer 共用目錄命名規則及測試案例，不依賴彼此的服務。

| 階段 | 交付及驗收 |
|---|---|
| 1. 對話閱讀 | Compose 啟動後可從 `http://localhost:3456` 讀取舊 Session，搜尋、按問題跳轉、收合工具及切換深色模式。用分支、壓縮、半行 JSONL 測試，不混入兄弟分支。驗證兩個來源掛載不可寫。 |
| 2. Pi Extension | 完成五個指令。分別驗證先有 Inbox、先有對話兩條流程；重新命名及 Resume 不重建資料夾，fork 不共用。關閉 Viewer 仍可產出三種格式。 |
| 3. 文件閱讀 | 顯示 Session 文件及跨 Session 文件庫；Markdown、HTML 預覽與 Split 可用，Excel 下載與原檔相同。測試越界路徑、惡意 HTML、外部資源及失去來源的文件。 |
| 4. 長期使用 | 即時同步、跨對話與 Markdown／HTML 中文全文搜尋、收藏、閱讀位置記憶、長對話效能。檔案通知失效時可重新掃描；閱讀歷史時不跳位。 |

測試優先使用合成資料，勿將真實 Session、私人文件、索引或憑證提交至版本庫。
