# Nexus 360 Scanner

Escáner de documentos personal para el teléfono (PWA instalable en Android y iPhone).
Todo el procesamiento ocurre en el teléfono: no hay cuenta, servidor ni subida de archivos.

## Funciones (v1)
- Cámara trasera con detección de la hoja en vivo, recorte y enderezado automático, ajuste manual de las 4 esquinas con lupa.
- Filtros: Original, Mejorado (quita sombras y blanquea el papel), Grises, Blanco y negro.
- Documentos de varias páginas: agregar, reordenar, girar, borrar, recortar de nuevo.
- Importar fotos de la galería y archivos PDF.
- Exportar a PDF (Carta 215.9×279.4 mm u Oficio 216×340 mm) o JPG, calidad alta o ligera; compartir con el menú del teléfono.
- OCR en español (Tesseract) por página o del documento completo; copiar o compartir el texto. El texto leído sirve para buscar en la biblioteca.
- Biblioteca con nombre, fecha y búsqueda (IndexedDB). Funciona sin internet.

## Calidad del escaneo (v2.2)
- Filtro **Mejorado**: separa la luz (sombras, tono rosado o amarillo de la lámpara) de lo impreso con una
  superficie suave ajustada al papel; el papel queda blanco, la tinta casi negra y se conservan recuadros grises,
  sellos y firmas de color.
- Páginas de baja resolución (cuadro de video en iPhone) se amplían a 2200 px con interpolación bicúbica antes de limpiar.
- En iPhone el botón de disparo revisa 6 cuadros seguidos y se queda con el más nítido; para letra muy chica, **HD** usa la cámara del sistema.
- Se recorta una franja fina de la orilla para que no se cuele el fondo.
- v2.2.1: las sombras del teléfono o la mano (orilla difusa) se quitan; los grises impresos (orilla marcada) se conservan.
- v2.2.2: las sombras que entran desde la orilla (dedos, mano) se quitan aunque tengan franjas marcadas; la franja de fondo (mesa) que se cuela en la orilla del recorte se blanquea.
- Banco de prueba: `npm run dev` y abrir `/test/filtros.html` (filtros) o `/test/deteccion.html` (esquinas).

## Captura (v2.3)
- **AUTO** (activado de inicio): cuando la hoja se queda quieta ~1 s la foto se toma sola. Para la siguiente,
  cambia de hoja (o quítala de la cámara un momento); la misma hoja no se repite. Con el botón se puede tomar a mano.
- La orilla de la hoja se afina en la foto tomada (imagen de 1600 px, ~48 puntos por lado y recta ajustada):
  el recorte queda justo en el papel y no se cuela la mesa.
- Detección en vivo más rápida (la búsqueda de orillas tenues va a media resolución).

## Comandos
```
npm install
npm run dev       # desarrollo, http://localhost:5173 (también visible en la red local)
npm run build     # genera dist/
npm run preview   # sirve dist/ en http://localhost:4173
```
`npm run build` y `npm run dev` copian antes los archivos del OCR a `public/ocr/` (scripts/ocr-assets.mjs).
Los íconos se regeneran con `npm run icons` a partir de `public/icon.svg`.

## Publicación
`.github/workflows/deploy.yml` publica `dist/` en GitHub Pages en cada push a `main`.
La cámara del navegador solo funciona con HTTPS (o en localhost).

## Pendiente (siguiente versión)
Firmar PDF, marca de agua, unir y dividir PDFs.
