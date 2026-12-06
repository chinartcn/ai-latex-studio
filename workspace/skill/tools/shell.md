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

- `readonly`（仅读取）：只允许白名单读命令（ls/cat/head/tail/grep/rg/wc/pwd/file/stat/du/df/tree/find/which/echo/sort/uniq/cut/diff/jq 以及只读 git 子命令）。拒绝管道/重定向、危险参数和绝对路径。此模式下 `fs_write`、`node_run`、`save_svg` 也会被禁止修改 workspace。
- `workspace`（工作区内修改）：命令在 `workspace/` 内执行，允许常规写入与构建；拒绝绝对路径、`..`、`sudo`/`su`。
- `full`（完全控制）：不限制命令，确认方式由确认策略决定。

## 确认策略（每个权限模式可单独设置）

- `all`：所有命令都需要用户在页面弹窗确认。
- `dangerous`：仅危险命令（rm、mv、sudo、chmod、重定向写入、`| sh` 等）需要确认。
- `none`：不拦截，直接执行；设置为该项时会先弹出危险提醒。

## 返回

成功返回 stdout、stderr 与退出码；输出超过 20000 字符会截断。

## 注意

- 被拒绝或超时后不要原样重试，先根据返回原因调整命令。
- `workspace` 模式是进程内路径约束，不是操作系统级沙箱。
