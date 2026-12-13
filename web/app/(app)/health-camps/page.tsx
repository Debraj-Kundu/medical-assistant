'use client';

import CampaignPage from '@/components/CampaignPage';

export default function HealthCamps() {
  return (
    <CampaignPage c={{
      id: 'camp',
      title: 'Health camps',
      description: 'Invite patients to a free check-up camp or vaccination drive. Veda calls each one in their language and notes who is coming, so the team knows the numbers before the day.',
      fields: [
        { key: 'title', label: 'Camp', placeholder: 'free eye check-up camp', required: true },
        { key: 'when', label: 'Day and time', placeholder: 'Sunday 15 December, 9 am to 1 pm', required: true },
        { key: 'where', label: 'Place', placeholder: 'the hospital OPD block', required: true },
        { key: 'note', label: 'Extra line', placeholder: 'Free for senior citizens' },
      ],
      preview: (d) => `We are holding a ${d.title || '…'} on ${d.when || '…'} at ${d.where || '…'}.${d.note ? ` ${d.note}` : ''} Would you like to come?`,
      good: ['will_attend'],
      asks: ['will attend', 'not interested'],
    }} />
  );
}
