// File-descriptor and inode-safe atomic file writer and multi-artifact commit
// transaction. Protects existing passing artifacts when any gate or write fails.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

export class AtomicIoError extends Error {
  constructor(code, message, evidence = {}) {
    super(message);
    this.name = 'AtomicIoError';
    this.code = code;
    this.evidence = evidence;
  }
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function inspectTarget(targetPath) {
  let st;
  try {
    st = fs.lstatSync(targetPath, { bigint: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return { exists: false };
    throw new AtomicIoError('io/target-stat-failed', `Cannot inspect output path "${targetPath}": ${err.message}`, { targetPath, code: err.code });
  }
  if (st.isSymbolicLink()) {
    throw new AtomicIoError('io/target-symlink', `Refusing to overwrite symbolic link "${targetPath}". Point output at a regular file.`, { targetPath });
  }
  if (st.isDirectory()) {
    throw new AtomicIoError('io/target-directory', `Output path "${targetPath}" is a directory, not a file.`, { targetPath });
  }
  if (!st.isFile()) {
    throw new AtomicIoError('io/target-special', `Output path "${targetPath}" is not a regular file.`, { targetPath });
  }
  if (st.nlink > 1n) {
    throw new AtomicIoError('io/target-hardlinked', `Refusing to overwrite hardlinked file "${targetPath}" (nlink=${st.nlink}).`, { targetPath, nlink: Number(st.nlink) });
  }
  return { exists: true, dev: st.dev, ino: st.ino, size: Number(st.size), mtimeNs: st.mtimeNs };
}

export function stageTempFile(targetPath, data) {
  const absTarget = path.resolve(targetPath);
  const before = inspectTarget(absTarget);
  const dir = path.dirname(absTarget);
  fs.mkdirSync(dir, { recursive: true });
  const buf = Buffer.isBuffer(data) ? data : data instanceof Uint8Array ? Buffer.from(data) : Buffer.from(String(data), 'utf8');
  const tmpName = `.${path.basename(absTarget)}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  const tmpPath = path.join(dir, tmpName);

  let fd;
  let tmpStat;
  try {
    const flags = fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0);
    fd = fs.openSync(tmpPath, flags, 0o644);
    let offset = 0;
    while (offset < buf.length) {
      offset += fs.writeSync(fd, buf, offset, buf.length - offset, offset);
    }
    fs.fsyncSync(fd);
    tmpStat = fs.fstatSync(fd, { bigint: true });
  } catch (err) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} fd = undefined; }
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw new AtomicIoError('io/stage-failed', `Failed staging "${absTarget}": ${err.message}`, { targetPath: absTarget });
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
  }

  return {
    targetPath: absTarget,
    tmpPath,
    bytes: buf.length,
    sha256: sha256Hex(buf),
    before,
    stagedIno: tmpStat.ino,
    stagedDev: tmpStat.dev,
    commit() {
      const current = inspectTarget(absTarget);
      if (before.exists && current.exists && (current.ino !== before.ino || current.dev !== before.dev)) {
        this.abort();
        throw new AtomicIoError('io/target-raced', `Target "${absTarget}" changed concurrently before commit.`, { targetPath: absTarget });
      }
      const stagedCheck = fs.lstatSync(tmpPath, { bigint: true });
      if (!stagedCheck.isFile() || stagedCheck.ino !== tmpStat.ino || stagedCheck.nlink !== 1n) {
        this.abort();
        throw new AtomicIoError('io/staged-tampered', `Staged file "${tmpPath}" changed before commit.`, { tmpPath });
      }
      fs.renameSync(tmpPath, absTarget);
      return { path: absTarget, bytes: buf.length, sha256: this.sha256, ino: String(tmpStat.ino) };
    },
    abort() {
      try { fs.rmSync(tmpPath, { force: true }); } catch {}
    },
  };
}

export function atomicWriteFile(targetPath, data) {
  const staged = stageTempFile(targetPath, data);
  try {
    return staged.commit();
  } catch (err) {
    staged.abort();
    throw err;
  }
}

export async function atomicCommitBatch(entries, verifyStaged = null) {
  const stagedList = [];
  try {
    for (const { file, data } of entries) {
      stagedList.push(stageTempFile(file, data));
    }
    if (verifyStaged) {
      await verifyStaged(stagedList);
    }
    const committed = [];
    for (const s of stagedList) committed.push(s.commit());
    return committed;
  } catch (err) {
    for (const s of stagedList) s.abort();
    throw err;
  }
}
