-- btree_gist extension required for EXCLUDE USING gist with UUID columns
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- A coach cannot have two overlapping SCHEDULED classes
ALTER TABLE class_instances
  ADD CONSTRAINT class_instances_coach_time_excl
  EXCLUDE USING gist (
    coach_id WITH =,
    tstzrange(start_time, end_time) WITH &&
  )
  WHERE (status = 'SCHEDULED');

-- One ACTIVE membership per member (adjust to (member_id, plan_type) if
-- multiple concurrent memberships of different plan types are allowed).
CREATE UNIQUE INDEX memberships_active_time_based_per_member
  ON memberships(member_id)
  WHERE status = 'ACTIVE';
