import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { getServerUser } from '@/lib/auth/server';
import { getChurchPageData } from '@/lib/church';
import { getChurchMembershipForUserAndSlug } from '@/lib/church-community';
import { getSiteUrlFromHeaders } from '@/lib/site-url';
import { EmbedBadgeClient } from './embed-badge-client';
import type { Metadata } from 'next';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return {
    title: `Verified Badge – ${slug}`,
    robots: { index: false },
  };
}

export default async function EmbedPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  const requestHeaders = await headers();
  const user = await getServerUser(requestHeaders);
  if (!user) redirect(`/church-admin/login?redirect=/church/${slug}/embed`);

  const membership = await getChurchMembershipForUserAndSlug(user.id, slug);
  if (!membership) redirect(`/church/${slug}`);

  const pageData = await getChurchPageData(slug);
  if (!pageData) redirect('/');

  const { church } = pageData;
  const isVerified = pageData.profileScore.badgeStatus === 'verified';
  const siteUrl = getSiteUrlFromHeaders(requestHeaders);
  const churchUrl = `${siteUrl}/church/${slug}`;

  return (
    <main className="mx-auto max-w-2xl px-4 py-12">
      <a
        href={`/church/${slug}/manage`}
        className="mb-6 inline-flex items-center gap-1 text-sm text-warm-brown hover:text-espresso"
      >
        &larr; Back to profile
      </a>

      <h1 className="font-serif text-3xl font-bold text-espresso">
        Link to your church page
      </h1>
      <p className="mt-2 text-warm-brown">
        Add a link from your church website so visitors can plan their first visit.
        {isVerified && ' Your page is verified, so you can use the Verified badge too.'}
      </p>

      <EmbedBadgeClient
        churchName={church.name}
        churchUrl={churchUrl}
        verified={isVerified}
        lockedNotice={
        <div className="rounded-2xl border border-yellow-200 bg-yellow-50 p-6 text-center sm:p-8">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-yellow-100">
            <span className="text-2xl">🔒</span>
          </div>
          <h2 className="font-serif text-xl font-bold text-espresso">
            Unlock the Verified badge
          </h2>
          <p className="mt-2 text-sm text-warm-brown">
            Your text link works now. Fill in the remaining details to add the Verified badge too.
          </p>
          <div className="mt-4 space-y-1">
            {pageData.profileScore.missingForBadge.map(field => (
              <p key={field} className="text-sm text-yellow-700">
                {field === 'service_times' && '- Service times'}
                {field === 'address' && '- Address (street, city, country)'}
                {field === 'contact' && '- Contact info (phone or email)'}
              </p>
            ))}
          </div>
          <a
            href={`/church/${slug}/manage`}
            className="mt-6 inline-block rounded-xl bg-rose-gold px-6 py-2.5 text-sm font-semibold text-white hover:bg-rose-gold-deep"
          >
            Complete profile
          </a>
        </div>
        }
      />
    </main>
  );
}
