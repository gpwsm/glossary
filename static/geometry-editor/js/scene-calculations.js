/* Расчёты общей сцены для редактора и MCP. Числовые результаты вычисляются из её объектов. */
"use strict";

const SceneCalculations = (() => {
  const { vadd, vsub, vscale, vdot, vcross, vlen, vdist, projectOrtho } = Geometry;
  const identifier = /^[A-Za-z_][A-Za-z_0-9]{0,63}$/;
  const asText = (n) => String(Number(n.toPrecision(10)));
  const vector = (p) => '(' + p.map(asText).join(', ') + ')';
  const mid = (a, b) => vscale(vadd(a, b), 0.5);
  const mean = (points) => vscale(points.reduce(vadd, [0, 0, 0]), 1 / points.length);
  const degrees = (r) => r * 180 / Math.PI;
  const clip = (x) => Math.min(1, Math.max(-1, x));
  const squareSum = (p) => p.map(x => '(' + asText(x) + ')²').join(' + ');
  const outside = () => { throw new Error('Число вне вещественного диапазона'); };

  function formula(source, bindings, unknown) {
    if (typeof source !== 'string' || source.length > 300) throw new Error('Формула должна содержать до 300 символов');
    const lexer = /\s*([0-9]+(?:\.[0-9]*)?(?:[eE][+-]?[0-9]+)?|\.[0-9]+(?:[eE][+-]?[0-9]+)?|[A-Za-z_][A-Za-z_0-9]*|[+*/^(),=-])/y;
    const tokens = [];
    const input = source.trim().replace(/−/g, '-').replace(/[×·]/g, '*').replace(/÷/g, '/');
    while (lexer.lastIndex < input.length) {
      const match = lexer.exec(input);
      if (!match) throw new Error('Неподдерживаемый символ в формуле');
      tokens.push(match[1]);
    }

    let pos = 0;
    const take = (token) => tokens[pos] === token && (++pos, true);
    const expect = (token) => { if (!take(token)) throw new Error('Ожидается ' + token); };
    const clean = (p) => {
      if (p.some(x => !Number.isFinite(x))) outside();
      while (p.length > 1 && p.at(-1) === 0) p.pop();
      return p;
    };
    const sum = (a, b, sign) => clean(Array.from({length: Math.max(a.length, b.length)}, (_, i) =>
      (a[i] ?? 0) + sign * (b[i] ?? 0)));
    const multiply = (a, b) => {
      const p = Array(a.length + b.length - 1).fill(0);
      if (p.length > 9) throw new Error('Слишком высокая степень');
      a.forEach((x, i) => b.forEach((y, j) => { p[i + j] += x * y; }));
      return clean(p);
    };
    const constant = (p) => {
      if (p.length !== 1) throw new Error('Здесь требуется число, а не неизвестная');
      return p[0];
    };
    function atom() {
      if (take('(')) {
        const value = add();
        expect(')');
        return value;
      }
      const symbol = tokens[pos++];
      if (symbol && /^[0-9.]/.test(symbol)) return clean([Number(symbol)]);
      if (symbol && identifier.test(symbol)) {
        if (take('(')) {
          const x = constant(add());
          if (symbol === 'root') {
            expect(',');
            const n = constant(add());
            expect(')');
            if (!Number.isInteger(n) || n < 1 || (x < 0 && n % 2 === 0)) outside();
            return clean([Math.sign(x) * Math.pow(Math.abs(x), 1 / n)]);
          }
          expect(')');
          const functions = {sqrt: Math.sqrt, abs: Math.abs, sin: x => Math.sin(x * Math.PI / 180),
            cos: x => Math.cos(x * Math.PI / 180), tan: x => Math.tan(x * Math.PI / 180),
            asin: x => degrees(Math.asin(x)), acos: x => degrees(Math.acos(x)), atan: x => degrees(Math.atan(x))};
          if (!Object.hasOwn(functions, symbol)) throw new Error('Неизвестная функция ' + symbol);
          return clean([functions[symbol](x)]);
        }
        if (symbol === unknown) return [0, 1];
        if (symbol === 'pi') return [Math.PI];
        if (Object.hasOwn(bindings, symbol)) return [bindings[symbol]];
        throw new Error('Нет значения для ' + symbol);
      }
      throw new Error('Ожидается число, переменная или выражение в скобках');
    }
    function power() {
      const base = atom();
      if (!take('^')) return base;
      const n = constant(unary());
      if (base.length === 1) return clean([Math.pow(base[0], n)]);
      if (!Number.isInteger(n) || n < 0 || n > 8) throw new Error('Недопустимая степень неизвестной');
      let result = [1];
      for (let i = 0; i < n; i++) result = multiply(result, base);
      return result;
    }
    function unary() {
      if (take('+')) return unary();
      if (take('-')) return unary().map(x => -x);
      return power();
    }
    function product() {
      let p = unary();
      for (;;) {
        if (take('*')) p = multiply(p, unary());
        else if (take('/')) {
          const divisor = constant(unary());
          if (divisor === 0) throw new Error('Деление на ноль');
          p = clean(p.map(x => x / divisor));
        } else return p;
      }
    }
    function add() {
      let p = product();
      for (;;) {
        if (take('+')) p = sum(p, product(), 1);
        else if (take('-')) p = sum(p, product(), -1);
        else return p;
      }
    }
    let p = add();
    if (unknown) { expect('='); p = sum(p, add(), -1); }
    if (pos !== tokens.length) throw new Error('Лишнее в конце формулы. Умножение записывается через *');
    return p;
  }

  function solve(p, variable) {
    if (p.length > 3) throw new Error('Для уравнений поддерживаются степени 1 и 2');
    if (p.length === 1) return { value: [], display: p[0] === 0 ? 'любое вещественное число' : 'нет решений',
      steps: [asText(p[0]) + ' = 0'] };
    const [c, b, a] = p;
    if (p.length === 2) {
      const x = -c / b;
      return { value: [x], display: asText(x), steps: [
        asText(b) + '·' + variable + ' + (' + asText(c) + ') = 0',
        variable + ' = −c/b = −(' + asText(c) + ')/(' + asText(b) + ') = ' + asText(x)] };
    }
    const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c));
    const [an, bn, cn] = [a/scale, b/scale, c/scale];
    const d = bn*bn - 4*an*cn;
    if (!Number.isFinite(d)) outside();
    const values = [];
    if (d === 0) values.push(-bn/(2*an));
    if (d > 0) {
      const q = -(bn + (bn < 0 ? -1 : 1) * Math.sqrt(d)) / 2;
      values.push(q/an, cn/q);
      values.sort((x, y) => x-y);
    }
    return { value: values, display: values.length ? values.map(asText).join(' или ') : 'нет вещественных корней',
      steps: ['a = ' + asText(a) + ', b = ' + asText(b) + ', c = ' + asText(c),
        'После деления коэффициентов на ' + asText(scale) + ': D = b² − 4ac = ' + asText(d),
        values.length ? variable + ' = (−b ± √D)/(2a) → ' + values.map(asText).join(', ') : 'D < 0'] };
  }

  function measurement(item, geometry, byId, prior) {
    const refs = item.refs ?? [];
    if (!Array.isArray(refs) || refs.length > 64) throw new Error('Неверный список объектов');
    const values = refs.map(id => {
      const result = geometry[id];
      if (!byId.has(id) || !result?.value) throw new Error('Исходный объект удалён или не построен: ' + id);
      return result.value;
    });
    const names = refs.map(id => byId.get(id).name || id);
    const [one, two] = values;
    const origin = (v) => v?.point || (v?.a && v?.b && mid(v.a, v.b)) || v?.line?.point || v?.plane?.point;
    const requireCount = (count) => {
      if (values.length !== count) throw new Error('Ожидается ' + count + ' исходных объектов');
    };
    const points = () => values.map(v => {
      if (!v.point) throw new Error('Нужны точки');
      return v.point;
    });
    const make = (value, steps, anchor, display = typeof value === 'number' ? asText(value) : vector(value)) =>
      ({ value, display, steps, anchor });
    const length = (a, b) => {
      const delta = vsub(b, a);
      const value = vdist(a, b);
      return make(value, ['d = √(Δx² + Δy² + Δz²)', 'Δ = ' + vector(delta),
        'd = √(' + squareSum(delta) + ') = ' + asText(value)], mid(a, b));
    };

    switch (item.op) {
      case 'length':
        requireCount(1);
        if (!one.a || !one.b || !['segment','projSegment'].includes(byId.get(refs[0]).kind)) throw new Error('Нужен отрезок или проекция отрезка');
        return length(one.a, one.b);
      case 'distance': {
        requireCount(2);
        if (one.point && two.point) return length(one.point, two.point);
        const p = one.point || two.point;
        const target = one.point ? two : one;
        if (p && target.plane) {
          const {point, normal} = target.plane;
          const delta = vsub(p, point), dot = vdot(delta,normal), len = vlen(normal);
          return make(Math.abs(dot)/len, ['d = |(P − O)·n| / |n|',
            'P − O = ' + vector(delta) + ', n = ' + vector(normal),
            'd = |' + asText(dot) + '| / ' + asText(len) + ' = ' + asText(Math.abs(dot)/len)],
          mid(p, projectOrtho(p, target.plane)));
        }
        if (p && target.line) {
          const {point, dir} = target.line;
          const delta = vsub(p, point), cross = vcross(delta,dir);
          const foot = vadd(point, vscale(dir, vdot(delta,dir)/vdot(dir,dir)));
          return make(vlen(cross)/vlen(dir), ['d = |(P − O) × u| / |u|',
            'P − O = ' + vector(delta) + ', u = ' + vector(dir),
            'd = ' + asText(vlen(cross)) + ' / ' + asText(vlen(dir))], mid(p, foot));
        }
        throw new Error('Нужны две точки либо точка и прямая или плоскость');
      }
      case 'angle': {
        let u, v, anchor, acute = true, sine = false;
        if (values.length === 3) {
          const [a,b,c] = points();
          [u,v,anchor,acute] = [vsub(a,b),vsub(c,b),b,false];
        } else {
          requireCount(2);
          u = one.line?.dir || one.plane?.normal || (one.a && vsub(one.b,one.a));
          v = two.line?.dir || two.plane?.normal || (two.a && vsub(two.b,two.a));
          sine = Boolean(one.plane) !== Boolean(two.plane);
          anchor = mid(origin(one) || [0,0,0], origin(two) || [0,0,0]);
        }
        if (!u || !v || vlen(u) === 0 || vlen(v) === 0) throw new Error('Нет двух ненулевых направлений');
        const cosine = vdot(u,v)/(vlen(u)*vlen(v));
        const angle = degrees(sine ? Math.asin(clip(Math.abs(cosine))) : Math.acos(clip(acute ? Math.abs(cosine) : cosine)));
        const numerator = acute ? ' |u·v| ' : ' u·v ';
        return make(angle, [(sine ? 'sin' : 'cos') + ' θ =' + numerator + '/ (|u||v|)',
          'u = ' + vector(u) + ', v = ' + vector(v),
          'θ = ' + asText(angle) + '°'], anchor, asText(angle) + '°');
      }
      case 'area': {
        if (values.length === 1 && !one.pts) throw new Error('Укажите грань или вершины многоугольника по порядку');
        const polygon = values.length === 1 ? one.pts : points();
        if (polygon.length < 3) throw new Error('Для площади нужны минимум три вершины');
        const offsets = polygon.map(p => vsub(p, polygon[0]));
        const normal = offsets.slice(1).map((v, i) => vcross(v, offsets[i+2] || offsets[0])).find(v => vlen(v) > 0);
        if (!normal) throw new Error('Вершины лежат на одной прямой');
        if (offsets.some(p => Math.abs(vdot(p, normal)/vlen(normal)) > 1e-8 * Math.max(1, vlen(p)))) throw new Error('Вершины не лежат в одной плоскости');
        const sum = offsets.reduce((a, p, i) => vadd(a, vcross(p, offsets[(i+1)%offsets.length])), [0,0,0]);
        const area = vlen(sum)/2;
        return make(area, ['S = ½|Σ (Pᵢ − P₁) × (Pᵢ₊₁ − P₁)|',
          'Сумма векторных произведений: ' + vector(sum), 'S = ½ · ' + asText(vlen(sum)) + ' = ' + asText(area)], mean(polygon));
      }
      case 'tetrahedron_volume':
      case 'parallelepiped_volume': {
        requireCount(4);
        const vertices = points();
        const [u,v,w] = vertices.slice(1).map(p => vsub(p,vertices[0]));
        const determinant = vdot(u,vcross(v,w));
        const divisor = item.op === 'tetrahedron_volume' ? 6 : 1;
        const volume = Math.abs(determinant)/divisor;
        return make(volume, ['V = |u·(v × w)|' + (divisor === 6 ? ' / 6' : ''),
          'u = ' + vector(u) + ', v = ' + vector(v) + ', w = ' + vector(w),
          'V = |' + asText(determinant) + '| / ' + divisor + ' = ' + asText(volume)], mean(vertices));
      }
      case 'projection':
      case 'intersection': {
        requireCount(1);
        const object = byId.get(refs[0]);
        const source = object.inputs.map(id => geometry[id]?.value);
        const [p,q,r] = source;
        switch (object.kind) {
          case 'projOrtho':
          case 'projParallel':
          case 'linePlane': {
            const start = p.point || p.line.point;
            const direction = object.kind === 'linePlane' ? p.line.dir : r?.line.dir || q.plane.normal;
            const {point, normal} = q.plane;
            const n = vdot(vsub(point,start),normal), d = vdot(direction,normal);
            return make(one.point, ['X = P + t·u', 't = (O − P)·n / (u·n) = ' + asText(n) + ' / ' + asText(d) + ' = ' + asText(n/d),
              'P = ' + vector(start) + ', u = ' + vector(direction), 'X = ' + vector(one.point)], one.point);
          }
          case 'projSegment': {
            const segmentInput = byId.get(object.inputs[0])?.kind === 'segment';
            const plane = source[segmentInput ? 1 : 2].plane;
            const u = object.params.mode === 'parallel' ? source[segmentInput ? 2 : 3].line.dir : plane.normal;
            const [a,b] = segmentInput ? [p.a,p.b] : [p.point,q.point];
            return make([one.a, one.b], ['Для каждого конца: X′ = X + u·((O − X)·n)/(u·n)',
              'O = ' + vector(plane.point) + ', n = ' + vector(plane.normal) + ', u = ' + vector(u),
              vector(a) + ' → ' + vector(one.a), vector(b) + ' → ' + vector(one.b)],
            mid(one.a,one.b), vector(one.a) + ' — ' + vector(one.b));
          }
          case 'planePlane': {
            const normals = source.map(v => v.plane.normal);
            return make(one.line, ['Направление u = n₁ × n₂ = ' + vector(one.line.dir),
              'n₁ = ' + vector(normals[0]) + ', n₂ = ' + vector(normals[1]),
              'Общая точка O = ' + vector(one.line.point), 'X = O + t·u'], one.line.point, 'X = O + t·u');
          }
          default: throw new Error('Нужен объект проекции или пересечения');
        }
      }
      case 'formula':
      case 'equation': {
        const bindings = Object.create(null);
        for (const [key, value] of Object.entries(item.vars || {})) {
          if (!identifier.test(key) || key === 'pi' || key === item.variable) throw new Error('Недопустимая переменная ' + key);
          const v = typeof value === 'string' ? prior.get(value)?.value : value;
          if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('Нет численного значения ' + key);
          bindings[key] = v;
        }
        const unknown = item.op === 'equation' ? (item.variable || 'x') : null;
        if (unknown && (!identifier.test(unknown) || unknown === 'pi' || Object.hasOwn(bindings, unknown))) throw new Error('Недопустимое имя неизвестной');
        const coefficients = formula(item.expression, bindings, unknown);
        const substituted = item.expression.replace(/[A-Za-z_][A-Za-z_0-9]*/g,
          (name, index, source) => Object.hasOwn(bindings, name) && (index === 0 || !/[\w.]/.test(source[index-1]))
            ? '(' + asText(bindings[name]) + ')' : name);
        const anchor = origin(one);
        const steps = [item.expression];
        if (substituted !== item.expression) steps.push(substituted);
        if (unknown) {
          const result = solve(coefficients, unknown);
          return { ...result, steps: steps.concat(result.steps), anchor };
        }
        return make(coefficients[0], steps.concat('Результат = ' + asText(coefficients[0])), anchor);
      }
      default: throw new Error('Неизвестный вид расчёта: ' + item.op);
    }
  }

  function compute(items, objects, geometry) {
    if (!Array.isArray(items)) return [];
    const byId = new Map(objects.map(o => [o.id,o]));
    const prior = new Map();
    return items.slice(0, 32).filter(item => item && typeof item.id === 'string' && identifier.test(item.id)).map(item => {
      const result = { id: item.id, label: typeof item.label === 'string' ? item.label.slice(0,120) : item.id, op: item.op };
      try {
        Object.assign(result, measurement(item, geometry, byId, prior));
        if (typeof result.value === 'number' && !Number.isFinite(result.value)) outside();
        prior.set(item.id, result);
      } catch (error) {
        result.error = error.message;
        result.anchor = null;
      }
      return result;
    });
  }

  return { compute };
})();
