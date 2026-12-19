import type { Metadata } from 'next';
import { PlannerClient } from '@/components/planner/planner-client';

export const metadata: Metadata = {
  title: 'Planner — StudyOS',
  description:
    'Weekly agenda showing due mission tasks and scheduled solo focus sessions.',
};

export default function PlannerPage() {
  return <PlannerClient />;
}
