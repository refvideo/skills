# RefVideo Skills

Find a motion reference, see how the first few seconds work, then make a launch video with your own screenshots, footage or copy.

| Skill | Try this in your AI chat |
| --- | --- |
| [RefVideo Search](skills/refvideo-search/SKILL.md) | “Find a free widescreen card animation I can make with code. Show me three frames and explain how the card enters.” |
| [RefVideo Direct](skills/refvideo-direct/SKILL.md) | “Use that reference and my screenshots to make a 12-second product launch video. Keep the cuts on the beat.” |

## Install in your project

Run this from the project root with Node.js 22.20+ and choose your agent.

```sh
npx skills add refvideo/skills -p --skill refvideo-search --skill refvideo-direct
```

Keep only the relevant `--skill` option if you need one Skill. Search and Direct each include a client. No separate MCP setup is required.

**Upgrading from 5.3.1 or earlier?** Update both installed Skills before opening Pro video cards. For project installs from this repository, check for local edits and run `npx skills update -p --source refvideo/skills`. For user-wide installs, use `-g` in place of `-p`. See the [manual upgrade guide](https://refvideo.com/install.md) for other installations.

## Your first preview

1. **Describe a shot.** Start with the Search example above, or tell the agent what you want your viewer to notice.
2. **Connect in your browser.** For online use, the client opens a private page on this device. Follow its link to refvideo.com, sign in and compare the codes on the two pages. Confirm only your own request. You can continue with Free.
3. **Return to the same chat.** Reply **Continue** to see the preview and reference link. To make a video, add your assets and try the Direct example.

The browser handles approval. Keep the private page and sign-in details out of chat. If the browser didn't open, open `~/.refvideo/skill-connect.html` yourself on that device. [Connection help](skills/refvideo-search/references/connect.md)

## What runs locally

- Direct can study your own local video offline without an account. It checks motion at 10 fps, analyzes the soundtrack and works with your project's renderer. Use footage and music you have permission to use.
- Local analysis uses Node.js 18.7+, FFmpeg with `drawtext` and `ebur128`, and ffprobe. Rendering also needs a renderer. Remotion is optional.
- Online search and cards require a RefVideo account. Free accounts can access Free references. Pro references require active Pro access. MCP cards contain no download credentials. Direct downloads use the local connection, so a separate MCP login alone may require an additional browser confirmation.
- Both Skills share a private connection in the current OS user's home directory for up to 30 days. You can disconnect a device from the website's Skill guide.

## 中文快速开始

在项目目录运行上面的安装命令，选好 AI 助手，在同一个项目里试试下面两句话。

1. 「帮我找一条用纯代码就能做的免费横屏卡片动效，给我看三帧预览，讲讲卡片怎么入场。」
2. 「按这条参考的节奏和我的截图，做一支 12 秒产品发布片。」

首次在线使用时，从本机连接页进入 refvideo.com 登录，核对两页设备码，确认后回到原对话说「继续」。可直接使用免费版。本地视频分析无需登录。

5.3.1 及更早版本请先更新已安装的两个 Skill，以免旧客户端无法解析新版 Pro 视频卡片。

[Browse RefVideo](https://refvideo.com/) · [安装与升级](https://refvideo.com/install.md) · [Report an issue with a reference](https://refvideo.com/dmca)
