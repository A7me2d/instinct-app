import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  output,
  signal,
  viewChild,
} from '@angular/core';

const MAX_LENGTH = 4000;
/** About five lines of text. */
const MAX_INPUT_HEIGHT = 128;

@Component({
  selector: 'app-chat-composer',
  templateUrl: './chat-composer.html',
  styleUrl: './chat-composer.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatComposer {
  readonly submitted = output<string>();

  protected readonly draft = signal('');
  protected readonly maxLength = MAX_LENGTH;
  private readonly input = viewChild.required<ElementRef<HTMLTextAreaElement>>('input');

  protected onInput(event: Event): void {
    const textarea = event.target as HTMLTextAreaElement;
    this.draft.set(textarea.value);
    this.resize(textarea);
  }

  protected onKeydown(event: KeyboardEvent): void {
    // Enter sends on a hardware keyboard; Shift+Enter adds a line. The phone keyboard keeps Enter as a new line.
    const touch = matchMedia('(pointer: coarse)').matches;
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !touch) {
      event.preventDefault();
      this.send();
    }
  }

  protected send(): void {
    const text = this.draft();
    if (!text.trim()) {
      return;
    }
    this.submitted.emit(text);
    this.draft.set('');
    const textarea = this.input().nativeElement;
    textarea.value = '';
    this.resize(textarea);
    textarea.focus();
  }

  private resize(textarea: HTMLTextAreaElement): void {
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_INPUT_HEIGHT)}px`;
  }
}
