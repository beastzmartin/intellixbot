/**
 * Request addresses for logs. The platform WhatsApp webhook carries its secret in the path (IntellixAPI can send it
 * no other way), so that segment is masked; everything else is returned unchanged.
 */
export function safeLogUrl(url: string | undefined): string {
  return String(url ?? '').replace(/(\/webhooks\/whatsapp\/platform\/)[^/?#]+/gi, '$1[key]');
}
