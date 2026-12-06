-- Correct three stop positions that were rough placeholders (checked against OpenStreetMap):
--   MOT  PLBN Mota'ain      was ~28 km south of the real post (-9.2087) -> the border post itself
--   BTG  Batugade border    was ~14 km east of the crossing (125.0987)  -> the Timor-Leste post just across the river
--   KPG  Terminal Bimoku    was ~3.5 km west of the terminal (123.6446) -> the terminal
-- Times and fares are minutes/prices, not geometry, so nothing else changes.
UPDATE stops SET location = ST_SetSRID(ST_MakePoint(124.9512,  -8.9599), 4326)::geography WHERE code = 'MOT';
UPDATE stops SET location = ST_SetSRID(ST_MakePoint(124.9530,  -8.9584), 4326)::geography WHERE code = 'BTG';
UPDATE stops SET location = ST_SetSRID(ST_MakePoint(123.6763, -10.1397), 4326)::geography WHERE code = 'KPG';
