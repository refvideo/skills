# Mode: Adapt（风格迁移 · beta）

> **状态：beta**。本模式只继承参考流派的**视觉长相**与**动效手感**，为用户的产品重写原创故事骨架、镜头顺序与道具隐喻，适合跨行业、改画幅或改时长。

核心目标：**不像套壳、看起来出自同一位设计师、且本身工艺过硬**。

---

## 第 1 步：多参考交集拆解（只留流派共性，剥离单片套壳）

### 为什么取 3 条参考的交集？
单看 1 条参考时，很容易把“这条片独有的梗和镜头顺序”误当成风格本身。拿主参考加上同流派的 2 条辅参考做交集，**3 条共有的密度、字号、色调和动效习惯才是真正该继承的风格**；只在主参考里出现过的道具、镜头顺序和句式则放进黑名单，避免写着写着滑回换皮复刻。

### 具体做法
1. **拉取参考**：已有本地素材就直接使用，无需登录。在线素材先按 [官网登录与续接](connect.md) 确认连接，再按 [取片步骤](../SKILL.md#取到可播放的参考片) 验证，缺少权限或没有可解码视频时不要当作已取到。
   - 已认证 MCP：调用 `get_ref(slug)` 记下 `archetype`，用已连接的本地取片脚本下载主参考 `/tmp/ref_<slug>.mp4`；再用 `search_refs(archetype="<archetype>", exclude_slugs=["<slug>"], limit=2)` 肉眼确认 `1×3` 预览条同流派后，下载 2 条辅参考 `/tmp/ref_<aux1>.mp4`、`/tmp/ref_<aux2>.mp4`。
   - 单独安装时，登录后用 [包内检索](connect.md) 的 `--archetype` 找同类辅参考，排除原片。
   - **单参考兜底**：拿不到辅参考时，退化为单参考模式（直接用 `qa-visual.mjs --mode adapt --ref /tmp/ref_<slug>.mp4 --render out/final.mp4`，区间自动按主参考 `±25%` 放宽），并提醒用户单参考下风格稳定性会略低。
2. **高帧运动 + 交集视觉测量（零 Python）**：
   ```bash
   node <skill_dir>/scripts/inspect-motion.mjs /tmp/ref_<slug>.mp4 --out /tmp/ref_inspect
   node <skill_dir>/scripts/qa-visual.mjs \
     --intersect /tmp/ref_<slug>.mp4,/tmp/ref_<aux1>.mp4,/tmp/ref_<aux2>.mp4 \
     --out /tmp/ref_bounds
   ```
   完整查看主参考 `10fps` 拼图、辅参考帧和 `/tmp/ref_bounds/multi_ref_v3_1_bounds.json`。
   同时查看 `audio_profile.json` 与 `rhythm_overview.png`，按 [sound-design.md](sound-design.md) 把快慢、留白与高潮关系迁移到新故事。
3. **整理两份简短计划文件（写入 `plan/`）**：
   - **`plan/style_intersection.json`（要继承的共性）**：
     - **画面克制度**：引用 `visible_elements_median_max` 与 `text_bands_median_max`。*原因*：决定“像不像同一位设计师”的关键往往是同屏元素密度，而不是总像素面积。正例：极简流派一屏只留 1 个主角 + 1 句大字；反例：往极简风里塞进表格、多列 Bento 卡和角落标签。
     - **字号与主体尺度下限**：引用 `hero_type_h_pct_min_85`、`hero_type_px_min_720p`、`hero_span_w_p90_min`、`fg_fill_pct_median_min`。*原因*：不设填充率上限，避免为了压低占比把主标题缩成发灰小字；同时守住下限，防止在任意画幅里缩成浮在正中的迷你小卡片。
     - **舞台极性与色度**：记录 `bg_luma_median`、`vivid_pixel_pct_p90`、`luma_range_median_min`，按色彩角色映射用户品牌色，保持相近的色温和饱和度气质。
     - **动效手感库**：提炼 3–4 种该流派标志性的物理转场手法（如光标拖拽、单容器弹簧形变、色块擦除、推镜遮罩、空间轨道切换），规划覆盖全片 4 个以上不同时间窗。
   - **`plan/ref_skeleton.json`（主参考独有黑名单）**：
     - 列出主参考独有的镜头顺序、隐喻道具与修辞句式。目标：同序节拍重合 `≤ 1`，隐喻道具重合 `= 0`，修辞句式重合 `= 0`。

---

## 第 2 步：产品原生隐喻 + 3 套候选分镜 → 分镜审视

1. **从产品世界长出视觉隐喻**：
   - *原因*：套用原片道具会变成套壳，退回通用折线图/仪表盘又会沦为 AI SaaS 模板。思考用户产品的物理形态、核心操作瞬间或用户最直观的痛点物件。
   - *正例*：硬件声学产品用声波与机身剖面、出版工具用纸页批注与书签、构建工具用依赖图瞬间坍缩成单包。
   - *反例*：不管什么产品都用原片的垃圾桶，或者全片只放发光卡片加 `99.9% Uptime`。
2. **植入 2–3 个具体产品锚点**：
   - *原因*：即使是极简大字或纯海报流派，如果从头到尾只有抽象形容词（`Fast / Simple / Smart`），观众看完完全记不住这是什么产品。把用户提供的真实指标、核心功能词或具体对比数据自然融进画面。
3. **写 3 套结构不同的候选分镜（`plan/candidates.md`）**：
   每幕写清：`幕次 | 本屏主角与尺度 | 主句与字号（对齐 ≥85% 下限） | 同屏可见元素数 | 具体产品锚点/数字自洽检查 | 继承的物理转场`
   - **数字自洽原则**：只要分镜出现金额、倍率、时长、百分比或计数，前后幕讲同一笔连贯数据并确保算术无矛盾（因为观众一眼就会注意到对不上的数字）。
4. **过分镜评审**：
   - 有子智能体能力时，派独立只读子智能体按 [storyboard-critic.md](storyboard-critic.md) 从 3 套中择优批复（`APPROVED`）；
   - 无子智能体能力时，由当前 Agent 逐条自查并输出审计表后再编码。

---

## 第 3 步：视觉资产与实现

- 获批分镜若需要立体硬件、影棚道具或质感插画，按 [asset-pipeline.md](asset-pipeline.md) 定制生成并逐张肉眼验收。
- 编码前快速浏览 [video-taste.md](video-taste.md)（特别是文末的**无头浏览器已知渲染坑**，避免踩到文字白块或数字滚动毛刺）。
- 保持画面克制，删掉一切与叙事无关的角标、页脚噪点和多余渐变光晕。

---

## 第 4 步：四项检查 + V1 → V2 实质返工

渲染 `out/final.mp4` 后运行以下三项检查及共用声音检查（注意：`adapt` 模式**不要**把成片与主参考同时间点拼接对照，否则审片时会不自觉把原创结构拉回套壳）：

```bash
node <skill_dir>/scripts/qa-motion.mjs --mode adapt --ref /tmp/ref_<slug>.mp4 --render out/final.mp4 --out tmp_frames/qa_motion
node <skill_dir>/scripts/qa-visual.mjs --mode adapt --render out/final.mp4 --bounds /tmp/ref_bounds/multi_ref_v3_1_bounds.json --out tmp_frames/qa_visual
node <skill_dir>/scripts/qa-clone.mjs  --mode adapt --ref /tmp/ref_<slug>.mp4 --render out/final.mp4 --out tmp_frames/qa_clone --src src --forbidden "<原片品牌或关键词>"
```
*(单参考兜底时，第二条改为 `--mode adapt --ref /tmp/ref_<slug>.mp4 --render out/final.mp4`)*

按 [review-before-ship.md](review-before-ship.md) 的共用声音检查运行 `qa-audio.mjs`，使用当前成片的运动报告。

### V1 → V2 审片返工要点
打开 `tmp_frames/qa_visual/render_visual_overview.jpg` 与 `tmp_frames/qa_motion/qa_adapt_seams.jpg` 肉眼检查，至少做一轮针对性修复：

1. **物理转场是否真实落地**：看 `10fps` 接缝条，如果主要切点退化成了纯“缩放 + 透明度”叠化、叠字残影或中间多帧发灰空白，替换为参考流派对应的物理承接手法（形变、拖拽、色块擦除、遮罩推镜等）。
2. **开场与落版节奏**：开场 `0.0–0.5s` 应已有清晰入画动态（开场静止半秒会立刻拖垮动效手感）；结尾留出 `≥ 0.8s` 完全定焦锐利的阅读停顿。
3. **字号、对比度与色盘忠实度**：确认主标题饱满高对比不发灰、主体尺度向参考家族上沿靠拢、强调色保持参考流派的色温与克制度、无文字或装饰被画框裁切。
4. **产品锚点与数字校验**：核对画面里有 2–3 个具体产品信息点，所有数字计算与排版对齐无毛刺。
5. 只要脚本门禁出现 `FAIL` 或上述检查存在明显短板，改代码重渲染并复跑四项检查。原三项检查通过后，解决音频 `FAIL` 并复核音频 `WARN` 再交付。
