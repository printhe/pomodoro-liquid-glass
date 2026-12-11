# Pomodoro · Liquid Glass 番茄钟

一个 Electron 桌面番茄钟：25 分钟专注 / 5 分钟短休息 / 4 轮后 15 分钟长休息，每 5 分钟换一条中文激励语录。
界面按 Apple **Liquid Glass** 材质实现——玻璃面板会真实折射并透过底下的极光背景，边缘带色散高光。

<p align="center">
  <img src="docs/images/light.png" width="380" alt="浅色主题" />
  <img src="docs/images/dark.png" width="380" alt="深色主题" />
</p>

<p align="center">
  <img src="docs/images/progress.png" width="380" alt="进行中的进度环" />
  <img src="docs/images/settings.png" width="380" alt="设置面板" />
</p>

## 功能

- **计时**：专注 / 短休息 / 长休息三种阶段，轮数与各阶段时长都可自定义；支持开始、暂停、重置、跳过
- **语录**：在线源 [ZenQuotes](https://zenquotes.io) 每 5 分钟拉取一次，作为「在线可用性」信号与英文副展示；
  主展示始终是本地中文语录池（40 条），**网络不可用时自动回退、恢复后自动切回在线**；最近 12 条去重，带磁盘缓存与退避重试
- **外观**：浅色 / 深色 / 跟随系统
- **交互**：三颗红绿灯 + 自绘标题栏（拖动、双击最大化、Aero Snap 都由系统处理）；
  `Space` 开始/暂停、`R` 重置、`S` 跳过、`1/2/3` 切阶段、`Esc` 关设置
- **便携**：单文件 exe，双击即用，配置写在 exe 同级的 `data\` 里，可直接拷 U 盘

## 技术栈

- **Electron 33 + 原生 JS / CSS**：没有 React，也没有打包器，`renderer/` 直接跑
- 主进程负责窗口、主题、语录抓取（带超时与退避）与设置持久化，渲染进程只管画与交互
- 玻璃效果全部靠 CSS `backdrop-filter` + SVG 滤镜实现，不引入 WebGL / shader

## 快速开始

```bash
cd electron
npm install
npm start
```

国内网络安装 Electron 建议走镜像：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
```

> 若所在环境设置了 `ELECTRON_RUN_AS_NODE=1`，Electron 会被当成纯 Node 启动并报
> `Cannot read properties of undefined (reading 'handle')`，启动前清掉该变量即可。

## 便携版

在 Releases 页面下载 `Pomodoro-Portable-*.exe`：单文件、免安装，首次运行自解压到临时目录。

- 设置与语录缓存写在 **exe 同级的 `data\`**（靠 `PORTABLE_EXECUTABLE_DIR` 判定），不写用户目录
- exe 未做代码签名，Windows 可能提示 SmartScreen，点「更多信息 → 仍要运行」

自行打包：

```bash
cd electron
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
npm run portable          # 产物在 electron/dist-builder/
```

另有一个不依赖 electron-builder 的「绿色目录」方案：`node scripts/package-portable.mjs`。

## Liquid Glass 是怎么做的

细节在 [`electron/renderer/js/liquid.js`](electron/renderer/js/liquid.js)，思路参考
[rdev/liquid-glass-react](https://github.com/rdev/liquid-glass-react)（MIT），
但改为**像素空间圆角矩形 SDF** 计算折射场，因此任意尺寸/圆角都能复用同一套代码：

1. **位移图**：canvas 逐像素求圆角矩形有符号距离，沿法线向内编码位移，R 通道存 x、G/B 通道存 y
2. **折射**：位移图作为 SVG `feImage` 喂给 `feDisplacementMap`，作用在承载
   `backdrop-filter: blur() saturate()` 的 `.lg-warp` 层上
3. **色散**：同一张位移图喂三次 `feDisplacementMap`（scale 递减 0 / 5% / 10%），分 R/G/B 通道后 screen 混合，
   再用边缘掩膜只保留边缘色散，中心保持清晰
4. **高光**：`.lg-sheen` 用 inset 阴影 + 168° 白色渐变模拟左上光源与 1px 内描边
5. **内容层** 始终 `z-index: 2` 保持锐利——玻璃只弯折它背后的东西

两个实现细节值得注意：

- 极光背景是**静态**的。动态背景会让每块玻璃的 `backdrop-filter` 逐帧重算，实测帧率从 52 掉到 8
- 关闭态的面板必须 `display: none`：`opacity: 0` 的元素仍然参与命中测试，会吃掉所有点击

## 设计

界面不是凭感觉画的。设计规范按 Apple 流体的交互原则逐条落成可编码数值（盒模型表、字体阶梯、色彩 token、
阴影分层、控件五态、弹簧参数），见 [`docs/design-spec.md`](docs/design-spec.md)。

- 计时数字用 tabular cell（每字符固定宽度、冒号独立），跳秒时整行不抖动
- 动效用弹簧而非固定时长：半隐式欧拉积分，重定向只改目标值，因此随时可中断、不回跳

## 命令行

```bash
electron . --screenshot shot.png --theme dark --simulate 900
```

| 参数 | 说明 |
| --- | --- |
| `--screenshot <png>` | 截图后退出 |
| `--theme light\|dark\|system` | 强制主题 |
| `--size <WxH>` | 窗口尺寸（默认 440x700） |
| `--phase focus\|short\|long` | 强制阶段 |
| `--simulate <秒>` | 快进计时器，用来看进度弧 |
| `--sheet` | 启动即展开设置面板 |
| `--diag` | 打印渲染诊断（命中测试、玻璃数量、稳态 FPS） |
| `--selftest <txt>` | 窗口自检（可缩放/可最大化/还原是否精确）→ `RESULT: PASS/FAIL` |
| `--clicktest <txt>` | 用真实鼠标事件点一遍所有按钮 → `RESULT: PASS/FAIL` |

## 目录结构

```
├── electron/
│   ├── main.js              主进程：窗口 / 主题 / 语录抓取 / 设置 / 截图与自检
│   ├── preload.js           contextBridge 白名单
│   ├── build/               图标（icon.html 由 Electron 自己渲染成 icon.png）
│   └── renderer/
│       ├── index.html
│       ├── css/{base,glass}.css
│       └── js/{liquid,timer,quotes,app}.js
├── docs/                    设计规范与截图
├── scripts/                 打包 / 图标 / 启动脚本
└── package.json
```

## 第三方

| 库 | 用途 |
| --- | --- |
| [Electron](https://www.electronjs.org/) | 桌面运行时 |
| [liquid-glass-react](https://github.com/rdev/liquid-glass-react) | Liquid Glass 折射思路参考（MIT） |

## 许可

[MIT](LICENSE)
