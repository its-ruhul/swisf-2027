/**
 * Two tiny server-rendered pages so email links work without adding pages to
 * the static website: email verification result and the password-reset form.
 * No JavaScript (the CSP forbids inline scripts); the form posts urlencoded.
 */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function page(title: string, body: string, siteUrl: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} | SWISF 2027</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#FAF6EE;color:#0E1A3D;font-family:Georgia,serif}
main{width:min(420px,92vw);background:#fff;border:1px solid #E7DCC8;border-radius:16px;padding:32px;box-shadow:0 10px 30px rgba(14,26,61,.08)}
.brand{letter-spacing:6px;color:#C9A24A;font-size:14px;text-align:center}h1{font-size:24px;margin:8px 0 16px;text-align:center}
p{font-family:Arial,sans-serif;color:#4A5068;line-height:1.6}label{display:block;font-family:Arial,sans-serif;font-size:14px;margin:16px 0 6px}
input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #E7DCC8;border-radius:10px;font-size:16px}
input:focus{outline:2px solid #C9A24A}button,a.btn{display:block;width:100%;margin-top:20px;padding:12px;border:0;border-radius:999px;background:#E07B39;color:#fff;font-size:16px;font-weight:bold;text-align:center;text-decoration:none;cursor:pointer}
.err{color:#B5122B}</style></head><body><main><div class="brand">SUNRAY · SWISF 2027</div>${body}
<a class="btn" href="${esc(siteUrl)}">Back to the website</a></main></body></html>`;
}

export const verifyResultPage = (ok: boolean, siteUrl: string) =>
  page(
    ok ? 'Email verified' : 'Link expired',
    ok
      ? '<h1>Email verified</h1><p>Thank you. Your email address is confirmed and your SWISF 2027 account is ready.</p>'
      : '<h1>Link expired</h1><p class="err">This verification link is invalid or has expired. Log in and request a new one.</p>',
    siteUrl,
  );

export const resetFormPage = (token: string, siteUrl: string, error?: string) =>
  page(
    'Reset password',
    `<h1>Choose a new password</h1>${error ? `<p class="err">${esc(error)}</p>` : ''}
<form method="post" action="reset-password/form">
<input type="hidden" name="token" value="${esc(token)}">
<label for="pw">New password</label><input id="pw" name="password" type="password" minlength="8" maxlength="128" required autocomplete="new-password">
<p style="font-size:13px">At least 8 characters, with a letter and a number.</p>
<label for="pw2">Repeat new password</label><input id="pw2" name="confirm" type="password" minlength="8" maxlength="128" required autocomplete="new-password">
<button type="submit">Save new password</button></form>`,
    siteUrl,
  );

export const resetDonePage = (siteUrl: string) =>
  page('Password changed', '<h1>Password changed</h1><p>Your password has been updated and every device has been signed out. You can now log in with the new password.</p>', siteUrl);
