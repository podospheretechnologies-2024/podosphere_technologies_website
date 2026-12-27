export interface Ga4Contacts {
  /** `generate_lead` events: forms that were sent. */
  formLeads: number;
  whatsappClicks: number;
  phoneClicks: number;
}

/** Leads and contact clicks among the events. Sites name their click events themselves, so by pattern. */
export function contactEvents(events: readonly { name: string; count: number }[]): Ga4Contacts {
  // "PhoneClick" and "phone-click" read like "phone_click".
  const plain = (name: string) =>
    name
      .replace(/([a-z])([A-Z])/g, '$1_$2')
      .replace(/[\s-]+/g, '_')
      .toLowerCase();
  const sum = (match: (name: string) => boolean) =>
    events.filter((event) => match(plain(event.name))).reduce((n, event) => n + event.count, 0);
  const seen = /view|impression|show/;
  // A "call to action" button or a booked call is not a tap on the phone number.
  const isPhone = (raw: string) => {
    const name = raw.replace(/call_to_action/g, '');
    if (/schedul/.test(name)) return false;
    if (/(^|_)(phone|tel)(_|$)/.test(name)) return true;
    return (
      /(^|_)call(_|$)/.test(name) &&
      !/book|request|calendar|demo|video|discovery|consult/.test(name)
    );
  };
  return {
    formLeads: sum((name) => name === 'generate_lead'),
    whatsappClicks: sum((name) => /whats_?app|(^|_)wa(_|$)/.test(name) && !seen.test(name)),
    phoneClicks: sum((name) => isPhone(name) && !/whats_?app/.test(name) && !seen.test(name)),
  };
}
