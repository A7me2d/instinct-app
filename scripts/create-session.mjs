// Signs in to your Telegram account once and prints the values the Vercel API needs.
// Run it on your own computer: npm run telegram:session
// Never commit or share what it prints: the session gives full access to your Telegram account.
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const require = createRequire(import.meta.url);
const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { LogLevel } = require('telegram/extensions/Logger');

const BOT_USERNAME = 'instinct_telegram_bot';

const rl = createInterface({ input: stdin, output: stdout });
const ask = async (question) => (await rl.question(question)).trim();

console.log('Get your API ID and API hash from https://my.telegram.org → API development tools.\n');
const apiId = Number(await ask('API ID: '));
const apiHash = await ask('API hash: ');

if (!Number.isInteger(apiId) || !apiHash) {
  console.error('API ID must be a number and API hash must not be empty.');
  process.exit(1);
}

const client = new TelegramClient(new StringSession(''), apiId, apiHash, { connectionRetries: 3 });
client.setLogLevel(LogLevel.ERROR);

await client.start({
  phoneNumber: () => ask('Phone number (with country code, e.g. +20...): '),
  phoneCode: () => ask('Login code Telegram sent you: '),
  password: () => ask('Two-step verification password (empty if none): '),
  onError: (error) => console.error(error.message),
});

const bot = await client.getEntity(BOT_USERNAME);
const session = client.session.save();

console.log('\nSigned in. Add these as Environment Variables in Vercel (Project → Settings):\n');
console.log(`TG_API_ID=${apiId}`);
console.log(`TG_API_HASH=${apiHash}`);
console.log(`TG_BOT_ID=${bot.id.toString()}`);
console.log(`TG_BOT_ACCESS_HASH=${bot.accessHash.toString()}`);
console.log(`TG_SESSION=${session}`);
console.log(
  '\nKeep TG_SESSION secret. To revoke it: Telegram → Settings → Devices → end this session.',
);

rl.close();
await client.destroy();
process.exit(0);
