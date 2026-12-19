'use strict';

/**
 * 打包便携版：node scripts/build.js
 * 产物：dist/AdPip-win32-x64/AdPip.exe
 */
const path = require('node:path');
const fs = require('node:fs');
const { packager } = require('@electron/packager');
const pkg = require('../package.json');

(async () => {
  const root = path.join(__dirname, '..');
  // 可选：node scripts/build.js --out <目录>（默认 dist）
  const outArgIdx = process.argv.indexOf('--out');
  const out = outArgIdx > -1 && process.argv[outArgIdx + 1]
    ? path.resolve(process.argv[outArgIdx + 1])
    : path.join(root, 'dist');

  const appPaths = await packager({
    dir: root,
    name: 'AdPip',
    appVersion: pkg.version,
    platform: 'win32',
    arch: 'x64',
    out,
    overwrite: true,
    asar: true,
    prune: false,
    icon: path.join(root, 'assets', 'icon.ico'),
    ignore: [
      /^\/dist($|\/)/,
      /^\/preview($|\/)/,
      /^\/scripts($|\/)/,
      /^\/node_modules($|\/)/,
      /^\/README\.md$/,
      /^\/install\.log$/
    ],
    win32metadata: {
      CompanyName: 'AdPip',
      FileDescription: '右下角广告伪装的画中画播放器',
      ProductName: 'AdPip 广告画中画',
      InternalName: 'AdPip',
      OriginalFilename: 'AdPip.exe'
    }
  });

  // 精简语言包（保留中英文）
  const localesDir = path.join(appPaths[0], 'locales');
  if (fs.existsSync(localesDir)) {
    const keepLocales = new Set(['zh-CN.pak', 'zh-TW.pak', 'en-US.pak', 'en-GB.pak']);
    for (const f of fs.readdirSync(localesDir)) {
      if (!keepLocales.has(f)) fs.rmSync(path.join(localesDir, f), { force: true });
    }
  }

  console.log('Packaged to:', appPaths.join(', '));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});