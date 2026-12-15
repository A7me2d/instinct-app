import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { Chat } from './components/chat/chat';
import { Login } from './components/login/login';
import { AuthService } from './services/auth.service';

@Component({
  selector: 'app-root',
  imports: [Chat, Login],
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements OnInit {
  protected readonly auth = inject(AuthService);

  ngOnInit(): void {
    void this.auth.check();
  }
}
