# 标志资产

- 客户端 [Logo](../packages/ui/components/src/logo/logo.tsx) 使用透明背景的经典气泡。单独使用旧版 Y 形标志时，白底和其他浅色底用 [黑色标志](assets/svg/yonder-mark-black.svg)，深色底用 [反白标志](assets/svg/yonder-mark-white.svg)。两个 SVG 的标志外都透明，几何源文件为 `src/yonder-mark.js`。
- 应用图标和经典 Bot 头像共用[对话轮廓和第 1 号脸](../packages/ui/chat-model/src/avatar.ts)。眼睛保留 12° 倾角。轮廓已补偿左下角的视觉重量，按 64 × 64 画布居中放置，避免再次按外接矩形对齐。
- [桌面图标](assets/png/yonder-app-icon-1024.png)使用白色圆角底板，板外透明。[系统裁切素材](assets/png/yonder-tile-ink-1024.png)使用不透明白底，供系统裁切。气泡宽度占可见白色底板的 61%，Android 自适应图标按 72 dp 可视区计算。经典 Bot 在界面中直接使用透明外轮廓，深色主题反白，用户选择的照片保持原样。

在客户端仓库根目录安装工作区依赖后，运行 `node brand/scripts/build.mjs` 重建品牌、Web、小程序和原生应用图标。生成脚本使用仓库的 Tauri CLI、Playwright 和 Chrome（或 Playwright 浏览器）。[预览标志和应用图标](assets/preview.html)。

更换经典 Bot 头像时，另运行 `node brand/scripts/classic-bot.mjs` 生成透明 PNG。文件名含内容摘要，更新客户端引用和各端通知对经典头像的识别时保留旧摘要，已选择经典头像的用户无需重新上传。
