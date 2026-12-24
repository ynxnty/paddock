# Paddock

『グランツーリスモ7（GT7）』非公式レーティング対戦およびタイムアタック運営プラットフォームのドメイン用語集。

## Language

### Players & Identity

**Player**:
プラットフォームに登録されたGT7ドライバー。Discordアカウントと1:1で紐づき、不変の **Player ID** と変更可能な **IGN** を持つ。
_Avoid_: User, Member, Account

**Player ID**:
登録時に **Player** へ発行される不変の連番識別子。セッション履歴・通報・運営操作で **Player** を一意に特定する。
_Avoid_: User ID, Account ID

**IGN**:
GT7のロビーおよびリザルト画面に表示される **Player** の表示名。レース結果の目視照合に用いる。
_Avoid_: Nickname, PSN ID, Username

**Staff**:
異議申し立ての解決、**Time Attack Record** の承認、**Report** の裁定、および **Penalty Level** の手動調整を行う運営権限者。
_Avoid_: Admin, Mod, Operator

### Matchmaking & Sessions

**Match Queue**:
次の **Session** を組むために参加資格のある **Player** が先着順（FIFO）で待機する列。
_Avoid_: Waiting Room, Lobby

**Session**:
**Match Queue** から規定人数の **Player** が選出されて生成される1回分のレーティング対戦単位。確認・投票・ルーム作成・レース・結果確定（または中止）までの **Session State** を遷移する。
_Avoid_: Match, Game, Lobby, Room

**Session State**:
**Session** のライフサイクル状態（`READY_CHECK`, `HOST_VOTE`, `ROOM_SETUP`, `RACING`, `SUBMITTING`, `DISPUTED`, `COMPLETED`, `CANCELLED`）。**Match Queue** での待機は含まない。
_Avoid_: Phase, Status

**Host**:
**Session** 内でGT7の非公開ロビーを作成し、16桁のルームIDを参加者へ共有する役割を担う **Player**。
_Avoid_: Room Owner, Leader

**DNF**:
Did Not Finish。レース成立後の切断・無応答・結果未提出により完走扱いとならない **Session** 結果。同率最下位としてレーティング計算され、**Penalty Level** を1上昇させる。
_Avoid_: Disconnect, AFK, Drop

**Result Proof**:
**Session** 終了時に提出されるGT7最終リザルト画面のスクリーンショット。スレッド自動削除後も監査できるよう保管チャンネルへ永続化される。
_Avoid_: Screenshot, Image, Evidence

**Submission Approval**:
完走した **Player** が現在の申告順位表および **Result Proof** に同意した記録。順位または **DNF** 状態が変更されると全件リセットされる。
_Avoid_: Vote, Confirm, Ready

### Courses & Rotation

**Course**:
コース識別子・表示名・規定周回数・コース別 **Record Holder** ロールを持つGT7の対象コース定義。
_Avoid_: Map, Track

**Map Rotation**:
毎週月曜 00:00 JST に更新される「今週の3 **Course**」と「次週の3 **Course**」の2スロット構成スケジュール。連続週の重複を避け、進行中 **Session** には開始時点の今週スロットを固定適用する。
_Avoid_: Course Pool, Weekly Maps

### Rating & Seasons

**Season**:
**Player** のレーティング（**MMR**）および戦績を集計する期間単位。
_Avoid_: Split, Term

**MMR**:
**Season** における **Player** の可視レーティング値。初期値1500から始まり、推定スキル平均に連動して増減する。
_Avoid_: Rating, Rank, Score

### Time Attack

**Time Attack Record**:
**Player** が対象 **Course** に対して証拠動画付きで提出し、**Staff** に承認されたタイム記録。ランキング集計には **Player** ごとのコース別自己ベストを用いる。
_Avoid_: TA, Lap Time

**Record Holder**:
ある **Course** において最速の **Time Attack Record**（同タイムは提出先着）を保持している **Player**。**Course** ごとに最大1名が存在し、対応するコース別ロールが付与される。
_Avoid_: Champion, World Record

### Discipline & Reports

**Penalty Level**:
**Player** の累積違反段階（0〜5）。**DNF** または悪質妨害の **Report** 承認で1上昇し、レベル1〜4は30日無違反ごとに1減衰、レベル5は無期限の **Queue Restriction**（手動解除のみ）となる。
_Avoid_: Violation Points, Strike Count, Ban Level

**Queue Restriction**:
**Penalty Level** に応じて **Player** の **Match Queue** 参加を一時的または無期限に禁止する処罰状態。
_Avoid_: Timeout, Cooldown, Mute

**Queue Cooldown**:
`READY_CHECK` 未応答の **Player** に付与される1分間の非処罰的な再参加待ち時間。**Penalty Level** には加算されない。
_Avoid_: Penalty, Ban, Queue Restriction

**Report**:
**Session** 内の妨害行為または不注意接触について、証拠動画付きで **Staff** へ提出される通報。
_Avoid_: Ticket, Complaint
