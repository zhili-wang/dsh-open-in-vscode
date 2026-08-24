# dsh-open-in-vscode

[English](README.md) | [中文](README.zh.md)

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) Web plugin that bridges the browser GUI and VSCode:

- **Sidebar workspace menu** — the workspace row's `...` menu gains an **Open in VSCode** entry. If VSCode already has the project open, its window is focused; otherwise a new window opens the project.
- **Chat file references** — file paths the agent prints (inline file mentions, produced-file chips, tool-row open buttons) open in VSCode instead of the OS default app. When the owning project isn't open yet, its window opens first, then the file is revealed — with `:line[:column]` jump support. Any failure falls back to the native opener, so a missing VSCode never breaks a click.

## How it works

dsh plugins are dual-face cordis packages: a node half running inside the host process and a browser half served to the Web UI.

| Surface | Mechanism |
|---|---|
| Workspace menu entry | The browser half augments the sidebar DOM (the workspace menu has no slot extension point) and calls a loopback-only RPC channel exposed by the node half |
| Chat file clicks | The node half wraps `ctx.apiProxy.host.openPath`, rerouting every chat-surface file-open gesture to the VSCode CLI (`code <root> --goto <file>:<line>:<col>`), falling back to the original native opener on failure |
| Window reuse | Delegated to VSCode itself: `code <folder>` focuses the window that already has the folder, or opens a new one |

The RPC channel is loopback-only (same trust tier as the gateway's privileged `host.openPath`), and every spawn uses array argv — no shell.

## Install

```bash
dsh plugin --profile web add /path/to/dsh-open-in-vscode
```

Then append to `~/.dsh/profiles/web/cordis.patch.yml`:

```yaml
- insert:
    - id: vscode
      name: 'dsh-open-in-vscode'
      # config:
      #   command: /Applications/Visual Studio Code.app/Contents/Resources/app/bin/code
      #   rerouteOpenPath: true
```

Restart `dsh web` to load the plugin.

## Editor resolution order

1. `config.command` (explicit override);
2. macOS: `/Applications/Visual Studio Code.app/.../bin/code` (including `~/Applications`);
3. `code` on PATH — shims belonging to other editors (e.g. Cursor) are skipped.

If none is found, every gesture falls back to the system default opener.

## Configuration

| Key | Default | Description |
|---|---|---|
| `command` | auto-detected | Absolute path of the VSCode `code` CLI |
| `rerouteOpenPath` | `true` | Reroute chat-surface file opens (`host.openPath`) to VSCode |

## Known limitations

- The menu injection relies on the current sidebar DOM structure; an upstream redesign silently disables the menu entry (everything else keeps working).
- Clickable file references follow the stock vocabulary: files produced in the current turn (exact path or unique basename), plus tool-row open buttons.
- Two workspaces with identical titles are ambiguous — no menu entry is injected for them.
- Remote deployments (browser and host on different machines) are out of scope: the RPC channel is loopback-only by design.

## License

[MIT](LICENSE) © Alex
