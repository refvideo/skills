# RefVideo Director

Find motion references, break down a clip shot by shot, or turn screenshots and recordings into a product launch video. You can stop at previews or go straight to production with a reference you already chose.

<a href="https://cdn.refvideo.com/home/v1/skill-demo/compare.mp4"><img src="assets/madilinks-comparison.jpg" width="386" alt="Side by side. Madilinks reference on the left and the RefVideo result on the right."></a>

[Watch the 6.4-second comparison with sound](https://cdn.refvideo.com/home/v1/skill-demo/compare.mp4) · [Madilinks reference](https://refvideo.com/refs/madilinks-vi-brand-349) · [中文](#中文快速开始)

## Install

Run from your project with Node.js 22.20+ and select your agent.

```sh
npx skills add refvideo/skills -p --skill refvideo-director
```

The bundled client works without a separate MCP setup. To test a local checkout instead, replace `refvideo/skills` with the absolute path to the directory containing `skills/`. Run the command in a fresh project.

Describe your task in chat. If your agent doesn’t pick up the Skill automatically, start your message with `$refvideo-director` in Codex or `/refvideo-director` in Claude Code.

## Try it with your own screens

> Here are two screenshots of my app. Show me three different ways to open a SaaS demo. Compare preview frames and link the references. No rendering yet.

Once you see a direction you like, continue in the same conversation.

> Use the second reference. Make a 12-second demo with my screenshots and cut to the beat.

Already have a reference? Attach a local video and ask “Where does the first cut land? Show me how the transition lines up with the music.” Local analysis works offline without an account.

## Search by purpose

Choose a [product promo](https://refvideo.com/?use=promo), [explainer](https://refvideo.com/?use=explainer), [data story](https://refvideo.com/?use=data), [brand film](https://refvideo.com/?use=brand) or [event teaser](https://refvideo.com/?use=event). Combine the purpose with a visual style or the assets you already have.

> Find three data stories with animated charts. Show me the clearest transition in each and tell me where to start watching.

Editor’s picks include the time of a key shot. If a clip is an excerpt or the notes cover only the opening, Director flags the available range.

## What it uses

- Online search opens RefVideo sign-in in your browser. The same conversation resumes after approval. New accounts and eligible Free accounts receive seven days of Pro once, with no card or automatic charges. Free references remain available to signed-in Free users.
- The client needs Node.js 18.7+. Video analysis uses FFmpeg with `drawtext` and `ebur128`, plus ffprobe. The agent checks motion at 10 fps, studies timing and renders with your project's tools. Remotion is optional. Use original or licensed visuals and sound.
- A separate MCP login may require an additional browser approval for downloads. If the host stops waiting, ask it to check the existing connection and resume. [Connection help](skills/refvideo-director/references/connect.md) · [Inspect the Skill](skills/refvideo-director/SKILL.md)

**Upgrading from 5.x?** Install `refvideo-director` once in the same scope as Search or Direct. Your RefVideo connection carries over. Keep local edits and confirm the new Skill works before retiring an old copy. [Installation and upgrade guide](https://refvideo.com/install.md)

## 中文快速开始

在项目目录运行上面的安装命令。只找参考、只拆镜头、直接做成片都可以。若 AI 没有自动调用，在请求前加上 `$refvideo-director`（Codex）或 `/refvideo-director`（Claude Code）。

> 这是我的网站。先找三种适合的产品宣传片开场，给我看三帧预览和来源链接，先别渲染。

选好方向后，在同一条对话里继续。

> 就用第二条的节奏，拿我的两张截图做一支 12 秒发布片，切点跟着音乐走。

可以按[产品宣传](https://refvideo.com/zh?use=promo)、[知识讲解](https://refvideo.com/zh?use=explainer)、[数据解读](https://refvideo.com/zh?use=data)、[品牌形象](https://refvideo.com/zh?use=brand)或[活动预告](https://refvideo.com/zh?use=event)找片，再按风格和现有素材筛选。编辑精选带有亮点时间，节选和只拆解了开头的作品也会标明范围。

已有参考视频时直接发文件或 RefVideo 链接。只分析本地视频无需登录。首次在线使用在浏览器授权，原任务会接着进行。新账号和符合条件的免费账号自动获赠一次 7 天 Pro，无需绑卡，到期不扣费。

用过 5.x 版 Search 或 Direct 的用户，在原来的安装范围内装一次 Director 即可。已有连接可以复用，旧版目录和本地修改会保留。

[浏览参考库](https://refvideo.com/zh) · [安装与升级](https://refvideo.com/zh/install.md) · [版权反馈](https://refvideo.com/dmca)
