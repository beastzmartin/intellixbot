import { redirect } from 'next/navigation';

/** Code entry is now a step of the sign-in page; old links keep working. */
export default function VerifyOtpPage() {
  redirect('/login');
}
