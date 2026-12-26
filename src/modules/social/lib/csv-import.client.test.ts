import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CsvImportPreviewResponse } from '../types/csv-import';
import {
  csvImportButtonLabel,
  csvImportSuccessText,
  csvTemplate,
  previewCsvImport,
  previewForMode,
} from './csv-import.client';

afterEach(() => vi.unstubAllGlobals());

describe('CSV preview mode', () => {
  it('never offers rows that were checked for the other mode', () => {
    const preview = { mode: 'schedule' } as CsvImportPreviewResponse;
    expect(previewForMode(preview, 'schedule')).toBe(preview);
    expect(previewForMode(preview, 'draft')).toBeNull();
    expect(previewForMode(null, 'draft')).toBeNull();
  });

  it('stops when the server does not know drafts yet', async () => {
    const file = new File(['x'], 'posts.csv');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ rows: [] }))
    );
    await expect(previewCsvImport(file, 'draft', 'Asia/Kolkata')).rejects.toThrow('Reload');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ rows: [], mode: 'draft' }))
    );
    expect(await previewCsvImport(file, 'draft', 'Asia/Kolkata')).toMatchObject({ mode: 'draft' });
  });
});

describe('CSV import texts', () => {
  it('follow the chosen mode', () => {
    expect(csvImportButtonLabel('draft', null)).toBe('Save drafts');
    expect(csvImportButtonLabel('draft', 1)).toBe('Save 1 draft');
    expect(csvImportButtonLabel('schedule', 3)).toBe('Schedule 3 posts');
    const result = { groups: [], mediaFailed: 0, sentToClient: 0 };
    expect(csvImportSuccessText({ ...result, mode: 'draft', created: 2 })).toBe(
      'Saved 2 drafts from CSV for review'
    );
    expect(csvImportSuccessText({ ...result, mode: 'schedule', created: 1 })).toBe(
      'Scheduled 1 post from CSV'
    );
    expect(csvImportSuccessText({ ...result, mode: 'schedule', created: 3, sentToClient: 2 })).toBe(
      'Scheduled 1 post from CSV. Sent 2 posts to the client for approval'
    );
    expect(
      csvImportSuccessText({ ...result, mode: 'draft', created: 2, mediaFailed: 1 })
    ).toContain('1 media link could not be added');
  });
});

describe('csvTemplate', () => {
  it('has the brief column and only dates in the future', () => {
    const lines = csvTemplate(new Date('2026-12-26T10:00:00Z')).trim().split('\n');
    expect(lines[0]).toBe('date,time,channels,text,media_url,brief');
    expect(lines[1]).toMatch(/^2027-01-02,/);
    expect(lines[2]).toMatch(/^2027-01-03,/);
  });
});
