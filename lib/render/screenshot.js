import { setTimeout } from 'node:timers/promises';

const defaultWindowWidth = 1600;
const defaultWindowHeight = 1000;
export const defaultScale = 2;
const defaultSelector = 'css-doodle';

// Delay after viewport resize to ensure rendering is complete
const viewportSettleDelay = 200;

// Saves to `options.output`, or returns the PNG data when there's no output.
export async function screenshot(page, options = {}) {
    const { scale, output, windowWidth, windowHeight } = options;
    const selector = options.selector ?? defaultSelector;
    const WIDTH = windowWidth ?? defaultWindowWidth;
    const HEIGHT = windowHeight ?? defaultWindowHeight;
    const SCALE = scale || defaultScale;

    await page.setViewport({
        width: WIDTH,
        height: HEIGHT,
        deviceScaleFactor: SCALE,
    });

    const info = await page.evaluate((selector) => {
        const element = document.querySelector(selector);
        if (element) {
            const { width, height } = element.getBoundingClientRect();
            return {
                width,
                height: height || width,
                node: true,
            };
        } else {
            const doc = document.documentElement;
            return {
                width: doc.scrollWidth,
                height: doc.scrollHeight,
                node: false,
            };
        }
    }, selector);

    if (!info.node && options.selector !== undefined) {
        throw new Error(`no element matches the selector '${selector}'`);
    }

    await page.setViewport({
        width: Math.ceil(info.width) || WIDTH,
        height: Math.ceil(info.height) || HEIGHT,
        deviceScaleFactor: SCALE,
    });

    await setTimeout(viewportSettleDelay);

    let data;
    if (info.node) {
        const element = await page.$(selector);
        data = await element.screenshot({
            path: output,
            omitBackground: true,
        });
    } else {
        data = await page.screenshot({
            path: output,
            fullPage: true,
        });
    }

    return output ?? data;
}
