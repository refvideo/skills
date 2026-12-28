# 在浏览器登录，回到原任务

本地视频无需账号。在线检索与取卡可复用已认证的 MCP，也能用当前 Skill 自带的客户端。以下命令在安装好的 Skill 目录运行，要求 Node.js 18.7+。

## 连接

1. 不确定连接状态时运行 `node scripts/refvideo.mjs status`。用户需要在线参考而尚未连接时，按任务说明登录用途，例如「登录后，我就能给你看这条参考的开场和节奏。」用户不想登录则停止在线操作。
2. 运行 `node scripts/refvideo.mjs connect --lang zh`。英文省略语言参数。已有连接就继续。否则只提醒用户在本机浏览器完成登录，核对连接页与 refvideo.com 显示一致后亲自确认，回来回复「继续」。用户可以免费连接。
3. 若 `opened: false` 或浏览器没有打开，请用户自行在当前设备的浏览器打开 `~/.refvideo/skill-connect.html`。远程环境无法私下访问该文件时，请改在有浏览器的本机运行 Skill。不要读取、托管、转发、截图或上传连接页、会话文件和私密链接，也不要索要验证码。连接页有效期 10 分钟，过期可运行 `node scripts/refvideo.mjs connect --new --lang zh`。
4. 用户回来后重新检查 `status`。仅在 `connected: true` 时续接原任务，包括 `isPro: false` 的免费账号。两个 Skill 共享本机用户的连接，最多 30 天，可在官网使用指南断开。连接仅供本地客户端使用，独立 MCP 设置不变。

## 首次检索与续接

已选片就直接取同一条卡片。未选片时按用户需求检索，只传必要的短词和筛选条件。以下是纯代码横屏卡片动效的例子，使用工作区内未占用的输出目录，把示例路径和 slug 换成实际值。

```sh
node scripts/refvideo.mjs search --query cards --assets pure_code --aspect 16:9 --access free --limit 4 --out "<preview-dir>" --lang zh
node scripts/refvideo.mjs get --slug "<slug>" --out "<card-dir>" --lang zh
```

查看实际三帧预览图和参考卡全览图，附上官网链接和具体理由。缺图就说明，不能凭标题猜。遇到 `pro_required` 时保留原选择，说明该片需 Pro 并提供符合原条件的免费候选。等用户决定是否换片。仅需选片时到此为止。
