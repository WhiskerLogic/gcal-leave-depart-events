# Google Calendar Travel Time Auto-Blocker

A Google Apps Script that automatically adds drive-time events before and after your calendar events. It uses the Google Directions API to estimate real travel times with traffic, so your calendar actually reflects when you need to leave and when you'll be back. Cleans up after itself if events change or get deleted.

## What It Does

- Scans your calendar for events that have a physical location
- Creates a **"🚗 Prep/Leave to …"** event before, covering your prep time + drive
- Creates a **"🚙 Leave from …"** event after, covering your drive home + buffer
- Uses real-time traffic estimates via Google Directions API
- Automatically updates or removes travel events when the original event changes or gets deleted
- Supports multiple calendars

## Setup

### 1. Create the Script

1. Go to [script.google.com](https://script.google.com) and click **New project**
2. Delete the placeholder code and paste in the full script
3. Name the project whatever you want (e.g. "Travel Time Blocker")

### 2. Get a Google Maps API Key

1. Go to the [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project (or use an existing one)
3. Enable the **Directions API** under APIs & Services
4. Go to **Credentials** → **Create Credentials** → **API Key**
5. Copy the key

### 3. Configure the Script

At the top of the script, fill in these values:

| Variable | What to put |
|---|---|
| `DEFAULT_START_ADDRESS` | Your home address (or wherever you're usually driving from) |
| `MAPS_API_KEY` | Your Google Maps API key from step 2 |
| `calendarIds` | An array of calendar IDs you want to process (see below) |

**Finding your calendar IDs:**
- For your main calendar, it's just your Gmail address (e.g. `you@gmail.com`)
- For other calendars: Google Calendar → Settings → click the calendar → scroll to **Integrate calendar** → copy the **Calendar ID**

### 4. Optional Tweaks

These defaults work well out of the box, but you can adjust them:

| Variable | Default | Description |
|---|---|---|
| `DAYS_AHEAD` | `30` | How far ahead to scan for events |
| `MAX_EVENT_HOURS` | `8` | Ignore events longer than this (filters out all-day-style events) |
| `PREP_MINUTES` | `10` | Buffer time before you start driving |
| `EARLY_ARRIVAL_MINUTES` | `10` | How early you want to arrive |
| `POST_EVENT_BUFFER_MINUTES` | `10` | Buffer time after the return drive |
| `TRAVEL_TIME_MULTIPLIER` | `1.1` | Multiplier on estimated drive time (1.1 = 10% padding) |
| `BACKUP_TRAVEL_MINUTES` | `60` | Fallback travel time if the API can't find a route |

### 5. Set Up a Trigger

The script needs to run on a schedule to pick up new/changed events.

1. In the Apps Script editor, click the **clock icon** (Triggers) in the left sidebar
2. Click **Add Trigger**
3. Set it up as:
   - Function: `processAllCalendars`
   - Event source: **Time-driven**
   - Type: **Minutes timer** (every 15 or 30 minutes works well)
4. Save — it'll ask for calendar permissions on first run

## Events That Get Skipped

The script will skip events that:
- Don't have a location
- Have a URL as the location (virtual meetings)
- Are longer than `MAX_EVENT_HOURS`
- Already are travel-time events (prefixed with 🚗 or 🚙)

## Resetting

If you need a clean slate (e.g. after changing config), run the `startFresh()` function for each calendar index:

```js
startFresh(0); // resets first calendar
startFresh(1); // resets second calendar
```

This deletes all generated travel events and clears the stored mappings.

## Notes

- The Google Directions API has usage costs — check the [pricing page](https://developers.google.com/maps/documentation/directions/usage-and-billing). For personal use with a few events, you'll likely stay in the free tier.
- The script uses `LockService` to prevent overlapping runs from causing duplicates.
- Travel events automatically match the color of the original event.
