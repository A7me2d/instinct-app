# InstinctApp

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 22.1.8.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.

## Attachments

Photos and files are uploaded to Telegram in 512 KB parts (`/api/upload`), then sent with
`/api/send`, so anything up to Telegram's 2 GB limit fits under Vercel's 4.5 MB request limit.
Attachments are shown through `/api/media`: whole for photos and files up to 4 MB, in 1 MB
chunks for anything bigger.

## Push notifications

Optional. They need four things in Vercel (see `.env.example`):

1. **VAPID keys**: run `npx web-push generate-vapid-keys` once and set `VAPID_PUBLIC_KEY` and
   `VAPID_PRIVATE_KEY` (and `VAPID_SUBJECT`, e.g. `mailto:you@example.com`).
2. **Storage**: add *Upstash for Redis* from the Vercel Marketplace to the project; it sets
   `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Only people who turn notifications on are stored,
   with their Telegram session encrypted by `AUTH_SECRET`; logging out or turning them off deletes it.
3. **`CRON_SECRET`**: a random string of 16+ characters.
4. **A scheduler** that calls `GET https://<your-app>/api/push/check` every minute with the
   header `Authorization: Bearer <CRON_SECRET>`. On Vercel Pro, add a cron to `vercel.json`
   (`{"crons":[{"path":"/api/push/check","schedule":"* * * * *"}]}`), which sends that header by
   itself. On Hobby, Vercel cron runs at most daily, so use a free service such as cron-job.org.

On iPhone/iPad (iOS 16.4+), notifications work only in the app added to the Home Screen: open
the site in Safari, Share → Add to Home Screen, open Instinct from there and tap the bell.

## Voice

- **Dictation**: the mic button (shown while the message box is empty) records speech and puts the
  text in the box to check before sending.
- **Calls**: the phone button starts a voice call. The app listens, sends what you said to Instinct
  as a normal message, reads the reply aloud and listens again, turn after turn. You can mute,
  stop Instinct mid-sentence or hang up.
- **Instinct calls you**: when Instinct writes on its own (more than 3 minutes after your last
  message, e.g. a reminder) the app rings with an incoming-call screen. When the app is closed, the
  push notification says Instinct is calling and opens that screen. It can be turned off on the
  call screen.

Set `VOICE_API_KEY` (see `.env.example`) for server speech-to-text and text-to-speech; without it
the app falls back to the browser's speech recognition and the phone's voice.
