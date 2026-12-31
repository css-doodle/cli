import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import process from 'node:process';
import { Writable } from 'node:stream';
import { checkExists, createStyle, readTime, suggestSimilar } from '../lib/utils.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function withTempFile(content, callback) {
    const tempDir = await mkdtemp(join(tmpdir(), 'css-doodle-test-'));
    const testFile = join(tempDir, 'test.txt');
    await writeFile(testFile, content);
    try {
        return await callback(testFile);
    } finally {
        await rm(tempDir, { recursive: true });
    }
}

describe('readTime', () => {
    it('parses milliseconds', () => {
        assert.strictEqual(readTime('100ms'), 100);
        assert.strictEqual(readTime('0ms'), 0);
        assert.strictEqual(readTime('5000ms'), 5000);
    });

    it('parses plain numbers as milliseconds', () => {
        assert.strictEqual(readTime('100'), 100);
        assert.strictEqual(readTime('0'), 0);
        assert.strictEqual(readTime('5000'), 5000);
    });

    it('parses seconds', () => {
        assert.strictEqual(readTime('1s'), 1000);
        assert.strictEqual(readTime('0s'), 0);
        assert.strictEqual(readTime('5s'), 5000);
        assert.strictEqual(readTime('30s'), 30000);
    });

    it('parses minutes', () => {
        assert.strictEqual(readTime('1m'), 60000);
        assert.strictEqual(readTime('0m'), 0);
        assert.strictEqual(readTime('2m'), 120000);
    });

    it('parses decimal values', () => {
        assert.strictEqual(readTime('1.5s'), 1500);
        assert.strictEqual(readTime('0.5m'), 30000);
        assert.strictEqual(readTime('2.5'), 3);
    });

    it('returns 0 for undefined', () => {
        assert.strictEqual(readTime(undefined), 0);
    });

    it('throws for invalid formats', () => {
        const invalid = ['invalid', 'abc', '', '1d', '1h', '-1s', '.5s', '1.s'];
        for (const input of invalid) {
            assert.throws(() => readTime(input), /invalid time/, `expected error for "${input}"`);
        }
    });

    it('respects max option', () => {
        assert.strictEqual(readTime('100s', { max: 5000 }), 5000);
        assert.strictEqual(readTime('10s', { max: 5000 }), 5000);
        assert.strictEqual(readTime('3s', { max: 5000 }), 3000);
        assert.strictEqual(readTime('10000', { max: 5000 }), 5000);
    });
});

describe('checkExists', () => {
    it('returns true for existing file', async () => {
        const result = await withTempFile('test content', checkExists);
        assert.strictEqual(result, true);
    });

    it('returns false for non-existing file', async () => {
        assert.strictEqual(await checkExists('/non/existing/path/file.txt'), false);
    });

    it('returns false for non-existing directory', async () => {
        assert.strictEqual(await checkExists('/non/existing/directory/'), false);
    });
});

describe('suggestSimilar', () => {
    const commands = ['run', 'preview', 'render', 'gen', 'generate', 'config', 'use', 'parse', 'update'];

    it('suggests the closest command', () => {
        assert.strictEqual(suggestSimilar('rendr', commands), 'render');
        assert.strictEqual(suggestSimilar('renders', commands), 'render');
        assert.strictEqual(suggestSimilar('updte', commands), 'update');
    });

    it('counts swapped letters as one edit', () => {
        assert.strictEqual(suggestSimilar('conifg', commands), 'config');
        assert.strictEqual(suggestSimilar('prase', commands), 'parse');
    });

    it('returns undefined when nothing is close', () => {
        assert.strictEqual(suggestSimilar('foobar', commands), undefined);
        assert.strictEqual(suggestSimilar('help', commands), undefined);
    });
});

describe('createStyle', () => {
    // These win over the kind of the stream.
    const names = ['FORCE_COLOR', 'NO_COLOR', 'NODE_DISABLE_COLORS'];
    const env = Object.fromEntries(names.map((name) => [name, process.env[name]]));

    before(() => names.forEach((name) => delete process.env[name]));

    after(() => {
        for (const name of names) {
            if (env[name] !== undefined) process.env[name] = env[name];
        }
    });

    it('uses colors in a terminal only', () => {
        const terminal = Object.assign(new Writable(), { isTTY: true, getColorDepth: () => 24 });
        assert.strictEqual(createStyle(terminal).red('a'), '\x1b[31ma\x1b[39m');
        assert.strictEqual(createStyle(new Writable()).red('a'), 'a');
    });

    it("doesn't carry a style over to the next one", () => {
        const terminal = Object.assign(new Writable(), { isTTY: true, getColorDepth: () => 24 });
        const style = createStyle(terminal);
        style.bold;
        assert.strictEqual(style.red('a'), '\x1b[31ma\x1b[39m');
    });
});
