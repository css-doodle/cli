import fs from 'node:fs/promises';
import os from 'node:os';
import process from 'node:process';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkExists, log } from './utils.js';

import pkgInfo from '../package.json' with { type: 'json' };

const isLinux = os.platform() === 'linux';
const configRoot = process.env.XDG_CONFIG_HOME || join(os.homedir(), '.config');
const configDir = join(configRoot, 'css-doodle');
const configFilePath = join(configDir, 'config.json');
const configDownloadDir = join(configDir, 'download');

const configOldDir = join(os.homedir(), '.css-doodle');

if (await checkExists(configOldDir) && !await checkExists(configDir)) {
    log.warn(`config directory ${configOldDir} is deprecated.\nMoving to ${configDir}.\n`);
    try {
        await fs.mkdir(configRoot, { recursive: true });
        await fs.rename(configOldDir, configDir);
    } catch (e) {
        log.error(`failed to move config directory: ${e.message}`);
    }
}

function getDefaultAppArgs() {
    const args = [
        '--disable-infobars',
        '--disable-extensions',
        '--disable-gpu-driver-bug-workarounds',
        '--disable-zero-copy',
        '--enable-experimental-web-platform-features',
        '--enable-gpu-rasterization',
        '--enable-oop-rasterization',
        '--enable-webgl-draft-extensions',
        '--enable-composited-animations',
        '--enable-optimized-css',
        '--enable-accelerated-2d-canvas',
        '--enable-gpu',
        '--ignore-gpu-blocklist',
    ];

    if (isLinux) {
        args.push('--no-sandbox', '--disable-setuid-sandbox');
    }

    return args;
}

function getPackageInfo() {
    const name = basename(process.argv[1]);
    const programName = pkgInfo.bin?.[name] ? name : 'cssd';
    return Object.assign(pkgInfo, { programName });
}

export async function getCssDoodleLib() {
    const libPath = config['css-doodle'];
    if (libPath) {
        const libFile = extname(libPath) ? libPath : join(libPath, 'css-doodle.min.js');
        if (await checkExists(libFile)) {
            return fs.readFile(libFile, 'utf8');
        }
        log.warn(`css-doodle in config not found: ${libPath}.\nUsed default css-doodle instead.\n`);
    }
    return fs.readFile(fileURLToPath(import.meta.resolve('css-doodle')), 'utf8');
}

// Import a module from `src/exports/` of the custom css-doodle set in config,
// returns null when no custom version is configured.
export function importCustomModule(name) {
    const libPath = config['css-doodle'];
    if (!libPath) return null;
    const libDir = extname(libPath) ? dirname(libPath) : libPath;
    return import(pathToFileURL(join(libDir, 'src/exports', name, 'index.js')).href);
}

export async function getBrowserPath() {
    const browserPath = getConfiguredBrowserPath();
    if (browserPath && await checkExists(browserPath)) {
        return browserPath;
    }
    return '';
}

// The path in config, even when there's no browser at it.
export function getConfiguredBrowserPath() {
    return config['browserPath'] || config['browser-path'] || config['executablePath'] || config['executable-path'] || '';
}

// Remember the browser found, to skip looking for it next time. It's fine if it can't be saved,
// e.g. in a container with a read-only home.
export async function setBrowserPath(browserPath) {
    config['browserPath'] = browserPath;
    await saveConfigFile().catch(() => {});
}

export async function saveConfigFile() {
    // Saving would drop everything in the file.
    if (configError) {
        throw new Error(`fix or remove ${configFilePath} first`);
    }
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(configFilePath, JSON.stringify(config, null, 2));
}

let configError;

async function getConfigContent(configFilePath) {
    try {
        const content = JSON.parse(await fs.readFile(configFilePath, 'utf8'));
        if (content === null || typeof content !== 'object' || Array.isArray(content)) {
            throw new Error('expected an object');
        }
        return content;
    } catch (e) {
        if (e.code !== 'ENOENT') {
            configError = e;
            log.warn(`ignored the config file ${configFilePath}: ${e.message}`);
        }
        return {};
    }
}

export const config = await getConfigContent(configFilePath);
export const configDownloadPath = configDownloadDir;

export const previewClient = await fs.readFile(join(import.meta.dirname, './preview/client.html'));
export const previewServerPath = join(import.meta.dirname, './preview/server.js');
export const defaultAppArgs = getDefaultAppArgs();
export const pkg = getPackageInfo();
