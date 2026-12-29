# eXeViewer

[English version](README.md) · [Prueba eXeViewer online](https://exelearning.github.io/exeviewer/)

Visualiza contenidos generados con eXeLearning directamente en tu navegador.

## Descripción

eXeViewer es una aplicación web que se ejecuta en el cliente y permite visualizar contenido exportado desde [eXeLearning](https://exelearning.net/) sin necesidad de tener tu propio alojamiento web.

eXeViewer abre el fichero en tu navegador y guarda una copia local para volver a abrirlo sin conexión cuando hay espacio disponible. Los scripts del autor y del estilo se ejecutan en un marco aislado. Pueden comunicarse con otros sitios.

## Características

- Carga ficheros `.zip` o `.elpx` desde tu dispositivo (arrastrándolos o seleccionándolos)
- Carga contenido desde una URL (enlaces directos a ficheros `.zip` o `.elpx`)
- Admite enlaces compartidos de Nextcloud, ownCloud y Dropbox
- Soporte para Google Drive
- Genera enlaces para compartir cuando visualizas contenido cargado desde URL
- Descompresión en segundo plano y restauración del último curso desde IndexedDB
- Navegación completa con soporte para HTML, CSS, JavaScript, imágenes y multimedia
- Interfaz adaptable al dispositivo (_responsive design_)
- Modo oscuro (preferencia del sistema)
- Soporte multilingüe
- Instalable como aplicación web progresiva (PWA) para usarla sin conexión (_offline_)

## Uso

### Cargar contenido desde tu dispositivo

1. Abre eXeViewer en tu navegador
2. Arrastra un fichero `.zip` o `.elpx` a la zona de carga, o haz clic en "Seleccionar fichero"
3. El contenido se extraerá y se mostrará en el navegador

El visor procesa el archivo localmente. Los vídeos externos y los enlaces a otros sitios necesitan conexión.

### Cargar contenido desde una URL

1. Pega un enlace directo a un fichero `.zip` o `.elpx` en el campo de URL
2. Haz clic en "Cargar"
3. El fichero se descargará y se mostrará en el navegador

Funciona con:
- Enlaces directos a ficheros .zip o .elpx en cualquier servidor
- Enlaces compartidos de Nextcloud, ownCloud y Dropbox
- Enlaces compartidos de Google Drive

### Soporte de Google Drive

Los enlaces de Google Drive funcionan directamente mediante un proxy integrado (`github-proxy.exelearning.dev`). Los archivos deben estar compartidos públicamente ("Cualquier persona con el enlace"). Para autoalojar este Cloudflare Worker, ver `docs/github-proxy-worker.js`.

Si necesitas una alternativa (por ejemplo, si el proxy integrado no está disponible o tienes limitaciones de tamaño) puedes desplegar un proxy de Google Apps Script y configurarlo como respaldo.

**Configuración del proxy de Google Apps Script (alternativa opcional):**

1. Ve a [script.google.com](https://script.google.com) y crea un nuevo proyecto
2. Reemplaza el código por defecto con el código del proxy (ver `docs/gas-proxy.js`)
3. Haz clic en **Implementar** > **Nueva implementación**
4. Selecciona **Aplicación web** como tipo
5. Configura "Ejecutar como" a **Yo** y "Quién tiene acceso" a **Cualquiera**
6. Haz clic en **Implementar** y autoriza los permisos
7. Copia la URL de implementación (termina en `/exec`)
8. Edita `js/config.js` y establece `gasProxyUrl` con tu URL de implementación:
   ```javascript
   window.exeViewerConfig = {
       gasProxyUrl: 'https://script.google.com/macros/s/TU_ID_DE_SCRIPT/exec'
   };
   ```

**Limitaciones del proxy GAS de respaldo:**
- Tamaño máximo de archivo: 100 MB (límite de Google Apps Script)
- El proxy usa las cuotas de tu cuenta de Google

### Descargar y compartir contenido

Cuando cargas contenido desde una URL, aparecen dos botones en la barra superior:
- **Descargar**: Guarda el fichero original .zip o .elpx que se ha cargado desde la URL
- **Compartir**: Genera un enlace directo que cualquiera puede usar para ver el contenido a través de eXeViewer

**Esto resuelve un problema común**: muchos usuarios de eXeLearning crean contenido pero no tienen dónde publicarlo. Con eXeViewer:

1. Sube tu fichero `.zip` o `.elpx` a un servicio en la nube (Nextcloud, ownCloud, Dropbox o cualquier servidor)
2. Genera un enlace para compartir desde tu servicio en la nube
3. Pega el enlace en eXeViewer
4. Haz clic en el botón "Compartir" para obtener una URL del visor
5. Comparte esa URL con quien quieras

El enlace funcionará mientras el fichero original permanezca en la dirección especificada.

## Instalación

eXeViewer es una aplicación HTML/CSS/JavaScript estática. Se ejecuta completamente en el navegador y no requiere Node.js, Bun ni ningún entorno de ejecución del lado del servidor en producción.

### Despliegue en un servidor web

Sube los siguientes ficheros y carpetas a cualquier servidor web:

```
index.html
manifest.json
sw.js
css/
js/
lang/
img/
vendor/
```

La aplicación funcionará en:
- Apache (XAMPP, alojamiento compartido, etc.)
- Nginx
- GitHub Pages
- Netlify
- Vercel
- Cualquier servidor que pueda servir ficheros estáticos por HTTP/HTTPS

La [versión online](https://exelearning.github.io/exeviewer/) se despliega en GitHub Pages automáticamente al publicar una versión (_release_).

Para que la opción de compartir funcione, la aplicación se debe servir por HTTPS (o HTTP en localhost).

### Docker

Se publica una imagen precompilada en Docker Hub y en el GitHub Container Registry con cada nueva versión. Usa nginx sobre Alpine Linux (~8 MB de imagen base).

#### Inicio rápido

```bash
docker run -p 8888:80 exelearning/exeviewer:latest
```

Alternativa con GitHub Container Registry:

```bash
docker run -p 8888:80 ghcr.io/exelearning/exeviewer:latest
```

Abre `http://localhost:8888` en tu navegador.

#### Docker Compose (recomendado)

Descarga el `docker-compose.yml` incluido y la plantilla de configuración:

```bash
curl -O https://raw.githubusercontent.com/exelearning/exeviewer/main/docker-compose.yml
curl -O https://raw.githubusercontent.com/exelearning/exeviewer/main/.env.dist
cp .env.dist .env
```

Edita `.env` si necesitas personalizar algún parámetro (por ejemplo, la URL del proxy de Google Drive) y arranca el contenedor:

```bash
docker compose up -d
```

#### Configuración mediante variables de entorno

En lugar de editar `js/config.js`, los despliegues con Docker se configuran mediante variables de entorno, ya sea en el fichero `.env` o en el bloque `environment:` de tu fichero Compose:

| Variable | Valor por defecto | Descripción |
|---|---|---|
| `GAS_PROXY_URL` | _(vacío)_ | URL del proxy de Google Apps Script usado como respaldo si el proxy integrado falla al descargar de Google Drive |
| `AUTO_RESTORE_CONTENT` | `true` | Restaurar el último contenido visto al cargar la página |
| `OPEN_EXTERNAL_LINKS_IN_NEW_WINDOW` | `true` | Abrir los enlaces externos en una pestaña nueva |
| `VALIDATE_EXE_CONTENT` | `true` | Rechazar ZIP que no sean paquetes eXeLearning válidos |
| `ALLOW_DOWNLOAD_BY_DEFAULT` | `true` | Mostrar el botón de descarga activado por defecto en el diálogo de compartir |
| `TEACHER_MODE` | `false` | Ofrecer el selector de capa docente de eXeLearning por defecto (cuando no hay parámetro `?exe-teacher` en la URL) |
| `EMBED_MODE` | `false` | Mostrar solo el paquete indicado con `?url=`, sin la interfaz de eXeViewer (ver "Modo incrustado") |
| `EMBED_LANGUAGE` | _(vacío)_ | Idioma de los mensajes del modo incrustado (p. ej. `es`), salvo que el enlace lleve `?lang=`. Vacío lo detecta automáticamente |

Las variables no definidas en `.env` conservan sus valores por defecto; solo es necesario incluir las que se quieran cambiar.

#### HTTPS

Usa HTTPS al publicar eXeViewer o `localhost` para desarrollar. La instalación y el uso sin conexión dependen del Service Worker. La lectura de un fichero local funciona también con el Service Worker desactivado.

En despliegues en producción, asegúrate de que TLS se termina antes de que la petición llegue al navegador. Lo más habitual es un proxy inverso delante del contenedor (Nginx, Traefik, Caddy, etc.), pero también funcionan los balanceadores de carga o cualquier otro punto de terminación TLS.

### Ejecución local sin servidor web

Si no tienes un servidor web instalado, puedes usar el `server.js` incluido:

#### Usando Bun

```bash
# Instalar Bun (si no está instalado)
# Windows (PowerShell)
powershell -c "irm bun.sh/install.ps1 | iex"

# macOS/Linux
curl -fsSL https://bun.sh/install | bash

# Iniciar el servidor
bun run start
```

#### Usando Node.js

```bash
# Requiere Node.js v18+
node server.js
```

Después abre `http://localhost:3000` en tu navegador.

### Cambiar el puerto

```bash
# Bun
PORT=8080 bun run server.js

# Node.js
PORT=8080 node server.js

# Windows (PowerShell)
$env:PORT=8080; bun run server.js
```

## Instalación como aplicación web progresiva (PWA)

eXeViewer se puede instalar como una aplicación independiente en tu dispositivo. Una vez instalada:

- Aparece en el lanzador de aplicaciones o menú de inicio
- Se abre en su propia ventana (sin interfaz del navegador)
- Funciona sin conexión (_offline_)

**Nota**: Cuando se ejecuta como PWA instalada, la aplicación se ejecuta localmente en tu dispositivo. Esto significa que no puedes generar enlaces para compartir, ya que esos enlaces necesitan apuntar a una instancia de eXeViewer accesible públicamente. Para la funcionalidad de compartir, usa eXeViewer en la red (una instancia alojada en un servidor).

### Escritorio (Chrome, Edge)

1. Abre eXeViewer en tu navegador
2. Haz clic en el icono de instalación en la barra de direcciones (o en el menú de tres puntos > "Instalar eXeViewer")
3. Confirma la instalación

### Escritorio (Firefox)

Firefox no soporta la instalación de PWA de forma nativa. Usa la extensión [PWAs for Firefox](https://addons.mozilla.org/firefox/addon/pwas-for-firefox/).

### Android (Chrome)

1. Abre eXeViewer en Chrome
2. Toca el menú de tres puntos
3. Selecciona "Añadir a pantalla de inicio" o "Instalar aplicación"

### iOS (Safari)

1. Abre eXeViewer en Safari
2. Toca el botón Compartir
3. Toca "Añadir a pantalla de inicio"

## Para desarrolladores

### Distribución y pruebas del lector

La aplicación incluye el lector. Para actualizarlo, compila los dos componentes en una copia de eXeLearning y guarda primero los resultados revisados en un commit local del núcleo. `sync:reader` fija esa revisión. `verify:reader` comprueba cada fichero con `scripts/reader-lock.json` y ejecuta el verificador multimedia sin conexión. Si le pasas una copia del núcleo también compara sus ficheros.

```sh
(cd ../exelearning && bun run bundle:external-media && bun scripts/build-package-reader.ts)
npm run sync:reader -- ../exelearning
npm run verify:reader -- ../exelearning
npm run verify:reader
```

Las pruebas usan Node, la biblioteca estándar de Python 3 para los ZIP de ejemplo y Playwright. Tras ejecutar `npm ci --ignore-scripts` y `npx --no-install playwright install chromium firefox webkit`, usa `npm test`, `BROWSER=firefox npm test` y `BROWSER=webkit npm test`. Las pruebas sirven la aplicación bajo un subdirectorio y bloquean los Service Workers para comprobar que el visor funciona de forma independiente.

### Funcionamiento y configuración

1. El Service Worker (`sw.js`) guarda y actualiza la aplicación. Las páginas de los cursos nunca se publican en rutas del servidor.

2. `js/zip.worker.js` descomprime el fichero con el lector de eXeLearning. Los límites de lectura son 250 MiB comprimidos, 500 MiB descomprimidos y 5.000 ficheros. En equipos con poca memoria un proyecto puede agotar los recursos antes de llegar al límite.

3. `js/course.js` abre el HTML exportado en un marco con origen opaco. Los iconos, las extensiones de MathJax y las fuentes proceden del paquete. El visor gestiona el historial y las pestañas. El reproductor multimedia compartido coloca los vídeos compatibles en su espacio dentro de la página.

4. **Gestión de URLs**: Para enlaces de servicios en la nube, la aplicación transforma las URLs de compartir en URLs de descarga directa antes de hacer la petición.

5. IndexedDB conserva un único archivo original por instalación. Si la versión anterior guardó solo ficheros extraídos, estos siguen siendo legibles hasta que borres o sustituyas el curso. No se puede descargar el original a partir de esos ficheros. Si falla el guardado, el curso sigue abierto y se muestra un aviso. Esta opción desactiva la restauración automática en `js/config.js`.
   ```javascript
   window.exeViewerConfig = {
       autoRestoreContent: false
   };
   ```

6. **Gestión de enlaces externos**: Los enlaces externos del contenido se abren por defecto en ventana/pestaña nueva. Eso evita problemas cuando el contenido se muestra en un iframe. El comportamiento se puede cambiar en `js/config.js`:
   ```javascript
   window.exeViewerConfig = {
       openExternalLinksInNewWindow: false
   };
   ```

7. La validación predeterminada comprueba la estructura de una exportación web antigua o moderna. Para un ZIP con HTML genérico puedes desactivarla con esta opción. Los proyectos `.elp` antiguos se deben exportar como sitio web desde eXeLearning.
   ```javascript
   window.exeViewerConfig = {
       validateExeContent: false
   };
   ```

8. **Botón de descarga**: Cuando el contenido se carga desde una URL y se genera un enlace para compartir, los usuarios pueden habilitar opcionalmente un botón de descarga para los destinatarios. La casilla "Botón de descarga" del modal para compartir añade un parámetro `download=1` a la URL compartida. Puedes establecer el estado inicial de la casilla en `js/config.js`:
   ```javascript
   window.exeViewerConfig = {
       allowDownloadByDefault: false
   };
   ```

9. **Proxy de Google Drive**: Google Drive funciona por defecto mediante un proxy integrado. Opcionalmente, configura la URL de un proxy de Google Apps Script para usarlo como respaldo si el proxy integrado falla. Consulta la sección "Soporte de Google Drive" más arriba para las instrucciones de configuración:
   ```javascript
   window.exeViewerConfig = {
       gasProxyUrl: 'https://script.google.com/macros/s/TU_ID_DE_SCRIPT/exec'
   };
   ```

10. **Modo docente**: los paquetes de eXeLearning ocultan el contenido exclusivo del profesorado por defecto y solo ofrecen el selector de "capa docente" cuando la URL del paquete incluye `?exe-teacher=1`. eXeViewer añade ese parámetro al paquete incrustado cuando el modo docente está activo (entonces aparece el selector, pero permanece **desactivado** hasta que la persona lo active). Se controla, por orden de prioridad, mediante:
    - el parámetro `?exe-teacher=1` en la URL de la página de eXeViewer (`?exe-teacher=0` lo fuerza a desactivado; también se aceptan los alias `?teacher-mode` y `?exe-teacher-toggler`), y
    - el valor por defecto `teacherMode` (false) de la configuración, para visitas sin ese parámetro:
      ```javascript
      window.exeViewerConfig = {
          teacherMode: true
      };
      ```
    Al compartir contenido cargado desde una URL, el diálogo de compartir incluye una casilla "Selector docente" que añade `&exe-teacher=1` al enlace generado.

    **Modo presentación**: la casilla "Modo presentación" del diálogo de compartir añade `&exe-presentation=1` al enlace, y el contenido se abrirá en el modo presentación de eXeLearning: `←`/`RePág` y `→`/`AvPág` cambian de página y `M` muestra u oculta el menú. Si la página tiene contenido para docentes y se ha marcado "Mostrar contenido para docentes" (`exe-teacher=1`), `T` lo muestra u oculta. Se puede combinar con otros parámetros, como `fullscreen=1`. Solo lo admiten los sitios web exportados con eXeLearning 4.0.6 o posterior; el resto de paquetes lo ignoran.

11. **Modo incrustado**: para instalaciones que solo muestran contenido, sin la interfaz de eXeViewer, activa `embedMode` en `js/config.js` (`EMBED_MODE=true` en Docker):
    ```javascript
    window.exeViewerConfig = {
        embedMode: true
    };
    ```
    Después abre `index.html?url=<URL del paquete>` directamente en una ventana completa, o incrústalo con un `<iframe>`:
    ```html
    <iframe src="https://visor.example.com/?url=https%3A%2F%2Fexample.com%2Fcontenido.elpx"
            width="100%" height="600" allowfullscreen></iframe>
    ```
    En modo incrustado:
    - La barra superior nunca se muestra, como con `?fullscreen=1`.
    - Solo `?url=` carga contenido: no hay logotipo, descripción, zona para soltar archivos, selector de archivos, campo "Cargar desde URL", pie ni selector de idioma.
    - Mientras se descarga y procesa el paquete solo se ve el indicador de carga, centrado. Los errores aparecen en el mismo lugar: la falta de `?url=`, o un simple "No se ha podido cargar el contenido de la URL." para todo lo demás (una URL mal formada o inaccesible, o un fallo de descarga o procesamiento).
    - No se restaura el contenido anterior guardado en el navegador.
    - No se muestra el aviso de "nueva versión disponible". La nueva versión se aplica en la siguiente carga sin otras páginas de la instalación abiertas (así nunca se cambia de versión una página en uso).
    - No hay selector de idioma. El idioma de los mensajes (carga, errores) es, por orden de prioridad:
      - el parámetro `lang` del enlace, p. ej. `?url=…&lang=es` (se admite una región como `es-ES`). Útil en sitios en varios idiomas, donde cada página pasa el suyo;
      - el ajuste `embedLanguage` (`EMBED_LANGUAGE` en Docker):
        ```javascript
        window.exeViewerConfig = {
            embedMode: true,
            embedLanguage: 'es'
        };
        ```
      - si no, se detecta automáticamente (el último idioma elegido en eXeViewer o, si no, el del navegador).

      Se ignoran los idiomas que no estén en `availableLanguages`. Un idioma fijado por el enlace o por `embedLanguage` no cambia la preferencia de idioma guardada por el usuario.

    **Un solo paquete a la vez por navegador**: dos contenidos incrustados de la misma instalación abiertos a la vez (aunque sea en pestañas distintas) se interfieren; gana el último cargado. Si hace falta, usa instalaciones distintas.

### Añadir un nuevo idioma

1. Copia `lang/en.json` a `lang/XX.json` (donde `XX` es el código ISO 639-1)

2. Traduce los valores en el nuevo fichero (mantén las claves sin cambios). El campo `language.name` debe contener el nombre del idioma en su forma nativa (por ejemplo, "Français" para francés):
   ```json
   "language": {
       "label": "Langue",
       "name": "Français"
   }
   ```

3. Añade el código del idioma a `availableLanguages` en `js/config.js`:
   ```javascript
   window.exeViewerConfig = {
       availableLanguages: ['en', 'es', 'XX']
   };
   ```

### Estructura del proyecto

```
exeviewer/
├── index.html              # Página principal de la aplicación
├── manifest.json           # Manifiesto PWA
├── sw.js                   # Service Worker
├── server.js               # Servidor de desarrollo (Bun/Node.js)
├── package.json            # Configuración del proyecto
├── Dockerfile              # Definición de la imagen Docker
├── nginx.conf              # Configuración de nginx para la imagen Docker
├── docker-compose.yml      # Ejemplo de Docker Compose
├── .env.dist            # Plantilla de variables de entorno para despliegues Docker
├── docker/
│   └── entrypoint.sh       # Genera js/config.js a partir de variables de entorno al arrancar
├── css/
│   └── styles.css          # Estilos personalizados
├── js/
│   ├── app.js              # Lógica principal de la aplicación
│   ├── config.js           # Configuración del despliegue (sobreescribe los valores por defecto de app.js)
│   ├── course.js           # Apertura, historial y almacenamiento
│   ├── i18n.js             # Módulo de internacionalización
│   └── zip.worker.js       # Web Worker para extracción ZIP
├── lang/
│   ├── en.json             # Traducciones en inglés
│   └── es.json             # Traducciones en español
├── img/                    # Iconos e imágenes
├── vendor/                 # Bibliotecas de terceros
│   ├── bootstrap/          # Bootstrap 5.3.2
│   ├── bootstrap-icons/    # Bootstrap Icons 1.11.1
│   └── exelearning/        # PackageReader + External Media
└── scripts/
    └── generate-icons.js   # Script de generación de iconos (requiere Node.js + sharp)
```

## Licencia

Copyright (C) 2026 [Ignacio Gros](https://www.gros.es)

Este programa es software libre: puedes redistribuirlo y/o modificarlo bajo los términos de la Licencia Pública General Affero de GNU publicada por la Free Software Foundation, ya sea la versión 3 de la Licencia, o (a tu elección) cualquier versión posterior.

Este programa se distribuye con la esperanza de que sea útil, pero SIN NINGUNA GARANTÍA; sin siquiera la garantía implícita de COMERCIABILIDAD o APTITUD PARA UN PROPÓSITO PARTICULAR. Consulta la Licencia Pública General Affero de GNU para más detalles.

Deberías haber recibido una copia de la Licencia Pública General Affero de GNU junto con este programa. Si no, consulta <https://www.gnu.org/licenses/>.

## Créditos

### Bibliotecas de terceros

- [Bootstrap](https://getbootstrap.com/) v5.3.2 - Copyright 2011-2023 The Bootstrap Authors - Licencia MIT
- [Bootstrap Icons](https://icons.getbootstrap.com/) v1.11.1 - Copyright 2019-2023 The Bootstrap Authors - Licencia MIT
- [eXeLearning](https://github.com/exelearning/exelearning) — PackageReader & External Media (AGPL-3.0)
- [fflate](https://github.com/101arrowz/fflate) v0.8.4 - Copyright 2026 Arjun Barrett - Licencia MIT

### Proyectos relacionados

- [eXeLearning](https://exelearning.net/) - Tu editor de recursos educativos interactivos gratuito y de código abierto
- El logotipo de eXeViewer pertenece a eXeLearning
