const maxCellWidth = 320;

// Short enough to type back with --seed.
const maxSeed = 1e6;

export function randomSeeds(count) {
    const seeds = new Set();
    while (seeds.size < count) {
        seeds.add(Math.floor(Math.random() * maxSeed));
    }
    return [...seeds];
}

// The PNG images in a grid close to a square, labeled with their seeds.
export function buildVariationsHTML(images, scale) {
    const columns = Math.ceil(Math.sqrt(images.length));
    // The width in CSS pixels, read from the PNG header.
    const width = images[0].data.readUInt32BE(16) / scale;
    const cellWidth = Math.min(Math.round(width), maxCellWidth);
    const cells = images.map(({ seed, data }) => `
        <figure>
            <img src="data:image/png;base64,${data.toString('base64')}">
            <figcaption>${seed}</figcaption>
        </figure>`).join('');
    return `<!doctype html>
    <html>
    <head>
        <meta charset="utf-8">
        <style>
            body { margin: 0 }
            #variations {
                display: inline-grid;
                grid-template-columns: repeat(${columns}, minmax(${cellWidth}px, max-content));
                align-items: end;
                gap: 24px;
                padding: 24px;
                background: #fff;
                font: 13px/1 ui-monospace, Menlo, Consolas, monospace;
            }
            figure { margin: 0 }
            img { display: block; width: ${cellWidth}px; height: auto; margin: auto }
            figcaption { margin-top: 8px; color: #666; text-align: center }
        </style>
    </head>
    <body><div id="variations">${cells}</div></body>
    </html>`;
}
