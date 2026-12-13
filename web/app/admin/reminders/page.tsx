'use client';

import CampaignPage from '@/components/CampaignPage';

export default function Reminders() {
  return (
    <CampaignPage c={{
      id: 'reminder',
      title: 'Appointment reminders',
      description: 'The day before a visit, Veda calls each patient to remind them and asks if they will come. Anyone who wants to move or cancel is flagged for the front desk, so fewer slots go empty.',
      fields: [
        { key: 'when', label: 'Day and time', placeholder: 'tomorrow at 10:30 am (blank: the booked time)' },
        { key: 'doctor', label: 'Doctor or department', placeholder: 'Dr Rao, Orthopaedics (blank: as booked)' },
        { key: 'note', label: 'Extra line', placeholder: 'Please bring your old reports' },
      ],
      preview: (d) => `Your appointment${d.doctor ? ` with ${d.doctor}` : ' (with the booked doctor)'} is on ${d.when || 'the booked day and time'}.${d.note ? ` ${d.note}` : ''} Will you be able to come?`,
      good: ['will_come'],
      asks: ['will come', 'move it', 'cancel'],
    }} />
  );
}
