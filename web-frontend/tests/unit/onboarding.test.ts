import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkInvites, contactKind, dayFromNow, deliveryNote, friendlyError, greeting, imageError, inviteRoles, nameError, splitContacts, timezones,
} from '../../src/lib/onboarding/helpers.ts';
import { resolvePostLoginRoute } from '../../src/lib/auth/auth-helpers.ts';

const row = (contact: string) => ({ contact, role: 'EMPLOYEE' as const, department: '' });
const e164 = (p: string) => (p.startsWith('+') ? `+${p.replace(/\D/g, '')}` : `+91${p.replace(/\D/g, '')}`);

test('contacts: emails and numbers are told apart', () => {
  assert.equal(contactKind(' a@b.co '), 'EMAIL');
  assert.equal(contactKind('+91 98765 43210'), 'PHONE');
  assert.equal(contactKind('98765'), null);
  assert.equal(contactKind('a@b'), null);
  assert.equal(contactKind('bob'), null);
});

test('invitations: blank rows are ignored, bad and repeated ones are reported', () => {
  const r = checkInvites([row('A@b.co'), row(''), row('nope'), row('a@B.co'), row('9876543210'), row('+91 98765-43210')], e164);
  assert.equal(r.valid, false);
  assert.deepEqual(r.rows.map((x) => Boolean(x.error)), [false, false, true, true, false, true]);
  assert.deepEqual(r.filled, [0, 4]);
  assert.equal(checkInvites([row('')], e164).valid, true);
});

test('pasted lists split into people; a single number with spaces does not', () => {
  assert.deepEqual(splitContacts('a@x.com, b@x.com;c@x.com\n+91 98765 43210'), ['a@x.com', 'b@x.com', 'c@x.com', '+91 98765 43210']);
  assert.deepEqual(splitContacts('a@x.com b@x.com'), ['a@x.com', 'b@x.com']);
  assert.deepEqual(splitContacts('+91 98765 43210'), ['+91 98765 43210']);
});

test('only people who manage the workspace are offered the admin role', () => {
  assert.ok(inviteRoles(true).some((r) => r.value === 'ADMIN'));
  assert.ok(!inviteRoles(false).some((r) => r.value === 'ADMIN'));
});

test('names, images and dates are checked before anything is sent', () => {
  assert.equal(nameError('  ', 'a name', 10), 'Enter a name.');
  assert.ok(nameError('a', 'a name', 10));
  assert.ok(nameError('x'.repeat(11), 'a name', 10));
  assert.equal(nameError(' Acme ', 'a name', 10), null);
  assert.ok(imageError({ type: 'image/svg+xml', size: 10 }));
  assert.ok(imageError({ type: 'image/png', size: 6 * 1024 * 1024 }));
  assert.equal(imageError({ type: 'image/png', size: 10 }), null);
  assert.equal(dayFromNow(1, new Date(2026, 11, 31)), '2027-01-01');
});

test('greeting uses the first name and the time of day', () => {
  assert.equal(greeting('Priya Sharma', 9), 'Good morning, Priya');
  assert.equal(greeting('', 20), 'Good evening');
  assert.equal(greeting(null, 2), 'Welcome');
});

test('delivery: an unsent invitation asks for the link to be shared', () => {
  assert.deepEqual(deliveryNote({ deliveryStatus: 'SENT', deliveryChannels: 'LINK,WHATSAPP' }), { sent: true, text: 'Sent by WhatsApp' });
  assert.equal(deliveryNote({ deliveryStatus: 'FAILED', deliveryChannels: 'LINK,EMAIL' }).sent, false);
});

test('errors never show technical text for server faults', () => {
  assert.match(friendlyError({ code: 'NETWORK_ERROR', message: 'Failed to fetch' }), /offline/);
  assert.match(friendlyError({ status: 500, code: 'X', message: 'prisma exploded' }), /our side/);
  assert.equal(friendlyError({ status: 409, code: 'WORKSPACE_NAME_EXISTS', message: 'You already have it.' }), 'You already have it.');
});

test('timezones keep the current value and never repeat it', () => {
  const z = timezones('Asia/Kolkata');
  assert.equal(z[0], 'Asia/Kolkata');
  assert.equal(new Set(z).size, z.length);
});

test('after sign-in, unfinished onboarding comes before everything but invitations', () => {
  assert.equal(resolvePostLoginRoute(null, { onboardingRequired: true, redirect: '/projects' }), '/onboarding');
  assert.equal(resolvePostLoginRoute(null, { onboardingRequired: true, redirect: '/invitations/accept?token=x' }), '/invitations/accept?token=x');
  assert.equal(resolvePostLoginRoute(null, { onboardingRequired: false }), '/dashboard');
});
