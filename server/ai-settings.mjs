import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';

const settingsInput = z.object({
  provider: z.enum(['gemini', 'openai', 'kimi', 'openrouter']),
  model: z.string().trim().min(1).max(120),
  apiKey: z.string().trim().max(500).optional().default(''),
});

const endpoints = {
  openai: 'https://api.openai.com/v1',
  kimi: 'https://api.moonshot.ai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

function encryptionKey(value) {
  if (!value) throw Object.assign(new Error('Personal AI settings need server encryption. Set AI_SETTINGS_ENCRYPTION_KEY on the server.'), { status: 503 });
  const key = /^[a-f0-9]{64}$/i.test(value)
    ? Buffer.from(value, 'hex')
    : Buffer.from(value, 'base64');
  if (key.length !== 32) throw Object.assign(new Error('AI_SETTINGS_ENCRYPTION_KEY must contain 32 random bytes as 64 hex characters or base64.'), { status: 503 });
  return key;
}

export function validateAiSettings(value) {
  const settings = settingsInput.parse(value);
  settings.baseUrl = endpoints[settings.provider] || '';
  if (!settings.apiKey)
    throw Object.assign(new Error('Enter an API key for this provider.'), { status: 400 });
  return settings;
}

export function encryptAiSettings(settings, masterKey) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(masterKey), iv);
  const ciphertext = Buffer.concat([cipher.update(settings.apiKey, 'utf8'), cipher.final()]);
  return {
    provider: settings.provider,
    model: settings.model,
    key: { version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') },
  };
}

export function decryptAiSettings(settings, masterKey) {
  if (!settings) return null;
  const key = settings.key;
  if (key?.version !== 1) throw Error('Saved AI provider settings use an unsupported format. Reconnect the provider.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(masterKey), Buffer.from(key.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(key.tag, 'base64'));
  const apiKey = Buffer.concat([
    decipher.update(Buffer.from(key.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  return { provider: settings.provider, model: settings.model, baseUrl: endpoints[settings.provider] || '', apiKey };
}

export function publicAiSettings(settings) {
  return settings ? {
    provider: settings.provider,
    model: settings.model,
    keyConfigured: Boolean(settings.key?.ciphertext),
  } : { provider: null, model: '', keyConfigured: false };
}
