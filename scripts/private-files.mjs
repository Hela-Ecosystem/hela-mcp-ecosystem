import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const { O_CREAT, O_EXCL, O_NOFOLLOW = 0, O_RDONLY, O_WRONLY } = fs.constants;

/** The entry itself, never what a link points to; null only when nothing is there. */
export function lstatEntry(file) {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function sibling(file, label) {
  return `${file}.${label}-${crypto.randomBytes(6).toString('hex')}`;
}

/** Create a file that did not exist. An existing entry, dangling links included, is an EEXIST error. */
export function createFile(file, content, mode = 0o600) {
  const descriptor = fs.openSync(file, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode);
  try {
    fs.writeFileSync(descriptor, content);
    fs.fsyncSync(descriptor);
  } catch (error) {
    fs.rmSync(file, { force: true });
    throw error;
  } finally {
    fs.closeSync(descriptor);
  }
}

/** Copy a file to a new 0600 sibling, or recreate a link as a link. Returns the backup path. */
export function backupEntry(file) {
  const entry = fs.lstatSync(file);
  const backup = sibling(file, `bak-${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`);
  if (entry.isSymbolicLink()) {
    fs.symlinkSync(fs.readlinkSync(file), backup);
    return backup;
  }
  if (!entry.isFile()) throw new Error(`Refusing to replace ${file}: not a regular file or link`);
  const descriptor = fs.openSync(file, O_RDONLY | O_NOFOLLOW);
  try {
    createFile(backup, fs.readFileSync(descriptor));
  } finally {
    fs.closeSync(descriptor);
  }
  return backup;
}

/** Back up an entry, then swap in what `create(temporaryPath)` makes. The entry is never missing or partial. */
export function replaceEntry(file, create) {
  const before = fs.lstatSync(file);
  const backup = backupEntry(file);
  const temporary = sibling(file, 'tmp');
  try {
    create(temporary);
    const now = fs.lstatSync(file);
    if (now.ino !== before.ino || now.dev !== before.dev || now.mtimeMs !== before.mtimeMs || now.size !== before.size) {
      throw new Error(`${file} changed while it was being replaced; the earlier version is in ${backup}`);
    }
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
  return backup;
}

function assertPrivateParent(directory) {
  if (process.platform === 'win32') return;
  const { mode } = fs.statSync(directory);
  if ((mode & 0o002) && !(mode & 0o1000)) throw new Error(`Refusing to write credentials in ${directory}: every user can replace files there`);
}

/** Write a 0600 file that may hold credentials. Replaces an existing entry only with `force`; returns the backup path. */
export function writePrivateFile(file, content, { force = false } = {}) {
  const directory = path.dirname(path.resolve(file));
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertPrivateParent(directory);
  try {
    createFile(file, content);
    return null;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!force) throw new Error(`Refusing to overwrite ${file}`);
  }
  return replaceEntry(file, temporary => createFile(temporary, content));
}
