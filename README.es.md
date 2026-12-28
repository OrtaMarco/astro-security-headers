# astro-security-headers

Cabeceras de seguridad para Astro que de verdad llegan al navegador —en SSR **y** en páginas
prerenderizadas/estáticas— y un comando que califica el resultado de tu sitio desplegado.

*English version: [README.md](./README.md).*

## Instalación

Requiere Node >= 22.12.0. En tu proyecto de Astro:

```bash
npm install astro-security-headers
```

Para calificar un sitio desplegado sin añadir el paquete a un proyecto:

```bash
npx astro-security-headers check https://tu-sitio.example
```

### Ejecutar la CLI desde un checkout local

Para trabajar en el código o probar cambios aún sin versión. Requiere Node >= 22.23.4. Desde la raíz
del repositorio:

```bash
npm ci
npm run build   # compila src/ en dist/
node dist/cli.js check https://tu-sitio.example
```

`dist/` no está en el repositorio, así que vuelve a compilar tras cambiar o actualizar el código.
`node dist/cli.js --help` muestra las opciones.

## Uso en Astro

Con el paquete instalado en tu proyecto:

```js
// astro.config.mjs
import { defineConfig } from 'astro/config';
import securityHeaders from 'astro-security-headers';

export default defineConfig({
  integrations: [securityHeaders({ csp: 'astro' })],
});
```

## Por qué

Un sitio puede salir a producción sin ninguna cabecera de seguridad y nada avisa. Formas típicas:

- Tu middleware las pone, pero **las páginas prerenderizadas no pasan por el middleware**: las
  sirve antes el adaptador o el hosting.
- Tu middleware hace `return` temprano por otra función (modo mantenimiento, redirecciones) antes
  de llegar al bloque de cabeceras.
- Activas [`security.csp`](https://docs.astro.build/en/reference/configuration-reference/#securitycsp)
  de Astro y un middleware que sólo pone *su* CSP «si la ruta no trae una» pierde en silencio
  `frame-ancestors`, `object-src`, `base-uri` y `upgrade-insecure-requests`. Una CSP en `<meta>`
  ni siquiera puede llevar `frame-ancestors`.

## Qué hace

| Modo | Cómo se entregan las cabeceras |
|---|---|
| SSR (cualquier adaptador) | Un middleware (`order: 'pre'`) pone las cabeceras en toda respuesta, sin pisar lo que la ruta ya fijó, y **fusiona** la CSP de Astro con las directivas que faltan. |
| Estático → Netlify / Cloudflare Pages | Escribe `_headers` en la salida del build. |
| Estático → Vercel | Escribe `headers` en `vercel.json` (opt-in). |
| Build SSR con `@astrojs/node` + páginas prerenderizadas | Escribe el `_headers.json` que el adaptador lee con `staticHeaders: true`. |

**No** calcula hashes de scripts/estilos: eso lo hace `security.csp` de Astro. Con `csp: 'astro'`
este paquete activa esa opción y *completa* la política que Astro produce.

## Presets

`balanced` (por defecto) y `strict`; la tabla completa está en el [README en inglés](./README.md#presets).
`strict` pide HSTS **preload**, difícil de deshacer: lee [hstspreload.org](https://hstspreload.org) o
usa `hsts: { preload: false }`.

## Opciones

```ts
securityHeaders({
  preset: 'balanced',                 // 'balanced' | 'strict' | 'off'
  csp: 'astro',                       // undefined | false | 'astro' | { directives, reportOnly, reportUri }
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: false }, // o false
  headers: { 'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': false }, // false quita
  routes: { '/embed/*': { 'X-Frame-Options': false, 'Content-Security-Policy': 'frame-ancestors *' } },
  static: { headersFile: true, vercel: false, node: true },
});
```

- `csp` sin definir: sólo las directivas que no dependen del contenido de la página.
- `csp: 'astro'`: activa `security.csp` y la completa; en conflicto gana lo de Astro.
- `csp: { directives, reportOnly }`: política escrita a mano; `reportOnly` envía `…-Report-Only`.
- `csp: false`: sin CSP.

### Con `@astrojs/node`

```js
adapter: node({ mode: 'standalone', staticHeaders: true }),
integrations: [securityHeaders({ csp: 'astro' })],
```

Sin `staticHeaders: true` el adaptador sirve las páginas prerenderizadas **sin** estas cabeceras.

### Vercel

`static.vercel: true` escribe `headers` en el `vercel.json` del proyecto. Si ya tiene un arreglo
`headers`, no lo toca y avisa; `static.vercel: 'replace'` lo reemplaza (el resto de claves se conserva).

## `check`: califica un sitio desplegado

```bash
npx astro-security-headers check https://example.com --min B
```

Desde un checkout local ya compilado, usa `node dist/cli.js` en lugar de `npx astro-security-headers`.

Opciones: `--json`, `--min <A+|A|B|C|D|F>` (código de salida 1 si queda por debajo; útil en CI),
`--timeout <ms>`. La escala es propia de este proyecto (100 puntos), **no** el algoritmo de
securityheaders.com.

## Compatibilidad

Probado con Astro 7.3.6 y `@astrojs/node` 11.1.7 en Node 22 y 24. El rango de peer incluye Astro 6 pero
no se ha probado ahí. Los adaptadores de Cloudflare, Vercel y Netlify no se ejercitan en las pruebas; la
salida `_headers` / `vercel.json` sí, pero su comportamiento en esos hostings sigue su documentación, no
un despliegue real.

## Licencia

MIT © Marco Orta
