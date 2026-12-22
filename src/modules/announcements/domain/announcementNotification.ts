import type { AnnouncementPriority } from '@prisma/client';

export interface AnnouncementNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  priority: AnnouncementPriority;
}
