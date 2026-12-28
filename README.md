# RefVideo Skills

Find a motion reference, see how the first few seconds work, then make a launch video with your own screenshots, footage or copy.

| Skill | Example request |
| --- | --- |
| [RefVideo Search](skills/refvideo-search/SKILL.md) | “Here are my product screenshots. Compare a few visual directions and explain which one fits best.” |
| [RefVideo Direct](skills/refvideo-direct/SKILL.md) | “Use that reference and my screenshots to make a 12-second product launch video. Keep the cuts on the beat.” |

## Install in your project

Run this from the project root with Node.js 22.20+ and choose your agent.

```sh
npx skills add refvideo/skills -p --skill refvideo-search --skill refvideo-direct
```

Keep only the relevant `--skill` option if you need one Skill. Search and Direct each include a client. No separate MCP setup is required.

**Upgrading from 5.3.2 or earlier?** Update both Skills to enable the browser callback. Check for local edits and run `npx skills update -p --source refvideo/skills` for project installs, or use `-g` for user installs. See the [manual upgrade guide](https://refvideo.com/install.md) for other installations.

## Getting started

1. **Use the current chat.** The agent continues with your brief or chosen reference. If you haven’t shared either, it asks what you want to make. You can share a product link, screenshots or a reference video, or ask to explore a few styles.
2. **Connect in your browser.** Sign in at refvideo.com or confirm the requested access if you’re already signed in. The Skill checks the result and continues the original task. New accounts and eligible existing Free accounts get seven days of Pro automatically, once per account. No card or automatic charges.
3. **Keep working in the same chat.** If you only asked for references, review the previews and pick a direction. If your host stopped waiting for the browser, ask it to check the connection and resume.

For a remote terminal, use `node scripts/refvideo.mjs connect --device` in the installed Skill folder, privately. Never paste codes or login details into chat. [Connection help](skills/refvideo-search/references/connect.md)

## What runs locally

- Direct can study your own local video offline without an account. It checks motion at 10 fps, analyzes the soundtrack and works with your project's renderer. Use footage and music you have permission to use.
- Local analysis uses Node.js 18.7+, FFmpeg with `drawtext` and `ebur128`, and ffprobe. Rendering also needs a renderer. Remotion is optional.
- Online search and cards require a RefVideo account. Free accounts can access Free references. Pro references require active Pro access. MCP cards contain no download credentials. Direct downloads use the local connection, so a separate MCP login alone may require an additional browser confirmation.
- Both Skills share a private connection in the current OS user's home directory. Access renews during use with a 30-day refresh window. You can disconnect a device from the website's Skill guide.

## 中文快速开始

在项目目录运行上面的安装命令，选择 AI 助手。已有需求或选好的参考片，就在原对话接着做。还没有具体需求时，AI 会先问你想做什么视频。可以发产品链接、截图或参考片，也可以先看看几种风格。

下面是一个可选的卡片动效示例。

1. 「帮我找一条用纯代码就能做的免费横屏卡片动效，给我看三帧预览，讲讲卡片怎么入场。」
2. 「按这条参考的节奏和我的截图，做一支 12 秒产品发布片。」

首次在线使用时，在浏览器登录或确认授权，Skill 会自动接着做。新账号注册时、符合条件的免费老账号首次连接时自动获赠 7 天 Pro，无需绑卡，到期不扣费。本地视频分析无需登录。

5.3.2 及更早版本请同时更新两个 Skill，以使用浏览器自动回调。

[Browse RefVideo](https://refvideo.com/) · [安装与升级](https://refvideo.com/install.md) · [Report an issue with a reference](https://refvideo.com/dmca)
