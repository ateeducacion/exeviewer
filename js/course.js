import { DEFAULT_LIMITS, PREVIEW_SANDBOX, renderPackage } from '../vendor/exelearning/package-reader.min.js';

// WebKit can reject a single stream over a large IndexedDB file.
function snapshot(file) {
    let start = 0;
    const stream = new ReadableStream({
        async pull(controller) {
            if (start === file.size) return controller.close();
            const part = file.slice(start, start + 4 * 1024 * 1024);
            controller.enqueue(new Uint8Array(await part.arrayBuffer()));
            start += part.size;
        }
    });
    return new Response(stream).blob();
}

export async function decode(source) {
    const { file } = source;
    if (/\.elp$/i.test(file.name)) throw new Error('errors.editable');
    if (!/\.(elpx|zip)$/i.test(file.name)) throw new Error('errors.invalidFile');
    if (file.size > DEFAULT_LIMITS.maxCompressedBytes) throw new Error('errors.packageLimit');
    // A local file can disappear and another tab can replace the IndexedDB entry.
    if (!source.data) {
        source.data = await snapshot(file);
        source.file = new File([source.data], file.name, { type: file.type, lastModified: file.lastModified });
    }
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./zip.worker.js', import.meta.url), { type: 'module' });
        worker.onerror = worker.onmessageerror = () => {
            worker.terminate();
            reject(new Error('errors.processingFailed'));
        };
        worker.onmessage = ({ data }) => {
            worker.terminate();
            if (data.entries) return resolve(data.entries);
            const limit = ['PACKAGE_TOO_LARGE', 'TOO_MANY_ENTRIES'].includes(data.error);
            reject(new Error(limit ? 'errors.packageLimit' : 'errors.notAZipFile'));
        };
        worker.postMessage(source.data);
    });
}

// Keep exact spelling for links. Only the outer directory and signature checks are host policy.
export function identify(files, validate) {
    if (!files.size) throw new Error('errors.emptyZip');
    let entries = files;
    const paths = [...files.keys()];
    if (!paths.some(path => /^index\.html?$/i.test(path))) {
        const wrapper = paths.find(path => /^[^/]+\/index\.html?$/i.test(path));
        if (wrapper) {
            const prefix = wrapper.slice(0, wrapper.indexOf('/') + 1);
            entries = new Map([...files].filter(([name]) => name.startsWith(prefix))
                .map(([name, value]) => [name.slice(prefix.length), value]));
        }
    }
    const names = new Map([...entries.keys()].map(path => [path.toLowerCase(), path]));
    const index = entries.has('index.html') ? 'index.html' : names.get('index.html') || names.get('index.htm');
    if (!index && paths.some(path => /(^|\/)contentv\d+\./i.test(path))) throw new Error('errors.editable');
    const indexEntry = index || [...entries.keys()].find(path => /\.html?$/i.test(path));
    if (!indexEntry) throw new Error('errors.noHtmlFiles');
    const legacy = ['base.css', 'nav.css', 'common.js', 'exe_jquery.js'];
    const modern = ['content/css/base.css', 'libs/exe_export.js', 'libs/common.js'];
    if (validate && (!index || ![legacy, modern].some(group => group.every(path => names.has(path))))) {
        throw new Error('errors.notExeContent');
    }
    return { entries, indexEntry };
}

// Reuse the v1 database so an update can still open the previous extracted-only course.
export function savedCourse(scope, course) {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('exeviewer-content', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('files');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const db = request.result;
            const key = 'course:' + scope;
            const transaction = db.transaction('files', course === undefined ? 'readonly' : 'readwrite');
            const store = transaction.objectStore('files');
            let result;
            transaction.oncomplete = () => resolve(result);
            transaction.onabort = () => reject(transaction.error);
            if (course === undefined) {
                const current = store.get(key);
                current.onsuccess = () => {
                    if (current.result instanceof File) result = { file: current.result, id: 'previous-file' };
                    else if (current.result) result = current.result;
                    else {
                        const previous = store.get('content');
                        previous.onsuccess = () => {
                            if (previous.result) result = { legacy: previous.result, id: 'legacy' };
                        };
                    }
                };
            } else {
                if (course === null) store.delete(key);
                else store.put(course, key);
                store.delete('content');
                store.delete('options');
            }
            db.close();
        };
    });
}

export async function playerScript() {
    const url = new URL('../vendor/exelearning/exe-external-media-child.min.js', import.meta.url);
    const response = await fetch(url, { mode: 'same-origin' });
    if (!response.ok) throw new Error('errors.processingFailed');
    return response.text();
}

export function mount(frame, input, options) {
    frame.setAttribute('sandbox', PREVIEW_SANDBOX);
    const container = frame.parentElement;
    const media = window.exeExternalMediaHost.attach(frame, { inline: true, policy: { strict: true } });
    let dispose;

    // The reader replaces the page in the same window: no history entry of its own, and the
    // course keeps what an earlier page stored. A page that cannot be shown changes nothing.
    function navigate(position) {
        try {
            if (dispose) dispose.navigate(position);
            else dispose = renderPackage(frame, input, options);
            return true;
        } catch (error) {
            if (!dispose) {
                media.detach();
                throw error;
            }
            options.onMissing();
            return false;
        }
    }
    navigate(options.initial);
    return {
        navigate,
        close() {
            dispose();
            media.detach();
            frame.remove();
            frame.removeAttribute('src');
            container.append(frame);
        }
    };
}
