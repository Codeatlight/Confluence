import type { Metadata } from 'next';
import { Suspense } from 'react';

import { AuthForm } from '@/components/auth-form';

export const metadata: Metadata = { title: 'Sign in · Confluence' };

export default function SignInPage() {
  return (
    <Suspense>
      <AuthForm />
    </Suspense>
  );
}
