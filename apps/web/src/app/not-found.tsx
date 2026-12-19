import { Compass } from 'lucide-react';
import Link from 'next/link';
import { EmptyState, buttonVariants } from '@/components/ui';

export default function NotFound() {
  return (
    <main
      id="main-content"
      className="mx-auto flex min-h-screen w-full max-w-[640px] items-center px-4 py-16 sm:px-6"
    >
      <EmptyState
        className="w-full"
        icon={<Compass className="h-5 w-5" />}
        title="Page not found"
        description="The requested route does not exist in this StudyOS alpha build. Return home to check available modules."
        action={
          <Link
            href="/"
            className={buttonVariants({ variant: 'primary', size: 'md' })}
          >
            Back to StudyOS
          </Link>
        }
      />
    </main>
  );
}
