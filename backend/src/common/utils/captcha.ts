import { AppError } from '../errors/app-error.js';

export interface CaptchaVerifier {
  verify(token: string | undefined, ip: string): Promise<void>;
}

/** Cloudflare Turnstile. With no secret configured the check is skipped. */
export class TurnstileVerifier implements CaptchaVerifier {
  constructor(private readonly secret: string) {}

  async verify(token: string | undefined, ip: string) {
    if (!this.secret) return;
    if (!token) throw AppError.badRequest('Please complete the captcha', [{ field: 'captchaToken', message: 'Required' }]);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: this.secret, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean };
    if (!json.success) throw AppError.badRequest('Captcha check failed, please try again', [{ field: 'captchaToken', message: 'Invalid' }]);
  }
}
