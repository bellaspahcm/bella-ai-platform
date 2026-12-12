-- ---------------------------------------------------------------------------
-- Bella Interior: authenticated, customer-safe saved quotation preview
-- Additive Product RPC; keeps quotation snapshot tables closed to direct reads.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.interior_read_quotation_client_preview(
  p_quotation_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant_id UUID := public.interior_actor_tenant();
  v_quote public.interior_quotations%ROWTYPE;
  v_items JSONB := '[]'::JSONB;
BEGIN
  IF v_tenant_id IS NULL OR auth.uid() IS NULL OR p_quotation_id IS NULL THEN
    RAISE EXCEPTION 'AuthorizationViolation: active Interior actor and quotation are required';
  END IF;

  SELECT * INTO v_quote
  FROM public.interior_quotations q
  WHERE q.tenant_id = v_tenant_id AND q.id = p_quotation_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF NOT public.interior_has_permission('interior:contract:read', v_tenant_id, v_quote.project_id, NULL) THEN
    RAISE EXCEPTION 'AuthorizationViolation: scoped quotation read is required';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'itemNumber', item.item_number,
    'roomZoneName', item.room_zone_name,
    'itemCode', item.item_code,
    'itemName', item.item_name,
    'specifications', item.specifications,
    'unit', item.unit,
    'quantity', item.quantity,
    'clientUnitPrice', item.client_unit_price,
    'clientTotalPrice', item.client_total_price
  ) ORDER BY item.item_number), '[]'::JSONB)
  INTO v_items
  FROM (
    SELECT qi.room_zone_name, qi.item_code, qi.item_name, qi.specifications,
      qi.unit, qi.quantity, qi.client_unit_price, qi.client_total_price,
      row_number() OVER (ORDER BY qi.item_code, qi.id) AS item_number
    FROM public.interior_quotation_items qi
    WHERE qi.tenant_id = v_tenant_id AND qi.quotation_id = v_quote.id
  ) item;

  RETURN jsonb_build_object(
    'id', v_quote.id,
    'tenant_id', v_quote.tenant_id,
    'project_id', v_quote.project_id,
    'quotation_number', v_quote.quotation_number,
    'version_number', v_quote.version_number,
    'status', v_quote.status,
    'subtotal', v_quote.subtotal,
    'discount_amount', v_quote.discount_amount,
    'vat_percent', v_quote.vat_percent,
    'vat_amount', v_quote.vat_amount,
    'grand_total', v_quote.grand_total,
    'payment_terms', v_quote.payment_terms,
    'validity_days', v_quote.validity_days,
    'created_at', v_quote.created_at,
    'items', v_items
  );
END;
$$;

COMMENT ON FUNCTION public.interior_read_quotation_client_preview(UUID) IS
  'Authenticated Interior quotation preview. SECURITY DEFINER is intentional because direct snapshot table access is closed; the function enforces active actor, tenant, and scoped contract permission, and returns only client-facing fields.';
REVOKE ALL ON FUNCTION public.interior_read_quotation_client_preview(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.interior_read_quotation_client_preview(UUID)
  TO authenticated;
