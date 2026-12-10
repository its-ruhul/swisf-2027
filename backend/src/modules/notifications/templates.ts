/**
 * Transactional email templates. Inline styles only (email clients ignore <style>).
 * Colours follow the site: navy #0E1A3D, cream #FAF6EE, saffron #E07B39, gold #C9A24A.
 */
export type Rendered = { subject: string; html: string; text: string };

export type Brand = {
  siteUrl: string;
  contactEmail: string;
  contactPhone: string;
};

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const fmtDate = (d: Date | string | null | undefined) =>
  d
    ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(d)) +
      ' IST'
    : 'To be announced';

export const formatInr = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);

type Row = [label: string, value: string | number | null | undefined];

function layout(brand: Brand, opts: { title: string; greeting: string; paragraphs: string[]; rows?: Row[]; cta?: { label: string; url: string }; notes?: string[] }): {
  html: string;
  text: string;
} {
  const rows = (opts.rows ?? []).filter(([, v]) => v !== null && v !== undefined && v !== '');
  const html = `<!doctype html><html><body style="margin:0;background:#FAF6EE;font-family:Georgia,'Times New Roman',serif;color:#0E1A3D">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FAF6EE;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #E7DCC8;border-radius:12px;overflow:hidden">
<tr><td style="background:#0E1A3D;padding:24px 32px;text-align:center">
<div style="font-size:26px;letter-spacing:6px;color:#E6CF94">SUNRAY</div>
<div style="font-size:12px;letter-spacing:2px;color:#FAF6EE;text-transform:uppercase;margin-top:4px">World Innovation Summit &amp; Festival 2027 · Shillong</div>
</td></tr>
<tr><td style="height:4px;background:#E07B39"></td></tr>
<tr><td style="padding:32px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#4A5068">
<h1 style="font-family:Georgia,serif;font-size:22px;color:#0E1A3D;margin:0 0 16px">${esc(opts.title)}</h1>
<p style="margin:0 0 12px">${esc(opts.greeting)}</p>
${opts.paragraphs.map((p) => `<p style="margin:0 0 12px">${esc(p)}</p>`).join('')}
${
  rows.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:16px 0;border-collapse:collapse">${rows
        .map(
          ([k, v]) =>
            `<tr><td style="padding:8px 12px;border:1px solid #E7DCC8;background:#F4EDE0;color:#0E1A3D;width:40%">${esc(k)}</td><td style="padding:8px 12px;border:1px solid #E7DCC8">${esc(v)}</td></tr>`,
        )
        .join('')}</table>`
    : ''
}
${
  opts.cta
    ? `<p style="margin:24px 0;text-align:center"><a href="${esc(opts.cta.url)}" style="display:inline-block;background:#E07B39;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:999px;font-weight:bold">${esc(opts.cta.label)}</a></p><p style="font-size:12px;color:#4A5068;word-break:break-all">If the button doesn't work, copy this link into your browser: ${esc(opts.cta.url)}</p>`
    : ''
}
${opts.notes?.length ? `<div style="margin-top:16px;padding:12px 16px;border-left:3px solid #C9A24A;background:#FAF6EE">${opts.notes.map((n) => `<p style="margin:4px 0;font-size:13px">${esc(n)}</p>`).join('')}</div>` : ''}
<p style="margin:24px 0 0">Warm regards,<br>SWISF 2027 Organising Committee<br>E-Cell, NIT Meghalaya</p>
</td></tr>
<tr><td style="background:#0A1230;padding:16px 32px;font-family:Arial,sans-serif;font-size:12px;color:#E6CF94;text-align:center">
${esc(brand.contactEmail)} · ${esc(brand.contactPhone)} · <a href="${esc(brand.siteUrl)}" style="color:#E6CF94">${esc(brand.siteUrl.replace(/^https?:\/\//, ''))}</a>
</td></tr></table></td></tr></table></body></html>`;

  const text = [
    'SUNRAY – World Innovation Summit & Festival 2027, Shillong',
    '',
    opts.title,
    '',
    opts.greeting,
    '',
    ...opts.paragraphs.flatMap((p) => [p, '']),
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(opts.cta ? ['', `${opts.cta.label}: ${opts.cta.url}`] : []),
    ...(opts.notes?.length ? ['', ...opts.notes] : []),
    '',
    'Warm regards,',
    'SWISF 2027 Organising Committee, E-Cell, NIT Meghalaya',
    `${brand.contactEmail} · ${brand.contactPhone} · ${brand.siteUrl}`,
  ].join('\n');
  return { html, text };
}

type ItemInfo = { title: string; startDate?: Date | null; endDate?: Date | null; venue?: string | null };

export const templates = {
  verifyEmail: (b: Brand, p: { name: string; url: string }): Rendered => ({
    subject: 'Verify your email for SWISF 2027',
    ...layout(b, {
      title: 'Confirm your email address',
      greeting: `Hello ${p.name},`,
      paragraphs: ['Please confirm your email address to finish setting up your SWISF 2027 account.'],
      cta: { label: 'Verify email', url: p.url },
      notes: ['This link expires in 24 hours. If you did not create an account, you can ignore this email.'],
    }),
  }),

  welcome: (b: Brand, p: { name: string }): Rendered => ({
    subject: 'Welcome to SWISF 2027',
    ...layout(b, {
      title: 'Welcome to SWISF 2027',
      greeting: `Hello ${p.name},`,
      paragraphs: [
        'Your account is ready. You will be able to register for SWISF 2027 events and workshops as soon as registrations open.',
        'Join us where India’s sun rises first.',
      ],
      cta: { label: 'Visit the website', url: b.siteUrl },
    }),
  }),

  passwordReset: (b: Brand, p: { name: string; url: string }): Rendered => ({
    subject: 'Reset your SWISF 2027 password',
    ...layout(b, {
      title: 'Reset your password',
      greeting: `Hello ${p.name},`,
      paragraphs: ['We received a request to reset your password. Use the button below to choose a new one.'],
      cta: { label: 'Reset password', url: p.url },
      notes: ['This link expires in 1 hour and can be used once. If you did not ask for this, ignore this email; your password will not change.'],
    }),
  }),

  registrationConfirmed: (b: Brand, p: { name: string; registrationNumber: string; item: ItemInfo; kind: 'Event' | 'Workshop'; teamName?: string | null; teamCode?: string | null; amount?: number }): Rendered => ({
    subject: `Registration confirmed: ${p.item.title} (${p.registrationNumber})`,
    ...layout(b, {
      title: 'Your registration is confirmed',
      greeting: `Hello ${p.name},`,
      paragraphs: [`You are registered for ${p.item.title} at SWISF 2027.`],
      rows: [
        ['Registration number', p.registrationNumber],
        [p.kind, p.item.title],
        ['Starts', fmtDate(p.item.startDate)],
        ['Ends', p.item.endDate ? fmtDate(p.item.endDate) : null],
        ['Venue', p.item.venue ?? 'To be announced'],
        ['Team', p.teamName],
        ['Team code', p.teamCode],
        ['Amount paid', p.amount ? formatInr(p.amount) : null],
      ],
      notes: ['Please keep your registration number handy and carry a valid photo ID to the venue.'],
    }),
  }),

  paymentReceived: (b: Brand, p: { name: string; registrationNumber: string; itemTitle: string; amount: number; paymentId: string }): Rendered => ({
    subject: `Payment received: ${p.itemTitle} (${p.registrationNumber})`,
    ...layout(b, {
      title: 'Payment received',
      greeting: `Hello ${p.name},`,
      paragraphs: ['We have received your payment. Thank you!'],
      rows: [
        ['Registration number', p.registrationNumber],
        ['For', p.itemTitle],
        ['Amount', formatInr(p.amount)],
        ['Payment ID', p.paymentId],
      ],
    }),
  }),

  registrationCancelled: (b: Brand, p: { name: string; registrationNumber: string; itemTitle: string; reason?: string }): Rendered => ({
    subject: `Registration cancelled: ${p.itemTitle} (${p.registrationNumber})`,
    ...layout(b, {
      title: 'Your registration was cancelled',
      greeting: `Hello ${p.name},`,
      paragraphs: [`Your registration ${p.registrationNumber} for ${p.itemTitle} has been cancelled.`, ...(p.reason ? [p.reason] : [])],
      notes: ['If you think this is a mistake, reply to this email or contact the organisers.'],
    }),
  }),

  reminder: (b: Brand, p: { name: string; registrationNumber: string; item: ItemInfo; kind: 'Event' | 'Workshop'; message?: string }): Rendered => ({
    subject: `Reminder: ${p.item.title} at SWISF 2027`,
    ...layout(b, {
      title: `${p.kind} reminder`,
      greeting: `Hello ${p.name},`,
      paragraphs: [`This is a reminder that ${p.item.title} is coming up.`, ...(p.message ? [p.message] : [])],
      rows: [
        ['Registration number', p.registrationNumber],
        ['Starts', fmtDate(p.item.startDate)],
        ['Venue', p.item.venue ?? 'To be announced'],
      ],
      notes: ['Please arrive 30 minutes early with your registration number and a photo ID.'],
    }),
  }),

  certificateAvailable: (b: Brand, p: { name: string; itemTitle: string; certificateNumber: string; url: string; verifyUrl: string }): Rendered => ({
    subject: `Your SWISF 2027 certificate: ${p.itemTitle}`,
    ...layout(b, {
      title: 'Your certificate is ready',
      greeting: `Hello ${p.name},`,
      paragraphs: [`Thank you for taking part in ${p.itemTitle}. Your certificate is ready to download.`],
      rows: [['Certificate number', p.certificateNumber]],
      cta: { label: 'Download certificate', url: p.url },
      notes: [`Anyone can check that it is genuine at ${p.verifyUrl}`],
    }),
  }),

  leadAcknowledgement: (b: Brand, p: { name: string; kind: string; referenceNumber: string }): Rendered => ({
    subject: `We received your ${p.kind} (${p.referenceNumber})`,
    ...layout(b, {
      title: 'Thank you for reaching out',
      greeting: `Hello ${p.name},`,
      paragraphs: [`We have received your ${p.kind} for SWISF 2027. The organising team will get back to you soon.`],
      rows: [['Reference', p.referenceNumber]],
    }),
  }),

  organiserAlert: (b: Brand, p: { kind: string; referenceNumber: string; fields: Row[] }): Rendered => ({
    subject: `[SWISF 2027] New ${p.kind}: ${p.referenceNumber}`,
    ...layout(b, {
      title: `New ${p.kind}`,
      greeting: 'Hello team,',
      paragraphs: ['A new submission arrived through the website.'],
      rows: [['Reference', p.referenceNumber], ...p.fields],
    }),
  }),
};
