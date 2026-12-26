# Paddock — GT7 非公式レーティング対戦プラットフォーム システム要件仕様書

> ドメイン用語の定義は [GLOSSARY.md](../GLOSSARY.md)、主要な設計判断の根拠は [docs/adr/](./adr/) を正とする。

---

## 1. システム概要・基本方針

* **サービス概要**：Discord Botを利用した『グランツーリスモ7（GT7）』非公式レーティング対戦およびタイムアタック運営プラットフォーム（MKCentralラウンジ形式）。OCR等の自動認識には依存せず、ステートレスUIと相互承認フローによって **Staff** の介入を最小限に抑えた自律運用を行う。
* **v1 必須スコープ**：以下の5領域すべてを v1 の必須機能とする。
  1. **Player** 登録・プロフィール管理・戦績・履歴
  2. 週次 **Map Rotation**
  3. **Match Queue** およびレーティング対戦 **Session**（OpenSkill レーティング計算含む）
  4. タイムアタック（**Time Attack Record**）およびコース別 **Record Holder** 管理
  5. **Report**・**Penalty Level**・**Queue Restriction**・自動減衰および **Staff** 運営コマンド
* **運用規模**：単一Discordサーバー運用（開発用・本番用サーバーの切り替えは `.env` および `MAP_CONFIG_PATH` で管理）。
* **レース前提条件**：カテゴリーは **Gr.3（BoP適用）** を標準とする。燃料消費倍率・タイヤ摩耗・天候・ペナルティ・ロビー表示名ルール等の詳細レギュレーションはサーバー内ルールチャンネルに明記し、全 **Session**・タイムアタックでこれに準拠する。
* **UI設計方針**：Botからの案内・情報表示は原則として **Embed** と **Message Components（ボタン・セレクトメニュー・モーダル）** で構成し、コンソール機（PS5/PS4）でプレイしながらスマートフォンから直感的に操作できる導線とする。

---

## 2. 技術スタック・アーキテクチャ・AEL検証設計

### 2.1 技術スタック・開発ツールチェーン
* **ランタイム・パッケージ管理**：Node.js 22 LTS / `pnpm`
* **言語・フレームワーク**：TypeScript（`strict: true`） / Discord.js (v14) / `tsx`（開発実行）
* **テスト・静的解析**：`Vitest` / `Biome`（lint・format）
* **データベース・ORM**：SQLite（`better-sqlite3`）+ Drizzle ORM
  * 接続時設定：`PRAGMA journal_mode = WAL;`, `PRAGMA busy_timeout = 5000;`, `PRAGMA foreign_keys = ON;` を必ず有効化する。
* **バックアップ**：Litestream を用いて Cloudflare R2 へ WAL を継続レプリケーションする。
* **バリデーション・ロギング**：Zod（`.env`、`map.yml`、コマンド引数・モーダル入力検証）、Pino（開発時は `pino-pretty`、本番時は標準出力 JSON ログ）。未捕捉エラーおよび `DISPUTED` 発生時は `ADMIN_LOG_CHANNEL_ID` へ自動通知する。
* **レーティングアルゴリズム**：`openskill`（Plackett-Luce モデル）。
* **インフラ**：Debian Server 上で Docker コンテナとして常駐運用（`restart: unless-stopped`）。

### 2.2 5層アーキテクチャと AEL コンポーネント境界
詳細は [ADR-0003](./adr/0003-layered-architecture-and-sqlite-outbox.md) を参照。`.ael/` の `Component` と `forbids` により以下の依存境界を機械的に強制する。

| コンポーネント | 責務 | 許可される内部依存 | AEL で禁止する依存（`forbids`） |
| :--- | :--- | :--- | :--- |
| **`config`** | `.env`・`map.yml` の Zod 検証と読み込み | なし | `domain`, `db`, `app`, `discord` |
| **`domain`** | 純粋ドメインロジック（**Session State** 遷移・OpenSkill 計算・**Map Rotation** 抽選・TA/Record Holder 判定・**Penalty Level**/減衰計算） | `config`（型・定数のみ） | `db`, `app`, `discord`, `discord.js`, `better-sqlite3` |
| **`db`** | Drizzle スキーマ・SQLite 接続・`BEGIN IMMEDIATE` トランザクション・リポジトリ | `config`, `domain`（型のみ） | `app`, `discord`, `discord.js` |
| **`app`** | ユースケース調停・15秒ポーリングワーカー・起動時リカバリ・Discord ポート抽象 | `config`, `domain`, `db` | `discord`（具象実装）, `discord.js` |
| **`discord`** | Slash Command・ステートレス `customId` ルーター・Embed/Modal ビルダー・Discord ゲートウェイ実装 | `config`, `domain`（型/表示補助）, `app` | `db`, `better-sqlite3`（直接DB操作を禁止） |

### 2.3 AEL + テスト紐付けによる CI 機械検証ゲート
詳細は [ADR-0001](./adr/0001-ael-ci-verification.md) を参照。PR のマージ前に以下3層すべてを通過することを必須とする。

1. **AEL 静的検証ゲート**（ターゲットブランチ先端とのマージツリー上で実行）：
   * `ael diff --base origin/main --fail-on-breaking HEAD`
   * `ael check --allow-spec-edit --strict`
   * 検証対象：コンポーネント境界違反（`arch/forbidden-dep`）、コードアンカー切れ、要件→テストの `verified_by` 紐付け、`ael pin` 済み契約シグネチャおよびテストファイルの無断改変（`drift/*`）。
2. **自動テスト・型・Lint ゲート**：
   * `pnpm typecheck` / `pnpm lint` / `pnpm test`（`Vitest` により `.ael/` の `verified_by` に紐づいた全テストを実行）。
3. **保護ゲート**：
   * `CODEOWNERS` とブランチ保護ルールにより、`/.ael/` および `/.github/` の変更には人間レビュアーの承認を必須化する。

### 2.4 競合制御・ステートレスUI・耐障害性
* **ステートレスUI**：メモリ依存の `InteractionCollector` は一切使用しない。全ボタン・セレクトメニュー・モーダルの `customId` に識別子を埋め込み、イベント発火時に毎回 DB 状態を参照・遷移させる。
* **原子的状態遷移**：すべての状態変更ユースケースは SQLite の `BEGIN IMMEDIATE` トランザクション内で「現在状態ガード付き」で原子的に実行し、同時押下による二重マッチング・二重確定・承認競合を防止する。
* **タイマーと副作用の耐障害性**：
  * メモリ上の `setTimeout` に依存せず、DB の `expires_at` カラムを **15秒間隔のポーリングワーカー** および **Bot 起動時リカバリ処理** で走査・実行する。
  * Discord API 呼び出し（スレッド作成/削除、永続 Embed 更新、コース別 **Record Holder** ロール同期、**Result Proof** 転載、通知送信）は SQLite トランザクション外で実行する。未完了・失敗した副作用は DB（アウトボックス／同期状態）へ記録し、次回ポーリングおよび再起動時に冪等に再試行して結果整合させる。

---

## 3. 環境設定・`map.yml`・Discord リソース仕様

### 3.1 環境変数（`.env`・起動時 Zod 検証）
不正値・欠落がある場合は起動時に即座に異常終了（Fail-fast）する。

| カテゴリ | 環境変数名 | 必須 | デフォルト / 説明 |
| :--- | :--- | :---: | :--- |
| Discord 接続 | `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID` | ○ | Bot認証・単一サーバー対象ID |
| チャンネル（8種） | `QUEUE_CHANNEL_ID` | ○ | **Match Queue** パネル設置＆プライベートスレッド生成元 |
| | `ROTATION_CHANNEL_ID` | ○ | 今週・次週 **Map Rotation** 常駐 Embed |
| | `TA_RANKING_CHANNEL_ID` | ○ | 現行3 **Course** TA ランキング常駐 Embed |
| | `TA_APPROVAL_CHANNEL_ID` | ○ | **Staff** 用：TA 承認・却下キュー |
| | `REPORT_CHANNEL_ID` | ○ | **Staff** 用：**Report** レビュー |
| | `PROOF_ARCHIVE_CHANNEL_ID` | ○ | **Result Proof** 永続保管チャンネル |
| | `ADMIN_LOG_CHANNEL_ID` | ○ | エラー監視・`DISPUTED` 通知・監査ログ |
| | `NOTIFICATION_CHANNEL_ID` | ○ | DM送信失敗時のフォールバック通知先 |
| ロール（1種） | `STAFF_ROLE_ID` | ○ | **Staff** 権限判定・メンション対象（登録済みロールは作成しない） |
| ファイル・DB | `DATABASE_PATH` | ○ | SQLite ファイルパス |
| | `MAP_CONFIG_PATH` | △ | デフォルト `./map.yml`（dev/prod サーバー別にロールID入り定義を切替可能） |
| 運用定数 | `SESSION_PLAYER_COUNT` | △ | デフォルト `12`（承認定足数は `floor(N/2) + 1` で自動算出） |
| | `TA_RANKING_LIMIT` | △ | デフォルト `10`（`5` 等に変更可能） |
| | `POLL_INTERVAL_SECONDS` | △ | デフォルト `15` |
| | `LOG_LEVEL` | △ | デフォルト `info` |

### 3.2 `map.yml` スキーマ仕様
起動時に Zod で厳密検証（スキーマ不正・コースID重複時は Fail-fast）し、SQLite の `courses` テーブルへ upsert 同期して外部キー整合性（`PRAGMA foreign_keys = ON`）を担保する。

```yaml
courses:
  - id: "suzuka"                       # 不変の一意スラッグ（英小文字・数字・ハイフン）
    name: "鈴鹿サーキット"               # 表示名
    laps: 10                           # 規定周回数（正の整数）
    active: true                       # false の場合は過去参照を保持しつつローテーション選出から除外
    record_holder_role_id: "123456..." # 当該コースの Record Holder に付与する Discord ロールID
```

---

## 4. 機能要件・業務フロー・不変条件

各要件ID（`REQ-*`）および不変条件ID（`INV-*`）は、後続ステップで `.ael/` の `Requirement` / `Invariant` および `Vitest` の `verified_by` へ 1 対 1 で紐付ける。

### 4.1 プレイヤー登録・プロフィール・戦績・履歴

* **`REQ-PLAYER-01` 初期登録（`/register`）**：未登録の Discord ユーザーが `ign`（1〜32文字、前後空白トリム、メンション記法禁止）を指定して実行すると、Discord ID と 1:1 で **Player** を作成し、不変の連番 **Player ID**（例：`P0001` 形式）および現行 **Season** の初期レーティング（`mu = 25`, `sigma = 25/3`, `mmr = 1500`）を発行する。
* **`REQ-PLAYER-02` IGN 変更（`/profile ign`）**：登録済み **Player** は自身の **IGN** を後から変更できる。他 **Player** との **IGN** 重複は禁止しない。
* **`REQ-PLAYER-03` ステータス確認（`/status [user]`）**：公開 Embed で対象 **Player** の7項目（Discord 表示名 / **IGN** / **Player ID** / 現在 **MMR** / 最高 **MMR** / 前回レース日時 / 勝利数［1位獲得数］）を表示する。将来のランクマッチ導入に向け、DB にはランク Tier を追加可能な構造を維持する。
* **`REQ-PLAYER-04` セッション履歴（`/session history [user]`）**：対象 **Player** が参加した完了済み（`COMPLETED`）**Session** の直近最大5件を、Embed＋ステートレスページ送りボタンで表示する。各ページにセッションID・コース・日時・最終順位表（順位・**Player ID**・**IGN**・Discord ID/メンション・**MMR** 増減）を記載する。結果は `/status` と同じく全員に表示し、ページ送りは誰でも操作できる。**DNF** は順位の代わりに「DNF」と表示し、最後に並べる。
* **`INV-PLAYER-01` 識別子の永続性とBAN回避防止**：**Player** レコードは `discord_user_id` で一意かつ永続保持され、Discord サーバーからの脱退・再参加を行っても既存の **Player ID**・**MMR**・**Penalty Level**・**Queue Restriction** を引き継ぐ。
* **`INV-PLAYER-02` 処罰情報の非公開性**：公開コマンド `/status` には **Penalty Level**・**Queue Restriction**・**Queue Cooldown** の情報を一切表示しない。

### 4.2 マップローテーション

* **`REQ-ROTATION-01` 2スロット昇格と週次更新**：毎週月曜 `00:00 JST`（ポーリングワーカーおよび起動時リカバリで日時判定）に、DB に保存済みの「次週スロット（3 **Course**）」を「今週スロット」へ昇格させ、`active = true` の全 **Course** から新たな「次週スロット（3 **Course**）」をランダム抽選して DB に確定保存する。初回起動時（スロット未作成時）は今週・次週の両スロットを生成する。
* **`REQ-ROTATION-02` `#rotation` 自動更新**：ローテーション更新時（および `/admin setup`・`/admin rotation` 実行時）に `ROTATION_CHANNEL_ID` の永続 Embed を編集更新し、「今週の3 **Course**＋周回数」と「次週の3 **Course**＋周回数」を常時閲覧可能にする。
* **`REQ-ROTATION-03` 緊急手動操作（`/admin rotation`）**：**Staff** は現在のローテーション確認および緊急時の再抽選を実行できる。
* **`INV-ROTATION-01` 連続週の重複禁止**：新たな「次週スロット」の抽選では、直前週（昇格後の「今週スロット」）の3 **Course** を除外する（`active = true` のコース総数が6未満の開発・テスト環境のみ可能な範囲で重複回避）。
* **`INV-ROTATION-02` 進行中セッションのスナップショット固定**：**Session** は生成時点で確定していた「今週スロットの3 **Course**」を自身のレコードへスナップショット保存し、週次切替時刻を跨いでも投票対象コースが変化しない。

### 4.3 マッチキュー & レーティング対戦セッション

#### Match Queue と Session の境界
* **`QUEUING` は Session の状態ではなく `Match Queue` への所属状態**として分離する。
* **`REQ-SESSION-01` キュー参加・退出と複数セッション同時進行**：`QUEUE_CHANNEL_ID` の永続 Embed のボタンから **Match Queue** への参加・退出を行う。先着順（FIFO）で `SESSION_PLAYER_COUNT`（標準12名）に到達した瞬間に先頭から規定人数を切り出して新しい **Session**（`READY_CHECK`）を生成し、キューは即座に次セッションの募集を継続する（複数 **Session** の同時進行を許可）。
* **`INV-SESSION-01` 単一参加制約と参加資格**：未登録ユーザー、**Queue Restriction** 中、**Queue Cooldown** 中、または未終端（`COMPLETED` / `CANCELLED` 以外）の **Session** に参加中の **Player** は **Match Queue** に参加できない。

#### Session State 遷移表（全8状態）

| Session State | 概要・正常遷移 | 制限時間（デフォルト） | タイムアウト・例外処理 |
| :--- | :--- | :--- | :--- |
| **`READY_CHECK`** | プライベートスレッドを生成し規定人数を招待。「参加確定」ボタンを全員押下で **`HOST_VOTE`** へ遷移。 | **3分** | 超過時は **`CANCELLED`**（レート変動なし）としスレッド閉鎖。**応答済み Player は Match Queue 先頭へ優先復帰**（復帰時点で待機数が規定人数以上なら即次セッション切出）。**未応答 Player は除外し1分間の Queue Cooldown を付与**（**Penalty Level** 非加算）。 |
| **`HOST_VOTE`** | 参加者からランダムで **Host** 1名を選出。同時にスナップショット済み3 **Course** の投票UI（1人1票・締切まで変更可）を提示。全員投票完了または締切到達でコース確定（同票・0票は抽選）し **`ROOM_SETUP`** へ遷移。 | **2分** | **Host** 辞退または過半数のホスト変更要求で、立候補または未辞退者から再抽選（全員辞退なら **`CANCELLED`**）。立候補は交代時に優先され、辞退の取り消しを兼ねる。過半数（`floor(N/2)+1`）の中止投票合意で **`CANCELLED`**（ペナルティなし）。 |
| **`ROOM_SETUP`** | **Host** が非公開ロビーを作成し、モーダルから **16桁のルームID** を入力すると参加者全員へ選出コース・周回数・ルームID Embed を通知し **`RACING`** へ遷移。 | **10分** | ルームID誤入力時は `ROOM_SETUP` 中および `RACING` 開始直後も **Host** が上書き修正可能。期限超過時は **`CANCELLED`** とし、**無応答だった Host のみ Penalty Level +1**（Discord障害で `ROOM_SETUP` の案内を一度も表示できなかった場合は加算しない）。**Host** 交代時は新しい **Host** のために10分を数え直す。変更要求の過半数は **Host** を除く参加者で数える。過半数の中止投票合意で **`CANCELLED`**（ペナルティなし）。 |
| **`RACING`** | 全員入室・予選・グリッド整列・本番レースを実施。原則 **Host** の「レース終了・結果提出へ」押下で **`SUBMITTING`** へ遷移（ルームID発行から10分経過後は **Host** 以外の参加者の過半数でも遷移可）。 | **60分** | 60分超過時は自動削除せず **`DISPUTED`** へ遷移し **Staff** へ通知。ロビー破綻時は参加者1名（理由モーダル付き）で **`DISPUTED`** へ遷移可能。 |
| **`SUBMITTING`** | 各自がセレクトメニュー（1〜N位）で自己申告し、**Result Proof** 提出（最低1枚）と **Submission Approval** を行う。定足数（`floor(N/2)+1`）の承認達成でレート計算・**DNF** 処罰反映・履歴保存を行い **`COMPLETED`** へ遷移。 | **30分** | 30分超過時は自動削除せず **`DISPUTED`** へ遷移し **Staff** へ通知。参加者1名（理由モーダル付き）の「異議申し立て」押下で **`DISPUTED`** へ遷移。 |
| **`DISPUTED`** | スレッド自動削除タイマーを停止し、**Player** の順位変更・**DNF** 指定・承認をロックして、`ADMIN_LOG_CHANNEL_ID` で `STAFF_ROLE_ID` へメンション通知（異議申し立ての場合は申立人と理由を含む）。**Result Proof** の提出は引き続き受け付ける。**Staff** の `/admin session-resolve` 実行まで待機。 | なし（手動解決まで保持） | `finalize` → **`COMPLETED`**（**Staff** が指定した順位でレート計算＋**DNF** ペナルティ。**Result Proof** 1枚以上と完走者1名以上が必要）<br>`reopen` → **`SUBMITTING`**（承認を0リセットしタイマー再設定）<br>`void` → **`CANCELLED`**（レート変動なし・ペナルティなし） |
| **`COMPLETED`** | 終端状態。結果 Embed をスレッドへ投稿。 | **20分**（スレッド削除猶予） | 完了から20分経過後、ポーリングワーカーがプライベートスレッドを自動削除する。 |
| **`CANCELLED`** | 終端状態（レート変動なし）。 | 即時〜短時間（5分） | 案内表示後にプライベートスレッドを自動削除する。 |

#### `SUBMITTING` の厳密ルールと不変条件
* **`REQ-SESSION-02` 衝突許容の自己申告**：順位選択は先取りロックを行わず自由に選択・修正可能とし、現在の申告状況 Embed に重複順位・未入力者を警告表示する。
* **`REQ-SESSION-03` DNF 代理指定と解除**：無応答・途中切断者の **DNF** 代理指定は「**Host** の即時指定」または「参加者の過半数（`floor(N/2)+1`）の投票」で反映する。`N` は **Host** と対象者を含む全参加者数とする。本人が自分を指定した場合も即時に反映する。確定前に本人自身が順位を申告し直した場合は **DNF** 指定を上書き解除する。
* **`REQ-SESSION-04` Result Proof 提出と永続アーカイブ**：`/session proof` で画像（PNG / JPEG / WebP・10MB以下、MIMEと拡張子の両方を検証）を提出する。受理した画像はスレッド内の全員に表示し、最新の1枚を申告表 Embed にも載せる。提出時（または `COMPLETED` 時）に Bot は画像を `PROOF_ARCHIVE_CHANNEL_ID` へセッションID付きで転載し、スレッド自動削除後も証跡を永続化する。
* **`INV-SESSION-02` 結果確定バリデーション**：全N名分の順位または **DNF** が揃い、完走者の順位に重複・欠番（`1..K` の連番）がなく、かつ **Result Proof** が1枚以上登録されている状態でのみ **Submission Approval** の押下および完了を許可する。
* **`INV-SESSION-03` 変更時の全承認リセット**：順位申告または **DNF** 状態が1件でも変更された瞬間、既存の **Submission Approval** は全員分 0 件にリセットする。
* **`INV-SESSION-04` DNF 者の承認制限と大量 DNF 時のエスカレーション**：**DNF** 状態の **Player** は **Submission Approval** を行えない。また、**DNF** が半数以上となり有効完走者が定足数（`floor(N/2)+1`）未満となった場合は、その時点で自動確定せず **`DISPUTED`** へ遷移させて **Staff** の確認を求める。`reopen` 後もこの状態が残っている間は、新たな **DNF** 指定だけが再び **`DISPUTED`** へ遷移させ、順位の申告（**DNF** の解除）では遷移させない。

### 4.4 レーティング計算（OpenSkill）

詳細は [ADR-0002](./adr/0002-openskill-linear-mmr.md) を参照。

* **`REQ-RATING-01` OpenSkill 算出と MMR 変換**：
  * モデルは `openskill` の **Plackett-Luce**（初期値 `mu0 = 25`, `sigma0 = 25/3`）を使用する。
  * 表示用 **MMR** は `mmr = max(0, round(1500 + (mu - 25) * 40))` で算出し、各 **Player** の現行 **Season** レコードに `mu`, `sigma`, `mmr`, `peak_mmr`, `wins`（1位獲得数）, `last_raced_at` を更新する。
* **`REQ-RATING-02` 同率最下位（複数 DNF）**：複数の **DNF** が発生した場合、OpenSkill へ同率最下位ランクとして渡す。
* **`INV-RATING-01` 完了時一度きりの反映**：レーティング更新および戦績加算は、**Session** が `COMPLETED` へ遷移した1回のみ原子的に実行され、`CANCELLED` では一切変動せず、事後の **Report** 承認による遡及再計算も行わない。

### 4.5 タイムアタック（TA） & コース別 Record Holder

* **`REQ-TA-01` 記録提出（`/ta submit`）**：登録済み **Player**（**Penalty Level 5** を除く）は、`map.yml` に登録された `active = true` の全 **Course** を対象に `course`, `time`（例：`1:54.321` → ミリ秒整数へ正規化）, `video_url`（YouTube URL 形式を Zod 検証）を提出できる。車種・セッティング項目は持たない。
* **`REQ-TA-02` 運営承認・却下フロー**：提出時に `TA_APPROVAL_CHANNEL_ID` へ確認 Embed と「承認」「却下」ボタンを通知する。
  * **承認**：公式の **Time Attack Record** として確定し、ランキング Embed および当該コースの **Record Holder** ロールを再計算・同期する。
  * **却下**：理由入力モーダルを表示し、提出者へ却下理由を通知する（DM → 失敗時 `NOTIFICATION_CHANNEL_ID` フォールバック）。
* **`REQ-TA-03` ランキング表示**：`TA_RANKING_CHANNEL_ID` の永続 Embed には、**現行ローテーション（今週スロット）の3 Course のみ** について、各コース上位 `TA_RANKING_LIMIT` 位（デフォルト10位）を表示・自動更新する。ランキングは **Player** ごとのコース別自己ベスト（最速承認記録）のみを集計し、過去承認記録は監査履歴として DB に保持する。
* **`REQ-TA-04` コース別 Record Holder ロール同期**：各 **Course** の最速 **Time Attack Record** 保持者（ミリ秒完全一致の同タイムは **提出先着優先**）に対し、`map.yml` で定義された当該コースの `record_holder_role_id` を自動付与し、旧保持者からは自動剥奪する。
* **`REQ-TA-05` 記録の事後取消（`/admin ta-revoke`）**：**Staff** が承認済み記録を取り消した場合、対象レコードを無効化し、当該コースのランキングおよびコース別 **Record Holder** ロールを即時再計算・再同期する。提出者へは理由とともに個別通知し、操作を `ADMIN_LOG_CHANNEL_ID` へ記録する。
* **`INV-TA-01` スパム・非更新提出の防止**：同一 **Player** × 同一 **Course** で承認待ち（`PENDING`）の提出が存在する場合、または自身の既存承認済み自己ベスト以上の遅いタイム（`submitted_ms >= best_approved_ms`）の提出は拒否する。
* **`INV-TA-02` BAN 時の TA 扱い**：**Penalty Level 5（無期限BAN）** の **Player** は新規 `/ta submit` を拒否する。既存承認済み記録の自動削除は行わず、必要時のみ `/admin ta-revoke` で取り消す。

### 4.6 通報・処罰・減衰・通知

* **`REQ-MOD-01` DNF による自動処罰**：`READY_CHECK` 完了後（`HOST_VOTE` 以降）において、`ROOM_SETUP` タイムアウトの原因となった無応答 **Host**、および `COMPLETED` 確定時に **DNF** となった **Player** に対し、**Penalty Level** を 1 加算する。
* **`REQ-MOD-02` 悪質妨害・不注意接触の通報（`/report submit`）**：**Session** 完了から **48時間以内** に、**当該 Session の参加者本人** が **同 Session の他参加者** を対象として、カテゴリ（`malicious`：悪質妨害 / `unclean`：意図しない不注意接触）および証拠動画 URL を添えて `REPORT_CHANNEL_ID` へ通報できる。
  * **Staff** が `malicious` を承認した場合：対象の **Penalty Level** を 1 加算する。
  * **Staff** が `unclean` を承認した場合：**Penalty Level** には加算せず、警告記録（Warning）のみ保存して対象へ通知する。
  * **却下**した場合：記録のみ残しペナルティは付与しない。対象にも通知しない。
  * 証拠動画 URL は `http` / `https` のリンク（1024文字以内）であればサイトを問わない。
  * `unclean` の警告は30日減衰の起点を変えない。対象への通知に通報者の情報は含めない。
* **`REQ-MOD-03` 段階的ペナルティテーブル**：
  1. **Penalty Level 1**：警告通知（**Queue Restriction** なし）
  2. **Penalty Level 2**：**Queue Restriction** 24時間
  3. **Penalty Level 3**：**Queue Restriction** 3日間
  4. **Penalty Level 4**：**Queue Restriction** 7日間
  5. **Penalty Level 5**：無期限 **Queue Restriction**（BAN・対戦権限および新規 TA 提出権限剥奪）
* **`REQ-MOD-04` 減衰バッチ**：**Penalty Level 1〜4** の **Player** が最終違反日時（または前回減衰日時）から **30日間無違反** を経過するごとに、ポーリングワーカーが **Penalty Level** を 1 減衰させる。
* **`REQ-MOD-05` 運営手動調整（`/admin penalty`）**：**Staff** が任意の `level`（0〜5）を手動設定した場合、設定後の段階に応じて **Queue Restriction** 期限を再計算（0〜1 は解除、2〜4 は現在時刻から該当期間、5 は無期限）し、30日減衰タイマーの起点も更新する。
* **`REQ-MOD-06` 通知フォールバック**：警告・処罰・TA 承認/却下の個別通知は原則対象への DM 送信を試み、DM 拒否等で失敗した場合は `NOTIFICATION_CHANNEL_ID` へのメンション投稿へ自動フォールバックする。
* **`INV-MOD-01` 通報の当事者・期限・重複制約**：非参加者による通報、自己通報、完了から48時間超の通報、および同一「通報者×対象者×セッション」の重複通報はすべて拒否する。
* **`INV-MOD-02` Queue Restriction の重複加算**：既に **Queue Restriction** 中の **Player** へ追加の **Penalty Level** が加算された場合、新期限はレベル5なら無期限、レベル2〜4なら `max(現在時刻, 既存期限) + 新段階の制限期間` とする。
* **`INV-MOD-03` レベル5の自動減衰除外**：**Penalty Level 5（無期限BAN）** は30日無違反でも自動減衰せず、**Staff** による `/admin penalty` での手動解除のみ許可する。

---

## 5. スラッシュコマンド & ステートレスUI一覧

### 5.1 スラッシュコマンド一覧（全12コマンド）

| コマンド | 権限 | 引数 | 説明 |
| :--- | :--- | :--- | :--- |
| `/register` | 全員（未登録） | `ign` | **IGN** を登録し、不変の **Player ID** を発行する |
| `/profile ign` | 登録済 | `ign` | 自身の **IGN** を更新する |
| `/status` | 全員 | `[user]` | 自身または指定 **Player** の公開戦績 Embed（7項目）を表示する |
| `/session history` | 全員 | `[user]` | 直近5件の完了済み **Session** 履歴と最終順位表を表示する |
| `/session proof` | 参加者 | `image` | セッションスレッド内で **Result Proof** を提出し保管チャンネルへ転載する |
| `/ta submit` | 登録済（BAN除く） | `course`, `time`, `video_url` | 対象 **Course** のタイム記録と YouTube 動画を **Staff** 承認へ提出する |
| `/report submit` | 登録済（当事者） | `session_id`, `target_id`, `category`, `video_url` | 完了48時間以内の **Session** における違反を証拠動画付きで通報する |
| `/admin setup` | **Staff** | なし | キュー・ローテーション・TA ランキングの永続 Embed を設置・再生成する |
| `/admin rotation` | **Staff** | `action` (`view` / `reroll`) | ローテーション確認または緊急時の手動再抽選を行う |
| `/admin session-resolve` | **Staff** | `session_id`, `action` (`finalize` / `reopen` / `void`), `[ranks]` | `DISPUTED` 中の **Session** の強制確定・差し戻し・無効化を行い、操作を `ADMIN_LOG_CHANNEL_ID` へ記録する。`finalize` では `ranks` が必須で、全参加者の **Player ID** を1位から順に並べ、**DNF** は `DNF` の後に続ける（例：`P0003 P0001 DNF P0002`） |
| `/admin penalty` | **Staff** | `target_id`, `level` (0–5), `[reason]` | **Penalty Level** の手動設定（制限期限・減衰起点も連動更新） |
| `/admin ta-revoke` | **Staff** | `record_id`, `[reason]` | 承認済み **Time Attack Record** を取り消し **Record Holder** を再計算する |

### 5.2 ステートレス `customId` 命名規約
すべての Message Component は `<domain>:<action>:<id>[:<arg>]` 形式を採用し、メモリ状態を持たず DB から検証・遷移する。
* `queue:join` / `queue:leave`
* `session:ready:<sessionId>` / `session:vote:<sessionId>` / `session:host_decline:<sessionId>` / `session:host_volunteer:<sessionId>` / `session:host_change:<sessionId>` / `session:cancel_vote:<sessionId>`
* `session:room_modal:<sessionId>` / `session:finish_race:<sessionId>` / `session:rank:<sessionId>` / `session:dnf_proxy:<sessionId>` / `session:approve:<sessionId>` / `session:dispute:<sessionId>`
* `history:page:<playerId>:<pageIndex>`
* `ta:approve:<submissionId>` / `ta:reject:<submissionId>` / `ta:reject_modal:<submissionId>`
* `report:approve:<reportId>` / `report:reject:<reportId>`

---

## 6. 論理データモデル概要（SQLite / Drizzle）

| テーブル | 主な役割・カラム要点 |
| :--- | :--- |
| `players` | `id`（連番PK / 表示用 `P0001`）, `discord_user_id`（UNIQUE）, `ign`, `penalty_level` (0–5), `restricted_until`, `queue_cooldown_until`, `last_penalty_event_at`, `created_at` |
| `seasons` | `id`, `name`, `is_active`, `started_at`, `ended_at`（v1はデフォルト1レコード） |
| `player_season_ratings` | `(player_id, season_id)` PK, `mu`, `sigma`, `mmr`, `peak_mmr`, `wins`, `last_raced_at`（将来 `current_tier`, `peak_tier` を追加可能） |
| `courses` | `id`（PK, `map.yml` スラッグ）, `name`, `laps`, `active`, `record_holder_role_id` |
| `map_rotations` | `week_start_jst`（PK）, `slot` (`current` / `next` / `archived`), `course_ids_json`, `created_at` |
| `queue_entries` | `player_id`（PK）, `priority`（優先復帰フラグ）, `enqueued_at` |
| `sessions` | `id`, `season_id`, `state`（8状態）, `thread_id`, `host_player_id`, `rotation_course_ids_json`, `selected_course_id`, `room_id`, `expires_at`, `thread_deleted_at`, `created_at`, `completed_at` |
| `session_participants` | `(session_id, player_id)` PK, `ready_at`, `voted_course_id`, `host_declined`, `host_volunteered`, `host_change_voted`, `cancel_voted`, `finish_voted`, `declared_rank`, `is_dnf`, `approved_at`, `final_rank`, `mmr_before`, `mmr_after` |
| `session_dnf_votes` | `(session_id, target_player_id, voter_player_id)` PK（**DNF** 代理指定の投票） |
| `session_proofs` | `id`, `session_id`, `submitted_by_player_id`, `attachment_url`, `archive_message_id`, `created_at` |
| `ta_submissions` | `id`, `player_id`, `course_id`, `time_ms`, `video_url`, `status` (`PENDING` / `APPROVED` / `REJECTED` / `REVOKED`), `reviewed_by_discord_id`, `reason`, `submitted_at`, `reviewed_at` |
| `reports` | `id`, `session_id`, `reporter_player_id`, `target_player_id`, `category` (`malicious` / `unclean`), `video_url`, `status` (`PENDING` / `APPROVED` / `REJECTED`), `reviewed_by_discord_id`, `created_at` |
| `penalty_events` | `id`, `player_id`, `source` (`dnf` / `room_timeout` / `report_malicious` / `report_unclean` / `decay` / `admin`), `delta`, `level_after`, `reason`, `created_at` |
| `persistent_messages` | `key`（`queue` / `rotation` / `ta_ranking` / `session:<sessionId>`）, `channel_id`, `message_id`, `updated_at` |
| `pending_effects` | `id`, `type`（`delete_thread` / `sync_session_thread` / `request_ta_review` / `request_report_review` / `sync_record_holder_role` / `update_embed` / `archive_proof` / `notify_user` / `notify_admin_log` / `notify_staff`）, `payload_json`, `attempts`, `next_retry_at`, `completed_at` |

---

## 7. AEL 仕様マッピング方針（次フェーズ向け）

実装着手時に `.ael/` へ以下を定義し、すべての `REQ-*` / `INV-*` をテストへ機械的に紐付ける。

* **`.ael/system.k`**：5コンポーネント（`config`, `domain`, `db`, `app`, `discord`）の所有パス（`owns`）、禁止依存（`forbids`）、およびシステム全体の `Decision`（ADR-0001〜0003 に対応）。
* **`.ael/<subsystem>/*.k`**（`players`, `rotation`, `session`, `rating`, `time_attack`, `moderation`）：
  * セクション4の各 `REQ-*` を `Requirement`、各 `INV-*` を `Invariant`、主要ユースケースを `Operation` として定義。
  * 各 `Requirement` / `Invariant` / `Operation` を `impl.Bind` の `code`（実装シンボル）と `verified_by`（Vitest の `describe::it` テストシンボル）へ紐付け、`ael pin` でロックする。
* **CI ワークフロー（`.github/workflows/ci.yml`）**：`ael diff` → `ael check --strict` → `pnpm typecheck` → `pnpm lint` → `pnpm test` の順で実行し、`CODEOWNERS` で `/.ael/` と `/.github/` を保護する。
