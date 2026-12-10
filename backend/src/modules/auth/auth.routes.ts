import type { FastifyPluginAsyncTypebox, TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors/app-error.js';
import { MessageOnly } from '../../common/schemas/common.js';
import { ok } from '../../common/utils/http.js';
import type { Session } from './auth.service.js';
import { AuthResult, ForgotBody, LoginBody, RegisterBody, ResetBody, TokenBody, TokenQuery, UserResult } from './auth.schema.js';
import { resetDonePage, resetFormPage, verifyResultPage } from './pages.js';

export const REFRESH_COOKIE = 'swisf_rt';
const COOKIE_PATH = '/api/v1/auth';

/**
 * Cookie-authenticated routes need this header. Browsers can't add custom
 * headers to cross-site form posts, and CORS blocks other origins from
 * sending it, so it doubles as CSRF protection.
 */
async function requireCsrfHeader(req: FastifyRequest) {
  if (req.headers['x-requested-with'] !== 'swisf') {
    throw AppError.forbidden('Missing X-Requested-With: swisf header');
  }
}

const authRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const { auth } = app.services;
  const env = app.env;
  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const client = (req: FastifyRequest) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

  const setRefreshCookie = (reply: FastifyReply, s: Session) =>
    reply.setCookie(REFRESH_COOKIE, s.refreshToken, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: env.COOKIE_SAMESITE,
      path: COOKIE_PATH,
      expires: s.refreshExpiresAt,
    });
  const clearRefreshCookie = (reply: FastifyReply) =>
    reply.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH, secure: env.COOKIE_SECURE, sameSite: env.COOKIE_SAMESITE, httpOnly: true });
  const sessionBody = (s: Session) => ({ user: s.user, accessToken: s.accessToken, expiresIn: env.JWT_ACCESS_TTL });

  app.post('/register', { ...strict, schema: { tags: ['Auth'], summary: 'Create an account', body: RegisterBody, response: { 201: AuthResult } } }, async (req, reply) => {
    const s = await auth.register(req.body, client(req));
    setRefreshCookie(reply, s);
    return reply.code(201).send(ok(sessionBody(s), 'Account created. Check your email to verify your address.'));
  });

  app.post('/login', { ...strict, schema: { tags: ['Auth'], summary: 'Log in with email and password', body: LoginBody, response: { 200: AuthResult } } }, async (req, reply) => {
    const s = await auth.login(req.body.email, req.body.password, client(req));
    setRefreshCookie(reply, s);
    return ok(sessionBody(s), 'Logged in');
  });

  app.post(
    '/refresh',
    {
      ...strict,
      preHandler: requireCsrfHeader,
      schema: {
        tags: ['Auth'],
        summary: 'Rotate the refresh-token cookie and get a new access token',
        description: 'Send with credentials (cookie) and the header `X-Requested-With: swisf`.',
        response: { 200: AuthResult },
      },
    },
    async (req, reply) => {
      try {
        const s = await auth.refresh(req.cookies[REFRESH_COOKIE], client(req));
        setRefreshCookie(reply, s);
        return ok(sessionBody(s), 'Token refreshed');
      } catch (e) {
        clearRefreshCookie(reply);
        throw e;
      }
    },
  );

  app.post('/logout', { preHandler: requireCsrfHeader, schema: { tags: ['Auth'], summary: 'Revoke the current refresh token', response: { 200: MessageOnly } } }, async (req, reply) => {
    await auth.logout(req.cookies[REFRESH_COOKIE]);
    clearRefreshCookie(reply);
    return ok(null, 'Logged out');
  });

  app.post('/verify-email', { ...strict, schema: { tags: ['Auth'], summary: 'Verify an email address with the emailed token', body: TokenBody, response: { 200: UserResult } } }, async (req) =>
    ok(await auth.verifyEmail(req.body.token), 'Email verified'),
  );

  app.get('/verify-email', { ...strict, schema: { tags: ['Auth'], summary: 'Email link target: verifies and shows a result page', querystring: TokenQuery } }, async (req, reply) => {
    const success = await auth.verifyEmail(req.query.token).then(
      () => true,
      () => false,
    );
    return reply.code(success ? 200 : 400).type('text/html; charset=utf-8').send(verifyResultPage(success, env.FRONTEND_URL));
  });

  app.post('/resend-verification', { ...strict, preHandler: app.authenticate, schema: { tags: ['Auth'], summary: 'Send the verification email again', security: [{ bearerAuth: [] }], response: { 200: MessageOnly } } }, async (req) => {
    await auth.resendVerification(req.auth!.id);
    return ok(null, 'Verification email sent');
  });

  app.post('/forgot-password', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } }, schema: { tags: ['Auth'], summary: 'Email a password-reset link', body: ForgotBody, response: { 200: MessageOnly } } }, async (req) => {
    await auth.forgotPassword(req.body.email);
    return ok(null, 'If an account exists for this email, a reset link has been sent.');
  });

  app.post('/reset-password', { ...strict, schema: { tags: ['Auth'], summary: 'Set a new password with the emailed token', body: ResetBody, response: { 200: MessageOnly } } }, async (req) => {
    await auth.resetPassword(req.body.token, req.body.password, client(req));
    return ok(null, 'Password updated. Please log in again.');
  });

  app.get('/reset-password', { schema: { tags: ['Auth'], summary: 'Email link target: password-reset form', querystring: TokenQuery } }, async (req, reply) =>
    reply.type('text/html; charset=utf-8').send(resetFormPage(req.query.token, env.FRONTEND_URL)),
  );

  // Urlencoded form post from the page above.
  app.register(async (instance) => {
    const form = instance.withTypeProvider<TypeBoxTypeProvider>();
    form.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 4096 }, (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    });
    form.post(
      '/reset-password/form',
      {
        ...strict,
        schema: {
          hide: true,
          body: Type.Object({ token: Type.String({ maxLength: 200 }), password: Type.String({ maxLength: 128 }), confirm: Type.String({ maxLength: 128 }) }),
        },
      },
      async (req, reply) => {
        const { token, password, confirm } = req.body;
        const html = (error: string) => reply.code(400).type('text/html; charset=utf-8').send(resetFormPage(token, env.FRONTEND_URL, error));
        if (password !== confirm) return html('The two passwords do not match.');
        if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return html('Use at least 8 characters, with a letter and a number.');
        try {
          await auth.resetPassword(token, password, client(req));
        } catch (e) {
          if (e instanceof AppError) return html(e.message);
          throw e;
        }
        return reply.type('text/html; charset=utf-8').send(resetDonePage(env.FRONTEND_URL));
      },
    );
  });

  app.get('/me', { preHandler: app.authenticate, schema: { tags: ['Auth'], summary: 'Current user', security: [{ bearerAuth: [] }], response: { 200: UserResult } } }, async (req) =>
    ok(await app.services.users.getProfile(req.auth!.id)),
  );
};

export default authRoutes;
