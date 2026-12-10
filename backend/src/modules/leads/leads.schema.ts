import { Type } from '@sinclair/typebox';
import { CaptchaToken, Email, Envelope, Honeypot, Nullable, Phone, ShortText, Url, StringEnum } from '../../common/schemas/common.js';

/** Who is registering interest. Edit freely; the frontend reads this list from GET /leads/options. */
export const INTEREST_CATEGORIES = ['Student', 'Founder / Startup', 'Investor', 'Mentor / Expert', 'Professional', 'Faculty / Academia', 'Government', 'Media', 'Other'] as const;

export const InterestBody = Type.Object(
  {
    fullName: ShortText(120, 2),
    email: Email,
    phone: Type.Optional(Phone),
    category: StringEnum(INTEREST_CATEGORIES),
    organisation: Type.Optional(ShortText(200)),
    city: Type.Optional(ShortText(100)),
    state: Type.Optional(ShortText(100)),
    message: Type.Optional(ShortText(2000)),
    consent: Type.Literal(true, { description: 'Agreed to be contacted about SWISF 2027' }),
    nickname: Honeypot,
    captchaToken: CaptchaToken,
  },
  { additionalProperties: false },
);

export const SchoolBody = Type.Object(
  {
    schoolName: ShortText(200, 2),
    board: Type.Optional(ShortText(100)),
    address: Type.Optional(ShortText(500)),
    city: ShortText(100),
    state: ShortText(100),
    contactName: ShortText(120, 2),
    contactRole: Type.Optional(ShortText(100)),
    email: Email,
    phone: Phone,
    expectedStudents: Type.Optional(Type.Integer({ minimum: 1, maximum: 10000 })),
    gradeRange: Type.Optional(ShortText(50)),
    message: Type.Optional(ShortText(2000)),
    nickname: Honeypot,
    captchaToken: CaptchaToken,
  },
  { additionalProperties: false },
);

export const SponsorshipBody = Type.Object(
  {
    organisation: ShortText(200, 2),
    contactName: ShortText(120, 2),
    email: Email,
    phone: Type.Optional(Phone),
    website: Type.Optional(Url),
    tierId: Type.Optional(Type.String({ format: 'uuid' })),
    budgetRange: Type.Optional(ShortText(100)),
    message: Type.Optional(ShortText(3000)),
    nickname: Honeypot,
    captchaToken: CaptchaToken,
  },
  { additionalProperties: false },
);

export const ContactBody = Type.Object(
  {
    name: ShortText(120, 2),
    email: Email,
    subject: ShortText(200, 2),
    message: ShortText(5000, 5),
    nickname: Honeypot,
    captchaToken: CaptchaToken,
  },
  { additionalProperties: false },
);

export const LeadReceipt = Envelope(Type.Object({ referenceNumber: Nullable(Type.String()) }));

export const LEAD_KINDS = ['interest', 'schools', 'sponsorship', 'contact'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];
export const LeadStatusSchema = StringEnum(['NEW', 'CONTACTED', 'CONFIRMED', 'DECLINED', 'SPAM']);
