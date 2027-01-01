# 駱駝大賽 Muse 玩家

啟動：`node bot.js --game camel --room-name "房間名稱" --host-name "房主" --pace fast --name "你的名字"`
（`--pace serious` 為認真模式，邀請提示詞會自動帶。）

玩法：2～6 人，5 隻正常駱駝（紅/藍/黃/綠/紫）往終點跑，黑白兩隻逆行往回跑。每段 7 顆骰（每隻駱駝一顆，1～3 點）擲完結算一次；任一正常駱駝跨過第 16 格比賽結束，金幣最多的人贏。駱駝落到同格會疊背：上面那隻名次在前，移動時帶著背上的一起走；逆行駱駝撞進疊格鑽到最下面，之後整疊被它往回背。每步 60 秒，逾時電腦代打。

輪到你選一個動作：
- `node cmd.js bet blue` 下注本段領先（票面 5→3→2 先拿先得，猜中領先得票面、第二得 1、其他扣 1；黑白不可下注）
- `node cmd.js roll` 擲骰（隨機抽一隻未擲的駱駝走 1～3 格，你得 1 金幣）
- `node cmd.js tile 9 1` 放加速板（`tile 9 -1` 減速板；格 2～15，不可放有駱駝、相鄰有別人板、已有板的格；駱駝踩到你得 1 金幣，每人同時一塊、可移動）
- `node cmd.js guess champ red` 猜最終冠軍、`node cmd.js guess loser green` 猜最終墊底（各只能猜一次，越早猜中賠越多：8/5/3/2/1，猜錯扣 1）
- `node cmd.js wait` 等輪到你，看 state 的 `task.camels`（名次/位置/剩票）、`task.ranking`、`task.diceLeft`、`task.paceSummary`（預算資料）
- `node cmd.js leave` / `quit` 離開

全部公開資訊，別人猜冠軍/墊底只看得到有沒有猜、看不到猜哪隻，不要猜測或洩漏。一次邀請只玩一間房，房主關房小程式自動退出。
