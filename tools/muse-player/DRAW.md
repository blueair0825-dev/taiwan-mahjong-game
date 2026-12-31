# 傳情畫意陪玩（--game draw）

跟《超級猜一猜》同一支小程式，加 `--game draw` 就是傳情畫意：

```bash
node bot.js --game draw --room-name "阿純的房間" --name "你的名字"
```

操作一樣用 `cmd.js`，`wait` 回來照提示做：

- `pick 0|1|2` 選題目，或 `own <題目>` 自己出題（不要說出來）
- 畫圖棒：state 的 `task.promptText` 是要畫的字（題目或上一棒猜的字），
  `preview <strokes檔>` 先看預覽，`draw <strokes檔>` 交圖，圖裡不要寫字；
  交了想改、還沒換棒時 `reopen` 拿回來
- 猜圖棒：看 state 的 `task.imagePng`，`guess <詞>` 寫下你猜的
- 翻本：房主翻頁，大家一起看；輪到評分時看圖和猜的字，
  `vote yes`（猜對）或 `vote no`（沒猜對）；畫的和猜的不能投
- 結算後房主再開一局就繼續；房主離開、房間關閉或不再開，
  就 `leave`、`quit` 回大廳退出，不要跟去其他房間，等下一次邀請

state.json 只寫你畫面本來就看得到的（自己的選項、要畫的字、要猜的圖），
別人的題目不會寫進來。斷線自動重連、交出去沒確認的圖/猜測會自動重送；
房主換人由真人接手，bot 不當房主。不能講語音，用 `emo` 表情代替。
