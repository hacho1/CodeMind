const { createHash, randomUUID } = require("node:crypto");
const { lstat, open, rename, unlink, writeFile } = require("node:fs/promises");
const { extname, isAbsolute, join } = require("node:path");

const maxBytes = 8 * 1024 * 1024;
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
const supported = (mode) => mode === "image" || mode === "sheet";
const error = () => new Error("Choose a valid PNG up to 8 MB and 2048 × 2048 pixels.");

function pngSize(data, mode) {
  if (!supported(mode) || data.length < 33 || data.length > maxBytes || !data.subarray(0, 8).equals(pngSignature) ||
    data.readUInt32BE(8) !== 13 || data.toString("ascii", 12, 16) !== "IHDR") throw error();
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  if (!width || !height || width > 2048 || height > 2048) throw error();
  if (mode === "sheet" && (width % 4 !== 0 || height !== width / 2 || width < 64)) {
    throw new Error("Use a 4 × 2 PNG sheet with eight equal square cells.");
  }
  return { width, height };
}

async function readPng(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 33 || info.size > maxBytes) throw error();
  const handle = await open(path, "r");
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== info.ino || opened.dev !== info.dev || opened.size !== info.size) throw error();
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size) throw error();
    return buffer.subarray(0, bytesRead);
  } finally { await handle.close(); }
}

const digest = (data) => createHash("sha256").update(data).digest("hex");
const fileFor = (directory, key) => join(directory, "mindy-" + key + ".png");

async function importAppearance(directory, source, mode, nativeImage) {
  if (!isAbsolute(source) || extname(source).toLowerCase() !== ".png" || !supported(mode)) throw error();
  const data = await readPng(source).catch(() => { throw error(); });
  const { width, height } = pngSize(data, mode);
  const image = nativeImage.createFromBuffer(data);
  const decoded = image.getSize();
  if (image.isEmpty() || decoded.width !== width || decoded.height !== height) throw error();
  // Re-encode the pixels as a single ordinary PNG. The UI never receives the original file, path or metadata.
  const scale = Math.min(1, (mode === "sheet" ? 1024 : 256) / Math.max(width, height));
  const resized = scale === 1 ? image : image.resize({ width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)), quality: "best" });
  const clean = resized.toPNG();
  pngSize(clean, mode);
  const selection = { key: digest(clean), mode };
  const target = fileFor(directory, selection.key);
  const temporary = target + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, clean, { flag: "wx" });
    await rename(temporary, target);
  } finally { await unlink(temporary).catch(() => {}); }
  return { selection, data: clean };
}

async function loadAppearance(directory, selection) {
  if (!selection || !/^[a-f0-9]{64}$/.test(selection.key) || !supported(selection.mode)) return null;
  try {
    const data = await readPng(fileFor(directory, selection.key));
    pngSize(data, selection.mode);
    return digest(data) === selection.key ? { selection, data } : null;
  } catch { return null; }
}

module.exports = { importAppearance, loadAppearance, pngSize };
