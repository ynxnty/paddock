# Layered Architecture with AEL Boundaries and SQLite Outbox

コードベースを `config` / `domain` / `db` / `app` / `discord` の5層に分割し、`.ael/` の `forbids` ルールによって依存方向を機械的に強制する。また、すべての状態変更は SQLite の `BEGIN IMMEDIATE` トランザクション内で原子的に確定させ、Discord API 呼び出し（スレッド作成/削除・Embed更新・ロール同期・通知・スクショ転載）はトランザクション外で実行しつつ、DBに記録した未完了副作用を15秒ポーリングワーカーと起動時リカバリで冪等に再試行する。

## Considered Options

- **Discordハンドラから直接Drizzle/SQLiteを操作するフラット構成**：実装は短いが、状態遷移の純粋テストが困難になり、ボタン同時押下による二重マッチングや二重確定を防ぎにくい。また AEL の層境界検査を活かせない。
- **SQLiteトランザクション内でDiscord APIを直接待機する**：ネットワークI/O中に書き込みロックを保持して `SQLITE_BUSY` を誘発し、Discord側の一時障害でDB状態とUI状態が不整合になる。

## Consequences

- `domain` 層は `discord.js` や `better-sqlite3` に一切依存しない純粋関数群として保たれ、要件・不変条件を高速かつ決定論的な単体テスト（`verified_by`）で直接検証できる。
- `discord` 層は `db` 層を直接インポートできず、すべての状態遷移が `app` 層の原子的ユースケースを経由することが AEL により保証される。
- Discord 側の副作用は即時失敗しても結果整合で自動収束するため、クラッシュ復旧とレート制限耐性を同時に満たせる。
