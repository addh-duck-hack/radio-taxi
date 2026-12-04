/**
 * Número al que se le responde a un wa_id.
 *
 * WhatsApp reporta los celulares de México como 521 + 10 dígitos (con el "1" que se quitó de la
 * marcación en 2019), pero al enviar espera 52 + 10 dígitos: si se responde al 521… Meta lo
 * rechaza (error 131030 con números de prueba). Argentina tiene el mismo caso con 549.
 */
export function toSendableNumber(waId: string): string {
  const digits = waId.replace(/\D/g, '');
  if (/^521\d{10}$/.test(digits)) return '52' + digits.slice(3);
  if (/^549\d{10}$/.test(digits)) return '54' + digits.slice(3);
  return digits;
}

/** 10 dígitos nacionales de un número mexicano (para mostrar o buscar), o el número tal cual. */
export function nationalNumber(waId: string): string {
  const digits = toSendableNumber(waId);
  return /^52\d{10}$/.test(digits) ? digits.slice(2) : digits;
}
