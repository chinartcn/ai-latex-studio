#!/usr/bin/env bash
# AI LaTeX Studio · 命令行更新
# 与网页「设置 → 检查更新 → 立即更新」执行同一套流程：
#   git pull --ff-only → 依据 src/info.json 判断变更文件是否涉及 UI 决定是否 npm run build → 重启服务
#
# 用法: ./update.sh
# 可选环境变量: PORT=3000（与 .env / 启动时的端口一致）
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
PORT="${PORT:-3000}"
BASE="http://127.0.0.1:${PORT}"

info() { printf '\033[1;34m[info]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[ ok ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31m[fail]\033[0m %s\n' "$*"; }
has()  { command -v "$1" >/dev/null 2>&1; }

echo
echo "  AI LaTeX Studio · 更新"
echo "  ----------------------------------------"

if ! has git || ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  err "当前目录不是 git 仓库（或未安装 git），无法更新。"
  exit 1
fi

META_DISABLED="$(node -e '
try {
  const m = JSON.parse(require("fs").readFileSync("update.json","utf8"));
  process.stdout.write((m.disabled === true || m.update === false) ? "1" : "0");
} catch {}' 2>/dev/null || true)"
if [ "$META_DISABLED" = "1" ]; then
  REASON="$(node -e '
try {
  const m = JSON.parse(require("fs").readFileSync("update.json","utf8"));
  process.stdout.write(m.reason || "");
} catch {}' 2>/dev/null || true)"
  err "${REASON:-当前版本为离线发行版，不支持在线更新。}"
  exit 1
fi

health() { curl -fsS --max-time 2 "$BASE/api/health" >/dev/null 2>&1; }

json_field() {
  # 用法: curl ... | json_field version
  node -e '
let s="";
process.stdin.on("data",d=>s+=d);
process.stdin.on("end",()=>{
  try {
    const j=JSON.parse(s);
    const v=String(process.argv[1]||"").split(".").reduce((o,k)=>o==null?o:o[k],j);
    process.stdout.write(v==null?"":String(v));
  } catch {}
});' "$1"
}

print_status() {
  # 参数 $1 = 已打印的日志条数；把新日志打到 stdout，最后一行输出状态标记
  node -e '
let s="";
process.stdin.on("data",d=>s+=d);
process.stdin.on("end",()=>{
  let j;
  try { j=JSON.parse(s); } catch { process.exit(0); }
  const logs=Array.isArray(j.logs)?j.logs:[];
  const off=Number(process.argv[1]||0);
  for (const line of logs.slice(off)) console.log(line);
  const sep="\u001f";
  const msg=String(j.phase||"")+sep+String(j.message||"")+sep+String(j.error||"")+sep+String(logs.length);
  process.stdout.write("@@ORE_STATUS@@"+sep+msg+"\n");
});' "$1"
}

# ---------- 1. 服务在运行：完全复用网页按钮的后端流程 ----------
if has curl && health; then
  BEFORE_VERSION="$(curl -fsS --max-time 3 "$BASE/api/about" 2>/dev/null | json_field version || true)"
  info "检测到运行中的服务（$BASE，当前版本 ${BEFORE_VERSION:-未知}）"
  info "调用 /api/update/apply（与网页「立即更新」相同流程）…"

  RESP="$(curl -fsS --max-time 10 -X POST "$BASE/api/update/apply" \
    -H 'Content-Type: application/json' -d '{}' 2>/dev/null || true)"
  if [ -z "$RESP" ]; then
    err "调用更新接口失败，请确认服务是否正常：$BASE"
    exit 1
  fi
  if [ "$(printf '%s' "$RESP" | json_field ok)" != "true" ]; then
    err "更新未启动：$(printf '%s' "$RESP" | json_field error)"
    exit 1
  fi

  LAST=0
  LAST_MSG=""
  FINAL=""
  SECONDS=0
  while :; do
    STATUS="$(curl -fsS --max-time 3 "$BASE/api/update/status" 2>/dev/null || true)"
    if [ -z "$STATUS" ]; then
      info "服务暂时不可达（正在重启）…"
      FINAL="restart"
      break
    fi
    OUT="$(printf '%s' "$STATUS" | print_status "$LAST" || true)"
    LINE="$(printf '%s\n' "$OUT" | grep '^@@ORE_STATUS@@' | tail -n1 || true)"
    printf '%s\n' "$OUT" | grep -v '^@@ORE_STATUS@@' || true
    if [ -n "$LINE" ]; then
      IFS=$'\x1f' read -r TAG PHASE MESSAGE ERROR COUNT <<< "$LINE"
      [ "$TAG" = "@@ORE_STATUS@@" ] || continue
      LAST="${COUNT:-$LAST}"
      if [ -n "$MESSAGE" ] && [ "$MESSAGE" != "$LAST_MSG" ]; then
        info "$MESSAGE"
        LAST_MSG="$MESSAGE"
      fi
      case "$PHASE" in
        done)  FINAL="done"; break ;;
        error) FINAL="error"; break ;;
        restarting) FINAL="restart" ;;
      esac
    fi
    if [ "$SECONDS" -gt 900 ]; then
      warn "等待更新超过 15 分钟，停止轮询。可稍后刷新页面或查看服务日志。"
      FINAL="timeout"
      break
    fi
    sleep 1
  done

  if [ "$FINAL" = "error" ]; then
    err "更新失败：${ERROR:-未知错误}"
    exit 1
  fi

  if [ "$FINAL" = "restart" ] || ! health; then
    info "等待服务重启…"
    UP=0
    for _ in $(seq 1 180); do
      if health; then UP=1; break; fi
      sleep 1
    done
    if [ "$UP" != "1" ]; then
      err "服务未在 180 秒内恢复。请查看终端日志，或手动运行 ./start.sh"
      exit 1
    fi
  fi

  AFTER_VERSION="$(curl -fsS --max-time 3 "$BASE/api/about" 2>/dev/null | json_field version || true)"
  if [ -n "$AFTER_VERSION" ] && [ "$AFTER_VERSION" != "$BEFORE_VERSION" ]; then
    ok "更新完成：${BEFORE_VERSION:-?} → $AFTER_VERSION"
  else
    ok "更新完成（版本 ${AFTER_VERSION:-$BEFORE_VERSION}）"
  fi
  exit 0
fi

# ---------- 2. 服务未运行：离线更新（pull + 按需构建）----------
warn "未检测到运行中的服务（$BASE），改为离线更新：git pull + 按需构建。"
warn "更新完成后运行 ./start.sh 启动。"

BEFORE="$(git rev-parse HEAD)"
info "当前提交 ${BEFORE:0:10}，执行 git pull --ff-only …"
if ! git pull --ff-only; then
  err "git pull 失败：可能有未提交改动、分支未跟踪远端或网络问题。"
  echo "      处理建议：git status 查看改动；必要时 git stash 后重试。"
  exit 1
fi
AFTER="$(git rev-parse HEAD)"

if [ "$BEFORE" = "$AFTER" ]; then
  ok "已是最新版本，无需更新。"
  exit 0
fi
ok "已更新到提交 ${AFTER:0:10}"

FILES="$(git diff --name-only "$BEFORE..$AFTER" | sed '/^$/d')"
COUNT="$(printf '%s\n' "$FILES" | grep -c . || true)"
COUNT="${COUNT:-0}"
info "变更文件 $COUNT 个"
printf '%s\n' "$FILES" | head -n 40 | sed 's/^/       /'
if [ "$COUNT" -gt 40 ]; then echo "       …另有 $((COUNT - 40)) 个文件"; fi

if printf '%s\n' "$FILES" | grep -Eq '^(package\.json|package-lock\.json)$'; then
  info "依赖清单有变化，执行 npm install …"
  if ! npm install --no-audit --no-fund; then
    warn "npm install 失败，请检查网络 / npm 镜像后手动重试"
  fi
fi

# 与 src/update.js 保持一致：依据 src/info.json 判断变更文件是否涉及 UI（未列出的按目录约定兜底）
# node 的 stderr（UI 变更文件列表）直接显示到终端，stdout 作为 NEED_BUILD 结果
NEED_BUILD="$(printf '%s\n' "$FILES" | node -e '
let s = "";
process.stdin.on("data", (d) => (s += d));
process.stdin.on("end", () => {
  let info = {};
  try { info = JSON.parse(require("fs").readFileSync("src/info.json", "utf8")); } catch {}
  const UI_RE = /^(src\/client\/|index\.html$|vite\.config\.js$|src\/tailwind\.js$|src\/widget-runtime\.js$|src\/widgets\.js$)/;
  const files = s.split("\n").filter(Boolean);
  const ui = files.filter((f) => (info[f] && typeof info[f].ui === "boolean") ? info[f].ui : UI_RE.test(f));
  if (ui.length) console.error("UI 变更文件: " + ui.slice(0, 20).join("、") + (ui.length > 20 ? " …" : ""));
  process.stdout.write(ui.length ? "1" : "0");
});')"

if [ "$NEED_BUILD" = "1" ]; then
  info "依据 src/info.json：本次变更涉及 UI，构建前端（npm run build）…"
  if ! npm run build; then
    err "前端构建失败，请检查上方报错。"
    exit 1
  fi
  ok "前端构建完成：dist/"
else
  info "依据 src/info.json：本次变更均不涉及 UI，跳过构建。"
fi

ok "更新完成。运行 ./start.sh 启动服务。"
