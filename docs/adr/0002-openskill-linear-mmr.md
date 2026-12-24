# OpenSkill `mu`-Linear MMR Formula

レーティング算出に `openskill`（Plackett-Luceモデル）を採用しつつ、表示用 **MMR** は OpenSkill 標準の保守的評価 `ordinal`（`mu - 3 * sigma`）ではなく、平均スキル `mu` に線形連動する式 `max(0, round(1500 + (mu - 25) * 40))` とする。

## Considered Options

- **OpenSkill `ordinal()`（`mu - 3 * sigma`）ベース**：不確実性の高い初期段階は極端に低い値から始まり、対戦数を重ねて `sigma` が縮むだけで大きく上昇する挙動になる。初期値1500スタートで勝敗に応じて直感的に増減するMKCentralラウンジ形式の体験と噛み合わない。

## Consequences

- 新規 **Player** は厳密に **MMR** 1500から開始し、勝てば上昇・負ければ下降する分かりやすい推移となる。`sigma` はレートの収束速度（変動幅の大きさ）にのみ寄与する。
- 運用開始後に算出式を変更すると既存 **Player** 全員の表示レートが不連続に変動するため、変更時は新 **Season** の開始に合わせる必要がある。
