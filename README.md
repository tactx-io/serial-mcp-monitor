# 🔌 Serial MCP Monitor

> **Give your AI a UART. Close the agentic loop.**

> [!NOTE]
> This extension is experimental. Expect rough edges.

![Serial MCP Monitor in action](serial_monitor.gif)

A VS Code extension that bridges serial ports to Claude Code via MCP (Model Context Protocol).

When developing embedded software — bare-metal, FreeRTOS/Zephyr, or embedded Linux (Yocto/Buildroot) — the serial port is often the *only* feedback channel from the target. This breaks the agentic loop: the AI can edit and compile code, but it's flying blind at runtime.

```
  ┌─────────────┐   edit/build   ┌────────────┐   UART/USB   ┌─────────────┐
  │  Claude     │ ─────────────► │  Host PC   │ ────────────► │   Target    │
  │  Code       │ ◄───────────── │  VS Code   │ ◄──────────── │  (MCU/SBC)  │
  └─────────────┘  read_serial   └────────────┘  RX bytes     └─────────────┘
```

**Serial MCP Monitor closes that loop.** Claude Code can open the serial port, trigger a build or flash, read back `printf` / `printk` / shell output, and iterate — all inside the same agentic session. No copy-pasting terminal output. No switching context.

Each VS Code window runs its own independent MCP server, so multiple boards / workspaces stay isolated.

---

## ✨ Features

- 📺 **Live serial monitor** — Color-coded RX / TX panel in VS Code's second column. Terminal-style: bytes appear as they arrive, `\n` starts a new row.
- 🔌 **MCP server over TCP** — Each window starts its own server on `localhost:8888` (falls back to `8889`–`8897`). Port shown in the monitor status bar.
- 🗺️ **Workspace-aware routing** — `serial-mcp-connect` maps each workspace to its own VS Code instance via a sha1-keyed port file in `/tmp`. Two boards, two windows, zero confusion.
- 🛠️ **Five MCP tools:**

  | Tool | What it does |
  |------|--------------|
  | `list_ports` | Enumerate `/dev/ttyUSB*`, `/dev/ttyACM*`, `COM*` … |
  | `open_port` | Open by path + baud rate (default 115200) |
  | `write_serial` | Send bytes to the target |
  | `read_serial` | Drain and return buffered RX since last call |
  | `close_port` | Release the port |

- 🚦 **Actionable errors** — `EACCES` → `chmod`/`dialout` hint. `EBUSY` → tells you which VS Code window holds the port. `ENOENT` → suggests `list_ports`.
- ⚡ **Disconnect detection** — Surprise cable-pull shows a VS Code warning immediately.

---

## 🧰 Requirements

- VS Code 1.109+
- `socat` — `sudo apt install socat` / `brew install socat`

---

## 🔨 Build from source

```bash
npm install
npm run compile      # → out/
npm test             # unit tests, no hardware needed
npm run test:serial  # loopback integration tests (needs socat virtual ports)
```

> System Node too old? Use nvm:
> ```bash
> ~/.nvm/versions/node/v24.14.0/bin/node ./node_modules/typescript/bin/tsc -p ./
> ```

Package to `.vsix`:

```bash
npm install -g @vscode/vsce
PATH=/path/to/node18/bin:$PATH vsce package
```

---

## 📦 Install

```bash
code --install-extension serial-mcp-monitor-0.0.2.vsix
```

Restart VS Code. The extension activates automatically on startup.

**Dev mode:** Open this folder in VS Code → `F5` → Extension Development Host.

---

## 🚀 Usage

1. `Ctrl+Shift+P` → **Serial MCP: Open Monitor** — opens the traffic panel.
2. **Serial MCP: Connect to Port** — interactive Quick Pick (115200 baud).
3. Or just let Claude Code call `open_port` directly.

---

## 🤖 Connecting Claude Code

### 1 — Install the `serial-mcp-connect` helper (once)

```bash
cat > ~/.local/bin/serial-mcp-connect << 'EOF'
#!/bin/bash
# Routes to the Serial MCP Monitor instance for the current workspace.
HASH=$(echo -n "${PWD}" | sha1sum | cut -c1-12)
PORT_FILE="/tmp/serial-mcp-${HASH}.port"

if [ -f "${PORT_FILE}" ]; then
    exec socat STDIO TCP:127.0.0.1:$(cat "${PORT_FILE}")
fi
for port in $(seq 8888 8897); do
    if socat /dev/null TCP:127.0.0.1:${port},connect-timeout=1 2>/dev/null; then
        exec socat STDIO TCP:127.0.0.1:${port}
    fi
done
echo "serial-mcp-monitor: no server found for ${PWD}" >&2
exit 1
EOF
chmod +x ~/.local/bin/serial-mcp-connect
```

### 2 — Register the MCP server per workspace

In `~/.claude.json` under `projects.<workspace-path>.mcpServers`:

```json
{
  "serial-mcp-monitor": {
    "type": "stdio",
    "command": "/home/<you>/.local/bin/serial-mcp-connect",
    "env": {}
  }
}
```

Or via `/mcp` → **Add MCP server** → **stdio** → enter the path above.

### Claude Desktop

```json
{
  "mcpServers": {
    "serial": {
      "command": "socat",
      "args": ["STDIO", "TCP:127.0.0.1:8888"]
    }
  }
}
```

---

## 🧪 Testing

```bash
npm test   # unit tests
```

**Serial loopback** (no real hardware needed):

```bash
# terminal 1 — create virtual port pair
socat -d -d pty,raw,echo=0,link=/tmp/ttyVSER0 pty,raw,echo=0,link=/tmp/ttyVSER1

# terminal 2
SERIAL_PORT_A=/tmp/ttyVSER0 SERIAL_PORT_B=/tmp/ttyVSER1 npm run test:serial
```

---

## ⚙️ Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `serial-mcp-monitor.defaultPort` | `/dev/ttyUSB0` | Default port in the Connect picker |

---

## 📄 License

Apache 2.0 — copyright tactx-io 2026.
