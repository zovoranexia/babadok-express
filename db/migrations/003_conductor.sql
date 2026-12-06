-- Conductor app: boarding, checkpoints and the crew ↔ user link.

-- A passenger boards at most once — enforced by the database, whichever device or code path scans first.
CREATE UNIQUE INDEX checkins_one_boarding ON checkins(passenger_id) WHERE result = 'CHECKED_IN';
CREATE INDEX checkins_passenger_idx ON checkins(passenger_id);

CREATE INDEX passenger_checkpoints_passenger_idx ON passenger_checkpoints(passenger_id, recorded_at);

-- One login can be linked to at most one crew member (this is how a conductor sees "their" trips).
CREATE UNIQUE INDEX crew_members_user_idx ON crew_members(user_id) WHERE user_id IS NOT NULL;
