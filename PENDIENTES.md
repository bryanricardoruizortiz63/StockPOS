# Arreglos pendientes de StockPOS

## Para después de que el comprador apruebe la prueba
- **Mudar la web a Cloudflare Pages** (gratis y permite uso comercial; Vercel gratis no). Pasos:
  - El dueño crea la cuenta de Cloudflare, conecta el repo de GitHub y, si quiere, un dominio propio.
  - Añadir `public/_redirects` con `/* /index.html 200` para que las rutas abran al recargar. Compilar sin `BASE_PATH` (ruta `/`).
  - Añadir la dirección nueva en Supabase › Authentication › URL Configuration.
  - Avisar: cada persona entra de nuevo en la dirección nueva y reinstala la app. Antes, confirmar que nadie tiene ventas sin subir. Los admins registran otra vez Face ID o huella (van atados a la dirección); Authenticator sigue igual.
  - Dejar GitHub Pages redirigiendo a la dirección nueva un tiempo, para que los QR de documentos ya emitidos sigan verificando.
- **Correos con Resend:** guardar los secretos `RESEND_API_KEY` y `MAIL_FROM` en Supabase.
- **Contraseñas filtradas:** si pasan al plan Pro de Supabase, activar "Prevent use of leaked passwords" en Authentication › Attack Protection. En el plan gratis no está disponible.
- **Apps de Android e iPhone con Capacitor** (ya instalado: `capacitor.config.ts`, id `com.stockpos.app`):
  - Añadir los proyectos `android/` e `ios/`; NFC nativo (para ponchar con sticker en iPhone), escáner nativo, Face ID/huella nativo (ya está el código) y notificaciones push.
  - **Android primero:** compilación automática del APK en GitHub Actions. Se puede instalar el APK directo (gratis) o publicar en Google Play ($25 una sola vez).
  - **iPhone después:** TestFlight o distribución privada (Apple Business Manager). Ambas requieren Apple Developer ($99 al año) y compilar en Mac con Xcode o en un servicio con Mac (GitHub Actions macOS, Codemagic). Mientras tanto, en iPhone se usa la app web instalada en la pantalla de inicio (gratis; sin NFC).
  - Decidir cómo llegan las actualizaciones (revisión de tienda o actualización en vivo) y revisar las reglas de pagos de Apple y Google si StockPOS se vende por suscripción.

**Ponche manual, página Más, categorías y escaneo continuo (7 dic 2026, publicado):** el empleado puede ponchar manual con razón si el QR o el sticker fallan (hora del servidor y aviso al admin); el botón Más abre una página propia; categorías como botones con "Añadir categoría"; no se puede empezar una venta sin turno de caja; escaneo continuo opcional en Vender e Inventario; inventario más cómodo en teléfono.

**Parte 5 hecha (7 dic 2026):** puntos 16, 18 y 19. Firma del admin (dibujada o foto) en certificaciones y talonarios; el reporte de cierre lleva líneas de "Entregó el turno" y "Recibido por". Correos formales con diseño y sin montos. PIN de documentos por empleado: el talonario (PDF por correo y descargado por el empleado) se abre solo con el PIN; el admin lo baja sin PIN. La función `send-email` se desplegó por primera vez y ahora solo envía a usuarios de StockPOS. **Falta:** guardar en Supabase los secretos `RESEND_API_KEY` y `MAIL_FROM` para que los correos salgan de verdad. Además, cada venta guarda el nombre y teléfono del cliente (si los dio), visible en el turno, el cierre, los reportes y la ficha del cliente.

**Parte 4 hecha (7 dic 2026):** puntos 13, 14 y 15 (opción gratis). Sincronización instantánea con Realtime, botón "Al día" quitado (solo sale un aviso si no hay internet o hay un error), registro de clientes en la caja y página Clientes con Excel, contactos .vcf para WhatsApp Business y botones de WhatsApp/Mensaje por cliente. También se quitó el pago con tarjeta: la caja cobra solo en efectivo y ATH Móvil con número de referencia (pedido del usuario). Promociones automáticas pagadas (Twilio, API de WhatsApp) y por correo quedan para más adelante si se piden.

**Parte 3 hecha (7 dic 2026):** puntos 10, 11 y 12 (tiempo libre, feriados y cierres, horarios en borrador y avisos al empleado). La foto de la excusa se guarda comprimida dentro de la solicitud (solo la ven el empleado y el admin), no en un bucket aparte. También se arregló un error de sincronización: los avisos que un empleado le manda al admin (por ejemplo, la corrección de ponche) no subían al servidor.

**Parte 2 hecha (4 dic 2026):** punto 8 (12/24 horas por usuario en Preferencias y zona horaria por tienda en Tiendas).

**Parte 1 hecha (3 dic 2026):** puntos 1, 3, 4, 5, 6, 7, 9 y 17, más el logo de StockPOS en el encabezado de los PDF. El punto 2 ya no aplica (el proyecto volvió a la cuenta personal y el conector funciona).

Lista para dividir y hacer por partes. Nada de esto está publicado todavía.

## Requiere acceso a Supabase (BS Security)

1. **Aplicar la migración de correcciones de ponche** (`supabase/migrations/0007_punch_corrections.sql`).
   La función ya está hecha en la app y probada en modo local (ver abajo), pero necesita esta tabla en el servidor antes de publicarse.
2. **Reconectar el conector de Supabase** en Claude con la organización de BS Security marcada, para poder aplicar cambios y revisar registros.

## Solo app (no tocan la base de datos)

3. **PDF: el pie de firma se superpone con la tabla** cuando el documento tiene más de una página.
   - Reservar espacio al fondo de cada página para el pie.
   - Pie mínimo: QR + código de verificación grande para escribir a mano + "Verifica en …/verificar · Página X de Y".
   - Quitar del pie el SHA-256 y la llave (siguen en el sistema y en la hoja "Verificación" del Excel).
4. **Aviso en Ponches de dónde ver el QR**: "Para mostrar el QR de ponche, autoriza la tableta de la tienda en Tiendas › Ponches: NFC y QR", con botón directo.
5. **Barra de abajo descentrada en el teléfono**: usa 5 columnas aunque el empleado tenga 4 botones; que use tantas columnas como botones.
6. **Zoom automático del iPhone** al escribir (campos de 15 px): poner los campos en 16 px en el teléfono para que la pantalla no quede desplazada.
7. **"Sesión inválida" al ponchar**: cerrar sesión en un dispositivo cierra la sesión de esa cuenta en todos.
   - Cerrar sesión solo en ese dispositivo (`signOut({ scope: 'local' })`).
   - Si una sesión vence o se cerró en otro lado, renovarla y reintentar; si no se puede, avisar "Tu sesión se cerró; vuelve a entrar".

8. **Formato de hora y zona horaria.**
   - Toda hora en **formato de 12 horas por defecto** (hoy los horarios se ven en hora militar, por ejemplo en el editor de horarios y en "Mi horario").
   - En **Configuración de cada usuario** (también empleados): elegir **12 o 24 horas**. Es una preferencia personal de cada quien.
   - **Zona horaria**: la fija el **administrador por tienda** (en Tiendas). Los empleados de esa tienda y la tableta de esa tienda usan esa zona automáticamente; el empleado no la cambia.
   - Hoy la zona está fija en Puerto Rico (America/Puerto_Rico, UTC−4) en el código: fechas, ponches, horarios, nómina, reportes y PDF. Hay que cambiar esos lugares (unos 15) para que usen la zona de la tienda.
   - La zona queda guardada en la tienda en la base de datos, así que se sincroniza a todos los dispositivos.
   - **Confirmado:** zona **por tienda**. Por defecto **Puerto Rico** (tiendas nuevas y las que ya existen), pero debe poder elegirse otra zona por si el negocio se extiende a otros lugares.

10. **Solicitudes de tiempo libre en Horarios** (nuevo; necesita una migración en Supabase).
   - El empleado, desde **Horarios / Mi horario**, pide un **día completo** o **unas horas** (desde–hasta), un día o varios.
   - Motivo a elegir: **Cita**, **Día libre / personal**, **Enfermedad**, u **Otro**.
   - **Explicación breve opcional** en todos los casos.
   - Si es **Enfermedad**: opción de **adjuntar una foto de la excusa** (opcional), tomada con la cámara o elegida de la galería.
   - El **administrador** ve las solicitudes pendientes, las aprueba o rechaza con una nota, y el empleado recibe un aviso.
   - Lo aprobado aparece en el horario de ese día ("Libre", "Cita 2:00–4:00 pm", "Enfermo") y en el calendario del admin, para que se vea quién falta.
   - Las fotos se guardan en almacenamiento privado de Supabase: solo las ven el empleado que la subió y el administrador.
   - **Decidido:** el admin elige **al aprobar** si ese tiempo **se paga o no**, y cuántas horas (por defecto las horas de su turno de ese día). Lo pagado sale en el talonario como línea aparte ("Licencia por enfermedad", "Día personal"); lo no pagado solo queda registrado.

11. **Días festivos y cierres que fija el administrador** (en Horarios).
   - El admin marca días sin trabajo: **feriados**, **cierre de la tienda**, inventario, etc., con un nombre ("Día de Reyes", "Cierre por inventario").
   - Puede ser para **una tienda o todas**, un día o varios.
   - Ese día aparece en el horario de todos como **"Cerrado · Día de Reyes"** y no se asignan turnos; si ya había turnos, la app avisa antes de guardar.
   - Opción de cargar de una vez los **feriados de Puerto Rico** del año (el admin decide cuáles aplican).
   - **Decidido:** el admin elige **al crear el día** si **se paga o no**, y cuántas horas (por defecto las horas del turno normal de cada empleado ese día). Lo pagado sale en el talonario como línea aparte ("Feriado: Día de Reyes").

12. **Notificaciones al empleado** (aviso dentro de la app; y por email si se activa el correo).
   - **Horario listo**: cuando el admin publica el horario de la semana o del periodo.
   - **Cambio en su horario**: qué día cambió y cómo ("Martes: 9:00 am–5:00 pm → 1:00–9:00 pm").
   - **Corrección de ponche aprobada o rechazada**, con la nota del admin. (Ya existe en la parte hecha del punto 9.)
   - **Solicitud de tiempo libre aprobada o rechazada** (punto 10).
   - **Día festivo o cierre nuevo** (punto 11).
   - **Talonario y certificación de empleo listos** (revisar que ya avisen igual).
   - Para que "horario listo" tenga sentido, el horario se guarda primero como **borrador** y el admin lo **publica**; los empleados no lo ven ni reciben aviso hasta publicarlo. Los cambios después de publicado avisan solos.
   - Más adelante: notificaciones push en el teléfono (requiere la app instalada y permiso del usuario).

13. **Sincronización instantánea y quitar el botón "Al día"** (necesita una migración en Supabase).
   - Hoy: lo que haces en un dispositivo **sube en menos de 1 segundo**, pero los otros dispositivos lo **bajan cada 20 segundos** (o al volver a la app o recuperar internet).
   - Cambio: usar **Supabase Realtime**. El servidor avisa a los demás dispositivos en cuanto hay un cambio y estos lo bajan al momento (1–2 segundos). Se mantiene una revisión de respaldo cada pocos minutos por si se perdió un aviso.
   - Realtime respeta la seguridad por fila: cada dispositivo solo recibe avisos de lo que ya puede ver (el empleado no recibe ventas de otros).
   - Migración: añadir las tablas a la publicación `supabase_realtime`.
   - **Quitar el botón "Al día"** de la barra de arriba. Solo aparece un aviso cuando hay un problema: **"Sin internet · 3 por subir"** o **"Error al sincronizar"**, para que el cajero sepa que hay ventas sin subir.
   - Costo: el plan gratis de Supabase incluye 200 conexiones simultáneas y 2 millones de mensajes al mes; una o varias tiendas pequeñas quedan muy por debajo. Gasta un poco más de batería en teléfonos que dejen la app abierta todo el día.

14. **Registro de clientes al vender** (necesita una migración en Supabase).
   - Al **iniciar cada venta**, la caja pide el **número de teléfono** del cliente.
   - Si el número **ya está registrado**, muestra su nombre y sigue. Si **no aparece**, pide **nombre y apellido** y lo registra.
   - El empleado puede **saltar este paso** ("Cliente no quiere dar datos") y vender normal; nunca bloquea la caja.
   - El **administrador lo activa o desactiva** en Configuración (por tienda).
   - Al registrar, preguntar **"¿Acepta recibir promociones por mensaje?"** (sí/no). La ley federal (TCPA) exige consentimiento para enviar promociones por texto; solo los que digan que sí entran en las listas de promociones.
   - Cada venta queda ligada al cliente: el admin ve su historial (visitas, total comprado, última compra).
   - Pantalla **Clientes** para el admin: buscar, editar, borrar (si el cliente lo pide), exportar.
   - Los empleados solo ven nombre y teléfono del cliente que están atendiendo, no la lista completa.

15. **Promociones a clientes registrados.** Opciones (por decidir):
   - **Gratis:** la app arma la lista de clientes que aceptaron promociones y la exporta como **contactos (.vcf)** para el teléfono del negocio. Con **WhatsApp Business** (app gratis) se crea una **lista de difusión** y se envía la promo con foto y enlace. También botón por cliente que abre WhatsApp o Mensajes con el texto ya escrito.
   - **Automático, con costo bajo:** mensajes de texto con Twilio (unos centavos por mensaje + registro A2P 10DLC obligatorio en EE. UU./PR con cargos iniciales y mensuales), o la API oficial de WhatsApp de Meta (cobra por cada mensaje de promoción).
   - **Email gratis:** Resend (3,000 correos al mes gratis), si además se pide el correo del cliente (opcional).
   - Cada promoción debe incluir cómo darse de baja ("Responde BAJA para no recibir más"), y la app marca al cliente como "no enviar".

16. **Firma del administrador en los documentos.**
   - En **Configuración del admin › Mi firma**: un recuadro para **firmar con el dedo o el Apple Pencil** (iPad, teléfono) o con el ratón en la computadora. Botones Borrar y Guardar.
   - También se puede **subir una foto** de la firma en papel (se le quita el fondo).
   - Se guarda una sola vez y se puede cambiar cuando quiera; se guarda junto con su nombre y **cargo** ("Gerente", "Dueño").
   - Se pone sola en: **certificaciones de empleo**, **talonarios**, **reportes de cierre de turno** y cualquier documento que diga "Firma del patrono". Si no hay firma guardada, el documento sale con la línea en blanco y la app lo recuerda.
   - La imagen de la firma es solo visual; la autenticidad la sigue dando el QR y el código de verificación. Al aprobar cada documento se registra **quién lo firmó y cuándo**.
   - La firma se guarda en almacenamiento privado: solo los administradores la ven y la usan. Si hay varios admins, cada uno tiene la suya y el documento lleva la de quien lo aprueba.
   - Más adelante (opcional): que el **empleado firme** también (recibido de talonario, solicitud de certificación).

17. **Ojito para ver la contraseña** en todos los campos de contraseña y PIN: inicio de sesión, configuración inicial, Configuración (cambiar contraseña) y Empleados (crear/cambiar contraseña). Botón con ícono de ojo que muestra u oculta lo escrito.

18. **Correos más profesionales** (talonario, certificación, cierre de turno y demás).
   - Hoy el correo del talonario dice "Hola Juan:" y muestra el **pago neto** en el mismo correo.
   - Cambiar a: saludo formal con nombre completo ("Estimado(a) Juan Pérez:"), texto cordial y breve, **sin montos ni datos sensibles** en el cuerpo del correo.
   - Diseño HTML con el nombre y color de la tienda, firma del negocio (nombre, dirección, teléfono) y nota de "Correo automático, no responder" con a quién contactar.
   - Ejemplo talonario: "Le informamos que su talonario de pago correspondiente al periodo del 1 al 15 de diciembre de 2026 está disponible. Puede verlo en StockPOS › Mis documentos. Para abrir el documento adjunto necesitará su PIN de documentos, disponible en la aplicación."
   - Revisar el mismo tono en la certificación de empleo y el reporte de cierre al admin.

19. **PIN para abrir los talonarios.**
   - El PDF del talonario que va por correo sale **protegido con un PIN**: sin el PIN no se abre.
   - El empleado ve su PIN **dentro de la app** (Mis documentos › "Ver mi PIN de documentos"), con su sesión iniciada. Nunca se envía en el mismo correo.
   - El PIN es **uno fijo por empleado** (no uno distinto por talonario), para que no tenga que buscarlo cada vez. El empleado puede cambiarlo; el admin puede generarle uno nuevo si lo olvida.
   - Con el PIN puede **ver, descargar e imprimir** el documento. Dentro de la app también pide el PIN antes de mostrar el talonario.
   - **Decidido:** solo en talonarios; la certificación de empleo va sin PIN.
   - Nota técnica: la protección por contraseña del PDF evita que lo abra quien reciba el correo por error, pero no es cifrado fuerte. Por eso el correo además deja de llevar el monto en el texto.

## Hecho, falta publicar

9. **Correcciones de ponche por el empleado** (en la rama `claude/gifted-hypatia-rqj7uy`, sin PR todavía):
   - El empleado ve sus ponches de los últimos 30 días y puede pedir corregir la hora de cualquiera, con razón opcional.
   - No cuenta hasta que el administrador la aprueba. El ponche original se queda guardado (firmado y encadenado).
   - El administrador ve "Correcciones pendientes" en Ponches y aprueba o rechaza con una nota; el empleado recibe un aviso.
   - La nómina y las horas usan la hora aprobada. Una solicitud decidida no se puede cambiar.
   - Probado: prueba automática + prueba en modo local (7.00 h → 7.50 h al aprobar 3:00 → 3:30 pm).
   - Para publicarla: aplicar primero la migración del punto 1.
