import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

vi.mock('@/lib/auth/server', () => ({ getServerUser: vi.fn() }));
vi.mock('@/lib/church-community', () => ({ getChurchMembershipForUserAndSlug: vi.fn() }));
vi.mock('@/lib/content', () => ({ getChurchBySlugAsync: vi.fn(), revalidateChurchChange: vi.fn() }));
vi.mock('@/lib/data-client', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/church-updates', () => ({ syncChurchUpdateSourcesFromProfileEdit: vi.fn() }));
vi.mock('@/lib/church-profile', () => ({ submitProfileEdit: vi.fn(), getProfileEditsForChurch: vi.fn() }));

import { POST } from '@/app/api/church/profile/route';
import { getServerUser } from '@/lib/auth/server';
import { getChurchMembershipForUserAndSlug } from '@/lib/church-community';
import { getChurchBySlugAsync, revalidateChurchChange } from '@/lib/content';
import { createAdminClient } from '@/lib/data-client';
import { submitProfileEdit } from '@/lib/church-profile';
import { syncChurchUpdateSourcesFromProfileEdit } from '@/lib/church-updates';

function request(churchSlug: string, fieldName: string, fieldValue: unknown) {
  return new NextRequest('http://localhost/api/church/profile', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ churchSlug, fieldName, fieldValue }),
  });
}

describe('church profile edits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getServerUser).mockResolvedValue({ id: 'owner-1' } as never);
    vi.mocked(getChurchBySlugAsync).mockImplementation(async slug => ({ slug, name: 'Church' }) as never);
    vi.mocked(getChurchMembershipForUserAndSlug).mockResolvedValue({ id: 'membership-1' } as never);
    vi.mocked(createAdminClient).mockReturnValue({
      from: () => ({ select: () => ({ eq: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) }),
    } as never);
    vi.mocked(submitProfileEdit).mockResolvedValue({ reviewStatus: 'auto_approved' } as never);
    vi.mocked(syncChurchUpdateSourcesFromProfileEdit).mockResolvedValue(undefined);
  });

  it.each(['established-church', 'newly-approved-church'])('accepts an owner edit for %s', async churchSlug => {
    const response = await POST(request(churchSlug, 'phone', '+49 30 1234567'));
    expect(response.status).toBe(200);
    expect(submitProfileEdit).toHaveBeenCalledWith(expect.objectContaining({ churchSlug, fieldName: 'phone' }));
    expect(revalidateChurchChange).toHaveBeenCalledExactlyOnceWith(churchSlug);
  });

  it.each([
    ['worship_description', '<b>River Church</b>', 'River Church'],
    ['worship_description', 'x'.repeat(500), 'x'.repeat(500)],
    ['video_caption_mode', 'Church name only', 'Church name only'],
    ['video_caption_mode', 'YouTube titles', 'YouTube titles'],
  ])('saves an owner’s %s as plain text', async (fieldName, input, fieldValue) => {
    const response = await POST(request('river-church', fieldName, input));
    expect(response.status).toBe(200);
    expect(submitProfileEdit).toHaveBeenCalledWith(expect.objectContaining({
      churchSlug: 'river-church', submittedBy: 'owner-1', fieldName, fieldValue,
    }));
    expect(revalidateChurchChange).toHaveBeenCalledExactlyOnceWith('river-church');
  });

  it.each([
    ['worship_description', '<b>  </b>'],
    ['worship_description', 'x'.repeat(501)],
    ['worship_description', { value: 'River Church' }],
    ['video_caption_mode', 'Other'],
    ['video_caption_mode', ['Church name only']],
  ] as const)('rejects invalid %s values before saving', async (fieldName, input) => {
    const response = await POST(request('river-church', fieldName, input));
    expect(response.status).toBe(400);
    expect(submitProfileEdit).not.toHaveBeenCalled();
  });

  it.each([
    ['phone', '+49 30 1234567'],
    ['worship_description', 'River Church'],
    ['video_caption_mode', 'Church name only'],
  ])('rejects %s edits without membership', async (fieldName, input) => {
    vi.mocked(getChurchMembershipForUserAndSlug).mockResolvedValue(null);
    const response = await POST(request('established-church', fieldName, input));
    expect(response.status).toBe(403);
    expect(submitProfileEdit).not.toHaveBeenCalled();
  });

  it('rejects unknown fields before saving', async () => {
    const response = await POST(request('established-church', 'status', 'approved'));
    expect(response.status).toBe(400);
    expect(submitProfileEdit).not.toHaveBeenCalled();
  });
});
