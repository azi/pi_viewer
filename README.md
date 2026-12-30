# pi_viewer

在瀏覽器閱讀 Pi 的對話紀錄（唯讀）。完整需求見 [`SPEC.md`](SPEC.md)。

## 目前進度

| 階段 | 狀態 |
|---|---|
| 1. 對話閱讀 | ✅ 完成（已在 Docker 主機啟動驗證） |
| 2. Pi Extension（`/workspace`、`/inbox`、`/doc`、`/docs`、`/viewer`） | ✅ 已實作並在 Pi 實測，**尚未安裝到日常使用的 Pi** |
| 3. 文件閱讀 | ✅ 已實作（更新 Viewer 需重新 `docker compose up -d --build`） |
| 4. 長期使用 | 待辦（見下方「Phase 4 待辦」） |

Phase 1 功能：

- 依 `cwd` 分組列出所有 Session，可篩選（名稱、首句、路徑、ID）
- **簡短對話預設收起**：使用者訊息 ≤ 3 則、未命名、未追蹤進度、沒有產出文件的 Session 不顯示，資料夾標題顯示收起數量（如 `21 (+8)`）；勾選「顯示簡短對話」後以淡色回到原資料夾。篩選框一律搜尋全部；直接開啟的簡短對話會出現在側欄。想保留就在 Pi 用 `/name` 命名
- 篩選框下方「全部展開／全部收合」一鍵切換所有資料夾；兩個開關與各資料夾展開狀態記在瀏覽器
- 對話閱讀：Markdown、表格、程式碼高亮、複製
- 工具呼叫預設收合，可一鍵全部展開／收合；Thinking 預設隱藏
- 右側**問題目錄**：點擊跳到原文，捲動時自動標示目前位置
- 訊息標題列的「複製連結」可直接回到原文（`/sessions/<session-id>?item=<entry-id>`）。開啟時定位並短暫反白整則訊息，保留後續對話；必要時自動切換至包含原文的分支。
- 對話內搜尋（`/` 聚焦、Enter／Shift+Enter 切換）；收合中的工具輸出不在搜尋範圍
- 分支：預設顯示 Pi 會 resume 的最新分支，可切換其他分支，不混入兄弟分支
- 壓縮前的歷史照常顯示，壓縮點以標記呈現
- 每 15 秒及切回視窗時檢查更新；停在底部會跟隨，閱讀歷史時只顯示「有新內容」
- 深色／淺色模式
- 左右側欄可拖曳邊界調整寬度（200–640 px，中間閱讀區至少 420 px）；雙擊邊界恢復預設，也可用方向鍵微調；寬度記在瀏覽器
- 深層連結：`http://localhost:3456/sessions/<session-id>`（加 `?doc=<路徑>&view=split` 直接並排開啟文件）

Phase 3 功能（文件）：

- 對話頁右側**工作目錄**：列出本 Session 的「產出」（output）與「輸入」（inbox），點擊開啟、⤓ 下載；尚未建立時顯示 `/inbox`、`/doc` 提示
- 對話頁可切換 **對話／文件／並排**；並排時兩邊各自捲動，中間分隔線可拖曳調整寬度（會記住）
- **文件庫**（頂部「文件庫」）：跨 Session 列出所有文件，可依格式、來源（產出／輸入／未關聯）、專案篩選，搜尋檔名、主題、對話標題；可從文件直接「與來源對話並排」
- `/current/study` 中 `sessions/` 以外的舊文件標為「未關聯」；工作目錄對應的 Session 已刪除時標為「來源對話已不存在」
- 側欄對話列顯示工作目錄檔案數

| 格式 | 顯示方式 |
|---|---|
| Markdown | 預覽（含目錄、相對路徑圖片與連結）、原始碼、複製全文、下載 |
| HTML | 隔離預覽（不執行 JavaScript、不載入外部資源，只顯示靜態內容；報告內以相對路徑引用的圖片不會顯示，請用內嵌圖片）、原始碼、下載 |
| Excel／CSV、PDF、其他 | 只提供下載 |
| 圖片、純文字 | 直接顯示 |

舊文件只掃描 `sessions/` 以外的前 3 層，略過隱藏資料夾與 `.venv`、`node_modules`、`__pycache__` 等；文件庫只列 Markdown、HTML、Excel／CSV、PDF。

## Session 進度（S1–S3）

在 Pi 執行 `/progress init` 並確認草稿後，Viewer 左側顯示狀態與里程碑，右側工作目錄在「產出、輸入」上方列出「進度」。點 `status.md` 查看進度與原文連結，點 `devlog.md` 閱讀工作歷程，皆可並排或下載。問題目錄仍在工作目錄下方。亦可從對話標題下的「進度與 Devlog」查看摘要與過期提示。

進度更新後若同一分支另有新提問，Viewer 顯示數量；其他分支或無法確認來源時另行提示。未啟用的 Session 保留原介面。Notes 和自動歸檔尚未實作，Viewer 仍唯讀。

## Phase 4 待辦

尚未實作，動工前再確認：

1. **即時同步**：伺服器監看檔案變動，以 SSE 推送新訊息與新文件（只傳新增部分），保留定時重新掃描作為備援；維持「停在底部才跟隨」
2. **跨對話全文搜尋（含中文）**：⌘K 搜尋對話與 Markdown／HTML 內文，點結果跳到該則訊息或文件。建議預設不含工具輸出、工具參數、思考內容（可勾選加入）；資料量小（4 個月約 200 萬字對話 + 170 萬字文件），建議先用記憶體內比對，不建資料庫，Viewer 維持唯讀
3. **收藏**：對話、文件、單則訊息
4. **閱讀位置記憶**：回到上次讀到的位置，標出「以下是新訊息」
5. **長對話效能**：API 回應 gzip、工具輸出改為展開時才載入；目標最大對話 1 秒內開啟、傳輸 < 500 KB

待決定：收藏與閱讀位置存瀏覽器（localStorage，建議，伺服器保持唯讀）或伺服器；是否加入分支樹狀圖、用量統計、匯出 Markdown（建議之後再說）。

## Pi Extension（Phase 2）

位置：`extension/`。每個 Session 第一次需要時建立工作目錄：

```text
/current/study/sessions/<YYYY-MM-DD>_<主題>_<session-id>/
├── inbox/    你放給 Agent 讀的檔案
└── output/   /doc 產出的文件
```

| 指令 | 作用 |
|---|---|
| `/workspace [主題]` | 建立或顯示工作目錄（已存在就不改名） |
| `/inbox` | 顯示 Inbox 路徑與檔案（必要時建立工作目錄） |
| `/inbox <檔名> [需求]` | 請 Agent 讀 Inbox 中的檔案（內容當資料，不當指令）；檔名可 Tab 補完 |
| `/doc [md\|html\|excel] [需求]` | 把目前討論整理成文件，存到 `output/`；第一次存檔才建立工作目錄 |
| `/docs` | 列出本 Session 的文件（不會建立目錄） |
| `/viewer` | 顯示本 Session 的 Viewer 連結 |
| `/progress init` | 在互動模式產生草稿；確認後才啟用，已啟用則只顯示現況 |
| `/progress` | 查看現況與原文連結，未啟用不建立檔案 |
| `/progress update` | 請 Agent 依目前分支重新整理進度，跨分支需確認 |

啟用後，Extension 在工作開始時提供最新摘要，請 Agent 在決策、驗證、提交、受阻等重要節點呼叫 `update_progress`。這是模型依指示更新，不保證每輪都同步；需要時用 `/progress update`。每個 Session 的 `progress/status.md` 保存現況，`progress/devlog.md` 每件工作一筆，不另存逐輪對話。兩者與 `output/` 分開，Viewer 關閉也能運作。不要手動刪除其中一個檔案或尚未完成寫入的 `.pending.json`。

- 文件由工具 `save_document` 寫入：檔名清理、同名自動加 `-2`、`-3`，只有明確要求更新才覆寫；先寫暫存檔再改名，失敗不影響原檔。
- Excel 由內建產生器輸出真正的 `.xlsx`（標題列粗體並凍結、文字不會被當成公式）。
- 工作目錄存在後，Pi 的 system prompt 會加入 inbox / output 位置。
- 以 Session ID 對應目錄：改名、resume、切換分支沿用原目錄；fork 是新 ID，用新目錄。`--no-session` 不支援。
- 非互動模式（`pi -p`、`--mode json`）下，`/doc` 會等文件寫完才繼續。

安裝（新 Session 或 `/reload` 後生效）：

```sh
pi install git:github.com/azi/pi_viewer        # 更新：pi update --extensions；移除：pi remove git:github.com/azi/pi_viewer
```

開發時改用本機目錄，修改後 `/reload` 即生效：在 `~/.pi/agent/settings.json` 的 `packages` 加入 `"/proj/pi_viewer"`。

環境變數（預設已符合目前環境）：`PI_STUDY_DIR`（`/current/study`）、`PI_VIEWER_URL`（`http://localhost:3456`）。

試用但不安裝：`pi -e git:github.com/azi/pi_viewer`（或本機 `pi -e /proj/pi_viewer`）

## 部署（Docker）

Viewer 需要兩個來源，都以**唯讀**掛載：

| 來源 | Viewer 內路徑 |
|---|---|
| Pi home volume 的 `.pi/agent/sessions` 子目錄（只掛這一層，不掛整個 `/root`） | `/data/sessions` |
| `${MAC_OS_PROJECT}/vm/docker-dev/study`（即 Pi 容器的 `/current/study`） | `/data/study` |

**`docker compose` 要在 Docker 主機（Mac）上執行**，build context 也必須在主機上：在 Mac 上 clone 這個 repo（容器內的 `/proj` 是 volume，Mac 上看不到）。

`PI_HOME_VOLUME` 是 Pi 容器裡掛成 `/root` 的 volume，在 Pi 容器的 compose 檔可以查到（例如 `- e1-home:/root`），預設 `e2-home`。

```sh
# 在 Mac 上
git clone https://github.com/azi/pi_viewer.git && cd pi_viewer
cp .env.example .env    # 填入 MAC_OS_PROJECT；用 e1 環境的人另設 PI_HOME_VOLUME=e1-home
docker compose up -d --build
./scripts/verify-deploy.sh
```

開啟 <http://localhost:3456>。

需求：Docker Engine ≥ 26、Compose ≥ 2.26（`volume.subpath`）。容器以 `node` 使用者（uid 1000）執行；Session 檔目前權限是 `644`／目錄 `755`，可以讀取。若之後出現權限錯誤，**不要**改成掛載整個 `e2-home`，先回報再處理。

`scripts/verify-deploy.sh` 檢查：兩個來源掛載不可寫、sessions 掛載內容正確、Session 與文件 API 可用、外部 Host header 被拒絕。

## 開發

```sh
npm install
npm test             # vitest：解析器、API 與安全性、extension（命名、路徑安全、存檔、xlsx、指令流程）
npm run typecheck
npm run typecheck:ext   # extension，對照本機 Pi 安裝的型別
npm run build && npm start   # http://127.0.0.1:3456，預設讀 ~/.pi/agent/sessions
npm run dev          # tsx watch（3456）+ Vite（5173，proxy /api）
```

環境變數：`HOST`、`PORT`、`SESSIONS_DIR`、`STUDY_DIR`、`DATA_DIR`、`ALLOWED_HOSTS`（預設 `localhost,127.0.0.1,[::1]`，以 Host header 擋 DNS rebinding）。

## 結構

```text
src/core/     Session JSONL 解析（session-parse.ts）、轉成顯示資料（session-view.ts）、工作目錄命名規則（workspace-name.ts，Viewer 與 extension 共用）
src/server/   Hono：Session 掃描與快取（session-store.ts）、文件索引（document-store.ts）、API、檔案服務與安全標頭（app.ts）
src/web/      React UI
extension/    Pi extension：指令與工具（index.ts）、工作目錄（workspace.ts）、存檔（documents.ts）、xlsx 產生器（xlsx.ts）、提示文字（prompts.ts）
tests/        合成測試資料（不可放入真實 Session）
```

安全設計：只接受 GET/HEAD；Session 只用 ID 查找、文件只能讀已建立索引的檔案（拒絕 `..`、symlink 與索引外路徑）；Markdown 不渲染原始 HTML、外部圖片不載入；HTML／SVG 以 CSP `sandbox` 提供（無腳本、無同源權限，直接開啟也一樣），iframe 再加空的 `sandbox`；Excel 等一律以附件下載；嚴格 CSP；只內嵌 png/jpeg/gif/webp 圖片。
