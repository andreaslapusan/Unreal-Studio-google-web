-- C-05/B: verify_admin_login era un oráculo de contraseña para cualquier sesión authenticated.
-- Ahora solo responde a una sesión cuyo email (app_email) es un admin activo.
CREATE OR REPLACE FUNCTION public.verify_admin_login(p_username text, p_password text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_user admin_users%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin_users WHERE is_active AND lower(trim(username)) = lower(coalesce(public.app_email(), ''))) THEN
    RETURN json_build_object('success', false, 'error', 'Invalid credentials');
  END IF;

  SELECT * INTO v_user FROM admin_users
  WHERE lower(trim(username)) = lower(trim(p_username)) AND is_active = true;

  IF v_user.id IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Invalid credentials');
  END IF;

  IF v_user.password_hash = crypt(p_password, v_user.password_hash) THEN
    RETURN json_build_object(
      'success', true,
      'user_id', v_user.id::text,
      'username', v_user.username,
      'role', v_user.role
    );
  ELSE
    RETURN json_build_object('success', false, 'error', 'Invalid credentials');
  END IF;
END;
$function$;
