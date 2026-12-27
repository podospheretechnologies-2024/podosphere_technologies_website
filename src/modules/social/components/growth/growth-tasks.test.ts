import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const task = (title: string, assigneeId: string | null) => ({
  id: title,
  title,
  assigneeId,
  status: 'todo',
  area: 'content',
  priority: 'med',
  createdAt: '2026-12-27T05:00:00.000Z',
});
const tasks = [task('For me', 'u1'), task('For Riya', 'u2'), task('For nobody', null)];

vi.mock('./growth-api', async (load) => ({
  ...(await load<object>()),
  useGrowth: (path: string | null) => ({
    data: path === '/tasks' ? { tasks, people: [], canReview: false, me: 'u1' } : undefined,
    mutate: vi.fn(),
  }),
}));

import { isTaskOf, type TaskOwner } from './growth-api';
import { TodayTab } from './growth-tasks';

describe('whose tasks', () => {
  it.each<[TaskOwner, string[]]>([
    ['all', ['For me', 'For Riya', 'For nobody']],
    ['mine', ['For me']],
    ['assigned', ['For me', 'For Riya']],
  ])('%s', (owner, titles) => {
    expect(tasks.filter((t) => isTaskOf(owner, t, 'u1')).map((t) => t.title)).toEqual(titles);
  });

  it('shows nobody’s tasks as mine while the person is not known', () => {
    expect(tasks.filter((t) => isTaskOf('mine', t, undefined))).toEqual([]);
  });

  it('offers My tasks and starts with every task', () => {
    const out = renderToStaticMarkup(
      createElement(TodayTab, { adsVisible: false, adAdvice: false, onChange: () => {} })
    );
    expect(out).toContain('<option value="all" selected="">All tasks</option>');
    expect(out).toContain('<option value="mine">My tasks</option>');
    for (const { title } of tasks) expect(out).toContain(title);
  });
});
