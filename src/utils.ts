import * as net from 'net';

export function serialErrorHint(portPath: string, err: Error & { code?: string }): string {
    switch (err.code) {
        case 'EACCES':
        case 'EPERM':
            return `Permission denied on ${portPath}.\n` +
                   `  Fix (Linux): sudo chmod 666 ${portPath}\n` +
                   `  Or add your user to the dialout group: sudo usermod -a -G dialout $USER  (requires re-login)`;
        case 'EBUSY':
            return `Port ${portPath} is busy — another application has it open.\n` +
                   `  Close other serial monitors, IDEs, or debug probes using this port, then retry.`;
        case 'ENOENT':
            return `Port ${portPath} not found. Use list_ports to see available ports.`;
        default:
            return err.message;
    }
}

export async function listenOnAvailablePort(server: net.Server, startPort: number): Promise<number> {
    for (let port = startPort; port < startPort + 10; port++) {
        try {
            await new Promise<void>((resolve, reject) => {
                const onError = (err: Error) => { server.removeListener('listening', onListen); reject(err); };
                const onListen = () => { server.removeListener('error', onError); resolve(); };
                server.once('error', onError);
                server.once('listening', onListen);
                server.listen(port, '127.0.0.1');
            });
            return port;
        } catch (err: any) {
            if (err.code !== 'EADDRINUSE') { throw err; }
        }
    }
    throw new Error(`No available TCP port found in range ${startPort}–${startPort + 9}`);
}
