// 把 Electron 应用打成「绿色便携版」目录：不装安装器、双击即用。
// 做法：复制 electron 运行时 + 把 app 放进 resources/app，改 exe 名，附带 portable.flag。
// 用法：node scripts/package-portable.mjs [--name Pomodoro] [--keep-all-locales]
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const electronDir = path.join(root, 'electron');
const runtime = path.join(electronDir, 'node_modules', 'electron', 'dist');

const args = process.argv.slice(2);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const APP_NAME = argVal('--name', 'Pomodoro');
const keepAllLocales = args.includes('--keep-all-locales');

if (!fs.existsSync(runtime)) {
  console.error(`[pack] 找不到 Electron 运行时：${runtime}\n先执行 cd electron && npm install`);
  process.exit(1);
}

const outRoot = path.join(electronDir, 'dist');
const outDir = path.join(outRoot, `${APP_NAME}-Portable`);

// 1. 清空输出
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// 2. 复制运行时（排除默认 app、可选裁剪 locale）
const SKIP_FILES = new Set(['default_app.asar']);
const needLocales = new Set(['zh-CN.pak', 'zh-TW.pak', 'en-US.pak', 'en-GB.pak']);
let copied = 0;

function copyRuntime(src, dst, rel = '') {
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      if (rel === '' && entry.name === 'locales' && !keepAllLocales) {
        fs.mkdirSync(d, { recursive: true });
        for (const pak of fs.readdirSync(s)) {
          if (!needLocales.has(pak)) continue;
          fs.copyFileSync(path.join(s, pak), path.join(d, pak));
          copied++;
        }
        continue;
      }
      fs.mkdirSync(d, { recursive: true });
      copyRuntime(s, d, relPath);
    } else {
      if (SKIP_FILES.has(entry.name)) continue;
      fs.copyFileSync(s, d);
      copied++;
    }
  }
}

copyRuntime(runtime, outDir);

// 3. 放入应用代码
const appDir = path.join(outDir, 'resources', 'app');
fs.mkdirSync(appDir, { recursive: true });
for (const file of ['main.js', 'preload.js']) {
  fs.copyFileSync(path.join(electronDir, file), path.join(appDir, file));
}
fs.cpSync(path.join(electronDir, 'renderer'), path.join(appDir, 'renderer'), { recursive: true });

// 精简版 package.json（不要 devDependencies，避免运行时报缺依赖）
const pkg = JSON.parse(fs.readFileSync(path.join(electronDir, 'package.json'), 'utf8'));
fs.writeFileSync(
  path.join(appDir, 'package.json'),
  JSON.stringify(
    {
      name: pkg.name,
      version: pkg.version,
      description: pkg.description,
      main: 'main.js',
      private: true,
    },
    null,
    2
  ),
  'utf8'
);

// 4. 改 exe 名 + 便携标记
const exeSrc = path.join(outDir, 'electron.exe');
const exeDst = path.join(outDir, `${APP_NAME}.exe`);
if (fs.existsSync(exeSrc)) fs.renameSync(exeSrc, exeDst);

fs.writeFileSync(
  path.join(outDir, 'portable.flag'),
  '这个文件存在时，设置与语录缓存会写到同目录的 data\\ 下，不写入用户目录。\n',
  'utf8'
);

fs.writeFileSync(
  path.join(outDir, '使用说明.txt'),
  [
    `${APP_NAME} 便携版（Liquid Glass 番茄钟）`,
    '',
    '双击 ' + `${APP_NAME}.exe` + ' 直接运行，无需安装。',
    '整个文件夹可以随意拷贝到 U 盘 / 别的电脑（同架构 Windows 10 及以上）。',
    '',
    '数据位置：首次运行后在同目录生成 data\\ 文件夹（设置、语录缓存）。',
    '删除 data\\ 即可恢复默认设置。',
    '',
    '快捷键：空格 开始/暂停 · R 重置 · S 跳过 · 1/2/3 切阶段 · Esc 关设置',
    '',
    '命令行：',
    `  ${APP_NAME}.exe --screenshot out.png --theme dark`,
    `  ${APP_NAME}.exe --selftest selftest.txt`,
    '',
  ].join('\r\n'),
  'utf8'
);

// 5. 统计
function dirSize(p) {
  let total = 0;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    const fp = path.join(p, e.name);
    total += e.isDirectory() ? dirSize(fp) : fs.statSync(fp).size;
  }
  return total;
}
const bytes = dirSize(outDir);
console.log(`[pack] 输出目录: ${outDir}`);
console.log(`[pack] 文件数: ${copied + 6}，体积: ${(bytes / 1024 / 1024).toFixed(1)} MB`);
console.log(`[pack] 入口: ${exeDst}`);
