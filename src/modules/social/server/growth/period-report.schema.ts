import { z } from 'zod';
import { REPORT_SECTIONS, type ReportSection } from '../../types/period-report';

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, 'This date does not exist');

export const periodReportMakeSchema = z.object({
  kind: z.enum(['daily', 'weekly']),
  day: day.nullish(),
  /** The version of the draft that was read, to make it again with new numbers. */
  version: z.iso.datetime().nullish(),
});

const section = z.array(z.string().trim().min(1).max(500)).max(20);

const version = z.iso.datetime();

export const periodReportEditSchema = z.object({
  version,
  headline: z.string().trim().min(3).max(500).optional(),
  lines: z
    .object(
      Object.fromEntries(REPORT_SECTIONS.map((key) => [key, section])) as Record<
        ReportSection,
        typeof section
      >
    )
    .optional(),
});

export const periodReportApproveSchema = z.object({ approved: z.boolean(), version });

export const periodReportSettingsSchema = z.object({
  dailyReportAuto: z.boolean().optional(),
  weeklyReportAuto: z.boolean().optional(),
});
