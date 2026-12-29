#!/usr/bin/env node

// SPDX-License-Identifier: Apache-2.0
/**
 * 移动预览可运行性门禁（/mobile）。
 *
 * Flutter web 产物被拷进静态树的 `mobile/` 子目录，运行时挂在 `/mobile`。下面四件事缺任何一件，
 * 页面都会停在 Loading，**且服务端不报任何错**——只在浏览器里白屏，所以必须机器判定：
 *
 *   1. 挂载基路径：`flutter build web` 默认产出 `<base href="/">`，浏览器于是向根路径取
 *      `flutter_bootstrap.js`（而根路径回的是工作台 HTML）→ 构建必须带 `--base-href=/mobile/`。
 *   2. 自托管资源：默认从 gstatic CDN 取 CanvasKit 与字体，而本应用 CSP 是 `default-src 'self'`，
 *      CDN 请求会被拦 → 构建必须带 `--no-web-resources-cdn`（canvaskit/ 与字体随产物一起发）。
 *   3. 运行时 CSP：CanvasKit 是 WebAssembly，CSP 下编译 wasm 需要 `'wasm-unsafe-eval'`
 *      （`src/main.ts` 的 helmet 配置）；缺它时连 8 字节的最小 wasm 都编译不了。
 *   4. API 基址：`app_constants.dart` 的 `baseUrl` 默认 `http://localhost:3000/api/v1`，构建期须用
 *      `--dart-define=API_BASE_URL=/api/v1` 覆盖成同域相对路径。缺它时**任何部署出来的移动预览
 *      都在连访客自己的 localhost** → `ERR_CONNECTION_REFUSED`；引擎起得来、视图也建了，
 *      界面却永不渲染。
 *   5. 打包字体：Flutter web **会等 pubspec 里打包的字体加载完才跑 `main()`**，所以字体体积
 *      直接等于首帧时间（不是「渲染时才用」）。2026-09-25 实测：16.4MB 的 OTF 在线上那条
 *      ~430KB/s 链路上独占约 39 秒（首帧 61 秒里的大头）。这份中文字体**不能删**（CanvasKit
 *      的回退字体走 fonts.gstatic.com，大陆不可达 → 豆腐块），所以只能压体积，而压体积就要裁字形——
 *      于是这里守三件事：① 声明必须是 woff2；② 合计不超预算；③ **界面文案不得越出子集**
 *      （子集裁掉的字在断网环境下没有回退，直接豆腐，且服务端/类型检查/门禁之外看不出来）。
 *      子集口径与重生成：`scripts/subset-cjk-font.py`。
 *   6. 传输压缩：两份 nginx 配置（`nginx.conf` 与 `nginx.https.conf`）的 `gzip_types` 与
 *      `brotli_types` 必须一致，且都含 `application/wasm`——CanvasKit 引擎本体 5.4MB，gzip 后 2.1MB
 *      （brotli 再小约 12%），是字体子集化之后的最大单项。两者在 prod 是**替换**关系
 *      （overlay 拿 https 那份覆盖镜像里的同名 server 配置），差一边就等于没压。
 *      brotli 需要 web 基座是 Alpine 的 nginx 包（见 Dockerfile web 阶段）——官方 `nginx:alpine`
 *      装不上 Alpine 的 `nginx-mod-http-brotli`（动态模块要求 nginx 版本严格一致）。
 *
 * 第 1/2/4 项是构建参数，第 3 项是服务端响应头，第 5 项是字体资源，第 6 项是传输配置——都由这里守着，
 * 因为它们只在浏览器里现形。三次踩到，每次都是「服务端全绿、浏览器白屏」：先是基路径
 * （陌生人冷跑报告），再是 CSP（单容器实测），后是 API 基址（2026-09-24 用真浏览器定位：
 * 引擎起来了、界面不渲染、控制台 ERR_CONNECTION_REFUSED）。第 5/6 项是性能而非白屏，
 * 但它们和前面几条一样：**服务端毫无异常，只有真浏览器（或这些断言）看得见**。
 *
 * 零依赖（node:fs + node:path），接入：npm run check:mobile-preview
 *
 * **2026-12-29 空转封堵**：本门要的输入 —— CSP 文件、`pubspec.yaml`、字体子集覆盖清单、两份 nginx 配置、
 * 至少一条 `flutter build web` 构建命令 —— 缺任何一个即判红（此前是静默跳过那一组）；成功语只点名真正
 * 跑过的组，未构建的产物如实写成「未判」。理由见 handoff/checkall-coverage-20261229.md §3.3。
 */
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// `--root` lets the regression test drive a throwaway tree; the default stays this checkout.
// `--root` 供回归测试驱动一次性树；默认仍是本检出。
const rootAt = process.argv.indexOf('--root');
const ROOT = rootAt >= 0 && process.argv[rootAt + 1] ? resolve(process.argv[rootAt + 1]) : process.cwd();
/** 可能承载构建命令的位置（不含 docs：散文提及构建命令不算构建点，避免门禁误报）。 */
const SITES = ['scripts', 'deploy', '.github/workflows'];
const ROOT_FILES = ['Dockerfile', 'Dockerfile.single', 'Makefile'];
const SCAN_EXT = ['.sh', '.bash', '.yml', '.yaml', '.mjs', '.js', '.ts'];

const CMD_RE = /flutter build web/;
/** 构建参数：挂载基路径、自托管 web 资源、API 基址覆盖。 */
const FLAGS = ['--base-href=/mobile/', '--no-web-resources-cdn', '--dart-define=API_BASE_URL='];
/** 已构建产物：存在则顺带校验（CI 在 flutter build 之后跑时命中）。 */
const ARTIFACT = 'Front-Flutter/build/web/index.html';
const ARTIFACT_BOOTSTRAP = 'Front-Flutter/build/web/flutter_bootstrap.js';
/** 编译产物：用来查 API 基址是否被编成了 localhost 默认值。 */
const ARTIFACT_BUNDLE = 'Front-Flutter/build/web/main.dart.js';
/** 未传 --dart-define 时被编进产物的默认 API 基址（`app_constants.dart`）。 */
const API_DEFAULT_MARKER = 'http://localhost:3000/api/v1';
/** 运行时 CSP：wasm 编译许可（helmet 配置所在文件）。 */
const CSP_FILE = 'Server-NestJS/src/main.ts';
const CSP_MARKER = "'wasm-unsafe-eval'";
/** 打包字体声明处（`fonts:` 段），及其体积预算。 */
const PUBSPEC = 'Front-Flutter/pubspec.yaml';
/**
 * 2026-09-26 实测量级：GB2312 子集 1.8MiB。
 * 余量给足，但这道线挡得住两种回退：换回全字形（11.4MiB）、或把 layout features 放回 `*`（3.2MiB）。
 */
const FONT_BUDGET_BYTES = 3 * 1024 * 1024;
/** 子集覆盖清单（由 scripts/subset-cjk-font.py 生成）。 */
const FONT_COVERAGE = 'Front-Flutter/assets/fonts/NotoSansSC-Regular.coverage.txt';
/** 界面文案所在目录：其中的非 ASCII 字符必须全部落在子集内，否则界面会出现豆腐块。 */
const UI_DIR = 'Front-Flutter/lib';
/**
 * 两份 nginx 配置必须有一致的 gzip 设置。prod overlay 拿 `nginx.https.conf` **替换**
 * `/etc/nginx/conf.d/default.conf`，所以写在其中一份里的压缩设置在另一份不生效——
 * 2026-09-25 就是这么丢的：`nginx.conf` 有 gzip、`nginx.https.conf` 没有，线上前端产物一直明文传输。
 */
const NGINX_CONFS = ['nginx.conf', 'nginx.https.conf'];
/** 必须被压缩的类型：CanvasKit 引擎本体是 5.4MB 的 wasm，gzip 后 2.1MB，是当前最大单项。 */
const GZIP_REQUIRED_TYPES = ['application/wasm'];

/** 本文件自身的注释与正则字面量含同样的字面量，不参与判定。 */
const SELF = 'scripts/check-mobile-preview.mjs';

const problems = [];
/** Build commands actually seen. Zero means the scan points moved, not that every command is correct. */
/** 实际见到的构建命令条数。为 0 说明扫描点挪走了，不是「每条命令都合规」。 */
let buildSites = 0;
/** Inputs each check group actually read, so the success line names only what ran. */
/** 各组真正读到的输入，使成功语只声称跑过的东西。 */
const ran = [];

async function scanFile(path) {
  if (path === SELF) return;
  // A test file's fixture strings are not build sites; the command literal appears there only as
  // assertion text. Skipping test files keeps the scan about deployments, not about test data.
  // 测试文件里的 fixture 字符串不是构建点 —— 命令字面量在那里只是断言文本。跳过测试文件，
  // 使扫描面仍是「部署处」，而不是测试数据。
  if (/\.test\.[cm]?js$/.test(path)) return;
  const isShell = /\.(sh|bash)$/.test(path);
  const text = await readFile(join(ROOT, path), 'utf8');
  text.split('\n').forEach((line, i) => {
    if (!CMD_RE.test(line)) return;
    if (line.trim().startsWith('#')) return;
    buildSites += 1;
    const missing = FLAGS.filter((flag) => !line.includes(flag));
    if (missing.length > 0) {
      problems.push(`${path}:${i + 1} 构建命令缺少 ${missing.join(' ')}\n    ${line.trim()}`);
    }
    // Git Bash 会把形如 `--base-href=/mobile/` 里以 / 开头的值改写成 Windows 路径，
    // flutter 于是报「should start and end with /」且不产出（2026-09-22 实测）。
    // 故 shell 脚本里必须禁用该转换，否则本机构建静默失败、镜像里没有可用产物。
    if (isShell && !line.includes('MSYS_NO_PATHCONV')) {
      problems.push(
        `${path}:${i + 1} 需加 MSYS_NO_PATHCONV=1（Git Bash 会改写 --base-href 的值，导致构建静默失败）\n    ${line.trim()}`,
      );
    }
  });
}

async function walk(rel) {
  let entries;
  try {
    entries = await readdir(join(ROOT, rel), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const child = `${rel}/${entry.name}`;
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    if (entry.isDirectory()) await walk(child);
    else if (SCAN_EXT.some((ext) => entry.name.endsWith(ext))) await scanFile(child);
  }
}

for (const site of SITES) await walk(site);
for (const file of ROOT_FILES) {
  try {
    await stat(join(ROOT, file));
    await scanFile(file);
  } catch {
    /* 该文件不存在则跳过 */
  }
}

// Zero build commands means the lines moved out of the scan roots — not that every command passed.
// A green line here would then claim a build-flag check that read nothing.
// 零条构建命令 = 那些行挪出了扫描根，而不是「每条命令都合规」。此时画绿等于声称检查过构建参数，实际一条没读。
if (buildSites === 0) {
  problems.push(
    `在 ${SITES.join(' / ')} 与 ${ROOT_FILES.join(' / ')} 里没有找到任何 \`flutter build web\` 构建命令 ——` +
      `扫描点可能已挪走（见 check-mobile-preview.mjs 的 SITES），本门本次没有判过构建参数`,
  );
}
ran.push(`构建参数（${buildSites} 条命令）`);

// 运行时 CSP：helmet 必须放行 wasm 编译，否则 CanvasKit 永远起不来。
// 文件缺失是红：它一直在树里，缺席说明检查点挪了，而不是「没有这条约束」。
if (!existsSync(join(ROOT, CSP_FILE))) {
  problems.push(`${CSP_FILE} 不存在 —— CSP 检查的落点没了（文件改名或裁剪检出？），本门不能当它通过`);
} else {
  const mainTs = await readFile(join(ROOT, CSP_FILE), 'utf8');
  if (!mainTs.includes(CSP_MARKER)) {
    problems.push(
      `${CSP_FILE} 的 CSP 未授予 ${CSP_MARKER}——CanvasKit 是 WebAssembly，被拦则 /mobile 白屏`,
    );
  }
  ran.push(`CSP（${CSP_FILE}）`);
}

// 产物校验：构建过 Flutter web 时才判定，避免本地未构建时误红。
// 但「构建过」= index.html 在；若它在而 bootstrap / bundle 缺，那是产物残缺，是红、不是跳过。
const artifactBuilt = existsSync(join(ROOT, ARTIFACT));
if (artifactBuilt) {
  const html = await readFile(join(ROOT, ARTIFACT), 'utf8');
  if (!html.includes('base href="/mobile/"')) {
    const found = html.match(/<base href="([^"]*)">/)?.[1] ?? '（无 base 标签）';
    problems.push(
      `${ARTIFACT} 的 base href 为 ${found}，应为 /mobile/\n` +
        `    该产物被挂到 /mobile，需重新构建：cd Front-Flutter && flutter build web --base-href=/mobile/ --no-web-resources-cdn`,
    );
  }
  if (!existsSync(join(ROOT, ARTIFACT_BOOTSTRAP))) {
    problems.push(`${ARTIFACT} 存在而 ${ARTIFACT_BOOTSTRAP} 缺失 —— 产物残缺，自托管 CanvasKit 无从确认`);
  } else {
    const bootstrap = await readFile(join(ROOT, ARTIFACT_BOOTSTRAP), 'utf8');
    if (!bootstrap.includes('"useLocalCanvasKit":true')) {
      problems.push(
        `${ARTIFACT_BOOTSTRAP} 未自托管 CanvasKit（缺 useLocalCanvasKit）——` +
          `该产物仍会去 gstatic 取，被 CSP 拦后白屏；请带 --no-web-resources-cdn 重新构建`,
      );
    }
  }
  // API 基址：默认值若被编进产物，说明构建没传 --dart-define=API_BASE_URL=。
  // 「构建命令」检查挡不住这条路径——deploy.sh 在产物已存在时**直接用预构建产物**
  // （ECS 上那份就是这样从 Aug 14 一路用到 2026-09-24 的），故必须查产物本身。
  if (!existsSync(join(ROOT, ARTIFACT_BUNDLE))) {
    problems.push(`${ARTIFACT} 存在而 ${ARTIFACT_BUNDLE} 缺失 —— 产物残缺，API 基址无从确认`);
  } else {
    const bundle = await readFile(join(ROOT, ARTIFACT_BUNDLE), 'utf8');
    if (bundle.includes(API_DEFAULT_MARKER)) {
      problems.push(
        `${ARTIFACT_BUNDLE} 编进了 API 默认基址 ${API_DEFAULT_MARKER}——` +
          `构建缺 --dart-define=API_BASE_URL=/api/v1，部署后每个访客的浏览器都会去连自己的 localhost\n` +
          `    请带该参数重新构建：cd Front-Flutter && flutter build web --base-href=/mobile/ --no-web-resources-cdn --dart-define=API_BASE_URL=/api/v1`,
      );
    }
  }
  ran.push('产物（已构建）');
}

// 打包字体：Flutter web 会等它加载完才跑 main()，故体积直接等于首帧时间。
// 查声明处而非产物，这样未构建时也能判定（CI 不必先 flutter build）。
// pubspec / 覆盖清单 / 界面源码目录缺失都是红：这三样一直在树里，缺席说明「字体这一组」根本没被判过，
// 而成功语若仍写「盖住界面文案」，就是一条没读任何字体文件的绿灯。
if (!existsSync(join(ROOT, PUBSPEC))) {
  problems.push(`${PUBSPEC} 不存在 —— 打包字体的声明处没了，字体这一组本次没有判过`);
}
if (!existsSync(join(ROOT, FONT_COVERAGE))) {
  problems.push(`${FONT_COVERAGE} 不存在 —— 子集覆盖清单缺失，界面文案是否越出子集无从判定`);
}
if (existsSync(join(ROOT, PUBSPEC)) && existsSync(join(ROOT, FONT_COVERAGE))) {
  const pubspec = await readFile(join(ROOT, PUBSPEC), 'utf8');
  const fontAssets = [...pubspec.matchAll(/^\s*-\s*asset:\s*(\S+)\s*$/gm)].map((m) => m[1]);
  let total = 0;
  for (const asset of fontAssets) {
    const rel = `Front-Flutter/${asset}`;
    try {
      total += (await stat(join(ROOT, rel))).size;
    } catch {
      problems.push(`${PUBSPEC} 声明的字体资源不存在：${rel}`);
      continue;
    }
    if (!asset.endsWith('.woff2')) {
      problems.push(
        `${PUBSPEC} 声明的字体 ${asset} 不是 woff2——Flutter web 会等打包字体加载完才跑 main()，\n` +
          `    字体体积直接计入首帧（2026-09-25 实测：16.4MB 的 OTF 独占约 39 秒）。转换：\n` +
          `    pip install fonttools brotli && python -m fontTools.ttLib.woff2 compress -o <name>.woff2 <name>.otf`,
      );
    }
  }
  if (total > FONT_BUDGET_BYTES) {
    problems.push(
      `打包字体合计 ${(total / 1024 / 1024).toFixed(1)}MB，超出预算 ` +
        `${FONT_BUDGET_BYTES / 1024 / 1024}MB——Flutter web 等它加载完才跑 main()，这直接等于首帧时间\n` +
        `    子集口径与重生成方式见 scripts/subset-cjk-font.py`,
    );
  }

  // 界面文案必须落在子集内。子集裁掉的字在断网（大陆）环境下没有回退可用，直接显示豆腐块——
  // 服务端、类型检查、截图之外的任何检查都看不出这件事，只有这条断言能发现。
  const coverageRaw = await readFile(join(ROOT, FONT_COVERAGE), 'utf8');
  const covLines = coverageRaw.split('\n');
  const covered = new Set(covLines.slice(2).join(''));
  const covBytes = Number(covLines[1]);
  if (covBytes !== total) {
    problems.push(
      `${FONT_COVERAGE} 记录的字体字节数 ${covBytes} 与声明的字体（${total}）不一致——` +
        `字体换了但没重跑 scripts/subset-cjk-font.py`,
    );
  }
  const uiChars = new Set();
  const collect = async (rel) => {
    let entries;
    try {
      entries = await readdir(join(ROOT, rel), { withFileTypes: true });
    } catch {
      return false;
    }
    for (const e of entries) {
      const child = `${rel}/${e.name}`;
      if (e.isDirectory()) await collect(child);
      else if (e.name.endsWith('.dart')) {
        for (const ch of await readFile(join(ROOT, child), 'utf8')) {
          if (ch.codePointAt(0) > 127) uiChars.add(ch);
        }
      }
    }
    return true;
  };
  if (!(await collect(UI_DIR))) {
    problems.push(`${UI_DIR} 不可读 —— 界面文案这一组本次没有判过`);
  }
  const missing = [...uiChars].filter((ch) => !covered.has(ch));
  if (missing.length > 0) {
    problems.push(
      `${UI_DIR} 里有 ${missing.length} 个字符不在字体子集内，这些字在界面上会显示为豆腐块：${missing.join('')}\n` +
        `    重跑：python scripts/subset-cjk-font.py --source <全字形源字体>`,
    );
  }
  ran.push('打包字体 + 界面文案子集');
}

// 两份 nginx 配置的压缩设置必须一致（一份替换另一份，缺一边就等于没压）
// gzip 与 brotli 都查：两者是同一条不变式的两个实例，任一处漂移都只在对应环境才暴露。
// 任一份配置缺失即红：缺的那份无从比对，而「另一份在 prod 里替换它」正是本组要守的形态。
const missingConfs = NGINX_CONFS.filter((file) => !existsSync(join(ROOT, file)));
for (const file of missingConfs) {
  problems.push(`${file} 不存在 —— 两份 nginx 配置的压缩对账缺一侧，本次无法判定`);
}
{
  const parseTypes = (text, name) => {
    const m = text.match(new RegExp(`^\\s*${name}\\s+([^;]+);`, 'm'));
    return m ? new Set(m[1].trim().split(/\s+/)) : null;
  };
  const checks = [
    { key: 'gzip_types', required: GZIP_REQUIRED_TYPES, hint: 'CanvasKit 的 wasm 有 5.4MB，不压就白等约 8 秒' },
    { key: 'brotli_types', required: GZIP_REQUIRED_TYPES, hint: 'brotli 比 gzip 再小约 12%，是当前唯一的省法' },
  ];
  for (const { key, required, hint } of checks) {
    const seen = [];
    for (const file of NGINX_CONFS) {
      if (missingConfs.includes(file)) continue;
      const text = await readFile(join(ROOT, file), 'utf8');
      const set = parseTypes(text, key);
      if (set === null) {
        problems.push(`${file} 没有 ${key}——另一份配置在 prod 里是替换关系，缺一边就等于不压缩`);
        continue;
      }
      const missing = required.filter((t) => !set.has(t));
      if (missing.length > 0) {
        problems.push(`${file} 的 ${key} 缺 ${missing.join(' ')}——${hint}`);
      }
      seen.push(set);
    }
    if (seen.length === 2) {
      const [a, b] = seen;
      const diff = [...a].filter((t) => !b.has(t)).concat([...b].filter((t) => !a.has(t)));
      if (diff.length > 0) {
        problems.push(
          `${NGINX_CONFS.join(' 与 ')} 的 ${key} 不一致（${diff.join(' ')}）——` +
            `两者是替换关系，差异只在对应环境下才暴露`,
        );
      }
    }
  }
  if (missingConfs.length === 0) ran.push('nginx 压缩（gzip + brotli）');
}

if (problems.length > 0) {
  console.error('✗ 移动预览门禁未通过：\n');
  for (const p of problems) console.error(`  ${p}`);
  console.error('\n说明：前四项缺一都会让 /mobile 停在 Loading，且服务端不报错——只在浏览器里白屏；');
  console.error('第五项（打包字体）不白屏，但直接等于首帧时间。');
  process.exit(1);
}

// The success line names only the groups that actually ran; an unbuilt artifact is stated as not
// judged rather than folded into the pass.
// 成功语只点名真正跑过的组；未构建的产物如实写成「未判」，不并进通过里。
const skipped = artifactBuilt ? '' : `；产物未构建，产物校验未判 / artifact not built, its checks did not run`;
console.log(
  `✓ 移动预览门禁通过：${ran.join(' + ')}${skipped}`,
);
