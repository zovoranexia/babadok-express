-- Editable timetable.
--
-- Until now the two daily departures (07:00 from each end) were fixed in code. A template is one repeating departure at
-- the trip's FIRST stop: which direction, what local time, on which weekdays, with which default coach, from which date
-- to which date. Changes are effective-dated: editing a time or the weekdays closes the old template the day before and
-- opens a new one, so every past trip id (bookings, manifests, tickets) still resolves to the template that ran it.
--
-- weekdays is a bitmask: bit 0 = Sunday … bit 6 = Saturday (127 = every day), the same numbering as JavaScript getUTCDay().
CREATE TABLE timetable_templates (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  direction       text NOT NULL CHECK (direction IN ('ID_TO_TL', 'TL_TO_ID')),
  depart_time     time NOT NULL,                           -- local clock at the first stop (Kupang WITA / Dili TLT)
  weekdays        smallint NOT NULL DEFAULT 127 CHECK (weekdays BETWEEN 1 AND 127),
  default_bus_id  uuid NOT NULL REFERENCES buses(id),
  bus_class       bus_class NOT NULL DEFAULT 'EXECUTIVE',
  valid_from      date,                                    -- first service day (NULL = since the beginning)
  valid_to        date,                                    -- last service day (NULL = open ended)
  note            text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)
);
CREATE INDEX timetable_templates_dir_idx ON timetable_templates(direction, depart_time);

-- A single service day on which a template does not run (public holiday, maintenance, …).
CREATE TABLE timetable_exceptions (
  template_id  uuid NOT NULL REFERENCES timetable_templates(id) ON DELETE CASCADE,
  service_date date NOT NULL,
  reason       text,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (template_id, service_date)
);

-- The two departures that used to be hard-coded: 07:00 every day from each end.
INSERT INTO timetable_templates (direction, depart_time, weekdays, default_bus_id, bus_class)
SELECT 'ID_TO_TL', '07:00', 127, b.id, 'EXECUTIVE' FROM buses b WHERE b.plate_no = 'BDK-01';
INSERT INTO timetable_templates (direction, depart_time, weekdays, default_bus_id, bus_class)
SELECT 'TL_TO_ID', '07:00', 127, b.id, 'EXECUTIVE' FROM buses b WHERE b.plate_no = 'BDK-02';
