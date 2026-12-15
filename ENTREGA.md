# StockPOS: guía de entrega

Esta guía es para el dueño o administrador del negocio. Explica cómo usar StockPOS en el día a día y qué hacer si algún día necesitas mantenerlo por tu cuenta.

## Qué es tuyo

| Parte | Dónde está | De quién es |
|---|---|---|
| **Los datos** (ventas, inventario, empleados, ponches, nómina, documentos) | Tu proyecto en **supabase.com** | Tuyos |
| **El código de la app** | Tu copia del repositorio en **github.com** | Tuya |
| **La página que se abre en el teléfono** | La publica tu proveedor (dirección `*.pages.dev`) | Del proveedor, mientras dé el servicio |

Guarda en un lugar seguro los correos y contraseñas de tu cuenta de Supabase y de tu cuenta de GitHub.

## 1. Primer día

1. Abre el enlace de la app.
2. Instálala en el teléfono:
   - **iPhone:** Compartir › **Añadir a pantalla de inicio**.
   - **Android:** menú › **Instalar app**.
3. Abre el correo de invitación y toca el enlace para escoger tu contraseña. Después entra con tu correo y esa contraseña.
4. La app te pide activar **Microsoft Authenticator**. Instálalo, escanea el código QR y escribe el número de 6 dígitos. Los administradores confirman su identidad así una vez al día.
5. Cambia tu contraseña en **Más › Configuración › Seguridad de tu cuenta**.
6. Si quieres, activa **Face ID / huella** desde ahí mismo o en **Más › Preferencias**.

## 2. Tareas comunes

- **Crear un empleado:** Más › **Empleados** › **Añadir empleado**. Pon su nombre, correo, tienda y sueldo por hora. Con **Que escoja su propia contraseña** marcado, le llega un correo y él pone su contraseña o PIN; tú no la ves.
- **Crear otro administrador:** en el mismo lugar, escoge el rol **Administrador**. Te recomendamos tener **al menos dos administradores**, por si uno pierde el acceso.
- **Desactivar a alguien que ya no trabaja:** Más › Empleados › tócalo › **Desactivar**. Sus datos y documentos se conservan.
- **Tiendas, IVU, color y ponches por NFC o QR:** Más › **Tiendas**.
- **Escoger qué pantalla abre la app:** Más › **Preferencias**.
- **Cambiar las pestañas de abajo:** Más › **Editar pestañas de abajo**.
- **Actualizar la app:** abajo en **Más** está la versión y el botón **Buscar actualización**.

## 3. Contraseñas y acceso

- **Cualquiera que olvide su contraseña o PIN** (empleado o administrador): en la pantalla de entrar escribe su correo y toca **¿Olvidaste tu contraseña o PIN?**. Le llega un enlace para escoger una nueva. Si tiene Authenticator, se lo pide para confirmar.
- **Mandarle el enlace a alguien:** Más › Empleados › tócalo › **Enviar enlace de contraseña**.
- **Si no llega el correo**, un administrador le puede poner una contraseña desde Empleados, o en supabase.com › tu proyecto › **SQL Editor** (con el correo y una contraseña temporal de al menos 10 caracteres, con letras y números):
  ```sql
  update auth.users
  set encrypted_password = extensions.crypt('Temporal2027x', extensions.gen_salt('bf')), updated_at = now()
  where email = 'correo.del.admin@ejemplo.com';
  ```
- **Un administrador perdió el teléfono con Authenticator:** en el SQL Editor:
  ```sql
  delete from auth.mfa_factors
  where user_id = (select id from auth.users where email = 'correo.del.admin@ejemplo.com');
  ```
  La próxima vez que entre, la app le pide escanear un código nuevo.

## 4. Si la app no abre o da error

- **"El servidor no responde ahora mismo":** espera unos minutos.
- **Si sigue el error:** entra a supabase.com y mira tu proyecto.
  - Si dice **Paused**, dale **Restore** y espera unos 5 minutos a que todo diga *Healthy*.
  - El plan gratis pausa los proyectos que pasan muchos días sin uso. Con uso diario no debería pasar.
- **Pantalla de bloqueo con un mensaje:** comunícate con tu proveedor.
- **Sin internet:** la app sigue vendiendo y ponchando en el dispositivo, y sube todo cuando vuelve la conexión.

## 5. Copia de seguridad

Al menos una vez al mes, saca una copia de tus datos. El plan gratis de Supabase no guarda copias descargables, así que se hace desde una computadora con Node instalado. La contraseña de la base de datos está en Project Settings › Database.

```bash
npx supabase login
```
```bash
npx supabase link --project-ref TU_PROYECTO
```
```bash
npx supabase db dump --data-only -f stockpos-datos.sql
```

Guarda ese archivo en un lugar privado. **No lo subas a GitHub**: tiene datos de tus empleados.

## 6. Si algún día tu proveedor deja de dar el servicio

Tienes todo para seguir por tu cuenta, gratis.

### Publicar tu copia de la app
1. Crea una cuenta gratis en **cloudflare.com**.
2. Ve a **Workers & Pages › Create › Pages › Connect to Git** y conecta tu cuenta de GitHub.
3. Escoge **tu** repositorio **StockPOS** y configura:
   - **Project name:** el nombre que quieras. Será tu dirección, por ejemplo `minegocio.pages.dev`.
   - **Build command:** `npm run build`
   - **Output directory:** `dist`
4. Dale **Save and Deploy**. En unos minutos la app está en tu dirección nueva, conectada a los mismos datos.

### Para que Face ID / huella funcione en la dirección nueva
1. En supabase.com › tu proyecto › **Edge Functions › Secrets**, añade:
   - **Nombre:** `PASSKEY_ORIGINS`
   - **Valor:** tu dirección completa, por ejemplo `https://minegocio.pages.dev`
2. Cada persona vuelve a registrar su Face ID / huella en **Preferencias**.

### Antes de cambiar de dirección
- **Avisa a tu equipo:** todos tienen que abrir el enlace nuevo y volver a añadir la app a la pantalla de inicio.
- **Documentos viejos:** los QR de los PDF ya emitidos apuntan a la dirección anterior.

### Licencia
La app revisa un interruptor de licencia en tu base de datos. Para dejarla activa siempre, entra a Supabase › **SQL Editor** y corre:
```sql
update private.license set status = 'active', trial_ends_at = null, message = null, updated_at = now() where id = 1;
```

### Cambios al código
Cualquier programador que conozca React y Supabase puede trabajar con tu copia. El archivo `README.md` explica cómo está hecha la app.

## Condiciones de la entrega

La app y su código se entregan **tal como están en la fecha de entrega**. El soporte, las mejoras y las actualizaciones futuras son aparte y solo si ambas partes lo acuerdan.
