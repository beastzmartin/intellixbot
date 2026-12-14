export interface IntellixWhatsAppTemplateRequest {
  messaging_product: 'whatsapp';
  recipient_type: 'individual';
  to: string;
  type: 'template';
  template: {
    language: {
      policy: 'deterministic';
      code: string;
    };
    name: string;
    components: Array<{
      type: 'body' | 'button';
      sub_type?: 'url';
      index?: '0';
      parameters: Array<{
        type: 'text';
        text: string;
      }>;
    }>;
  };
}

export interface IntellixWhatsAppTextRequest {
  messaging_product: 'whatsapp';
  recipient_type: 'individual';
  to: string;
  type: 'text';
  text: {
    preview_url: boolean;
    body: string;
  };
}

export interface IntellixSendTextOptions {
  correlationId?: string;
  previewUrl?: boolean;
  maxLength?: number;
  /** Sending number. Default: the configured platform sender. */
  phoneNumberId?: string;
}

export type IntellixSubmissionStatus = 'ACCEPTED' | 'REJECTED' | 'UNKNOWN' | 'CONFIGURATION_ERROR';

export interface IntellixSendResult {
  success: boolean;
  status: IntellixSubmissionStatus;
  providerMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
}
