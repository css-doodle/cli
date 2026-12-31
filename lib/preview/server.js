import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import process from 'node:process';

import { WebSocketServer } from 'ws';
import watch from 'node-watch';

import { getCssDoodleLib, previewClient } from '../static.js';
import { log, style } from '../utils.js';
import { getExportOptions, getExportOutput } from './export.js';

// The name is the start of the image names, as `cssd render` names them, e.g. `code` for `code-1702.png`.
const [sourceFile, name = 'image'] = process.argv.slice(2);
const timers = {};

if (!sourceFile) {
    log.error('Usage: node server.js <source-file> [name]');
    process.exit(1);
}

const httpServer = createServer(async (req, res) => {
    const route = req.url.split('?')[0];
    switch (route) {
        case '/':
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(previewClient);
            break;
        case '/css-doodle':
            res.writeHead(200, {
                'Content-Type': 'application/javascript',
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': '*',
            });
            res.end(await getCssDoodleLib());
            break;
        case '/favicon.ico':
            res.writeHead(204);
            res.end();
            break;
        default:
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Not Found');
    }
});

// Only the window's own page: any page in a browser can open a WebSocket to 127.0.0.1,
// and this one reads the file and saves images.
const wsServer = new WebSocketServer({
    server: httpServer,
    verifyClient: ({ origin }) => origin === `http://127.0.0.1:${httpServer.address().port}`,
});

// The warnings and errors the window reports after each render, printed as `render` prints them,
// once each time they change, so saving the file again doesn't repeat them.
let printed = '[]';

function printProblems(list) {
    if (!Array.isArray(list)) return;
    const problems = list
        .filter((item) => Array.isArray(item) && typeof item[0] === 'string' && (item[1] === 'warn' || item[1] === 'error'))
        .slice(0, 50)
        .map(([text, type]) => [text.replace(/\p{Cc}+/gu, ' ').slice(0, 500), type]);
    const key = JSON.stringify(problems);
    if (key === printed) return;
    const had = printed !== '[]';
    printed = key;
    if (!problems.length) {
        if (had) log.success('no warnings');
        return;
    }
    for (const [text, type] of problems) {
        if (type === 'error') {
            log.error(text);
        } else {
            log.warn(text);
        }
    }
}

// Saves what the window shows as `cssd render` would, with the same seed and window size,
// so `cssd render <file> --seed <seed>` draws it again. One at a time.
let exporting = false;

async function exportImage(ws, input) {
    if (exporting) return;
    exporting = true;
    const reply = (message) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(message));
    try {
        const start = Date.now();
        const { prepareOutput, render } = await import('../render/index.js');
        const output = await getExportOutput(name, input.seed);
        const options = { ...getExportOptions(input), output };
        await prepareOutput(options);
        await render(await fs.readFile(sourceFile, 'utf-8'), options);
        const time = `(${(Date.now() - start) / 1000}s)`;
        console.log(`${style.green('✓ saved')} to ${output} ${style.dim(time)}`);
        reply({ type: 'exported', output });
    } catch (e) {
        log.error(e.message);
        reply({ type: 'export-error', message: e.message });
    } finally {
        exporting = false;
    }
}

function pendingClose(instance, fn, timeout = 1000) {
    clearTimeout(timers[instance]);
    timers[instance] = setTimeout(() => {
        delete timers[instance];
        fn();
    }, timeout);
}

wsServer.on('connection', (ws, req) => {
    const query = new URLSearchParams(req.url.split('?')[1]);
    const watcher = watch(sourceFile);

    watcher.on('error', (e) => {
        console.error(style.red(e.message));
    });

    ws.on('error', (e) => {
        console.error(style.red(e.message));
    });

    ws.on('message', (e) => {
        let input = {};
        try {
            input = JSON.parse(e);
        } catch (e) {
            log.error(e.message);
        }
        if (input.type === 'ping') {
            clearTimeout(timers[query.get('instance')]);
        }
        if (input.type === 'problems') {
            printProblems(input.list);
        }
        if (input.type === 'export') {
            exportImage(ws, input);
        }
    });

    ws.on('close', () => {
        watcher.close();
        pendingClose(query.get('instance'), () => {
            httpServer.close();
            wsServer.close();
            if (process.send) {
                process.send({ exit: true });
            }
        });
    });

    const sendUpdate = async () => {
        try {
            ws.send(JSON.stringify({
                type: 'update',
                data: await fs.readFile(sourceFile, 'utf-8'),
            }));
        } catch (e) {
            log.error(e.message);
        }
    };

    watcher.on('change', (event) => {
        if (event === 'update') {
            sendUpdate();
        }
    });

    sendUpdate();
});

httpServer.listen(0, '127.0.0.1', () => {
    const port = httpServer.address().port;
    if (process.send) {
        process.send({ url: 'http://127.0.0.1:' + port });
    }
});
