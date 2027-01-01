const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const multer = require('multer');

// New uploads are stored on our own server. Older files on Cloudinary keep their URLs.
//
// Server .env:  UPLOAD_DIR, UPLOAD_PUBLIC_URL, UPLOAD_KEY
// Dev PC .env:  UPLOAD_REMOTE_URL, UPLOAD_KEY   (files are forwarded to the server)

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = { images: 1200, documents: 2000 };
const LOCAL_PREFIX = 'local:';
const KEY_PATTERN = /^(images|documents)\/[a-f0-9]{32}\.(webp|jpg|pdf)$/;

const uploadDir = () => process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');
const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

// Checks the real file content (not the file name), then resizes and compresses it.
const processFile = async (buffer, folder) => {
    if (folder === 'documents' && buffer.subarray(0, 5).toString() === '%PDF-') {
        return { data: buffer, ext: 'pdf' };
    }

    const sharp = require('sharp');
    const allowed = folder === 'documents' ? 'JPG, PNG, WEBP, GIF or PDF' : 'JPG, PNG, WEBP or GIF';
    const meta = await sharp(buffer).metadata().catch(() => null);
    if (!meta || !['jpeg', 'png', 'webp', 'gif'].includes(meta.format)) {
        throw badRequest(`Only ${allowed} files are allowed`);
    }

    const animated = folder === 'images' && meta.pages > 1;
    let image = sharp(buffer, { animated });
    if (!animated) image = image.rotate(); // apply the phone camera orientation
    image = image.resize(MAX_SIDE[folder], MAX_SIDE[folder], { fit: 'inside', withoutEnlargement: true });

    // Documents stay JPG so they open everywhere when downloaded
    if (folder === 'documents') {
        return { data: await image.flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer(), ext: 'jpg' };
    }
    return { data: await image.webp({ quality: 82 }).toBuffer(), ext: 'webp' };
};

const saveToDisk = async (buffer, folder) => {
    const baseUrl = process.env.UPLOAD_PUBLIC_URL;
    // Fail loudly: a localhost link saved in the shared database would be broken for everyone
    if (!baseUrl) throw new Error('Uploads are not configured: set UPLOAD_PUBLIC_URL or UPLOAD_REMOTE_URL');

    const { data, ext } = await processFile(buffer, folder);
    const key = `${folder}/${crypto.randomBytes(16).toString('hex')}.${ext}`;
    await fs.mkdir(path.join(uploadDir(), folder), { recursive: true });
    await fs.writeFile(path.join(uploadDir(), key), data, { mode: 0o644 });

    return { path: `${baseUrl}/${key}`, filename: `${LOCAL_PREFIX}${key}`, size: data.length };
};

const remoteRequest = async (url, options) => {
    const res = await fetch(`${process.env.UPLOAD_REMOTE_URL}/api/internal/uploads${url}`, {
        ...options,
        headers: { 'x-upload-key': process.env.UPLOAD_KEY || '' }
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw Object.assign(new Error(body.message || `Upload server replied ${res.status}`), { status: res.status });
    }
    return body;
};

const store = (buffer, folder, file) => {
    if (!process.env.UPLOAD_REMOTE_URL) return saveToDisk(buffer, folder);

    const form = new FormData();
    form.append('file', new Blob([buffer], { type: file.mimetype }), file.originalname);
    return remoteRequest(`/${folder}`, { method: 'POST', body: form });
};

const removeStored = async (filename) => {
    if (!filename || !filename.startsWith(LOCAL_PREFIX)) return;
    const key = filename.slice(LOCAL_PREFIX.length);
    if (!KEY_PATTERN.test(key)) throw badRequest('Invalid file key');

    if (process.env.UPLOAD_REMOTE_URL) {
        await remoteRequest(`?key=${encodeURIComponent(filename)}`, { method: 'DELETE' });
        return;
    }
    await fs.rm(path.join(uploadDir(), key), { force: true });
};

// Multer storage engine. Sets file.path to the public URL, which is what the controllers save.
const engine = (folder) => ({
    _handleFile(req, file, cb) {
        const chunks = [];
        file.stream.on('data', (chunk) => chunks.push(chunk));
        file.stream.on('error', cb);
        file.stream.on('end', () => {
            if (file.stream.truncated) return cb(new multer.MulterError('LIMIT_FILE_SIZE', file.fieldname));
            store(Buffer.concat(chunks), folder, file).then((info) => cb(null, info), cb);
        });
    },
    _removeFile(req, file, cb) {
        removeStored(file.filename).then(() => cb(null), cb);
    }
});

const createUpload = (folder) => multer({ storage: engine(folder), limits: { fileSize: MAX_BYTES, files: 10 } });

module.exports = {
    uploadImage: createUpload('images'),
    uploadDocument: createUpload('documents'),
    removeStored
};
