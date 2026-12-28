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
  'admin/notas',
  'admin/cotizaciones',
  'admin/contratos',
  'admin/fiscal',
  'admin/finanzas',
  'admin/pagos',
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

function construirHtmlUsa(assetsHtml) {
  return `<!DOCTYPE html>
<html lang="en-US">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0" />
    <meta http-equiv="X-UA-Compatible" content="IE=edge" />
    <meta name="theme-color" content="#0E0E11" />
    <title>Build Your Custom App Without the $100K Price Tag | Web Bonding USA</title>
    <meta name="description" content="Custom iOS, Android, and AI-powered web apps built in weeks for US businesses in Florida, Texas, and nationwide. Book your free 20-minute Zoom demo." />
    <link rel="canonical" href="https://webbonding.net/usa" />

    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Web Bonding" />
    <meta property="og:title" content="Scale on Autopilot Without the $100K Price Tag | Web Bonding USA" />
    <meta property="og:description" content="Custom iOS, Android & AI apps built in weeks. Book a free 20-minute Zoom walkthrough." />
    <meta property="og:url" content="https://webbonding.net/usa" />
    <meta property="og:image" content="https://webbonding.net/og-image.jpg" />
    <meta property="og:locale" content="en_US" />

    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400..800&family=Inter:wght@400;500;600;700;800&family=Space+Mono:wght@400;700&display=swap" rel="stylesheet" />

    <link rel="icon" type="image/png" href="/icon.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/site.webmanifest" />

    <!-- Meta Pixel Code -->
    <script>
      !function(f,b,e,v,n,t,s)
      {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
      n.callMethod.apply(n,arguments):n.queue.push(arguments)};
      if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
      n.queue=[];t=b.createElement(e);t.async=!0;
      t.src=v;s=b.getElementsByTagName(e)[0];
      s.parentNode.insertBefore(t,s)}(window, document,'script',
      'https://connect.facebook.net/en_US/fbevents.js');
      fbq('init', '1642939460905896');
      fbq('track', 'PageView');
      window.__wbPixelInit = '1642939460905896';
      window.__wbPixelFirstPath = window.location.pathname;
    </script>
    <!-- End Meta Pixel Code -->

    ${assetsHtml}
  </head>
  <body style="margin:0;background:#0E0E11;color:#F3EFE6">
    <noscript><img height="1" width="1" style="display:none" src="https://www.facebook.com/tr?id=1642939460905896&ev=PageView&noscript=1" alt="" /></noscript>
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
  const usaHtml = construirHtmlUsa(assetsHtml);
  for (const ruta of ['usa', 'us']) {
    const dir = resolve(DIST, ruta);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(resolve(dir, 'index.html'), usaHtml, 'utf-8');
  }
  console.log(`✅ HTML PWA de /admin (${RUTAS_ADMIN.length} rutas) y HTML EN de /usa generados`);
})();
