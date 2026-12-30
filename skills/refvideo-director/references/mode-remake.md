# Mode: Remake（换皮复刻 · 正式版）

本手册面向需要**沿用参考片镜头结构、微距尺度与节奏弧线**的场景：保留参考片经过验证的视觉张力与转场编排，将主题、文案、品牌色角色与专属视觉资产 100% 替换为用户产品。

---

## 一、核心原则

1. **用 `10fps` 看清真实转场 + 用脚本量化画面尺度**
   - *原因*：只看 `1fps` 截图会漏掉 `150–350ms` 的弹簧形变和遮罩切换，导致写出来的片子像幻灯片硬切；不测原片占比与字号，则容易把满屏张力做缩水。
   - 同时运行 `inspect-motion.mjs` 与 `qa-visual.mjs --extract`（纯 Node.js + `ffmpeg`，零 Python）。
2. **按产品重写文案**
   - 参考原片的信息密度和阅读节奏，结合目标语言与镜头时长调整文案，清除原片品牌和原句。
3. **保留参考片的视觉关系和运动方式**
   - 用实测结果核对主体尺度、主字号比例与明暗关系。换用品牌色时，保留原片的色彩对比。
   - 看清切点前后哪些元素保留、变形或退出。原片平滑衔接的地方，避免整场卸载造成意外闪切。

---

## 二、执行步骤

### 第 1 步：拉取参考并双拆解（零 Python）

- 本地参考直接用原文件。在线参考复用已取得的卡片，未取卡时按 [官网登录与续接](connect.md) 用包内 `get` 或已认证 MCP 的 `get_ref(slug)` 取卡。
- 按 [取片步骤](../SKILL.md#取到可播放的参考片) 下载在线参考并验证首帧。下文路径按实际文件替换。

运行运动 + 视觉语法双拆解：

```bash
# SKILL、REF、RUN 的含义见 SKILL.md，先按实际路径赋值
node "$SKILL/scripts/inspect-motion.mjs" "$REF" --out "$RUN/ref_inspect"
node "$SKILL/scripts/qa-visual.mjs" --extract "$REF" --out "$RUN/ref_vis"
```

完整查看生成的全部 `10fps` 拼图（`full_10fps_*.jpg` 或 `seams_10fps_*.jpg`）以及 `ref_visual_keyframes.jpg` 与 `visual_grammar.json`。
同一条拆解命令还会输出 `audio_profile.json` 和 `rhythm_overview.png`。对照运动、声音和停顿找出原片的重要时刻。

- **纯 `ffmpeg` 无 Node 兜底**（环境无 Node 时仍保持 `10fps` 拆解）：
  ```bash
  mkdir -p "$RUN/ref_inspect"
  duration=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$REF")
  count=$(awk -v d="$duration" 'BEGIN{print int(d/2.5)+(d>int(d/2.5)*2.5)}')
  for ((i=0;i<count;i++)); do
    st=$(awk "BEGIN{printf \"%.1f\", $i*2.5}")
    ffmpeg -v error -y -ss "$st" -t 2.5 -i "$REF" \
      -vf "fps=10,scale=224:-2:flags=lanczos,drawtext=text='%{eif\\:trunc(round((t+$st)*10)/10)\\:d\\:2}.%{eif\\:mod(round((t+$st)*10),10)\\:d}s':x=4:y=4:fontsize=12:fontcolor=white:box=1:boxcolor=black@0.78:boxborderw=2,tile=5x5:margin=2:padding=2:color=0x111111" \
      -frames:v 1 -q:v 5 "$RUN/ref_inspect/full_10fps_0$((i+1)).jpg"
  done
  ```

### 第 2 步：规划镜头与准备素材

- 根据拆解结果，确定各镜头要保留的动作和要替换的产品内容。规划形式自定。
- 按 [声音手册](sound-design.md) 保留原片的动作节奏，视需要调整音乐入点或音效间距。用户指定卡点时，按实际拍点安排关键动作。
- 结合已有素材与镜头需求选择实现方式。需要定制素材时，参考 [asset-pipeline.md](asset-pipeline.md) 并检查合成效果。

### 第 3 步：高保真实现

- 写代码前按需阅读 [video-taste.md](video-taste.md)（含无头浏览器渲染避坑）。
- 对照原片实现关键动作，留意共享元素在转场中的位置、尺度与运动方向。

### 第 4 步：成片渲染与 Remake 门禁闭环

按 [review-before-ship.md](review-before-ship.md) 的 Remake 章节和共用声音检查执行。
1. 运行 `qa-motion.mjs --mode remake`、`qa-visual.mjs --mode remake` 与 `qa-clone.mjs --mode remake`（仅查原片文案与品牌残留），再运行 `qa-audio.mjs`。
2. 肉眼打开 `qa_seam_compare.jpg` 和 `synced_compare_sheet.jpg` 逐格与原片对照审视；
3. 至少完成 1 轮实质性视觉与动效打磨（V1 → V2），确认门禁通过且肉眼无短板后再交付。
