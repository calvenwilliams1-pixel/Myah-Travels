/**
 * 14-day Japan showcase itinerary (theme-pack test fixture).
 * Creates ONE demo portal (slug demo-japan-showcase) + itinerary
 * with theme_pack='japan' so the full client view can be judged.
 * Idempotent: deletes only its own slug's rows first.
 *
 * Usage: node scripts/showcase-japan.mjs <dbPath> --yes
 * The --yes flag is required so this can never run by accident
 * against production.
 */
import { createRequire } from "node:module";
import { dirname, resolve, join } from "node:path";

const require = createRequire(import.meta.url);
const dbPath = process.argv[2];
if (!dbPath || !process.argv.includes("--yes")) {
  console.error("usage: node scripts/showcase-japan.mjs <dbPath> --yes");
  process.exit(1);
}
const appRoot = dirname(dirname(resolve(dbPath)));
const Database = require(join(appRoot, "node_modules", "better-sqlite3"));
const db = new Database(dbPath);
db.pragma("foreign_keys = ON");

const SLUG = "demo-japan-showcase";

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
    db.prepare("DELETE FROM itineraries WHERE id = ?").run(id);
  }
  db.prepare("DELETE FROM portals WHERE id = ?").run(old.id);
}

const portalId = db
  .prepare(
    `INSERT INTO portals (name, slug, departure_date, return_date, is_active, hero_title, hero_subtitle, hero_image, hero_preset)
     VALUES (?, ?, '2027-03-20', '2027-04-02', 1, ?, ?, '/images/welcome-banner.jpg', 'minimal')`
  )
  .run("Japan in Bloom — Demo", SLUG, "Japan in Bloom", "Fourteen days, four bases, zero rushing.").lastInsertRowid;

const itineraryId = db
  .prepare(
    `INSERT INTO itineraries (portal_id, title, timezone, theme_pack, theme_art)
     VALUES (?, 'Japan in Bloom — 14 Days', 'Asia/Tokyo', 'japan', NULL)`
  )
  .run(portalId).lastInsertRowid;

const insSection = db.prepare(
  `INSERT INTO itinerary_sections (itinerary_id, title, base_city, start_date, end_date, position, timezone)
   VALUES (?, ?, ?, ?, ?, ?, 'Asia/Tokyo')`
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
function section(title, base, start, end, pos) {
  return insSection.run(itineraryId, title, base, start, end, pos).lastInsertRowid;
}
function day(sectionId, date, title) {
  dayNum += 1;
  return insDay.run(sectionId, date, dayNum, title, dayNum).lastInsertRowid;
}
function seg(dayId, type, start, end, title, loc = null, instr = null, conf = null, hi = 0) {
  return insSeg.run(dayId, type, start, end, title, loc, instr, conf, 0, hi).lastInsertRowid;
}

// ---- Tokyo (5 days) ------------------------------------------------
const tokyo = section("Tokyo", "Tokyo", "2027-03-20", "2027-03-24", 0);
insStay.run(tokyo, "Hotel Niwa Tokyo", "1-1-16 Misakicho, Chiyoda City", "2027-03-20", "2027-03-25", "15:00", "11:00");

let d = day(tokyo, "2027-03-20", "Arrive in Tokyo");
const flight = seg(d, "travel", "13:05", "16:20", "Flight to Tokyo Haneda", "Toronto Pearson (YYZ)", "Check in online 24h before. Seats 24A/24B.", "AC-EXAMPLE", 1);
insLeg.run(flight, "flight", "Toronto (YYZ)", "Tokyo Haneda (HND)", "2027-03-20T13:05:00", "2027-03-21T16:20:00", "America/Toronto", "Asia/Tokyo", "Air Canada", "AC001");
seg(d, "activity", "18:00", "19:30", "Settle in + convenience-store dinner run", "Kanda", "The 7-Eleven two blocks north is the good one.");

d = day(tokyo, "2027-03-21", "Old Tokyo: Asakusa");
seg(d, "activity", "08:30", "11:00", "Sensō-ji Temple before the crowds", "Asakusa", "Enter via Kaminarimon Gate; fortune sticks are ¥100.", null, 1);
seg(d, "meal", "12:00", "13:00", "Tempura lunch", "Daikokuya, Asakusa");
seg(d, "activity", "15:00", "17:00", "Sumida River walk to Tokyo Skytree", "Sumida Park");

d = day(tokyo, "2027-03-22", "Shibuya + Shinjuku");
seg(d, "activity", "10:00", "12:00", "Meiji Shrine + Yoyogi Park", "Harajuku");
seg(d, "activity", "14:00", "16:00", "Shibuya Crossing + Shibuya Sky", "Shibuya", "Sky tickets booked for 15:00 — bring the QR code.", "SKY-EXAMPLE", 1);
seg(d, "meal", "19:00", "21:00", "Omoide Yokochō alley dinner", "Shinjuku");

d = day(tokyo, "2027-03-23", "Free day");
// intentionally empty — shows the derived empty-day glyph

d = day(tokyo, "2027-03-24", "teamLab + Akihabara");
seg(d, "activity", "09:30", "12:00", "teamLab Planets", "Toyosu", "Timed entry 10:00. Wear shorts — two rooms are knee-deep water.", "TL-EXAMPLE");
seg(d, "activity", "14:00", "17:00", "Akihabara arcades + electronics", "Akihabara");

// ---- Hakone (2 days) ----------------------------------------------
const hakone = section("Hakone + Mt Fuji", "Hakone", "2027-03-25", "2027-03-26", 1);
insStay.run(hakone, "Yumoto Fujiya Hotel", "256 Yumoto, Hakone", "2027-03-25", "2027-03-27", "15:00", "10:00");

d = day(hakone, "2027-03-25", "Romancecar to Hakone");
const train = seg(d, "travel", "09:00", "10:25", "Odakyu Romancecar to Hakone-Yumoto", "Shinjuku Station", "Car 4, seats 7A/7B. Buy ekiben before boarding.", "ODK-EXAMPLE");
insLeg.run(train, "train", "Shinjuku", "Hakone-Yumoto", "2027-03-25T09:00:00", "2027-03-25T10:25:00", "Asia/Tokyo", "Asia/Tokyo", "Odakyu", "Romancecar 17");
seg(d, "activity", "14:00", "17:00", "Open-air onsen + ryokan dinner", "Hakone-Yumoto");

d = day(hakone, "2027-03-26", "Fuji views + Lake Ashi");
seg(d, "activity", "08:00", "12:00", "Hakone loop: cable car, ropeway, pirate ship", "Gora → Togendai", "Clear mornings give the Fuji view from the ropeway.", null, 1);
seg(d, "activity", "13:00", "15:00", "Hakone Shrine + lakeside torii", "Moto-Hakone");

// ---- Kyoto (4 days) -----------------------------------------------
const kyoto = section("Kyoto", "Kyoto", "2027-03-27", "2027-03-30", 2);
insStay.run(kyoto, "Hotel Resol Kyoto Kawaramachi Sanjo", "Nakagyo Ward, Kyoto", "2027-03-27", "2027-03-31", "15:00", "11:00");

d = day(kyoto, "2027-03-27", "Shinkansen to Kyoto");
const shink = seg(d, "travel", "10:03", "12:15", "Shinkansen Hikari to Kyoto", "Odawara Station", "Reserved seats, Mt Fuji side (E seats) if the sky is clear.", "JR-EXAMPLE", 1);
insLeg.run(shink, "train", "Odawara", "Kyoto", "2027-03-27T10:03:00", "2027-03-27T12:15:00", "Asia/Tokyo", "Asia/Tokyo", "JR Central", "Hikari 641");
seg(d, "activity", "15:00", "17:30", "Fushimi Inari at golden hour", "Fushimi", "Go past the first viewpoint — the crowds thin out fast.");

d = day(kyoto, "2027-03-28", "Arashiyama");
seg(d, "activity", "07:30", "10:00", "Arashiyama Bamboo Grove", "Arashiyama", "Arrive before 8am or don't bother — seriously.", null, 1);
seg(d, "activity", "10:30", "12:00", "Tenryū-ji Temple + garden", "Arashiyama");
seg(d, "meal", "18:30", "20:30", "Pontocho Alley dinner", "Pontocho");

d = day(kyoto, "2027-03-29", "Temples of the east");
seg(d, "activity", "08:00", "10:00", "Kiyomizu-dera + Sannenzaka lanes", "Higashiyama");
seg(d, "activity", "11:00", "12:30", "Kodai-ji + bamboo path", "Higashiyama");
seg(d, "activity", "15:00", "16:30", "Tea ceremony", "Camellia Tea House", "Booked for 15:00, two guests.", "TEA-EXAMPLE");

d = day(kyoto, "2027-03-30", "Slow Kyoto");
seg(d, "activity", "09:00", "11:00", "Nishiki Market graze", "Nishiki Market");
seg(d, "free_day", null, null, "Free afternoon — Philosopher's Path if the blossoms are out", "Sakyo Ward");

// ---- Osaka (3 days) -----------------------------------------------
const osaka = section("Osaka", "Osaka", "2027-03-31", "2027-04-02", 3);
insStay.run(osaka, "Hotel Monterey Grasmere Osaka", "1-2-3 Minatomachi, Naniwa Ward", "2027-03-31", "2027-04-02", "15:00", "11:00");

d = day(osaka, "2027-03-31", "Osaka Castle + Dotonbori");
seg(d, "activity", "09:00", "12:00", "Osaka Castle + park", "Chuo Ward");
seg(d, "meal", "18:00", "21:00", "Dotonbori street-food crawl", "Dotonbori", "Start at the Glico sign, work backwards. Takoyaki first.", null, 1);

d = day(osaka, "2027-04-01", "Day trip: Nara");
seg(d, "activity", "08:30", "15:00", "Nara: Todai-ji + deer park", "Nara", "Kintetsu line from Osaka-Namba, 40 min. Deer crackers ¥200.");
seg(d, "meal", "19:00", "20:30", "Okonomiyaki farewell dinner", "Namba");

d = day(osaka, "2027-04-02", "Fly home");
const home = seg(d, "travel", "17:00", "16:40", "Flight home to Toronto", "Kansai (KIX)", "Airport bus from Namba at 13:30. Arrive same day, Toronto time.", "AC-EXAMPLE2", 1);
insLeg.run(home, "flight", "Osaka Kansai (KIX)", "Toronto (YYZ)", "2027-04-02T17:00:00", "2027-04-02T16:40:00", "Asia/Tokyo", "America/Toronto", "Air Canada", "AC002");

console.log(`Showcase ready: portal ${portalId} (${SLUG}), itinerary ${itineraryId}, ${dayNum} days`);
db.close();
