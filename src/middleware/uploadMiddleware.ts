import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed (JPEG, PNG, WEBP, GIF)'));
    }
  },
});

export default upload;

/** One picture in the "photo" field, with errors the person uploading can act on. */
export function handlePhoto(req: Request, res: Response, next: NextFunction): void {
  upload.single('photo')(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'The photo must be under 5 MB.' : 'The photo could not be read.' });
      return;
    }
    if (error) {
      res.status(400).json({ error: (error as Error).message || 'The photo could not be read.' });
      return;
    }
    next();
  });
}

/** Largest receipt we take. The app shrinks photos before sending, so this only catches odd cases. */
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Receipt uploads: phones often send a wrong or empty type (or HEIC from iPhones),
 * so this lets any image-like file through and the service checks the real bytes.
 */
export const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: RECEIPT_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const type = (file.mimetype || '').toLowerCase();
    if (type === 'application/pdf') {
      cb(new Error('Please upload a photo or screenshot of the receipt, not a PDF. Refresh the page and try again; it converts PDFs for you.'));
      return;
    }
    if (type === '' || type.startsWith('image/') || type === 'application/octet-stream') cb(null, true);
    else cb(new Error('Please upload a photo or screenshot of your receipt.'));
  },
});
