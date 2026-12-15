import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-login',
  templateUrl: './login.html',
  styleUrl: './login.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Login {
  private readonly auth = inject(AuthService);

  protected readonly password = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<'wrong' | 'error' | null>(null);

  protected onInput(event: Event): void {
    this.password.set((event.target as HTMLInputElement).value);
    this.error.set(null);
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.password() || this.busy()) {
      return;
    }
    this.busy.set(true);
    const result = await this.auth.login(this.password());
    this.busy.set(false);
    if (result !== 'ok') {
      this.error.set(result);
    }
  }
}
