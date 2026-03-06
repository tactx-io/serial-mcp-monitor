# Serial MCP Monitor

A VSCode extension that bridges serial ports to an MCP (Model Context Protocol) server, enabling AI agents such as Claude Desktop to interact directly with hardware over a serial connection.

## Features

- **Live serial monitor** — Opens a color-coded traffic panel (RX/TX/system messages) in VSCode's second column.
- **MCP server over TCP** — Listens on `localhost:8888` (falls back to 8889–8897 if occupied, shown in the status bar). Connect any MCP-compatible agent to control the serial port programmatically.
- **Five MCP tools** exposed to agents:

  | Tool | Description |
  |------|-------------|
  | `list_ports` | List all available serial ports on the system |
  | `open_port` | Open a port by path and optional baud rate |
  | `write_serial` | Send text to the open port |
  | `read_serial` | Drain and return all buffered incoming data |
  | `close_port` | Close the currently open port |

- **Actionable error messages** — Permission denied, port busy, and port-not-found errors include specific fix instructions fed back to the agent.
- **Multi-instance safe** — Multiple VS Code windows each bind their own TCP port from the fallback range.
- **Disconnect detection** — Unexpected serial port disconnects are surfaced as VS Code warnings and reported to the agent.

## Requirements

- VS Code 1.109 or later
- Node.js 18+ (for building)
- A serial port or virtual port pair (see [Testing](#testing))

## Build

```bash
npm install
npm run compile
```

To watch for changes during development:

```bash
npm run watch
```

## Install (development)

1. Open this folder in VS Code.
2. Press **F5** to launch an Extension Development Host with the extension loaded.

To install as a `.vsix` package:

```bash
npm install -g @vscode/vsce
vsce package
# produces serial-mcp-monitor-0.0.1.vsix
code --install-extension serial-mcp-monitor-0.0.1.vsix
```

## Usage

1. Open VS Code. The extension activates automatically on startup.
2. Run **Serial MCP: Open Monitor** from the Command Palette (`Ctrl+Shift+P`) to open the traffic panel.
3. Use **Serial MCP: Connect** to pick a port via the Quick Pick selector (defaults to 115200 baud).
4. Point your MCP client (e.g. Claude Desktop) at `localhost:<port>` shown in the monitor's status bar.

### Claude Desktop configuration example

```json
{
  "mcpServers": {
    "serial": {
      "command": "nc",
      "args": ["127.0.0.1", "8888"]
    }
  }
}
```

> The agent can then call `list_ports`, `open_port`, `write_serial`, `read_serial`, and `close_port` directly.

## Extension Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `serial-mcp-monitor.defaultPort` | `/dev/ttyUSB0` | Pre-filled port path suggestion |

## Testing

### Unit tests (no hardware required)

```bash
npm test
# or explicitly:
npm run test:unit
```

### Serial loopback integration tests

Requires a virtual serial port pair. On Linux/macOS, create one with `socat`:

```bash
socat -d -d pty,raw,echo=0,link=/tmp/ttyVSER0 pty,raw,echo=0,link=/tmp/ttyVSER1
```

Leave `socat` running, then in another terminal:

```bash
SERIAL_PORT_A=/tmp/ttyVSER0 SERIAL_PORT_B=/tmp/ttyVSER1 npm run test:serial
```

Tests are skipped automatically if the environment variables are not set.

## Release Notes

### 0.0.1

Initial release — MCP serial bridge with live monitor, five agent tools, dynamic TCP port allocation, and actionable error hints.
