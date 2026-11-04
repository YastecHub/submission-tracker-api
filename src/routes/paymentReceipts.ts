import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import {
  submitPaymentReceipt,
  getPaymentReceipts,
  confirmPaymentReceipt,
  confirmSelectedPaymentReceipts,
  rejectPaymentReceipt,
  getPaymentReceiptStatus,
  getMyTickets,
  claimPaymentReceipt,
  exportPaymentReceiptsToExcel,
} from '../controllers/paymentReceiptController';
import { authMiddleware } from '../middleware/authMiddleware';
import { requireRole } from '../middleware/requireRole';
import { receiptUpload } from '../middleware/uploadMiddleware';
import { studentAuthMiddleware } from '../middleware/studentAuthMiddleware';
import { CLASS_ROLES } from '../modules/auth/domain/classRepAccess';

const router = Router();
const classRepRoles = requireRole(...CLASS_ROLES);

// Wrap multer so its errors return clean JSON instead of a raw 500
function handleUpload(req: Request, res: Response, next: NextFunction): void {
  receiptUpload.single('receipt')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({ error: 'That photo is too large (over 10 MB). Take a screenshot of the receipt and upload that instead.' });
      } else {
        res.status(400).json({ error: err.message });
      }
      return;
    }
    if (err) {
      res.status(400).json({ error: (err as Error).message ?? 'File upload error' });
      return;
    }
    next();
  });
}

// Student-authenticated receipt and ticket routes
router.post('/', studentAuthMiddleware, handleUpload, submitPaymentReceipt);

router.get('/status/:id', studentAuthMiddleware, getPaymentReceiptStatus);

router.get('/my-tickets', studentAuthMiddleware, getMyTickets);

// Protected - admin routes
router.post('/scan', authMiddleware, classRepRoles, claimPaymentReceipt);
router.get('/:eventId/export', authMiddleware, classRepRoles, exportPaymentReceiptsToExcel);
router.get('/:eventId', authMiddleware, classRepRoles, getPaymentReceipts);
router.post('/confirm-selected', authMiddleware, classRepRoles, confirmSelectedPaymentReceipts);
router.patch('/:id/confirm', authMiddleware, classRepRoles, confirmPaymentReceipt);
router.patch('/:id/reject', authMiddleware, classRepRoles, rejectPaymentReceipt);

export default router;
