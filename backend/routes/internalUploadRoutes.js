// Lets a trusted backend (for example a developer PC) store files on this server.
const express = require('express');
const crypto = require('crypto');
const { uploadImage, uploadDocument, removeStored } = require('../config/uploadStorage');

const router = express.Router();

router.use((req, res, next) => {
    const expected = Buffer.from(process.env.UPLOAD_KEY || '');
    const given = Buffer.from(req.get('x-upload-key') || '');
    if (expected.length < 32 || given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
        return res.status(401).json({ message: 'Not authorized to upload' });
    }
    next();
});

const reply = (req, res) => {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });
    const { path, filename, size } = req.file;
    res.status(201).json({ path, filename, size });
};

router.post('/images', uploadImage.single('file'), reply);
router.post('/documents', uploadDocument.single('file'), reply);

router.delete('/', async (req, res) => {
    await removeStored(String(req.query.key || ''));
    res.json({ message: 'Deleted' });
});

module.exports = router;
