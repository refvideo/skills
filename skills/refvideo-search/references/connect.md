# 在浏览器登录，回到原任务

本地视频无需账号。在线检索与取卡可复用已认证的 MCP，也能用当前 Skill 自带的客户端。以下命令在安装好的 Skill 目录运行，要求 Node.js 18.7+。

## 连接

用户要求连接或需要在线参考时，复用现有登录。需要取片制作时优先复用本机客户端，以便 Search 与 Direct 共用一次授权。

- 运行 `node scripts/refvideo.mjs connect --lang zh`，英文省略语言参数。脚本先检查已有连接，需要时直接打开 refvideo.com。保持命令运行，默认等待 120 秒。请用户亲自在浏览器登录或确认授权。
- 返回 `connected: true` 就立即接着原请求做。新账号注册时自动获赠 7 天 Pro，符合条件的老账号首次连接时补发。每个账号仅一次，到期不扣费。按实际 `isPro` 判断权限，不因免费账号重复要求登录或领取。
- 原生 MCP 提示登录时使用该客户端的授权入口。授权后重试原请求。只装 Skill 也能独立使用。不要把原生 MCP 和本机客户端视为同一授权。

### 仅在需要时处理备用流程

- 用户取消时停止在线操作。宿主超时或回到对话后，用 `node scripts/refvideo.mjs status` 检查结果。尚未连接时可用 `connect --new` 重新发起。
- 仅当命令明确返回旧版配对的 `pending: true` 时，用户自行在本机打开提示的私有页，核对两页设备码后授权，再检查状态。此请求有效期为 10 分钟。
- 若返回 `private_terminal_required`，请用户在自己的私有终端运行 `node scripts/refvideo.mjs connect --device`，在官网输入终端中显示的设备码。不要代为读取验证码、打开私有授权页、查看或转发会话文件和密钥。
- Search 和 Direct 共用本机同一系统用户的连接，可在官网使用指南撤销。新版连接随使用续期，连续 30 天未续期后重新登录。

## 首次检索与续接

连接成功后沿用对话里的需求、素材和筛选条件。已选片就用原 slug，已有参考卡直接复用。需求和参考片都未确定时，先问想做什么视频，等用户回应。用户想看看风格时，按现有素材推荐几个不同的方向。只传检索所需的短词和筛选条件。

### 可选示例

仅当用户想看「纯代码能做的免费横屏卡片动效」时才用下面这组筛选。使用未占用的输出目录，选片后再把 slug 换成实际值取卡。

```sh
node scripts/refvideo.mjs search --query cards --assets pure_code --aspect 16:9 --access free --limit 4 --out "<preview-dir>" --lang zh
node scripts/refvideo.mjs get --slug "<slug>" --out "<card-dir>" --lang zh
```

检索时查看实际预览图，附上官网链接和具体理由。取卡后再核对全览图。缺图就说明，不能凭标题猜。遇到 `pro_required` 时保留原选择，说明该片需 Pro 并提供符合原条件的免费候选。等用户决定是否换片。仅需选片时到此为止。
