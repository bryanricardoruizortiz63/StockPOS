# Auditoría de seguridad de StockPOS

**Fecha:** 7 de diciembre de 2026.

**Cómo se probó:** con un empleado temporal que atacó el servidor directamente, sin pasar por la app. Al terminar se borraron los datos de prueba.

**Cambios en el servidor:**
- Migraciones `0012_security_hardening.sql` y `0013_products_guard_whitelist.sql`.
- Función `send-email` versión 2.

| # | Punto | Resultado | Qué se hizo |
|---|---|---|---|
| 1 | Panel de admin abierto | Bien | La pantalla de admin solo se oculta en la app. La protección real está en el servidor: los datos de admin piden rol de administrador y Authenticator (aal2). Probado: el empleado ve 0 registros ajenos en 12 tablas y no ve el secreto del ponche. |
| 2 | IDs sin protección | Bien | Cada tabla filtra por dueño y tienda. Pedir el id de otro empleado devuelve vacío. Los códigos de verificación de documentos no se pueden adivinar (64 bits) y solo muestran el título. |
| 3 | API key expuesta | Bien | La llave de la app es la publicable: es pública a propósito y no da acceso sin sesión (probado: sin sesión se leen 0 productos). La llave de servicio y la de Resend solo viven en el servidor. |
| 4 | Precio editable | **Arreglado** | Antes, un empleado podía cambiar el precio de un producto y vender a cualquier precio. Ahora solo el admin cambia precio, código y descripción. El servidor rechaza ventas con precios que el producto nunca ha tenido. |
| 5 | Cantidad negativa | **Arreglado** | Antes se podía vender una cantidad negativa o sacar inventario sin permiso. Ahora las cantidades van de 1 a 9999 y el empleado solo puede sumar inventario. Sacar o ajustar es solo del admin. |
| 6 | Pago falso | **Arreglado** | El servidor recalcula subtotal, IVU, total, efectivo recibido y cambio. Exige el turno de caja de quien vende, solo acepta efectivo y ATH, y no deja repetir una referencia ATH. El cuadre del cierre de turno se calcula en el servidor con las ventas reales y se actualiza si llegan ventas hechas sin internet. Un turno cerrado ya no se puede cambiar. |
| 7 | Cupón infinito | No aplica | La app no tiene cupones ni descuentos. Lo más parecido, reusar una referencia de ATH Móvil, ahora lo bloquea el servidor. |
| 8 | Admin al registrarse | Bien, con recomendación | Nadie se vuelve admin: crear perfiles es solo del admin y el empleado no puede cambiar su rol ni su sueldo (probado). La configuración inicial solo funciona si no existe ningún admin. Recomendación: apagar "Allow new users to sign up" en Supabase › Authentication, porque los usuarios se crean desde la app. |
| 9 | Inyección de prompt | No aplica | La app no usa inteligencia artificial. |
| 10 | Inyección de scripts (XSS) | **Arreglado** | Un empleado podía mandarle al admin un aviso o una "foto" de excusa con un enlace `javascript:`. Ahora la app y el servidor solo aceptan enlaces internos e imágenes reales. También se escapó el nombre de la tienda al imprimir el QR. Los correos ya escapaban el texto. React no inserta HTML. |
| 11 | Secretos en GitHub | Bien | Se revisó todo el historial (46 commits) y el paquete publicado: no hay llaves secretas. `.env` está en `.gitignore`. |
| 12 | Inyección SQL | Bien | No hay SQL armado con texto. Supabase usa consultas con parámetros, y el firewall de Supabase bloqueó el intento. |

**Otros arreglos:**
- **Correos:** un empleado solo puede enviarle correo a la administración, comparando el correo exacto (sin comodines).
- **Cobros:** nadie puede borrar el registro de cobros.
- **Productos:** las fotos tienen que ser imágenes, y el empleado solo puede cambiar categoría, foto y precio de mercado.
- Se borró la función vieja de tarjeta (`stripe-terminal`), que no estaba publicada.

**Panel de Supabase:**
- Hecho: los registros públicos están apagados (Authentication › Sign In / Providers).
- Para después: "Prevent use of leaked passwords" (Authentication › Attack Protection) compara las contraseñas con la lista de contraseñas filtradas de HaveIBeenPwned. Solo está en el plan Pro, así que queda para cuando el comprador apruebe.

## Registro de errores (solo para el proveedor)

La app anota sus propias fallas en el servidor:
- errores de pantalla y errores que nadie atrapó
- cambios que el servidor rechazó al sincronizar (por ejemplo, una venta hecha sin internet que no pasó la validación)
- funciones del servidor que respondieron con error 500

**Dónde verlo:** panel de Supabase › Table Editor › schema `private` › `errores`. Lo más reciente sale primero, con cuántas veces pasó, a cuántas personas, la pantalla, la tienda, el navegador y la versión. Para marcar uno como arreglado, en `app_errors` pon `resolved` en `true`; si vuelve a pasar, se reabre solo.

**Por qué no compromete nada:**
- Las tiendas y los empleados solo pueden **mandar** errores (`log_app_error`). Nadie de la app puede leerlos; la tabla no está en la API.
- No se guardan nombres, correos, teléfonos, montos, tokens, llaves ni parámetros de direcciones. Se borran en el teléfono y otra vez en el servidor.
- El rol y la tienda los decide el servidor; una tienda inventada se descarta.
- Hay límites para que nadie lo llene: 30 envíos por persona cada 10 minutos, 60 entre todos los que no han entrado, 500 errores distintos sin sesión y 5,000 en total. El mismo error se agrupa y solo se cuenta.
- Se borran solos a los 90 días.

La versión publicada sale al final de la página "Más" para saber de qué versión es cada error.

## Entrar con Face ID / huella (passkeys)
- Cada equipo guarda una llave privada que nunca sale de él; el servidor (función `passkey`) solo guarda la llave pública (`public.passkeys`, sin acceso desde la app: RLS sin reglas).
- El servidor verifica el reto (de un solo uso, vence en 2 minutos), el origen, que se usó Face ID / huella (bandera UV), la firma y el contador antes de abrir la sesión.
- Las passkeys están atadas al dominio. Si la app se muda (p. ej. a Cloudflare), hay que añadir el origen nuevo en `ORIGINS` o en el secreto `PASSKEY_ORIGINS`, y cada quien la activa de nuevo.
- Los administradores siguen con la verificación diaria del Authenticator aunque entren con Face ID.

## Firma del patrono
- Solo cada administrador puede guardar o cambiar su propia firma.
- Cualquier usuario con perfil activo puede leerla (migración 0018), porque sale impresa en sus talonarios y certificaciones. Así se pinta también en documentos emitidos antes de guardar la firma.
- El documento sellado no cambia: solo el dibujo del PDF usa la firma guardada cuando el documento no trae imagen.
