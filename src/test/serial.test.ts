/**
 * Serial loopback integration tests.
 *
 * These tests require a virtual serial port pair connected in loopback.
 * If the environment variables are not set, the entire suite is skipped.
 *
 * Setup (Linux/macOS) — run this once before the tests and leave it running:
 *
 *   socat -d -d pty,raw,echo=0,link=/tmp/ttyVSER0 pty,raw,echo=0,link=/tmp/ttyVSER1
 *
 * Then run the tests with the env vars pointing at each end of the pair:
 *
 *   SERIAL_PORT_A=/tmp/ttyVSER0 SERIAL_PORT_B=/tmp/ttyVSER1 npm test
 *
 * PORT_A and PORT_B are the two ends of the loopback — data written to A
 * comes out on B and vice versa.
 */

import * as assert from 'assert';
import { SerialPort } from 'serialport';

const PORT_A = process.env.SERIAL_PORT_A;
const PORT_B = process.env.SERIAL_PORT_B;
const BAUD_RATE = 115200;

function openSerial(path: string): Promise<SerialPort> {
    return new Promise((resolve, reject) => {
        const port = new SerialPort({ path, baudRate: BAUD_RATE }, (err) => {
            if (err) { reject(err); } else { resolve(port); }
        });
    });
}

function closeSerial(port: SerialPort): Promise<void> {
    return new Promise((res) => port.isOpen ? port.close(() => res()) : res());
}

/**
 * Collect all data arriving on `port` for up to `timeoutMs` milliseconds.
 * Resolves once data arrives or the timeout fires, whichever comes first.
 */
function collect(port: SerialPort, timeoutMs = 1000): Promise<string> {
    return new Promise((resolve) => {
        let buf = '';
        const timer = setTimeout(() => {
            port.removeAllListeners('data');
            resolve(buf);
        }, timeoutMs);
        port.on('data', (chunk: Buffer) => {
            buf += chunk.toString();
            // Give a short window for more chunks before resolving
            clearTimeout(timer);
            setTimeout(() => {
                port.removeAllListeners('data');
                resolve(buf);
            }, 50);
        });
    });
}

function write(port: SerialPort, data: string): Promise<void> {
    return new Promise((resolve, reject) =>
        port.write(data, (err) => err ? reject(err) : resolve())
    );
}

// ── Suite ────────────────────────────────────────────────────────────────────

suite('Serial loopback integration', function () {
    this.timeout(5000);

    suiteSetup(function () {
        if (!PORT_A || !PORT_B) {
            console.log('  [skip] Set SERIAL_PORT_A and SERIAL_PORT_B to run serial tests.');
            this.skip();
        }
    });

    let portA: SerialPort;
    let portB: SerialPort;

    setup(async () => {
        portA = await openSerial(PORT_A!);
        portB = await openSerial(PORT_B!);
    });

    teardown(async () => {
        await closeSerial(portA);
        await closeSerial(portB);
    });

    test('data written to A is received on B', async () => {
        const rx = collect(portB);
        await write(portA, 'hello\n');
        assert.ok((await rx).includes('hello'), 'B should receive what A sent');
    });

    test('data written to B is received on A', async () => {
        const rx = collect(portA);
        await write(portB, 'world\n');
        assert.ok((await rx).includes('world'), 'A should receive what B sent');
    });

    test('multiple consecutive writes are all received', async () => {
        const rx = collect(portB, 1500);
        await write(portA, 'foo:');
        await write(portA, 'bar:');
        await write(portA, 'baz\n');
        const received = await rx;
        assert.ok(received.includes('foo:'), 'should contain first chunk');
        assert.ok(received.includes('bar:'), 'should contain second chunk');
        assert.ok(received.includes('baz'),  'should contain third chunk');
    });

    test('binary-safe: round-trips arbitrary bytes', async () => {
        const rx = collect(portB);
        const payload = Buffer.from([0x00, 0x01, 0x7f, 0xff, 0xfe]);
        const received = await new Promise<Buffer>((resolve) => {
            portB.once('data', resolve);
            portA.write(payload);
        });
        assert.deepStrictEqual(
            Array.from(received.slice(0, payload.length)),
            Array.from(payload)
        );
    });
});
