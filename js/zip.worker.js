// The same decoder as Drive and Omeka. Only the original File stays in the shell.
import { readPackage } from '../vendor/exelearning/package-reader.min.js';

self.onmessage = async ({ data: file }) => {
    try {
        const { entries } = await readPackage(await file.arrayBuffer());
        const buffers = new Set();
        for (const data of entries.values()) {
            if (data instanceof Uint8Array) buffers.add(data.buffer);
        }
        self.postMessage({ entries }, [...buffers]);
    } catch (error) {
        self.postMessage({ error: error.code || 'CORRUPT' });
    }
};
