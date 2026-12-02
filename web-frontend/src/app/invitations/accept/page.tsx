'use client';

import React, { useEffect, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Building2, CheckCircle2, AlertCircle } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { invitationsApi } from '@/lib/api/invitations.api';
import { InvitationSignIn, InvitationWrongAccount } from '@/components/auth/InvitationSignIn';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';

function AcceptInvitationContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';
  const { isAuthenticated, isLoading: authLoading, refreshProfile } = useAuth();
  const { refreshContext, switchWorkspace } = useWorkspace();

  const [preview, setPreview] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [wrongAccount, setWrongAccount] = useState(false);

  useEffect(() => {
    if (!token) {
      setError('Missing invitation token in link.');
      setLoading(false);
      return;
    }

    invitationsApi
      .verifyToken(token)
      .then((res) => {
        setPreview(res);
      })
      .catch((err: any) => {
        setError(err?.message || 'Invitation link is invalid or expired.');
      })
      .finally(() => setLoading(false));
  }, [token]);

  const handleAccept = async () => {
    if (!preview) return;
    try {
      setAccepting(true);
      setError(null);
      const res = await invitationsApi.acceptInvitation(preview.id, token);
      await refreshContext();
      if (res.workspaceId && preview?.invitationType !== 'EXTERNAL_CLIENT') {
        await switchWorkspace(res.workspaceId);
      }
      setAccepted(true);
      const nextRoute =
        (res as any).clientPortalRedirect || preview?.invitationType === 'EXTERNAL_CLIENT'
          ? '/client-portal'
          : (await refreshProfile())?.onboardingCompleted === false
            ? '/onboarding'
            : '/dashboard';
      setTimeout(() => router.push(nextRoute), 1200);
    } catch (err: any) {
      setError(err?.message || 'Failed to accept invitation');
      setWrongAccount(err?.code === 'INVITATION_RECIPIENT_MISMATCH');
    } finally {
      setAccepting(false);
    }
  };

  const handleDecline = async () => {
    if (!preview) return;
    try {
      await invitationsApi.declineInvitation(preview.id);
      router.push((await refreshProfile())?.onboardingCompleted === false ? '/onboarding' : '/dashboard');
    } catch (err: any) {
      setError(err?.message || 'Failed to decline invitation');
    }
  };

  if (loading || authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4 text-xs text-muted-foreground">
        Verifying invitation...
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md shadow-xl">
        <CardHeader className="p-6 pb-4 text-center">
          <div className="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto mb-3">
            {preview?.workspace?.logoUrl ? (
              <img
                src={preview.workspace.logoUrl}
                alt={preview.workspace.name}
                className="w-12 h-12 rounded-2xl object-cover"
              />
            ) : (
              <Building2 className="w-6 h-6" />
            )}
          </div>
          <CardTitle className="text-xl">
            {preview?.workspace?.name || preview?.organization?.name || 'Workspace Invitation'}
          </CardTitle>
          <CardDescription>
            {preview
              ? `${preview.inviter?.displayName || 'An administrator'} invited you as ${preview.role?.name || 'Member'}`
              : 'Invitation verification'}
          </CardDescription>
        </CardHeader>

        <CardContent className="p-6 pt-2 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {wrongAccount && <InvitationWrongAccount path={`/invitations/accept?token=${token}`} />}

          {accepted ? (
            <div className="p-4 rounded-xl bg-success/10 border border-success/20 text-success text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 mx-auto" />
              <div className="font-bold text-sm">Welcome aboard!</div>
              <p className="text-xs">Opening your workspace...</p>
            </div>
          ) : preview ? (
            <>
              {preview.personalMessage && (
                <blockquote className="p-3 rounded-xl bg-muted/50 border-l-2 border-primary text-xs text-foreground italic">
                  "{preview.personalMessage}"
                </blockquote>
              )}

              <div className="text-xs text-muted-foreground space-y-1.5 bg-muted/30 p-3 rounded-xl border border-border">
                <div className="flex justify-between items-center">
                  <span>Access Preset</span>
                  <Badge variant="secondary" className="text-[10px]">
                    {(preview.invitationType || 'EMPLOYEE').replace(/_/g, ' ')}
                  </Badge>
                </div>
                <div className="flex justify-between">
                  <span>Status</span>
                  <span className="font-semibold text-foreground">{preview.status}</span>
                </div>
                {preview.invitationType === 'EXTERNAL_CLIENT' && (
                  <div className="rounded-lg bg-indigo-500/10 px-2.5 py-1.5 text-[11px] text-indigo-700 dark:text-indigo-300">
                    External Client Portal access — isolated from internal employee records.
                  </div>
                )}
                {preview.maskedPhone && (
                  <div className="flex justify-between">
                    <span>Invited Mobile</span>
                    <span className="font-mono text-foreground">{preview.maskedPhone}</span>
                  </div>
                )}
                {preview.recipientEmail && (
                  <div className="flex justify-between">
                    <span>Invited Email</span>
                    <span className="text-foreground">{preview.recipientEmail}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Expires</span>
                  <span>{new Date(preview.expiresAt).toLocaleDateString()}</span>
                </div>
              </div>

              {!['PENDING', 'SENT', 'DELIVERED'].includes(preview.status) ? (
                <div className="text-center text-xs text-destructive font-semibold">
                  This invitation is no longer active ({preview.status}).
                </div>
              ) : !isAuthenticated ? (
                <InvitationSignIn path={`/invitations/accept?token=${token}`} />
              ) : (
                <div className="flex items-center gap-2">
                  {(preview.maskedPhone || preview.recipientEmail) && (
                    <Button variant="secondary" className="flex-1" onClick={handleDecline}>
                      Decline
                    </Button>
                  )}
                  <Button className="flex-1" loading={accepting} onClick={handleAccept}>
                    Accept & Join Workspace
                  </Button>
                </div>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

export default function AcceptInvitationPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-xs">Loading...</div>}>
      <AcceptInvitationContent />
    </Suspense>
  );
}
