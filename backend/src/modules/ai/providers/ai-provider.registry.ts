import { Injectable } from '@nestjs/common';
import { AiException } from '../core/ai-errors';
import type {
  AiCapability,
  AiSpeechTransport,
  AiTranscriptionTransport,
  AiTranslationTransport,
  AiTransport,
  AiTransportProvider,
} from '../core/ai-provider';
import { GroqClient } from '../groq/groq.client';
import { OpenRouterClient, OpenRouterTransport } from '../openrouter/openrouter.client';

/**
 * Resolves the transport for a server-authorised route. The engine never calls a provider client directly for
 * chat; it asks the registry for the transport of the candidate's provider and checks the capability first.
 */
@Injectable()
export class AiProviderRegistry {
  private readonly transports: Record<AiTransportProvider, AiTransport>;
  private readonly openRouterTransport: OpenRouterTransport;

  constructor(
    readonly openRouter: OpenRouterClient,
    readonly groq: GroqClient,
  ) {
    this.openRouterTransport = new OpenRouterTransport(openRouter);
    this.transports = { OPENROUTER: this.openRouterTransport, GROQ: groq };
  }

  get(provider: AiTransportProvider): AiTransport {
    const t = this.transports[provider];
    if (!t) throw new AiException('AI_NOT_CONFIGURED', `Unknown AI provider ${provider}.`);
    return t;
  }

  supports(provider: AiTransportProvider, capability: AiCapability): boolean {
    return Boolean(this.transports[provider]?.capabilities.has(capability));
  }

  private refuse(provider: AiTransportProvider, what: string): never {
    throw new AiException('AI_MODEL_UNAVAILABLE', `${provider} does not offer ${what}.`);
  }

  transcriber(provider: AiTransportProvider): AiTranscriptionTransport {
    if (provider === 'OPENROUTER') return this.openRouterTransport;
    if (provider === 'GROQ') return this.groq;
    return this.refuse(provider, 'transcription');
  }

  translator(provider: AiTransportProvider): AiTranslationTransport {
    if (provider === 'GROQ') return this.groq;
    return this.refuse(provider, 'audio translation');
  }

  speaker(provider: AiTransportProvider): AiSpeechTransport {
    if (provider === 'GROQ') return this.groq;
    return this.refuse(provider, 'speech synthesis');
  }
}
