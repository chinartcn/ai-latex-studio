# node_run

编写并运行一段 Node.js 代码。适合计算、批处理、生成文件、处理数据。

## 参数

| 参数 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `code` | string | 是 | — | 完整可运行代码，ESM 与 CommonJS 均可 |
| `timeout_ms` | number | 否 | 前台 60000 / 后台 600000 | 超时毫秒，前台最大 10 分钟，后台最大 1 小时 |
| `background` | boolean | 否 | false | 后台运行，立即返回 `job_id` |
| `allow_child_process` | boolean | 否 | false | 允许使用 `child_process` 启动 python/ffmpeg 等；会先弹窗请求用户确认 |

## 子进程（python / ffmpeg）

默认被 Node 权限模型禁止。需要时传 `allow_child_process: true`，用户确认后可正常使用：

```json
{"code": "import { execFileSync } from 'node:child_process';\nconsole.log(execFileSync('python3', ['-V']).toString());", "allow_child_process": true}
```

确认弹窗被拒绝时返回「用户拒绝了子进程权限，未执行」。后台任务同样支持该参数。

## 运行环境

- 工作目录：`workspace/`
- 权限受限：只能读写 `workspace/`，可读 `node_modules`
- 前台超时会进程被终止；输出最多保留约 20000 字符
- 后台任务输出保留更多（约 200000 字符），状态持久化

## 内置库（可直接使用）

检测到下列标识符时会自动注入全局变量，无需 import：

| 全局变量 | 包 | 典型用途 |
| --- | --- | --- |
| `showdown` | `showdown` | Markdown → HTML，`new showdown.Converter().makeHtml(md)` |
| `JSZip` | `jszip` | 读写 zip，`const zip = new JSZip(); zip.file('a.txt','hi'); await zip.generateAsync({type:'base64'})` |
| `katex` | `katex` | 公式渲染，`katex.renderToString('x^2')` |
| `mathjs` | `mathjs` | 数值/矩阵计算，`mathjs.evaluate('2+3')` |
| `nerdamer` | `nerdamer` | 符号运算，`nerdamer('diff(x^2,x)').toString()` |

也可以照常写 `import JSZip from 'jszip'`；两种方式等价。其他项目依赖位于 `node_modules`，同样可以 import。

**复用本地 JS**：代码实际运行在 `workspace/.runtime/`，导入根目录文件用 `../`：

```
workspace/libs/helper.js   →   import { sum } from '../libs/helper.js';
```

```json
{"code": "import fs from 'node:fs';\nconst zip = new JSZip();\nzip.file('readme.txt', 'hello');\nconst buf = await zip.generateAsync({type:'nodebuffer'});\nfs.writeFileSync('out.zip', buf);\nconsole.log('zip bytes', buf.length);"}
```

## 前台示例

```json
{"code": "const nums = [1,2,3,4,5];\nconst sum = nums.reduce((a,b)=>a+b,0);\nconsole.log('sum =', sum);"}
```

返回：

```
退出码: 0

stdout:
sum = 15
```

## 后台示例

```json
{"code": "for (let i = 0; i < 5; i++) { console.log('step', i); await new Promise(r => setTimeout(r, 1000)); }\nconsole.log('done');", "background": true}
```

返回：`已在后台启动（job_id=job_xxx）。用 inspect_artifact({id:"job_xxx"}) 查看进度；用户也能在聊天框下方看到后台任务。`

## 写文件示例

```json
{"code": "import fs from 'node:fs';\nfs.mkdirSync('out', {recursive:true});\nfs.writeFileSync('out/result.json', JSON.stringify({ok:true}));\nconsole.log('written');"}
```

之后可用 `fs_read("out/result.json")` 查看。

## 返回

- 前台：退出码、stdout、stderr（无输出时写明）。
- 后台：立即返回 `job_id`，不阻塞本轮。
- 不支持权限模型的环境：`当前 Node 版本不支持权限模型...`。

## 注意

- 代码里不能访问 `workspace/` 之外的文件；网络访问取决于运行环境。
- 需要读项目源码或系统文件时，用 `fs_read` 等工具，不要试图用 node 绕过。
- 长任务务必用 `background:true`，否则可能超时并阻塞本轮。
- 后台任务状态：`running`、`done`、`error`、`timeout`、`interrupted`。
- 用 `inspect_artifact` 查看进度，`reuse_artifact` 重跑，`list_artifacts` 列出所有任务。
- 避免在代码里写死大段输出；用文件保存结果再用 `fs_read` 读取。

## 常见错误

- **误以为 `cwd` 是 `.runtime`**：进程工作目录是 `workspace/`，`fs.writeFileSync('out/x.json')` 会写到 `workspace/out/x.json`；脚本文件本身在 `.runtime/`，所以 `import '../libs/helper.js'` 才能引用 workspace 根目录。
- **ESM 里用 `__dirname`**：`__dirname` 是 `.runtime/` 而不是 workspace；需要工作区路径时用 `process.cwd()`。
- **忘了 `allow_child_process`**：`python` / `ffmpeg` / `git` 等子进程默认被权限模型拒绝，需要显式传 `true` 并等待用户确认。
- **长任务放前台**：超过前台超时会被杀；用 `background:true`，再 `inspect_artifact` 或让用户看底部任务栏。
- **输出过多**：stdout 只保留前约 20000 字符；大结果写入文件。
