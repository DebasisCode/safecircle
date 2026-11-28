# SafeCircle: Family/Group Real-Time Location & Safety App

Minor project, B.Tech IT, ADGIPS (GGSIPU).
Live demo: https://safecircle-delta.vercel.app
Stack: **React + TypeScript + Supabase (Auth, PostgreSQL, Realtime) + Leaflet.js + Geolocation API + Battery Status API**

## Features (mapped to the synopsis objectives)

| Synopsis objective | Where it is implemented |
|---|---|
| Secure client-server architecture, trusted group sharing | Supabase Auth + Row Level Security (`supabase/schema.sql`). Private circles joined by invite code |
| Interactive map with live locations, status and safe zones | `src/components/MapView.tsx` (Leaflet): markers with battery, last-seen time, zone and SOS state |
| Geofencing with entry and exit detection | `src/lib/geo.ts` (haversine + state comparison) and the SQL trigger `evaluate_location_update` |
| SOS alert with latest location | SOS button with a 5-second cancellable countdown, then an alert record, a red banner, a pulsing marker, a sound, a browser notification and Google Maps directions |
| Low-battery notification | Alert fires when the battery crosses below 20% (no repeats) |
| Real-time sync | Supabase Realtime `postgres_changes`. In demo mode, BroadcastChannel between tabs |
| Privacy | "Sharing" toggle to pause location, Leave circle, RLS so only co-members can read data |

## Run it (2 commands)

```powershell
npm install
```
```powershell
npm run dev
```
Open **http://localhost:5173**.

Without a `.env` file the app runs in **Offline demo mode**. Everything works, and data is stored in the browser and synced live between tabs. This is the safest mode for the exam because it needs no internet except for the map tiles.

Other scripts: `npm test` (7 unit tests for the geofence and battery logic), `npm run test:db` (18 checks of the Supabase schema, security rules and trigger in an embedded Postgres), `npm run build` (type-check and production build).

## Exam demo script (about 3 minutes)

1. **Tab 1 (Parent):** Create account -> create circle "Family" -> note the **invite code** in the top bar.
2. **Tab 2:** open a **new window** and type `http://localhost:5173` (don't use "Duplicate tab", because that copies the login). Each tab is its own logged-in user -> create the "Child" account -> **Join** with the invite code. Put the two windows side by side.
3. In both windows click **Simulate**, then click on the map to place each person. The other window updates instantly.
4. Parent: **Safe zones -> Add safe zone** -> click the map -> name it "School" -> set the radius -> Save.
5. Child: click inside the green circle. Both windows show **"Child entered School"**. Click outside it to get **"Child left School"**.
6. Child: drag the **Battery** slider below 20%. The parent gets a **Low battery** alert.
7. Child: press **SOS** -> wait for the 5-second countdown (or press *Send now*). The parent sees a flashing red banner, the marker pulses red, and a beep plays. Parent: **Locate**, **Directions**, **Mark safe**.
8. Open the **Alerts** tab to show the stored event log.
9. Click **Real GPS** to show real geolocation (the browser asks for permission).

Tip: click **Enable notifications** first to get desktop pop-ups as well.

## Switching to Supabase cloud mode (optional, real multi-device)

1. Create a free project at https://supabase.com.
2. **SQL Editor** -> paste all of `supabase/schema.sql` -> **Run**.
3. **Authentication -> Providers -> Email**: turn **off** "Confirm email" (for the demo).
4. Copy `.env.example` to `.env` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (Project Settings -> API).
5. Restart `npm run dev`. The badge now says **Connected to Supabase cloud**.

Note: phones only allow GPS on **HTTPS** pages (or localhost). To test on a real phone, deploy the built `dist/` to an HTTPS host such as Vercel or Netlify, with the same env vars.

## Project structure

```
src/
  types.ts                 Data models (User, Group, Location, Geofence, Alert)
  lib/geo.ts               Safety logic: haversine, geofence transitions, low-battery rule
  backend/Backend.ts       Backend interface
  backend/supabaseBackend.ts  Supabase Auth + DB + Realtime implementation
  backend/localBackend.ts     Offline demo implementation (localStorage + BroadcastChannel)
  hooks/useLocationTracker.ts Geolocation + Battery API capture, throttled uploads, simulation
  components/              AuthScreen, GroupScreen, Dashboard, MapView, shared ui (icons: lucide-react)
supabase/schema.sql        Tables, RLS policies, RPCs, geofence/battery trigger, realtime
tests/geo.test.ts          Unit tests for the safety logic
tests/schema.test.mjs      Database tests: schema, RLS security rules, trigger (embedded Postgres)
```

## Maps

The map uses Leaflet.js with OpenStreetMap data, styled with the free CARTO basemaps (Voyager in light mode, Dark Matter in dark mode). None of these needs an API key or account. Only an internet connection is needed to load the map tiles.

The interface follows the device's light or dark theme automatically and works on phones: the map stays on top and the panel below works as a bottom sheet (tap the handle to expand it).

## Database design

`profiles`, `groups`, `group_members`, `locations` (latest per user), `geofences`, `geofence_states` (last inside/outside state per zone and user), `alerts` (sos / enter / exit / low_battery).
Each location upsert fires the `evaluate_location_update` trigger. The trigger compares the new position with every zone in the user's groups, writes enter and exit alerts only when the state changes, and checks the battery threshold.
