import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fork } from 'node:child_process';
import { once } from 'node:events';

// Use a fresh config so a custom css-doodle version doesn't affect the result,
// set before loading the CLI modules, which read the config when loaded.
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cssd-preview-'));
process.env.XDG_CONFIG_HOME = path.join(tmpDir, '.config');
after(() => fs.rm(tmpDir, { recursive: true, force: true }));

const { findSystemBrowser } = await import('../lib/browser.js');
const { defaultAppArgs, previewServerPath } = await import('../lib/static.js');
const { getExportOptions, getExportOutput } = await import('../lib/preview/export.js');
const { default: puppeteer } = await import('puppeteer-core');
const { WebSocket } = await import('ws');

const executablePath = await findSystemBrowser();

describe('getExportOptions', () => {
    it('renders the code with the seed and the size of the window', () => {
        assert.deepStrictEqual(getExportOptions({ seed: 1702, width: 636.4, height: 686 }), {
            type: 'css',
            yes: true,
            quiet: true,
            windowWidth: 636,
            windowHeight: 686,
            seed: '1702',
        });
    });

    it('keeps the window size in range and leaves out a missing seed', () => {
        const options = getExportOptions({ width: 20000, height: -5 });
        assert.strictEqual(options.windowWidth, 8192);
        assert.strictEqual(options.windowHeight, 1);
        assert.strictEqual(options.seed, undefined);
        assert.strictEqual(getExportOptions({}).windowWidth, undefined);
    });
});

describe('getExportOutput', () => {
    it('names the image after the file and the seed, without overwriting', async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cssd-export-'));
        try {
            assert.strictEqual(await getExportOutput('abc', 42, dir), path.join(dir, 'abc-42.png'));
            await fs.writeFile(path.join(dir, 'abc-42.png'), '');
            assert.strictEqual(await getExportOutput('abc', 42, dir), path.join(dir, 'abc-42-1.png'));
            assert.strictEqual(await getExportOutput('my doodle', 'a/b', dir), path.join(dir, 'my-doodle-a-b.png'));
            assert.match(await getExportOutput(undefined, undefined, dir), /image-\d+\.png$/);
        } finally {
            await fs.rm(dir, { recursive: true });
        }
    });
});

// The preview server on a file, and its page in a headless browser, as `cssd run` opens it.
describe('preview window', { skip: !executablePath && 'no browser found' }, () => {
    const source = path.join(tmpDir, 'abc.css');
    let browser, server, page, url;
    let output = '';

    before(async () => {
        await fs.writeFile(source, '@grid: 3 / 200px; background: hsl(@r(360) 70% 60%);');
        server = fork(previewServerPath, [source, 'abc'], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], cwd: tmpDir });
        server.stdout.on('data', (data) => output += data);
        server.stderr.on('data', (data) => output += data);
        [{ url }] = await once(server, 'message');
        browser = await puppeteer.launch({ executablePath, headless: true, args: defaultAppArgs });
    });

    after(async () => {
        await browser?.close();
        // Windows can't remove the directory while the server is still running in it.
        if (server?.kill()) await once(server, 'exit');
    });

    afterEach(async () => {
        await page?.close();
        page = null;
    });

    // The same instance each time, so the server doesn't take a closed page for a closed window.
    async function open(params = '') {
        page = await browser.newPage();
        await page.goto(`${url}/?title=abc.css&instance=test${params}`);
        await waitFor(() => document.querySelector('css-doodle')?.grid.x === 3);
    }

    function waitFor(fn, arg) {
        return page.waitForFunction(fn, { timeout: 10000 }, arg);
    }

    const seedOf = () => page.$eval('css-doodle', (el) => el.seed);

    it('keeps the seed when the file changes', async () => {
        await open();
        const seed = await seedOf();
        await fs.writeFile(source, '@grid: 4 / 200px; background: hsl(@r(360) 70% 60%);');
        await waitFor(() => document.querySelector('css-doodle').grid.x === 4);
        assert.strictEqual(await seedOf(), seed);
        await fs.writeFile(source, '@grid: 3 / 200px; background: hsl(@r(360) 70% 60%);');
    });

    it('starts with an empty file, and draws it once it has code', async () => {
        await fs.writeFile(source, '');
        page = await browser.newPage();
        await page.goto(`${url}/?title=abc.css&instance=test`);
        await waitFor(() => document.querySelector('css-doodle'));
        assert.strictEqual(await page.$eval('#problems', (el) => el.hidden), true);
        await fs.writeFile(source, '@grid: 3 / 200px; background: hsl(@r(360) 70% 60%);');
        await waitFor(() => document.querySelector('css-doodle').grid?.x === 3);
        await waitFor(() => document.title.includes('(200x200)'));
    });

    it('shows the seed in the title', async () => {
        await open();
        const seed = await seedOf();
        assert.match(seed, /^\d+$/);
        await waitFor((seed) => document.title.endsWith(`seed ${seed}`), seed);
    });

    it('draws another seed when the doodle is clicked', async () => {
        await open();
        const seed = await seedOf();
        await page.click('css-doodle');
        await waitFor((seed) => document.querySelector('css-doodle').seed !== seed, seed);
        const next = await seedOf();
        await waitFor((seed) => document.title.endsWith(`seed ${seed}`), next);
    });

    it('starts with the seed given by --seed', async () => {
        await open('&seed=1702');
        assert.strictEqual(await seedOf(), '1702');
    });

    it('lets a seed in the code win', async () => {
        await open('&seed=1702');
        await fs.writeFile(source, '@seed: 42; @grid: 4 / 200px; background: hsl(@r(360) 70% 60%);');
        await waitFor(() => document.querySelector('css-doodle').seed === '42');
        await fs.writeFile(source, '@grid: 3 / 200px; background: hsl(@r(360) 70% 60%);');
        await waitFor(() => document.querySelector('css-doodle').seed === '1702');
    });

    async function waitForOutput(pattern) {
        for (let i = 0; i < 100 && !pattern.test(output); i++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.match(output, pattern);
    }

    const count = (text) => output.split(text).length - 1;
    const problemsText = () => page.$eval('#problems', (el) => el.hidden ? '' : el.textContent);

    it('shows the warnings at the bottom of the window, and prints them once in the terminal', async () => {
        await open();
        await fs.writeFile(source, '@grid: 3 / 200px;\nbackground: @foo();');
        await waitFor(() => !document.getElementById('problems').hidden);
        assert.match(await problemsText(), /^⚠ unknown @foo\(\) \(2:13\)$/);
        await waitForOutput(/⚠ unknown @foo\(\) \(2:13\)/);

        // The same warnings again aren't printed again.
        await fs.writeFile(source, '@grid: 4 / 200px;\nbackground: @foo();');
        await waitFor(() => document.querySelector('css-doodle').grid.x === 4);
        assert.match(await problemsText(), /^⚠ unknown @foo\(\) \(2:13\)$/);
        await fs.writeFile(source, '@grid: 3 / 200px; background: hsl(@r(360) 70% 60%);');
        await waitFor(() => document.getElementById('problems').hidden);
        await waitForOutput(/✓ no warnings/);
        assert.strictEqual(count('unknown @foo()'), 1);
    });

    it('shows the errors thrown on the page', async () => {
        await open();
        // A script of the page's own, as the errors of evaluated functions reach the page as `Script error.`
        await page.addScriptTag({ content: 'setTimeout(() => { throw new Error("boom") })' });
        await waitFor(() => /✗ .*boom/.test(document.getElementById('problems').textContent));
        await waitForOutput(/✗ .*boom/);
        // The next update starts over.
        await page.click('css-doodle');
        await waitFor(() => document.getElementById('problems').hidden);
    });

    it('keeps the window clear in fullscreen', async () => {
        await fs.writeFile(source, '@grid: 3 / 200px;\nbackground: @bar();');
        await open('&fullscreen=1');
        await waitFor(() => document.getElementById('problems').textContent.includes('@bar()'));
        assert.strictEqual(await problemsText(), '');
        await waitForOutput(/⚠ unknown @bar\(\)/);
        await fs.writeFile(source, '@grid: 3 / 200px; background: hsl(@r(360) 70% 60%);');
    });

    it('saves a PNG of the doodle with its seed on S', async () => {
        await open();
        const seed = await seedOf();
        await page.keyboard.press('s');
        await waitFor(() => /^saved /.test(document.getElementById('status').textContent));
        const name = `abc-${seed}.png`;
        assert.strictEqual(await page.$eval('#status', (el) => el.textContent), `saved ${name}`);
        await waitForOutput(new RegExp(`✓ saved to ${name}`));
        // 200px at the scale of 2, as `cssd render` makes it.
        const png = await fs.readFile(path.join(tmpDir, name));
        assert.strictEqual(png.readUInt32BE(16), 400);
        assert.strictEqual(png.readUInt32BE(20), 400);
    });

    it('refuses connections from other pages', async () => {
        const connect = (origin) =>
            new Promise((resolve) => {
                const ws = new WebSocket(url.replace('http', 'ws') + '?instance=other', { origin });
                ws.on('open', () => resolve('open') || ws.terminate());
                ws.on('error', () => resolve('refused'));
            });
        assert.strictEqual(await connect('https://example.com'), 'refused');
        assert.strictEqual(await connect(url), 'open');
    });
});
