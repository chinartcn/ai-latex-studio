#!/usr/bin/env bash
# AI LaTeX Studio · 一键配置
# 用法: ./setup.sh [--start]
# 可选环境变量: SKIP_TEX_INSTALL=1 / SKIP_NODE_INSTALL=1
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

AUTO_START=0
for arg in "$@"; do
  case "$arg" in
    --start) AUTO_START=1 ;;
    -h|--help) echo "用法: ./setup.sh [--start]"; exit 0 ;;
    *) echo "未知参数: $arg（可用 --start / --help）"; exit 1 ;;
  esac
done

info() { printf '\033[1;34m[info]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[ ok ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*"; }
has()  { command -v "$1" >/dev/null 2>&1; }
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

echo
echo "  AI LaTeX Studio · 一键配置"
echo "  ----------------------------------------"

# ---------- 1. Node.js / npm ----------
if ! has node || ! has npm || [ "$(node_major)" -lt 18 ]; then
  if [ "${SKIP_NODE_INSTALL:-0}" = "1" ]; then
    warn "未检测到 Node >= 18，已按 SKIP_NODE_INSTALL=1 跳过自动安装"
  else
    info "未检测到 Node >= 18，尝试通过 nvm 安装 Node 20"
    export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
    if [ ! -s "$NVM_DIR/nvm.sh" ]; then
      if has curl; then
        curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh -o /tmp/ailatex-nvm.sh
      elif has wget; then
        wget -qO /tmp/ailatex-nvm.sh https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh
      else
        warn "缺少 curl/wget，无法自动安装 Node。请手动安装 Node >= 18 后重跑本脚本"
        exit 1
      fi
      bash /tmp/ailatex-nvm.sh || { warn "nvm 安装失败，请手动安装 Node >= 18"; exit 1; }
      rm -f /tmp/ailatex-nvm.sh
    fi
    # shellcheck disable=SC1090,SC1091
    . "$NVM_DIR/nvm.sh"
    nvm install 20 || { warn "Node 20 安装失败，请手动安装"; exit 1; }
    nvm use 20 >/dev/null
  fi
fi

if has node && has npm && [ "$(node_major)" -ge 18 ]; then
  ok "Node $(node -v) / npm $(npm -v)"
else
  warn "Node 环境仍不满足 >= 18，后续 npm install 可能失败"
fi

# ---------- 2. npm 依赖 ----------
info "安装 npm 依赖（React / Vite / Showdown / KaTeX / oreui-web / express）…"
npm install --no-audit --no-fund
ok "npm 依赖就绪"

# node-tectonic 的引擎二进制在平台包 node-tectonic-<os>-<arch> 里，
# 它是 optionalDependency，可能被 --omit=optional 或镜像缺失静默跳过。
if [ -z "${PREFIX:-}" ] || [ "${PREFIX#*com.termux}" = "$PREFIX" ]; then
  if node -e "require.resolve('node-tectonic')" >/dev/null 2>&1; then
    if ! node -e "try{const t=require('node-tectonic');process.exit(t.binaryPath()&&require('fs').existsSync(t.binaryPath())?0:1)}catch(e){process.exit(1)}" >/dev/null 2>&1; then
      PLATFORM_PKG="$(node -e "try{process.stdout.write(require('node-tectonic').platformPackageName()||'')}catch(e){}" 2>/dev/null)"
      if [ -n "$PLATFORM_PKG" ]; then
        info "补齐 Tectonic 平台二进制：$PLATFORM_PKG …"
        npm install --no-save "$PLATFORM_PKG" --no-audit --no-fund \
          || warn "平台包 $PLATFORM_PKG 安装失败，TikZ / neuralnetwork 图形将无法编译"
      fi
    fi
  fi
fi

# ---------- 2.5 预置 Tectonic 宏包缓存（离线可用）----------
if [ -f vendor/tectonic-bundle-cache.zip ]; then
  mkdir -p cache/tex/Tectonic
  if has unzip; then
    unzip -q -o vendor/tectonic-bundle-cache.zip -d cache/tex/Tectonic
    ok "已解压预置 Tectonic 宏包缓存（TikZ / pgfplots / neuralnetwork）"
  elif has busybox && busybox --list 2>/dev/null | grep -qx unzip; then
    busybox unzip -q -o vendor/tectonic-bundle-cache.zip -d cache/tex/Tectonic
    ok "已解压预置 Tectonic 宏包缓存"
  elif has python3; then
    python3 -m zipfile -e vendor/tectonic-bundle-cache.zip cache/tex/Tectonic
    ok "已解压预置 Tectonic 宏包缓存"
  else
    warn "缺少 unzip，无法解压预置缓存；Termux 可运行 pkg install unzip 后重试"
  fi
fi

# ---------- 3. 构建前端（Vite → dist/）----------
info "构建前端 React 单页（含 KaTeX 字体与 oreui-web 样式）…"
npm run build
if [ -f dist/index.html ]; then
  ok "前端已构建：dist/"
else
  warn "未生成 dist/index.html，请检查上方 Vite 报错"
fi

# ---------- 4. 运行时目录与 .env ----------
mkdir -p data cache
if [ ! -f .env ]; then
  cp .env.example .env
  ok "已生成 .env（请填入 OPENAI_API_KEY）"
else
  info ".env 已存在，保持原样"
fi

# ---------- 5. TeX 工具链 ----------
install_tex() {
  if has latex && has dvisvgm; then
    ok "TeX 工具链：latex + dvisvgm"
    return 0
  fi
  if has pdflatex && has pdftocairo; then
    ok "TeX 工具链：pdflatex + pdftocairo"
    return 0
  fi
  if has tectonic && has pdftocairo; then
    ok "TeX 工具链：tectonic + pdftocairo"
    return 0
  fi
  if has tectonic && has pdf2svg; then
    ok "TeX 工具链：tectonic + pdf2svg"
    return 0
  fi
  # npm 内置 Tectonic（node-tectonic）优先，无需安装系统 TeX Live
  if node -e "const t=require('node-tectonic');process.exit(require('fs').existsSync(t.binaryPath())?0:1)" >/dev/null 2>&1; then
    if has pdftocairo; then
      ok "TeX 工具链：node-tectonic（npm 内置）+ pdftocairo"
      return 0
    fi
    if has pdf2svg; then
      ok "TeX 工具链：node-tectonic（npm 内置）+ pdf2svg"
      return 0
    fi
    warn "已内置 node-tectonic，但缺少 PDF→SVG 转换工具；请安装 poppler-utils（pdftocairo）"
  fi
  if [ "${SKIP_TEX_INSTALL:-0}" = "1" ]; then
    warn "已跳过 TeX 安装：公式可用，TikZ / neuralnetwork 图形将以源码展示"
    return 0
  fi

  if has pkg && [ -n "${PREFIX:-}" ] && [ "${PREFIX#*com.termux}" != "$PREFIX" ]; then
    info "检测到 Termux，安装 tectonic + poppler（提供 pdftocairo）…"
    if pkg install -y tectonic poppler; then
      ok "Termux TeX 工具链安装完成：tectonic + pdftocairo"
      return 0
    fi
    warn "tectonic 包不可用（32 位 android-arm 常见），尝试安装 texlive + poppler…"
    if pkg install -y texlive poppler; then
      ok "Termux TeX 工具链安装完成：pdflatex + pdftocairo"
    else
      warn "Termux 软件包安装失败，可手动尝试：pkg install texlive poppler"
    fi
    return 0
  fi

  if has apt-get; then
    SUDO=""
    if [ "$(id -u)" -ne 0 ]; then
      if has sudo; then SUDO="sudo"; else
        warn "无 root/sudo 权限，跳过 TeX 安装；可之后手动安装或重跑 SKIP_TEX_INSTALL=1 ./setup.sh"
        return 0
      fi
    fi
    info "安装 TeX Live（约数百 MB，首次可能需要几分钟）…"
    if ! $SUDO apt-get update -qq; then warn "apt-get update 失败，继续尝试安装"; fi
    if $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y \
        texlive-latex-base texlive-latex-recommended texlive-latex-extra \
        texlive-pictures texlive-fonts-recommended poppler-utils; then
      ok "TeX Live 安装完成"
    else
      warn "TeX Live 安装失败，服务仍可启动（公式可用，图形降级为源码）"
      return 0
    fi
    $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y dvisvgm >/dev/null 2>&1 || true
  elif has brew; then
    warn "macOS 请手动执行："
    echo "       brew install --cask basictex"
    echo "       sudo tlmgr update --self"
    echo "       sudo tlmgr install standalone preview pgfplots dvisvgm poppler"
  else
    warn "未识别的包管理器，请手动安装 TeX Live（latex + dvisvgm，或 pdflatex + pdftocairo）"
  fi
}
install_tex

# ---------- 6. 冒烟测试：内置 neuralnetwork.sty 能否编译成 SVG ----------
smoke_test() {
  if ! (has latex && has dvisvgm); then return 0; fi
  local tmp
  tmp="$(mktemp -d)"
  cat > "$tmp/smoke.tex" <<'TEX'
\documentclass[dvisvgm,preview,border=4pt]{standalone}
\usepackage{tikz}
\usepackage{neuralnetwork}
\begin{document}
\begin{neuralnetwork}[height=3, layerspacing=24mm]
  \inputlayer[count=2, title={Input}]
  \hiddenlayer[count=3, title={Hidden}]
  \linklayers
  \outputlayer[count=1, title={Output}]
  \linklayers
\end{neuralnetwork}
\end{document}
TEX
  if (cd "$tmp" && TEXINPUTS="$ROOT/tex:" latex -no-shell-escape \
        -interaction=nonstopmode -halt-on-error -output-directory="$tmp" smoke.tex \
        >/dev/null 2>&1 \
      && dvisvgm --exact --zoom=-1 -o smoke.svg smoke.dvi >/dev/null 2>&1) \
      && [ -s "$tmp/smoke.svg" ]; then
    ok "冒烟测试通过：TikZ + neuralnetwork → SVG"
  else
    warn "冒烟测试未通过（可能缺少宏包/字体）；服务仍可启动，图形块会展示编译日志"
  fi
  rm -rf "$tmp"
}
smoke_test

# ---------- 7. 完成 ----------
echo
ok "配置完成"
echo "  1) 编辑 .env 填入 OPENAI_API_KEY，或启动后在网页右上角「设置」里填写"
echo "  2) 运行 ./start.sh（等价于 npm start；会自动检查 dist/）"
echo "  3) 浏览器打开 http://localhost:3000"
echo "  开发时可用 npm run dev（Vite 5173，/api 已代理到 3000）"
echo

if [ "$AUTO_START" = "1" ]; then
  exec ./start.sh
fi
