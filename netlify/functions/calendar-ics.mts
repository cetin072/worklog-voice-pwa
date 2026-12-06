import type { Config } from '@netlify/functions';
import { createCalendarFeedHandler } from '../shared/calendar/ics-feed.mjs';

export default createCalendarFeedHandler({ env: (name: string) => Netlify.env.get(name) });
export const config: Config = { path: '/api/calendar.ics' };
