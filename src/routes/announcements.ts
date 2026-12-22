import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  deleteStudentPushSubscription,
  getStudentPushConfig,
  getStudentPushSubscriptionStatus,
  saveStudentPushSubscription,
  sendStudentTestPush,
} from '../controllers/announcementController';
import { studentAuthMiddleware } from '../middleware/studentAuthMiddleware';

// The Bulletin was removed. Student push sign-up stays here, at the same addresses, because
// payments, assignments, elections and birthdays use it. The Bulletin's tables are kept.
const router = Router();
const testPushLimiter = rateLimit({
  windowMs: 10 * 60_000,
  max: 5,
  keyGenerator: (req) => req.student!.id,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You have sent several test notifications. Please wait a few minutes.' },
});

/**
 * @openapi
 * /api/bulletin/push/config:
 *   get:
 *     tags: [Student notifications]
 *     summary: Get student push-notification configuration
 *     security: [{ studentBearerAuth: [] }]
 *     responses:
 *       200: { description: Push configuration and public VAPID key }
 * /api/bulletin/push/subscriptions/status:
 *   post:
 *     tags: [Student notifications]
 *     summary: Check whether this browser subscription belongs to the signed-in student
 *     security: [{ studentBearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [endpoint]
 *             properties: { endpoint: { type: string, format: uri } }
 *     responses:
 *       200: { description: Current browser subscription status }
 * /api/bulletin/push/subscriptions:
 *   post:
 *     tags: [Student notifications]
 *     summary: Save or refresh a student browser push subscription
 *     security: [{ studentBearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [subscription]
 *             properties: { subscription: { $ref: '#/components/schemas/StudentPushSubscription' } }
 *     responses:
 *       201: { description: Subscription saved }
 *   delete:
 *     tags: [Student notifications]
 *     summary: Disable notifications to this browser for the signed-in student
 *     security: [{ studentBearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [endpoint]
 *             properties: { endpoint: { type: string, format: uri } }
 *     responses:
 *       200: { description: Subscription removed }
 */
router.get('/push/config', studentAuthMiddleware, getStudentPushConfig);
router.post('/push/subscriptions/status', studentAuthMiddleware, getStudentPushSubscriptionStatus);
router.post('/push/subscriptions', studentAuthMiddleware, saveStudentPushSubscription);
router.delete('/push/subscriptions', studentAuthMiddleware, deleteStudentPushSubscription);
router.post('/push/test', studentAuthMiddleware, testPushLimiter, sendStudentTestPush);

export default router;
