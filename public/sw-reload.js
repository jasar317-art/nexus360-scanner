// Al activarse una versión nueva, recarga las ventanas abiertas con la versión anterior.
// Así las versiones viejas de la app (que no sabían recargarse) pasan a la nueva en una sola apertura.
// La recarga se lanza sin esperarla: si se esperara dentro de la activación, se bloquearía
// (la recarga necesita que esta versión ya esté activa).
self.addEventListener('activate', () => {
  self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
    setTimeout(() => wins.forEach((w) => { try { w.navigate(w.url).catch(() => {}); } catch (e) { /* sin recarga */ } }), 300);
  });
});
