import path from 'node:path';
import { checkExists } from '../utils.js';

const maxWindowSize = 8192;

// Options for render() to draw what the window shows: the doodle with its seed, in a window of the same size.
export function getExportOptions(input = {}) {
    const size = (value) => Math.min(Math.max(Math.round(Number(value)) || 0, 1), maxWindowSize);
    const options = { type: 'css', yes: true, quiet: true };
    if (input.width && input.height) {
        options.windowWidth = size(input.width);
        options.windowHeight = size(input.height);
    }
    if (input.seed !== undefined && input.seed !== null && input.seed !== '') {
        options.seed = String(input.seed);
    }
    return options;
}

// Named like the output of `cssd render`, e.g. `code-1702.png`, numbered instead of overwriting a file.
export async function getExportOutput(name, seed, dir = '.') {
    const title = String(name || 'image').replace(/[^\w.-]+/g, '-');
    const tag = seed === undefined || seed === null || seed === '' ? Date.now() : String(seed).replace(/[^\w.-]+/g, '-');
    const base = path.join(dir, `${title}-${tag}`);
    let output = `${base}.png`;
    for (let i = 1; await checkExists(output); i++) {
        output = `${base}-${i}.png`;
    }
    return output;
}
