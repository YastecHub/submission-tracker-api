import { studentPushSubscriptionService } from '../modules/announcements/application/studentPushSubscriptionService';
import { created, ok } from '../shared/http/controller';

export const getStudentPushConfig = ok(() =>
  studentPushSubscriptionService.config()
);

export const getStudentPushSubscriptionStatus = ok((req) =>
  studentPushSubscriptionService.status(req.student!.id, req.body)
);

export const saveStudentPushSubscription = created((req) =>
  studentPushSubscriptionService.save(req.student!.id, req.body, req.get('user-agent'))
);

export const sendStudentTestPush = ok((req) =>
  studentPushSubscriptionService.sendTest(req.student!.id, req.body)
);

export const deleteStudentPushSubscription = ok((req) =>
  studentPushSubscriptionService.remove(req.student!.id, req.body)
);
