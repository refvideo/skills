# Video Taste Guardrails（画面与动效、已知渲染坑）

## 一、对照参考片判断画面与动效

- **画面**：观察原片如何用留白、层级与色彩引导视线。换成用户内容后，检查重点是否清楚、文字是否可读。
- **动效**：对照原片中动作的起止、快慢与停顿。原片有意使用匀速、硬切或长停顿时，保留这种节奏。

---

## 二、使用无头 Chromium 时的渲染注意事项

以下写法在本地浏览器里可能正常，但在无头 Chromium 批量渲染 MP4 时极易出画面瑕疵：

1. **渐变文字白块**：避免使用 `WebkitBackgroundClip: 'text'`（搭配透明文字色在无头渲染下偶发整块白/黑矩形）；需要彩色或光泽字效时优先用纯色高对比字、SVG `<linearGradient>` 文字或预渲染 PNG。
2. **数字滚轮裁切毛刺**：做滚动计数器时，用定高容器 `overflow: hidden` + 整数像素步进 + `fontVariantNumeric: 'tabular-nums'`；避免在滚动数字上叠加 `mask-image` 与 `filter: blur()`，否则容易出现边缘撕裂或跳帧空白。
3. **字体回退错版**：显式加载所用字体（浏览器环境可用 `@font-face`，等待 `document.fonts.ready` 后再捕获画面），避免无头环境静默回退到系统默认字体导致字号与换行彻底走样。
4. **禁止在动画元素上使用 `willChange: 'transform'`**：在无头 Chromium + SwiftShader 批量渲染下，给高频运动的光标、巨型字母或旋转卡片加 `willChange: 'transform'`（或嵌套 `translate3d`）会触发 GPU 合成瓦片逐出，导致元素随机消失闪烁（实测极高频踩坑）。优先使用纯 2D `transform: translate(...) scale(...)` 或明确非零宽高的容器，不要加 `willChange`。
