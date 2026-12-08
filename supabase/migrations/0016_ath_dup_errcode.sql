-- La referencia de ATH repetida se rechazaba con el código 23505 ("ya existe"), que la app
-- entiende como "esta venta ya estaba subida": la marcaba como subida sin estarlo y no la
-- anotaba en el registro de errores. Ahora usa 22023 para que quede pendiente y se vea.
do $$
begin
  execute replace(pg_get_functiondef('public.sales_check()'::regprocedure),
                  'ya se usó en otra venta'' using errcode = ''23505''',
                  'ya se usó en otra venta'' using errcode = ''22023''');
end $$;
