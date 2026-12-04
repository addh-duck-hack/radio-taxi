/** Payloads de ejemplo de la WhatsApp Cloud API. */

export function webhookBody(messages: unknown[], statuses: unknown[] = []) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA_ID',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '15556382864', phone_number_id: 'PHONE_ID' },
              contacts: [{ wa_id: '5215512345678', profile: { name: 'Cliente Prueba' } }],
              messages,
              statuses,
            },
          },
        ],
      },
    ],
  };
}

export const textMessage = (id: string, body: string, from = '5215512345678') => ({
  id,
  from,
  timestamp: '1764870000',
  type: 'text',
  text: { body },
});
