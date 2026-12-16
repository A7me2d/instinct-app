import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { MediaService } from '../../services/media.service';
import { MediaView } from '../message-media/message-media';

/** Full-screen photo or video, with save and close. */
@Component({
  selector: 'app-media-viewer',
  templateUrl: './media-viewer.html',
  styleUrl: './media-viewer.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit()' },
})
export class MediaViewer {
  private readonly media = inject(MediaService);

  readonly view = input.required<MediaView>();
  readonly closed = output<void>();
  private readonly closeButton = viewChild<ElementRef<HTMLButtonElement>>('close');

  constructor() {
    afterNextRender(() => this.closeButton()?.nativeElement.focus());
  }

  protected save(): void {
    void this.media.save(this.view().message).catch(() => undefined);
  }
}
