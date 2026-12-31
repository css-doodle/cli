import { after, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { findSystemBrowser } from '../lib/browser.js';

const hasBrowser = Boolean(await findSystemBrowser());
const root = path.join(import.meta.dirname, '..');
const cli = path.join(root, 'bin/index.js');
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cssd-config-'));
after(() => fs.rm(tmpDir, { recursive: true, force: true }));

// Runs in a process of its own, as the config is read when the CLI is loaded.
function run(args, configHome) {
    const env = { ...process.env, XDG_CONFIG_HOME: configHome, NO_COLOR: '1' };
    delete env.FORCE_COLOR;
    return new Promise((resolve) => {
        execFile(process.execPath, args, { env }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
    });
}

async function createConfig(name, content) {
    const home = path.join(tmpDir, name);
    const file = path.join(home, 'css-doodle/config.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (content !== undefined) {
        await fs.writeFile(file, content);
    }
    return { home, file };
}

describe('config file', () => {
    it('is written only when there is something to save', async () => {
        const home = path.join(tmpDir, 'new');
        assert.strictEqual((await run([cli, 'config', 'list'], home)).code, 0);
        await assert.rejects(fs.access(home));

        assert.strictEqual((await run([cli, 'config', 'set', 'browserPath', process.execPath], home)).code, 0);
        const saved = JSON.parse(await fs.readFile(path.join(home, 'css-doodle/config.json'), 'utf8'));
        assert.deepStrictEqual(saved, { browserPath: process.execPath });
    });

    it('is optional when its directory can not be created', async () => {
        // A file in place of the directory fails on every platform, and for root too.
        const home = path.join(tmpDir, 'file');
        await fs.writeFile(home, '');
        const version = await run([cli, '--version'], home);
        assert.strictEqual(version.code, 0);
        assert.match(version.stdout, /^\d+\.\d+\.\d+/);

        const { code, stderr } = await run([cli, 'config', 'set', 'browserPath', process.execPath], home);
        assert.strictEqual(code, 1);
        assert.match(stderr, /^✗ failed to save the config: /m);
    });

    it('is kept when it can not be parsed', async () => {
        const broken = '{ "css-doodle": "/my/css-doodle.js", }';
        const { home, file } = await createConfig('broken', broken);
        const { code, stderr } = await run([cli, 'config', 'set', 'browserPath', process.execPath], home);
        assert.strictEqual(code, 1);
        assert.match(stderr, /ignored the config file/);
        assert.match(stderr, /fix or remove .*config\.json first/);
        assert.strictEqual(await fs.readFile(file, 'utf8'), broken);
    });

    it('keeps a configured browser that is missing', { skip: !hasBrowser && 'no browser found' }, async () => {
        const content = JSON.stringify({ browserPath: path.join(tmpDir, 'missing-browser') });
        const { home, file } = await createConfig('missing', content);
        const browser = pathToFileURL(path.join(root, 'lib/browser.js')).href;
        const code = `import { resolveBrowser } from ${JSON.stringify(browser)}; await resolveBrowser();`;
        const { stderr } = await run(['--input-type=module', '-e', code, 'cssd'], home);
        assert.match(stderr, /browser in config not found: .*missing-browser/);
        assert.strictEqual(await fs.readFile(file, 'utf8'), content);
    });
});
