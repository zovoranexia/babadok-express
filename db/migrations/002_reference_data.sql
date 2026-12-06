-- Reference data for the Dili <-> Kupang corridor (crossing at Mota'ain). Coordinates are approximate; staff refine them later.
-- No credentials and no passenger data here (staff accounts are created by the API / `pnpm staff:create`).

INSERT INTO operators (code, name, country, commission_bps) VALUES
  ('babadok', 'Babadok Express', 'TL', 1000);

INSERT INTO stops (code, name, city, country, kind, timezone, location) VALUES
  ('KPG', 'Terminal Bimoku',       'Kupang',   'ID', 'terminal', 'Asia/Makassar', ST_SetSRID(ST_MakePoint(123.6446, -10.1396), 4326)::geography),
  ('SOE', 'Soe',                   'Soe',      'ID', 'terminal', 'Asia/Makassar', ST_SetSRID(ST_MakePoint(124.2833,  -9.8605), 4326)::geography),
  ('KEF', 'Kefamenanu',            'Kefa',     'ID', 'terminal', 'Asia/Makassar', ST_SetSRID(ST_MakePoint(124.4786,  -9.4469), 4326)::geography),
  ('ATB', 'Atambua',               'Atambua',  'ID', 'terminal', 'Asia/Makassar', ST_SetSRID(ST_MakePoint(124.8927,  -9.1062), 4326)::geography),
  ('MOT', 'PLBN Mota''ain',        'Mota''ain','ID', 'border',   'Asia/Makassar', ST_SetSRID(ST_MakePoint(124.9482,  -9.2087), 4326)::geography),
  ('BTG', 'Batugade Border (TL)',  'Batugade', 'TL', 'border',   'Asia/Dili',     ST_SetSRID(ST_MakePoint(125.0987,  -8.9486), 4326)::geography),
  ('MLN', 'Maliana',               'Maliana',  'TL', 'waypoint', 'Asia/Dili',     ST_SetSRID(ST_MakePoint(125.2192,  -8.9928), 4326)::geography),
  ('DIL', 'Timor Plaza',           'Dili',     'TL', 'terminal', 'Asia/Dili',     ST_SetSRID(ST_MakePoint(125.5440,  -8.5529), 4326)::geography);

INSERT INTO routes (code, name, crosses_border) VALUES ('KPG-DIL', 'Kupang <-> Dili (via PLBN Mota''ain)', true);

-- Cumulative DRIVING minutes from Kupang (excluding border dwell). Immigration dwell: 90 min at PLBN Mota'ain, 60 at Batugade.
-- 660 min driving + 150 min at the border posts = 13.5 h; published as "12-15 hours depending on the border".
INSERT INTO route_stops (route_id, seq, stop_id, minutes_from_origin, border_buffer_minutes)
SELECT r.id, v.seq, s.id, v.mins, v.buf
FROM routes r
CROSS JOIN (VALUES (1,'KPG',0,0),(2,'SOE',130,0),(3,'KEF',215,0),(4,'ATB',295,0),(5,'MOT',355,90),(6,'BTG',375,60),(7,'MLN',470,0),(8,'DIL',660,0)) AS v(seq, code, mins, buf)
JOIN stops s ON s.code = v.code
WHERE r.code = 'KPG-DIL';

-- One coach type: 33 seats (7 rows of 2+2 and a 5-seat rear bench). BDK-03 is the reserve coach, out of service until needed.
INSERT INTO buses (operator_id, plate_no, class, layout, capacity, facilities, gps_device_id, is_active)
SELECT o.id, v.plate, v.cls::bus_class, v.layout::seat_layout, v.cap, v.fac::text[], v.gps, v.active
FROM (VALUES
  ('babadok', 'BDK-01', 'EXECUTIVE', '2+2', 33, '{WIFI,AC,TOILET,USB,MOVIE,FREEZER,LUNCH}', 'GPS-BDK01', true),
  ('babadok', 'BDK-02', 'EXECUTIVE', '2+2', 33, '{WIFI,AC,TOILET,USB,MOVIE,FREEZER,LUNCH}', 'GPS-BDK02', true),
  ('babadok', 'BDK-03', 'EXECUTIVE', '2+2', 33, '{WIFI,AC,TOILET,USB,MOVIE,FREEZER,LUNCH}', 'GPS-BDK03', false)
) AS v(op, plate, cls, layout, cap, fac, gps, active)
JOIN operators o ON o.code = v.op;

INSERT INTO crew_members (operator_id, full_name, role, licence_no)
SELECT o.id, v.name, v.role::crew_role, v.licence
FROM (VALUES
  ('babadok', 'Yohanis Bria',     'DRIVER',    'B2-ID-118204'),
  ('babadok', 'Frans Nahak',      'DRIVER',    'B2-ID-118977'),
  ('babadok', 'Alfredo Gusmao',   'DRIVER',    'TL-D-20931'),
  ('babadok', 'Jose Soares',      'DRIVER',    'TL-D-21145'),
  ('babadok', 'Maria Seran',      'CONDUCTOR', NULL),
  ('babadok', 'Lucia Fahik',      'CONDUCTOR', NULL),
  ('babadok', 'Rosa Pereira',     'CONDUCTOR', NULL),
  ('babadok', 'Celestino Amaral', 'CONDUCTOR', NULL)
) AS v(op, name, role, licence)
JOIN operators o ON o.code = v.op;

-- Full-route fare in USD cents (Dili <-> Kupang, lunch included); IDR is derived at the active exchange rate.
-- Shorter segments are pro-rated by driving time, except the published Atambua prices (see catalog.data.ts).
INSERT INTO fares (route_id, from_stop_id, to_stop_id, class, amount_usd_cents, valid_from)
SELECT r.id, f.id, t.id, v.cls::bus_class, v.cents, DATE '2026-01-01'
FROM routes r, stops f, stops t, (VALUES ('ECONOMY', 4000), ('EXECUTIVE', 4000)) AS v(cls, cents)
WHERE r.code = 'KPG-DIL' AND f.code = 'KPG' AND t.code = 'DIL';

INSERT INTO exchange_rates (idr_per_usd, source) VALUES (16300, 'fallback');
