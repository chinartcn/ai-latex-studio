#!/usr/bin/env bash
# 构建离线运行包：npm run build 产物 + 服务端打包文件 + 生产依赖
# 产物：release/ai-latex-studio-<version>-runtime.zip
# 该包解压即用，不需要 npm install；不包含前端源码 / .git，也不支持在线更新。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

info() { printf '\033[1;34m[info]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[ ok ]\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31m[fail]\033[0m %s\n' "$*"; }

VERSION="$(node -p "require('./package.json').version")"
NAME="ai-latex-studio-$VERSION"
OUT="$ROOT/release/$NAME"
ZIP="$ROOT/release/$NAME-runtime.zip"

if [ ! -d node_modules ] || [ ! -x node_modules/.bin/esbuild ]; then
  info "安装构建依赖（npm install）…"
  npm install --no-audit --no-fund
fi

info "构建前端（npm run build）…"
npm run build

info "准备发布目录：$OUT"
rm -rf "$ROOT/release"
mkdir -p "$OUT/src" "$OUT/data" "$OUT/cache"

info "打包服务端（esbuild，本地模块合成 src/server.mjs）…"
npx esbuild src/server.js \
  --bundle --platform=node --target=node18 --format=esm \
  --packages=external --minify \
  --outfile="$OUT/src/server.mjs"

info "压缩 widget 运行时…"
npx esbuild src/widget-runtime.js --minify --outfile="$OUT/src/widget-runtime.js"

info "复制运行资源…"
cp -R dist "$OUT/dist"
cp -R tex "$OUT/tex"
cp -R vendor "$OUT/vendor"
mkdir -p "$OUT/workspace"
cp -R workspace/skill "$OUT/workspace/skill"
cp skill.md LICENSE NOTICE .env.example "$OUT/"
cp package.json package-lock.json "$OUT/"

# 预置 TeX 宏包缓存（离线可用）
if [ -d cache/tex/Tectonic ]; then
  info "复制 Tectonic 宏包缓存（约 $(du -sh cache/tex/Tectonic | cut -f1)）…"
  mkdir -p "$OUT/cache/tex"
  cp -R cache/tex/Tectonic "$OUT/cache/tex/Tectonic"
fi

info "安装生产依赖（npm ci --omit=dev）…"
( cd "$OUT" && npm ci --omit=dev --no-audit --no-fund )

# 发布版的 package.json：start 指向打包后的服务端
node -e '
const fs = require("fs");
const p = process.argv[1];
const j = JSON.parse(fs.readFileSync(p, "utf8"));
j.scripts = { start: "node src/server.mjs" };
fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
' "$OUT/package.json"

# 禁止在线更新（离线包没有 .git / 源码）
cat > "$OUT/update.json" <<JSON
{
  "version": "$VERSION",
  "ui": false,
  "disabled": true,
  "reason": "这是离线运行包（不包含 .git 与源码），无法在线更新。请下载新版本 zip，或改用 install.sh 安装。"
}
JSON

cat > "$OUT/start.sh" <<'SH'
#!/usr/bin/env bash
# 启动 AI LaTeX Studio 离线运行包（无需 npm install）
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if [ ! -f dist/index.html ]; then
  echo "dist/index.html 缺失，发布包可能不完整。"
  exit 1
fi
if [ ! -f node_modules/express/package.json ]; then
  echo "node_modules 缺失，发布包可能不完整。"
  exit 1
fi
mkdir -p data cache workspace
exec node src/server.mjs
SH
chmod +x "$OUT/start.sh"

cat > "$OUT/README-RELEASE.md" <<MD
# AI LaTeX Studio 离线运行包

版本：$VERSION

这是 \`npm run build\` 后的运行产物，包含：

- \`dist/\`：已构建的前端
- \`src/server.mjs\`：打包后的服务端
- \`src/widget-runtime.js\`：widget 运行时
- \`node_modules/\`：生产依赖
- \`tex/\`、\`vendor/\`、\`workspace/skill/\`、\`skill.md\`：运行所需资源
- \`cache/tex/Tectonic/\`：预置 TeX 宏包缓存

## 启动

需要 Node.js >= 18。

\`\`\`bash
./start.sh
# 或
node src/server.mjs
\`\`\`

然后打开 http://localhost:3000 。首次可在网页右上角「设置」里填写 API Key，
也可以 \`cp .env.example .env\` 后编辑。

## 重要说明

- **不需要 npm install，也不需要构建**，解压即可运行。
- **不包含源代码 / .git / 前端构建工具**，只用于直接运行。
- **不支持在线更新**：\`update.json\` 已写死 \`disabled: true\`，
  设置里的「检查更新」会提示；请定期下载新版本 zip。
- **画布工具**：依赖 \`@napi-rs/canvas\`。若目标平台没有对应原生绑定
  （例如 32 位 ARM / Termux），可改用 node-canvas：
  \`npm i canvas\`，Termux 也可 \`npm i @irithell-js/canvas-termux\`；
  未安装时服务仍可启动，仅画布 / 位图工具不可用。
- 这是兜底安装方式。推荐使用可更新的安装脚本：
  \`\`\`bash
  bash -c "\$(curl -fsSL https://raw.githubusercontent.com/chinartcn/ai-latex-studio/main/install.sh)"
  \`\`\`
  国内镜像：
  \`\`\`bash
  bash -c "\$(curl -fsSL https://gitee.com/gitrtcn/ai-latex-studio/raw/main/install.sh)"
  \`\`\`

## 许可

MIT（见 LICENSE）；第三方组件与字体声明见 NOTICE。
MD

info "生成 zip…"
( cd "$ROOT/release" && zip -qr "$ZIP" "$NAME" )
ok "已生成：$ZIP"
ok "大小：$(du -h "$ZIP" | cut -f1)"
