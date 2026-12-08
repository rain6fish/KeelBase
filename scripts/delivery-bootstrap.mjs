#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * Delivery bootstrap — the preparation a delivery baseline needs, as one entry point.
 *
 * `scripts/delivery-baseline.sh` is a real one-command verification step, but only from a prepared
 * state: three pinned checkouts, `npm run prereqs`, and a machine that already has Git Bash, node,
 * JDK 25, Maven with a warm `~/.m2`, Docker with its images, a Flutter SDK and network access. The
 * 2026-12-04 tip run measured that preparation at 18 s (three clones) + 53 s (`prereqs`) on a machine
 * carrying all of it (`handoff/delivery-baseline-tip-1204.md` §2 and §5). None of it was inside the
 * command. This script is that preparation, with each missing item reported as the command that fixes
 * it.
 *
 * What it does, in order:
 *   1. reads its arguments and resolves the step list (default: checks,e2e,rehearsal,audit; `ci` only
 *      when named, because it reads a workflow run that must already exist at the pinned commit);
 *   2. checks the environment against what the SELECTED steps need — a check that no selected step
 *      reads is reported as skipped, not red;
 *   3. clones the three repositories at their pins (or verifies checkouts already in `--dir`);
 *   4. runs `npm run prereqs` in the KeelBase checkout;
 *   5. calls `scripts/delivery-baseline.sh` from that checkout with the same step list and the
 *      evidence directory, and returns its exit code.
 *
 * `--check-only` stops after steps 1–3 and reports: that is the reading a person takes on a fresh
 * machine before trusting anything else.
 *
 * Exit codes match `delivery-baseline.sh`: 0 = everything the selected steps need is present; 1 = at
 * least one requirement is missing or a step failed; 2 = nothing failed but something could not be
 * verified (offline, an image that will be pulled at build time); 64 = a usage error.
 *
 * 交付引导 —— 基线所需的前置，收成一个入口。
 *
 * `scripts/delivery-baseline.sh` 确实是「一条命令的验证步」，但只在**准备好了的状态**下成立：三个钉住的
 * 检出、`npm run prereqs`，以及一台已经装好 Git Bash、node、JDK 25、Maven 与热 `~/.m2`、Docker 与其镜像、
 * Flutter SDK 和可用网络的机器。2026-12-04 尖端实测把这份准备量成「三个克隆 18 秒 + `prereqs` 53 秒」，
 * 而这台机器早已带着上面全部东西（`handoff/delivery-baseline-tip-1204.md` §2 与 §5）——这些没有一样在
 * 命令里。本脚本就是那份准备，缺哪一项就给修它的那条命令。
 *
 * 依次做的事：
 *   1. 解析参数并定下步骤集（默认 checks,e2e,rehearsal,audit；`ci` 只在点名时选中，因为它读的是一次必须
 *      已存在于钉住提交上的 workflow run）；
 *   2. 按**选中的步骤**检查环境 —— 没有任何选中步骤读的检查记为「跳过」，不判红；
 *   3. 三个仓按钉住的提交克隆（`--dir` 里已有则核对）；
 *   4. 在 KeelBase 检出里跑 `npm run prereqs`；
 *   5. 用同一份步骤集与证据目录调用那份检出里的 `scripts/delivery-baseline.sh`，并返回它的退出码。
 *
 * `--check-only` 停在第 1–3 步并出读数：这就是在新机器上、信任任何别的东西之前先取的那份读数。
 *
 * 退出码与 `delivery-baseline.sh` 一致：0 = 选中步骤所需的一切都在；1 = 至少一项缺失或某步失败；
 * 2 = 没有不成立、但有东西核验不了（离线、镜像留待构建时拉取）；64 = 用法错误。
 *
 * Usage / 用法:
 *
 *   # From an empty machine: clone, pin, prereqs, then the four-step baseline.
 *   # 从空机器出发：克隆、钉住、prereqs，再跑四步基线。
 *   node scripts/delivery-bootstrap.mjs --dir D:/work/delivery \
 *     --keelbase-sha <sha> --java-sha <sha> --vuepro-sha <sha>
 *
 *   # From prepared checkouts: pass the directory that already holds the three, at their pins.
 *   # 从已备好的检出出发：把已经放着这三个仓、且停在钉住提交上的目录交给它。
 *   node scripts/delivery-bootstrap.mjs --dir D:/work/delivery --check-only \
 *     --keelbase-sha <sha> --java-sha <sha> --vuepro-sha <sha>
 *
 *   # An unpushed local tip cannot be cloned from GitHub: pass the local path as the source.
 *   # 未推送的本地尖端不能从 GitHub 克隆：把本地路径当作来源传进来。
 *   node scripts/delivery-bootstrap.mjs --dir D:/work/delivery \
 *     --keelbase-src D:/Rain6fish/KeelBase --keelbase-sha <sha> ...
 *
 * Options / 参数:
 *
 *   --dir DIR              where the three checkouts live (required; created if absent)
 *                          三个检出所在的目录（必填；不存在则创建）
 *   --keelbase-src SRC     source URL or local path (default: https://github.com/rain6fish/KeelBase.git)
 *   --java-src SRC         source URL or local path (default: https://github.com/rain6fish/KeelBase4J.git)
 *   --vuepro-src SRC       source URL or local path (default: https://github.com/rain6fish/KeelBase-Vue-Pro.git)
 *   --keelbase-sha SHA     the commit to detach to (required unless --check-only)
 *   --java-sha SHA         the commit to detach to
 *   --vuepro-sha SHA       the commit to detach to
 *   --steps LIST           comma list of ci,checks,e2e,rehearsal,audit, or all (= checks,e2e,rehearsal,audit;
 *                          `ci` must be named explicitly)
 *   --evidence DIR         where the baseline writes its evidence (default: <dir>/evidence-<UTC stamp>)
 *   --check-only           environment and checkout checks only; clone nothing, run nothing
 *   --dry-run              print the resolved plan and exit 0 without probing anything
 *   -h, --help             this text
 *
 * Run / 运行: node scripts/delivery-bootstrap.mjs --help
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const STEP_ORDER = ['ci', 'checks', 'e2e', 'rehearsal', 'audit'];
/** `all` deliberately excludes `ci` here: a CI reading needs a run at a pushed commit. */
export const ALL_STEPS = ['checks', 'e2e', 'rehearsal', 'audit'];
export const DEFAULT_STEPS = ALL_STEPS;

export const REPOS = [
  { id: 'KeelBase', dir: 'KeelBase', srcFlag: 'keelbaseSrc', shaFlag: 'keelbaseSha', srcCli: '--keelbase-src', shaCli: '--keelbase-sha', defaultSrc: 'https://github.com/rain6fish/KeelBase.git' },
  { id: 'KeelBase4J', dir: 'KeelBase4J', srcFlag: 'javaSrc', shaFlag: 'javaSha', srcCli: '--java-src', shaCli: '--java-sha', defaultSrc: 'https://github.com/rain6fish/KeelBase4J.git' },
  { id: 'KeelBase-Vue-Pro', dir: 'KeelBase-Vue-Pro', srcFlag: 'vueproSrc', shaFlag: 'vueproSha', srcCli: '--vuepro-src', shaCli: '--vuepro-sha', defaultSrc: 'https://github.com/rain6fish/KeelBase-Vue-Pro.git' },
];

/** Base images the selected steps name, not a wish list: rehearsal builds from node:22-alpine
 * (`Dockerfile.single`), audit starts pgvector/pgvector:pg17 and redis:7-alpine
 * (`delivery-baseline.sh` audit step). */
export const STEP_IMAGES = {
  rehearsal: ['node:22-alpine'],
  audit: ['pgvector/pgvector:pg17', 'redis:7-alpine'],
};

function suggest(flag) {
  const name = String(flag || '').replace(/^-+/, '');
  if (name.length < 2) return [];
  return ['dir', ...REPOS.flatMap((r) => [r.srcCli, r.shaCli]), '--steps', '--evidence', '--check-only', '--dry-run', '--help'].filter(
    (candidate) => candidate.replace(/^-+/, '').startsWith(name),
  );
}

const VALUE_FLAGS = new Map([
  ['--dir', 'dir'],
  ['--keelbase-src', 'keelbaseSrc'],
  ['--java-src', 'javaSrc'],
  ['--vuepro-src', 'vueproSrc'],
  ['--keelbase-sha', 'keelbaseSha'],
  ['--java-sha', 'javaSha'],
  ['--vuepro-sha', 'vueproSha'],
  ['--steps', 'steps'],
  ['--evidence', 'evidence'],
]);
const BOOLEAN_FLAGS = new Map([
  ['--check-only', 'checkOnly'],
  ['--dry-run', 'dryRun'],
  ['-h', 'help'],
  ['--help', 'help'],
]);

/**
 * Parse argv. Pure: no I/O, so a test can pin every branch.
 *
 * Returns `{ ok, errors, opts }`. `opts.steps` is left as the raw string; `resolveSteps` turns it into
 * a list. An unknown flag is an error that names the closest known flags — a typo must not silently
 * turn into a default run.
 *
 * 解析 argv。纯函数：无 I/O，每个分支都能被测试钉住。
 *
 * 返回 `{ ok, errors, opts }`。`opts.steps` 保留原始字符串，由 `resolveSteps` 变成列表。未知参数是一个
 * 错误，并列出最接近的已知参数 —— 拼错不能悄悄退化成一次默认运行。
 */
export function parseArgs(argv) {
  const opts = {
    dir: '',
    keelbaseSrc: REPOS[0].defaultSrc,
    javaSrc: REPOS[1].defaultSrc,
    vueproSrc: REPOS[2].defaultSrc,
    keelbaseSha: '',
    javaSha: '',
    vueproSha: '',
    steps: DEFAULT_STEPS.join(','),
    evidence: '',
    checkOnly: false,
    dryRun: false,
    help: false,
  };
  const errors = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (VALUE_FLAGS.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        errors.push(`${arg} needs a value`);
        continue;
      }
      opts[VALUE_FLAGS.get(arg)] = value;
      i += 1;
      continue;
    }
    if (BOOLEAN_FLAGS.has(arg)) {
      opts[BOOLEAN_FLAGS.get(arg)] = true;
      continue;
    }
    const near = suggest(arg);
    errors.push(`unknown argument: ${arg}${near.length ? ` (did you mean ${near.join(' or ')}?)` : ''}`);
  }
  if (!opts.help) {
    if (!opts.dir) errors.push('--dir is required (the directory that holds, or will hold, the three checkouts)');
    if (!opts.checkOnly) {
      for (const repo of REPOS) {
        if (!opts[repo.shaFlag]) errors.push(`${repo.shaCli} is required: pinning to a moving tip is not a reading`);
      }
    }
  }
  return { ok: errors.length === 0, errors, opts };
}

/**
 * Resolve `--steps` into an ordered, de-duplicated list. `all` means the four non-CI steps: a CI
 * reading needs a workflow run that already exists at the pinned commit, so it is never implied.
 * An unknown name or an empty selection is a usage error, not a quiet empty run.
 *
 * 把 `--steps` 解析成有序、去重的列表。`all` 指四个**不含 CI** 的步骤：CI 读数需要钉住提交上已存在的
 * workflow run，故从不隐含。未知名字或空选择是用法错误，不是一次安静的空跑。
 */
export function resolveSteps(raw) {
  const seen = new Set();
  for (const token of String(raw).split(',').map((s) => s.trim()).filter(Boolean)) {
    if (token === 'all') {
      ALL_STEPS.forEach((s) => seen.add(s));
    } else if (STEP_ORDER.includes(token)) {
      seen.add(token);
    } else {
      return { ok: false, error: `unknown step: ${token} (expected ${STEP_ORDER.join(',')} or all)` };
    }
  }
  const steps = STEP_ORDER.filter((s) => seen.has(s));
  if (steps.length === 0) return { ok: false, error: `--steps selected no step (expected ${STEP_ORDER.join(',')} or all)` };
  return { ok: true, steps };
}

/**
 * The environment rules. Each rule declares which steps read it (`needs`; `'any'` = every run) and
 * judges one observation. Judgement is pure, so a test feeds fabricated observations instead of
 * poking the machine.
 *
 * Rules and thresholds come from existing sources, not invention:
 *   · node >= 22                     Server-NestJS/package.json → engines; recipe §0
 *   · git-bash on Windows            the script is bash; PowerShell's `bash` here is the WSL forwarder
 *                                    (2026-12-02 attempt0)
 *   · JDK 25 for audit               KeelBase-Vue-Pro/scripts/jdk25.sh, which the audit step uses for
 *                                    BOTH the Maven build and the host run
 *   · Maven + warm ~/.m2 for audit   delivery-baseline.sh audit step; 4.5 GB / 2:10 build at tip-1204
 *   · Docker daemon + images         the same step's PG/Redis and Dockerfile.single's base image
 *   · Flutter for rehearsal          docker-single builds the web bundle on the host first
 *   · network for e2e/prereqs        delivery-baseline.sh probes registry.npmjs.org; offline ⇒
 *                                    e2e UNVERIFIED, never red
 *
 * 环境规则。每条规则声明哪些步骤会读它（`needs`；`'any'` 表示每次运行都读），并对一份观测下判。判定是
 * 纯的，测试喂伪造的观测即可，不必真的去戳机器。
 *
 * 规则与阈值都来自既有出处，不是发明的（逐条见上）。
 */
export const RULES = [
  {
    id: 'git',
    needs: 'any',
    evaluate(obs) {
      if (!obs.git) return { state: 'fail', detail: 'git not found', fix: 'install git and put it on PATH' };
      return { state: 'pass', detail: obs.git };
    },
  },
  {
    id: 'node',
    needs: 'any',
    evaluate(obs) {
      if (!obs.node) return { state: 'fail', detail: 'node not found', fix: 'install node >= 22 (Server-NestJS engines)' };
      const major = Number(String(obs.node).replace(/^v/, '').split('.')[0]);
      if (!Number.isFinite(major) || major < 22) {
        return { state: 'fail', detail: `node ${obs.node}`, fix: 'install node >= 22 (Server-NestJS engines; the recipe reads on node 24)' };
      }
      return { state: 'pass', detail: `node ${obs.node}` };
    },
  },
  {
    id: 'npm',
    needs: 'any',
    evaluate(obs) {
      if (!obs.npm) return { state: 'fail', detail: 'npm not found', fix: 'npm ships with node; reinstall node >= 22' };
      return { state: 'pass', detail: `npm ${obs.npm}` };
    },
  },
  {
    id: 'network',
    needs: 'any',
    // Warn, not fail: the baseline itself records an offline e2e as UNVERIFIED rather than red, so
    // this machine state changes the reading, not its verdict.
    // 记警告、不判红：基线自己把离线的 e2e 记为未核验而不是红，所以这是读数会变，不是判决。
    evaluate(obs) {
      if (obs.network === true) return { state: 'pass', detail: 'registry.npmjs.org reachable' };
      if (obs.network === false) {
        return {
          state: 'warn',
          detail: 'registry.npmjs.org unreachable',
          fix: 'restore egress (proxy/VPN); offline, cloning and prereqs fail and e2e is recorded UNVERIFIED',
        };
      }
      return { state: 'warn', detail: 'network probe inconclusive', fix: 'curl -sI https://registry.npmjs.org/ by hand' };
    },
  },
  {
    id: 'git-bash',
    needs: 'any',
    evaluate(obs) {
      if (obs.platform !== 'win32') return { state: 'pass', detail: `platform ${obs.platform}; bash ${obs.bashKind || 'present'}` };
      if (!obs.bashKind) return { state: 'fail', detail: 'no bash on PATH', fix: 'install Git for Windows and run from Git Bash' };
      if (!/^(MINGW|MSYS|CYGWIN)/.test(obs.bashKind)) {
        return {
          state: 'fail',
          detail: `bash resolves to ${obs.bashKind}, not Git Bash`,
          fix: 'run from Git Bash (Windows PowerShell\'s `bash` can be the WSL forwarder — the 2026-12-02 attempt0 case)',
        };
      }
      return { state: 'pass', detail: obs.bashKind };
    },
  },
  {
    id: 'docker',
    needs: ['rehearsal', 'audit'],
    evaluate(obs) {
      if (!obs.docker) return { state: 'fail', detail: 'docker daemon unreachable', fix: 'start Docker Desktop and wait until `docker info` succeeds' };
      return { state: 'pass', detail: `docker server v${obs.docker}` };
    },
  },
  {
    id: 'docker-images',
    needs: ['rehearsal', 'audit'],
    // Warn: a missing image is pulled by the build/run itself when the daemon has egress — it costs
    // time and network, it does not block. The fix names the exact pull anyway.
    // 记警告：守护进程能出网时，构建/运行会自己拉取 —— 花时间和网络，但不阻塞。修法仍给出确切的拉取命令。
    evaluate(obs, steps) {
      const wanted = [...new Set(steps.flatMap((s) => STEP_IMAGES[s] || []))];
      if (wanted.length === 0) return { state: 'pass', detail: 'no images named by the selected steps' };
      const missing = wanted.filter((img) => obs.images[img] === false);
      const present = wanted.filter((img) => obs.images[img] === true);
      if (missing.length) {
        return {
          state: 'warn',
          detail: `missing locally: ${missing.join(', ')}${present.length ? `; present: ${present.join(', ')}` : ''}`,
          fix: missing.map((img) => `docker pull ${img}`).join(' && '),
        };
      }
      return { state: 'pass', detail: wanted.join(', ') };
    },
  },
  {
    id: 'flutter',
    needs: ['rehearsal'],
    evaluate(obs) {
      if (!obs.flutter) return { state: 'fail', detail: 'flutter not found', fix: 'install the Flutter SDK 3.x and put `flutter` on PATH' };
      return { state: 'pass', detail: obs.flutter };
    },
  },
  {
    id: 'jdk25',
    needs: ['audit'],
    // Mirrors KeelBase-Vue-Pro/scripts/jdk25.sh resolution (KEELBASE_JDK25, JDK25_HOME,
    // <root>/jdk-25, /d/Develop/jdk-25) but never downloads: resolving by download is the script's
    // own fallback, and a check must not install anything.
    // 与 KeelBase-Vue-Pro/scripts/jdk25.sh 的解析顺序一致，但**从不下载**：下载是那个脚本自己的兜底，
    // 检查不该装东西。
    evaluate(obs) {
      if (obs.jdk25) return { state: 'pass', detail: obs.jdk25 };
      return {
        state: 'fail',
        detail: 'no JDK 25 resolved (the audit step picks 25 in that checkout for build AND host run)',
        fix: 'export KEELBASE_JDK25=<jdk-25 home>, or run `bash scripts/jdk25.sh` in the KeelBase-Vue-Pro checkout to download one',
      };
    },
  },
  {
    id: 'maven',
    needs: ['audit'],
    evaluate(obs) {
      if (!obs.maven) return { state: 'fail', detail: 'mvn not found', fix: 'install Apache Maven 3.9+ and put `mvn` on PATH' };
      return { state: 'pass', detail: obs.maven };
    },
  },
  {
    id: 'm2',
    needs: ['audit'],
    // Warn: a cold ~/.m2 still works, it adds a dependency-download phase that has no reading here.
    // 记警告：冷的 ~/.m2 照样能跑，只是多一段依赖下载，而这段没有读数。
    evaluate(obs) {
      if (obs.m2) return { state: 'pass', detail: obs.m2 };
      return {
        state: 'warn',
        detail: '~/.m2/repository absent or empty (the audit host build will download dependencies)',
        fix: 'let the audit step warm it, or run `mvn -B -ntp -pl yudao-server -am -DskipTests package` in the KeelBase-Vue-Pro checkout once',
      };
    },
  },
  {
    id: 'java17',
    needs: ['audit'], // reported for the reader, never counted: see the detail
    evaluate(obs) {
      // The 2026-12-04 environment list carries JDK 17 as the host default, but both the audit
      // build and the host run go through jdk25.sh — no selected step was observed to read 17.
      // Recorded as info so the claim stays exactly that.
      // 2026-12-04 的环境清单把 JDK 17 记作宿主默认，但审计的 Maven 构建与宿主运行都经 jdk25.sh ——
      // 没有被观察到的选中步骤去读 17。故只记信息，让这句话停在它该停的地方。
      return {
        state: 'info',
        detail: obs.java ? `host java: ${obs.java} (no selected step reads it; jdk25.sh pins 25)` : 'no host java on PATH (no selected step reads it)',
      };
    },
  },
];

/**
 * Judge every rule against the observations for the selected steps. Pure.
 *
 * A rule whose `needs` neither include `'any'` nor intersect the selected steps is `skip`, with the
 * reason spelled out — a green that measured nothing is exactly what this must not print.
 *
 * 按选中步骤对每条规则下判。纯函数。
 *
 * `needs` 既不含 `'any'`、也与选中步骤无交集的规则记为 `skip`，并写明原因 —— 「测不到任何东西的绿」
 * 正是这里绝不能打印的东西。
 */
/** Does a rule apply to the selected steps? `needs: []` means "always reported, never counted". */
export function needsRule(rule, steps) {
  return rule.needs === 'any' || rule.needs.length === 0 || rule.needs.some((s) => steps.includes(s));
}

export function judge(obs, steps) {
  return RULES.map((rule) => {
    if (!needsRule(rule, steps)) {
      return { id: rule.id, state: 'skip', detail: `not read by the selected steps (${steps.join(',')})`, fix: '' };
    }
    const verdict = rule.evaluate(obs, steps);
    return { id: rule.id, ...verdict, fix: verdict.fix || '' };
  });
}

/** Exit code for a set of verdicts: 1 if any fail, else 2 if any warn, else 0. Info and skip never count. */
export function exitCodeFor(verdicts) {
  if (verdicts.some((v) => v.state === 'fail')) return 1;
  if (verdicts.some((v) => v.state === 'warn')) return 2;
  return 0;
}

// ── probes (impure) / 探测（有副作用） ─────────────────────────────────────

// `git`, `docker`, `curl` and `java` are real executables on every platform this runs on; `npm`,
// `mvn`, `flutter` and `bash` are scripts on Windows (`npm.cmd` …) and need the shell.
// `git`、`docker`、`curl`、`java` 在会跑到的平台上都是真正的可执行文件；`npm`、`mvn`、`flutter`、`bash`
// 在 Windows 上是脚本（`npm.cmd` 之类），要走 shell。
const SHELL_COMMANDS = new Set(['npm', 'mvn', 'flutter', 'bash']);

function run(cmd, args, options = {}) {
  const { merge, ...rest } = options;
  const r = spawnSync(cmd, args, {
    encoding: 'utf8',
    shell: process.platform === 'win32' && SHELL_COMMANDS.has(cmd),
    ...rest,
  });
  if (r.error || r.status !== 0) return null;
  const text = `${r.stdout || ''}${merge ? r.stderr || '' : ''}`.trim();
  return text;
}

/**
 * Git Bash hands `HOME` and some env values over in MSYS form (`/c/Users/…`, `/d/Develop/…`); Node is
 * a native Windows binary and cannot open those. Convert `<drive>/…` to `<DRIVE>:/…` on win32.
 *
 * Git Bash 把 `HOME` 及部分环境变量以 MSYS 形式（`/c/Users/…`、`/d/Develop/…`）交给子进程；Node 是
 * 原生 Windows 程序，打不开这种路径。win32 上把 `<盘符>/…` 换成 `<盘符>:/…`。
 */
export function nativePath(p) {
  if (process.platform !== 'win32' || typeof p !== 'string') return p;
  const m = /^\/([A-Za-z])\/(.*)$/.exec(p);
  return m ? `${m[1].toUpperCase()}:/${m[2]}` : p;
}

const home = () => os.homedir();

const firstLine = (s) => (s ? s.split(/\r?\n/).filter(Boolean)[0] : null);

function bashKind() {
  try {
    const r = spawnSync('bash', ['-c', 'uname -s'], { encoding: 'utf8', shell: false });
    if (r.status !== 0) return null;
    return firstLine(String(r.stdout || '').trim());
  } catch {
    return null;
  }
}

function dockerServer() {
  // `docker info` answers "is the daemon up"; `docker version --format` gives the string the baseline
  // records. One call each, both null-safe.
  if (!run('docker', ['info'], { timeout: 15000 })) return null;
  return firstLine(run('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 15000 }));
}

function imagesPresent(images) {
  const out = {};
  for (const img of images) {
    out[img] = Boolean(run('docker', ['image', 'inspect', img], { timeout: 15000 }));
  }
  return out;
}

function resolveJdk25(env = process.env) {
  const candidates = [
    env.KEELBASE_JDK25,
    env.JDK25_HOME,
    path.join(home(), '.keelbase', 'jdk25', 'jdk-25'),
    '/d/Develop/jdk-25',
  ].map(nativePath);
  for (const dir of candidates) {
    if (!dir) continue;
    const java = path.join(dir, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
    if (!fs.existsSync(java)) continue;
    const v = run(java, ['-version'], { merge: true }); // `java -version` prints to stderr
    if (v && /version "25\./.test(v)) return dir;
  }
  return null;
}

function m2State() {
  const repo = path.join(home(), '.m2', 'repository');
  try {
    if (!fs.statSync(repo).isDirectory()) return null;
    const entries = fs.readdirSync(repo);
    return entries.length ? `~/.m2/repository present (${entries.length} top-level group(s))` : null;
  } catch {
    return null;
  }
}

function networkOk() {
  const code = run('curl', ['-s', '-m', '6', '-o', os.devNull, '-w', '%{http_code}', 'https://registry.npmjs.org/']);
  if (!code) return null;
  return /^[23]/.test(code);
}

/**
 * Take only the observations the selected steps are judged on. Probing Docker, Flutter or Maven for a
 * `checks`-only run costs seconds and asks the machine about things nothing is going to read.
 *
 * 只取选中步骤会被判的那几项观测。只跑 `checks` 时去探 Docker、Flutter、Maven，既花几秒，又是在向机器
 * 打听没人要读的事。
 */
export function observe(steps) {
  const on = (id) => {
    const rule = RULES.find((r) => r.id === id);
    return Boolean(rule) && needsRule(rule, steps);
  };
  const obs = { platform: process.platform, node: process.version };
  if (on('git')) obs.git = firstLine(run('git', ['--version']));
  if (on('npm')) obs.npm = firstLine(run('npm', ['--version'], { timeout: 30000 }));
  if (on('git-bash')) obs.bashKind = bashKind();
  if (on('docker')) obs.docker = dockerServer();
  obs.images = on('docker-images') ? imagesPresent([...new Set(steps.flatMap((s) => STEP_IMAGES[s] || []))]) : {};
  if (on('flutter')) obs.flutter = firstLine(run('flutter', ['--version'], { timeout: 60000 }));
  if (on('jdk25')) obs.jdk25 = resolveJdk25();
  if (on('maven')) obs.maven = firstLine(run('mvn', ['-v'], { timeout: 30000 }));
  if (on('m2')) obs.m2 = m2State();
  if (on('network')) obs.network = networkOk();
  if (on('java17')) obs.java = firstLine(run('java', ['-version'], { merge: true }));
  return obs;
}

// ── checkouts / 检出 ────────────────────────────────────────────────────────

function gitOut(dir, args) {
  return run('git', ['-C', dir, ...args], { shell: false });
}

/**
 * What a repository directory currently is. Pure apart from `git`, and returns data only.
 * 一个仓库目录当前是什么。除 `git` 外无副作用，只返回数据。
 */
export function repoState(dir, pin) {
  if (!fs.existsSync(dir)) return { exists: false, head: null, dirty: false, pinMatches: null };
  const head = gitOut(dir, ['rev-parse', 'HEAD']);
  if (!head) return { exists: true, head: null, dirty: false, pinMatches: null };
  const status = gitOut(dir, ['status', '--porcelain']);
  const pinFull = pin ? gitOut(dir, ['rev-parse', '--verify', '--quiet', `${pin}^{commit}`]) : null;
  return {
    exists: true,
    head,
    dirty: status !== null && status.length > 0,
    pinMatches: pin ? pinFull !== null && pinFull === head : null,
  };
}

/** A pin is a commit id, not a branch and not a tag: 7–40 hex chars. Refusing anything else keeps
 * "pinned" meaning "a reading of these bytes". */
export function pinProblem(pin) {
  if (!pin) return null;
  return /^[0-9a-f]{7,40}$/i.test(pin) ? null : `not a commit id: ${pin} (7–40 hex characters)`;
}

function ensureRepo(repo, opts, out) {
  const dir = path.join(opts.dir, repo.dir);
  const pin = opts[repo.shaFlag];
  const src = opts[repo.srcFlag];
  let fresh = false;
  if (!fs.existsSync(dir)) {
    out(`▶ clone ${repo.id} → ${dir}`);
    const r = spawnSync('git', ['clone', '--no-checkout', src, dir], { stdio: 'inherit' });
    if (r.status !== 0) {
      out(`✗ clone ${repo.id} failed (exit ${r.status ?? 'null'})`);
      if (/^(https?|git@|ssh):/.test(src)) out(`  → an unpushed tip cannot come from a remote; pass its local path as ${repo.srcCli}`);
      return false;
    }
    fresh = true;
  }
  const before = repoState(dir, pin);
  if (!before.head) {
    out(`✗ ${repo.id} at ${dir} is not a git checkout with a readable HEAD`);
    return false;
  }
  // A `--no-checkout` clone reports every tracked file as deleted, so it reads as dirty until the
  // checkout materialises the tree. Check work the user could lose only for a checkout that existed
  // before this run; a clone this run just made has none.
  //
  // `--no-checkout` 的克隆会把每个被跟踪文件报成已删除，故在检出把树铺出来之前它读作「脏」。只有本次
  // 之前就存在的检出才需要护住可能丢失的工作；本次刚克隆的那份没有。
  if (!fresh && before.dirty) {
    out(`✗ ${repo.id} has uncommitted changes — the baseline refuses a dirty checkout, and this will not touch your work`);
    out(`  → commit or stash it, or use a different --dir`);
    return false;
  }
  // A fresh `--no-checkout` clone has an empty index whatever its HEAD says; materialise the tree
  // even when HEAD already equals the pin, or every tracked file stays "deleted" and the baseline
  // refuses the checkout as dirty.
  // 全新的 `--no-checkout` 克隆不论 HEAD 指向哪里，索引都是空的；即使 HEAD 已等于 pin 也要把树铺出来，
  // 否则每个被跟踪文件都停在「已删除」，基线会把这份检出判成脏而拒绝。
  if (fresh || (pin && !before.pinMatches)) {
    out(`▶ ${repo.id}: detach ${before.head.slice(0, 12)} → ${pin}`);
    const r = spawnSync('git', ['-C', dir, 'checkout', '--detach', pin || 'HEAD'], { stdio: 'inherit', shell: false });
    if (r.status !== 0) {
      // The commit is not in this clone — for a fresh `--no-checkout` clone of a stale remote that is
      // the honest answer, and the fix is a fetch, not a guess.
      // 这个提交不在本克隆里 —— 对一份克隆自落后远端的 `--no-checkout` 检出，这就是诚实答案；修法是取回，不是猜。
      out(`✗ checkout --detach ${pin} failed in ${repo.id} (exit ${r.status ?? 'null'})`);
      out(`  → git -C "${dir}" fetch --all; or pass a local source that has this commit as ${repo.srcCli}`);
      return false;
    }
  }
  const after = repoState(dir, pin);
  if (after.dirty) {
    out(`✗ ${repo.id} is dirty after checkout — refusing to run the baseline on it`);
    return false;
  }
  out(`✓ ${repo.id} at ${(after.head || '').slice(0, 12)}${pin ? ` (pinned ${pin.slice(0, 12)})` : ''}, clean`);
  return true;
}

// ── stdin/stdout helpers / 输入输出 ────────────────────────────────────────

const say = (line) => process.stdout.write(`${line}\n`);
const warn = (line) => process.stderr.write(`${line}\n`);

function printVerdicts(verdicts) {
  const width = Math.max(...verdicts.map((v) => v.id.length));
  for (const v of verdicts) {
    const mark = v.state === 'pass' ? '✓' : v.state === 'fail' ? '✗' : v.state === 'warn' ? '!' : '·';
    say(`  ${mark} ${v.id.padEnd(width)}  ${v.state.padEnd(4)}  ${v.detail}`);
    if (v.fix && (v.state === 'fail' || v.state === 'warn')) say(`      fix: ${v.fix}`);
  }
}

// ── main / 主流程 ──────────────────────────────────────────────────────────

export function main(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv);
  if (parsed.opts.help) {
    const self = fileURLToPath(import.meta.url);
    const src = fs.readFileSync(self, 'utf8');
    // The header is the help: one place to edit, and it is what a reader of the file sees too.
    // 头部就是帮助：只有一处要改，读文件的人看到的也是同一份。
    say(src.slice(src.indexOf('/**'), src.indexOf('*/') + 2).replace(/^\/\*\*|\*\/$/g, '').replace(/^ \* ?/gm, '').trimEnd());
    return 0;
  }
  if (!parsed.ok) {
    for (const e of parsed.errors) warn(`✗ ${e}`);
    warn('  → node scripts/delivery-bootstrap.mjs --help');
    return 64;
  }
  const opts = parsed.opts;
  const steps = resolveSteps(opts.steps);
  if (!steps.ok) {
    warn(`✗ ${steps.error}`);
    return 64;
  }
  for (const repo of REPOS) {
    const problem = pinProblem(opts[repo.shaFlag]);
    if (problem) {
      warn(`✗ ${repo.shaCli}: ${problem}`);
      return 64;
    }
  }
  const pinOf = (repo) => opts[repo.shaFlag] || null;
  const dirAbs = path.resolve(opts.dir);

  if (opts.dryRun) {
    say('plan / 计划:');
    say(`  dir: ${dirAbs}`);
    say(`  steps: ${steps.steps.join(',')}`);
    for (const repo of REPOS) {
      say(`  ${repo.id}: ${pinOf(repo) || '<no pin>'} ← ${opts[repo.srcFlag]}`);
    }
    say(`  evidence: ${opts.evidence ? path.resolve(opts.evidence) : `<dir>/evidence-<UTC stamp>`}`);
    say(`  mode: ${opts.checkOnly ? 'check-only' : 'clone → prereqs → delivery-baseline.sh'}`);
    return 0;
  }

  say('delivery-bootstrap — environment / 环境');
  const verdicts = judge(observe(steps.steps), steps.steps);
  printVerdicts(verdicts);
  const envCode = exitCodeFor(verdicts);
  const failed = verdicts.filter((v) => v.state === 'fail');

  say('');
  say('delivery-bootstrap — checkouts / 检出');
  let reposOk = true;
  let missingCheckout = false;
  if (opts.checkOnly) {
    for (const repo of REPOS) {
      const dir = path.join(dirAbs, repo.dir);
      const pin = pinOf(repo);
      if (!fs.existsSync(dir)) {
        say(`  · ${repo.id.padEnd(17)}  absent (would be cloned from ${opts[repo.srcFlag]})`);
        // Absent is **unverified**, not verified-clean: there is no HEAD and no pin to compare.
        // 缺席是**未核验**，不是「核验干净」：既没有 HEAD，也没有可比对的 pin。
        missingCheckout = true;
        continue;
      }
      const st = repoState(dir, pin);
      if (!st.head) {
        say(`  ✗ ${repo.id.padEnd(17)}  not a git checkout with a readable HEAD: ${dir}`);
        reposOk = false;
        continue;
      }
      const pinText = pin ? (st.pinMatches ? `at ${pin.slice(0, 12)}` : `at ${st.head.slice(0, 12)}, pinned ${pin.slice(0, 12)}`) : `at ${st.head.slice(0, 12)} (no pin given)`;
      say(`  ${pin && !st.pinMatches ? '✗' : '✓'} ${repo.id.padEnd(17)}  ${pinText}${st.dirty ? ', DIRTY' : ', clean'}`);
      if (pin && !st.pinMatches) reposOk = false;
      if (st.dirty) reposOk = false;
    }
  } else {
    if (failed.length) {
      warn('');
      warn(`✗ ${failed.length} requirement(s) missing — nothing was cloned or run.`);
      warn('✗ 缺 ${failed.length} 项要求 —— 没有克隆、没有运行任何步骤。');
      return 1;
    }
    fs.mkdirSync(dirAbs, { recursive: true });
    for (const repo of REPOS) {
      if (!ensureRepo(repo, opts, say)) return 1;
      say('');
    }
    if (steps.steps.includes('ci')) {
      // `ci` reads a workflow run at the pinned commit; a run can only exist if that commit is on a
      // remote. Check that — after the checkouts exist, or there is nothing to ask — and that a token
      // is around to ask GitHub.
      // `ci` 读的是钉住提交上已存在的 workflow run；只有该提交在远端上，run 才可能存在。这一步放在检出
      // 就位之后（否则没有东西可问），再一并查有没有可问 GitHub 的令牌。
      for (const repo of REPOS) {
        const dir = path.join(dirAbs, repo.dir);
        const remotes = gitOut(dir, ['branch', '-r', '--contains', pinOf(repo) || 'HEAD']);
        if (remotes === '' || remotes === null) {
          warn(`✗ ${repo.id}: the pinned commit is not reachable from any remote-tracking ref — \`ci\` reads a workflow run that cannot exist yet`);
          warn('  → push the commit first, or drop `ci` from --steps (the app checks GITHUB_TOKEN / GH_TOKEN)');
          return 1;
        }
      }
      if (!process.env.GITHUB_TOKEN && !process.env.GH_TOKEN) {
        warn('! no GITHUB_TOKEN / GH_TOKEN in the environment — the CI reading will be UNVERIFIED (exit 2), not green');
      }
    }
    say('▶ npm run prereqs (KeelBase)');
    const pre = spawnSync('npm', ['run', 'prereqs'], {
      cwd: path.join(dirAbs, 'KeelBase'),
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (pre.status !== 0) {
      warn(`✗ npm run prereqs failed (exit ${pre.status ?? 'null'}) — read its own output; it names the step and the fix`);
      return 1;
    }
  }

  if (opts.checkOnly) {
    say('');
    if (envCode === 1 || !reposOk) {
      say(`check-only: FAIL (exit 1)`);
      return 1;
    }
    if (envCode === 2 || missingCheckout) {
      const why = missingCheckout
        ? 'checkout(s) absent — unverified'
        : 'warnings above';
      say(`check-only: nothing failed, ${why} (exit 2)`);
      return 2;
    }
    say('check-only: PASS (exit 0)');
    return 0;
  }

  const evidence = opts.evidence ? path.resolve(opts.evidence) : path.join(dirAbs, `evidence-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '')}`);
  const baselineScript = path.join(dirAbs, 'KeelBase', 'scripts', 'delivery-baseline.sh');
  if (!fs.existsSync(baselineScript)) {
    warn(`✗ ${baselineScript} is not in the pinned checkout — that commit predates the baseline script`);
    return 1;
  }
  const args = [
    baselineScript,
    '--evidence', evidence,
    '--keelbase', path.join(dirAbs, 'KeelBase'),
    '--java', path.join(dirAbs, 'KeelBase4J'),
    '--vuepro', path.join(dirAbs, 'KeelBase-Vue-Pro'),
    '--steps', steps.steps.join(','),
  ];
  say('');
  say(`▶ bash ${path.relative(process.cwd(), baselineScript)} --evidence ${evidence} --steps ${steps.steps.join(',')}`);
  const r = spawnSync(process.env.BASH || 'bash', args, { stdio: 'inherit', env: process.env });
  if (r.error) {
    warn(`✗ could not start bash: ${r.error.message}`);
    return 1;
  }
  return r.status ?? 1;
}

// Entry point only when run as a program — imported for tests, nothing executes.
// 仅在被当作程序运行时才走入口 —— 被测试 import 时什么都不执行。
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exit(main());
}
