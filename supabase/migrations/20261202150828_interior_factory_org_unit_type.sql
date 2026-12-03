-- Add a first-class org unit type for physical manufacturing facilities.
-- Manufacturing stores factory_org_unit_id against public.org_units; using
-- branch/department for a factory would misrepresent the source organization.
BEGIN;

ALTER TABLE public.org_units
  ADD CONSTRAINT org_units_unit_type_factory_check
  CHECK (unit_type IN (
    'company',
    'region',
    'branch',
    'department',
    'team',
    'project',
    'task_force',
    'committee',
    'factory'
  )) NOT VALID;

ALTER TABLE public.org_units
  DROP CONSTRAINT org_units_unit_type_check;

ALTER TABLE public.org_units
  RENAME CONSTRAINT org_units_unit_type_factory_check TO org_units_unit_type_check;

COMMIT;
