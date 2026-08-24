# dsh-open-in-vscode

[English](README.md) | [中文](README.zh.md)

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）Web 插件：把浏览器 GUI 与 VSCode 打通。

- **工作区 `...` 菜单**新增「在 VSCode 中打开」：VSCode 已打开该项目则唤起其窗口，否则新开窗口打开项目。
- **对话中的文件路径**（行内文件引用、产物文件 chip、工具行打开按钮）点击后在 VSCode 中打开：所属项目未打开时先打开项目窗口，再定位到文件，支持 `:行[:列]` 跳转。任何一步失败都会回退系统默认打开方式，未安装 VSCode 不会导致点击失效。

## 工作原理

dsh 插件是 dual-face cordis 包：node half 运行在 host 进程内，浏览器 half 下发到 Web UI。

| 功能面 | 机制 |
|---|---|
| 工作区菜单项 | 浏览器 half 增强侧边栏 DOM（工作区菜单没有 slot 扩展点），调用 node half 暴露的 loopback-only RPC 通道 |
| 对话文件点击 | node half 包装 `ctx.apiProxy.host.openPath`，把对话内所有文件打开手势改走 VSCode CLI（`code <项目根> --goto <文件>:<行>:<列>`），失败回退原生打开 |
| 窗口复用 | 交给 VSCode 自身：`code <目录>` 会聚焦已打开该目录的窗口，否则新开窗口 |

RPC 通道仅接受本机回环来源（与网关特权方法 `host.openPath` 同级信任档），所有进程调用使用数组参数、不经过 shell。

## 安装

```bash
dsh plugin --profile web add /path/to/dsh-open-in-vscode
```

然后在 `~/.dsh/profiles/web/cordis.patch.yml` 追加：

```yaml
- insert:
    - id: vscode
      name: 'dsh-open-in-vscode'
      # config:
      #   command: /Applications/Visual Studio Code.app/Contents/Resources/app/bin/code
      #   rerouteOpenPath: true
```

重启 `dsh web` 生效。

## 编辑器探测顺序

1. 配置 `command`（显式覆盖）；
2. macOS：`/Applications/Visual Studio Code.app/.../bin/code`（含 `~/Applications`）；
3. PATH 中的 `code`——指向其他编辑器（如 Cursor）的同名 shim 会被跳过。

均失败时所有手势回退为系统默认打开行为。

## 配置

| 键 | 默认值 | 说明 |
|---|---|---|
| `command` | 自动探测 | VSCode `code` CLI 的绝对路径 |
| `rerouteOpenPath` | `true` | 是否把对话内文件打开（`host.openPath`）改走 VSCode |

## 已知限制

- 菜单注入依赖当前侧边栏 DOM 结构；上游改版会让菜单项静默失效（不影响其他功能）。
- 可点击的文件引用沿用官方词表：本轮产出文件（精确路径或唯一 basename），外加工具行打开按钮。
- 两个工作区标题完全相同时无法区分，不注入菜单项。
- 远程部署（浏览器与 host 不同机）不在范围内：RPC 通道设计上仅接受 loopback。

## 开源协议

[MIT](LICENSE) © Alex
