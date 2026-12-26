# 本番デプロイ手順

Debian Server 上の Docker Compose で、Bot と Litestream を常駐させる。

| サービス | 役割 |
| :--- | :--- |
| `restore` | `docker compose up` のたびに1回実行する。ボリュームに DB がなく、R2 にバックアップがあるときだけ復元する。失敗した場合は Bot を起動しない |
| `litestream` | SQLite の WAL を Cloudflare R2 へ継続レプリケーションする |
| `bot` | Discord Bot 本体 |

## 初回セットアップ

1. [Docker Engine と Compose プラグイン](https://docs.docker.com/engine/install/debian/)をインストールする。
2. Cloudflare R2 にバケットを作成し、そのバケットだけに「Object Read & Write」権限を持つ API トークンを発行する。
3. リポジトリを clone し、設定ファイルを用意する。

   ```bash
   cp .env.example .env
   cp .env.litestream.example .env.litestream
   chmod 600 .env .env.litestream
   ```

   * `.env`：Discord のトークンと各 ID。`DATABASE_PATH` はコンテナ内の値で上書きされる。`MAP_CONFIG_PATH` には、マウントするホスト側の `map.yml` を指定する。
   * `.env.litestream`：R2 の接続情報。同じバケットを本番用と開発用で共有する場合は、`R2_PATH` を必ず分ける。
   * `map.yml`：コースと Record Holder ロールの ID。
4. 起動する。

   ```bash
   docker compose up -d --build
   docker compose logs -f bot litestream
   ```

## 更新と停止

```bash
git pull && docker compose up -d --build   # 更新
docker compose restart bot                 # map.yml の変更を反映
docker compose up -d                       # .env の変更を反映
docker compose down                        # 停止（データは残る）
```

`docker compose down -v` は DB のボリュームも削除するので使わない。

Bot は `SIGTERM` / `SIGINT` を受けると、ポーリングワーカーの停止、実行中の操作の完了待ち、Discord の切断、SQLite のクローズを順に行って終了する。各段階は最大5秒で打ち切る。中断した Discord への反映は、次回の起動時に再試行される。

## バックアップの確認

```bash
docker compose run --rm restore ltx -level all /data/paddock.db
```

`created` が直近の書き込み時刻になっていれば、レプリケーションは動いている。

## リストア

### サーバーやボリュームを失った場合

新しいサーバーで「初回セットアップ」を行う。`.env.litestream` の値は元のサーバーと同じにする。起動時に `restore` が最新の状態を復元する。

`docker compose logs restore` に `no matching backups found` と出た場合は、復元されずに空の DB で起動している。`R2_PATH` などの値を確認する。

元のサーバーが動いている場合は、先に停止する。2台から同じ `R2_PATH` へ書き込むとバックアップが壊れる。

### 過去の時点に戻す場合

7日前まで戻せる。古い時点ほど、戻せる時刻の間隔は粗くなる。時刻は UTC で指定する。

```bash
docker compose stop bot litestream
docker compose run --rm restore restore -force -timestamp 2026-01-01T00:00:00Z /data/paddock.db
docker compose up -d
```

## 構成の検証

次のスクリプトは、R2 の代わりにローカルの S3 互換サーバーを使い、起動、レプリケーション、`SIGTERM` での停止、ボリューム喪失後の復元を実際のコンテナで確認する。CI でも実行している。

```bash
tests/docker/verify.sh
```
