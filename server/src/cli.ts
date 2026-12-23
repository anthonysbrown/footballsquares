import { migrate, pool } from './db.ts';
import { seed } from './seed.ts';

const command = process.argv[2];
if (command !== 'migrate' && command !== 'seed') throw new Error('Usage: cli.ts migrate|seed');
await migrate();
if (command === 'seed') await seed();
await pool.end();
