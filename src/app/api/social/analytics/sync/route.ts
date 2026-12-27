import {
  getAnalyticsQueue,
  ANALYTICS_JOB,
  type AnalyticsSyncJobData,
} from '@/modules/social/server/analytics/analytics.queue';
import { requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** Owners and admins: syncs the channels of their own workspace now. */
export async function POST() {
  try {
    const { organization } = await requireRole('ADMIN');
    const data: AnalyticsSyncJobData = { organizationId: organization.id };

    const queue = getAnalyticsQueue();

    // Add jobs to the queue to run immediately
    await queue.add(ANALYTICS_JOB.syncPosts, data, { removeOnComplete: true });
    await queue.add(ANALYTICS_JOB.syncPostMetrics, data, { removeOnComplete: true, delay: 5000 }); // Slight delay to let posts sync first
    await queue.add(ANALYTICS_JOB.syncDailyInsights, data, { removeOnComplete: true });

    return Response.json({ success: true, message: 'Sync started in the background.' });
  } catch (error) {
    return errorResponse(error);
  }
}
