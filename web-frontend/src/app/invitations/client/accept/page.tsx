'use client';

import React, { useEffect, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Briefcase, CheckCircle2, AlertCircle, ArrowRight, ShieldCheck, FolderKanban } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { clientsApi } from '@/lib/api/clients.api';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { InvitationSignIn, InvitationWrongAccount } from '@/components/auth/InvitationSignIn';
import { Badge } from '@/components/ui/Badge';

function ClientInvitationAcceptContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { refreshContext } = useWorkspace();

  const [preview, setPreview] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [wrongAccount, setWrongAccount] = useState(false);

  useEffect(() => {
    if (!token) {
      setError('Missing client invitation token in link.');
      setLoading(false);
      return;
    }

    clientsApi
      .verifyClientInvitationToken(token)
      .then(setPreview)
      .catch((err: any) => {
        setError(err?.message || 'Client invitation link is invalid or expired.');
      })
      .finally(() => setLoading(false));
  }, [token]);

  const handleAccept = async () => {
    if (!preview) return;
    try {
      setAccepting(true);
      setError(null);
      const res = await clientsApi.acceptClientInvitation(token, preview.fullName);
      await refreshContext();
      setAccepted(true);
      setTimeout(() => router.push(res.redirectUrl || '/client-portal'), 900);
    } catch (err: any) {
      setError(err?.message || 'Failed to accept client invitation.');
      setWrongAccount(err?.code === 'IDENTITY_MISMATCH');
    } finally {
      setAccepting(false);
    }
  };

  if (loading || authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4 text-xs text-muted-foreground">
        Verifying your Client Portal invitation...
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md shadow-xl">
        <CardHeader className="p-6 pb-4 text-center">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center mx-auto mb-3">
            {preview?.workspace?.logoUrl ? (
              <img
                src={preview.workspace.logoUrl}
                alt={preview.workspace.name}
                className="w-14 h-14 rounded-2xl object-cover"
              />
            ) : (
              <Briefcase className="w-7 h-7" />
            )}
          </div>
          <CardTitle className="text-xl">
            {preview?.workspace?.brandName || preview?.workspace?.name || 'Client Portal Invitation'}
          </CardTitle>
          <CardDescription>
            {preview
              ? `${preview.inviter?.displayName || 'The project team'} invited you to collaborate externally as ${preview.projectRole?.replace(/_/g, ' ')}`
              : 'External Client Invitation'}
          </CardDescription>
        </CardHeader>

        <CardContent className="p-6 pt-2 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {wrongAccount && <InvitationWrongAccount path={`/invitations/client/accept?token=${token}`} />}

          {accepted ? (
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 mx-auto" />
              <div className="font-bold text-sm">Welcome to the Client Portal!</div>
              <p className="text-xs">Opening your project workspace...</p>
            </div>
          ) : preview ? (
            <>
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-1.5">
                <div className="flex items-center gap-2">
                  <FolderKanban className="w-4 h-4 text-primary" />
                  <span className="text-sm font-bold text-foreground">{preview.project?.name}</span>
                </div>
                {preview.project?.description && (
                  <p className="text-xs text-muted-foreground line-clamp-2">
                    {preview.project.description.replace(/<[^>]+>/g, ' ')}
                  </p>
                )}
              </div>

              {preview.personalMessage && (
                <blockquote className="p-3 rounded-xl bg-muted/50 border-l-2 border-primary text-xs text-foreground italic">
                  &quot;{preview.personalMessage}&quot;
                </blockquote>
              )}

              <div className="text-xs text-muted-foreground space-y-1 bg-muted/30 p-3 rounded-xl border border-border">
                <div className="flex justify-between">
                  <span>Status</span>
                  <Badge variant="outline" className="text-[10px]">{preview.status}</Badge>
                </div>
                {preview.maskedPhone && (
                  <div className="flex justify-between">
                    <span>Authorized Mobile</span>
                    <span className="font-mono text-foreground">{preview.maskedPhone}</span>
                  </div>
                )}
                {preview.email && (
                  <div className="flex justify-between">
                    <span>Authorized Email</span>
                    <span className="text-foreground">{preview.email}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Expires</span>
                  <span>{new Date(preview.expiresAt).toLocaleDateString()}</span>
                </div>
              </div>

              {preview.status !== 'PENDING' ? (
                <div className="text-center text-xs text-destructive font-semibold">
                  This client invitation is no longer active ({preview.status}).
                </div>
              ) : !isAuthenticated ? (
                <InvitationSignIn path={`/invitations/client/accept?token=${token}`} />
              ) : (
                <Button className="w-full gap-2" isLoading={accepting} onClick={handleAccept}>
                  <span>Accept & Enter Client Portal</span>
                  <ArrowRight className="w-4 h-4" />
                </Button>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

export default function AcceptClientInvitationPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-xs">Loading...</div>}>
      <ClientInvitationAcceptContent />
    </Suspense>
  );
}
