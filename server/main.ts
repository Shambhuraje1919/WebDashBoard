// Server entry: bring the shop's data down from Supabase first, then start the app on it.
import 'dotenv/config';
// Shop dates are Indian dates: Render runs on UTC, where 00:00-05:30 IST is still yesterday.
process.env.TZ = process.env.SHOP_TZ || 'Asia/Kolkata';
import { cloudPull } from './cloud.js';

await cloudPull();
await import('./app.js');
