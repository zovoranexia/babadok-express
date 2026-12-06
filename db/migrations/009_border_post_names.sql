-- The two border posts are separate stops (each side has its own immigration wait). Give them names that say which side
-- they are on, so booking and map labels don't confuse them: "Mota'ain - PLBN Mota'ain (Indonesia)" and
-- "Batugade - Batugade border post (Timor-Leste)".
UPDATE stops SET name = 'PLBN Mota''ain (Indonesia)' WHERE code = 'MOT';
UPDATE stops SET name = 'Batugade border post (Timor-Leste)' WHERE code = 'BTG';
