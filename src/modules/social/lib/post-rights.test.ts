import { describe, expect, it } from 'vitest';
import { approvalButtons, canChangePost, postRights, postRightsHint } from './post-rights';

const none = { draft: false, publish: false, approve: false, adsView: false };
const post = {
  state: 'draft',
  approvalStep: null,
  customerId: 'client-a',
  clientApproval: true,
} as const;

describe('postRights', () => {
  it('gives OWNER and ADMIN everything, also with no client picked', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(postRights(role, undefined)).toEqual({
        canDraft: true,
        canPublish: true,
        canApprove: true,
      });
    }
  });

  it('follows the rights of a member on the client', () => {
    expect(postRights('MEMBER', undefined)).toEqual({
      canDraft: false,
      canPublish: false,
      canApprove: false,
    });
    expect(postRights('MEMBER', { ...none, draft: true })).toMatchObject({
      canDraft: true,
      canPublish: false,
    });
    expect(postRights('MEMBER', { ...none, publish: true })).toMatchObject({
      canDraft: true,
      canPublish: true,
    });
    expect(postRights('MEMBER', { ...none, approve: true })).toEqual({
      canDraft: false,
      canPublish: false,
      canApprove: true,
    });
  });
});

describe('canChangePost', () => {
  it('lets a drafter change drafts only', () => {
    const rights = postRights('MEMBER', { ...none, draft: true });
    expect(canChangePost(rights, 'draft')).toBe(true);
    for (const state of ['queue', 'error', 'published'] as const) {
      expect(canChangePost(rights, state)).toBe(false);
      expect(canChangePost(postRights('MEMBER', { ...none, publish: true }), state)).toBe(true);
    }
    expect(canChangePost(postRights('MEMBER', none), 'draft')).toBe(false);
  });
});

describe('approvalButtons', () => {
  it('lets a drafter ask for internal review and nothing more', () => {
    const rights = postRights('MEMBER', { ...none, draft: true });
    expect(approvalButtons(rights, post)).toEqual({
      sendInternal: true,
      sendClient: false,
      approve: false,
      reject: false,
    });
    expect(approvalButtons(rights, { ...post, approvalStep: 'INTERNAL' })).toEqual({
      sendInternal: false,
      sendClient: false,
      approve: false,
      reject: false,
    });
  });

  it('shows an approver and an admin the step that comes next', () => {
    for (const rights of [
      postRights('MEMBER', { ...none, approve: true }),
      postRights('ADMIN', undefined),
    ]) {
      expect(approvalButtons(rights, post)).toEqual({
        sendInternal: true,
        sendClient: true,
        approve: false,
        reject: false,
      });
      expect(approvalButtons(rights, { ...post, approvalStep: 'INTERNAL' })).toEqual({
        sendInternal: false,
        sendClient: true,
        approve: true,
        reject: true,
      });
      expect(approvalButtons(rights, { ...post, state: 'queue' })).toEqual({
        sendInternal: false,
        sendClient: false,
        approve: false,
        reject: false,
      });
    }
  });

  it('needs the publish right for a yes that schedules the post', () => {
    const own = { ...post, approvalStep: 'INTERNAL', clientApproval: false } as const;
    const approver = postRights('MEMBER', { ...none, approve: true });
    expect(approvalButtons(approver, own)).toMatchObject({ approve: false, reject: true });
    const both = postRights('MEMBER', { ...none, approve: true, publish: true });
    expect(approvalButtons(both, own)).toMatchObject({ approve: true, reject: true });
    // It waited for a client whose approval was switched off since.
    const left = { ...own, approvalStep: 'CLIENT' } as const;
    expect(approvalButtons(both, left)).toMatchObject({ approve: true, reject: false });
    expect(approvalButtons(both, { ...left, clientApproval: true })).toMatchObject({
      approve: false,
    });
  });

  it('shows nothing to a member who can only look', () => {
    expect(approvalButtons(postRights('MEMBER', none), post)).toEqual({
      sendInternal: false,
      sendClient: false,
      approve: false,
      reject: false,
    });
  });
});

describe('postRightsHint', () => {
  it('explains what is missing', () => {
    expect(postRightsHint(postRights('ADMIN', undefined))).toBeNull();
    expect(postRightsHint(postRights('MEMBER', { ...none, draft: true }))).toMatch(/save drafts/);
    expect(postRightsHint(postRights('MEMBER', none))).toMatch(/View only/);
  });
});
