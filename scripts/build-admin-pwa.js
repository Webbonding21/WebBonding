/* scripts/build-admin-pwa.js
 * Genera documentos HTML estáticos dedicados para /admin (y todas sus subrutas) y /panel.
 * En iOS Safari, «Añadir a pantalla de inicio» lee el <link rel="manifest"> y los meta tags
 * del HTML inicial ANTES de que React se ejecute, ignorando cambios dinámicos hechos con JS.
 * Al servir estos HTML estáticos en dist/admin/**, Safari lee directamente /manifest-admin.webmanifest
 * (start_url: "/admin/tareas", short_name: "WB Panel") y guarda el acceso en el panel, nunca en la landing.
 */
import { promises as fs } from 'node:fs';
import { resolve } from 'node:path';

const DIST = resolve('dist');
const RUTAS_ADMIN = [
  'admin',
  'admin/tareas',
  'admin/contratos',
  'admin/fiscal',
  'admin/leads',
  'admin/equipo',
  'admin/portafolio',
  'admin/apps',
  'admin/proyectos',
  'admin/planes',
  'admin/servicios',
  'admin/preguntas',
  'admin/cifras',
  'admin/palabras',
  'admin/pilares',
  'admin/pasos',
  'admin/catalogo',
  'panel',
];

function extraerAssets(html) {
  const tags = [];
  const reScript = /<script\b[^>]*type="module"[^>]*src="\/assets\/[^"]+"[^>]*><\/script>/gi;
  const reCss = /<link\b[^>]*rel="stylesheet"[^>]*href="\/assets\/[^"]+"[^>]*>/gi;
  const rePreload = /<link\b[^>]*rel="modulepreload"[^>]*href="\/assets\/[^"]+"[^>]*>/gi;
  for (const re of [reScript, rePreload, reCss]) {
    let m;
    while ((m = re.exec(html)) !== null) {
      if (!tags.includes(m[0])) tags.push(m[0]);
    }
  }
  return tags.join('\n    ');
}

function construirHtmlAdmin(assetsHtml) {
  return `<!DOCTYPE html>
<html lang="es-VE" data-wb-admin-html="1" data-wb-tema="oscuro">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0, viewport-fit=cover" />
    <meta http-equiv="X-UA-Compatible" content="IE=edge" />
    <meta name="theme-color" content="#0E0E11" />
    <meta name="color-scheme" content="dark light" />
    <title>Panel · Web Bonding</title>
    <meta name="description" content="Panel interno de Web Bonding: tareas, leads, contratos, fiscal y equipo." />
    <meta name="robots" content="noindex, nofollow" />

    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400..800&family=Inter:wght@400;500;600;700;800&family=Space+Mono:wght@400;700&display=swap" rel="stylesheet" />

    <link rel="icon" type="image/png" href="/icon-192.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/manifest-admin.webmanifest" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="WB Panel" />
    <meta name="application-name" content="WB Panel" />
    <meta name="format-detection" content="telephone=no" />
    <meta name="msapplication-TileColor" content="#0E0E11" />

    ${assetsHtml}
  </head>
  <body style="margin:0;background:#0E0E11;color:#F3EFE6">
    <div id="root"></div>
  </body>
</html>
`;
}

(async () => {
  const indexHtml = await fs.readFile(resolve(DIST, 'index.html'), 'utf-8');
  const assetsHtml = extraerAssets(indexHtml);
  if (!assetsHtml.includes('/assets/')) {
    throw new Error('No se encontraron los assets compilados en dist/index.html');
  }
  const adminHtml = construirHtmlAdmin(assetsHtml);
  for (const ruta of RUTAS_ADMIN) {
    const dir = resolve(DIST, ruta);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(resolve(dir, 'index.html'), adminHtml, 'utf-8');
  }
  console.log(`✅ HTML PWA de /admin generado para ${RUTAS_ADMIN.length} rutas`);
})();
