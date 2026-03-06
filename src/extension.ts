import * as vscode from 'vscode';
import { SerialPort } from 'serialport';
import * as net from 'net';
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { serialErrorHint, listenOnAvailablePort } from './utils.js';

let serialConn: SerialPort | null = null;
let panel: vscode.WebviewPanel | null = null;
let rxBuffer = '';
let currentPort: { path: string; baudRate: number } | null = null;
let tcpPort = 8888;

async function openPort(path: string, baudRate: number): Promise<void> {
    if (serialConn?.isOpen) {
        await new Promise<void>((res) => serialConn!.close(() => res()));
    }
    rxBuffer = '';
    await new Promise<void>((resolve, reject) => {
        const port = new SerialPort({ path, baudRate }, (err) => {
            if (err) { reject(err); return; }
            resolve();
        });
        port.on('data', (data: Buffer) => {
            const text = data.toString();
            rxBuffer += text;
            panel?.webview.postMessage({ type: 'RX', data: text });
        });
        port.on('error', (err: Error & { code?: string }) => {
            vscode.window.showErrorMessage(`Serial error: ${serialErrorHint(path, err)}`);
        });
        port.on('close', () => {
            if (serialConn === port) {
                serialConn = null;
                currentPort = null;
                rxBuffer = '';
                panel?.webview.postMessage({ type: 'PORT_CLOSED' });
                vscode.window.showWarningMessage(`Serial port ${path} disconnected.`);
            }
        });
        serialConn = port;
    });
    currentPort = { path, baudRate };
    panel?.webview.postMessage({ type: 'PORT_OPENED', path, baudRate });
}

export async function activate(context: vscode.ExtensionContext) {
    // 1. MCP Server Instanz
    const mcpServer = new Server({
        name: "vscode-serial-bridge",
        version: "1.0.0"
    }, {
        capabilities: { tools: {} }
    });

    // Tool-Liste definieren
    mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: [
            {
                name: "list_ports",
                description: "List all available serial ports",
                inputSchema: { type: "object", properties: {} }
            },
            {
                name: "open_port",
                description: "Open a serial port",
                inputSchema: {
                    type: "object",
                    properties: {
                        path:      { type: "string", description: "Port path, e.g. /dev/ttyUSB0 or COM3" },
                        baud_rate: { type: "number", description: "Baud rate (default 115200)" }
                    },
                    required: ["path"]
                }
            },
            {
                name: "write_serial",
                description: "Write data to the open serial port",
                inputSchema: {
                    type: "object",
                    properties: {
                        data: { type: "string", description: "Text to send" }
                    },
                    required: ["data"]
                }
            },
            {
                name: "read_serial",
                description: "Read buffered data received from the serial port since last read",
                inputSchema: { type: "object", properties: {} }
            },
            {
                name: "close_port",
                description: "Close the currently open serial port",
                inputSchema: { type: "object", properties: {} }
            }
        ]
    }));

    // Tool-Ausführung
    mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
        const name = request.params.name;
        const args = request.params.arguments as any;

        if (name === "list_ports") {
            const ports = await SerialPort.list();
            return { content: [{ type: "text", text: JSON.stringify(ports, null, 2) }] };
        }

        if (name === "open_port") {
            const path = args?.path as string;
            const baudRate = (args?.baud_rate as number) ?? 115200;
            if (!path) {
                return { content: [{ type: "text", text: "Error: 'path' is required" }], isError: true };
            }
            try {
                await openPort(path, baudRate);
                return { content: [{ type: "text", text: `Opened ${path} at ${baudRate} baud` }] };
            } catch (err: any) {
                return { content: [{ type: "text", text: `Error opening port: ${serialErrorHint(path, err)}` }], isError: true };
            }
        }

        if (name === "write_serial") {
            const text = args?.data as string;
            if (!serialConn || !serialConn.isOpen) {
                return { content: [{ type: "text", text: "Error: no port open. Use open_port first." }], isError: true };
            }
            const writeErr = await new Promise<Error | null>((res) => serialConn!.write(text, (e) => res(e ?? null)));
            if (writeErr) {
                return { content: [{ type: "text", text: `Write error: ${writeErr.message}` }], isError: true };
            }
            panel?.webview.postMessage({ type: 'TX', data: text });
            return { content: [{ type: "text", text: `Sent: ${text}` }] };
        }

        if (name === "read_serial") {
            if (!serialConn || !serialConn.isOpen) {
                return { content: [{ type: "text", text: "Error: no port open. Use open_port first." }], isError: true };
            }
            const data = rxBuffer;
            rxBuffer = '';
            return { content: [{ type: "text", text: data || "(no data)" }] };
        }

        if (name === "close_port") {
            if (!serialConn?.isOpen) {
                return { content: [{ type: "text", text: "No port is open" }] };
            }
            await new Promise<void>((res) => serialConn!.close(() => res()));
            serialConn = null;
            rxBuffer = '';
            currentPort = null;
            panel?.webview.postMessage({ type: 'PORT_CLOSED' });
            return { content: [{ type: "text", text: "Port closed" }] };
        }

        throw new Error(`Unknown tool: ${name}`);
    });

    // 2. TCP Bridge (Port 8888) für externe Agenten (z.B. Claude Desktop)
    const tcpServer = net.createServer((socket) => {
        const transport = {
            start: async () => {},
            send: async (msg: any) => { socket.write(JSON.stringify(msg) + "\n"); },
            close: async () => { socket.destroy(); },
            onclose: undefined as (() => void) | undefined,
            onerror: undefined as ((error: Error) => void) | undefined,
            onmessage: undefined as ((msg: any) => void) | undefined,
        };

        socket.on('data', (data: Buffer) => {
            try {
                const lines = data.toString().split('\n').filter(l => l.trim());
                for (const line of lines) {
                    const json = JSON.parse(line);
                    transport.onmessage?.(json);
                    panel?.webview.postMessage({ type: 'MCP', data: line });
                }
            } catch (e) {
                console.error("MCP Parse Error", e);
            }
        });

        panel?.webview.postMessage({ type: 'CLIENT_CONNECTED' });

        socket.on('close', () => {
            transport.onclose?.();
            panel?.webview.postMessage({ type: 'CLIENT_DISCONNECTED' });
        });
        socket.on('error', (err) => transport.onerror?.(err));

        mcpServer.connect(transport as any);
    });

    try {
        tcpPort = await listenOnAvailablePort(tcpServer, 8888);
    } catch (err: any) {
        vscode.window.showErrorMessage(`Serial MCP Monitor: could not start TCP server: ${err.message}`);
        return;
    }

    // 3. VS Code Befehle (UI-Interaktion)
    const openMonitorCmd = vscode.commands.registerCommand('serial-mcp-monitor.openMonitor', () => {
        if (panel) {
            panel.reveal(vscode.ViewColumn.Two);
            return;
        }
        panel = vscode.window.createWebviewPanel(
            'serialMonitor',
            'Serial MCP Live Monitor',
            vscode.ViewColumn.Two,
            { enableScripts: true, retainContextWhenHidden: true }
        );
        panel.webview.html = getWebviewContent();
        panel.onDidDispose(() => { panel = null; });
        // Defer state restore until the webview's JS has loaded
        setTimeout(() => {
            panel?.webview.postMessage({ type: 'TCP_PORT', port: tcpPort });
            if (currentPort) {
                panel?.webview.postMessage({ type: 'PORT_OPENED', path: currentPort.path, baudRate: currentPort.baudRate });
            }
        }, 200);
    });

    const connectCmd = vscode.commands.registerCommand('serial-mcp-monitor.connect', async () => {
        const ports = await SerialPort.list();
        const selected = await vscode.window.showQuickPick(ports.map(p => p.path), {
            placeHolder: 'Wähle einen seriellen Port'
        });
        if (!selected) { return; }
        try {
            await openPort(selected, 115200);
            vscode.window.showInformationMessage(`Verbunden mit ${selected}`);
        } catch (err: any) {
            vscode.window.showErrorMessage(`Serial error: ${serialErrorHint(selected, err)}`);
        }
    });

    // Ressourcen aufräumen beim Deaktivieren
    context.subscriptions.push(openMonitorCmd, connectCmd, {
        dispose: () => {
            tcpServer.close();
            if (serialConn?.isOpen) { serialConn.close(); }
            panel?.dispose();
        }
    });
}

function getWebviewContent(): string {
    return `
    <!DOCTYPE html>
    <html lang="de">
    <head>
        <style>
            * { box-sizing: border-box; margin: 0; padding: 0; }
            body { font-family: 'Consolas', 'Monaco', monospace; background: #1e1e1e; color: #d4d4d4; font-size: 12px; display: flex; flex-direction: column; height: 100vh; }
            #statusBar { display: flex; align-items: center; gap: 8px; padding: 6px 12px; background: #252526; border-bottom: 1px solid #333; flex-shrink: 0; }
            #indicator { width: 10px; height: 10px; border-radius: 50%; background: #555; transition: background 0.3s ease, box-shadow 0.3s ease; flex-shrink: 0; }
            #indicator.connected { background: #3fb950; box-shadow: none; }
            #indicator.active { background: #3fb950; box-shadow: 0 0 10px 4px #3fb95066; }
            #statusText { color: #888; font-size: 11px; }
            #tcpPort { color: #666; font-size: 11px; }
            .divider { color: #444; }
            #portText { color: #ccc; font-size: 11px; }
            #portText.closed { color: #555; font-style: italic; }
            #sysToggle { margin-left: auto; font-size: 11px; color: #888; background: none; border: 1px solid #444; border-radius: 3px; padding: 1px 7px; cursor: pointer; }
            #sysToggle:hover { border-color: #888; color: #ccc; }
            #logWrapper { flex: 1; overflow-y: auto; padding: 10px; }
            .line { margin-bottom: 4px; padding: 2px 5px; border-radius: 3px; border-left: 3px solid transparent; }
            .tx { border-left-color: #007acc; background: #1a2a35; }
            .rx { border-left-color: #d16969; background: #2d1a1a; }
            .mcp { border-left-color: #6a9955; color: #888; font-style: italic; }
            .timestamp { color: #555; margin-right: 8px; }
            #logWrapper.hide-sys .mcp { display: none; }
        </style>
    </head>
    <body>
        <div id="statusBar">
            <div id="indicator"></div>
            <span id="statusText">MCP</span>
            <span id="tcpPort">:…</span>
            <span class="divider">|</span>
            <span id="portText" class="closed">no port open</span>
            <button id="sysToggle">show system</button>
        </div>
        <div id="logWrapper"><div id="log"></div></div>
        <script>
            const logWrapper = document.getElementById('logWrapper');
            const log = document.getElementById('log');
            const indicator = document.getElementById('indicator');
            const portText = document.getElementById('portText');
            const tcpPortEl = document.getElementById('tcpPort');
            const sysToggle = document.getElementById('sysToggle');
            let isConnected = false;
            let glowTimeout = null;
            let sysHidden = true;
            let currentRxDiv = null;
            logWrapper.classList.add('hide-sys');

            sysToggle.addEventListener('click', () => {
                sysHidden = !sysHidden;
                logWrapper.classList.toggle('hide-sys', sysHidden);
                sysToggle.textContent = sysHidden ? 'show system' : 'hide system';
            });

            function appendLine(cssClass, label, text) {
                const atBottom = logWrapper.scrollHeight - logWrapper.scrollTop - logWrapper.clientHeight < 10;
                const div = document.createElement('div');
                div.className = 'line ' + cssClass;
                const time = new Date().toLocaleTimeString();
                const escaped = text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
                div.innerHTML = \`<span class="timestamp">[\${time}]</span><b>[\${label}]</b> \${escaped}\`;
                log.appendChild(div);
                if (atBottom) { logWrapper.scrollTop = logWrapper.scrollHeight; }
                return div;
            }

            function appendRx(chunk) {
                // Normalise CR+LF and bare CR to LF
                const text = chunk.replace(/\\r\\n/g, '\\n').replace(/\\r/g, '\\n');
                const parts = text.split('\\n');
                for (let i = 0; i < parts.length; i++) {
                    if (parts[i].length > 0) {
                        if (!currentRxDiv) {
                            currentRxDiv = appendLine('rx', 'RX', '');
                            // appendLine sets innerHTML — get the content node to append to
                        }
                        const content = currentRxDiv.lastChild;
                        content.textContent += parts[i];
                        const atBottom = logWrapper.scrollHeight - logWrapper.scrollTop - logWrapper.clientHeight < 10;
                        if (atBottom) { logWrapper.scrollTop = logWrapper.scrollHeight; }
                    }
                    // newline → seal this line, next chunk starts fresh
                    if (i < parts.length - 1) { currentRxDiv = null; }
                }
            }

            window.addEventListener('message', event => {
                const { type, data, path, baudRate } = event.data;

                if (type === 'TCP_PORT') {
                    tcpPortEl.textContent = ':' + event.data.port;
                    return;
                }
                if (type === 'PORT_OPENED') {
                    portText.className = '';
                    portText.textContent = path + ' @ ' + baudRate;
                    return;
                }
                if (type === 'PORT_CLOSED') {
                    portText.className = 'closed';
                    portText.textContent = 'no port open';
                    currentRxDiv = null;
                    return;
                }
                if (type === 'CLIENT_CONNECTED') {
                    isConnected = true;
                    indicator.className = 'connected';
                    return;
                }
                if (type === 'CLIENT_DISCONNECTED') {
                    isConnected = false;
                    indicator.className = '';
                    return;
                }

                if (type === 'MCP') {
                    indicator.className = 'active';
                    clearTimeout(glowTimeout);
                    glowTimeout = setTimeout(() => {
                        indicator.className = isConnected ? 'connected' : '';
                    }, 1500);
                }

                if (type === 'RX') {
                    appendRx(data);
                    return;
                }

                currentRxDiv = null; // TX/MCP messages always start a new line
                appendLine(type.toLowerCase(), type, data);
            });
        </script>
    </body>
    </html>`;
}