import type { Metadata } from 'next';
import { SettingsClient } from '@/components/settings/settings-client';

export const metadata: Metadata = {
  title: 'Settings — StudyOS',
  description:
    'Manage your StudyOS profile, discovery privacy, StudyBuddy memory consent, theme, and data requests.',
};

export default function SettingsPage() {
  return <SettingsClient />;
}
