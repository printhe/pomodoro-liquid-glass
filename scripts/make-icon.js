// 用 Electron 自身把 build/icon.html 渲染成 512×512 PNG（应用图标）。
// 这样不需要 PIL / sharp / ImageMagick 之类的外部依赖。
// 用法：env -u ELECTRON_RUN_AS_NODE electron scripts/make-icon.js
'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '..');
const htmlPath = path.join(root, 'electron', 'build', 'icon.html');
const outPath = path.join(root, 'electron', 'build', 'icon.png');

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 512,
    height: 512,
    show: false,
    paintWhenInitiallyHidden: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: { offscreen: false, backgroundThrottling: false },
  });
  await win.loadFile(htmlPath);
  await new Promise((r) => setTimeout(r, 400));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  fs.writeFileSync(outPath, image.toPNG());
  console.log(`[icon] ${outPath} (${image.toPNG().length} bytes)`);
  app.exit(0);
});
