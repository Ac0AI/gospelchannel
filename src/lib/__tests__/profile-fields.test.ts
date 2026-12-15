import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import { ProfileManageClient } from '@/app/church/[slug]/manage/profile-manage-client';
import { DENOMINATION_OPTIONS, getProfileOptionLabel, PROFILE_FIELDS } from '../profile-fields';
import { DENOMINATIONS } from '../denomination-taxonomy';
import { calculateProfileScore } from '../profile-score';

vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

describe('worship fields in the profile editor', () => {
  function renderEditor(mergedProfile: Record<string, unknown>) {
    return renderToStaticMarkup(createElement(ProfileManageClient, {
      slug: 'river-church',
      churchName: 'River Church',
      mergedProfile,
      reviewedWorship: 'Reviewed worship text',
      profileScore: calculateProfileScore({ isClaimed: true, mergedData: mergedProfile }),
      edits: [],
      fields: PROFILE_FIELDS,
      churchSizeLabels: {},
      dayOptions: [],
    }));
  }

  it('shows the reviewed worship fact and default video setting until changed', () => {
    const markup = renderEditor({});
    expect(markup).toContain('Worship description');
    expect(markup).toContain('Reviewed worship text');
    expect(markup).toContain('Video titles and captions');
    expect(markup).toContain('YouTube titles');
  });

  it('shows saved values in place of the defaults', () => {
    const markup = renderEditor({ worshipDescription: 'Choir on Sundays', videoCaptionMode: 'Church name only' });
    expect(markup).toContain('Choir on Sundays');
    expect(markup).toContain('Church name only');
    expect(markup).not.toContain('Reviewed worship text');
    expect(markup).not.toContain('YouTube titles');
  });
});

describe('DENOMINATION_OPTIONS', () => {
  it('does not include Swedish denomination values', () => {
    const swedish = ['Pingst', 'EFK', 'Equmenia', 'Svenska kyrkan', 'Annat'];
    for (const value of swedish) {
      expect(DENOMINATION_OPTIONS).not.toContain(value);
    }
  });

  it('every option except Other and Vineyard maps to a canonical denomination', () => {
    const canonicalSet = new Set(DENOMINATIONS.map((d) => d.canonical));
    const exceptions = new Set(['Other', 'Vineyard']);
    for (const option of DENOMINATION_OPTIONS) {
      if (exceptions.has(option)) continue;
      expect(canonicalSet.has(option)).toBe(true);
    }
  });

  it('getProfileOptionLabel maps legacy Swedish value Pingst to Pentecostal', () => {
    expect(getProfileOptionLabel('Pingst')).toBe('Pentecostal');
  });
});
