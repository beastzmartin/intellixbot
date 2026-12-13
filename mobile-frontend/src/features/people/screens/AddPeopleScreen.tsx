/**
 * Repo unit 16 — add people: one person (identity check → account or
 * invitation → optional system share of the issued link), several people
 * (bulk entry with a server dry run first), or a CSV file (picker or paste,
 * previewed locally, then imported online).
 *
 * Nothing here is queued offline: provisioning and credential writes need the
 * server's answer.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useRef, useState} from 'react';
import {ScrollView, Share, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {ChipGroup as Chips} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField as Field} from '../../../design/components/TextField';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {getFilePicker} from '../../../infrastructure/files/filePicker';
import {generateUuidV4} from '../../../infrastructure/offline/outboxQueue';
import type {DirectoryStackParamList} from '../../../navigation/types';
import {isEmail} from '../../auth/accountFlows/logic';
import {PhoneInput, type PhoneInputValue} from '../../auth/components/PhoneInput';
import {loadAssignableRoles} from '../../invitations/api';
import {useScope} from '../../workspaces';
import {bulkAccounts, checkIdentity, createAccount, importInvitationsCsv, loadPresets, type NewAccountInput} from '../api';
import {afterMemberChange} from '../hooks';
import {parseBulkEntry, parseCsv, peopleError, toCsv, type EntryRow} from '../logic';
import type {BulkAccountsResult, IdentityCheck} from '../schemas';

type Props = NativeStackScreenProps<DirectoryStackParamList, 'AddPeople'>;
type Mode = 'one' | 'several' | 'csv';

export function AddPeopleScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const canAdd = useCapability('people.add') === 'allowed';
  const canImport = useCapability('people.import') === 'allowed';
  const [mode, setMode] = useState<Mode>('one');
  if (!canAdd) {
    return <ScreenState kind="denied" message="Adding people needs the invitation permission." />;
  }
  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.body} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled">
      <Segmented
        options={[{value: 'one', label: 'One person'}, {value: 'several', label: 'Several'}, ...(canImport ? [{value: 'csv' as const, label: 'CSV file'}] : [])]}
        value={mode}
        onChange={setMode}
      />
      {mode === 'one' && <OnePerson onOpenPerson={(memberId, name) => navigation.replace('PersonDetail', {workspaceId: scope.workspaceId, memberId, name})} />}
      {mode === 'several' && <SeveralPeople />}
      {mode === 'csv' && canImport && <CsvImport />}
    </ScrollView>
  );
}

// ------------------------------------------------------------ one person

function OnePerson({onOpenPerson}: {onOpenPerson: (memberId: string, name: string) => void}): React.JSX.Element {
  const scope = useScope();
  const presets = useScopedQuery({scope, key: ['people-presets'], enabled: true, load: useCallback((s: AbortSignal) => loadPresets(scope, s), [scope])});
  const [kind, setKind] = useState<'phone' | 'email'>('phone');
  const [phone, setPhone] = useState<PhoneInputValue>({nationalNumber: '', e164: null, isValid: false, countryCode: 'IN'});
  const [email, setEmail] = useState('');
  const [identity, setIdentity] = useState<IdentityCheck | null>(null);
  const [name, setName] = useState('');
  const [designation, setDesignation] = useState('');
  const [preset, setPreset] = useState<string>('EMPLOYEE');
  const [delivery, setDelivery] = useState<'WHATSAPP' | 'EMAIL' | 'LINK'>('WHATSAPP');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneOutcome, setDoneOutcome] = useState<{message: string; memberId: string | null; fullName: string} | null>(null);
  // One idempotency key per filled-in form: a retried tap never creates two accounts.
  const idempotencyKey = useRef(generateUuidV4());

  const contact = kind === 'phone' ? phone.e164 : isEmail(email) ? email.trim() : null;
  const allowedPresets = (presets.data ?? []).filter(p => p.allowed && p.type !== 'EXTERNAL_CLIENT' && p.type !== 'CUSTOM');

  const check = async (): Promise<void> => {
    if (contact == null || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    setDoneOutcome(null);
    const r = await checkIdentity(scope, kind === 'phone' ? {phoneNumber: contact} : {email: contact});
    setBusy(false);
    if (!r.stillCurrent) {
      return;
    }
    if (!r.result.ok) {
      setError(r.result.isNetworkError ? 'You are offline. Adding people needs a connection.' : peopleError(r.result.problem.code, r.result.problem.detail ?? undefined));
      return;
    }
    setIdentity(r.result.data);
    setDelivery(kind === 'phone' ? 'WHATSAPP' : 'EMAIL');
    idempotencyKey.current = generateUuidV4();
  };

  const create = async (): Promise<void> => {
    if (contact == null || busy || name.trim().length < 2) {
      setError(name.trim().length < 2 ? 'Enter their full name.' : null);
      return;
    }
    const p = allowedPresets.find(x => x.type === preset);
    const input: NewAccountInput = {
      accountType: (p?.type ?? 'EMPLOYEE') as NewAccountInput['accountType'],
      fullName: name,
      designation,
      activationMethod: delivery,
      idempotencyKey: idempotencyKey.current,
      ...(kind === 'phone' ? {phoneNumber: contact} : {email: contact}),
      ...(p?.roleId != null ? {roleId: p.roleId} : {}),
    };
    setBusy(true);
    setError(null);
    const r = await createAccount(scope, input);
    setBusy(false);
    if (!r.stillCurrent) {
      return;
    }
    if (!r.result.ok) {
      setError(r.result.isNetworkError ? 'Not confirmed: the connection dropped. Check People before trying again.' : peopleError(r.result.problem.code, r.result.problem.detail ?? undefined));
      return;
    }
    const res = r.result.data;
    afterMemberChange(scope, null);
    const message =
      res.outcome === 'ADDED'
        ? `${res.fullName} was added to the workspace.`
        : res.outcome === 'EXISTING_USER_INVITED'
          ? `${res.fullName} already has an account and was invited. They accept from their app.`
          : res.outcome === 'ALREADY_PROCESSED'
            ? 'This was already submitted. Nothing new was created.'
            : delivery === 'LINK'
              ? `${res.fullName}’s account is ready. Share the activation link with them.`
              : `${res.fullName}’s account is ready. The activation was sent${res.delivery?.status != null ? ` (${res.delivery.status.toLowerCase()})` : ''}.`;
    const warnings = res.warnings.length > 0 ? `\n\n${res.warnings.join('\n')}` : '';
    if (delivery === 'LINK' && res.activationUrl != null) {
      // System share only on this explicit choice; the link is never displayed or stored.
      await Share.share({message: `Activate your account: ${res.activationUrl}`});
    }
    setDoneOutcome({message: message + warnings, memberId: res.memberId ?? null, fullName: res.fullName});
  };

  return (
    <View style={styles.stack}>
      <Chips label="Contact" options={[{value: 'phone', label: 'Mobile'}, {value: 'email', label: 'Email'}]} value={kind} onChange={k => {setKind(k); setIdentity(null);}} />
      {kind === 'phone' ? (
        <PhoneInput value={phone} onChangeValue={v => {setPhone(v); setIdentity(null);}} disabled={busy} />
      ) : (
        <Field label="Email" value={email} onChangeText={t => {setEmail(t); setIdentity(null);}} keyboardType="email-address" autoCapitalize="none" />
      )}
      {identity == null && <Button label="Check" loading={busy} disabled={contact == null} onPress={() => void check()} />}

      {identity?.result === 'ALREADY_MEMBER' && identity.memberId != null && (
        <>
          <Text variant="bodyMd">This person is already a member{identity.status != null ? ` (${identity.status.toLowerCase()})` : ''}.</Text>
          <Button label="Open their profile" variant="secondary" onPress={() => onOpenPerson(identity.memberId as string, 'Member')} />
        </>
      )}
      {identity?.result === 'ALREADY_PENDING' && identity.memberId != null && (
        <>
          <Text variant="bodyMd">An account for this contact is already waiting for activation.</Text>
          <Button label="Open it to resend" variant="secondary" onPress={() => onOpenPerson(identity.memberId as string, 'Pending account')} />
        </>
      )}
      {(identity?.result === 'AVAILABLE' || identity?.result === 'EXISTING_ACCOUNT') && (
        <>
          <Text variant="bodySm" color="secondary">
            {identity.result === 'EXISTING_ACCOUNT' ? 'This contact already has an account. They’ll get an invitation to join.' : 'No account uses this contact. A new account is created for them to activate.'}
          </Text>
          <Field label="Full name" value={name} onChangeText={setName} autoComplete="off" />
          <Field label="Designation (optional)" value={designation} onChangeText={setDesignation} />
          {allowedPresets.length > 0 ? (
            <Chips label="Access" options={allowedPresets.map(p => ({value: p.type, label: p.label}))} value={preset} onChange={setPreset} />
          ) : presets.status === 'loading' ? (
            <SkeletonList rows={2} leading="none" label="Loading access types" />
          ) : (
            <Text variant="bodySm" color="muted">
              No access types you can grant.
            </Text>
          )}
          {allowedPresets.find(p => p.type === preset) != null && (
            <Text variant="caption" color="muted">
              {allowedPresets.find(p => p.type === preset)?.description}
            </Text>
          )}
          {identity.result === 'AVAILABLE' && (
            <Chips
              label="Send the activation"
              options={[...(kind === 'phone' ? [{value: 'WHATSAPP' as const, label: 'On WhatsApp'}] : [{value: 'EMAIL' as const, label: 'By email'}]), {value: 'LINK' as const, label: 'I’ll share the link'}]}
              value={delivery}
              onChange={setDelivery}
            />
          )}
          <Button label={identity.result === 'EXISTING_ACCOUNT' ? 'Invite' : 'Create account'} loading={busy} disabled={busy || allowedPresets.length === 0} onPress={() => void create()} />
        </>
      )}
      {doneOutcome != null && (
        <View style={styles.stack}>
          <Text variant="bodySm" color="success" accessibilityLiveRegion="polite">
            {doneOutcome.message}
          </Text>
          {doneOutcome.memberId != null && (
            <Button
              label={`Open ${doneOutcome.fullName}’s profile`}
              variant="secondary"
              onPress={() => onOpenPerson(doneOutcome.memberId as string, doneOutcome.fullName)}
            />
          )}
        </View>
      )}
      {error != null && (
        <Text variant="bodySm" color="danger" accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  );
}

// ------------------------------------------------------------ several people

function SeveralPeople(): React.JSX.Element {
  const scope = useScope();
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<BulkAccountsResult | null>(null);
  const [rows, setRows] = useState<EntryRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneSummary, setDoneSummary] = useState<string | null>(null);
  const batchKey = useRef(generateUuidV4());

  const parsed = parseBulkEntry(text);
  const valid = parsed.rows.filter(r => r.error == null);

  const run = async (dryRun: boolean): Promise<void> => {
    if (busy || valid.length === 0) {
      return;
    }
    setBusy(true);
    setError(null);
    if (dryRun) {
      setDoneSummary(null);
    }
    const r = await bulkAccounts(scope, valid, 'EMPLOYEE', dryRun, batchKey.current);
    setBusy(false);
    if (!r.stillCurrent) {
      return;
    }
    if (!r.result.ok) {
      setError(r.result.isNetworkError ? 'You are offline.' : peopleError(r.result.problem.code, r.result.problem.detail ?? undefined));
      return;
    }
    setRows(valid);
    setPreview(r.result.data);
    if (!dryRun) {
      afterMemberChange(scope, null);
      batchKey.current = generateUuidV4();
      setDoneSummary(`${r.result.data.created ?? 0} created, ${r.result.data.skipped ?? 0} skipped, ${r.result.data.failed ?? 0} failed. Activations go out on each person’s contact.`);
    }
  };

  return (
    <View style={styles.stack}>
      <Field
        label="One person per line: name, email or mobile"
        value={text}
        onChangeText={t => {setText(t); setPreview(null); setDoneSummary(null);}}
        multiline
        autoCapitalize="words"
        hint="Example: Asha Rao, +919800000000"
      />
      {parsed.rows.filter(r => r.error != null).map(r => (
        <Text key={`e${r.line}`} variant="caption" color="danger">
          Line {r.line}: {r.error}
        </Text>
      ))}
      {parsed.tooMany && (
        <Text variant="caption" color="warning">
          Only the first 100 lines are used.
        </Text>
      )}
      {preview == null || !preview.dryRun ? (
        <Button label={`Check ${valid.length} ${valid.length === 1 ? 'person' : 'people'}`} variant="secondary" loading={busy} disabled={valid.length === 0} onPress={() => void run(true)} />
      ) : (
        <>
          <Text variant="labelSm">
            Check: {preview.ready ?? 0} ready, {preview.skipped ?? 0} skipped, {preview.failed ?? 0} with problems{preview.availableSeats != null ? ` · ${preview.availableSeats} seats free` : ''}
          </Text>
          {preview.rows.map(r => (
            <ListRow key={r.index} title={r.fullName ?? rows[r.index]?.fullName ?? `Row ${r.index + 1}`} subtitle={r.message ?? null} meta={r.status.toLowerCase().replace(/_/g, ' ')} />
          ))}
          <Button label="Create accounts" loading={busy} disabled={(preview.ready ?? 0) === 0} onPress={() => void run(false)} />
        </>
      )}
      {doneSummary != null && (
        <Text variant="bodySm" color="success" accessibilityLiveRegion="polite">
          {doneSummary}
        </Text>
      )}
      {error != null && (
        <Text variant="bodySm" color="danger" accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  );
}

// ------------------------------------------------------------ CSV

function CsvImport(): React.JSX.Element {
  const scope = useScope();
  const roles = useScopedQuery({scope, key: ['roles'], enabled: true, load: useCallback((s: AbortSignal) => loadAssignableRoles(scope, s), [scope])});
  const [csv, setCsv] = useState('');
  const [roleId, setRoleId] = useState<string | null>(null);
  const [deliver, setDeliver] = useState<'yes' | 'no'>('yes');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const picker = getFilePicker();
  const parsed = csv.trim() === '' ? null : parseCsv(csv);
  const valid = parsed?.ok === true ? parsed.rows.filter(r => r.error == null) : [];

  const pick = async (): Promise<void> => {
    setFileError(null);
    const file = await picker.pickFile().catch(() => null);
    if (file == null) {
      return;
    }
    if (file.sizeBytes > 512 * 1024) {
      setFileError('Choose a CSV under 512 KB.');
      return;
    }
    try {
      const text = await (await fetch(file.uri)).text();
      setCsv(text);
    } catch {
      setFileError('Couldn’t read the file. Paste the CSV text instead.');
    }
  };

  const importNow = async (): Promise<void> => {
    if (busy || valid.length === 0) {
      return;
    }
    setBusy(true);
    setFileError(null);
    const r = await importInvitationsCsv(scope, toCsv(valid), roleId, deliver === 'yes');
    setBusy(false);
    if (!r.stillCurrent) {
      return;
    }
    if (!r.result.ok) {
      setResult(r.result.isNetworkError ? 'You are offline. Nothing was imported.' : peopleError(r.result.problem.code, r.result.problem.detail ?? undefined));
      return;
    }
    afterMemberChange(scope, null);
    const failures = r.result.data.results.filter(x => !x.success);
    setResult(`${r.result.data.succeeded} invited, ${r.result.data.failed} failed.${failures.length > 0 ? `\n${failures.map(f => `Row ${f.index + 1}: ${f.error ?? 'failed'}`).join('\n')}` : ''}`);
  };

  return (
    <View style={styles.stack}>
      <Text variant="bodySm" color="secondary">
        Columns: name, email or phone (with country code), optional role, department, designation. Each person gets an invitation.
      </Text>
      <Button label={picker.isAvailable() ? 'Choose CSV file' : 'Choose CSV file (not in this build)'} variant="secondary" disabled={!picker.isAvailable()} onPress={() => void pick()} />
      {fileError != null && (
        <Text variant="bodySm" color="danger" accessibilityRole="alert">
          {fileError}
        </Text>
      )}
      <Field label="Or paste CSV" value={csv} onChangeText={t => {setCsv(t); setResult(null);}} multiline autoCapitalize="none" />
      {parsed?.ok === false && (
        <Text variant="bodySm" color="danger">
          {parsed.message}
        </Text>
      )}
      {parsed?.ok === true &&
        parsed.rows.filter(r => r.error != null).map(r => (
          <Text key={r.line} variant="caption" color="danger">
            Line {r.line}: {r.error}
          </Text>
        ))}
      {roles.data != null && <Chips label="Role when the file has none" options={roles.data.filter(r => r.key !== 'OWNER').map(r => ({value: r.id, label: r.name}))} value={roleId} onChange={setRoleId} />}
      <Chips label="Send invitations now" options={[{value: 'yes', label: 'Yes'}, {value: 'no', label: 'No, I’ll resend later'}]} value={deliver} onChange={setDeliver} />
      <Button label={`Import ${valid.length} ${valid.length === 1 ? 'person' : 'people'}`} loading={busy} disabled={valid.length === 0} onPress={() => void importNow()} />
      {result != null && (
        <Text variant="bodySm" accessibilityLiveRegion="polite">
          {result}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    padding: spacing.base,
    gap: spacing.md,
    paddingBottom: spacing['3xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  stack: {gap: spacing.md},
});
