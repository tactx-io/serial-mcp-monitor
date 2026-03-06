import * as assert from 'assert';
import * as net from 'net';
import { serialErrorHint, listenOnAvailablePort } from '../utils.js';

// ── serialErrorHint ──────────────────────────────────────────────────────────

suite('serialErrorHint', () => {
    function makeErr(message: string, code: string): Error & { code: string } {
        return Object.assign(new Error(message), { code });
    }

    test('EACCES includes chmod and dialout hints', () => {
        const result = serialErrorHint('/dev/ttyUSB0', makeErr('Permission denied', 'EACCES'));
        assert.ok(result.includes('chmod 666 /dev/ttyUSB0'), 'should mention chmod with port path');
        assert.ok(result.includes('dialout'), 'should mention dialout group');
    });

    test('EPERM gives same hint as EACCES', () => {
        const result = serialErrorHint('/dev/ttyUSB0', makeErr('Operation not permitted', 'EPERM'));
        assert.ok(result.includes('chmod 666'), 'should mention chmod');
        assert.ok(result.includes('dialout'), 'should mention dialout group');
    });

    test('EBUSY suggests closing other applications', () => {
        const result = serialErrorHint('/dev/ttyUSB0', makeErr('Resource busy', 'EBUSY'));
        assert.ok(result.toLowerCase().includes('busy'), 'should mention busy');
        assert.ok(result.includes('Close'), 'should suggest closing other apps');
    });

    test('ENOENT includes port path and suggests list_ports', () => {
        const result = serialErrorHint('/dev/ttyUSB99', makeErr('No such file', 'ENOENT'));
        assert.ok(result.includes('/dev/ttyUSB99'), 'should include the port path');
        assert.ok(result.includes('list_ports'), 'should mention list_ports');
    });

    test('unknown error code returns original message', () => {
        const result = serialErrorHint('/dev/ttyUSB0', makeErr('Something weird', 'EUNKNOWN'));
        assert.strictEqual(result, 'Something weird');
    });
});

// ── listenOnAvailablePort ────────────────────────────────────────────────────

suite('listenOnAvailablePort', () => {
    const BASE = 19200; // port range unlikely to conflict with other services

    function closeServer(s: net.Server): Promise<void> {
        return new Promise((res) => s.close(() => res()));
    }

    function occupyPort(port: number): Promise<net.Server> {
        return new Promise((resolve, reject) => {
            const s = net.createServer();
            s.once('error', reject);
            s.listen(port, '127.0.0.1', () => resolve(s));
        });
    }

    test('binds to the start port when free', async () => {
        const server = net.createServer();
        try {
            const port = await listenOnAvailablePort(server, BASE);
            assert.strictEqual(port, BASE);
        } finally {
            await closeServer(server);
        }
    });

    test('skips one blocked port and binds to the next', async () => {
        const blocker = await occupyPort(BASE + 10);
        const server = net.createServer();
        try {
            const port = await listenOnAvailablePort(server, BASE + 10);
            assert.strictEqual(port, BASE + 11);
        } finally {
            await closeServer(server);
            await closeServer(blocker);
        }
    });

    test('skips multiple consecutive blocked ports', async () => {
        const blockers = await Promise.all([BASE + 20, BASE + 21, BASE + 22].map(occupyPort));
        const server = net.createServer();
        try {
            const port = await listenOnAvailablePort(server, BASE + 20);
            assert.strictEqual(port, BASE + 23);
        } finally {
            await closeServer(server);
            await Promise.all(blockers.map(closeServer));
        }
    });

    test('throws when all 10 ports in range are occupied', async () => {
        const start = BASE + 30;
        const blockers = await Promise.all(
            Array.from({ length: 10 }, (_, i) => occupyPort(start + i))
        );
        const server = net.createServer();
        try {
            await assert.rejects(
                () => listenOnAvailablePort(server, start),
                /No available TCP port/
            );
        } finally {
            await Promise.all(blockers.map(closeServer));
        }
    });
});
