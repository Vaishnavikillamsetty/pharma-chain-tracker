// Usage: node --env-file-if-exists=.env add-person.js <name>
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { openStore } from './app.js';

const name = process.argv[2]?.trim();
if (!name) { console.error('Write the person\'s name: npm run add-person -- asha'); process.exit(1); }
const ask = createInterface({ input: process.stdin, output: process.stdout });
const password = await ask.question('Password, at least 10 characters (shown while you type): ');
ask.close();
if (password.length < 10) { console.error('That password is too short.'); process.exit(1); }
openStore(process.env.DB_PATH || fileURLToPath(new URL('./data/pharma.db', import.meta.url))).setPerson(name, password);
console.log(`${name} can sign in now.`);
