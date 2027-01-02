import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

// Use a fresh config so a custom css-doodle version doesn't affect the result,
// set before loading the CLI modules, which read the config when loaded.
// Not by changing HOME, since Chrome on Windows fails to launch with another USERPROFILE.
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cssd-record-'));
process.env.XDG_CONFIG_HOME = path.join(tmpDir, '.config');
after(() => fs.rm(tmpDir, { recursive: true, force: true }));

const { findSystemBrowser } = await import('../lib/browser.js');
const { defaultAppArgs } = await import('../lib/static.js');
const { prepareOutput, render } = await import('../lib/render/index.js');

const cli = fileURLToPath(new URL('../bin/index.js', import.meta.url));
const browser = await findSystemBrowser();

// The runners have no real GPU and record fewer frames per second: 15-40 on Windows, enough to tell
// the animation is recorded, but 7-30 on macOS, too close to the 2-4 of a still video to check.
function minFrames(frames) {
    if (!process.env.CI) return frames;
    if (process.platform === 'darwin') return 1;
    if (process.platform === 'win32') return 10;
    return frames;
}

// Reads the codec, frame size and frame count of a recording, which has a single video track.
function readMp4(buf) {
    const info = { codec: null, width: 0, height: 0, frames: 0 };
    const containers = ['moov', 'trak', 'mdia', 'minf', 'stbl', 'moof', 'traf'];
    const walk = (start, end) => {
        for (let i = start; i + 8 <= end;) {
            let size = buf.readUInt32BE(i);
            const type = buf.toString('latin1', i + 4, i + 8);
            if (size === 1) size = Number(buf.readBigUInt64BE(i + 8));
            if (size === 0) size = end - i;
            if (size < 8) break;
            if (containers.includes(type)) {
                walk(i + 8, i + size);
            } else if (type === 'stsd') {
                const entry = i + 16;
                info.codec = buf.toString('latin1', entry + 4, entry + 8);
                info.width = buf.readUInt16BE(entry + 32);
                info.height = buf.readUInt16BE(entry + 34);
            } else if (type === 'stsz') {
                info.frames += buf.readUInt32BE(i + 16);
            } else if (type === 'trun') {
                info.frames += buf.readUInt32BE(i + 12);
            }
            i += size;
        }
    };
    walk(0, buf.length);
    return info;
}

// The color of the top left pixel. It's stored as it is, since the filters of PNG have nothing before it to refer to.
function readFirstPixel(png) {
    const data = [];
    for (let i = 8; i < png.length;) {
        const size = png.readUInt32BE(i);
        if (png.toString('latin1', i + 4, i + 8) === 'IDAT') {
            data.push(png.subarray(i + 8, i + 8 + size));
        }
        i += size + 12;
    }
    return [...inflateSync(Buffer.concat(data)).subarray(1, 4)];
}

// Chrome only writes a frame when something changes on the page,
// so the frame count tells how much of an animation was recorded.
describe('record', { skip: !browser && 'no browser found' }, () => {
    const spin = `
        @grid: 4 / 200px;
        background: hsl(calc(@i * 20), 70%, 60%);
        animation: spin 1s linear infinite;
        @keyframes spin { to { transform: rotate(1turn) } }
    `;

    async function renderFile(name, code, ext, args) {
        const source = path.join(tmpDir, `${name}.css`);
        const output = path.join(tmpDir, `${name}.${ext}`);
        await fs.writeFile(source, code);
        await promisify(execFile)(process.execPath, [cli, 'render', source, '-o', output, '-q', '-y', ...args]);
        return output;
    }

    // Records again when there are too few frames, as the Windows runner stalls now and then and gets 3-5
    // of a running animation. A video that's still because of a bug is still each time.
    async function record(min, renderVideo) {
        let info;
        for (let attempts = process.env.CI ? 3 : 1; attempts > 0; attempts--) {
            info = readMp4(await fs.readFile(await renderVideo()));
            if (info.frames >= min) break;
        }
        return info;
    }

    // The first launch of the browser is slow on the runners, and once recorded a still video on macOS.
    before(() => renderFile('warm-up', spin, 'png', []));

    it('should record the doodle at 60fps', async () => {
        const min = minFrames(45);
        const info = await record(min, () => renderFile('spin', spin, 'mp4', ['-t', '1s', '-x', '2']));
        assert.strictEqual(info.codec, 'av01');
        assert.strictEqual(info.width, 400);
        assert.strictEqual(info.height, 400);
        assert.ok(info.frames >= min, `expected about 60 frames, got ${info.frames}`);
    });

    it('should record the animation from the start', async () => {
        const code = `
            @grid: 4 / 200px;
            background: red;
            animation: shrink 1s forwards;
            @keyframes shrink { to { transform: scale(.5) } }
        `;
        const min = minFrames(50);
        const info = await record(min, () => renderFile('once', code, 'mp4', ['-t', '2s']));
        assert.ok(info.frames >= min, `expected about 60 frames of the 1s animation, got ${info.frames}`);
    });

    // css-doodle pauses when the system reduces motion.
    it('should record the animation when the system reduces motion', async () => {
        const output = path.join(tmpDir, 'reduced.mp4');
        const min = minFrames(45);
        let info;
        // Chrome takes the setting from the system, so force it in Chrome, rendering in this process to add the flag.
        defaultAppArgs.push('--force-prefers-reduced-motion');
        try {
            info = await record(min, async () => {
                const options = { output, type: 'css', time: 1000, quiet: true, yes: true };
                await prepareOutput(options);
                return await render(spin, options);
            });
        } finally {
            defaultAppArgs.pop();
        }
        assert.ok(info.frames >= min, `expected about 60 frames, got ${info.frames}`);
    });
});

describe('render in dark mode', { skip: !browser && 'no browser found' }, () => {
    async function renderFirstPixel(name, type, code) {
        const output = path.join(tmpDir, `${name}.png`);
        // Chrome takes the mode from the system, so force the dark one, 0, in Chrome.
        defaultAppArgs.push('--blink-settings=preferredColorScheme=0');
        try {
            const options = { output, type, quiet: true, yes: true };
            await prepareOutput(options);
            await render(code, options);
        } finally {
            defaultAppArgs.pop();
        }
        return readFirstPixel(await fs.readFile(output));
    }

    it('should draw the doodle as in light mode', async () => {
        const code = `
            :doodle { @size: 50px; background: rgb(0, 0, 255) }
            @media (prefers-color-scheme: dark) { :doodle { background: rgb(255, 0, 0) } }
        `;
        assert.deepStrictEqual(await renderFirstPixel('dark-doodle', 'css', code), [0, 0, 255]);
    });

    it('should keep the page white behind the HTML from stdin', async () => {
        assert.deepStrictEqual(await renderFirstPixel('dark-html', 'stdin', '<!doctype html><p>'), [255, 255, 255]);
    });

    it('should leave the dark mode to the HTML from stdin', async () => {
        const code = '<!doctype html><style>@media (prefers-color-scheme: dark) { html { background: rgb(0, 255, 0) } }</style>';
        assert.deepStrictEqual(await renderFirstPixel('dark-style', 'stdin', code), [0, 255, 0]);
    });
});
