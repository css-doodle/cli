import { after, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { Buffer } from 'node:buffer';

// Use a fresh config so a custom css-doodle version doesn't affect the result,
// set before loading the CLI modules, which read the config when loaded.
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cssd-variations-'));
process.env.XDG_CONFIG_HOME = path.join(tmpDir, '.config');
after(() => fs.rm(tmpDir, { recursive: true, force: true }));

const { findSystemBrowser } = await import('../lib/browser.js');
const { parseCount } = await import('../lib/handler.js');
const { isDoodleSource, prepareOutput, render } = await import('../lib/render/index.js');
const { buildVariationsHTML, randomSeeds } = await import('../lib/render/variations.js');

const browser = await findSystemBrowser();

describe('parseCount', () => {
    it('accepts integers between 1 and 100', () => {
        assert.strictEqual(parseCount('1'), 1);
        assert.strictEqual(parseCount('100'), 100);
    });

    it('rejects other values', () => {
        for (const value of ['0', '-1', '1.5', '101', 'abc', '']) {
            assert.throws(() => parseCount(value), /invalid count/);
        }
    });
});

describe('randomSeeds', () => {
    it('returns unique and short seeds', () => {
        const seeds = randomSeeds(100);
        assert.strictEqual(new Set(seeds).size, 100);
        assert.ok(seeds.every((seed) => Number.isInteger(seed) && seed >= 0 && seed < 1e6));
    });
});

describe('isDoodleSource', () => {
    it('tells the css-doodle code from HTML and links', () => {
        for (const type of ['css', 'cssd', 'doodle', 'stdin']) {
            assert.strictEqual(isDoodleSource('@grid: 5', type), true);
        }
        assert.strictEqual(isDoodleSource('<div></div>', 'stdin'), false);
        for (const type of ['html', 'codepen', 'webpage']) {
            assert.strictEqual(isDoodleSource('', type), false);
        }
    });
});

describe('buildVariationsHTML', () => {
    // A PNG header with the width at byte 16.
    function createImages(count, width) {
        const data = Buffer.alloc(24);
        data.writeUInt32BE(width, 16);
        return Array.from({ length: count }, (_, i) => ({ seed: 1000 + i, data }));
    }

    it('labels the images in a grid close to a square', () => {
        const html = buildVariationsHTML(createImages(5, 400), 2);
        assert.match(html, /<figcaption>1000<\/figcaption>[\s\S]*<figcaption>1004<\/figcaption>/);
        assert.match(html, /repeat\(3, minmax\(200px,/);
    });

    it('limits the width of the images', () => {
        assert.match(buildVariationsHTML(createImages(1, 4000), 2), /repeat\(1, minmax\(320px,/);
    });
});

describe('prepareOutput with variations', () => {
    it('only takes image formats', async () => {
        await assert.rejects(prepareOutput({ vary: 2, time: 1000 }), /only supports image formats/);
        await assert.rejects(prepareOutput({ vary: 2, output: 'a.mp4' }), /only supports image formats/);
    });
});

describe('render variations', { skip: !browser && 'no browser found' }, () => {
    const code = '@grid: 3 / 60px; background: hsl(@r(360) 70% 60%);';

    async function renderCode(code, options) {
        options = { type: 'css', title: 'code', quiet: true, ...options };
        assert.strictEqual(await prepareOutput(options), true);
        return render(code, options);
    }

    it('puts them together in one image', async () => {
        const output = await renderCode(code, { vary: 4, output: path.join(tmpDir, 'out/') });
        assert.strictEqual(output, path.join(tmpDir, 'out', 'code-variations.png'));
        // At the scale of 2, two columns of at least 60px, a gap and the padding of 24px.
        assert.ok((await fs.readFile(output)).readUInt32BE(16) >= (60 * 2 + 24 * 3) * 2);
    });

    it('labels each with the seed that draws it again', async (t) => {
        // Reads the images and the labels from the page before it's saved as one image.
        const from = t.mock.method(Buffer, 'from');
        t.mock.method(Math, 'random', () => .001702);
        await renderCode(code, { vary: 1, output: path.join(tmpDir, 'one.png') });
        const [shown] = from.mock.calls.map((call) => call.result).filter((data) => data.toString('latin1', 1, 4) === 'PNG');
        const again = await renderCode(code, { seed: '1702', output: path.join(tmpDir, 'again.png') });
        assert.ok(shown.equals(await fs.readFile(again)));
    });

    it('reports a seed set in the code', async () => {
        await assert.rejects(renderCode(`@seed: 42; ${code}`, { vary: 2, output: path.join(tmpDir, 'fixed.png') }), /sets the seed to '42'/);
    });

    it('only takes css-doodle code', async () => {
        await assert.rejects(renderCode('<p>', { type: 'stdin', vary: 2 }), /only applies to css-doodle source code/);
    });
});
