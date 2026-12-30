import 'dotenv/config';
import { startFilesBackupWorker } from '@/modules/admin/server/files-backup.worker';
import { startAutomationWorker } from '@/modules/social/server/automation/automation.worker';
import { startInboxWorker } from '@/modules/social/server/inbox/inbox-auto.worker';
import { startMetaEventWorker } from '@/modules/social/server/meta-events/meta-event.worker';
import { startOpsPortalWorker } from '@/modules/social/server/ops-portal/portal-events.worker';
import { startPublishWorker } from '@/modules/social/server/publishing/publish.worker';
import { startAdsWorker } from '@/modules/social/server/ads/ads.worker';
import { startGoogleAdsWorker } from '@/modules/social/server/google-ads/google-ads.worker';
import { startAnalyticsWorker } from '@/modules/social/server/analytics/analytics.worker';
import { startIntegrationWorker } from '@/modules/social/server/integrations/integration.worker';
import { startAlertWorker } from '@/modules/social/server/alerts/alert.worker';
import { startReportWorker } from '@/modules/social/server/reports/report.worker';
import { startAiTeamWorker } from '@/modules/social/server/ai-team/team.worker';
import { startAiMediaWorker } from '@/modules/social/server/ai-media/ai-media.worker';
import { startWeeklyPlanWorker } from '@/modules/social/server/ai/weekly-plan.worker';
import { startTrendWorker } from '@/modules/social/server/trends/trend.worker';
import { startGrowthWorker } from '@/modules/social/server/growth/growth.worker';
import { startOrderFlowWorker } from '@/modules/social/server/whatsapp/order-flow.worker';
import { startWhatsAppCallWorker } from '@/modules/social/server/whatsapp/whatsapp-call.worker';
import { startGoogleSheetsWorker } from '@/modules/social/server/google-sheets/google-sheets.worker';
import { startPodoCrmPingWorker } from '@/modules/social/server/podocrm/podocrm-ping.worker';

// Background process for queued jobs. Every module that needs background work
// starts its workers here.
async function main() {
  const workers = [
    await startPublishWorker(),
    await startAutomationWorker(),
    await startAdsWorker(),
    await startGoogleAdsWorker(), // Google Ads numbers per day, every 3 h
    await startAnalyticsWorker(),
    await startIntegrationWorker(),
    await startAlertWorker(), // alerts.evaluate + alerts.slaSweep
    await startReportWorker(),
    await startWeeklyPlanWorker(),
    await startAiTeamWorker(), // AI team: research, carousels, reviews, replies to clients
    await startAiMediaWorker(), // AI voice and AI clips a team member asked for
    await startGrowthWorker(), // Growth Desk: Shopify sync, post tasks, daily insights
    await startOrderFlowWorker(), // WhatsApp order flows: due messages every 5 min
    await startWhatsAppCallWorker(), // WhatsApp calls: ends what nobody is in any more, every 30 s
    await startGoogleSheetsWorker(), // Google Sheets sync every 15 min
    await startPodoCrmPingWorker(), // PodoCRM link keep-alive ping, daily
    await startInboxWorker(), // auto replies to Instagram and Facebook chats
    await startMetaEventWorker(), // Meta webhook events every 5 min, missed leads every 6 h
    await startTrendWorker(), // Trends page: feeds, Google searches, posts above usual, daily
    await startOpsPortalWorker(), // signed webhooks to the Operations portal
    await startFilesBackupWorker(), // copy of the uploaded files, every night
  ];
  console.log('[worker] started');

  let stopping = false;
  const stop = async () => {
    if (stopping) {
      return;
    }
    stopping = true;
    console.log('[worker] stopping...');
    await Promise.all(workers.map((worker) => worker.close()));
    process.exit(0);
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((error) => {
  console.error('[worker] failed to start', error);
  process.exit(1);
});
