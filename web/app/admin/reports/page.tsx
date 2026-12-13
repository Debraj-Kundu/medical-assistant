'use client';

import CampaignPage from '@/components/CampaignPage';

export default function Reports() {
  return (
    <CampaignPage c={{
      id: 'report',
      title: 'Reports ready',
      description: 'When a lab test or scan report is ready, Veda calls the patient to say so and where to collect it. Veda never explains a report; anyone who wants the doctor to call is flagged.',
      fields: [
        { key: 'report', label: 'Which report', placeholder: 'blood test report', required: true },
        { key: 'counter', label: 'Where and when to collect', placeholder: 'the lab counter, ground floor, 8 am to 8 pm' },
      ],
      preview: (d) => `Your ${d.report || '…'} is ready.${d.counter ? ` You can collect it from ${d.counter}.` : ''} Will you come to collect it, or would you like the doctor to call you about it?`,
      good: ['will_collect'],
      asks: ['will collect', 'wants the doctor to call'],
    }} />
  );
}
