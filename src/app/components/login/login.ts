import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { LoginFailure, LoginStep } from '../../models/login.model';
import { AuthService } from '../../services/auth.service';

const MESSAGES: Record<Exclude<LoginFailure['error'], 'rate_limited'>, string> = {
  wrong_access_code: 'كود الدعوة غلط',
  invalid_phone: 'الرقم مش مظبوط، اكتبه بكود الدولة وعلامة +',
  telegram_error: 'تليجرام مش بيرد دلوقتي، جرّب بعد شوية',
  not_configured: 'إعدادات السيرفر ناقصة، كلّم صاحب التطبيق',
  no_pending_login: 'المحاولة انتهت، ابدأ من الأول',
  invalid_code: 'الكود غلط',
  code_expired: 'الكود انتهت صلاحيته، ابدأ من الأول',
  not_registered: 'الرقم ده مش مسجّل على تليجرام',
  wrong_password: 'الباسورد غلط',
  error: 'فيه مشكلة في الاتصال، جرّب تاني',
};

@Component({
  selector: 'app-login',
  templateUrl: './login.html',
  styleUrl: './login.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Login {
  private readonly auth = inject(AuthService);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  protected readonly accessCodeRequired = this.auth.accessCodeRequired;
  protected readonly step = signal<LoginStep>('phone');
  protected readonly phone = signal('');
  protected readonly accessCode = signal('');
  protected readonly code = signal('');
  protected readonly password = signal('');
  protected readonly showPassword = signal(false);
  protected readonly busy = signal(false);
  protected readonly failure = signal<LoginFailure | null>(null);

  protected readonly errorText = computed(() => {
    const failure = this.failure();
    if (!failure) {
      return null;
    }
    if (failure.error === 'rate_limited') {
      const seconds = Math.ceil(failure.retryAfter);
      const wait = seconds >= 60 ? `${Math.ceil(seconds / 60)} دقيقة` : `${seconds} ثانية`;
      return `حاولت كتير، استنى ${wait} وجرّب تاني`;
    }
    return MESSAGES[failure.error];
  });

  protected readonly canSubmit = computed(() => {
    switch (this.step()) {
      case 'phone':
        return !!this.phone().trim() && (!this.accessCodeRequired() || !!this.accessCode().trim());
      case 'code':
        return !!this.code().trim();
      case 'password':
        return !!this.password();
    }
  });

  constructor() {
    afterRenderEffect(() => {
      this.step();
      this.field()?.nativeElement.focus();
    });
  }

  protected onInput(target: { set(value: string): void }, event: Event): void {
    target.set((event.target as HTMLInputElement).value);
    this.failure.set(null);
  }

  protected togglePassword(): void {
    this.showPassword.update((shown) => !shown);
  }

  protected changeNumber(): void {
    this.goTo('phone');
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canSubmit() || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.failure.set(null);
    try {
      switch (this.step()) {
        case 'phone':
          await this.submitPhone();
          break;
        case 'code':
          await this.submitCode();
          break;
        case 'password':
          await this.submitPassword();
          break;
      }
    } finally {
      this.busy.set(false);
    }
  }

  private async submitPhone(): Promise<void> {
    const accessCode = this.accessCodeRequired() ? this.accessCode().trim() : undefined;
    const result = await this.auth.startLogin(this.phone().trim(), accessCode);
    if (result.ok) {
      this.goTo('code');
    } else {
      this.failure.set(result);
    }
  }

  private async submitCode(): Promise<void> {
    const result = await this.auth.submitCode(this.code().replace(/\s+/g, ''));
    if (!result.ok) {
      this.fail(result, ['code_expired', 'no_pending_login', 'not_registered']);
    } else if (result.next === 'password') {
      this.goTo('password');
    }
  }

  private async submitPassword(): Promise<void> {
    const result = await this.auth.submitPassword(this.password());
    if (!result.ok) {
      this.fail(result, ['no_pending_login']);
    }
  }

  /** Shows the error, and returns to the phone step when the pending login is unusable. */
  private fail(result: LoginFailure, restartOn: LoginFailure['error'][]): void {
    if (restartOn.includes(result.error)) {
      this.goTo('phone');
    }
    this.failure.set(result);
  }

  private goTo(step: LoginStep): void {
    this.code.set('');
    this.password.set('');
    this.showPassword.set(false);
    this.failure.set(null);
    this.step.set(step);
  }
}
