# 登录后在原对话继续

只在使用 RefVideo 在线库时需要登录。已登录的 MCP 可直接用 `search_refs` 和 `get_ref`。市场单装任一 Skill 都可用下列命令，无需另装 MCP。命令从当前 Skill 目录运行，需 Node.js 18.7+。按用户语言回答，英文命令可省略 `--lang zh`。

## 第一次连接

1. 如果不确定是否已连接，运行 `node scripts/refvideo.mjs status`。已连接就继续原任务。未登录或在线命令返回 `error: "login_required"` 时，先用一句话说明登录后能为当前任务做什么。例如「登录后，我可以给你找几条浅色卡片动效，逐帧比较它们怎么入场。」已指定参考时就说明会打开哪条片、分析什么。
2. 直接运行 `node scripts/refvideo.mjs connect --lang zh`。若返回已连接，直接继续。否则用返回的完整 `url` 生成可点击的「登录 RefVideo 并连接此设备」链接，保留 `#rv-connect=` 后的完整片段，同时显示返回的设备码 `code`。例如「在官网登录，请核对设备码，只有与这里显示的一致才确认连接。回到这里说『继续』。」链接和码只能取自本次真实输出，仅发在当前私密对话中。由用户在 refvideo.com 完成登录与授权，无需提供密码、验证码或密钥。
3. 保留原需求、筛选条件和已选 slug，等用户回来。收到「继续」后，在原环境运行 `node scripts/refvideo.mjs status`。确认 `connected: true` 就从中断处继续，包括 `isPro: false` 的 Free 账号。用户不愿登录时停止在线步骤。官网仍可访客浏览，已有本地素材可继续离线处理。

链接有效期 10 分钟，未确认时可再次运行 `connect` 获取当前链接。已失效或已用过时运行 `node scripts/refvideo.mjs connect --new --lang zh`。网络或脚本出错时说明具体阻断，不能编造链接、设备码或参考片。连接由同一本机用户下的两个包共享，最多 30 天，可在官网 Skill 指南里断开。无需修改宿主 MCP 配置，也不要读取会话文件。

## 首次检索与续接

已选片就直接取同一条卡片。未选片时按用户需求检索，只传必要的短词和筛选条件。以下是纯代码横屏卡片动效的例子，使用工作区内未占用的输出目录，把示例路径和 slug 换成实际值。

```sh
node scripts/refvideo.mjs search --query cards --assets pure_code --aspect 16:9 --access free --limit 4 --out "<preview-dir>" --lang zh
node scripts/refvideo.mjs get --slug "<slug>" --out "<card-dir>" --lang zh
```

查看实际三帧预览图和参考卡全览图，附上官网链接和具体理由。缺图就说明，不能凭标题猜。遇到 `pro_required` 时保留原选择，说明该片需 Pro 并提供符合原条件的免费候选。等用户决定是否换片。仅需选片时到此为止。
