# ext_manage

管理扩展的生命周期。

## 参数

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `action` | string | 必填：`enable` / `disable` / `delete` / `export` / `install` |
| `id` | string | 扩展 id；`install` 时可省略 |
| `zip_path` | string | `install` 时必填，workspace 内 zip 相对路径 |

## action 说明

- `enable` / `disable`：启停扩展，立即生效。
- `delete`：删除扩展目录，不可恢复。
- `export`：导出 zip 到 `workspace/extensions/<id>.zip`，便于分享。
- `install`：从 workspace 内 zip 安装，zip 必须包含 `manifest.json`；兼容根目录或一层子目录结构。

## 返回

操作结果；安装/导出会返回目标路径或扩展信息。
