'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, FileSpreadsheet, MailPlus, UserCheck, UserPlus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Notice } from '@/components/auth/AuthShell';
import { InviteMemberModal, InviteMemberModalProps } from '@/components/members/InviteMemberModal';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import type { InvitationTypePreset } from '@/lib/api/invitations.api';
import type { AccountType } from '@/lib/api/people.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { BulkAccountsForm } from './BulkAccountsForm';
import { CreateAccountForm } from './CreateAccountForm';
import { Sheet } from './parts';
import { usePeopleOptions } from './usePeopleOptions';
import { TONE, type PremiumTone } from '@/components/premium/kit';
import { cn } from '@/lib/utils';

type Step = 'choose' | 'create' | 'existing' | 'invite' | 'bulk';

const TYPE_OF: Record<InvitationTypePreset, AccountType> = {
  EMPLOYEE: 'EMPLOYEE',
  MANAGER: 'MANAGER',
  ADMIN: 'ADMINISTRATOR',
  DEPARTMENT_MEMBER: 'EMPLOYEE',
  PROJECT_COLLABORATOR: 'PROJECT_COLLABORATOR',
  EXTERNAL_CLIENT: 'EXTERNAL_CLIENT',
  GUEST: 'GUEST',
};

export interface AddPersonModalProps extends InviteMemberModalProps {
  /** Where "Open profile" goes; the People page opens its own drawer. */
  onOpenMember?: (memberId: string) => void;
}

/** The one way to add anybody, from every module. */
export function AddPersonModal(props: AddPersonModalProps) {
  if (!props.isOpen) return null;
  return <AddPerson key={props.workspaceId} {...props} />;
}

function AddPerson(props: AddPersonModalProps) {
  const { workspaceId, onInvited, defaultInvitationType } = props;
  const router = useRouter();
  const { hasPermission, activeWorkspace, activeWorkspaceId } = useWorkspace();
  const [step, setStep] = useState<Step>('choose');
  // The host refreshes after closing: refreshing sooner can unmount the result and its one-time link
  const created = useRef(false);
  const close = useRef(() => undefined as void);
  close.current = () => {
    if (created.current) onInvited?.();
    props.onClose();
  };
  const onClose = useCallback(() => close.current(), []);
  const personal = activeWorkspaceId === workspaceId && activeWorkspace?.type === 'PERSONAL';

  // Never carry a half-filled form into another workspace
  useEffect(() => {
    if (activeWorkspaceId && activeWorkspaceId !== workspaceId) onClose();
  }, [activeWorkspaceId, workspaceId, onClose]);

  if (step === 'invite') return <InviteMemberModal {...props} />;

  const openMember = (id: string) => {
    onClose();
    if (props.onOpenMember) props.onOpenMember(id);
    else router.push(`/people?member=${id}`);
  };
  const type = defaultInvitationType ? TYPE_OF[defaultInvitationType] : undefined;

  const METHODS: Array<{ id: Exclude<Step, 'choose'>; Icon: typeof UserPlus; title: string; text: string; tone: PremiumTone; tag?: string }> = [
    { id: 'create', Icon: UserPlus, title: 'Add now', text: 'Only a name and mobile number. No invitation; they can sign in at once.', tone: 'primary', tag: 'Fastest' },
    { id: 'invite', Icon: MailPlus, title: 'Send invitation', text: 'They sign in or register themselves. Includes shareable links.', tone: 'info' },
    { id: 'existing', Icon: UserCheck, title: 'Add existing user', text: 'Someone who already has an account. Added with their number.', tone: 'success' },
    ...(hasPermission('invitation.import')
      ? [{ id: 'bulk' as const, Icon: FileSpreadsheet, title: 'Add several people', text: 'Type a list or import a CSV, checked before anything is created.', tone: 'warning' as const }]
      : []),
  ];

  const titles: Record<Exclude<Step, 'invite'>, string> = {
    choose: 'Add person',
    create: 'Create account',
    existing: 'Add existing user',
    bulk: 'Add several people',
  };
  return (
    <Sheet
      title={titles[step]}
      subtitle={
        step === 'choose' ? (
          activeWorkspace?.name
        ) : (
          <button type="button" onClick={() => setStep('choose')} className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Other ways to add
          </button>
        )
      }
      onClose={onClose}
      wide={step !== 'choose'}
    >
      {step === 'choose' ? (
        <div className="space-y-2.5 overflow-y-auto p-4 sm:p-5">
          {personal ? (
            <div className="space-y-3 p-2">
              <Notice tone="info">Personal workspaces are private to you. Switch to a team or business workspace to add people.</Notice>
              <div className="flex justify-end">
                <Button variant="secondary" onClick={onClose}>Close</Button>
              </div>
            </div>
          ) : !hasPermission('invitation.create') ? (
            <div className="p-2">
              <Notice tone="info">You do not have permission to add people to this workspace. Ask an administrator.</Notice>
            </div>
          ) : (
            METHODS.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setStep(m.id)}
                className={cn(
                  'group relative flex w-full items-center gap-4 overflow-hidden rounded-2xl border border-border/80 bg-surface px-4 py-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)]',
                  'transition-all duration-200 ease-out hover:-translate-y-0.5 hover:shadow-[0_10px_28px_-10px_rgba(15,23,42,0.14)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0',
                  'hover:border-border-strong',
                )}
              >
                <span aria-hidden className={cn('pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-200 group-hover:opacity-100', TONE[m.tone].wash)} />
                <span className={cn('relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset', TONE[m.tone].badge)}>
                  <m.Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden />
                </span>
                <span className="relative min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    {m.title}
                    {m.tag && <span className="rounded-full bg-brand-gradient px-2 py-px text-[10px] font-semibold text-white shadow-sm shadow-indigo-500/25">{m.tag}</span>}
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-5 text-muted-foreground">{m.text}</span>
                </span>
                <ChevronRight className="relative h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden />
              </button>
            ))
          )}
        </div>
      ) : (
        <Loaded
          step={step}
          workspaceId={workspaceId}
          type={type}
          props={props}
          onCreated={() => {
            created.current = true;
          }}
          onClose={onClose}
          onOpenMember={openMember}
          onStep={setStep}
        />
      )}
    </Sheet>
  );
}

function Loaded({
  step,
  workspaceId,
  type,
  props,
  onCreated,
  onClose,
  onOpenMember,
  onStep,
}: {
  step: 'create' | 'existing' | 'bulk';
  workspaceId: string;
  type?: AccountType;
  props: AddPersonModalProps;
  onCreated: () => void;
  onClose: () => void;
  onOpenMember: (id: string) => void;
  onStep: (s: Step) => void;
}) {
  const { data, error } = usePeopleOptions(workspaceId);
  if (error) return <div className="p-6"><Notice>{error}</Notice></div>;
  if (!data)
    return (
      <div className="space-y-3 p-6" aria-busy="true" aria-label="Loading">
        {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-14 rounded-xl" />)}
      </div>
    );
  return step === 'bulk' ? (
    <BulkAccountsForm
      workspaceId={workspaceId}
      options={data}
      defaultType={type}
      defaultDepartmentId={props.defaultDepartmentId}
      defaultProjectIds={props.defaultProjectIds}
      onCreated={onCreated}
      onClose={onClose}
    />
  ) : (
    <CreateAccountForm
      workspaceId={workspaceId}
      options={data}
      mode={step}
      defaults={{
        accountType: type,
        departmentId: props.defaultDepartmentId,
        projectIds: props.defaultProjectIds,
        clientId: props.defaultClientId,
      }}
      onCreated={onCreated}
      onClose={onClose}
      onOpenMember={onOpenMember}
      onSwitchMode={onStep}
    />
  );
}
