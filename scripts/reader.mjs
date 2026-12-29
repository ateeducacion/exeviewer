// Synchronize a reviewed checkout or verify the local distribution without network or writes.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [mode, checkout] = process.argv.slice(2);
if (!['--check', '--sync'].includes(mode) || (mode === '--sync' && !checkout)) {
    throw new Error('Usage: node scripts/reader.mjs --sync <core> | --check [core]');
}
const target = fileURLToPath(new URL('../vendor/exelearning/', import.meta.url));
const lock = new URL('./reader-lock.json', import.meta.url);
const worker = new URL('../sw.js', import.meta.url);
const media = 'public/app/common/exe_external_media/dist/';
const files = [
    'LICENSE',
    'public/app/embedding/package-reader.min.js',
    ...['exe-external-media-host.min.js', 'exe-external-media-child.min.js',
        'exe-external-media.manifest.json', 'verify.mjs'].map(file => media + file)
];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const name = file => file.split('/').pop();
const git = (...args) => execFileSync('git', args, { cwd: resolve(checkout) });
const revision = checkout && git('rev-parse', 'HEAD').toString().trim();

if (mode === '--sync') {
    mkdirSync(target, { recursive: true });
    const sha256 = {};
    for (const file of files) {
        const bytes = git('show', revision + ':' + file);
        if (!bytes.equals(readFileSync(join(checkout, file)))) throw new Error('Uncommitted build: ' + file);
        sha256[name(file)] = hash(bytes);
    }
    for (const file of files) copyFileSync(join(checkout, file), join(target, name(file)));
    writeFileSync(worker, readFileSync(worker, 'utf8').replace(/const READER_REVISION = '[a-f0-9]{40}'/, `const READER_REVISION = '${revision}'`));
    writeFileSync(lock, JSON.stringify({ revision, sha256 }, null, 2) + '\n');
}

const { revision: pin, sha256 } = JSON.parse(readFileSync(lock, 'utf8'));
if (!/^[0-9a-f]{40}$/.test(pin) || (checkout && revision !== pin)) throw new Error('Expected core ' + pin);
if (!readFileSync(worker, 'utf8').includes(`const READER_REVISION = '${pin}'`)) throw new Error('Stale shell cache version');
for (const file of files) {
    const bytes = readFileSync(join(target, name(file)));
    if (hash(bytes) !== sha256[name(file)]) throw new Error('Distribution mismatch: ' + name(file));
    if (checkout && !bytes.equals(readFileSync(join(checkout, file)))) throw new Error('Core mismatch: ' + file);
}
for (const item of readdirSync(target)) {
    if (!files.some(file => name(file) === item)) throw new Error('Unexpected artifact: ' + item);
}
const { verifyVendoredArtifacts } = await import('../vendor/exelearning/verify.mjs');
const problems = verifyVendoredArtifacts(target);
if (problems.length) throw new Error(problems.join('\n'));
console.log('Reader, player, manifest, verifier and license match ' + pin);
