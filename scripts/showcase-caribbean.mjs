/**
 * 12-day Caribbean showcase itinerary (theme-pack test fixture).
 * Creates ONE demo portal (slug demo-caribbean-showcase) + itinerary
 * with theme_pack='beach', attached to the portal wall so the full
 * client view can be judged. Idempotent: deletes only its own
 * slug's rows first.
 *
 * Usage: node scripts/showcase-caribbean.mjs <dbPath> --yes
 * The --yes flag is required so this can never run by accident
 * against production.
 */
import { createRequire } from "node:module";
import { dirname, resolve, join } from "node:path";

const require = createRequire(import.meta.url);
const dbPath = process.argv[2];
if (!dbPath || !process.argv.includes("--yes")) {
  console.error("usage: node scripts/showcase-caribbean.mjs <dbPath> --yes");
  process.exit(1);
}
const appRoot = dirname(dirname(resolve(dbPath)));
const Database = require(join(appRoot, "node_modules", "better-sqlite3"));
const db = new Database(dbPath);
db.pragma("foreign_keys = ON");

const SLUG = "demo-caribbean-showcase";

// Clean only our own previous run (FKs have no cascade in the real
// DB despite schema declarations — delete children first).
const old = db.prepare("SELECT id FROM portals WHERE slug = ?").get(SLUG);
if (old) {
  const itin = db.prepare("SELECT id FROM itineraries WHERE portal_id = ?").all(old.id);
  for (const { id } of itin) {
    db.prepare(
      `DELETE FROM itinerary_travel_legs WHERE segment_id IN
       (SELECT g.id FROM itinerary_segments g JOIN itinerary_days d ON d.id = g.day_id
        JOIN itinerary_sections s ON s.id = d.section_id WHERE s.itinerary_id = ?)`
    ).run(id);
    db.prepare(
      `DELETE FROM itinerary_segments WHERE day_id IN
       (SELECT d.id FROM itinerary_days d JOIN itinerary_sections s ON s.id = d.section_id
        WHERE s.itinerary_id = ?)`
    ).run(id);
    db.prepare(
      `DELETE FROM itinerary_days WHERE section_id IN
       (SELECT id FROM itinerary_sections WHERE itinerary_id = ?)`
    ).run(id);
    db.prepare(
      `DELETE FROM itinerary_stays WHERE section_id IN
       (SELECT id FROM itinerary_sections WHERE itinerary_id = ?)`
    ).run(id);
    db.prepare("DELETE FROM itinerary_sections WHERE itinerary_id = ?").run(id);
    db.prepare("DELETE FROM portal_items WHERE itinerary_id = ?").run(id);
    db.prepare("DELETE FROM itineraries WHERE id = ?").run(id);
  }
  db.prepare("DELETE FROM portal_items WHERE portal_id = ?").run(old.id);
  db.prepare("DELETE FROM portal_sessions WHERE portal_id = ?").run(old.id);
  db.prepare(
    `DELETE FROM portal_magic_links WHERE member_id IN
     (SELECT id FROM portal_members WHERE portal_id = ?)`
  ).run(old.id);
  db.prepare("DELETE FROM portal_members WHERE portal_id = ?").run(old.id);
  db.prepare("DELETE FROM portals WHERE id = ?").run(old.id);
}

const portalId = db
  .prepare(
    `INSERT INTO portals (name, slug, departure_date, return_date, is_active, hero_title, hero_subtitle, hero_image, hero_preset)
     VALUES (?, ?, '2027-02-06', '2027-02-17', 1, ?, ?, NULL, 'minimal')`
  )
  .run("Caribbean Island Tour — Demo", SLUG, "Caribbean Island Tour", "Four islands, twelve days, sand in everything.").lastInsertRowid;

const itineraryId = db
  .prepare(
    `INSERT INTO itineraries (portal_id, title, timezone, theme_pack, theme_art)
     VALUES (?, 'Caribbean Island Tour — 12 Days', 'America/Puerto_Rico', 'beach', NULL)`
  )
  .run(portalId).lastInsertRowid;

// Attach to the portal wall (the step that makes it client-visible).
db.prepare(
  `INSERT INTO portal_items (portal_id, source_type, itinerary_id, position) VALUES (?, 'itinerary', ?, 0)`
).run(portalId, itineraryId);

const insSection = db.prepare(
  `INSERT INTO itinerary_sections (itinerary_id, title, base_city, start_date, end_date, position, timezone)
   VALUES (?, ?, ?, ?, ?, ?, ?)`
);
const insDay = db.prepare(
  `INSERT INTO itinerary_days (section_id, date, day_number, title, position) VALUES (?, ?, ?, ?, ?)`
);
const insSeg = db.prepare(
  `INSERT INTO itinerary_segments
   (day_id, type, start_time, end_time, title, location, instructions, confirmation, position, is_highlighted)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
);
const insLeg = db.prepare(
  `INSERT INTO itinerary_travel_legs
   (segment_id, leg_order, travel_mode, origin, destination, departure_at, arrival_at, origin_timezone, destination_timezone, operator, identifier)
   VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
);
const insStay = db.prepare(
  `INSERT INTO itinerary_stays (section_id, hotel_name, address, check_in_date, check_out_date, check_in_time, check_out_time, kind)
   VALUES (?, ?, ?, ?, ?, ?, ?, 'hotel')`
);

let dayNum = 0;
function section(title, base, start, end, pos, tz) {
  return insSection.run(itineraryId, title, base, start, end, pos, tz).lastInsertRowid;
}
function day(sectionId, date, title) {
  dayNum += 1;
  return insDay.run(sectionId, date, dayNum, title, dayNum).lastInsertRowid;
}
function seg(dayId, type, start, end, title, loc = null, instr = null, conf = null, hi = 0) {
  return insSeg.run(dayId, type, start, end, title, loc, instr, conf, 0, hi).lastInsertRowid;
}

// ---- San Juan (3 days) ---------------------------------------------
const sanJuan = section("San Juan", "San Juan", "2027-02-06", "2027-02-08", 0, "America/Puerto_Rico");
insStay.run(sanJuan, "Caribe Hilton", "1 San Geronimo St, San Juan", "2027-02-06", "2027-02-09", "16:00", "11:00");

let d = day(sanJuan, "2027-02-06", "Fly south");
const f1 = seg(d, "travel", "08:15", "13:40", "Flight to San Juan", "Toronto Pearson (YYZ)", "Check in online 24h before. Window seats for the island approach.", "AC-EXAMPLE", 1);
insLeg.run(f1, "flight", "Toronto (YYZ)", "San Juan (SJU)", "2027-02-06T08:15:00", "2027-02-06T13:40:00", "America/Toronto", "America/Puerto_Rico", "Air Canada", "AC1058");
seg(d, "activity", "16:00", "18:00", "First swim + piña colada where it was invented", "Caribe Hilton beach", "The hotel bar claims the original recipe. Judge for yourself.");

d = day(sanJuan, "2027-02-07", "Old San Juan");
seg(d, "activity", "09:00", "12:00", "El Morro fortress + old town lanes", "Old San Juan", "Go early, the fort gets hot by noon. Kite lawn out front.", null, 1);
seg(d, "meal", "12:30", "13:30", "Mofongo lunch", "Cafe Puerto Rico, Old San Juan");
seg(d, "activity", "15:00", "17:00", "San Cristóbal + city walls walk", "Old San Juan");

d = day(sanJuan, "2027-02-08", "El Yunque rainforest");
seg(d, "activity", "08:00", "13:00", "El Yunque: waterfalls + canopy walk", "El Yunque National Forest", "Booked guided hike, pickup at hotel lobby 08:00. Bring swim gear for the falls.", "EY-EXAMPLE", 1);
seg(d, "activity", "16:00", "18:00", "Luquillo Beach + kiosks", "Luquillo", "Kiosk #38 for alcapurrias. Cash is easier.");

// ---- St. Thomas (3 days) -------------------------------------------
const stThomas = section("St. Thomas", "Charlotte Amalie", "2027-02-09", "2027-02-11", 1, "America/St_Thomas");
insStay.run(stThomas, "Bolongo Bay Beach Resort", "7150 Estate Bolongo, St. Thomas", "2027-02-09", "2027-02-12", "15:00", "11:00");

d = day(stThomas, "2027-02-09", "Hop to St. Thomas");
const f2 = seg(d, "travel", "10:30", "11:25", "Island hop to St. Thomas", "San Juan (SJU)", "Small plane, soft bags only — 20 lb limit per person.", "9K-EXAMPLE");
insLeg.run(f2, "flight", "San Juan (SJU)", "St. Thomas (STT)", "2027-02-09T10:30:00", "2027-02-09T11:25:00", "America/Puerto_Rico", "America/St_Thomas", "Cape Air", "9K1822");
seg(d, "activity", "14:00", "17:00", "Magens Bay swim", "Magens Bay", "Consistently ranked among the world's best beaches. Arrive after the cruise crowds thin.");

d = day(stThomas, "2027-02-10", "Ferry to St. John");
seg(d, "activity", "09:00", "16:00", "St. John: Trunk Bay snorkel trail", "Trunk Bay, St. John", "Ferry from Red Hook every hour. Underwater trail markers — follow the plaques.", null, 1);
seg(d, "meal", "18:30", "20:00", "Seafood dinner on the waterfront", "Charlotte Amalie");

d = day(stThomas, "2027-02-11", "Skyride + duty-free");
seg(d, "activity", "10:00", "12:00", "Paradise Point Skyride", "Charlotte Amalie", "Best harbour view on the island. Bushwacker at the top, obviously.");
seg(d, "activity", "14:00", "16:30", "Main Street duty-free wander", "Charlotte Amalie");

// ---- Antigua (3 days) ----------------------------------------------
const antigua = section("Antigua", "St. John's", "2027-02-12", "2027-02-14", 2, "America/Antigua");
insStay.run(antigua, "Blue Waters Resort", "Soldiers Bay, Antigua", "2027-02-12", "2027-02-15", "15:00", "12:00");

d = day(antigua, "2027-02-12", "To Antigua");
const f3 = seg(d, "travel", "09:45", "12:10", "Flight to Antigua", "St. Thomas (STT)", "One stop in San Juan, stay on the plane.", "JY-EXAMPLE");
insLeg.run(f3, "flight", "St. Thomas (STT)", "Antigua (ANU)", "2027-02-12T09:45:00", "2027-02-12T12:10:00", "America/St_Thomas", "America/Antigua", "InterCaribbean", "JY711");
seg(d, "activity", "15:00", "18:00", "Resort beach + sunset swim", "Soldiers Bay");

d = day(antigua, "2027-02-13", "Beach day");
// intentionally empty — shows the derived empty-day glyph

d = day(antigua, "2027-02-14", "Nelson's Dockyard");
seg(d, "activity", "09:30", "12:30", "Nelson's Dockyard + Clarence House", "English Harbour", "The only working Georgian dockyard left in the world.", null, 1);
seg(d, "activity", "16:30", "19:00", "Shirley Heights sunset party", "Shirley Heights", "Sunday steel band + BBQ. Get there by 16:30 for a rail spot.");

// ---- Barbados (3 days) ---------------------------------------------
const barbados = section("Barbados", "Bridgetown", "2027-02-15", "2027-02-17", 3, "America/Barbados");
insStay.run(barbados, "Colony Club by Elegant Hotels", "Porters, St. James, Barbados", "2027-02-15", "2027-02-17", "15:00", "12:00");

d = day(barbados, "2027-02-15", "Last island: Barbados");
const f4 = seg(d, "travel", "11:20", "12:35", "Flight to Barbados", "Antigua (ANU)", null, "JY-EXAMPLE2");
insLeg.run(f4, "flight", "Antigua (ANU)", "Barbados (BGI)", "2027-02-15T11:20:00", "2027-02-15T12:35:00", "America/Antigua", "America/Barbados", "InterCaribbean", "JY732");
seg(d, "activity", "15:00", "17:30", "West coast swim + rum punch", "Paynes Bay");

d = day(barbados, "2027-02-16", "Catamaran + turtles");
seg(d, "activity", "09:00", "14:00", "Catamaran cruise: turtles + shipwreck snorkel", "Bridgetown", "Booked, includes lunch + open bar. Pickup 08:15 at the hotel gate.", "CAT-EXAMPLE", 1);
seg(d, "meal", "19:00", "21:00", "Oistins fish fry (Friday rules apply any day)", "Oistins", "Go for the grilled mahi, skip the lines at the famous stalls.");

d = day(barbados, "2027-02-17", "Caves + fly home");
seg(d, "activity", "09:00", "11:00", "Harrison's Cave tram tour", "St. Thomas Parish", "Booked 09:30 entry. It drips — wear the hotel poncho.");
const f5 = seg(d, "travel", "15:45", "20:55", "Flight home to Toronto", "Barbados (BGI)", "Leave the resort by 12:45. Duty-free rum in the checked bag.", "AC-EXAMPLE2", 1);
insLeg.run(f5, "flight", "Barbados (BGI)", "Toronto (YYZ)", "2027-02-17T15:45:00", "2027-02-17T20:55:00", "America/Barbados", "America/Toronto", "Air Canada", "AC967");

console.log(`Showcase ready: portal ${portalId} (${SLUG}), itinerary ${itineraryId}, ${dayNum} days`);
db.close();
