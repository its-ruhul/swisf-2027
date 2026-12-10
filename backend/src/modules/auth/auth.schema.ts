import { Type } from '@sinclair/typebox';
import { DateOut, Email, Envelope, Phone, ShortText } from '../../common/schemas/common.js';

export const Password = Type.String({
  minLength: 8,
  maxLength: 128,
  description: 'At least 8 characters, with a letter and a number',
  pattern: '^(?=.*[A-Za-z])(?=.*[0-9]).+$',
});

export const PublicUser = Type.Object(
  {
    id: Type.String(),
    fullName: Type.String(),
    email: Type.String(),
    phone: Type.Union([Type.String(), Type.Null()]),
    role: Type.String(),
    institution: Type.Union([Type.String(), Type.Null()]),
    department: Type.Union([Type.String(), Type.Null()]),
    isEmailVerified: Type.Boolean(),
    createdAt: DateOut,
  },
  { $id: 'PublicUser' },
);

export const RegisterBody = Type.Object(
  {
    fullName: ShortText(120, 2),
    email: Email,
    password: Password,
    phone: Type.Optional(Phone),
    institution: Type.Optional(ShortText(200)),
    department: Type.Optional(ShortText(120)),
  },
  { additionalProperties: false },
);

export const LoginBody = Type.Object({ email: Email, password: Type.String({ minLength: 1, maxLength: 128 }) }, { additionalProperties: false });

export const TokenBody = Type.Object({ token: Type.String({ minLength: 20, maxLength: 200 }) }, { additionalProperties: false });
export const TokenQuery = Type.Object({ token: Type.String({ minLength: 20, maxLength: 200 }) });

export const ForgotBody = Type.Object({ email: Email }, { additionalProperties: false });

export const ResetBody = Type.Object({ token: Type.String({ minLength: 20, maxLength: 200 }), password: Password }, { additionalProperties: false });

export const AuthResult = Envelope(
  Type.Object({
    user: Type.Ref(PublicUser),
    accessToken: Type.String(),
    expiresIn: Type.Integer({ description: 'Access-token lifetime in seconds' }),
  }),
);
export const UserResult = Envelope(Type.Ref(PublicUser));
