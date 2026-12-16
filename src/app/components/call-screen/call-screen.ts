import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { CallService } from '../../services/call.service';
import { formatDuration } from '../../utils/files.util';

const STATUS: Record<string, string> = {
  connecting: 'بيتصل…',
  listening: 'بسمعك…',
  transcribing: 'بفهم كلامك…',
  thinking: 'Instinct بيفكر…',
  speaking: 'Instinct بيتكلم',
};

/** Full-screen call with Instinct: ringing when Instinct calls, the conversation once answered. */
@Component({
  selector: 'app-call-screen',
  templateUrl: './call-screen.html',
  styleUrl: './call-screen.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CallScreen implements OnDestroy {
  protected readonly call = inject(CallService);

  private readonly now = signal(Date.now());
  private readonly clock = setInterval(() => this.now.set(Date.now()), 1000);

  protected readonly status = computed(() =>
    this.call.muted() && this.call.state() === 'listening' ? 'المايك مقفول' : STATUS[this.call.state()] ?? '',
  );
  protected readonly duration = computed(() =>
    formatDuration((this.now() - this.call.startedAt()) / 1000),
  );
  /** How far the rings around the avatar spread: the user's voice, or a steady pulse for Instinct's. */
  protected readonly ringScale = computed(() =>
    this.call.state() === 'listening' ? 1 + this.call.level() * 0.6 : 1,
  );

  ngOnDestroy(): void {
    clearInterval(this.clock);
  }
}
