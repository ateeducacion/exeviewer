import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { after, test } from 'node:test';
import playwright from 'playwright';
import { expect } from 'playwright/test';
import { identify } from '../js/course.js';

// Build small ZIPs with the Python standard library. No second decoder in the app.
function archive(entries) {
    return execFileSync('python3', ['-c', [
        'import sys, json, zipfile',
        'with zipfile.ZipFile(sys.stdout.buffer, "w") as z:',
        '    for path, data in json.load(sys.stdin).items(): z.writestr(zipfile.ZipInfo(path), data)'
    ].join('\n')], { input: JSON.stringify(entries) });
}

const legacy = {
    'base.css': 'body { color: rgb(0, 68, 0) }', 'nav.css': '', 'exe_jquery.js': '',
    'common.js': "document.documentElement.dataset.loaded = 'yes'",
    'index.html': '<head><link rel="stylesheet" href="Base.CSS"><script src="common.js"></script></head>' +
        '<body id="start"><a href="Lesson%201.html?q=note&amp;nav=1#point">Next</a></body>',
    'lesson 1.html': '<body id="lesson"><p id="point">Lesson</p><a href="missing.txt">Missing</a></body>'
};
const course = archive(Object.fromEntries(Object.entries(legacy).map(([k, v]) => ['Book/' + k, v])));
const simple = archive({
    'content/css/base.css': '', 'libs/exe_export.js': '', 'libs/common.js': '',
    'index.html': '<body id="modern">Here</body>'
});
const prefix = '/campus/viewer/';
const paths = [];
let embedMode = false;
const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    paths.push(pathname);
    if (pathname === prefix + 'js/config.js') {
        res.setHeader('content-type', 'application/javascript');
        return res.end('window.exeViewerConfig = ' + JSON.stringify({ embedMode }));
    }
    const file = resolve(pathname.slice(prefix.length) || 'index.html');
    if (!pathname.startsWith(prefix) || !file.startsWith(process.cwd() + sep)) return res.writeHead(404).end();
    const types = { '.js': 'application/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json' };
    try {
        res.setHeader('content-type', types[extname(file)] || 'application/octet-stream');
        res.end(readFileSync(file));
    } catch {
        res.writeHead(404).end();
    }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port + prefix;
after(() => server.close());
const engine = playwright[process.env.BROWSER || 'chromium'];

async function open(t, query = '', config = {}, storageError) {
    // WebKit needs a disk-backed profile to store File objects in IndexedDB.
    const context = await engine.launchPersistentContext('', { locale: 'en', serviceWorkers: 'block' });
    t.after(() => context.close());
    const errors = [];
    context.on('weberror', err => errors.push(err.error().message));
    t.after(() => assert.deepEqual(errors, []));
    await context.route('**/js/config.js', route => route.fulfill({
        contentType: 'application/javascript', body: 'window.exeViewerConfig=' + JSON.stringify(config)
    }));
    if (storageError) await context.addInitScript(name => {
        Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Unavailable', name); } });
    }, storageError);
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    await page.goto(base + query);
    return page;
}

const upload = (page, buffer, name = 'book.zip') => page.locator('#fileInput').setInputFiles({
    name, mimeType: 'application/zip', buffer
});
const content = page => page.frameLocator('#contentFrame');
// The first page can render before the IndexedDB write commits.
async function waitForSavedCourse(page) {
    const id = await page.evaluate(() => history.state.courseId);
    assert.ok(id);
    await expect.poll(() => page.evaluate(async scope => {
        const { savedCourse } = await import('./js/course.js');
        return (await savedCourse(scope))?.id;
    }, prefix), { timeout: 7500 }).toBe(id);
}

async function isolated(page, selector) {
    assert.equal(await content(page).locator(selector).evaluate(() => window.origin), 'null');
    const sandbox = await page.locator('#contentFrame').getAttribute('sandbox');
    assert.match(sandbox, /\ballow-scripts\b/);
    assert.doesNotMatch(sandbox, /allow-same-origin/);
}

test('distinguishes web exports, optional validation and editable projects', () => {
    const entries = new Map(Object.entries(legacy));
    assert.equal(identify(entries, true).indexEntry, 'index.html');
    const plain = new Map([['intro.htm', 'hello']]);
    assert.throws(() => identify(plain, true), /notExeContent/);
    assert.equal(identify(plain, false).indexEntry, 'intro.htm');
    assert.throws(() => identify(new Map([['contentv3.xml', '']]), false), /editable/);
    assert.throws(() => identify(new Map([['notes.txt', '']]), true), /noHtmlFiles/);
    assert.throws(() => identify(new Map(), true), /emptyZip/);
});

test('opens a file selected before the language files arrive', async t => {
    const page = await open(t);
    const languages = Promise.withResolvers();
    await page.route('**/lang/*.json', async route => {
        await languages.promise;
        await route.continue();
    });
    await page.reload();
    await upload(page, course);
    languages.resolve();
    await isolated(page, '#start');
});

test('opens a wrapped course without a service worker and replays one history entry per page', async t => {
    const page = await open(t, '?teacher-mode=yes&exe-presentation=0');
    await upload(page, course);
    await isolated(page, '#start');
    assert.equal(await page.evaluate(() => navigator.serviceWorker?.controller ?? null), null);
    assert.deepEqual(await content(page).locator('body').evaluate(el =>
        [document.documentElement.dataset.loaded, getComputedStyle(el).color, location.search]),
        ['yes', 'rgb(0, 68, 0)', '?exe-teacher=1&exe-presentation=0']);
    await content(page).getByText('Next').click();
    await isolated(page, '#lesson');
    assert.equal(await content(page).locator('#point').evaluate(() => location.search + location.hash),
        '?exe-teacher=1&q=note&nav=1#point');
    await content(page).getByText('Missing').click();
    await page.locator('#storageWarningMessage').filter({ hasText: 'missing' }).waitFor();
    await page.goBack();
    await isolated(page, '#start');
    await page.goBack();
    await page.locator('#dropZone').waitFor();
    await page.goForward();
    await isolated(page, '#start');
    await page.goForward();
    await isolated(page, '#lesson');
    assert.equal(paths.some(path => path.startsWith(prefix + 'viewer/')), false);
});

test('detaches an independent course without browser storage and replaces it in the parent', async t => {
    const page = await open(t, '?exe-teacher-toggler=true&exe-presentation=1', {}, 'QuotaExceededError');
    await upload(page, course);
    await isolated(page, '#start');
    await page.locator('#storageWarningMessage').filter({ hasText: 'Not enough storage' }).waitFor();
    assert.equal(await content(page).locator('body').evaluate(() => location.search), '?exe-teacher=1&exe-presentation=1');
    const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('#btnNewWindow').click()]);
    await isolated(tab, '#start');
    assert.equal(await tab.evaluate(() => window.opener === null), true);
    await content(tab).getByText('Next').click();
    await isolated(tab, '#lesson');
    await isolated(page, '#start');
    await page.locator('#btnLoadNew').click();
    await page.locator('#btnConfirmExit').click();
    await page.locator('#dropZone').waitFor();
    await upload(page, simple, 'modern.elpx');
    await isolated(page, '#modern');
    await isolated(tab, '#lesson');
});

test('reloading a detached course opens the saved one instead of an error', async t => {
    const page = await open(t);
    await upload(page, simple, 'modern.elpx');
    await isolated(page, '#modern');
    const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('#btnNewWindow').click()]);
    await isolated(tab, '#modern');
    const courseId = await tab.evaluate(() => history.state.courseId);
    assert.ok(courseId);
    await waitForSavedCourse(page);
    await tab.reload();
    await isolated(tab, '#modern');
    assert.equal(await tab.evaluate(() => history.state.courseId), courseId);
    assert.equal(await tab.locator('#errorAlert').isVisible(), false);

    // The main window has another course now. The detached one is not kept: never show a different one.
    await page.locator('#btnLoadNew').click();
    await page.locator('#btnConfirmExit').click();
    await page.locator('#dropZone').waitFor();
    await upload(page, course);
    await isolated(page, '#start');
    await waitForSavedCourse(page);
    assert.notEqual(await page.evaluate(() => history.state.courseId), courseId);
    await tab.reload();
    await tab.waitForFunction(() => history.state?.welcome);
    await tab.locator('#dropZone').waitFor();
    assert.equal(await tab.locator('#contentFrame').isVisible(), false);
});

function audioCourse(t) {
    const folder = mkdtempSync(join(tmpdir(), 'exeviewer-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const path = join(folder, 'large.elpx');
    // 40 MiB of silence, stored without compression as the editor does with media.
    execFileSync('python3', ['-c', [
        'import io, sys, wave, zipfile',
        'tone = io.BytesIO()',
        'with wave.open(tone, "wb") as w:',
        '    w.setnchannels(2); w.setsampwidth(2); w.setframerate(44100); w.writeframes(bytes(40 << 20))',
        'with zipfile.ZipFile(sys.argv[1], "w") as z:',
        '    for name in ["content/css/base.css", "libs/exe_export.js", "libs/common.js"]: z.writestr(name, "")',
        '    z.writestr("index.html", "<body id=one><a href=two.html>Next</a></body>")',
        `    z.writestr('two.html', '<body id=two><audio src="tone.wav"></audio></body>')`,
        '    z.writestr("tone.wav", tone.getvalue())'
    ].join('\n'), path]);
    return path;
}

test('the Drive fallback can seek and play stored audio in the isolated viewer', { timeout: 120000 }, async t => {
    const path = audioCourse(t);
    const page = await open(t, '', { gasProxyUrl: base + 'gas' });
    await page.route('https://github-proxy.exelearning.dev/**', route => route.abort());
    await page.route(base + 'gas?**', route => route.fulfill({ json: { base64: readFileSync(path, 'base64') } }));
    await page.locator('#urlInput').fill('https://drive.google.com/file/d/example/view');
    await page.locator('#btnLoadUrl').click();
    await content(page).getByText('Next').click({ timeout: 30000 });
    await isolated(page, '#two');
    const audio = content(page).locator('audio');
    await expect.poll(() => audio.evaluate(el => el.duration)).toBeGreaterThan(220);
    await audio.evaluate(el => {
        el.muted = true;
        el.currentTime = 214;
        return el.play();
    });
    await expect.poll(() => audio.evaluate(el => el.currentTime)).toBeGreaterThan(214.1);
});

test('a large course keeps its media when the file the user picked is deleted', { timeout: 120000 }, async t => {
    const path = audioCourse(t);
    const page = await open(t);
    const plays = async view => {
        await content(view).getByText('Next').click();
        assert.ok(await content(view).locator('audio').evaluate(audio => new Promise((resolve, reject) => {
            audio.onerror = () => reject(new Error('Media error ' + audio.error.code));
            audio.onseeked = () => resolve(audio.currentTime);
            const seek = () => { audio.currentTime = audio.duration * 0.9; };
            if (audio.error) audio.onerror();
            else if (audio.readyState) seek();
            else audio.onloadedmetadata = seek;
        })) > 200);
    };
    await page.locator('#fileInput').setInputFiles(path);
    await isolated(page, '#one');
    await waitForSavedCourse(page);
    writeFileSync(path, 'something else');
    rmSync(path);
    const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('#btnNewWindow').click()]);
    await isolated(tab, '#one');
    await tab.reload();
    await isolated(tab, '#one');
    await plays(page);
    // Another course replaces the saved one. The detached window still has its own.
    await page.locator('#btnLoadNew').click();
    await page.locator('#btnConfirmExit').click();
    await upload(page, course);
    await isolated(page, '#start');
    await plays(tab);
});

test('opens a course from an address, shows the progress and keeps it for the next visit', async t => {
    const page = await open(t);
    await page.context().route('**/shared/book.elpx', route => route.fulfill({ contentType: 'application/zip', body: course }));
    await page.evaluate(() => {
        window.progress = [];
        new MutationObserver(() => window.progress.push(document.body.textContent.match(/\b100% \([^)]+\)/)?.[0]))
            .observe(document.body, { childList: true, characterData: true, subtree: true });
    });
    await page.locator('#urlInput').fill(base + 'shared/book.elpx');
    await page.locator('#btnLoadUrl').click();
    await isolated(page, '#start');
    assert.ok((await page.evaluate(() => window.progress)).some(Boolean));
    await waitForSavedCourse(page);
    await page.goto(base);
    await isolated(page, '#start');
});

for (const known of [true, false]) {
    test('stops an oversized download ' + (known ? 'before reading it' : 'without a Content-Length'), async t => {
        const page = await open(t);
        await page.evaluate(known => {
            const block = new Uint8Array(1024 * 1024);
            const stats = window.transfer = { requests: 0, chunks: 0, cancelled: false };
            const fetch = window.fetch;
            window.fetch = (url, options) => {
                if (!String(url).endsWith('/limit.elpx')) return fetch(url, options);
                stats.requests++;
                const body = new ReadableStream({
                    pull(controller) {
                        controller.enqueue(block);
                        if (++stats.chunks === 270) controller.close();
                    },
                    cancel() { stats.cancelled = true; }
                }, { highWaterMark: 0 });
                const headers = { 'Content-Type': 'application/zip' };
                if (known) headers['Content-Length'] = String(270 * block.length);
                return Promise.resolve(new Response(body, { headers }));
            };
        }, known);
        await page.locator('#urlInput').fill(base + 'limit.elpx');
        await page.locator('#btnLoadUrl').click();
        await page.locator('#errorAlert').waitFor({ state: 'visible', timeout: 45000 });
        assert.match(await page.locator('#errorMessage').textContent(), /250 MiB/);
        await page.waitForFunction(() => window.transfer.cancelled);
        const { requests, chunks } = await page.evaluate(() => window.transfer);
        assert.equal(requests, 1);
        assert.ok(known ? chunks === 0 : chunks >= 251 && chunks <= 253);
    });
}

test('keeps what a page stored for the next one, and forgets it with the next course', async t => {
    const page = await open(t, '', { validateExeContent: false });
    const show = "<script>document.body.dataset.seen = String(localStorage.getItem('done'))</script>";
    const pages = archive({
        'index.html': '<head></head><body id="one"><script>localStorage.setItem("done", "yes")</script><a href="two.html">Next</a></body>',
        'two.html': '<head></head><body id="two">' + show + '</body>'
    });
    await upload(page, pages);
    await content(page).getByText('Next').click();
    await isolated(page, '#two');
    assert.equal(await content(page).locator('#two').getAttribute('data-seen'), 'yes');
    await page.locator('#btnLoadNew').click();
    await page.locator('#btnConfirmExit').click();
    await page.locator('#dropZone').waitFor();
    await upload(page, archive({ 'index.html': '<head></head><body id="other">' + show + '</body>' }));
    await isolated(page, '#other');
    assert.equal(await content(page).locator('#other').getAttribute('data-seen'), 'null');
});

test('reports invalid packages, then handles drag and drop and an unavailable resource', async t => {
    const page = await open(t, '', { validateExeContent: false });
    await upload(page, Buffer.from('not a package'));
    await page.locator('#errorMessage').filter({ hasText: 'valid' }).waitFor();
    await upload(page, archive({ 'contentv3.xml': '<project/>' }));
    await page.locator('#errorMessage').filter({ hasText: 'older project' }).waitFor();
    const plain = archive({
        'intro.htm': '<body id="intro"><a href="bad.html">Broken</a></body>',
        'bad.html': '<script src="libs/exe_math/tex-mml-svg.js"></script>'
    });
    await page.locator('#dropZone').evaluate((zone, bytes) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([new Uint8Array(bytes)], 'generic.zip'));
        zone.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
    }, [...plain]);
    await isolated(page, '#intro');
    await content(page).getByText('Broken').click();
    await page.locator('#storageWarningMessage').filter({ hasText: 'missing' }).waitFor();
    await isolated(page, '#intro');
});

test('still reads an original archive saved without an import id', async t => {
    const page = await open(t);
    await page.evaluate(async ({ scope, bytes }) => {
        const { savedCourse } = await import('./js/course.js');
        await savedCourse(scope, new File([new Uint8Array(bytes)], 'previous.elpx'));
    }, { scope: prefix, bytes: [...simple] });
    await page.reload();
    await isolated(page, '#modern');
});

test('reads an old expanded course offline and saves one original on replacement', async t => {
    const context = await engine.launchPersistentContext('', { locale: 'en' });
    t.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const previous = 'exeviewer-v4.0.6-reader-';
    await page.goto(base + 'css/styles.css');
    await page.evaluate(async keys => {
        for (const key of keys) await caches.open(key);
    }, [previous + prefix, previous + '/other/']);
    await page.goto(base);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const cachesLeft = await page.evaluate(() => caches.keys());
    assert(!cachesLeft.includes(previous + prefix));
    assert(cachesLeft.includes(previous + '/other/'));
    await page.evaluate(entries => new Promise((resolve, reject) => {
        const request = indexedDB.open('exeviewer-content', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('files');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction('files', 'readwrite');
            for (const key of Object.keys(entries)) entries[key] = new TextEncoder().encode(entries[key]).buffer;
            tx.objectStore('files').put(entries, 'content');
            tx.objectStore('files').put({}, 'options');
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
            db.close();
        };
    }), legacy);
    await context.setOffline(true);
    await page.reload();
    await isolated(page, '#start');
    await page.goBack();
    await page.locator('#dropZone').waitFor();
    await upload(page, simple, 'modern.elpx');
    await isolated(page, '#modern');
    await waitForSavedCourse(page);
    assert.ok(await page.evaluate(scope => new Promise(resolve => {
        const request = indexedDB.open('exeviewer-content', 1);
        request.onsuccess = () => {
            const db = request.result;
            const files = db.transaction('files').objectStore('files');
            const saved = files.get('course:' + scope);
            const count = files.count();
            count.onsuccess = () => resolve(count.result === 1 && saved.result?.file.name === 'modern.elpx');
            db.close();
        };
    }), prefix));
    await page.reload();
    await isolated(page, '#modern');

    // Changing only the deployment configuration must take effect on the first new visit.
    await context.setOffline(false);
    embedMode = true;
    t.after(() => { embedMode = false; });
    const embedded = await context.newPage();
    await embedded.goto(base);
    await embedded.locator('#errorAlert').waitFor();
    assert.equal(await embedded.locator('#viewerContainer').isVisible(), false);
    await context.setOffline(true);
    await embedded.reload();
    await embedded.locator('#errorAlert').waitFor();
});

test('embed mode ignores a saved course and honors the language supplied by the parent', async t => {
    const page = await open(t);
    await upload(page, simple);
    await isolated(page, '#modern');
    await page.context().route('**/js/config.js', route => route.fulfill({
        contentType: 'application/javascript', body: 'window.exeViewerConfig={embedMode:true}'
    }));
    await page.goto(base + '?lang=es-ES');
    await page.locator('#errorAlert').waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'es');
    assert.equal(await page.locator('#viewerContainer').isVisible(), false);
});
