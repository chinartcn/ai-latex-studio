#!/usr/bin/env bash
# 启动 AI LaTeX Studio（Express 同时提供 API 与 Vite 构建产物）
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if [ ! -d node_modules ] || [ ! -f node_modules/vite/package.json ]; then
  echo "依赖未就绪，请先运行 ./setup.sh"
  exit 1
fi
if [ ! -f dist/index.html ]; then
  echo "前端尚未构建，正在执行 npm run build …"
  npm run build
fi
mkdir -p data cache
exec npm start
