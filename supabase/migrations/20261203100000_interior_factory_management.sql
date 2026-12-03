-- Factory identity is owned by the shared organization directory.
BEGIN;

CREATE OR REPLACE FUNCTION public.interior_list_factories()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT public.interior_has_permission('interior:production:read', v_tenant, NULL, NULL) THEN
    RAISE EXCEPTION 'FACTORY_READ_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'canManage', public.interior_has_permission('interior:branch:manage', v_tenant, NULL, NULL),
    'factories', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', u.id, 'name', u.name, 'code', u.code,
      'address', u.metadata->>'address', 'phone', u.metadata->>'phone',
      'contact', u.metadata->>'contact', 'active', u.is_active
    ) ORDER BY u.name) FROM public.org_units u
    WHERE u.tenant_id = v_tenant AND u.unit_type = 'factory'
      AND (public.interior_has_permission('interior:branch:manage', v_tenant, NULL, NULL)
        OR EXISTS (SELECT 1 FROM public.user_org_unit_access a
        WHERE a.tenant_id = v_tenant AND a.user_id = auth.uid() AND a.org_unit_id = u.id))), '[]'::jsonb)
  );
END $$;

CREATE OR REPLACE FUNCTION public.interior_create_factory(p_name TEXT, p_code TEXT, p_address TEXT, p_phone TEXT, p_contact TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_id UUID;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT public.interior_has_permission('interior:branch:manage', v_tenant, NULL, NULL) THEN
    RAISE EXCEPTION 'FACTORY_MANAGE_DENIED' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(p_name, ''))) NOT BETWEEN 1 AND 160 OR length(btrim(COALESCE(p_code, ''))) NOT BETWEEN 1 AND 40
    OR length(COALESCE(p_address, '')) > 500 OR length(COALESCE(p_phone, '')) > 50 OR length(COALESCE(p_contact, '')) > 160 THEN
    RAISE EXCEPTION 'FACTORY_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.org_units (tenant_id, unit_type, name, code, metadata)
  VALUES (v_tenant, 'factory', btrim(p_name), btrim(p_code), jsonb_build_object(
    'address', NULLIF(btrim(p_address), ''), 'phone', NULLIF(btrim(p_phone), ''), 'contact', NULLIF(btrim(p_contact), '')
  )) RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id);
END $$;

CREATE OR REPLACE FUNCTION public.interior_update_factory(p_id UUID, p_name TEXT, p_code TEXT, p_address TEXT, p_phone TEXT, p_contact TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_tenant UUID := public.interior_actor_tenant();
  v_id UUID;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT public.interior_has_permission('interior:branch:manage', v_tenant, NULL, NULL) THEN
    RAISE EXCEPTION 'FACTORY_MANAGE_DENIED' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(p_name, ''))) NOT BETWEEN 1 AND 160 OR length(btrim(COALESCE(p_code, ''))) NOT BETWEEN 1 AND 40
    OR length(COALESCE(p_address, '')) > 500 OR length(COALESCE(p_phone, '')) > 50 OR length(COALESCE(p_contact, '')) > 160 THEN
    RAISE EXCEPTION 'FACTORY_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;
  UPDATE public.org_units u SET name = btrim(p_name), code = btrim(p_code),
    metadata = u.metadata || jsonb_build_object('address', NULLIF(btrim(p_address), ''), 'phone', NULLIF(btrim(p_phone), ''), 'contact', NULLIF(btrim(p_contact), '')),
    updated_at = now()
  WHERE u.id = p_id AND u.tenant_id = v_tenant AND u.unit_type = 'factory'
  RETURNING u.id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'FACTORY_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('id', v_id);
END $$;

REVOKE ALL ON FUNCTION public.interior_list_factories() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.interior_create_factory(TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.interior_update_factory(UUID,TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interior_list_factories() TO authenticated;
GRANT EXECUTE ON FUNCTION public.interior_create_factory(TEXT,TEXT,TEXT,TEXT,TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.interior_update_factory(UUID,TEXT,TEXT,TEXT,TEXT,TEXT) TO authenticated;
COMMIT;
