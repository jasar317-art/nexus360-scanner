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
