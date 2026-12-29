// Server entry: bring the shop's data down from Supabase first, then start the app on it.
import 'dotenv/config';
import { cloudPull } from './cloud.js';

await cloudPull();
await import('./app.js');
