# Review Before Ship（双模式门禁与 V1 → V2 审片闭环）

渲染出成片（如 `out/final.mp4`）后，不要只凭代码想象效果，也不要只看 `1fps` 抽帧。第一版成片几乎总会暴露构图、对比度或转场细节问题，按当前模式跑完门禁脚本 + 肉眼审拼图 + 至少一轮 V1 → V2 返工，质量会提升一个台阶。

---

## 两种模式共用的声音检查

先运行下方 A 或 B 中原有的三项检查，再用同一次渲染的 `qa_motion_report.json` 做第四项检查。源文件目录、参考片和输出路径按项目替换。脚本与 `inspect-motion.mjs` 同目录。使用不同工程结构时把 `--src src` 换成实际源码目录。若 `qa-clone` 未扫描到当前语言的源文件，另行核对成片中的文字和品牌。

```bash
# Remake 使用下方路径。Adapt 改用 tmp_frames/qa_motion/qa_motion_report.json
node <skill_dir>/scripts/qa-audio.mjs --ref /tmp/ref_<slug>.mp4 --render out/final.mp4 \
  --motion /tmp/qa_motion/qa_motion_report.json --expect required --out /tmp/qa_audio
```

- 按开工时的声音目标选 `--expect`。计划有声用 `required`，有意静音用 `silent`。未指定且无法判断时用 `auto`，无声会提示复核。不得为了通过检查把缺失的必需配乐改成静音目标。
- 阅读 `qa_audio_report.json`。要求有声却缺轨或全静音、要求静音却有声、探测或解码失败均阻止交付。异常峰值、长静音、疑似截尾和响度差异需复核。脚本执行错误也不能当作通过。
- `qa-audio.mjs` 的 `PASS` 只表示技术检查通过。条件允许时，试听导出的成片，留意人声遮挡、音效错位和突兀收尾。仅有数据时明确说明未试听。
- 有声 Remake 可对照原片听同一段，尤其是节奏变化处。即使重音对齐，也要听音色、力度和疏密是否跟着画面变化。结合 [声音手册](sound-design.md) 判断是否需要调整。

## A. `remake` 模式检验（正式版 · 同刻对齐原片）

### 1. 运行三项客观脚本（纯 Node.js + `ffmpeg`，零 Python）

```bash
node <skill_dir>/scripts/qa-motion.mjs --mode remake --ref /tmp/ref_<slug>.mp4 --render out/final.mp4 --out /tmp/qa_motion
node <skill_dir>/scripts/qa-visual.mjs --mode remake --ref /tmp/ref_<slug>.mp4 --render out/final.mp4 --out /tmp/qa_visual
node <skill_dir>/scripts/qa-clone.mjs  --mode remake --ref /tmp/ref_<slug>.mp4 --render out/final.mp4 --out /tmp/qa_clone --src src --forbidden "<原片品牌或关键词>"
```

- **`qa-motion.mjs --mode remake`**：检查死帧冻结、退化硬切与运动能量；肉眼查看 `/tmp/qa_motion/qa_seam_compare.jpg`。
- **`qa-visual.mjs --mode remake`**：检查前景填充率、峰值尺度与对比度对齐；肉眼查看 `/tmp/qa_visual/synced_compare_sheet.jpg`（8 时间点 `REF` 上、`OUT` 下同刻对照）。
- **`qa-clone.mjs --mode remake`**：仅运行文案与品牌泄漏检查（不卡结构 DTW，因为 remake 本意就是沿用原片镜头结构）。

### 2. Remake 肉眼审片要点

1. **首尾节奏**：对照原片检查入画时机，确认结尾可读、无意外截断。
2. **构图与排版**：对照原片的主体尺度和留白，确认更换产品内容后文字可读、主体未被意外裁切。
3. **资产与光影**：圆角无白边、抠底无绿边、主体光影自然融入舞台。
4. **接缝与纯净度**：在 `10fps` 对照图中检查切点前后的动作是否连贯，核对原片品牌词与错别字是否清除。

---

## B. `adapt` 模式检验（beta · 风格继承 + 反套壳 + 手感返工）

> **注意**：`adapt` 模式不要把成片与主参考同时间点拼接对照，因为时间线和故事已经重写，强行同刻对比容易把你拉回套壳复刻。

### 1. 运行三项客观脚本

```bash
node <skill_dir>/scripts/qa-motion.mjs --mode adapt --ref /tmp/ref_<slug>.mp4 --render out/final.mp4 --out tmp_frames/qa_motion
# 3 参考交集（推荐）：
node <skill_dir>/scripts/qa-visual.mjs --mode adapt --render out/final.mp4 --bounds /tmp/ref_bounds/multi_ref_v3_1_bounds.json --out tmp_frames/qa_visual
# 单参考 ±25% 兜底：
# node <skill_dir>/scripts/qa-visual.mjs --mode adapt --ref /tmp/ref_<slug>.mp4 --render out/final.mp4 --out tmp_frames/qa_visual
node <skill_dir>/scripts/qa-clone.mjs  --mode adapt --ref /tmp/ref_<slug>.mp4 --render out/final.mp4 --out tmp_frames/qa_clone --src src --forbidden "<原片品牌或关键词>"
```

- **`qa-motion.mjs --mode adapt`**：对比节奏分布与平滑占比；肉眼查看 `tmp_frames/qa_motion/qa_adapt_seams.jpg`。
- **`qa-visual.mjs --mode adapt`**：按交集检验同屏元素上限、主文案字高 `≥ 85%` 下限、填充率与主体宽度下限、舞台极性与色度；肉眼查看 `tmp_frames/qa_visual/render_visual_overview.jpg`。
- **`qa-clone.mjs --mode adapt`**：全画幅 + 前景框归一化双 DTW 反套壳 + 文案泄漏检测。

### 2. Adapt V1 → V2 肉眼审片要点

1. **物理转场真实感**：检查 `qa_adapt_seams.jpg`，把纯“缩放 + 透明度”叠化、文字叠影或多帧发灰空白过渡，改成参考流派的真实物理转场手法。
2. **开场与落版**：`0.0–0.5s` 已有清晰起手动作；落版最后 `≥ 0.8s` 完全定焦锐利。
3. **字号、对比度与色盘**：主标题与落版字号饱满锐利，强调色忠于参考流派色温，所有文字边缘无画框裁切。
4. **产品锚点与数字**：全片有 2–3 个清晰具体的产品信息点；涉及数字的计算自洽、对齐干净。

---

## C. 纯 `ffmpeg` 无 Node 兜底

若环境无 Node，用 `ffmpeg` 做死帧检测与抽帧拼图审片：
```bash
ffmpeg -hide_banner -i out/final.mp4 -vf "freezedetect=n=-65dB:d=0.45" -f null - 2>&1 | grep freezedetect
ffmpeg -v error -y -i out/final.mp4 \
  -vf "fps=2,scale=260:-2,drawtext=text='%{pts\\:hms}':x=6:y=6:fontsize=14:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=2,tile=5x6" \
  -frames:v 1 /tmp/review_overview.jpg
```

无 Node 时，用 `ffprobe` 确认音轨，用 `ffmpeg -hide_banner -i out/final.mp4 -map 0:a:0 -af ebur128=peak=true -f null -` 检查有声文件并试听。说明缺少自动节奏分析，不能声称四项脚本已通过。

## D. 返工闭环与渲染预算上限

只要脚本门禁返回 `FAIL`，或肉眼审图看到明显短板，定位到具体时间码把所有问题**汇总成一轮集中修复** → 重新渲染 → 重跑全套门禁并复查新拼图。
- **渲染次数控制**：通常 **2 次全片渲染（V1 初稿 + V2 聚合返工）** 即可达标；如果只是微调某一帧的字号、对齐或裁边，优先用当前渲染器预览单帧。只改混音时可复用画面，重新合成后复查最终文件。不要为了压低某项非阻断软警告（`WARN`）反复全片重渲 4–8 次。
- 交付时在回复中简明说明本次使用的模式（默认 `remake`；显式启用时注明 `adapt (beta)`）。
