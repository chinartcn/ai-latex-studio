#!/usr/bin/env bash
# AI LaTeX Studio · 一键配置
# 用法: ./setup.sh [--start] [--force] [--last]
#
# 可选环境变量:
#   SKIP_TEX_INSTALL=1   跳过系统 TeX 探测/安装
#   SKIP_NODE_INSTALL=1  跳过 Node 自动安装
#
# 配置成功后会在项目根目录生成 .setup.ok；再次运行会被拒绝。
# 如需重新配置：删除 .setup.ok 或运行 ./setup.sh --force
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
SENTINEL="$ROOT/.setup.ok"

AUTO_START=0
FORCE=0
LAST_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --start) AUTO_START=1 ;;
    --force) FORCE=1 ;;
    --last) LAST_ONLY=1 ;;
    -h|--help)
      echo "用法: ./setup.sh [--start] [--force] [--last]"
      echo "  --start  配置完成后直接启动"
      echo "  --force  忽略 .setup.ok，强制重新配置"
      echo "  --last   只注册全局 last 指令（已安装但缺指令时用）"
      exit 0 ;;
    *) echo "未知参数: $arg（可用 --start / --force / --last / --help）"; exit 1 ;;
  esac
done

info() { printf '\033[1;34m[info]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[ ok ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31m[fail]\033[0m %s\n' "$*"; }
has()  { command -v "$1" >/dev/null 2>&1; }

# ---------- 注册全局 last 指令（last.sh → PATH wrapper） ----------
# 目录探测顺序：Termux $PREFIX/bin → /usr/local/bin（root）→ 已存在的 last 所在目录 → ~/.local/bin
register_last() {
  local src="$ROOT/last.sh"
  if [ ! -f "$src" ]; then
    warn "未找到 $src，跳过 last 指令注册"
    return 0
  fi
  chmod +x "$src" 2>/dev/null || true

  local candidates=()
  case "${PREFIX:-}" in *com.termux*) candidates+=("${PREFIX}/bin") ;; esac
  if [ "$(id -u)" = 0 ]; then candidates+=(/usr/local/bin); fi
  local existing
  existing="$(command -v last 2>/dev/null || true)"
  if [ -n "$existing" ]; then candidates+=("$(dirname "$existing")"); fi
  candidates+=("$HOME/.local/bin")

  local d wrapper
  for d in "${candidates[@]}"; do
    mkdir -p "$d" 2>/dev/null || true
    [ -d "$d" ] && [ -w "$d" ] || continue
    wrapper="$d/last"
    if printf '#!/usr/bin/env bash\nexec bash "%s" "$@"\n' "$src" > "$wrapper" 2>/dev/null; then
      chmod +x "$wrapper" 2>/dev/null || true
      ok "已注册全局指令：last → $wrapper"
      case ":$PATH:" in
        *":$d:"*) ;;
        *)
          warn "$d 不在 PATH；把下面一行加入 ~/.bashrc 或 ~/.profile 后重开终端："
          echo "export PATH=\"$d:\$PATH\"" ;;
      esac
      return 0
    fi
  done

  warn "自动注册失败，可手动执行："
  echo "  printf '#!/usr/bin/env bash\\nexec bash \"$src\" \"\\$@\"\\n' > /usr/local/bin/last && chmod +x /usr/local/bin/last"
  return 0
}

# ---------- 已安装但缺指令：只注册 last 后退出 ----------
if [ "$LAST_ONLY" = 1 ]; then
  echo
  echo "  AI LaTeX Studio · 注册全局 last 指令"
  echo "  ----------------------------------------"
  register_last
  if command -v last >/dev/null 2>&1; then
    ok "可用: last start / update / -v / -s / mcp"
  fi
  exit 0
fi

# ---------- 0. 已配置保护 ----------
if [ -f "$SENTINEL" ] && [ "$FORCE" != "1" ]; then
  warn "检测到 .setup.ok，本项目已经配置过。"
  echo "  开始使用：./start.sh"
  echo "  重新配置：删除 .setup.ok，或运行 ./setup.sh --force"
  exit 1
fi

echo
echo "  AI LaTeX Studio · 一键配置"
echo "  ----------------------------------------"

# ---------- 环境识别 ----------
OS="$(uname -s 2>/dev/null || echo unknown)"
ARCH="$(uname -m 2>/dev/null || echo unknown)"
KERNEL="$(uname -r 2>/dev/null || echo unknown)"
IS_TERMUX=0
case "${PREFIX:-}" in *com.termux*) IS_TERMUX=1 ;; esac
IS_WSL=0
grep -qi microsoft /proc/version 2>/dev/null && IS_WSL=1 || true
IS_WIN_SHELL=0
case "$OS" in MINGW*|MSYS*|CYGWIN*) IS_WIN_SHELL=1 ;; esac

info "系统：$OS $ARCH（内核 $KERNEL）$([ "$IS_WSL" = 1 ] && echo '· WSL')$([ "$IS_TERMUX" = 1 ] && echo '· Termux')"

if [ "$IS_WIN_SHELL" = 1 ]; then
  warn "检测到 Windows Git Bash/MSYS 环境。建议改用 WSL2 运行，或使用 Git Bash + 已安装的 Node/TeX。"
fi

node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
node_ok() { has node && has npm && [ "$(node_major)" -ge 18 ]; }

SUDO=""
if [ "$(id -u)" -ne 0 ] && has sudo; then SUDO="sudo"; fi

pm_install() {
  # 通用安装入口：$@ 为包名，具体包名由调用方按发行版传入
  if has apt-get; then
    $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y "$@"
  elif has dnf; then
    $SUDO dnf install -y "$@"
  elif has yum; then
    $SUDO yum install -y "$@"
  elif has pacman; then
    $SUDO pacman -S --noconfirm --needed "$@"
  elif has zypper; then
    $SUDO zypper --non-interactive install "$@"
  elif has apk; then
    $SUDO apk add --no-cache "$@"
  elif has brew; then
    brew install "$@"
  elif has pkg && [ "$IS_TERMUX" != 1 ]; then
    $SUDO pkg install -y "$@"
  else
    return 1
  fi
}

# ---------- 1. Node.js / npm ----------
if ! node_ok; then
  if [ "${SKIP_NODE_INSTALL:-0}" = "1" ]; then
    warn "未检测到 Node >= 18，已按 SKIP_NODE_INSTALL=1 跳过自动安装"
  else
    info "未检测到 Node >= 18（当前：$(node -v 2>/dev/null || echo 无 node)），尝试自动安装…"

    # 1) nvm（Linux/macOS 通用，不污染系统）
    if has curl || has wget; then
      export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
      if [ ! -s "$NVM_DIR/nvm.sh" ]; then
        info "通过 nvm 安装 Node 20 …"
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
        info "Termux：安装 nodejs-lts …"
        pkg install -y nodejs-lts || pkg install -y nodejs || warn "Termux Node 安装失败"
      elif has brew; then
        info "Homebrew：安装 node …"
        brew install node || warn "brew 安装 node 失败"
      elif [ "$IS_WIN_SHELL" = 1 ] && has winget; then
        info "winget：安装 Node.js LTS …"
        winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements || warn "winget 安装 Node 失败"
      elif has apt-get || has dnf || has yum || has pacman || has zypper || has apk; then
        info "尝试通过系统包管理器安装 nodejs / npm …"
        if has apt-get; then
          # Debian/Ubuntu 自带的 nodejs 可能低于 18，安装后仍会再检查一次
          pm_install nodejs npm || warn "apt 安装 nodejs/npm 失败"
        elif has dnf || has yum; then
          pm_install nodejs npm || warn "dnf/yum 安装 nodejs/npm 失败"
        elif has pacman; then
          pm_install nodejs npm || warn "pacman 安装 nodejs/npm 失败"
        elif has zypper; then
          pm_install nodejs20 npm20 || pm_install nodejs npm || warn "zypper 安装 nodejs/npm 失败"
        elif has apk; then
          pm_install nodejs npm || warn "apk 安装 nodejs/npm 失败"
        fi
      fi
    fi

    if ! node_ok; then
      err "无法自动安装 Node >= 18。请手动安装后重跑："
      echo "      https://nodejs.org/ 或 https://github.com/nvm-sh/nvm"
      if [ "$IS_TERMUX" = 1 ]; then echo "      Termux: pkg install nodejs-lts"; fi
      exit 1
    fi
  fi
fi

if node_ok; then
  ok "Node $(node -v) / npm $(npm -v)"
else
  warn "Node 环境仍不满足 >= 18，后续 npm install 可能失败"
fi

if ! has git; then
  warn "未检测到 git。检查更新 / update.sh 将不可用，可稍后安装（apt/dnf/pacman/brew install git）。"
else
  ok "git $(git --version 2>/dev/null | awk '{print $3}')"
fi

# ---------- 2. npm 依赖 ----------
info "安装 npm 依赖（React / Vite / Showdown / KaTeX / oreui-web / express）…"
if ! npm install --no-audit --no-fund; then
  err "npm install 失败。请检查网络 / npm 镜像后重试："
  echo "      npm config set registry https://registry.npmmirror.com"
  exit 1
fi
ok "npm 依赖就绪"

# ---------- 2.4 画布后端（@napi-rs/canvas / node-canvas）----------
canvas_probe() {
  node --input-type=module -e "import('./src/canvas.js').then(m=>m.canvasBackendInfo()).then(i=>{console.log(i.name);process.exit(0)}).catch(e=>{console.error(e.message);process.exit(1)})"
}
if CANVAS_BACKEND="$(canvas_probe 2>/dev/null)"; then
  ok "画布后端：$CANVAS_BACKEND"
else
  warn "未找到可用的画布原生模块（@napi-rs/canvas / node-canvas）"
  if [ "$IS_TERMUX" = 1 ] && has pkg; then
    info "Termux：安装画布后备（@irithell-js/canvas-termux）…"
    if npm install --no-save --no-package-lock --no-audit --no-fund @irithell-js/canvas-termux \
      || npm install --no-save --no-package-lock --no-audit --no-fund canvas; then
      if CANVAS_BACKEND="$(canvas_probe 2>/dev/null)"; then
        ok "画布后端：$CANVAS_BACKEND"
      else
        warn "画布后备已安装但加载失败；画布工具暂不可用，其他功能不受影响"
        echo "      可手动重试：pkg install build-essential python pkg-config libcairo pango libjpeg-turbo giflib xorgproto && npm i canvas"
      fi
    else
      warn "画布后备安装失败；画布 / 位图工具暂不可用，其他功能不受影响"
      echo "      可手动重试：pkg install build-essential python pkg-config libcairo pango libjpeg-turbo giflib xorgproto && npm i canvas"
    fi
  else
    echo "      可手动安装 node-canvas：npm i canvas"
  fi
fi

# node-tectonic 的引擎二进制在平台包 node-tectonic-<os>-<arch> 里，
# 它是 optionalDependency，可能被 --omit=optional 或镜像缺失静默跳过。
PREFIX_VAL="${PREFIX:-}"
if [ -z "$PREFIX_VAL" ] || [ "${PREFIX_VAL#*com.termux}" = "$PREFIX_VAL" ]; then
  if node -e "require.resolve('node-tectonic')" >/dev/null 2>&1; then
    if ! node -e "try{const t=require('node-tectonic');process.exit(t.binaryPath()&&require('fs').existsSync(t.binaryPath())?0:1)}catch(e){process.exit(1)}" >/dev/null 2>&1; then
      PLATFORM_PKG="$(node -e "try{process.stdout.write(require('node-tectonic').platformPackageName()||'')}catch(e){}" 2>/dev/null)"
      if [ -n "$PLATFORM_PKG" ]; then
        info "补齐 Tectonic 平台二进制：$PLATFORM_PKG …"
        npm install --no-save --include=optional "$PLATFORM_PKG" --no-audit --no-fund \
          || warn "平台包 $PLATFORM_PKG 安装失败，TikZ / neuralnetwork 图形将无法编译"
      fi
    fi
  fi
fi

# ---------- 2.5 预置 Tectonic 宏包缓存（离线可用）----------
extract_zip() {
  local zip="$1" dest="$2"
  mkdir -p "$dest"
  if has unzip; then unzip -q -o "$zip" -d "$dest"
  elif has bsdtar; then bsdtar -xf "$zip" -C "$dest"
  elif has busybox && busybox --list 2>/dev/null | grep -qx unzip; then busybox unzip -q -o "$zip" -d "$dest"
  elif has python3; then python3 -m zipfile -e "$zip" "$dest"
  elif has python; then python -c 'import sys,zipfile;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$zip" "$dest"
  elif tar -tf "$zip" >/dev/null 2>&1; then tar -xf "$zip" -C "$dest"
  else return 1
  fi
}

if [ -f vendor/tectonic-bundle-cache.zip ]; then
  info "解压预置 Tectonic 宏包缓存 …"
  if extract_zip vendor/tectonic-bundle-cache.zip cache/tex/Tectonic; then
    ok "已解压预置 Tectonic 宏包缓存（TikZ / pgfplots / neuralnetwork）"
  else
    warn "无法解压预置缓存；可安装 unzip（Termux: pkg install unzip）后重试"
  fi
fi

# ---------- 3. 构建前端（Vite → dist/）----------
info "构建前端 React 单页（含 KaTeX 字体与 oreui-web 样式）…"
if npm run build; then
  if [ -f dist/index.html ]; then
    ok "前端已构建：dist/"
  else
    warn "未生成 dist/index.html，请检查上方 Vite 报错"
  fi
else
  err "前端构建失败，请检查上方报错后重试"
  exit 1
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
tex_toolchain() {
  if has latex && has dvisvgm; then echo "latex+dvisvgm"; return; fi
  if has pdflatex && has pdftocairo; then echo "pdflatex+pdftocairo"; return; fi
  if has tectonic && has pdftocairo; then echo "tectonic+pdftocairo"; return; fi
  if has tectonic && has pdf2svg; then echo "tectonic+pdf2svg"; return; fi
  if node -e "const t=require('node-tectonic');process.exit(require('fs').existsSync(t.binaryPath())?0:1)" >/dev/null 2>&1; then
    if has pdftocairo; then echo "node-tectonic+pdftocairo"; return; fi
    if has pdf2svg; then echo "node-tectonic+pdf2svg"; return; fi
    echo "node-tectonic(no-svg-converter)"; return
  fi
  echo "none"
}

install_svg_converter() {
  info "安装 PDF→SVG 转换工具（poppler-utils / poppler）…"
  if has apt-get; then
    $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y poppler-utils
  elif has dnf; then $SUDO dnf install -y poppler-utils
  elif has yum; then $SUDO yum install -y poppler-utils
  elif has pacman; then $SUDO pacman -S --noconfirm --needed poppler
  elif has zypper; then $SUDO zypper --non-interactive install poppler-tools
  elif has apk; then $SUDO apk add --no-cache poppler-utils
  elif has brew; then brew install poppler
  elif [ "$IS_TERMUX" = 1 ] && has pkg; then pkg install -y poppler
  elif has pkg; then $SUDO pkg install -y poppler-utils
  else return 1
  fi
}

install_tex() {
  local tc
  tc="$(tex_toolchain)"
  if [ "$tc" != "none" ] && [ "$tc" != "node-tectonic(no-svg-converter)" ]; then
    ok "TeX 工具链：$tc"
    TEX_SUMMARY="$tc"
    return 0
  fi
  if [ "$tc" = "node-tectonic(no-svg-converter)" ]; then
    warn "已内置 node-tectonic，但缺少 PDF→SVG 转换工具"
    if [ "${SKIP_TEX_INSTALL:-0}" = "1" ]; then
      warn "已按 SKIP_TEX_INSTALL=1 跳过安装；TikZ / neuralnetwork 图形暂不可用"
      TEX_SUMMARY="$tc"
      return 0
    fi
    if install_svg_converter; then
      tc="$(tex_toolchain)"
      ok "TeX 工具链：$tc"
    else
      warn "未能安装 PDF→SVG 转换工具；请手动安装 poppler-utils（pdftocairo）"
    fi
    TEX_SUMMARY="$(tex_toolchain)"
    return 0
  fi

  if [ "${SKIP_TEX_INSTALL:-0}" = "1" ]; then
    warn "已跳过 TeX 安装：公式可用，TikZ / neuralnetwork 图形将以源码展示"
    TEX_SUMMARY="none"
    return 0
  fi

  # Termux
  if [ "$IS_TERMUX" = 1 ] && has pkg; then
    info "检测到 Termux，安装 tectonic + poppler（提供 pdftocairo）…"
    if pkg install -y tectonic poppler; then
      ok "Termux TeX 工具链安装完成：tectonic + pdftocairo"
    else
      warn "tectonic 包不可用（32 位 android-arm 常见），尝试安装 texlive + poppler…"
      pkg install -y texlive poppler && ok "Termux TeX 工具链安装完成：pdflatex + pdftocairo" \
        || warn "Termux 软件包安装失败，可手动尝试：pkg install texlive poppler"
    fi
    TEX_SUMMARY="$(tex_toolchain)"
    return 0
  fi

  # macOS / Homebrew
  if has brew; then
    info "Homebrew：安装 tectonic + poppler …"
    if brew install tectonic poppler; then
      ok "Homebrew TeX 工具链安装完成"
    else
      warn "Homebrew 安装失败，可手动执行："
      echo "       brew install tectonic poppler"
      echo "       或 brew install --cask basictex && sudo tlmgr install standalone preview pgfplots dvisvgm"
    fi
    TEX_SUMMARY="$(tex_toolchain)"
    return 0
  fi

  # Debian / Ubuntu
  if has apt-get; then
    if [ "$(id -u)" -ne 0 ] && [ -z "$SUDO" ]; then
      warn "无 root/sudo 权限，跳过 TeX 安装；可之后手动安装或重跑 SKIP_TEX_INSTALL=1 ./setup.sh"
      TEX_SUMMARY="$(tex_toolchain)"
      return 0
    fi
    info "安装 TeX Live（约数百 MB，首次可能需要几分钟）…"
    $SUDO apt-get update -qq || warn "apt-get update 失败，继续尝试安装"
    if $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y \
        texlive-latex-base texlive-latex-recommended texlive-latex-extra \
        texlive-pictures texlive-fonts-recommended poppler-utils; then
      ok "TeX Live 安装完成"
    else
      warn "TeX Live 安装失败，服务仍可启动（公式可用，图形降级为源码）"
    fi
    $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y dvisvgm >/dev/null 2>&1 || true
    TEX_SUMMARY="$(tex_toolchain)"
    return 0
  fi

  # Fedora / RHEL
  if has dnf || has yum; then
    info "安装 TeX Live（dnf/yum）…"
    if has dnf; then
      $SUDO dnf install -y texlive-scheme-basic texlive-latex texlive-collection-latexextra \
        texlive-pictures texlive-dvisvgm poppler-utils \
        || warn "dnf TeX 安装失败，服务仍可启动"
    else
      $SUDO yum install -y texlive-scheme-basic texlive-latex texlive-collection-latexextra \
        texlive-pictures poppler-utils \
        || warn "yum TeX 安装失败，服务仍可启动"
    fi
    TEX_SUMMARY="$(tex_toolchain)"
    return 0
  fi

  # Arch
  if has pacman; then
    info "安装 TeX Live（pacman）…"
    $SUDO pacman -S --noconfirm --needed texlive-core texlive-latexextra texlive-pictures texlive-bin poppler \
      || warn "pacman TeX 安装失败，服务仍可启动"
    TEX_SUMMARY="$(tex_toolchain)"
    return 0
  fi

  # openSUSE
  if has zypper; then
    info "安装 TeX Live（zypper）…"
    $SUDO zypper --non-interactive install texlive-latex texlive-latex-extra texlive-pictures poppler-tools \
      || warn "zypper TeX 安装失败，服务仍可启动"
    TEX_SUMMARY="$(tex_toolchain)"
    return 0
  fi

  # Alpine
  if has apk; then
    info "安装 TeX Live（apk）…"
    $SUDO apk add --no-cache texlive texmf-dist poppler-utils \
      || warn "apk TeX 安装失败，服务仍可启动"
    TEX_SUMMARY="$(tex_toolchain)"
    return 0
  fi

  # FreeBSD
  if has pkg; then
    info "安装 TeX Live（FreeBSD pkg）…"
    $SUDO pkg install -y texlive-base texlive-texmf poppler-utils \
      || warn "pkg TeX 安装失败，服务仍可启动"
    TEX_SUMMARY="$(tex_toolchain)"
    return 0
  fi

  warn "未识别的包管理器，请手动安装 TeX Live（latex + dvisvgm，或 pdflatex + pdftocairo）"
  echo "      Debian/Ubuntu: sudo apt install texlive-latex-base texlive-pictures poppler-utils dvisvgm"
  echo "      Fedora:        sudo dnf install texlive-scheme-basic texlive-collection-latexextra poppler-utils"
  echo "      Arch:          sudo pacman -S texlive-core texlive-latexextra texlive-pictures poppler"
  echo "      macOS:         brew install tectonic poppler"
  TEX_SUMMARY="$(tex_toolchain)"
}

TEX_SUMMARY="$(tex_toolchain)"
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

# ---------- 7. 写入配置标记 ----------
VERSION="$(node -p "require('./package.json').version" 2>/dev/null || echo unknown)"
cat > "$SENTINEL" <<EOF
{
  "configuredAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "version": "$VERSION",
  "host": "$OS $ARCH",
  "kernel": "$KERNEL",
  "node": "$(node -v 2>/dev/null || echo unknown)",
  "npm": "$(npm -v 2>/dev/null || echo unknown)",
  "tex": "${TEX_SUMMARY:-none}"
}
EOF
ok "已写入配置标记 .setup.ok"

# ---------- 8. 注册全局 last 指令 ----------
register_last

# ---------- 9. 完成 ----------
echo
ok "配置完成"
echo "  1) 编辑 .env 填入 OPENAI_API_KEY，或启动后在网页右上角「设置」里填写"
echo "  2) 运行 last start（或 ./start.sh，等价于 npm start；会自动检查 dist/ 并尝试打开浏览器）"
echo "  3) 浏览器打开 http://localhost:3000"
echo "  开发时可用 npm run dev（Vite 5173，/api 已代理到 3000）"
echo "  更新代码用 last update（或 ./update.sh，与网页「检查更新」按钮同流程）"
echo "  其他指令：last -v（版本） / last -s（会话管理） / last mcp（MCP 配置）"
echo

if [ "$AUTO_START" = "1" ]; then
  exec ./start.sh
fi
