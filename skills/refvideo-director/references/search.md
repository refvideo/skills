# 按素材找参考

[包内命令与样例](connect.md)支持 search 与 get。已连接的原生 MCP 可用 search_refs 与 get_ref。使用已有登录，留在同一个 Skill 继续当前任务。

## 1. 选检索条件

登录后的 Free 账号可用免费参考。只看免费片时传入 `access="free"`。未知条件省略。包内检索可用的筛选参数是 `--query`、`--assets`、`--aspect`、`--access`、`--limit`（1 到 6）和 `--archetype`。下面的 `sort`、`diversify`、`exclude_slugs` 仅用于支持它们的 MCP 工具。通过包内命令翻找时用已有 slug 本地去重，必要时换短词或流派。

## 2. 先看现有素材 `assets`，再选流派 `archetype` 或写短词 `query`

动手搜片前先判断用户手里有什么素材，**优先传入 `assets`**，避免给只有文案/截图的用户推荐 3D 硬件片或实拍片：
- `assets="pure_code"`：只有文案/代码/SVG（纯代码可做）
- `assets="ui_screenshots"`：有产品 UI 截图/录屏（包含纯代码 + UI 类）
- `assets="photo_collage"`：有照片/海报/剪贴图（包含以上 + 拼贴类）
- `assets="3d_or_footage"` 或省略：有 3D 模型、实拍素材或走视频生成

### 用户想探索风格或已有任务但没定画风时
- 默认 `diversify=true` 会自动跨不同流派去重返回 3–4 条差异化标杆；可用已知 `assets` 和 1–2 个场景词检索（如 `query="发布片", assets="ui_screenshots", limit=4`），肉眼扫 1×3 三帧图后给用户挑出 **2–3 个对比鲜明的视觉方向** 拍板，再锁单一流派深挖。
- 若已锁定某个流派想看更多同款，直接传 `archetype` 参数（会按该流派 Top 标杆优先返回）：
  - **UI 与产品发布**：`apple-minimal-white-ui`（极简白底 UI）、`dark-linear-dev-ui`（暗黑精密界面）、`colorblock-bento-ui-launch`（高能 Bento 色块）、`liquid-glass-aurora-ui`（液态玻璃光晕）、`micro-ui-morph-loop`（灵动岛与微组件）
  - **排版与编辑部**：`warm-editorial-serif-narrative`（暖纸衬线）、`swiss-grid-minimal-type`（瑞士极简网格）、`bauhaus-geometric-colorblock`（包豪斯几何色块）、`bold-kinetic-poster-manifesto`（高燃大字宣言）
  - **拼贴、复古与卡点**：`riso-paper-collage-zine`（Riso 纸感拼贴）、`retro-crt-pixel-y2k`（复古 CRT 像素）、`matchcut-beatsync-montage`（轴心匹配卡点）
  - **图解与声波**：`data-diagram-code-explainer`（信息与原理图解）、`audio-waveform-shader-aura`（声波与流光场）
  - **3D 与硬件空间**：`cad-blueprint-exploded-3d`（硬核 CAD 爆炸图）、`dark-luxury-hardware-3d`（暗棚奢品硬件）、`light-tactile-studio-3d`（明净影棚质感）、`sculptural-3d-brand-world`（3D 雕塑视觉世界）

### 写好 `query`：控制在 1–3 个具体视觉词

RefVideo 检索偏向具体风格、材质、动效或场景词；把整段需求塞进 `query` 会稀释命中精度。

| 别这样写（噪音大） | 应该这样写（1–3 个短词） |
| --- | --- |
| `帮我找一个科技感很强的高级感黑底 SaaS 发布片` | `暗黑 玻璃 发布片` 或 `dark glass launch` |
| `想要苹果官网那种丝滑微交互带大字的开场` | `Apple UI 动能字` 或 `apple kinetic UI` |
| `适合做代码演示和终端展示的动画参考` | `终端 代码` 或 `terminal code` |
| `酷炫的有节奏感的几何图形卡点转场` | `几何 卡点` 或 `geometric beat` |
| `3D 硬件爆炸拆解和透视图解` | `3D 拆解` 或 `3d exploded` |

### 常用起手词参考

- **产品发布 / UI 交互**：`发布片`、`dark glass UI`、`Apple UI`、`cursor click`
- **动能大字 / 排版**：`动能字`、`kinetic typography`、`瑞士排版`、`minimal text`
- **3D / 图解拆解**：`3D 拆解`、`isometric`、`CAD`、`hardware`
- **卡点 / 转场 / 拼接**：`卡点`、`collage`、`match cut`、`laser scan`
- **极简白底 / 轻盈质感**：`白底 极简`、`clean white`、`editorial`
- **用户想逛热门或看几种方向**：把 `query` 留空，有素材限制时传入 `assets`，可设 `sort="popular"` 或 `sort="most_saved"`（默认 `diversify=true` 会跨流派拉出差异化方向）

## 3. 合理使用参数与拆分检索

- **多场景需求要拆开搜**：如果一条片子同时需要「开场动能字 + 中段暗黑 UI + 结尾 3D 标志」，拆成 2–3 次独立的短词 `search_refs` 并行调用，不要混在一条 `query` 里。
- **按画幅筛**：目标画幅明确时传入 `aspect`（`"16:9"` / `"9:16"` / `"1:1"` / `"4:5"`）；不限制画幅时省略。
- **拉更多不重复结果**：第一轮不够满意时，把已看过的 `slug` 放进 `exclude_slugs`，或指定目标 `archetype` 拉同流派深挖。
- **数量控制**：默认 `limit=4`（`limit <= 6` 会附带 1×3 预览三帧图，最适合肉眼扫图选片）。
- 只传检索需要的短词与筛选条件，不发送完整提示词、私有素材、账号信息或个人路径。

## 4. 查看 1×3 预览图再选片

- `search_refs` 通常会附 1×3 三帧图（开场 / 中段 / 后段），**必须直接看图判断色调、排版气质、画面密度与转场风格**，严禁只扫文字标题盲选。
- 只有封面或预览失败时，改看有预览的候选或先取全览图。无匹配结果时说明哪个筛选条件可以调整。
- 向用户推荐或自己锁定参考时，附上对应的 `https://refvideo.com/...` 页面链接，并简要说明看中了画面的哪一点。
- 用户选定参考或要求打开参考卡时，用 `get_ref` 或包内 `get` 打开选中项并核对全览图。只看参考就停在这里。用户要继续拆解或制作时，复用同一张卡片和原 slug，按[取片步骤](../SKILL.md#取到可播放的参考片)继续。
