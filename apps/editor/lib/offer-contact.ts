/**
 * Contact channel («способ связи») vocabulary for offers — shared between the
 * client form (radio chips), the offers API schema, and the server renderers
 * (staff table, KP PDF, spec CSV). Pure data, safe on both client and server.
 */

export const CONTACT_CHANNELS = ['call', 'whatsapp', 'telegram', 'email'] as const

export type ContactChannel = (typeof CONTACT_CHANNELS)[number]

export const CONTACT_CHANNEL_LABELS_RU: Record<ContactChannel, string> = {
  call: 'Позвонить',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  email: 'Email',
}

export function isContactChannel(value: unknown): value is ContactChannel {
  return typeof value === 'string' && (CONTACT_CHANNELS as readonly string[]).includes(value)
}
