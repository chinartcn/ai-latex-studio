#!/usr/bin/env bash
# AI LaTeX Studio · 全局指令 last
# 由 setup.sh 注册到 PATH（wrapper 转发到本文件），随仓库更新。
#
# 用法:
#   last start              启动服务并尝试打开浏览器（约等于 cd 项目 && npm start）
#   last update             执行项目更新脚本 update.sh
#   last build              构建前端（npm run build）
#   last -v | --version     版本、介绍与链接
#   last -s | --session     会话管理（list / del <id>）
#   last mcp                查看 MCP 服务器配置
#   last help               帮助
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"  # 会话/MCP 等子命令按项目目录读取 data/
PORT="${PORT:-3000}"
URL="http://localhost:${PORT}"

info() { printf '\033[1;34m[info]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[ ok ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31m[fail]\033[0m %s\n' "$*"; }
has()  { command -v "$1" >/dev/null 2>&1; }

# ---------- 打开浏览器：先探测当前环境并优先用该环境方式，成功即停；全部失败静默 ----------
open_browser() {
  local os
  os="$(uname -s 2>/dev/null || echo unknown)"

  # Termux
  case "${PREFIX:-}" in
    *com.termux*)
      if has termux-open-url && termux-open-url "$URL" >/dev/null 2>&1; then return 0; fi
      if has termux-open && termux-open "$URL" >/dev/null 2>&1; then return 0; fi
      ;;
  esac

  # WSL
  if grep -qi microsoft /proc/version 2>/dev/null; then
    if has cmd.exe && cmd.exe /c start "" "$URL" >/dev/null 2>&1; then return 0; fi
    if has powershell.exe && powershell.exe -NoProfile -Command "Start-Process '$URL'" >/dev/null 2>&1; then return 0; fi
    if has explorer.exe && explorer.exe "$URL" >/dev/null 2>&1; then return 0; fi
  fi

  # Windows Git Bash / MSYS / Cygwin
  case "$os" in
    MINGW*|MSYS*|CYGWIN*)
      if has cmd && cmd //c start "" "$URL" >/dev/null 2>&1; then return 0; fi
      if has explorer && explorer "$URL" >/dev/null 2>&1; then return 0; fi
      ;;
  esac

  # macOS
  if [ "$os" = "Darwin" ]; then
    if has open && open "$URL" >/dev/null 2>&1; then return 0; fi
  fi

  # Linux 桌面：有图形显示时尝试常见打开器
  if [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; then
    local c
    for c in xdg-open gio kde-open x-www-browser www-browser; do
      if has "$c" && "$c" "$URL" >/dev/null 2>&1; then return 0; fi
    done
  fi

  # 兜底：不看环境变量再试一轮常见命令（个别环境不导出 DISPLAY）
  local c
  for c in xdg-open open; do
    if has "$c" && "$c" "$URL" >/dev/null 2>&1; then return 0; fi
  done

  return 0  # 全部失败：静默不动
}

cmd_start() {
  cd "$ROOT"
  info "启动 AI LaTeX Studio（$ROOT）…"
  # 等服务真正就绪（轮询 /api/health，最多 90 秒）再尝试打开浏览器；打开失败静默
  (
    for ((i = 0; i < 90; i++)); do
      if has curl; then
        curl -fsS --max-time 2 "$URL/api/health" >/dev/null 2>&1 && break
      else
        # 无 curl 时用 bash 内建 /dev/tcp 探测端口
        if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then exec 3>&- 3<&-; break; fi
      fi
      sleep 1
    done
    open_browser
  ) &
  exec bash "$ROOT/start.sh"
}

cmd_update() {
  exec bash "$ROOT/update.sh"
}

cmd_build() {
  info "构建前端（$ROOT · npm run build）…"
  exec npm run build
}

server_up() {
  has curl && curl -fsS --max-time 2 "$URL/api/health" >/dev/null 2>&1
}

cmd_kill() {
  info "停止 AI LaTeX Studio（端口 $PORT）…"
  # 1) 优雅关闭：服务端 /api/shutdown（仅本机），等待其自行退出
  if has curl; then
    curl -fsS --max-time 3 -X POST "$URL/api/shutdown" >/dev/null 2>&1 || true
  fi
  local i
  for ((i = 0; i < 8; i++)); do
    if ! server_up; then ok "服务已停止"; return 0; fi
    sleep 1
  done
  # 2) 未退出：按端口强杀（fuser / lsof，覆盖 Termux/Linux/macOS/Git Bash）
  if has fuser; then fuser -k "$PORT/tcp" >/dev/null 2>&1 || true; fi
  if has lsof; then
    local pids
    pids="$(lsof -ti "tcp:$PORT" -sTCP:LISTEN 2>/dev/null || true)"
    if [ -n "$pids" ]; then kill $pids 2>/dev/null || true; fi
  fi
  sleep 1
  if ! server_up; then ok "服务已停止"; return 0; fi
  warn "未能停止服务（端口 $PORT 仍在监听），请手动处理"
  return 0
}

cmd_version() {
  local ver
  ver="$(node -p "require('$ROOT/package.json').version" 2>/dev/null || echo unknown)"
  cat <<EOF
AI LaTeX Studio v$ver

AI 驱动的 LaTeX 展示引擎：React + Showdown + Ore UI · TikZ / neuralnetwork → SVG
支持多 AI 供应商、工具调用、交互组件与在线更新。

GitHub: https://github.com/chinartcn/ai-latex-studio
Gitee:  https://gitee.com/gitrtcn/ai-latex-studio
项目路径: $ROOT
EOF
}

cmd_session() {
  local sub="${1:-list}"
  case "$sub" in
    list|"")
      node -e '
const fs = require("fs"), path = require("path");
const dir = path.join(process.cwd(), "data", "conversations");
let files = [];
try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch {}
const rows = files.map((f) => {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    return { id: c.id || f.replace(/\.json$/, ""), title: c.title || "", count: Array.isArray(c.messages) ? c.messages.length : 0, updatedAt: c.updatedAt || "" };
  } catch { return null; }
}).filter(Boolean).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
if (!rows.length) { console.log("暂无会话（data/conversations 为空）"); process.exit(0); }
const pad = (s, n) => { s = String(s); return s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length); };
console.log(pad("ID", 20) + pad("消息", 6) + pad("更新时间", 22) + "标题");
for (const r of rows) {
  console.log(pad(r.id, 20) + pad(r.count, 6) + pad(String(r.updatedAt).slice(0, 19), 22) + r.title);
}
console.log("");
console.log("共 " + rows.length + " 个会话。删除指定会话：last -s del <id>");
' || err "读取会话失败"
      ;;
    del|rm)
      local id="${2:-}"
      if [ -z "$id" ]; then err "用法: last -s del <会话 id>"; exit 1; fi
      case "$id" in
        *[!a-zA-Z0-9_-]*) err "非法会话 id：$id"; exit 1 ;;
      esac
      local file="$ROOT/data/conversations/$id.json"
      if [ ! -f "$file" ]; then err "会话不存在：$id"; exit 1; fi
      rm -f "$file" && ok "已删除会话 $id（服务运行中请在网页内同步刷新）"
      ;;
    *)
      err "未知子命令：$sub"
      echo "用法: last -s [list | del <id>]"
      exit 1 ;;
  esac
}

cmd_mcp() {
  node -e '
const fs = require("fs"), path = require("path");
let s = {};
try { s = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "settings.json"), "utf8")); } catch {}
let list = [];
try { list = JSON.parse(s.MCP_SERVERS || "[]"); } catch {}
if (!Array.isArray(list) || !list.length) {
  console.log("尚未配置 MCP 服务器。");
} else {
  const pad = (x, n) => { x = String(x); return x.length >= n ? x.slice(0, n) : x + " ".repeat(n - x.length); };
  console.log(pad("名称", 18) + pad("状态", 8) + "地址");
  for (const m of list) {
    console.log(pad(m.name || m.id || "?", 18) + pad(m.enabled === false ? "停用" : "启用", 8) + (m.url || ""));
  }
  console.log("");
  console.log("共 " + list.length + " 个 MCP 服务器（token 不显示）。");
}
console.log("增删改请在网页「设置 → MCP」中操作，或编辑 data/settings.json 后重启服务。");
' || err "读取 MCP 配置失败"
}

cmd_help() {
  cat <<EOF
AI LaTeX Studio · last 指令

用法: last <命令>

  start              启动服务并尝试打开浏览器（约等于 cd 项目 && npm start）
  update             执行更新（git pull → 按 src/info.json 判断是否构建 → 重启）
  build              构建前端（约等于 cd 项目 && npm run build）
  kill               停止 last start 启动的服务（优雅关闭，失败按端口强杀）
  -v, --version      版本、介绍与链接
  -s, --session      会话管理：last -s 列出会话；last -s del <id> 删除会话
  mcp                查看 MCP 服务器配置
  help               显示本帮助

环境变量: PORT=3000（服务端口）
项目路径: $ROOT
EOF
}

case "${1:-help}" in
  start)             cmd_start ;;
  update)            cmd_update ;;
  build)             cmd_build ;;
  kill)              cmd_kill ;;
  -v|--version|version) cmd_version ;;
  -s|--session|session) shift; cmd_session "$@" ;;
  mcp)               cmd_mcp ;;
  -h|--help|help|"") cmd_help ;;
  *) err "未知命令：$1"; echo; cmd_help; exit 1 ;;
esac
