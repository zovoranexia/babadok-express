-- The coach does not go inland through Maliana: from Dili it takes the north-coast road
--   Dili -> Liquica -> Atabae -> Batugade -> Mota'ain.
-- Maliana leaves the route (its `stops` row stays: old bookings may still name it), and the two coastal towns take its place.
--
-- The driving time between Batugade and Dili is kept as it was (the published "12-15 hours" and the fare shares depend on
-- it) and simply re-spread over the three coastal legs in proportion to their distance (90 / 115 / 80 of 285 minutes).
-- Staff can still fine-tune each leg in Routes & fares.
INSERT INTO stops (code, name, city, country, kind, timezone, location) VALUES
  ('ATA', 'Atabae',  'Atabae',  'TL', 'waypoint', 'Asia/Dili', ST_SetSRID(ST_MakePoint(125.1551, -8.8153), 4326)::geography),
  ('LIQ', 'Liquiçá', 'Liquiçá', 'TL', 'waypoint', 'Asia/Dili', ST_SetSRID(ST_MakePoint(125.3409, -8.5898), 4326)::geography);

DO $$
DECLARE
  r       uuid := (SELECT id FROM routes WHERE code = 'KPG-DIL');
  btg_min integer;
  dil_min integer;
  span    integer;
BEGIN
  SELECT rs.minutes_from_origin INTO btg_min FROM route_stops rs JOIN stops s ON s.id = rs.stop_id WHERE rs.route_id = r AND s.code = 'BTG';
  SELECT rs.minutes_from_origin INTO dil_min FROM route_stops rs JOIN stops s ON s.id = rs.stop_id WHERE rs.route_id = r AND s.code = 'DIL';
  span := dil_min - btg_min;

  DELETE FROM route_stops WHERE route_id = r AND stop_id = (SELECT id FROM stops WHERE code = 'MLN');
  UPDATE route_stops SET seq = 9 WHERE route_id = r AND stop_id = (SELECT id FROM stops WHERE code = 'DIL');

  INSERT INTO route_stops (route_id, seq, stop_id, minutes_from_origin, border_buffer_minutes)
  SELECT r, v.seq, s.id, btg_min + (round(span * v.share / 5.0) * 5)::integer, 0
  FROM (VALUES (7, 'ATA', 90.0 / 285), (8, 'LIQ', 205.0 / 285)) AS v(seq, code, share)
  JOIN stops s ON s.code = v.code;
END $$;
