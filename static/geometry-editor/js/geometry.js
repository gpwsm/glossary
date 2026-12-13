/* Геометрическое ядро редактора: чистые функции без WebGL и DOM. */
"use strict";

const Geometry = (() => {
  const EPS = 1e-9;

  const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vscale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vcross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const vlen = (a) => Math.sqrt(vdot(a, a));
  const vdist = (a, b) => vlen(vsub(a, b));
  const veq = (a, b, eps = 1e-6) =>
    Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps && Math.abs(a[2] - b[2]) < eps;

  function finite(p) {
    return Array.isArray(p) && p.length === 3 && p.every((n) => Number.isFinite(+n));
  }

  /* Плоскость по трём точкам: {point, normal}. null — точки коллинеарны. */
  function planeFrom3(p1, p2, p3) {
    const n = vcross(vsub(p2, p1), vsub(p3, p1));
    if (vlen(n) < EPS) return null;
    return { point: p1, normal: n };
  }

  /* Прямая по двум точкам: {point, dir}. null — точки совпадают. */
  function lineFrom2(p1, p2) {
    const d = vsub(p2, p1);
    if (vlen(d) < EPS) return null;
    return { point: p1, dir: d };
  }

  /* Плоскость содержит first и не пересекает parallel. */
  function planeThroughLineParallel(first, parallel) {
    const u = vscale(first.dir, 1 / vlen(first.dir));
    const v = vscale(parallel.dir, 1 / vlen(parallel.dir));
    const cross = vcross(u, v);
    const magnitude = vlen(cross);
    if (magnitude <= EPS) {
      const distance = vlen(vcross(vsub(parallel.point, first.point), u));
      return { ok: false, reason: distance <= EPS
        ? "Прямые совпадают. Выбери две скрещивающиеся прямые."
        : "Прямые параллельны друг другу. Плоскость не определяется однозначно." };
    }
    const normal = vscale(cross, 1 / magnitude);
    if (Math.abs(vdot(vsub(parallel.point, first.point), normal)) <= EPS) {
      return { ok: false, reason: "Прямые пересекаются. Плоскость через первую не может быть параллельна второй." };
    }
    return { ok: true, plane: { point: first.point, normal } };
  }

  /* Ортогональная проекция точки на плоскость. */
  function projectOrtho(p, plane) {
    const d = vsub(p, plane.point);
    const k = vdot(d, plane.normal) / vdot(plane.normal, plane.normal);
    return vsub(p, vscale(plane.normal, k));
  }

  /* Параллельная проекция точки на плоскость вдоль направления dir.
     Возвращает {ok:false, reason} если направление параллельно плоскости. */
  function projectParallel(p, plane, dir) {
    if (vlen(dir) < EPS) {
      return { ok: false, reason: "Нулевое направление — проекцию не определить" };
    }
    const denom = vdot(dir, plane.normal);
    if (Math.abs(denom) < EPS) {
      return { ok: false, reason: "Направление параллельно плоскости — проекции нет" };
    }
    const t = vdot(vsub(plane.point, p), plane.normal) / denom;
    return { ok: true, point: vadd(p, vscale(dir, t)) };
  }

  /* Пересечение прямой и плоскости. */
  function linePlaneIntersect(line, plane) {
    const denom = vdot(line.dir, plane.normal);
    if (Math.abs(denom) < EPS) {
      const inPlane = Math.abs(vdot(vsub(line.point, plane.point), plane.normal)) < EPS;
      return inPlane
        ? { ok: false, reason: "Прямая лежит в плоскости — бесконечно много решений" }
        : { ok: false, reason: "Прямая параллельна плоскости — пересечения нет" };
    }
    const t = vdot(vsub(plane.point, line.point), plane.normal) / denom;
    return { ok: true, point: vadd(line.point, vscale(line.dir, t)) };
  }

  /* Линия пересечения двух плоскостей. */
  function planePlaneIntersect(p1, p2) {
    const d = vcross(p1.normal, p2.normal);
    if (vlen(d) < EPS) {
      const coplanar = Math.abs(vdot(vsub(p2.point, p1.point), p1.normal)) < EPS;
      return coplanar
        ? { ok: false, reason: "Плоскости совпадают — бесконечно много решений" }
        : { ok: false, reason: "Плоскости параллельны — пересечения нет" };
    }
    /* точка на линии: решаем минимальную подсистему a·x + b·y = d, где d = n·p */
    const abs = [Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])];
    const i = abs.indexOf(Math.max(...abs));
    const j = (i + 1) % 3, k = (i + 2) % 3;
    /* зануляем координаты j и k в точке пересечения */
    const p = [0, 0, 0];
    const a1 = p1.normal[j], b1 = p1.normal[k], d1 = vdot(p1.normal, p1.point);
    const a2 = p2.normal[j], b2 = p2.normal[k], d2 = vdot(p2.normal, p2.point);
    const det = a1 * b2 - a2 * b1;
    if (Math.abs(det) < EPS) return { ok: false, reason: "Не удалось вычислить пересечение" };
    p[j] = (d1 * b2 - d2 * b1) / det;
    p[k] = (a1 * d2 - a2 * d1) / det;
    return { ok: true, point: p, dir: d };
  }

  /* Классификация точки относительно плоскости. */
  function sideOfPlane(p, plane, eps = 1e-7) {
    const d = vdot(vsub(p, plane.point), plane.normal);
    if (Math.abs(d) < eps) return 0;
    return d > 0 ? 1 : -1;
  }

  /* Прямой угол между направлением проецирования и плоскостью. */
  function isOrtho(dir, plane, eps = 1e-6) {
    return Math.abs(vdot(dir, plane.normal) / (vlen(dir) * vlen(plane.normal)) - 1) < eps
      || Math.abs(vdot(dir, plane.normal) / (vlen(dir) * vlen(plane.normal)) + 1) < eps;
  }

  return {
    EPS, vsub, vadd, vscale, vdot, vcross, vlen, vdist, veq, finite,
    planeFrom3, lineFrom2, planeThroughLineParallel, projectOrtho, projectParallel,
    linePlaneIntersect, planePlaneIntersect, sideOfPlane, isOrtho,
  };
})();

if (typeof module !== "undefined") module.exports = Geometry;
else window.Geometry = Geometry;
