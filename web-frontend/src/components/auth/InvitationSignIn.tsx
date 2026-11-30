'use client';

import React from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { authApi } from '@/lib/api/auth.api';

/** Existing people sign in; new people register. Either way they return to the invitation. */
export function InvitationSignIn({ path }: { path: string }) {
  const q = `?redirect=${encodeURIComponent(path)}`;
  return (
    <div className="space-y-2">
      <Link href={`/login${q}`} className="block">
        <Button className="h-11 w-full rounded-xl text-sm">Sign in to accept</Button>
      </Link>
      <Link href={`/register${q}`} className="block">
        <Button variant="outline" className="h-11 w-full rounded-xl text-sm">
          Create account
        </Button>
      </Link>
    </div>
  );
}

/** The signed-in account has not verified the contact this invitation was sent to. */
export function InvitationWrongAccount({ path }: { path: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Link href="/account?tab=methods">
        <Button size="sm" variant="outline">
          Verify this contact
        </Button>
      </Link>
      <Button
        size="sm"
        variant="outline"
        onClick={async () => {
          await authApi.logout().catch(() => undefined);
          window.location.assign(`/login?redirect=${encodeURIComponent(path)}`);
        }}
      >
        Use another account
      </Button>
    </div>
  );
}
