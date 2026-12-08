# Lector de viñetas

Lector de manga viñeta por viñeta para el celular. Se abre como un favorito (bookmarklet) sobre la página del capítulo, detecta las viñetas y permite zoom con los dedos. No descarga ni guarda las imágenes: usa las que el sitio ya muestra.

- `lector.js`: código fuente.
- `lector.min.js`: versión minificada que carga el favorito.

Favorito:

```
javascript:(function(){var s=document.createElement('script');s.src='https://cdn.jsdelivr.net/gh/zerg1o/lector-vinetas@main/lector.min.js';(document.body||document.documentElement).appendChild(s)})()
```
