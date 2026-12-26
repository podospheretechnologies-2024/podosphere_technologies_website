import { describe, expect, it } from 'vitest';
import { csvImportButtonLabel, csvImportSuccessText, csvTemplate } from './csv-import.client';

describe('CSV import texts', () => {
  it('follow the chosen mode', () => {
    expect(csvImportButtonLabel('draft', null)).toBe('Save drafts');
    expect(csvImportButtonLabel('draft', 1)).toBe('Save 1 draft');
    expect(csvImportButtonLabel('schedule', 3)).toBe('Schedule 3 posts');
    const result = { groups: [], mediaFailed: 0 };
    expect(csvImportSuccessText({ ...result, mode: 'draft', created: 2 })).toBe(
      'Saved 2 drafts from CSV for review'
    );
    expect(csvImportSuccessText({ ...result, mode: 'schedule', created: 1 })).toBe(
      'Scheduled 1 post from CSV'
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
