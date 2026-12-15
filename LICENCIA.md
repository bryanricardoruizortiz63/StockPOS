# Licencia y entrega al cliente

Guía para el proveedor de StockPOS (tú). Para el cliente está [ENTREGA.md](ENTREGA.md). Los usuarios de la app no ven ni pueden cambiar nada de esto.

## 1. Licencia: prueba, pausa o permanente

La licencia es una sola fila en el servidor (`private.license`). La app la revisa al abrir y cada minuto.

**Dónde se cambia:** supabase.com › proyecto **stockpos** › **SQL Editor** (menú izquierdo) › pega una orden › **Run**.

### Prueba hasta una fecha
Al llegar a la fecha, la app se bloquea sola. El `-04` es la hora de Puerto Rico.
```sql
update private.license set status = 'trial', trial_ends_at = '2027-01-31 23:59:00-04', message = null, updated_at = now() where id = 1;
```

### Pausar ahora mismo
Todos ven una pantalla de bloqueo con tu mensaje en menos de un minuto.
```sql
update private.license set status = 'suspended', message = 'Servicio en pausa. Comunícate con tu proveedor para reactivarlo. Tus datos están guardados.', updated_at = now() where id = 1;
```

### Permanente (o reactivar después de una pausa)
```sql
update private.license set status = 'active', trial_ends_at = null, message = null, updated_at = now() where id = 1;
```

### Ver cómo está
```sql
select * from private.license;
```

**Importante:**
- Pausar o vencer **no borra datos**. Solo bloquea el acceso. Al reactivar, todo sigue igual.
- La licencia vale para **todo el proyecto de Supabase** (todas sus tiendas y usuarios).
- En el plan gratis, Supabase pausa el proyecto si pasa días sin uso. Si pasa, entra a supabase.com y dale **Restore**. Espera unos minutos a que todo diga *Healthy*. El plan Pro (unos $25/mes) no se pausa.

## 2. Darle la cuenta de administrador al cliente

La pantalla de "crear el primer administrador" sale **solo una vez**, cuando el proyecto no tiene ningún admin. Este proyecto ya tiene uno (tú), así que al cliente se le crea la cuenta desde la app.

### Pasos
1. Entra a la app con tu cuenta de admin.
2. Ve a **Más › Empleados › Añadir empleado**.
3. Escribe el nombre y el correo del cliente, escoge el rol **Administrador** y marca sus tiendas.
4. Deja marcado **Que escoja su propia contraseña**. Le llega un correo y él pone la suya: tú nunca la ves.
5. Envíale el enlace de la app.

Para que salgan esos correos hay que configurar el correo de Supabase una vez (ver sección 5).

### Lo que hace el cliente la primera vez
1. Abre el correo de invitación, toca el enlace y escoge su contraseña.
2. Abre el enlace de la app y entra. En el iPhone: **Compartir › Añadir a pantalla de inicio**. En Android: **Instalar app**.
3. La app le pide activar la verificación del día con **Microsoft Authenticator** (escanea el código QR). Es obligatorio para los administradores.
4. Cambia la contraseña en **Más › Configuración**.
5. Si quiere, añade **Face ID / huella** desde la oferta que sale o en **Preferencias**.

### Después
- **Si el cliente es el dueño del negocio:** tú puedes quedarte como admin para dar soporte, o desactivarte en **Empleados**. Aunque te desactives, la licencia la sigues controlando tú desde Supabase.
- **Los empleados:** los crea el cliente desde **Empleados › Añadir empleado**, con el rol Empleado y un PIN o contraseña.

## 3. Si al admin se le olvida la contraseña

Lo normal: en la pantalla de entrar escribe su correo y toca **¿Olvidaste tu contraseña o PIN?**. Le llega un enlace. Los empleados igual. Si eso no funciona:

**Si hay otro admin** (por ejemplo, tú): entra a **Más › Empleados**, toca al admin que la olvidó, ponle una contraseña temporal y guarda. Se la das por teléfono o en persona, y la cambia en **Más › Configuración**.

**Si es el único admin:** se cambia desde Supabase › **SQL Editor**. Cambia el correo y la contraseña temporal (al menos 10 caracteres, con letras y números):
```sql
update auth.users
set encrypted_password = extensions.crypt('Temporal2027x', extensions.gen_salt('bf')), updated_at = now()
where email = 'correo.del.admin@ejemplo.com';
```

**Si además perdió el teléfono con Microsoft Authenticator**, bórrale la verificación. La próxima vez que entre, la app le pide escanear un QR nuevo:
```sql
delete from auth.mfa_factors
where user_id = (select id from auth.users where email = 'correo.del.admin@ejemplo.com');
```

Por seguridad, la app no tiene "olvidé mi contraseña" por correo: en el login dice que se la pidan al administrador.

## 4. Un cliente nuevo con su propio negocio

Cada negocio separado necesita **su propio proyecto de Supabase y su propia copia publicada** de la app. Así sus datos y su licencia quedan aparte de los demás. En esa copia nueva, la primera vez que se abre el enlace sale la pantalla **"Configurar StockPOS"**. Ahí el cliente crea su administrador y su primera tienda. Si vas a montar uno, pídeme ayuda y lo preparo.

## 5. Configurar los correos de contraseña (una sola vez)

Supabase solo manda correos a los miembros del equipo si no se configura un servidor de correo. Se puede hacer gratis con una cuenta de Gmail del negocio.

### a. Gmail
1. Crea (o usa) una cuenta de Gmail del negocio, por ejemplo `stockpos.minegocio@gmail.com`.
2. Activa la verificación en 2 pasos: myaccount.google.com › Seguridad.
3. Crea una **contraseña de aplicación**: myaccount.google.com › Seguridad › Contraseñas de aplicaciones › nombre "Supabase". Copia las 16 letras.

### b. Supabase › Authentication › Emails › SMTP Settings
- **Enable custom SMTP:** activado
- **Sender email:** el Gmail del negocio
- **Sender name:** el nombre del negocio
- **Host:** `smtp.gmail.com`
- **Port:** `465`
- **Username:** el Gmail del negocio
- **Password:** las 16 letras de la contraseña de aplicación

Gmail permite unos 500 correos al día, más que suficiente.

### c. Supabase › Authentication › URL Configuration
- **Site URL:** `https://stockpos.pages.dev`
- **Redirect URLs:** añade `https://stockpos.pages.dev/**` y `https://bryanricardoruizortiz63.github.io/StockPOS/**`

### d. Supabase › Authentication › Emails › Templates › **Reset Password**
**Subject:** `StockPOS: escoge tu contraseña`

**Body:**
```html
<h2>StockPOS</h2>
<p>Toca el botón para escoger tu contraseña. Si no lo pediste, ignora este correo.</p>
<p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery" style="background:#2b3a52;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;display:inline-block">Escoger mi contraseña</a></p>
<p style="color:#666;font-size:13px">El enlace sirve una sola vez.</p>
```

### e. Que el enlace dure más (para invitaciones)
Supabase › Authentication › **Sign In / Providers** › Email › **Email OTP Expiration**: `86400` (24 horas). Por defecto es 1 hora.
