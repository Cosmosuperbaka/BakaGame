<p align="center">
  <a href="https://game.baka.website"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.webp"><img src=".github/assets/banner-light.webp" alt="BakaGame，1000万以内最好玩的小游戏网站。开一间房，把房号发进群，人齐就开。" width="100%"></picture></a>
</p>

<p align="center">
  <a href="https://game.baka.website"><b>开始玩</b></a> ·
  <a href="https://game.baka.website/abouts/changelog">更新日志</a> ·
  <a href="https://game.baka.website/status">服务状态</a> ·
  <a href="https://github.com/Cosmosuperbaka/BakaGame/issues/new/choose">反馈问题</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a> ·
  <a href="#english">English</a>
</p>

<p align="center">
  <a href="https://www.typescriptlang.org"><img src=".github/assets/stack/typescript.svg" alt="TypeScript"></a>
  <a href="https://react.dev"><img src=".github/assets/stack/react.svg" alt="React"></a>
  <a href="https://vite.dev"><img src=".github/assets/stack/vite.svg" alt="Vite"></a>
  <a href="https://tailwindcss.com"><img src=".github/assets/stack/tailwindcss.svg" alt="Tailwind CSS"></a>
  <a href="https://www.radix-ui.com"><img src=".github/assets/stack/radixui.svg" alt="Radix UI"></a>
  <a href="https://tauri.app"><img src=".github/assets/stack/tauri.svg" alt="Tauri"></a>
  <a href="https://capacitorjs.com"><img src=".github/assets/stack/capacitor.svg" alt="Capacitor"></a>
  <a href="https://bun.sh"><img src=".github/assets/stack/bun.svg" alt="Bun"></a>
  <a href="https://elysiajs.com"><img src=".github/assets/stack/elysia.svg" alt="Elysia"></a>
  <a href="https://orpc.dev"><img src=".github/assets/stack/orpc.svg" alt="oRPC"></a>
  <a href="https://orm.drizzle.team"><img src=".github/assets/stack/drizzle.svg" alt="Drizzle ORM"></a>
  <a href="https://www.mysql.com"><img src=".github/assets/stack/mysql.svg" alt="MySQL"></a>
  <a href="https://www.meilisearch.com"><img src=".github/assets/stack/meilisearch.svg" alt="Meilisearch"></a>
</p>

一间开给二次元朋友的游戏室，三款游戏都在浏览器里玩。进门只要一个昵称，手机和电脑能坐进同一间房；中途掉线，重连回来还是原来的座位。

## 三款游戏

### [Who is Faker](https://game.baka.website/whoisfaker)

出题人现场写词的谁是卧底。谁都不知道自己拿的是平民词还是卧底词，投票之后还要入夜：卧底刀中谁，谁出局；平民动刀，倒下的是自己。八个人参战，还能加上没有词的白板和拿着两个词的天使。

<picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/faker-dark.webp"><img src=".github/assets/faker-light.webp" alt="描述阶段：左边是玩家和分数，中间每人写一句描述，右边是聊天" width="100%"></picture>

> 4 名参战玩家加 1 名出题人就能开局。

### [Songuessr](https://game.baka.website/songuessr)

听一段，猜歌名，或者猜它出自哪部番。可以互相出题，自己剪片段；也可以按歌单、歌手或番剧年份自动出题。能分队对抗，也能一个人练耳朵。

<picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/song-dark.webp"><img src=".github/assets/song-light.webp" alt="听歌猜曲：中间是逐句亮起的歌词，右上角调音量，右边是聊天" width="100%"></picture>

> 房间里有一个人登录了音乐账号就能开局，一个人也能玩。

### [那个游戏](https://game.baka.website/cee)

全房猜同一个动漫角色。每猜一次，就拿性别、人气、评分、登场年份和标签跟答案比一遍，靠线索一路排除。能组队、能 BP，能打排位，也能进原版服务器的房间。

<picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/cee-dark.webp"><img src=".github/assets/cee-light.webp" alt="猜角色：中间是提示、搜索框和每次猜测的对比结果" width="100%"></picture>

> 2 个人就能开局。

## 还有这些

- **不用注册。** 有昵称就能玩。登录之后能同步设置、看反馈的回复；在客户端里登录，还能打排位。
- **三套外观。** 在设置里换，每套都有明暗两版。
- **客户端。** Windows、macOS 与 Android 都有，首页可以下载。
- **Agent 也能玩。** 房主放行之后，接了 MCP 的 Agent 能自己进房占个座位；想看它操作，也可以把自己的标签页临时交给它。

<picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/themes-dark.webp"><img src=".github/assets/themes-light.webp" alt="同一张结算页的三套外观" width="100%"></picture>

遇到问题或者有想法，用站内右上角的反馈，或者[提一个 Issue](https://github.com/Cosmosuperbaka/BakaGame/issues/new/choose)，模板都是中文，照着填就行。想找人一起玩，[加入 QQ 群](https://qm.qq.com/q/yIoCHg85iK)。

## 本地跑起来

需要 [Node.js](https://nodejs.org) 22 以上和 [pnpm](https://pnpm.io)，[Bun](https://bun.sh) 会随依赖一起装好。

```bash
git clone https://github.com/Cosmosuperbaka/BakaGame.git
cd BakaGame
pnpm install
pnpm dev
```

什么都不用配，打开 <http://localhost:5173> 就能玩 Who is Faker。第一次启动要下载字体，会多等一会儿。猜歌和那个游戏还要用 Bangumi 数据集，它没有随仓库公开。

一个人想试玩法，在 `Server` 里新建 `.env`，写一行 `ENABLE_TEST_ROOMS=true`，重新启动后打开 <http://localhost:5173/whoisfaker/room/Oblivionis>。这间测试房可以跳阶段、换身份、加机器人。

账号和对局记录要连数据库。用得到的设置，从 [Server/.env.example](Server/.env.example) 里挑几行写进自己的 `.env`；整份照抄会因为缺少密钥启动不了。

提交代码之前请读 [CONTRIBUTING](CONTRIBUTING.md#开发者)。

## 目录

| 目录 | 里面是什么 |
|---|---|
| `Server/` | 服务端，Bun + Elysia，持有全部对局状态 |
| `Client/` | 网页，React + Vite |
| `Server/src/shared/` | 两端共用的模型与协议，网页经 `@bakagame/shared` 引用 |
| `Desktop/` | Windows 与 macOS 客户端，Tauri |
| `Mobile/` | Android 客户端，Capacitor |
| `Agents/` | 工程规范，入口是 [AGENTS.md](AGENTS.md) |

## English

BakaGame is an open-source party game site for anime fans, in Chinese. Open a room, share the number with your friends, and play in the browser: Who is Faker, a "Who is the Spy" word game with a night phase; Songuessr, where you guess a song or the anime it came from; and That Game (那个游戏), where the whole room guesses the same anime character. No sign-up needed. There are also Windows, macOS and Android clients.

## 许可与致谢

代码以 [AGPL-3.0](LICENSE) 开放。安全问题请按 [SECURITY](SECURITY.md) 私下报告，社区约定见 [CODE_OF_CONDUCT](CODE_OF_CONDUCT.md)。

「那个游戏」的原版是 [anime-character-guessr](https://github.com/kennylimz/anime-character-guessr)，番剧、角色与歌曲资料来自 [Bangumi 番组计划](https://bgm.tv/)，角色标签来自[萌娘百科](https://zh.moegirl.org.cn/)。用到的全部开源软件列在站内的[开源致谢](https://game.baka.website/abouts)。
