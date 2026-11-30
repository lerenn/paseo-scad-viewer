// A preview of an OpenSCAD CSG tree, in the spirit of F5: primitives are built directly and only
// the nodes that must cut one another (difference, intersection) and 2D shapes are combined.
import polygonClipping from "polygon-clipping";
import {
  BufferGeometry,
  Float32BufferAttribute,
  Matrix4,
  Shape,
  ExtrudeGeometry,
  Vector3,
  BoxGeometry,
  SphereGeometry,
  CylinderGeometry,
} from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Brush, Evaluator, SUBTRACTION, INTERSECTION } from "three-bvh-csg";
import type { CsgNode, CsgValue } from "./csg";

export type Rgba = [number, number, number, number];
export interface Part {
  geometry: BufferGeometry;
  color: Rgba | null;
}
type Point = [number, number];
type Multi = polygonClipping.MultiPolygon;

export interface PreviewResult {
  parts: Part[];
  /** Node names the preview cannot draw, with how many were skipped. */
  unsupported: Record<string, number>;
}

const num = (value: CsgValue | undefined, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const vec3 = (value: CsgValue | undefined, fallback: [number, number, number]): [number, number, number] => {
  if (typeof value === "number") return [value, value, value];
  if (Array.isArray(value)) return [num(value[0], fallback[0]), num(value[1], fallback[1]), num(value[2], fallback[2])];
  return fallback;
};
const arg = (node: CsgNode, key: string, position: number): CsgValue | undefined => node.args[key] ?? node.args[String(position)];

function fragments(r: number, node: CsgNode): number {
  const fn = num(node.args["$fn"], 0);
  const fa = num(node.args["$fa"], 12);
  const fs = num(node.args["$fs"], 2);
  if (r < 1e-5) return 3;
  if (fn > 0) return Math.max(3, Math.floor(fn));
  return Math.ceil(Math.max(Math.min(360 / fa, (r * 2 * Math.PI) / fs), 5));
}

function matrixOf(value: CsgValue | undefined): Matrix4 {
  const m = new Matrix4();
  if (!Array.isArray(value)) return m;
  const row = (r: number, c: number) => num((value[r] as CsgValue[] | undefined)?.[c], r === c ? 1 : 0);
  m.set(row(0, 0), row(0, 1), row(0, 2), row(0, 3), row(1, 0), row(1, 1), row(1, 2), row(1, 3), row(2, 0), row(2, 1), row(2, 2), row(2, 3), 0, 0, 0, 1);
  return m;
}

function flipWinding(geometry: BufferGeometry) {
  const position = geometry.getAttribute("position");
  const array = position.array as Float32Array;
  for (let i = 0; i < array.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const a = array[i + 3 + k]!;
      array[i + 3 + k] = array[i + 6 + k]!;
      array[i + 6 + k] = a;
    }
  }
  position.needsUpdate = true;
}

/** Position and normal only, no index: the form every step below expects. */
function normalize(source: BufferGeometry): BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source;
  for (const name of Object.keys(geometry.attributes)) if (name !== "position") geometry.deleteAttribute(name);
  geometry.computeVertexNormals();
  return geometry;
}

function place(geometry: BufferGeometry, matrix: Matrix4): BufferGeometry {
  const out = normalize(geometry);
  out.applyMatrix4(matrix);
  if (matrix.determinant() < 0) flipWinding(out);
  out.computeVertexNormals();
  return out;
}

function boxesTouch(a: BufferGeometry, b: BufferGeometry): boolean {
  if (!a.boundingBox) a.computeBoundingBox();
  if (!b.boundingBox) b.computeBoundingBox();
  // Boxes that only share a face cut nothing, and coplanar faces make the CSG code very slow.
  const eps = 1e-4;
  const x = a.boundingBox!;
  const y = b.boundingBox!;
  return x.min.x < y.max.x - eps && y.min.x < x.max.x - eps && x.min.y < y.max.y - eps && y.min.y < x.max.y - eps && x.min.z < y.max.z - eps && y.min.z < x.max.z - eps;
}

export function buildPreview(roots: CsgNode[]): PreviewResult {
  const unsupported: Record<string, number> = {};
  const skip = (name: string) => {
    unsupported[name] = (unsupported[name] ?? 0) + 1;
  };

  function circlePoints(r: number, node: CsgNode): Point[] {
    const n = fragments(r, node);
    return Array.from({ length: n }, (_, k) => [r * Math.cos((2 * Math.PI * k) / n), r * Math.sin((2 * Math.PI * k) / n)] as Point);
  }

  function hull2(points: Point[]): Point[] {
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (sorted.length < 3) return sorted;
    const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: Point[] = [];
    for (const p of sorted) {
      while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper: Point[] = [];
    for (const p of [...sorted].reverse()) {
      while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
      upper.push(p);
    }
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
  }

  const transformPoints = (points: Point[], m: Matrix4): Point[] => {
    const v = new Vector3();
    return points.map(([x, y]) => {
      v.set(x, y, 0).applyMatrix4(m);
      return [v.x, v.y] as Point;
    });
  };

  /** A 2D subtree as polygons, in the frame of the node that asked for it. `m` maps local 2D space to that frame. */
  function eval2D(node: CsgNode, m: Matrix4): Multi {
    switch (node.name) {
      case "multmatrix":
        return union2(node.children, m.clone().multiply(matrixOf(arg(node, "m", 0))));
      case "group":
      case "union":
      case "color":
      case "render":
        return union2(node.children, m);
      case "circle": {
        const r = arg(node, "r", 0) !== undefined ? num(arg(node, "r", 0), 1) : num(node.args["d"], 2) / 2;
        return [[[...transformPoints(circlePoints(r, node), m)]]];
      }
      case "square": {
        const size = arg(node, "size", 0);
        const [w, h] = Array.isArray(size) ? [num(size[0], 1), num(size[1], 1)] : [num(size, 1), num(size, 1)];
        const center = arg(node, "center", 1) === true;
        const [x0, y0] = center ? [-w / 2, -h / 2] : [0, 0];
        return [[transformPoints([[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]], m)]];
      }
      case "polygon": {
        const points = ((arg(node, "points", 0) as CsgValue[] | undefined) ?? []).map((p) => [num((p as CsgValue[])[0], 0), num((p as CsgValue[])[1], 0)] as Point);
        const paths = arg(node, "paths", 1);
        const rings: Point[][] = Array.isArray(paths) && paths.length > 0
          ? paths.map((path) => (path as CsgValue[]).map((index) => points[num(index, 0)]!).filter(Boolean))
          : [points];
        const [outer, ...holes] = rings.map((ring) => transformPoints(ring, m));
        if (!outer || outer.length < 3) return [];
        return polygonClipping.difference([outer], ...holes.filter((hole) => hole.length >= 3).map((hole) => [hole]));
      }
      case "difference": {
        const [first, ...rest] = node.children.map((child) => eval2D(child, m));
        if (!first || first.length === 0) return [];
        return rest.length ? polygonClipping.difference(first, ...rest.filter((shape) => shape.length)) : first;
      }
      case "intersection": {
        const shapes = node.children.map((child) => eval2D(child, m));
        if (shapes.length === 0 || shapes.some((shape) => shape.length === 0)) return [];
        return polygonClipping.intersection(shapes[0]!, ...shapes.slice(1));
      }
      case "hull": {
        const points = node.children.flatMap((child) => eval2D(child, m).flatMap((polygon) => polygon.flatMap((ring) => ring as Point[])));
        const ring = hull2(points);
        return ring.length >= 3 ? [[ring]] : [];
      }
      default:
        skip(node.name);
        return union2(node.children, m);
    }
  }
  function union2(children: CsgNode[], m: Matrix4): Multi {
    const shapes = children.map((child) => eval2D(child, m)).filter((shape) => shape.length > 0);
    if (shapes.length === 0) return [];
    return shapes.length === 1 ? shapes[0]! : polygonClipping.union(shapes[0]!, ...shapes.slice(1));
  }

  const evaluator = new Evaluator();
  evaluator.attributes = ["position", "normal"];

  function merged(parts: Part[]): BufferGeometry | null {
    if (parts.length === 0) return null;
    return parts.length === 1 ? parts[0]!.geometry : normalizeMerge(parts.map((part) => part.geometry));
  }
  function normalizeMerge(geometries: BufferGeometry[]): BufferGeometry {
    return mergeGeometries(geometries, false) ?? geometries[0]!;
  }
  function brush(parts: Part[]): Brush | null {
    const geometry = merged(parts);
    if (!geometry) return null;
    const bare = new BufferGeometry();
    bare.setAttribute("position", geometry.getAttribute("position").clone());
    const copy = mergeVertices(bare, 1e-4); // shared vertices let the CSG code use mesh adjacency
    copy.computeVertexNormals();
    const b = new Brush(copy);
    b.updateMatrixWorld(true);
    return b;
  }

  function eval3D(node: CsgNode, m: Matrix4, color: Rgba | null): Part[] {
    const part = (geometry: BufferGeometry): Part[] => [{ geometry: place(geometry, m), color }];
    switch (node.name) {
      case "group":
      case "union":
      case "render":
        return node.children.flatMap((child) => eval3D(child, m, color));
      case "multmatrix":
        return node.children.flatMap((child) => eval3D(child, m.clone().multiply(matrixOf(arg(node, "m", 0))), color));
      case "color": {
        const c = arg(node, "c", 0);
        const next: Rgba | null = Array.isArray(c) && c.length >= 3 ? [num(c[0], 1), num(c[1], 1), num(c[2], 1), num(c[3], 1)] : color;
        return node.children.flatMap((child) => eval3D(child, m, next));
      }
      case "cube": {
        const [x, y, z] = vec3(arg(node, "size", 0), [1, 1, 1]);
        const center = arg(node, "center", 1) === true;
        const g = new BoxGeometry(x, y, z);
        g.translate(center ? 0 : x / 2, center ? 0 : y / 2, center ? 0 : z / 2);
        return part(g);
      }
      case "sphere": {
        const r = arg(node, "r", 0) !== undefined ? num(arg(node, "r", 0), 1) : num(node.args["d"], 2) / 2;
        const n = fragments(r, node);
        const g = new SphereGeometry(r, n, Math.max(2, Math.floor((n + 1) / 2)));
        g.rotateX(Math.PI / 2);
        return part(g);
      }
      case "cylinder": {
        const h = num(arg(node, "h", 0), 1);
        const base = arg(node, "r", 1) !== undefined ? num(arg(node, "r", 1), 1) : node.args["d"] !== undefined ? num(node.args["d"], 2) / 2 : 1;
        const r1 = node.args["r1"] !== undefined ? num(node.args["r1"], base) : node.args["d1"] !== undefined ? num(node.args["d1"], 2) / 2 : base;
        const r2 = node.args["r2"] !== undefined ? num(node.args["r2"], base) : node.args["d2"] !== undefined ? num(node.args["d2"], 2) / 2 : base;
        const n = fragments(Math.max(r1, r2), node);
        const g = new CylinderGeometry(r2, r1, h, n, 1);
        g.rotateX(Math.PI / 2);
        g.rotateZ(Math.PI / 2); // vertex 0 on +X like OpenSCAD
        if (arg(node, "center", 3) !== true) g.translate(0, 0, h / 2);
        return part(g);
      }
      case "polyhedron": {
        const points = ((node.args["points"] as CsgValue[] | undefined) ?? []).map((p) => (p as CsgValue[]).map((v) => num(v, 0)));
        const faces = (node.args["faces"] ?? node.args["triangles"]) as CsgValue[] | undefined;
        const positions: number[] = [];
        for (const face of faces ?? []) {
          const ids = (face as CsgValue[]).map((id) => num(id, 0));
          for (let k = 1; k + 1 < ids.length; k++) {
            for (const id of [ids[0]!, ids[k + 1]!, ids[k]!]) positions.push(...(points[id] ?? [0, 0, 0]));
          }
        }
        const g = new BufferGeometry();
        g.setAttribute("position", new Float32BufferAttribute(positions, 3));
        return part(g);
      }
      case "linear_extrude": {
        const height = num(arg(node, "height", 0), 1);
        if (num(node.args["twist"], 0) !== 0) skip("linear_extrude twist");
        const shape = union2(node.children, new Matrix4());
        const geometries: BufferGeometry[] = [];
        for (const polygon of shape) {
          const [outer, ...holes] = polygon;
          if (!outer || outer.length < 3) continue;
          const toShape = (ring: Point[]) => ring.slice(0, ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1] ? -1 : undefined);
          const sh = new Shape();
          const outerPoints = toShape(outer as Point[]);
          sh.moveTo(outerPoints[0]![0], outerPoints[0]![1]);
          for (const [x, y] of outerPoints.slice(1)) sh.lineTo(x, y);
          for (const hole of holes) {
            const hp = toShape(hole as Point[]);
            const path = new Shape();
            path.moveTo(hp[0]![0], hp[0]![1]);
            for (const [x, y] of hp.slice(1)) path.lineTo(x, y);
            sh.holes.push(path);
          }
          const g = new ExtrudeGeometry(sh, { depth: height, bevelEnabled: false, curveSegments: 1 });
          if (arg(node, "center", 1) === true) g.translate(0, 0, -height / 2);
          geometries.push(g);
        }
        return geometries.flatMap((g) => part(g));
      }
      case "hull": {
        const points: Vector3[] = [];
        for (const child of node.children) {
          for (const p of eval3D(child, m, color)) {
            const attr = p.geometry.getAttribute("position");
            for (let k = 0; k < attr.count; k++) points.push(new Vector3(attr.getX(k), attr.getY(k), attr.getZ(k)));
          }
        }
        if (points.length < 4) return [];
        try {
          return [{ geometry: normalize(new ConvexGeometry(points)), color }];
        } catch {
          skip("hull (degenerate)");
          return [];
        }
      }
      case "difference":
      case "intersection": {
        const operands = node.children.map((child) => eval3D(child, m, color)).filter((parts) => parts.length > 0 || node.name === "difference");
        const [firstParts, ...rest] = operands;
        if (!firstParts || firstParts.length === 0) return [];
        try {
          if (node.name === "difference") {
            // (A1 ∪ A2) − B = (A1 − B) ∪ (A2 − B): cut each piece only with the cutters that touch its box.
            const cutters = rest.flat();
            return firstParts.flatMap((piece) => {
              const touching = cutters.filter((cutter) => boxesTouch(piece.geometry, cutter.geometry));
              if (touching.length === 0) return [piece];
              let result = brush([piece]);
              if (!result) return [];
              // One pass with every cutter that touches the piece.
              const other = brush(touching);
              if (other) result = evaluator.evaluate(result, other, SUBTRACTION);
              return result.geometry.getAttribute("position").count > 0 ? [{ geometry: normalize(result.geometry), color: piece.color }] : [];
            });
          }
          // (∪Ai) ∩ (∪Bj) = ∪ (Ai ∩ Bj) over the pairs whose boxes overlap.
          let current = firstParts;
          for (const next of rest) {
            current = current.flatMap((a) =>
              next.flatMap((b) => {
                if (!boxesTouch(a.geometry, b.geometry)) return [];
                const left = brush([a]);
                const right = brush([b]);
                if (!left || !right) return [];
                const out = evaluator.evaluate(left, right, INTERSECTION);
                return out.geometry.getAttribute("position").count > 0 ? [{ geometry: normalize(out.geometry), color: a.color }] : [];
              }),
            );
          }
          return current;
        } catch {
          skip(`${node.name} (failed)`);
          return firstParts;
        }
      }
      default:
        skip(node.name);
        return node.children.flatMap((child) => eval3D(child, m, color));
    }
  }

  const parts = roots.flatMap((node) => eval3D(node, new Matrix4(), null));
  return { parts, unsupported };
}
