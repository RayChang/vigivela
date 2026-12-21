// Open a canonical absolute path one component at a time. Each directory
// descriptor anchors the next open; a replacement symlink is never followed.
// The same POSIX interface is available on the reference Linux and Mac systems.
import { closeSync, constants, openSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { FFIType, dlopen, ptr, read, toArrayBuffer } from 'bun:ffi';

const mac = process.platform === 'darwin';
const DIRECTORY = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const FILE = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
// Node's fs constants do not export O_CLOEXEC. The reference Linux and
// Darwin headers define these values respectively.
const CLOSE_ON_EXEC = mac ? 0x01000000 : 0o2000000;

function loadDirectoryFunctions() {
  if (process.arch !== 'x64' && process.arch !== 'arm64') throw new Error('The native directory ABI is unsupported.');
  if (!mac && process.platform !== 'linux') throw new Error('Descriptor-relative views require Linux or macOS.');
  const common = {
    openat: { args: [FFIType.i32, FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
    readlinkat: { args: [FFIType.i32, FFIType.ptr, FFIType.ptr, FFIType.u64_fast], returns: FFIType.i64_fast },
    closedir: { args: [FFIType.ptr], returns: FFIType.i32 },
  } as const;
  const fdopen = { args: [FFIType.i32], returns: FFIType.ptr } as const;
  const next = { args: [FFIType.ptr], returns: FFIType.ptr } as const;
  const errno = { args: [], returns: FFIType.ptr } as const;
  if (mac && process.arch === 'x64') {
    // The Darwin SDK's __DARWIN_INODE64 and __DARWIN_ALIAS_I macros
    // select these symbols on Intel. Unsuffixed readdir would risk
    // interpreting the legacy 32-bit inode layout as a 64-bit record.
    const library = dlopen('/usr/lib/libSystem.B.dylib', {
      ...common, 'fdopendir$INODE64': fdopen, 'readdir$INODE64': next, __error: errno,
    });
    const s = library.symbols;
    return { library, symbols: { ...s, fdopendir: s['fdopendir$INODE64'], readdir: s['readdir$INODE64'], errno: s.__error } };
  }
  if (mac) {
    const library = dlopen('/usr/lib/libSystem.B.dylib', {
      ...common, fdopendir: fdopen, readdir: next, __error: errno,
    });
    return { library, symbols: { ...library.symbols, errno: library.symbols.__error } };
  }
  const library = dlopen('libc.so.6', {
    ...common, fdopendir: fdopen, readdir: next, __errno_location: errno,
  });
  return { library, symbols: { ...library.symbols, errno: library.symbols.__errno_location } };
}

let native: ReturnType<typeof loadDirectoryFunctions> | undefined;
function functions() {
  native ??= loadDirectoryFunctions();
  return native.symbols;
}

// The path is the canonical location returned by the service's view policy,
// never a raw callback argument. Start at the real filesystem root, so a
// symlink replacing even an ancestor of the registered project is refused.
export function openCanonicalDescriptor(path: string, directory: boolean): number {
  if (!path.startsWith('/') || path.includes('\0')) throw new Error('The view path is not canonical.');
  const parts = path.split('/').slice(1).filter(Boolean);
  if (parts.some(part => part === '.' || part === '..' || Buffer.from(part).toString('utf8') !== part)) throw new Error('The view path is not canonical.');
  const { openat } = functions();
  let fd = openSync('/', DIRECTORY);
  try {
    for (const [index, part] of parts.entries()) {
      const name = Buffer.from(part + '\0');
      const flags = directory || index < parts.length - 1 ? DIRECTORY : FILE;
      const next = openat(fd, ptr(name), flags | CLOSE_ON_EXEC);
      if (next < 0) throw new Error('A view path component could not be opened.');
      const previous = fd;
      fd = next;
      closeSync(previous);
    }
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

export interface DescriptorEntry {
  name: string;
  kind: 'file' | 'directory' | 'link' | 'other';
}

// POSIX d_type values. DT_UNKNOWN and special files remain "other"; there is
// no secondary lookup by pathname that could follow a racing link.
function entryKind(type: number): DescriptorEntry['kind'] {
  switch (type) {
    case 4: return 'directory';
    case 8: return 'file';
    case 10: return 'link';
    default: return 'other';
  }
}

// Use fdopendir/readdir, not readdir of a second pathname. On the supported
// 64-bit ABIs, both glibc and Darwin have d_reclen at byte 16; Darwin's inode64
// dirent has an additional two-byte d_namlen before d_type/d_name.
export function descriptorEntries(fd: number): DescriptorEntry[] {
  const libc = functions();
  const dir = libc.fdopendir(fd);
  if (dir === null) {
    closeSync(fd);
    throw new Error('The view directory could not be opened.');
  }
  const typeOffset = mac ? 20 : 18;
  const nameOffset = typeOffset + 1;
  const errnoPtr = libc.errno();
  const entries: DescriptorEntry[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    if (!errnoPtr) throw new Error('The native directory ABI is unavailable.');
    const errno = new Int32Array(toArrayBuffer(errnoPtr, 0, 4));
    for (;;) {
      errno[0] = 0;
      const entry = libc.readdir(dir);
      if (entry === null) {
        if (errno[0] !== 0) throw new Error('The view directory could not be read.');
        break;
      }
      const length = read.u16(entry, 16) - nameOffset;
      if (length < 1 || length > 1040) throw new Error('The native directory record is invalid.');
      const bytes = new Uint8Array(toArrayBuffer(entry, nameOffset, length));
      const end = bytes.indexOf(0);
      if (end < 0) throw new Error('The native directory name is invalid.');
      let name: string;
      try { name = decoder.decode(bytes.subarray(0, end)); }
      catch { continue; } // A non-UTF-8 name cannot be addressed by the view.
      if (name === '.' || name === '..') continue;
      entries.push({ name, kind: entryKind(read.u8(entry, typeOffset)) });
    }
    return entries;
  } finally {
    // fdopendir took ownership of this particular descriptor.
    libc.closedir(dir);
  }
}


// A copied link is metadata only. Open the link's parent without following
// any component before asking for the final link's target.
export function readCanonicalLink(path: string): string {
  const fd = openCanonicalDescriptor(dirname(path), true);
  try {
    const name = Buffer.from(basename(path) + '\0');
    const target = new Uint8Array(4096);
    const length = Number(functions().readlinkat(fd, ptr(name), ptr(target), target.byteLength));
    if (length < 0 || length >= target.byteLength) throw new Error('The view link could not be read.');
    return new TextDecoder('utf-8', { fatal: true }).decode(target.subarray(0, length));
  } finally {
    closeSync(fd);
  }
}
