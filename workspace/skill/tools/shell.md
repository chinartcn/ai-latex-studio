# shell

在权限范围内执行 shell 命令。

## 前置条件

必须先由用户在**聊天栏下方打开 Shell 开关**，否则工具直接返回未开启提示。权限模式在设置面板选择。

## 参数

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `command` | string | 必填，要执行的命令，例如 `ls -la`、`git status` |
| `timeout_ms` | number | 可选，默认 30000，最大 120000 |
| `cwd` | string | 可选，`workspace/` 内的相对目录 |

## 权限模式

- `readonly`（仅读取）：只允许白名单读命令（ls/cat/head/tail/grep/rg/wc/pwd/file/stat/du/df/tree/find/which/echo/sort/uniq/cut/diff/jq 以及只读 git 子命令）。拒绝管道/重定向、危险参数和绝对路径。
- `workspace`（工作区内修改）：命令在 `workspace/` 内执行，允许常规写入与构建；拒绝绝对路径、`..`、`sudo`/`su`。
- `full`（完全控制）：不限制命令，但**每条命令都会在页面弹窗请求用户确认**，用户拒绝则不执行。

## 返回

成功返回 stdout、stderr 与退出码；输出超过 20000 字符会截断。

## 注意

- 被拒绝或超时后不要原样重试，先根据返回原因调整命令。
- `workspace` 模式是进程内路径约束，不是操作系统级沙箱。
