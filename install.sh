#!/usr/bin/env bash
# AI LaTeX Studio · 一键安装引导
#
# 作用：检查 git / Node 并按系统自动安装 → clone 仓库 → cd 进去 → 直接运行 ./setup.sh
#
# 用法（本地）:
#   ./install.sh [--start] [--force] [--dir <安装目录>] [--repo <仓库地址>] [--branch <分支>]
#
# 一键（README 提供）:
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/chinartcn/ai-latex-studio/main/install.sh)"
#
# 可选环境变量:
#   INSTALL_DIR   安装目录，默认 $HOME/ai-latex-studio
#   REPO_URL      git 仓库地址，默认 GitHub
#   BRANCH        分支，默认 main
#   SKIP_NODE_INSTALL=1 / SKIP_TEX_INSTALL=1  透传给 setup.sh
set -euo pipefail

DEFAULT_DIR="${INSTALL_DIR:-${HOME:-$PWD}/ai-latex-studio}"
INSTALL_DIR="$DEFAULT_DIR"
REPO_URL="${REPO_URL:-https://github.com/chinartcn/ai-latex-studio.git}"
BRANCH="${BRANCH:-main}"
SETUP_ARGS=()

info() { printf '\033[1;34m[info]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[ ok ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31m[fail]\033[0m %s\n' "$*"; }
has()  { command -v "$1" >/dev/null 2>&1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --dir)    INSTALL_DIR="${2:?--dir 需要目录参数}"; shift 2 ;;
    --repo)   REPO_URL="${2:?--repo 需要仓库地址}"; shift 2 ;;
    --branch) BRANCH="${2:?--branch 需要分支名}"; shift 2 ;;
    --start|--force) SETUP_ARGS+=("$1"); shift ;;
    -h|--help)
      echo "用法: ./install.sh [--start] [--force] [--dir <目录>] [--repo <地址>] [--branch <分支>]"
      echo "  --start  安装完成后直接启动"
      echo "  --force  忽略 .setup.ok，强制重新配置"
      exit 0 ;;
    *) err "未知参数: $1（可用 --start / --force / --dir / --repo / --branch）"; exit 1 ;;
  esac
done

OS="$(uname -s 2>/dev/null || echo unknown)"
ARCH="$(uname -m 2>/dev/null || echo unknown)"
IS_TERMUX=0
case "${PREFIX:-}" in *com.termux*) IS_TERMUX=1 ;; esac
IS_WIN_SHELL=0
case "$OS" in MINGW*|MSYS*|CYGWIN*) IS_WIN_SHELL=1 ;; esac

echo
echo "  AI LaTeX Studio · 安装引导"
echo "  ----------------------------------------"
info "系统：$OS $ARCH$([ "$IS_TERMUX" = 1 ] && echo ' · Termux')"
info "安装目录：$INSTALL_DIR"

SUDO=""
if [ "$(id -u)" -ne 0 ] && has sudo; then SUDO="sudo"; fi

pm_install() {
  if has apt-get; then
    $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y "$@"
  elif has dnf; then $SUDO dnf install -y "$@"
  elif has yum; then $SUDO yum install -y "$@"
  elif has pacman; then $SUDO pacman -S --noconfirm --needed "$@"
  elif has zypper; then $SUDO zypper --non-interactive install "$@"
  elif has apk; then $SUDO apk add --no-cache "$@"
  elif has brew; then brew install "$@"
  elif has pkg; then $SUDO pkg install -y "$@"
  else return 1
  fi
}

# ---------- git ----------
if ! has git; then
  info "未检测到 git，尝试自动安装…"
  if [ "$IS_TERMUX" = 1 ] && has pkg; then
    pkg install -y git || warn "Termux 安装 git 失败"
  elif [ "$IS_WIN_SHELL" = 1 ] && has winget; then
    winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements || warn "winget 安装 Git 失败"
  else
    pm_install git || warn "自动安装 git 失败"
  fi
fi
if ! has git; then
  err "缺少 git，无法拉取源码。请手动安装后重试："
  echo "      Debian/Ubuntu: sudo apt install git"
  echo "      Fedora:        sudo dnf install git"
  echo "      Arch:          sudo pacman -S git"
  echo "      macOS:         brew install git"
  echo "      Termux:        pkg install git"
  exit 1
fi
ok "git $(git --version 2>/dev/null | awk '{print $3}')"

# ---------- Node.js / npm ----------
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
node_ok() { has node && has npm && [ "$(node_major)" -ge 18 ]; }

if ! node_ok; then
  if [ "${SKIP_NODE_INSTALL:-0}" = "1" ]; then
    warn "未检测到 Node >= 18，已按 SKIP_NODE_INSTALL=1 跳过自动安装"
  else
    info "未检测到 Node >= 18，尝试自动安装…"

    # 1) nvm（Linux/macOS 通用）
    if has curl || has wget; then
      export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
      if [ ! -s "$NVM_DIR/nvm.sh" ]; then
        if has curl; then
          curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh -o /tmp/ailatex-nvm.sh || true
        else
          wget -qO /tmp/ailatex-nvm.sh https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh || true
        fi
        if [ -s /tmp/ailatex-nvm.sh ]; then
          bash /tmp/ailatex-nvm.sh >/dev/null 2>&1 || warn "nvm 安装脚本执行失败"
        fi
        rm -f /tmp/ailatex-nvm.sh
      fi
      if [ -s "$NVM_DIR/nvm.sh" ]; then
        # shellcheck disable=SC1090,SC1091
        . "$NVM_DIR/nvm.sh"
        nvm install 20 >/dev/null 2>&1 && nvm use 20 >/dev/null 2>&1 || warn "nvm 安装 Node 20 失败"
      fi
    fi

    # 2) 系统包管理器 / Homebrew / Termux / winget
    if ! node_ok; then
      if [ "$IS_TERMUX" = 1 ] && has pkg; then
        pkg install -y nodejs-lts || pkg install -y nodejs || warn "Termux Node 安装失败"
      elif has brew; then
        brew install node || warn "brew 安装 node 失败"
      elif [ "$IS_WIN_SHELL" = 1 ] && has winget; then
        winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements || warn "winget 安装 Node 失败"
      else
        pm_install nodejs npm || pm_install node || warn "包管理器安装 Node 失败"
      fi
    fi

    if ! node_ok; then
      err "无法自动安装 Node >= 18。请手动安装后重试："
      echo "      https://nodejs.org/ 或 https://github.com/nvm-sh/nvm"
      [ "$IS_TERMUX" = 1 ] && echo "      Termux: pkg install nodejs-lts"
      exit 1
    fi
  fi
fi
if node_ok; then ok "Node $(node -v) / npm $(npm -v)"; else warn "Node 版本仍低于 18，后续可能失败"; fi

# ---------- clone ----------
PARENT="$(dirname "$INSTALL_DIR")"
mkdir -p "$PARENT"

if [ -d "$INSTALL_DIR/.git" ]; then
  info "目录已存在且是 git 仓库，跳过 clone：$INSTALL_DIR"
  ( cd "$INSTALL_DIR" && git pull --ff-only ) || warn "git pull 失败（可能有本地改动），继续使用当前代码"
elif [ -e "$INSTALL_DIR" ] && [ -n "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
  err "目标目录已存在且不是 git 仓库：$INSTALL_DIR"
  echo "      请换一个目录：./install.sh --dir ~/ai-latex-studio-2"
  echo "      或删除该目录后重试。"
  exit 1
else
  info "克隆源码：$REPO_URL（分支 $BRANCH）"
  CLONED=0
  # 默认 GitHub 仓库直连失败时，自动尝试 Gitee 镜像与 GitHub 加速镜像；自定义仓库只用自己的地址
  URLS=("$REPO_URL")
  case "$REPO_URL" in
    "https://github.com/chinartcn/ai-latex-studio.git"|"https://github.com/chinartcn/ai-latex-studio")
      URLS+=(
        "https://gitee.com/gitrtcn/ai-latex-studio.git"
        "https://gh-proxy.com/https://github.com/chinartcn/ai-latex-studio.git"
        "https://ghfast.top/https://github.com/chinartcn/ai-latex-studio.git"
      ) ;;
  esac
  for url in "${URLS[@]}"; do
    [ -n "$url" ] || continue
    if git clone --depth 1 --branch "$BRANCH" "$url" "$INSTALL_DIR"; then
      CLONED=1
      ok "源码已克隆到 $INSTALL_DIR"
      break
    fi
    warn "克隆失败：$url"
    rm -rf "$INSTALL_DIR"
  done
  if [ "$CLONED" != "1" ]; then
    err "源码克隆失败。请检查网络，或指定镜像仓库后重试："
    echo "      REPO_URL=https://gitee.com/gitrtcn/ai-latex-studio.git ./install.sh"
    exit 1
  fi
fi

cd "$INSTALL_DIR"
if [ ! -f setup.sh ]; then
  err "$INSTALL_DIR 中没有 setup.sh，源码可能不完整。"
  exit 1
fi

chmod +x setup.sh start.sh update.sh 2>/dev/null || true

# ---------- 交给 setup.sh ----------
info "进入 $INSTALL_DIR，开始运行 ./setup.sh …"
echo
exec ./setup.sh ${SETUP_ARGS[@]+"${SETUP_ARGS[@]}"}
