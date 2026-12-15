export type LoginStep = 'phone' | 'code' | 'password';

/** Error keys the login endpoints answer with; `'error'` stands for anything unexpected. */
export type LoginErrorKey =
  | 'wrong_access_code'
  | 'invalid_phone'
  | 'telegram_error'
  | 'not_configured'
  | 'no_pending_login'
  | 'invalid_code'
  | 'code_expired'
  | 'not_registered'
  | 'wrong_password'
  | 'error';

export type LoginFailure =
  { ok: false; error: LoginErrorKey } | { ok: false; error: 'rate_limited'; retryAfter: number };

/** What the server wants next; `'done'` means the user is now logged in. */
export type LoginSuccess<Next extends string> = { ok: true; next: Next };

export type StartLoginResult = LoginSuccess<'code'> | LoginFailure;
export type SubmitCodeResult = LoginSuccess<'password' | 'done'> | LoginFailure;
export type SubmitPasswordResult = LoginSuccess<'done'> | LoginFailure;
