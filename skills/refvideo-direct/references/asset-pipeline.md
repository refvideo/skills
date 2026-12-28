# Asset Pipeline（3D / 影棚视觉资产管线 · 双模式共用）

需要制作光泽 3D 图标、影棚硬件或质感插画时，可按镜头需要选用以下合成方法。使用生成素材时，保持风格与布光统一。按当前渲染器的方式加载素材，合成前确认资源已就绪。

---

## 一、两种干净合成策略（杜绝白边与绿边穿帮）

### 策略 A — 满幅方标 / App 图标（无需抠图）
- *原因*：如果让生图模型自己画“圆角图标加白底”，边缘几乎总会带锯齿或阴影裁切。改为生成满幅画面，再交给代码容器切圆角，边缘最干净。
- **提示词要点**：
  > `1:1 full-bleed edge-to-edge glossy 3D icon face filling 100% of canvas, NO outer margin, NO rounded frame, NO text, soft top-left studio rim light`
- **代码合成示例**：用 `borderRadius` 和 `overflow: 'hidden'` 裁切图标，圆角、阴影和描边按参考片调整。

### 策略 B — 异形 3D 主体 / 硬件产品（绿幕无损抠透明底）
- *原因*：让模型直接输出透明 PNG 或在纯白/纯黑底上抠图，容易把产品本身的高光或暗部一起抠穿。纯平 `#00FF00` 绿幕配合去溢色能得到最稳的边缘。
- **提示词要点**：
  > `centered 3D object isolated on pure flat solid chroma-key bright green #00FF00 background, zero green reflections, crisp beveled studio rim highlights, clean edges, zero text`
- **抠底与去绿边命令**：
  ```bash
  ffmpeg -v error -y -i raw_obj.png \
    -vf "chromakey=0x00FF00:0.20:0.08,despill=green" \
    obj_clean.png
  ```

---

## 二、棚拍布光与验收要点

1. **匹配场景布光**：对照参考片的光源方向、色温与明暗关系，检查主体轮廓和接触阴影。
2. **控制并发防限流**：每次并行生成 **1–2 张**，避免触发图像接口限流。
3. **写进代码前逐张肉眼检查**：打开抠底后的 PNG 确认轮廓干净、无绿边/白边、无乱码文字、色温与舞台一致，再接入组件。
