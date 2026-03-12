const DEFAULT_START_ADDRESS = '123 Main Street City, State 12345';
const MAPS_API_KEY = '';

const calendarIds = [
  "example_email@gmail.com",
  "abcabcabcabcabc@group.calendar.google.com"
];

const DAYS_AHEAD = 30;
const MAX_EVENT_HOURS = 8;
const PREP_MINUTES = 10;
const EARLY_ARRIVAL_MINUTES = 10;
const POST_EVENT_BUFFER_MINUTES = 10;
const TRAVEL_TIME_MULTIPLIER = 1.1;
const BACKUP_TRAVEL_MINUTES = 60;
const PREP_PREFIX = "🚗 Prep/Leave to ";
const LEAVE_PREFIX = "🚙 Leave from ";

// ── Triggered entry points (one per calendar) ──────────────────────────

function processAllCalendars() {
  for (let i = 0; i < calendarIds.length; i++) {
    processCalendar(i);
  }
}

function processCalendar(index) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    Logger.log("Could not acquire lock — skipping this run");
    return;
  }

  try {
    const calendar = CalendarApp.getCalendarById(calendarIds[index]);
    if (!calendar) {
      Logger.log("⚠️ Calendar not accessible at index " + index + ": " + calendarIds[index]);
      return;
    }
    Logger.log("Processing: " + calendar.getName());

    const now = new Date();
    const lookBack = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    const lookAhead = new Date(now.getTime() + DAYS_AHEAD * 86400000);
    const events = calendar.getEvents(lookBack, lookAhead);

    const mappings = loadMappings(index);
    const activeKeys = new Set();

    for (const event of events) {
      if (!qualifiesForTravelTime(event)) continue;
      const key = makeEventKey(event);
      activeKeys.add(key);
      if (event.getStartTime() > now) {
        processMainEvent(event, calendar, mappings, key, index);
      }
    }

    cleanupOrphans(calendar, mappings, activeKeys);
    cleanupUntrackedDuplicates(calendar, events, mappings);
    saveMappings(index, mappings);
    Logger.log("Done: " + calendar.getName());
  } finally {
    lock.releaseLock();
  }
}

// ── Event key & qualification ──────────────────────────────────────────

function makeEventKey(event) {
  return event.getId() + "|" + event.getStartTime().toISOString();
}

function qualifiesForTravelTime(event) {
  const title = event.getTitle();
  if (title.startsWith(PREP_PREFIX) || title.startsWith(LEAVE_PREFIX)) return false;

  const loc = event.getLocation();
  if (!loc || loc.includes("Kawainui") || loc.includes("https")) return false;

  const hours = (event.getEndTime() - event.getStartTime()) / 3600000;
  return hours <= MAX_EVENT_HOURS;
}

// ── Core processing ────────────────────────────────────────────────────

function processMainEvent(event, calendar, mappings, key, calendarIndex) {
  const location = event.getLocation();
  const start = event.getStartTime();
  const end = event.getEndTime();
  const existing = mappings[key];

  if (existing
    && existing.location === location
    && existing.start === start.getTime()
    && existing.end === end.getTime()
    && safeGetEvent(calendar, existing.prepId)
    && safeGetEvent(calendar, existing.leaveId)) {
    return;
  }

  const travelTo = getTravelTime(DEFAULT_START_ADDRESS, location, start) || BACKUP_TRAVEL_MINUTES;
  const travelFrom = getTravelTime(location, DEFAULT_START_ADDRESS, end) || BACKUP_TRAVEL_MINUTES;

  const prepStart = new Date(start.getTime() - (PREP_MINUTES + travelTo + EARLY_ARRIVAL_MINUTES) * 60000);
  const leaveEnd = new Date(end.getTime() + (travelFrom + POST_EVENT_BUFFER_MINUTES) * 60000);

  const prepTitle = PREP_PREFIX + event.getTitle();
  const leaveTitle = LEAVE_PREFIX + event.getTitle();

  let prepId = existing?.prepId;
  let leaveId = existing?.leaveId;

  // Prep event
  let prepEvent = safeGetEvent(calendar, prepId);
  if (prepEvent) {
    prepEvent.setTitle(prepTitle);
    prepEvent.setTime(prepStart, start);
    copyColor(event, prepEvent);
  } else {
    prepEvent = calendar.createEvent(prepTitle, prepStart, start);
    prepId = prepEvent.getId();
    copyColor(event, prepEvent);
  }

  // Leave event
  let leaveEvent = safeGetEvent(calendar, leaveId);
  if (leaveEvent) {
    leaveEvent.setTitle(leaveTitle);
    leaveEvent.setTime(end, leaveEnd);
    copyColor(event, leaveEvent);
  } else {
    leaveEvent = calendar.createEvent(leaveTitle, end, leaveEnd);
    leaveId = leaveEvent.getId();
    copyColor(event, leaveEvent);
  }

  mappings[key] = { prepId, leaveId, location, start: start.getTime(), end: end.getTime() };
  saveMappings(calendarIndex, mappings);
}

// ── Helpers ─────────────────────────────────────────────────────────────

function safeGetEvent(calendar, eventId) {
  if (!eventId) return null;
  try {
    const ev = calendar.getEventById(eventId);
    if (ev) ev.getTitle();
    return ev;
  } catch (e) { return null; }
}

function copyColor(source, target) {
  try { const c = source.getColor(); if (c) target.setColor(c); } catch (e) { }
}

// ── Cleanup ─────────────────────────────────────────────────────────────

function cleanupOrphans(calendar, mappings, activeKeys) {
  const toDelete = [];

  for (const key of Object.keys(mappings)) {
    if (activeKeys.has(key)) continue;

    const m = mappings[key];
    try { const e = safeGetEvent(calendar, m.prepId); if (e) e.deleteEvent(); } catch (e) { }
    try { const e = safeGetEvent(calendar, m.leaveId); if (e) e.deleteEvent(); } catch (e) { }
    toDelete.push(key);
  }

  toDelete.forEach(k => delete mappings[k]);
  if (toDelete.length) Logger.log("Cleaned up " + toDelete.length + " orphaned pair(s)");
}

function cleanupUntrackedDuplicates(calendar, allEvents, mappings) {
  const trackedIds = new Set();
  for (const m of Object.values(mappings)) {
    if (m.prepId) trackedIds.add(m.prepId);
    if (m.leaveId) trackedIds.add(m.leaveId);
  }

  let deleted = 0;
  for (const event of allEvents) {
    const title = event.getTitle();
    if (!title.startsWith(PREP_PREFIX) && !title.startsWith(LEAVE_PREFIX)) continue;
    if (trackedIds.has(event.getId())) continue;

    try { event.deleteEvent(); deleted++; } catch (e) {}
  }

  if (deleted) Logger.log("Deleted " + deleted + " untracked duplicate(s)");
}

// Run once per calendar to wipe all old prep/leave events before switching to v9.
// Example: startFresh(0) for your first calendar.
function startFresh(calendarIndex = 2) {
  const calId = calendarIds[calendarIndex];
  const calendar = CalendarApp.getCalendarById(calId);
  const past = new Date(Date.now() - 7 * 86400000);
  const future = new Date(Date.now() + DAYS_AHEAD * 86400000);
  const events = calendar.getEvents(past, future);

  let count = 0;
  for (const event of events) {
    const t = event.getTitle();
    if (t.startsWith(PREP_PREFIX) || t.startsWith(LEAVE_PREFIX)) {
      try { event.deleteEvent(); count++; } catch (e) { }
    }
  }

  saveMappings(calendarIndex, {});
  Logger.log("startFresh: deleted " + count + " prep/leave events from " + calendar.getName());
}

// ── Storage (per-calendar mappings in Script Properties) ────────────────

function loadMappings(calendarIndex) {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty("mappings_" + calendarIndex);
    return raw ? JSON.parse(raw) : {};
  } catch (e) { return {}; }
}

function saveMappings(calendarIndex, mappings) {
  PropertiesService.getScriptProperties().setProperty("mappings_" + calendarIndex, JSON.stringify(mappings));
}

// ── Travel time (Google Directions API) ─────────────────────────────────

function getTravelTime(origin, destination, departureTime) {
  const params = {
    origin, destination,
    key: MAPS_API_KEY,
    mode: "driving",
    departure_time: Math.round(departureTime.getTime() / 1000),
    traffic_model: "best_guess"
  };

  const qs = Object.entries(params)
    .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v))
    .join("&");

  try {
    Logger.log("🚗 Fetching travel time for: " + origin + " to " + destination + " at " + departureTime.toISOString());
    const resp = UrlFetchApp.fetch("https://maps.googleapis.com/maps/api/directions/json?" + qs);
    const json = JSON.parse(resp.getContentText());
    if (json.status === "OK" && json.routes.length > 0) {
      const leg = json.routes[0].legs[0];
      const mins = (leg.duration_in_traffic?.value || leg.duration.value) / 60;
      return Math.round(mins * TRAVEL_TIME_MULTIPLIER);
    }
    Logger.log("No route found: " + json.status);
    return null;
  } catch (e) {
    Logger.log("Travel time error: " + e);
    return null;
  }
}
