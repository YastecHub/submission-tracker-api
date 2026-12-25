import { Router } from 'express';
import {
  addCategory, approveFinalists, changeTimes, dismissSuggestion, editCategory, getAwards, getAwardsAdmin, getClassmates, getPeople, hideNominee,
  markPerson, nominate, openNominations, optOut, removePhoto, revealAll, revealOne, setFinalists, setMyGender, setPhoto, suggestCategory, voteForFinalist,
} from '../controllers/awardController';
import { authMiddleware } from '../middleware/authMiddleware';
import { requireRole } from '../middleware/requireRole';
import { studentAuthMiddleware } from '../middleware/studentAuthMiddleware';
import { handlePhoto } from '../middleware/uploadMiddleware';
import { CLASS_ROLES } from '../modules/auth/domain/classRepAccess';

/**
 * @openapi
 * tags:
 *   name: Awards
 *   description: Class awards for fun. Students nominate and vote; class reps run it. Answers never say who chose whom.
 * /api/awards:
 *   get:
 *     tags: [Awards]
 *     summary: The current stage, categories and the signed-in student's own choices
 *     security:
 *       - studentBearerAuth: []
 * /api/awards/admin:
 *   get:
 *     tags: [Awards]
 *     summary: Nomination counts, finalists and suggestions (class reps)
 *     security:
 *       - bearerAuth: []
 */
export const awardRoutes = Router();

const admin = Router();
admin.use(authMiddleware, requireRole(...CLASS_ROLES));
admin.get('/', getAwardsAdmin);
admin.post('/open', openNominations);
admin.patch('/times', changeTimes);
admin.post('/approve', approveFinalists);
admin.post('/reveal', revealAll);
admin.get('/people', getPeople);
admin.put('/people/:id', markPerson);
admin.put('/people/:id/photo', handlePhoto, setPhoto);
admin.delete('/people/:id/photo', removePhoto);
admin.post('/categories', addCategory);
admin.patch('/categories/:id', editCategory);
admin.put('/categories/:id/finalists', setFinalists);
admin.put('/categories/:id/nominees/:nomineeId', hideNominee);
admin.post('/categories/:id/reveal', revealOne);
admin.delete('/suggestions/:id', dismissSuggestion);
awardRoutes.use('/admin', admin);

awardRoutes.use(studentAuthMiddleware);
awardRoutes.get('/', getAwards);
awardRoutes.get('/classmates', getClassmates);
awardRoutes.put('/me/gender', setMyGender);
awardRoutes.post('/suggestions', suggestCategory);
awardRoutes.put('/categories/:id/nomination', nominate);
awardRoutes.put('/categories/:id/opt-out', optOut);
awardRoutes.put('/categories/:id/vote', voteForFinalist);
