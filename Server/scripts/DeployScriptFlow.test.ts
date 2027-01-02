import { afterAll, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { isolatedEnvironment } from "./IsolatedServer";

/**
 * 把部署工作流里内嵌的那段脚本放进沙箱真正执行一遍：docker、git、sudo 等换成记账的假命令，
 * 仓库目录换成临时目录。语法检查只能证明脚本能被解析；「容器已退出」「依赖不符」「重启后起不来」
 * 这些分支在真实发布里一年碰不到几次，不执行就没有任何东西守着它们。
 * 锁本体上传与依赖准备是部署之前单独的两步，这里也把它们的脚本原样执行，步骤之间只靠暂存区与挂载树里的文件交接。
 * 依赖树用一个标记文件代表「装的是哪套版本」：假 docker 的版本核对读它，换树就是真的在沙箱里改名目录。
 */

const NEW_REV = "a".repeat(40);
const OLD_REV = "b".repeat(40);
// 场景之间只共享待清理目录列表。各自独占命令、状态和挂载树，场景内的每一步仍按顺序执行。
const sandboxes: string[] = [];
afterAll(() => {
  for (const dir of sandboxes) rmSync(dir, { recursive: true, force: true });
});

type Step = { name?: string; with?: { script?: unknown } };

/** 按步骤名取内嵌脚本：部署作业里带 script 的不止一步，按顺序取第一个会拿错。 */
const stepScript = async (name: string): Promise<string> => {
  const workflow = Bun.YAML.parse(
    await Bun.file(path.resolve(import.meta.dir, "../../.github/workflows/deploy.yml")).text()
  ) as { jobs: { deploy: { steps: Step[] } } };
  const script = workflow.jobs.deploy.steps.find((step) => step.name === name)?.with?.script;
  if (typeof script !== "string") throw new Error(`未找到步骤「${name}」的内嵌脚本`);
  return script.replaceAll("\r", "");
};

const innerScript = async (name: string, marker: string): Promise<string> =>
  (await stepScript(name)).split(`<<'${marker}'\n`)[1].split(`\n${marker}`)[0];

const marker = (dir: string): string | null =>
  existsSync(`${dir}/.flow-version`) ? readFileSync(`${dir}/.flow-version`, "utf8").trim() : null;

const TARGET_BUN = "1.2.3";
const OTHER_BUN = "1.2.2";
/** 获验修订的 Server/package.json：是否已有运行器随锁分发由场景决定。 */
const TARGET_MANIFEST = `${JSON.stringify({
  name: "server",
  devDependencies: { bun: TARGET_BUN },
  dependencies: { elysia: "1.4.30" },
  overrides: { "follow-redirects": ">=1.16.2" },
})}\n`;

const OLD_LOCK = `{"lockfileVersion":3,"packages":{"":{"dependencies":{"elysia":"1.4.30"}},"node_modules/transitive":{"version":"1.0.0"}}}\n`;
const NEW_LOCK = `{"lockfileVersion":3,"packages":{"":{"dependencies":{"elysia":"1.4.30"}},"node_modules/transitive":{"version":"1.0.1"}}}\n`;
const cpu = process.arch === "arm64" ? "aarch64" : process.arch;
const platform = process.platform === "win32" ? "windows" : process.platform;
const platformPackage = `@oven/bun-${platform}-${cpu}`;
const platforms =
  platform === "linux" ? [platformPackage, `${platformPackage}-musl`] : [platformPackage];
const lockedRuntime = JSON.stringify({
  lockfileVersion: 3,
  packages: {
    "": { dependencies: { elysia: "1.4.30", bun: TARGET_BUN } },
    "node_modules/bun": {
      version: TARGET_BUN,
      optionalDependencies: Object.fromEntries(platforms.map((name) => [name, TARGET_BUN])),
    },
    ...Object.fromEntries(
      platforms.map((name) => [
        `node_modules/${name}`,
        { version: TARGET_BUN, integrity: "fixture" },
      ])
    ),
  },
});

interface Scenario {
  /** 发布开始时容器是否在运行。 */
  running: boolean;
  notify?: "fail";
  release?: "fail" | "invalid";
  invalidImage?: boolean;
  transitiveChange?: boolean;
  intent?: "fast" | "verified" | "manual" | "rollback";
  stale?: boolean;
  /** 挂载树当前所在的修订。 */
  head: string;
  /** 上次验收失败时，挂载树可能已经向前写入了下一代存档。 */
  accepted?: string;
  tournamentFormats?: Record<string, string>;
  rating?: { next?: string; previous?: string; legacy?: boolean };
  /** 探针依次返回的结果；用完之后一律算通过。 */
  probes: ("ok" | "fail")[];
  /** 容器里现有依赖树的版本核对结果。 */
  pins: "ok" | "bad";
  /** 先跑一遍依赖准备那一步（需要 lock）：npm ci 与导入冒烟各自的结果；runs 为连跑几次。 */
  prepare?: { install: "ok" | "fail"; smoke?: "ok" | "fail"; runs?: number };
  /** 上一次换依赖时换下来的旧树：标记为获验版本（new）或更早的版本（old）。 */
  previousTree?: "new" | "old";
  /** 各棵树真正执行的版本，独立于依赖摘要。 */
  currentBun?: string;
  lockedBun?: "ok" | "missing";
  previousBun?: string;
  preparedBunDrift?: boolean;
  restartBunDrift?: boolean;
  /** 本轮的锁本体：上传的内容，以及挂载树里原本有没有锁。不填 = 本轮锁本体没送达。 */
  lock?: { uploaded: "verified" | "corrupt"; hadPrevious: boolean };
}

/** 假命令：只记账、按场景文件应答，不碰真实的容器与仓库。 */
const STUBS: Record<string, string> = {
  sudo: `#!/bin/bash\nexec "$@"\n`,
  timeout: `#!/bin/bash\nshift\nexec "$@"\n`,
  sleep: `#!/bin/bash\nexit 0\n`,
  git: `#!/bin/bash
echo "git $*" >> "$FLOW_STATE/calls"
case "$1" in
  rev-parse) if [ "$2" = "--verify" ]; then cat "$FLOW_STATE/accepted"; else cat "$FLOW_STATE/head"; fi ;;
  update-ref) echo "$3" > "$FLOW_STATE/accepted" ;;
  merge-base) [ ! -f "$FLOW_STATE/stale" ] ;;
  reset) echo "$3" > "$FLOW_STATE/head" ;;
  ls-tree)
    if [ -f "$FLOW_STATE/format-$3" ]; then echo "$5"; fi
    ;;
  show)
    case "$2" in
      *:Server/src/infrastructure/db/CEETournamentFormat.version) cat "$FLOW_STATE/format-\${2%%:*}" ;;
      *:Server/package.json) cat "$FLOW_STATE/target-package.json" ;;
      *:Server/scripts/LinkLockedBun.mjs) cat "$FLOW_STATE/LinkLockedBun.mjs" ;;
      *:Server/.npmrc) echo "legacy-peer-deps=true" ;;
      *) echo "假 git 不认识的 show：$2" >&2; exit 95 ;;
    esac
    ;;
  *) : ;;
esac
`,
  docker: `#!/bin/bash
# 容器里的 /app 就是挂载树 Server/：路径照这个关系映射回沙箱。
map() {
  case "$1" in
    /app) echo "$FLOW_REPO/Server" ;;
    /app/*) echo "$FLOW_REPO/Server/\${1#/app/}" ;;
    *) echo "$1" ;;
  esac
}
case "$1" in
  ps) echo BakaGame ;;
  inspect)
    if [ "$3" = '{{.Image}}' ] && [ -f "$FLOW_STATE/invalid-image" ]; then echo unknown; exit 0; fi
    if [ "$3" = '{{.Image}}' ]; then printf 'sha256:%064d\\n' 0; else cat "$FLOW_STATE/running"; fi
    ;;
  start)
    echo "docker start" >> "$FLOW_STATE/calls"
    echo "start with $(<"$FLOW_REPO/Server/node_modules/.flow-version")" >> "$FLOW_STATE/calls"
    echo "start release $(<"$FLOW_REPO/Server/build/release.json")" >> "$FLOW_STATE/calls"
    echo true > "$FLOW_STATE/running"
    ;;
  run)
    shift
    opts=()
    read_only=false
    network=""
    mount=""
    while [ "$1" != "--entrypoint" ]; do
      case "$1" in
        --rm) shift ;;
        --read-only) read_only=true; shift ;;
        --network) network="$2"; shift 2 ;;
        --volume) mount="$2"; shift 2 ;;
        --pull) [ "$2" = never ] || exit 92; shift 2 ;;
        --cap-drop|--security-opt) shift 2 ;;
        -i) opts+=("$1"); shift ;;
        -u|-w|-e) opts+=("$1" "$2"); shift 2 ;;
        *) exit 92 ;;
      esac
    done
    entry="$2"
    [[ "$3" =~ ^sha256:[0-9a-f]{64}$ ]] || exit 91
    if [ "$entry" = /app/node_modules/.bin/bun ]; then
      [[ "$read_only" = true && "$network" = none && "$mount" = */Server/*:/app/node_modules:ro && "$4" = --no-env-file ]] || exit 93
      export FLOW_PIN_TREE="\${mount%:/app/node_modules:ro}"
      if [ "$5" = --version ]; then cat "$FLOW_PIN_TREE/bun/.flow-bun"; exit $?; fi
      if [[ " \${opts[*]} " = *" NPM_BUN_VERSION="* ]]; then
        echo "runtime isolated \${FLOW_PIN_TREE##*/Server/}" >> "$FLOW_STATE/calls"
      else
        [[ "$mount" = */Server/node_modules:/app/node_modules:ro ]] || exit 93
        echo "docker isolated $entry" >> "$FLOW_STATE/calls"
      fi
    else
      echo "docker isolated $entry" >> "$FLOW_STATE/calls"
    fi
    shift 3
    FLOW_ISOLATED=true exec "$0" exec "\${opts[@]}" BakaGame "$entry" "$@"
    ;;
  restart)
    echo "docker restart" >> "$FLOW_STATE/calls"
    if [ -f "$FLOW_STATE/restart-bun" ]; then
      cat "$FLOW_STATE/restart-bun" > "$FLOW_REPO/Server/node_modules/bun/.flow-bun"
    fi
    echo true > "$FLOW_STATE/running"
    # 记下重启那一刻挂着的是哪套依赖：只重启一次、而且是换好之后才重启。
    echo "restart with $(<"$FLOW_REPO/Server/node_modules/.flow-version")" >> "$FLOW_STATE/calls"
    ;;
  logs) printf '%s\\n' '12:00:00 INFO 聊天 玩家小明说了一句话' '12:00:01 ERROR 启停 进程起不来了' ;;
  exec)
    if [ "\${FLOW_ISOLATED:-false}" != true ] && [ "$(<"$FLOW_STATE/running")" != true ]; then exit 90; fi
    shift
    workdir=/app
    wanted_bun=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        -i) shift ;;
        -u) shift 2 ;;
        -w) workdir="$2"; shift 2 ;;
        -e)
          case "$2" in NPM_BUN_VERSION=*) wanted_bun="\${2#NPM_BUN_VERSION=}" ;; esac
          shift 2
          ;;
        *) break ;;
      esac
    done
    shift # 容器名
    if [ "$1" = timeout ]; then shift 2; fi
    case "$1" in
      mkdir)
        shift
        args=()
        for a in "$@"; do args+=("$(map "$a")"); done
        mkdir "\${args[@]}"
        ;;
      node) (cd "$(map "$workdir")" && "$@") ;;
      npm)
        case "$2" in
          config) echo "https://registry.example.com/" ;;
          ci)
            echo "docker exec npm ci $*" >> "$FLOW_STATE/calls"
            [ "$(<"$FLOW_STATE/install")" = ok ] || exit 1
            mkdir -p "$(map "$workdir")/node_modules/.bin"
            echo new > "$(map "$workdir")/node_modules/.flow-version"
            if [ -d "$FLOW_STATE/npm-packages" ]; then
              cp -R "$FLOW_STATE/npm-packages/." "$(map "$workdir")/node_modules/"
            fi
            ;;
          *) echo "假 docker 不认识的 npm 子命令：$2" >&2; exit 96 ;;
        esac
        ;;
      *)
        # 其余都是「bun 从 stdin 读脚本」：按脚本首行认是哪一个。
        IFS= read -r kind || :
        echo "docker exec $kind" >> "$FLOW_STATE/calls"
        case "$kind" in
          *release*)
            [ ! -f "$FLOW_STATE/release-fails" ] || exit 1
            if [ -f "$FLOW_STATE/release-invalid" ]; then echo '{}'; exit 0; fi
            commit=""
            while [ "$#" -gt 0 ]; do
              if [ "$1" = "-" ]; then commit="$2"; break; fi
              shift
            done
            printf '{"revision":"%s"}\\n' "$commit"
            ;;
          *notify*) [ ! -f "$FLOW_STATE/notify-fails" ] ;;
          *smoke*) [ -n "$FLOW_PIN_TREE" ] && [ "$(<"$FLOW_STATE/smoke")" = ok ] ;;
          *pins*)
            [ "\${FLOW_ISOLATED:-false}" = true ] && [ -n "$FLOW_PIN_TREE" ] && [ -n "$wanted_bun" ] || exit 94
            if [ "$(<"$FLOW_PIN_TREE/bun/.flow-bun")" != "$wanted_bun" ]; then echo "Bun 版本不符" >&2; exit 1; fi
            if [ "$(<"$FLOW_PIN_TREE/.flow-version")" = new ]; then exit 0; fi
            echo "❌ 运行时依赖与 CI 获验的 npm 锁不符" >&2
            exit 1
            ;;
          *probe*)
            IFS= read -r next < "$FLOW_STATE/probes" || :
            if [ -n "$next" ]; then
              tail -n +2 "$FLOW_STATE/probes" > "$FLOW_STATE/probes.rest"
              mv -f "$FLOW_STATE/probes.rest" "$FLOW_STATE/probes"
            fi
            [ "$next" != fail ]
            ;;
          *) echo "假 docker 不认识的容器内脚本：$kind" >&2; exit 97 ;;
        esac
        ;;
    esac
    ;;
  *) echo "假 docker 不认识的子命令：$1" >&2; exit 98 ;;
esac
`,
};

const runScript = (file: string, bin: string, env: NodeJS.ProcessEnv, timeout: number) => {
  // 由 Bash 把宿主目录转换成自己的路径，再用冒号分隔 PATH，避免 Windows 的盘符和分号进入查找路径。
  const launch = `
set -e
bin=$(cd -- "$1" && pwd -P)
export PATH="$bin:$PATH"
script=$2
shift 2
for name; do
  if [ "$(type -P "$name")" != "$bin/$name" ]; then
    echo "部署夹具命令未生效：$name" >&2
    exit 99
  fi
done
set --
# 薄包装直接在当前 Bash 转发，避免 Git Bash 为每次调用多建一个进程。
# PATH 里的同名桩仍然保留，子脚本另起 shell 或显式查找命令也只能用桩。
sudo() { "$@"; }
timeout() { shift; "$@"; }
sleep() { :; }
source "$script"
`;
  const requiredStubs = Object.keys(STUBS);
  return new Promise<{ status: number; stdout: string; stderr: string }>((resolve, reject) => {
    execFile(
      "bash",
      ["-c", launch, "deploy-flow", bin, file, ...requiredStubs],
      { encoding: "utf8", timeout, env },
      (error, stdout, stderr) => {
        if (error && (error.killed || error.signal || typeof error.code !== "number")) {
          reject(new Error(`部署夹具中的 Bash 没有正常退出：${error.message}`, { cause: error }));
          return;
        }
        resolve({ status: error ? Number(error.code) : 0, stdout, stderr });
      }
    );
  });
};

const seedBun = (modules: string, version: string) => {
  mkdirSync(`${modules}/bun/bin`, { recursive: true });
  mkdirSync(`${modules}/@oven/bun-linux-x64`, { recursive: true });
  mkdirSync(`${modules}/.bin`, { recursive: true });
  writeFileSync(`${modules}/bun/package.json`, `{"name":"bun"}\n`);
  writeFileSync(`${modules}/bun/.flow-bun`, version);
  writeFileSync(`${modules}/@oven/bun-linux-x64/package.json`, `{"name":"@oven/bun-linux-x64"}\n`);
  // Git Bash 的 cp 可能需要 Windows 的原生符号链接权限。Windows 用本地启动文件模拟入口，
  // Linux CI 仍走生产 .bin 的相对链接路径，目标也实际存在。
  writeFileSync(`${modules}/bun/bin/bun`, "fixture bun\n");
  if (process.platform === "win32") writeFileSync(`${modules}/.bin/bun`, "fixture bun\n");
  else symlinkSync("../bun/bin/bun", `${modules}/.bin/bun`);
};

const seedRuntimeTrees = (repo: string, scenario: Scenario): string => {
  const modules = `${repo}/Server/node_modules`;
  seedBun(modules, scenario.currentBun ?? TARGET_BUN);
  writeFileSync(`${modules}/.flow-version`, scenario.pins === "ok" ? "new\n" : "old\n");
  const hash = (lock: string) => createHash("sha256").update(lock).digest("hex");
  writeFileSync(
    `${modules}/.deploy-lock-sha256`,
    hash(scenario.pins === "ok" && !scenario.transitiveChange ? NEW_LOCK : OLD_LOCK)
  );
  if (scenario.previousTree) {
    seedBun(`${repo}/Server/.node_modules.deploy-prev`, scenario.previousBun ?? TARGET_BUN);
    writeFileSync(
      `${repo}/Server/.node_modules.deploy-prev/.deploy-lock-sha256`,
      hash(scenario.previousTree === "new" ? NEW_LOCK : OLD_LOCK)
    );
    writeFileSync(
      `${repo}/Server/.node_modules.deploy-prev/.flow-version`,
      `${scenario.previousTree}\n`
    );
  }
  if (scenario.lock?.hadPrevious ?? true)
    writeFileSync(`${repo}/Server/package-lock.json`, OLD_LOCK);
  return modules;
};

const seedRating = (repo: string, rating: Scenario["rating"]) => {
  if (rating && !rating.legacy) {
    mkdirSync(`${repo}/Server/src/config/env`, { recursive: true });
    writeFileSync(`${repo}/Server/src/config/env/Tournament.ts`, "// rating\n");
  }
  if (rating?.previous !== undefined)
    writeFileSync(`${repo}/Server/build/cee-tournament-rating-11`, rating.previous);
};

const seedDeployment = (scenario: Scenario) => {
  const root = mkdtempSync(path.join(tmpdir(), "deploy-flow-")).replaceAll("\\", "/");
  sandboxes.push(root);
  const repo = `${root}/repo`;
  const state = `${root}/state`;
  const bin = `${root}/bin`;
  for (const dir of [
    `${repo}/Server/data`,
    `${repo}/Server/build`,
    `${repo}/Server/src/infrastructure`,
    `${repo}/Server/scripts`,
    `${repo}/Client/src/data`,
    state,
    bin,
  ])
    mkdirSync(dir, { recursive: true });
  writeFileSync(`${repo}/Server/data/bangumi.sqlite`, `SQLite format 3\0${"x".repeat(64)}`);
  writeFileSync(`${repo}/Server/build/release.json`, `{"revision":"${scenario.head}"}\n`);
  seedRating(repo, scenario.rating);
  writeFileSync(`${repo}/Client/src/data/changelog.json`, `{"entries":[]}\n`);
  writeFileSync(`${repo}/Server/src/infrastructure/Release.ts`, "// release\n");
  writeFileSync(`${repo}/Server/scripts/DeploymentNotify.ts`, "// notify\n");
  writeFileSync(`${repo}/Server/scripts/DeploymentProbe.ts`, "// probe\n");
  // 模拟手动发布到尚未支持 Bun 核验的旧修订，流程必须使用随工作流下发的脚本。
  writeFileSync(`${repo}/Server/scripts/NpmPinVerify.ts`, "// obsolete\n");
  writeFileSync(`${state}/accepted`, scenario.accepted ?? scenario.head);
  for (const [revision, format] of Object.entries(scenario.tournamentFormats ?? {})) {
    writeFileSync(`${state}/format-${revision}`, format);
  }
  if (scenario.stale) writeFileSync(`${state}/stale`, "1");
  writeFileSync(`${state}/head`, `${scenario.head}\n`);
  if (scenario.notify) writeFileSync(`${state}/notify-fails`, "1");
  if (scenario.release === "fail") writeFileSync(`${state}/release-fails`, "1");
  if (scenario.release === "invalid") writeFileSync(`${state}/release-invalid`, "1");
  if (scenario.invalidImage) writeFileSync(`${state}/invalid-image`, "1");
  if (scenario.restartBunDrift) writeFileSync(`${state}/restart-bun`, OTHER_BUN);
  writeFileSync(`${state}/running`, `${String(scenario.running)}\n`);
  writeFileSync(`${state}/probes`, scenario.probes.map((result) => `${result}\n`).join(""));
  writeFileSync(`${state}/pins`, `${scenario.pins}\n`);
  writeFileSync(`${state}/calls`, "");
  writeFileSync(`${state}/install`, `${scenario.prepare?.install ?? "ok"}\n`);
  writeFileSync(`${state}/smoke`, `${scenario.prepare?.smoke ?? "ok"}\n`);
  writeFileSync(`${state}/target-package.json`, TARGET_MANIFEST);
  if (scenario.lockedBun) {
    writeFileSync(
      `${state}/LinkLockedBun.mjs`,
      readFileSync(path.join(import.meta.dir, "LinkLockedBun.mjs"))
    );
    const nm = `${state}/npm-packages`;
    mkdirSync(`${nm}/bun`, { recursive: true });
    writeFileSync(`${nm}/bun/.flow-bun`, TARGET_BUN);
    if (scenario.lockedBun === "ok")
      for (const name of platforms) {
        const dir = `${nm}/${name}`;
        mkdirSync(`${dir}/bin`, { recursive: true });
        writeFileSync(`${dir}/package.json`, JSON.stringify({ version: TARGET_BUN }));
        writeFileSync(`${dir}/bin/${platform === "windows" ? "bun.exe" : "bun"}`, "new runtime");
      }
  }
  const modules = seedRuntimeTrees(repo, scenario);
  for (const [name, body] of Object.entries(STUBS)) {
    writeFileSync(`${bin}/${name}`, body);
    chmodSync(`${bin}/${name}`, 0o755);
  }
  return { root, repo, state, bin, modules };
};

const runDeploy = async (scenario: Scenario, dependencies = "elysia@1.4.30") => {
  const { root, repo, state, bin, modules } = seedDeployment(scenario);
  const targetLock = scenario.lockedBun ? lockedRuntime : NEW_LOCK;
  const pins = scenario.lockedBun ? `${dependencies},bun@${TARGET_BUN}` : dependencies;
  const baseEnv = {
    ...isolatedEnvironment(process.env, 1, root, "deploy-flow"),
    NPM_BUN_VERSION: TARGET_BUN,
    NPM_PIN_VERIFY_B64: Buffer.from("// pins\n").toString("base64"),
    RUNTIME_CHECK_B64: Buffer.from(
      (await Bun.file(path.join(import.meta.dir, "VerifyRuntime.sh")).text()).replaceAll("\r", "")
    ).toString("base64"),
    DEPLOY_INTENT: scenario.intent ?? "manual",
    DEPLOY_POLICY_B64: Buffer.from(
      (await Bun.file(path.join(import.meta.dir, "DeploymentPolicy.sh")).text()).replaceAll(
        "\r",
        ""
      )
    ).toString("base64"),
    FLOW_STATE: state,
    FLOW_REPO: repo,
  };
  // 锁的 sha 永远是获验那份的；「corrupt」上传的是别的内容，部署脚本要认出来。
  const lockSha = scenario.lock ? createHash("sha256").update(targetLock).digest("hex") : "";
  let uploadOutput = "";
  if (scenario.lock) {
    const body = scenario.lock.uploaded === "verified" ? targetLock : `${targetLock} `;
    writeFileSync(
      `${root}/upload.sh`,
      (await stepScript("Upload the npm runtime lock")).replaceAll("/BakaGame", repo)
    );
    const upload = await runScript(
      `${root}/upload.sh`,
      bin,
      {
        ...baseEnv,
        NPM_LOCK_B64: gzipSync(Buffer.from(body, "utf8")).toString("base64"),
        NPM_LOCK_SHA: lockSha,
      },
      30_000
    );
    uploadOutput = `${upload.stdout}${upload.stderr}`;
    if (upload.status !== 0) throw new Error(`锁本体上传脚本失败：${uploadOutput}`);
  }
  let prepareOutput = "";
  const prepareCodes: (number | null)[] = [];
  if (scenario.prepare) {
    writeFileSync(
      `${root}/prepare.sh`,
      (await innerScript("Prepare the runtime dependencies", "BAKA_DEPS_EOF")).replaceAll(
        "/BakaGame",
        repo
      )
    );
    for (let i = 0; i < (scenario.prepare.runs ?? 1); i += 1) {
      const prepare = await runScript(
        `${root}/prepare.sh`,
        bin,
        {
          ...baseEnv,
          DEPLOY_REV: NEW_REV,
          NPM_LOCK_SHA: lockSha,
          NPM_PINS: pins,
        },
        60_000
      );
      prepareOutput += `${prepare.stdout}${prepare.stderr}`;
      prepareCodes.push(prepare.status);
    }
  }
  if (scenario.preparedBunDrift)
    writeFileSync(
      `${repo}/Server/.deps-next-${lockSha.slice(0, 12)}/node_modules/bun/.flow-bun`,
      OTHER_BUN
    );
  const script = (await innerScript("Deploy via SSH", "BAKA_DEPLOY_EOF")).replaceAll(
    "/BakaGame",
    repo
  );
  writeFileSync(`${root}/deploy.sh`, script);
  const run = await runScript(
    `${root}/deploy.sh`,
    bin,
    {
      ...baseEnv,
      DEPLOY_REV: NEW_REV,
      VERIFIED_RUN_ID: "1",
      CEE_TOURNAMENT_RATING_11: scenario.rating?.next ?? "",
      NPM_PINS: pins,
      BG_DATA_URL: "",
      BG_DATA_SHA: "",
      BG_DATA_SIZE: "",
      NPM_LOCK_SHA: lockSha,
    },
    60_000
  );
  const read = (file: string) => readFileSync(file, "utf8").trim();
  const lockFile = `${repo}/Server/package-lock.json`;
  const ratingFile = `${repo}/Server/build/cee-tournament-rating-11`;
  return {
    code: run.status,
    output: `${uploadOutput}${prepareOutput}${run.stdout}${run.stderr}`,
    installedDigest: read(`${modules}/.deploy-lock-sha256`),
    installedBun: read(`${modules}/bun/.flow-bun`),
    runtimeEntry: read(`${modules}/.bin/bun`),
    prepareOutput,
    prepareCodes,
    calls: read(`${state}/calls`).split("\n").filter(Boolean),
    head: read(`${state}/head`),
    accepted: read(`${state}/accepted`),
    release: read(`${repo}/Server/build/release.json`),
    rating: existsSync(ratingFile) ? readFileSync(ratingFile, "utf8") : null,
    lock: existsSync(lockFile) ? readFileSync(lockFile, "utf8") : null,
    stashLeft: existsSync(`${repo}/.deploy-stash`),
    /** 挂载树里线上那棵依赖树、换下来的旧树与备好的新树各自装的是哪套版本（null = 不存在）。 */
    tree: {
      current: marker(`${repo}/Server/node_modules`),
      previous: marker(`${repo}/Server/.node_modules.deploy-prev`),
      next: marker(`${repo}/Server/.deps-next-${lockSha.slice(0, 12)}/node_modules`),
    },
    nextDirLeft: lockSha !== "" && existsSync(`${repo}/Server/.deps-next-${lockSha.slice(0, 12)}`),
    nextManifest: (() => {
      const file = `${repo}/Server/.deps-next-${lockSha.slice(0, 12)}/package.json`;
      return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as unknown) : null;
    })(),
    hasBun: (dir: string) => existsSync(`${repo}/Server/${dir}/bun/package.json`),
    verifiedLockKept: existsSync(`${repo}/.deploy-stash/npm-lock.verified.json`)
      ? readFileSync(`${repo}/.deploy-stash/npm-lock.verified.json`, "utf8")
      : null,
  };
};

const count = (calls: string[], call: string) => calls.filter((line) => line === call).length;

describe.concurrent("部署脚本在沙箱里真正执行", () => {
  const active = "ABCD2345@1700000000000";
  const closed = active + "-1700000000100";
  const baseRating = { running: true, head: OLD_REV, pins: "ok" } as const;
  test("赛事 Rating 开启、保留、显式回滚和旧修订都在重启前完成处理", async () => {
    for (const [rating, expected] of [
      [{}, null],
      [{ next: active, legacy: true }, null],
      [{ next: active }, active],
      [{ previous: active }, active],
      [{ previous: active, next: closed }, closed],
    ] as const) {
      const run = await runDeploy({ ...baseRating, rating, probes: ["ok"] });
      expect(run.code, run.output).toBe(0);
      expect(run.rating).toBe(expected);
      expect(run.output).not.toContain(active);
    }
  }, 120_000);

  test("赛事 Rating 不能改动既有起点、撤销历史或接收异常载荷", async () => {
    for (const rating of [
      { previous: active, legacy: true },
      { previous: active, next: "ABCD2345@1700000000001" },
      { previous: closed, next: active },
      { previous: active, next: active + "\nX=1" },
    ]) {
      const run = await runDeploy({ ...baseRating, rating, probes: [] });
      expect(run.code).toBe(1);
      expect(run.output).toContain("赛事 Rating 发布配置无效");
      expect(run.output).not.toContain(active);
      expect(run.rating).toBe(rating.previous);
      expect(run.head).toBe(OLD_REV);
      expect(run.calls.some((call) => /notify|docker (start|restart)/.test(call))).toBe(false);
    }
  }, 120_000);

  test("赛事 Rating 首次发布失败删除新设置，同修订回滚失败还原原窗口", async () => {
    const failed = await runDeploy({
      ...baseRating,
      rating: { next: active },
      notify: "fail",
      probes: [],
    });
    expect(failed.code).toBe(1);
    expect(failed.rating).toBeNull();
    expect(failed.head).toBe(OLD_REV);
    expect(count(failed.calls, "docker restart")).toBe(0);
    const rollback = await runDeploy({
      ...baseRating,
      head: NEW_REV,
      rating: { previous: active, next: closed },
      probes: ["fail", "ok"],
    });
    expect(rollback.code).toBe(1);
    expect(rollback.rating).toBe(active);
    expect(count(rollback.calls, "docker restart")).toBe(2);
  }, 120_000);

  test("赛事存档升代后验收失败不启动旧读端，旧验收标记不前移", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      intent: "verified",
      tournamentFormats: { [NEW_REV]: "2" },
      probes: ["fail", "ok"],
      pins: "ok",
      lock: { uploaded: "verified", hadPrevious: true },
    });
    expect(run.code).toBe(1);
    expect(run.output).toContain("不能自动降级赛事存档");
    expect(count(run.calls, "docker restart")).toBe(1);
    expect(count(run.calls, "docker exec // probe")).toBe(1);
    expect(run.head).toBe(NEW_REV);
    expect(run.accepted).toBe(OLD_REV);
    expect(run.lock).toBe(NEW_LOCK);
    expect(run.release).toContain(NEW_REV);
  }, 120_000);

  test("赛事存档升代前的准备失败仍可还原，同代验收失败仍可回退", async () => {
    const base = { running: true, head: OLD_REV, pins: "ok" } as const;
    const stopped = await runDeploy({
      ...base,
      probes: [],
      notify: "fail",
      tournamentFormats: { [NEW_REV]: "2" },
    });
    expect(stopped.code).toBe(1);
    expect(stopped.head).toBe(OLD_REV);
    expect(count(stopped.calls, "docker restart")).toBe(0);
    const rollback = await runDeploy({
      ...base,
      probes: ["fail", "ok"],
      tournamentFormats: { [NEW_REV]: "2", [OLD_REV]: "2" },
    });
    expect(rollback.output).toContain("已自动回到上一修订并恢复服务");
    expect(rollback.head).toBe(OLD_REV);
    expect(count(rollback.calls, "docker restart")).toBe(2);
  }, 120_000);

  test("赛事存档禁止人工降代、跳过未验收写入或使用损坏的代号", async () => {
    const started = "c".repeat(40);
    for (const scenario of [
      { head: OLD_REV, tournamentFormats: { [OLD_REV]: "2" } },
      { head: started, accepted: OLD_REV, tournamentFormats: { [started]: "2" } },
      { head: OLD_REV, tournamentFormats: { [NEW_REV]: "2x" } },
    ]) {
      const run = await runDeploy({
        ...scenario,
        running: true,
        probes: [],
        pins: "ok",
        intent: "manual",
      });
      expect(run.code).toBe(1);
      expect(run.output).toContain("赛事存档");
      expect(run.head).toBe(scenario.head);
      expect(count(run.calls, "docker exec // notify")).toBe(0);
      expect(count(run.calls, "docker restart")).toBe(0);
    }
  }, 120_000);

  test("赛事存档已升代后再部署失败绝不恢复更旧的验收基线", async () => {
    const started = "c".repeat(40);
    const base = {
      head: started,
      accepted: OLD_REV,
      running: true,
      pins: "ok",
      tournamentFormats: { [started]: "2", [NEW_REV]: "2" },
    } as const;
    const prepare = await runDeploy({ ...base, probes: [], notify: "fail" });
    expect(prepare.code).toBe(1);
    expect(prepare.head).toBe(started);
    expect(prepare.accepted).toBe(OLD_REV);
    const retried = await runDeploy({ ...base, probes: ["fail"] });
    expect(retried.code).toBe(1);
    expect(retried.head).toBe(NEW_REV);
    expect(count(retried.calls, "docker restart")).toBe(1);
    expect(retried.accepted).toBe(OLD_REV);
  }, 120_000);

  test("拒绝旧的抢先发布和回滚指令，忽略过期或重复的获验修订", async () => {
    const base = { running: true, head: OLD_REV, pins: "ok" } as const;
    for (const [intent, head, stale] of [
      ["fast", OLD_REV, false],
      ["rollback", OLD_REV, false],
      ["verified", OLD_REV, true],
      ["verified", NEW_REV, false],
    ] as const) {
      const skipped = await runDeploy({ ...base, probes: [], intent, head, stale });
      expect(skipped.code).toBe(intent === "verified" ? 0 : 1);
      expect(skipped.accepted).toBe(head);
      expect(skipped.head).toBe(head);
      expect(count(skipped.calls, "docker exec // notify")).toBe(0);
    }
    const verified = await runDeploy({ ...base, probes: [], intent: "verified" });
    expect(verified.accepted).toBe(NEW_REV);
  }, 120_000);

  test("预通知失败恢复代码、锁与发布元数据，后续重试仍从已上线修订回滚", async () => {
    const scenario = {
      running: true,
      head: OLD_REV,
      pins: "ok",
      lock: { uploaded: "verified", hadPrevious: true },
    } as const;
    const failed = await runDeploy({ ...scenario, probes: [], notify: "fail" });
    expect(failed.code).toBe(1);
    expect(count(failed.calls, "docker restart")).toBe(0);
    expect(failed.head).toBe(OLD_REV);
    expect(failed.release).toBe(`{"revision":"${OLD_REV}"}`);
    expect(failed.lock).toBe(OLD_LOCK);
    const retry = await runDeploy({ ...scenario, head: failed.head, probes: ["fail", "ok"] });
    expect(retry.head).toBe(OLD_REV);
    expect(retry.output).toContain("已自动回到上一修订并恢复服务");
  }, 120_000);

  test("正常发布：先核对依赖，再预告、重启、验收，最后再核对一次", async () => {
    const run = await runDeploy({ running: true, head: OLD_REV, probes: ["ok"], pins: "ok" });
    expect(run.output).toContain("部署成功");
    expect(run.code).toBe(0);
    expect(run.head).toBe(NEW_REV);
    expect(run.release).toBe(`{"revision":"${NEW_REV}"}`);
    const order = run.calls.filter((line) => line.startsWith("docker"));
    expect(order).toEqual([
      "docker exec // release",
      "docker exec // pins",
      "docker exec // notify",
      "docker restart",
      "docker exec // probe",
      "docker exec // pins",
    ]);
  }, 120_000);

  test("依赖与获验锁不符：重启之前就中止，线上进程不动，代码树放回上一修订", async () => {
    const run = await runDeploy({ running: true, head: OLD_REV, probes: [], pins: "bad" });
    expect(run.code).toBe(1);
    expect(run.output).toContain("线上进程未重启");
    expect(count(run.calls, "docker restart")).toBe(0);
    expect(count(run.calls, "docker start")).toBe(0);
    expect(count(run.calls, "docker exec // notify")).toBe(0);
    expect(run.head).toBe(OLD_REV);
    expect(run.release).toBe(`{"revision":"${OLD_REV}"}`);
  }, 120_000);

  test("重启后起不来：自动回到上一修订再拉起，验收通过后仍报本轮失败", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["fail", "ok"],
      pins: "ok",
    });
    expect(run.code).toBe(1);
    expect(run.output).toContain("已自动回到上一修订并恢复服务");
    expect(count(run.calls, "docker restart")).toBe(2);
    expect(count(run.calls, "docker exec // probe")).toBe(2);
    expect(run.head).toBe(OLD_REV);
    expect(run.release).toBe(`{"revision":"${OLD_REV}"}`);
  }, 120_000);

  test("回到上一修订后仍起不来：只回这一次，之后交运维", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["fail", "fail"],
      pins: "ok",
    });
    expect(run.code).toBe(1);
    expect(run.output).toContain("回到上一修订后仍未就绪");
    expect(count(run.calls, "docker restart")).toBe(2);
    // 工作流日志是公开的：失败时只带出错误与启停行，对局内容不外带。
    expect(run.output).toContain("进程起不来了");
    expect(run.output).not.toContain("玩家小明");
    expect(run.head).toBe(OLD_REV);
  }, 120_000);

  test("容器已退出：按本轮修订直接拉起，不预告不重启，验收后核对依赖", async () => {
    const run = await runDeploy({ running: false, head: OLD_REV, probes: ["ok"], pins: "ok" });
    expect(run.output).toContain("部署成功");
    expect(run.code).toBe(0);
    expect(run.head).toBe(NEW_REV);
    expect(count(run.calls, "docker start")).toBe(1);
    expect(run.calls).toContain("docker isolated /app/node_modules/.bin/bun");
    expect(run.calls).toContain(`start release {"revision":"${NEW_REV}"}`);
    expect(count(run.calls, "docker restart")).toBe(0);
    expect(count(run.calls, "docker exec // notify")).toBe(0);
    // 停机时也能用隔离镜像核验，启动前、验收后各一次。
    expect(count(run.calls, "docker exec // pins")).toBe(2);
  }, 120_000);

  test("停机容器的本地镜像不可确定时保持停止并还原修订", async () => {
    const run = await runDeploy({
      running: false,
      head: OLD_REV,
      probes: [],
      pins: "ok",
      invalidImage: true,
    });
    expect(run.code).toBe(1);
    expect(count(run.calls, "docker start")).toBe(0);
    expect(run.head).toBe(OLD_REV);
    expect(run.release).toBe(`{"revision":"${OLD_REV}"}`);
  }, 120_000);

  test("同一修订重发后起不来：没有可回的修订，不做自动动作", async () => {
    const run = await runDeploy({ running: true, head: NEW_REV, probes: ["fail"], pins: "ok" });
    expect(run.code).toBe(1);
    expect(run.output).toContain("没有可回的上一修订");
    expect(count(run.calls, "docker restart")).toBe(1);
    expect(run.head).toBe(NEW_REV);
  }, 120_000);
});

describe.concurrent("Bun 与获验修订一起验收", () => {
  const base = {
    head: OLD_REV,
    lock: { uploaded: "verified", hadPrevious: true },
    prepare: { install: "ok" },
  } as const;

  test("新运行器验收失败时，连同锁、代码和依赖一起恢复原先版本", async () => {
    const run = await runDeploy({
      ...base,
      running: true,
      probes: ["fail", "ok"],
      pins: "bad",
      currentBun: OTHER_BUN,
      lockedBun: "ok",
    });
    expect(run.prepareCodes, run.prepareOutput).toEqual([0]);
    expect(run.code).toBe(1);
    expect(run.output).toContain("已自动回到上一修订并恢复服务");
    expect(run.head).toBe(OLD_REV);
    expect(run.installedBun).toBe(OTHER_BUN);
    expect(run.runtimeEntry).toBe("fixture bun");
    expect(run.lock).toBe(OLD_LOCK);
    expect(run.tree).toEqual({ current: "old", previous: null, next: "new" });
  }, 120_000);

  for (const running of [true, false]) {
    const state = running ? "运行" : "停机";
    test(`${state}中由获验锁升级 Bun，保留上一棵树`, async () => {
      const run = await runDeploy({
        ...base,
        running,
        probes: ["ok"],
        pins: "bad",
        currentBun: OTHER_BUN,
        lockedBun: "ok",
      });
      expect(run.prepareCodes, run.prepareOutput).toEqual([0]);
      expect(run.code, run.output).toBe(0);
      expect(run.installedBun).toBe(TARGET_BUN);
      expect(run.runtimeEntry).toBe("new runtime");
      expect(run.tree.previous).toBe("old");
      expect(run.lock).toBe(lockedRuntime);
      expect(
        run.calls.some((call) => call.includes("npm ci") && call.includes("--ignore-scripts"))
      ).toBe(true);
    }, 120_000);

    test(`${state}中获验锁的平台包缺失时不借旧 Bun、不启动或预告`, async () => {
      const run = await runDeploy({
        ...base,
        running,
        probes: [],
        pins: "bad",
        lockedBun: "missing",
      });
      expect(run.prepareCodes).toEqual([1]);
      expect(run.code).toBe(1);
      expect(run.runtimeEntry).toBe("fixture bun");
      expect(run.head).toBe(OLD_REV);
      expect(run.calls.some((call) => /notify|docker (start|restart)/.test(call))).toBe(false);
    }, 120_000);

    test(`${state}中即使锁相同，Bun 不符也不得安装、预告或启动，并保留回退树`, async () => {
      const run = await runDeploy({
        ...base,
        running,
        probes: [],
        pins: "ok",
        currentBun: OTHER_BUN,
        previousTree: "new",
        previousBun: OTHER_BUN,
      });
      expect(run.prepareCodes).toEqual([1]);
      expect(run.prepareOutput).toContain("Bun");
      expect(run.code).toBe(1);
      expect(run.calls.some((call) => /npm ci|notify|docker (start|restart)/.test(call))).toBe(
        false
      );
      expect(run.head).toBe(OLD_REV);
      expect(run.lock).toBe(OLD_LOCK);
      expect(run.release).toBe(`{"revision":"${OLD_REV}"}`);
      expect(run.tree.previous).toBe("new");
      expect(run.installedBun).toBe(OTHER_BUN);
    }, 120_000);

    test(`${state}中备用树准备后 Bun 漂移，切换前再次拒绝`, async () => {
      const run = await runDeploy({
        ...base,
        running,
        probes: [],
        pins: "bad",
        preparedBunDrift: true,
      });
      expect(run.prepareCodes).toEqual([0]);
      expect(run.code).toBe(1);
      expect(run.calls.some((call) => /notify|docker (start|restart)/.test(call))).toBe(false);
      expect(run.head).toBe(OLD_REV);
      expect(run.lock).toBe(OLD_LOCK);
      expect(run.tree).toEqual({ current: "old", previous: null, next: "new" });
    }, 120_000);

    test(`${state}中手动回退复用上一棵树自己的 Bun，不受当前版本和同锁摘要干扰`, async () => {
      const run = await runDeploy({
        ...base,
        running,
        probes: ["ok"],
        pins: "ok",
        currentBun: OTHER_BUN,
        previousTree: "new",
      });
      expect(run.prepareCodes).toEqual([0]);
      expect(run.code).toBe(0);
      expect(run.calls).toContain("runtime isolated .node_modules.deploy-prev");
      expect(run.calls.some((call) => call.includes("npm ci"))).toBe(false);
      expect(run.installedBun).toBe(TARGET_BUN);
      expect(run.tree.previous).toBe("new");
      expect(run.accepted).toBe(NEW_REV);
    }, 120_000);
  }

  test("换树后探针失败，原运行器、代码、元数据和锁一起放回", async () => {
    const run = await runDeploy({
      ...base,
      running: true,
      probes: ["fail", "ok"],
      pins: "ok",
      currentBun: OTHER_BUN,
      previousTree: "new",
    });
    expect(run.prepareCodes).toEqual([0]);
    expect(run.code).toBe(1);
    expect(run.installedBun).toBe(OTHER_BUN);
    expect(run.head).toBe(OLD_REV);
    expect(run.accepted).toBe(OLD_REV);
    expect(run.release).toBe(`{"revision":"${OLD_REV}"}`);
    expect(run.lock).toBe(OLD_LOCK);
    expect(count(run.calls, "docker restart")).toBe(2);
  }, 120_000);

  test("重启后 Bun 漂移，即使业务探针通过也不推进验收修订", async () => {
    const run = await runDeploy({
      ...base,
      running: true,
      probes: ["ok"],
      pins: "ok",
      restartBunDrift: true,
    });
    expect(run.code).toBe(1);
    expect(run.output).toContain("业务就绪检查通过");
    expect(run.output).toContain("Bun 版本不符");
    expect(count(run.calls, "docker restart")).toBe(1);
    expect(run.accepted).toBe(OLD_REV);
  }, 120_000);
});

describe.concurrent("获验锁单独上传后，部署脚本按 sha 认领", () => {
  // 生产容器重启不装依赖，假 docker 的重启也不改依赖核对的结果：锁落到挂载树不等于装进了容器。
  test("锁送达、依赖已装好：锁落到挂载树，重启前后两次核对都通过", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["ok"],
      pins: "ok",
      lock: { uploaded: "verified", hadPrevious: true },
    });
    expect(run.output).toContain("运行时依赖锁本体已上传");
    expect(run.output).toContain("部署成功");
    expect(run.code).toBe(0);
    expect(run.lock).toBe(NEW_LOCK);
    expect(run.calls.filter((line) => line.startsWith("docker"))).toEqual([
      "docker exec // release",
      "docker exec // pins",
      "docker exec // notify",
      "docker restart",
      "docker exec // probe",
      "docker exec // pins",
    ]);
    // 成功后暂存区整体清掉，上传件与替换前的锁都不留。
    expect(run.stashLeft).toBe(false);
  }, 120_000);

  test("锁送达但依赖没装：重启之前中止，代码树与锁放回上一修订，获验锁另存一份", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: [],
      pins: "bad",
      lock: { uploaded: "verified", hadPrevious: true },
    });
    expect(run.code).toBe(1);
    expect(run.output).toContain("线上进程未重启");
    expect(run.output).toContain("容器重启不会装依赖");
    expect(count(run.calls, "docker restart")).toBe(0);
    expect(count(run.calls, "docker exec // notify")).toBe(0);
    expect(run.head).toBe(OLD_REV);
    expect(run.lock).toBe(OLD_LOCK);
    expect(run.verifiedLockKept).toBe(NEW_LOCK);
  }, 120_000);

  test("锁送达但重启后起不来：代码树与锁一起放回上一修订", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["fail", "ok"],
      pins: "ok",
      lock: { uploaded: "verified", hadPrevious: true },
    });
    expect(run.code).toBe(1);
    expect(run.output).toContain("已自动回到上一修订并恢复服务");
    expect(run.head).toBe(OLD_REV);
    expect(run.lock).toBe(OLD_LOCK);
  }, 120_000);

  test("原本没有锁、落锁后起不来：回退时把新锁删掉，回到原来的状态", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["fail", "ok"],
      pins: "ok",
      lock: { uploaded: "verified", hadPrevious: false },
    });
    expect(run.code).toBe(1);
    expect(run.head).toBe(OLD_REV);
    expect(run.lock).toBeNull();
  }, 120_000);

  test("上传件内容与 sha 对不上：不落锁，仍按重启前核对中止", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: [],
      pins: "bad",
      lock: { uploaded: "corrupt", hadPrevious: true },
    });
    expect(run.output).toContain("上传的依赖锁校验不过");
    expect(run.code).toBe(1);
    expect(run.output).toContain("线上进程未重启");
    expect(count(run.calls, "docker restart")).toBe(0);
    expect(run.lock).toBe(OLD_LOCK);
    expect(run.verifiedLockKept).toBeNull();
  }, 120_000);
});

describe.concurrent("直接依赖有变化：部署前一步按获验锁备好新树，部署在重启前换上", () => {
  const LOCK = { uploaded: "verified", hadPrevious: true } as const;

  test("直接依赖不变但锁内传递版本变化：换树后探针失败恢复旧树与旧锁", async () => {
    const scenario = {
      running: true,
      head: OLD_REV,
      lock: LOCK,
      pins: "ok",
      transitiveChange: true,
      prepare: { install: "ok" },
    } as const;
    for (const [probe, expected] of [
      ["ok", NEW_LOCK],
      ["fail", OLD_LOCK],
    ] as const) {
      const run = await runDeploy({ ...scenario, probes: [probe, "ok"] });
      expect(run.calls.filter((line) => line.startsWith("docker exec npm ci"))).toHaveLength(1);
      expect(run.code).toBe(probe === "ok" ? 0 : 1);
      expect(run.installedDigest).toBe(createHash("sha256").update(expected).digest("hex"));
      expect(run.lock).toBe(expected);
    }
  }, 120_000);

  test("过期获验裁决在准备之前退出，保留上一次换下的树", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: [],
      pins: "bad",
      intent: "verified",
      stale: true,
      previousTree: "old",
      prepare: { install: "ok" },
      lock: LOCK,
    });
    expect(run.prepareCodes).toEqual([0]);
    expect(run.code).toBe(0);
    expect(run.tree.previous).toBe("old");
    expect(run.calls.some((line) => line.startsWith("docker exec npm ci"))).toBe(false);
  }, 120_000);

  test("装好、核对通过：换上新树后只重启一次，旧树留作回退，临时目录清掉", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["ok"],
      pins: "bad",
      lock: LOCK,
      prepare: { install: "ok" },
    });
    expect(run.prepareCodes).toEqual([0]);
    expect(run.prepareOutput).toContain("新依赖树已就绪");
    expect(run.output).toContain("部署成功");
    expect(run.code).toBe(0);
    expect(run.head).toBe(NEW_REV);
    // 只重启一次，而且重启那一刻挂的已经是新树。
    expect(count(run.calls, "docker restart")).toBe(1);
    expect(run.calls).toContain("restart with new");
    expect(run.tree).toEqual({ current: "new", previous: "old", next: null });
    expect(run.nextDirLeft).toBe(false);
    // 锁外的 bun 从旧树补进新树，容器靠它起进程。
    expect(run.hasBun("node_modules")).toBe(true);
    // 用运行用户、带镜像源跑的是 npm ci（只装锁里那一棵），不是 npm install。
    const install = run.calls.filter((line) => line.startsWith("docker exec npm ci"));
    expect(install).toHaveLength(1);
    expect(install[0]).toContain("--ignore-scripts");
    expect(install[0]).toContain("--registry=https://registry.example.com/");
    // 预告在换树之前，换树紧挨着重启。
    const order = run.calls.filter(
      (line) => line.startsWith("docker") && !line.startsWith("docker exec npm")
    );
    expect(order.slice(order.indexOf("docker exec // release"))).toEqual([
      "docker exec // release",
      "docker exec // pins",
      "docker exec // pins",
      "docker exec // notify",
      "docker exec // pins",
      "docker restart",
      "docker exec // probe",
      "docker exec // pins",
    ]);
  }, 120_000);

  test("停机容器用同镜像准备新依赖，换树后才拉起", async () => {
    const run = await runDeploy({
      running: false,
      head: OLD_REV,
      probes: ["ok"],
      pins: "bad",
      lock: LOCK,
      prepare: { install: "ok" },
    });
    expect(run.prepareCodes).toEqual([0]);
    expect(run.code).toBe(0);
    expect(run.calls).toContain("docker isolated timeout");
    expect(run.calls).toContain("start with new");
    expect(run.calls).toContain(`start release {"revision":"${NEW_REV}"}`);
    expect(count(run.calls, "docker start")).toBe(1);
    expect(count(run.calls, "docker restart")).toBe(0);
    expect(run.tree).toEqual({ current: "new", previous: "old", next: null });
  }, 120_000);

  for (const release of ["fail", "invalid"] as const)
    test(`停机容器元数据生成异常（${release}）时还原代码、锁和依赖，不启动业务`, async () => {
      const run = await runDeploy({
        running: false,
        head: OLD_REV,
        probes: [],
        pins: "bad",
        lock: LOCK,
        prepare: { install: "ok" },
        release,
      });
      expect(run.prepareCodes).toEqual([0]);
      expect(run.code).toBe(1);
      expect(run.calls).toContain("docker exec // release");
      expect(count(run.calls, "docker start")).toBe(0);
      expect(count(run.calls, "docker restart")).toBe(0);
      expect(run.head).toBe(OLD_REV);
      expect(run.release).toBe(`{"revision":"${OLD_REV}"}`);
      expect(run.lock).toBe(OLD_LOCK);
      expect(run.tree).toEqual({ current: "old", previous: null, next: "new" });
    }, 120_000);

  test("停机时新依赖未通过导入核对，不拉起也不更换旧树", async () => {
    const run = await runDeploy({
      running: false,
      head: OLD_REV,
      probes: [],
      pins: "bad",
      lock: LOCK,
      prepare: { install: "ok", smoke: "fail" },
    });
    expect(run.prepareCodes).toEqual([1]);
    expect(run.code).toBe(1);
    expect(run.head).toBe(OLD_REV);
    expect(count(run.calls, "docker start")).toBe(0);
    expect(run.tree.current).toBe("old");
  }, 120_000);

  test("准备那一步的清单：锁根条目的直接依赖加获验修订的 overrides", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: [],
      pins: "bad",
      lock: LOCK,
      prepare: { install: "ok", smoke: "fail" },
    });
    expect(run.nextManifest).toEqual({
      private: true,
      dependencies: { elysia: "1.4.30" },
      overrides: { "follow-redirects": ">=1.16.2" },
    });
  }, 120_000);

  test("现有依赖已一致：准备那一步什么都不装", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["ok"],
      pins: "ok",
      lock: LOCK,
      prepare: { install: "ok" },
    });
    expect(run.prepareCodes).toEqual([0]);
    expect(run.prepareOutput).toContain("无需准备");
    expect(run.calls.some((line) => line.startsWith("docker exec npm ci"))).toBe(false);
    expect(run.code).toBe(0);
    expect(run.tree).toEqual({ current: "new", previous: null, next: null });
  }, 120_000);

  for (const failure of ["install", "smoke"] as const)
    test(`${failure === "install" ? "npm ci 失败" : "导入冒烟不过"}：不写就绪标记，部署照旧在重启前中止`, async () => {
      const run = await runDeploy({
        running: true,
        head: OLD_REV,
        probes: [],
        pins: "bad",
        lock: LOCK,
        prepare: failure === "install" ? { install: "fail" } : { install: "ok", smoke: "fail" },
      });
      expect(run.prepareCodes).toEqual([1]);
      expect(run.code).toBe(1);
      expect(run.output).toContain("线上进程未重启");
      expect(count(run.calls, "docker restart")).toBe(0);
      expect(count(run.calls, "docker exec // notify")).toBe(0);
      expect(run.head).toBe(OLD_REV);
      expect(run.lock).toBe(OLD_LOCK);
      expect(run.tree.current).toBe("old");
    }, 120_000);

  test("换上新树后起不来：代码、锁与依赖一起换回，再拉起一次", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["fail", "ok"],
      pins: "bad",
      lock: LOCK,
      prepare: { install: "ok" },
    });
    expect(run.code).toBe(1);
    expect(run.output).toContain("运行时依赖已换回");
    expect(run.output).toContain("已自动回到上一修订并恢复服务");
    expect(run.calls.filter((line) => line.startsWith("restart with"))).toEqual([
      "restart with new",
      "restart with old",
    ]);
    expect(run.head).toBe(OLD_REV);
    expect(run.lock).toBe(OLD_LOCK);
    // 新树放回临时目录：排除原因后重跑可以直接复用。
    expect(run.tree).toEqual({ current: "old", previous: null, next: "new" });
  }, 120_000);

  test("同一枚锁准备两次：第二次复用备好的树，不再下载", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["ok"],
      pins: "bad",
      lock: LOCK,
      prepare: { install: "ok", runs: 2 },
    });
    expect(run.prepareCodes).toEqual([0, 0]);
    expect(run.prepareOutput).toContain("复用");
    expect(run.calls.filter((line) => line.startsWith("docker exec npm ci"))).toHaveLength(1);
    expect(run.code).toBe(0);
    expect(run.tree.current).toBe("new");
  }, 120_000);

  test("回滚到旧修订：上一次换下来的旧树正好对得上，改名复用不下载", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["ok"],
      pins: "bad",
      lock: LOCK,
      prepare: { install: "ok" },
      previousTree: "new",
    });
    expect(run.prepareOutput).toContain("改名复用");
    expect(run.calls.some((line) => line.startsWith("docker exec npm ci"))).toBe(false);
    expect(run.code).toBe(0);
    expect(run.tree).toEqual({ current: "new", previous: "old", next: null });
  }, 120_000);

  test("换下来的旧树对不上本轮：先清掉再装，不占第三份空间", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: ["ok"],
      pins: "bad",
      lock: LOCK,
      prepare: { install: "ok" },
      previousTree: "old",
    });
    expect(run.prepareOutput).toContain("清理上一次换下来的旧依赖树");
    expect(run.calls.filter((line) => line.startsWith("docker exec npm ci"))).toHaveLength(1);
    expect(run.code).toBe(0);
    expect(run.tree).toEqual({ current: "new", previous: "old", next: null });
  }, 120_000);

  test("锁本体没有送达：准备那一步不装，部署在重启前中止", async () => {
    const run = await runDeploy({
      running: true,
      head: OLD_REV,
      probes: [],
      pins: "bad",
      lock: { uploaded: "corrupt", hadPrevious: true },
      prepare: { install: "ok" },
      previousTree: "old",
    });
    expect(run.prepareCodes).toEqual([1]);
    expect(run.tree.previous).toBe("old");
    expect(run.calls.some((line) => line.startsWith("docker exec npm ci"))).toBe(false);
    expect(run.code).toBe(1);
    expect(count(run.calls, "docker restart")).toBe(0);
    expect(run.tree.current).toBe("old");
  }, 120_000);
});
