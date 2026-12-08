import type { CatalogModel, SceneObject } from '../types/editor';
import {
  findClosedRoomPolygons,
  getEffectiveWallOpenings,
  getWallLengthM,
  type FloorZone,
  type RoomConfig,
  type WallSegment,
} from '../types/room';

export interface Export2DPlanOptions {
  projectTitle: string;
  room: RoomConfig;
  sceneObjects: SceneObject[];
  models: CatalogModel[];
  showDimensions?: boolean;
  showFurnitureLabels?: boolean;
  showRoomAreas?: boolean;
}

interface Bounds2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface TerraceEdge2D {
  start: [number, number];
  end: [number, number];
  lengthM: number;
}

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function pointToSegmentDist2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-8) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function getTerraceFreeEdges2D(
  zone: FloorZone,
  walls: WallSegment[]
): TerraceEdge2D[] {
  if (!zone.isTerrace || zone.points.length < 3) return [];
  const edges: TerraceEdge2D[] = [];

  for (let i = 0; i < zone.points.length; i++) {
    const a = zone.points[i];
    const b = zone.points[(i + 1) % zone.points.length];
    const lenM = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (lenM < 0.08) continue;

    // Проверяваме дали ръбът лежи плътно до стена на сградата
    const steps = Math.max(3, Math.ceil(lenM / 0.25));
    let wallContactSamples = 0;

    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const sx = a[0] + (b[0] - a[0]) * t;
      const sz = a[1] + (b[1] - a[1]) * t;

      const touchesWall = walls.some((w) => {
        const halfThick = (w.thicknessM || 0.15) / 2 + 0.14;
        return (
          pointToSegmentDist2D(
            sx,
            sz,
            w.start[0],
            w.start[1],
            w.end[0],
            w.end[1]
          ) <= halfThick
        );
      });

      if (touchesWall) wallContactSamples++;
    }

    const totalSamples = Math.max(1, steps - 1);
    if (wallContactSamples / totalSamples < 0.6) {
      edges.push({ start: a, end: b, lengthM: lenM });
    }
  }

  return edges;
}

function computePlanBounds(
  room: RoomConfig,
  sceneObjects: SceneObject[],
  models: CatalogModel[]
): Bounds2D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const expand = (x: number, z: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  };

  for (const w of room.walls) {
    const pad = (w.thicknessM || 0.15) / 2 + 0.35;
    expand(w.start[0] - pad, w.start[1] - pad);
    expand(w.start[0] + pad, w.start[1] + pad);
    expand(w.end[0] - pad, w.end[1] - pad);
    expand(w.end[0] + pad, w.end[1] + pad);
  }

  for (const z of room.floorZones ?? []) {
    const pad = z.isTerrace ? 0.25 : 0;
    for (const pt of z.points) {
      expand(pt[0] - pad, pt[1] - pad);
      expand(pt[0] + pad, pt[1] + pad);
    }
  }

  for (const obj of sceneObjects) {
    let wM = 0.8;
    let dM = 0.8;
    if (obj.parametric?.kind === 'wardrobe' && obj.parametric.wardrobe) {
      wM = (obj.parametric.wardrobe.widthCm || 120) / 100;
      dM = (obj.parametric.wardrobe.depthCm || 60) / 100;
    } else if (obj.parametric?.kind === 'kitchen' && obj.parametric.kitchen) {
      wM = (obj.parametric.kitchen.widthCm || 200) / 100;
      dM = (obj.parametric.kitchen.depthCm || 60) / 100;
    } else {
      const m = models.find((item) => item.id === obj.modelId);
      const dims = obj.dimensionsCm ?? m?.dimensionsCm;
      if (dims) {
        wM = ((dims.width || 80) / 100) * Math.abs(obj.scale[0] || 1);
        dM = ((dims.depth || 80) / 100) * Math.abs(obj.scale[2] || 1);
      }
    }
    const r = Math.hypot(wM, dM) / 2;
    expand(obj.position[0] - r, obj.position[2] - r);
    expand(obj.position[0] + r, obj.position[2] + r);
  }

  if (!Number.isFinite(minX)) {
    return { minX: -3, maxX: 3, minZ: -2.5, maxZ: 2.5 };
  }

  return {
    minX: minX - 0.5,
    maxX: maxX + 0.5,
    minZ: minZ - 0.5,
    maxZ: maxZ + 0.5,
  };
}

function computePolygonAreaM2(pts: [number, number][]): number {
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) * 0.5;
}

export function build2DPlanSvg(options: Export2DPlanOptions): string {
  const {
    projectTitle,
    room,
    sceneObjects,
    models,
    showDimensions = true,
    showFurnitureLabels = true,
    showRoomAreas = true,
  } = options;

  const widthPx = 2400;
  const heightPx = 1700;
  const marginLeft = 110;
  const marginRight = 110;
  const marginTop = 140;
  const marginBottom = 150;

  const drawW = widthPx - marginLeft - marginRight;
  const drawH = heightPx - marginTop - marginBottom;

  const bounds = computePlanBounds(room, sceneObjects, models);
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanZ = Math.max(1, bounds.maxZ - bounds.minZ);

  const pxPerMeter = Math.min(drawW / spanX, drawH / spanZ);
  const offsetX =
    marginLeft + (drawW - spanX * pxPerMeter) / 2 - bounds.minX * pxPerMeter;
  const offsetY =
    marginTop + (drawH - spanZ * pxPerMeter) / 2 - bounds.minZ * pxPerMeter;

  const toSx = (xM: number) => Number((offsetX + xM * pxPerMeter).toFixed(2));
  const toSy = (zM: number) => Number((offsetY + zM * pxPerMeter).toFixed(2));

  const layers: string[] = [];

  // 1. Фон и архитектурна рамка
  layers.push(
    `<rect x="0" y="0" width="${widthPx}" height="${heightPx}" fill="#ffffff" />`
  );
  layers.push(
    `<rect x="36" y="36" width="${widthPx - 72}" height="${heightPx - 72}" fill="none" stroke="#0f172a" stroke-width="3" />`
  );

  // Фина координатна мрежа (през 1 м)
  const startGridX = Math.floor(bounds.minX);
  const endGridX = Math.ceil(bounds.maxX);
  const startGridZ = Math.floor(bounds.minZ);
  const endGridZ = Math.ceil(bounds.maxZ);

  const gridLines: string[] = [];
  for (let gx = startGridX; gx <= endGridX; gx++) {
    const sx = toSx(gx);
    gridLines.push(
      `<line x1="${sx}" y1="${marginTop}" x2="${sx}" y2="${heightPx - marginBottom}" stroke="#f1f5f9" stroke-width="1.5" />`
    );
  }
  for (let gz = startGridZ; gz <= endGridZ; gz++) {
    const sy = toSy(gz);
    gridLines.push(
      `<line x1="${marginLeft}" y1="${sy}" x2="${widthPx - marginRight}" y2="${sy}" stroke="#f1f5f9" stroke-width="1.5" />`
    );
  }
  layers.push(`<g id="grid">${gridLines.join('\n')}</g>`);

  // 2. Подови зони, тераси и затворени помещения
  const closedPolys = findClosedRoomPolygons(room.walls);
  const floorShapes: string[] = [];
  const railingEls: string[] = [];

  for (const poly of closedPolys) {
    if (poly.length < 3) continue;
    const ptsAttr = poly.map((p) => `${toSx(p[0])},${toSy(p[1])}`).join(' ');
    floorShapes.push(
      `<polygon points="${ptsAttr}" fill="#f8fafc" stroke="none" />`
    );
  }

  for (const zone of room.floorZones ?? []) {
    if (zone.points.length < 3) continue;
    const ptsAttr = zone.points
      .map((p) => `${toSx(p[0])},${toSy(p[1])}`)
      .join(' ');

    if (zone.isTerrace) {
      floorShapes.push(
        `<polygon points="${ptsAttr}" fill="#e2e8f0" fill-opacity="0.55" stroke="#64748b" stroke-width="2" />`
      );

      // Архитектурно обозначение на парапета по свободните ръбове на терасата
      const railingEnabled = zone.railing?.enabled !== false;
      if (railingEnabled) {
        const freeEdges = getTerraceFreeEdges2D(zone, room.walls);
        const railStyle = zone.railing?.style ?? 'glass';
        const railStroke =
          railStyle === 'glass' || railStyle === 'glass-framed'
            ? '#0284c7'
            : railStyle === 'metal-bars'
              ? '#1e293b'
              : '#475569';

        for (const edge of freeEdges) {
          const x1 = toSx(edge.start[0]);
          const y1 = toSy(edge.start[1]);
          const x2 = toSx(edge.end[0]);
          const y2 = toSy(edge.end[1]);

          const dx = x2 - x1;
          const dy = y2 - y1;
          const pxLen = Math.hypot(dx, dy);
          if (pxLen < 4) continue;

          const nx = (-dy / pxLen) * 3;
          const ny = (dx / pxLen) * 3;

          // Двойна архитектурна линия за парапет
          railingEls.push(
            `<line x1="${(x1 - nx).toFixed(2)}" y1="${(y1 - ny).toFixed(2)}" x2="${(x2 - nx).toFixed(2)}" y2="${(y2 - ny).toFixed(2)}" stroke="${railStroke}" stroke-width="2.2" />`
          );
          railingEls.push(
            `<line x1="${(x1 + nx).toFixed(2)}" y1="${(y1 + ny).toFixed(2)}" x2="${(x2 + nx).toFixed(2)}" y2="${(y2 + ny).toFixed(2)}" stroke="${railStroke}" stroke-width="2.2" />`
          );

          // Колони / стойки на парапета
          const postCount = Math.max(2, Math.round(edge.lengthM / 1.1) + 1);
          for (let p = 0; p < postCount; p++) {
            const t = p / (postCount - 1);
            const px = (x1 + dx * t).toFixed(2);
            const py = (y1 + dy * t).toFixed(2);
            railingEls.push(
              `<circle cx="${px}" cy="${py}" r="3.2" fill="#0f172a" />`
            );
          }

          if (showDimensions && edge.lengthM >= 0.3) {
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;
            let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
            if (deg > 90) deg -= 180;
            if (deg < -90) deg += 180;

            railingEls.push(`
              <g transform="translate(${mx.toFixed(2)}, ${my.toFixed(2)}) rotate(${deg.toFixed(2)})">
                <rect x="-32" y="-22" width="64" height="17" rx="3" fill="#ffffff" stroke="#94a3b8" stroke-width="1" />
                <text x="0" y="-13" text-anchor="middle" dominant-baseline="middle" font-family="monospace" font-size="11" font-weight="700" fill="#334155">${edge.lengthM.toFixed(2)} м</text>
              </g>
            `);
          }
        }
      }
    } else {
      floorShapes.push(
        `<polygon points="${ptsAttr}" fill="${escapeXml(zone.color || '#f1f5f9')}" fill-opacity="0.22" stroke="#cbd5e1" stroke-width="1.5" stroke-dasharray="6 4" />`
      );
    }
  }

  layers.push(`<g id="floors">${floorShapes.join('\n')}</g>`);
  if (railingEls.length > 0) {
    layers.push(`<g id="terrace-railings">${railingEls.join('\n')}</g>`);
  }

  // 3. Мебели и обзавеждане (преди стените, за да стоят стените чисто отгоре)
  const furnitureEls: string[] = [];
  for (const obj of sceneObjects) {
    let wM = 0.8;
    let dM = 0.8;
    if (obj.parametric?.kind === 'wardrobe' && obj.parametric.wardrobe) {
      wM = (obj.parametric.wardrobe.widthCm || 120) / 100;
      dM = (obj.parametric.wardrobe.depthCm || 60) / 100;
    } else if (obj.parametric?.kind === 'kitchen' && obj.parametric.kitchen) {
      wM = (obj.parametric.kitchen.widthCm || 200) / 100;
      dM = (obj.parametric.kitchen.depthCm || 60) / 100;
    } else {
      const m = models.find((item) => item.id === obj.modelId);
      const dims = obj.dimensionsCm ?? m?.dimensionsCm;
      if (dims) {
        wM = ((dims.width || 80) / 100) * Math.abs(obj.scale[0] || 1);
        dM = ((dims.depth || 80) / 100) * Math.abs(obj.scale[2] || 1);
      }
    }

    const cx = toSx(obj.position[0]);
    const cy = toSy(obj.position[2]);
    const rectW = Math.max(8, wM * pxPerMeter);
    const rectH = Math.max(8, dM * pxPerMeter);
    // В Three.js Y-ротацията е обратна на часовниковата стрелка в XZ
    const rotDeg = -((obj.rotation[1] || 0) * 180) / Math.PI;

    const isElectrical = obj.category === 'electrical';
    const fill = isElectrical ? '#fef3c7' : '#e0f2fe';
    const stroke = isElectrical ? '#d97706' : '#0284c7';

    const labelText = escapeXml(obj.name || 'Мебел');
    const dimSub = `${Math.round(wM * 100)}×${Math.round(dM * 100)}`;
    const fontSize = Math.max(10, Math.min(14, rectW / 8));

    furnitureEls.push(`
      <g transform="translate(${cx}, ${cy}) rotate(${rotDeg.toFixed(2)})">
        <rect x="${(-rectW / 2).toFixed(2)}" y="${(-rectH / 2).toFixed(2)}" width="${rectW.toFixed(2)}" height="${rectH.toFixed(2)}" rx="3" fill="${fill}" fill-opacity="0.72" stroke="${stroke}" stroke-width="2" />
        <line x1="0" y1="${(-rectH / 2).toFixed(2)}" x2="0" y2="${(-rectH / 2 + Math.min(10, rectH * 0.25)).toFixed(2)}" stroke="${stroke}" stroke-width="2" />
        ${
          showFurnitureLabels && !isElectrical && rectW > 26
            ? `<text x="0" y="-2" text-anchor="middle" dominant-baseline="middle" font-family="Arial, sans-serif" font-size="${fontSize.toFixed(1)}" font-weight="600" fill="#0f172a">${labelText}</text>
               <text x="0" y="${(fontSize + 2).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="monospace" font-size="${Math.max(9, fontSize - 2).toFixed(1)}" fill="#475569">${dimSub}</text>`
            : ''
        }
      </g>
    `);
  }
  layers.push(`<g id="furniture">${furnitureEls.join('\n')}</g>`);

  // 4. Стени, отвори (врати с дъги, прозорци) и коти
  const wallEls: string[] = [];
  const openingEls: string[] = [];
  const dimEls: string[] = [];

  for (const w of room.walls) {
    const dx = w.end[0] - w.start[0];
    const dz = w.end[1] - w.start[1];
    const lenM = getWallLengthM(w);
    if (lenM < 0.02) continue;

    const thickPx = Math.max(6, (w.thicknessM || 0.15) * pxPerMeter);
    const x1 = toSx(w.start[0]);
    const y1 = toSy(w.start[1]);
    const x2 = toSx(w.end[0]);
    const y2 = toSy(w.end[1]);

    wallEls.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#1e293b" stroke-width="${thickPx.toFixed(2)}" stroke-linecap="square" />`
    );

    const ux = dx / lenM;
    const uz = dz / lenM;
    const angleDeg = (Math.atan2(dz, dx) * 180) / Math.PI;

    const openings = getEffectiveWallOpenings(w, room.walls, sceneObjects, models);
    for (const op of openings) {
      const startDist = Math.max(0, op.offsetFromStartM);
      const endDist = Math.min(lenM, op.offsetFromStartM + op.widthM);
      const opW = endDist - startDist;
      if (opW < 0.05) continue;

      const ox1 = toSx(w.start[0] + ux * startDist);
      const oy1 = toSy(w.start[1] + uz * startDist);
      const ox2 = toSx(w.start[0] + ux * endDist);
      const oy2 = toSy(w.start[1] + uz * endDist);

      // Изрязване на стената в зоната на отвора
      openingEls.push(
        `<line x1="${ox1}" y1="${oy1}" x2="${ox2}" y2="${oy2}" stroke="#ffffff" stroke-width="${(thickPx + 2).toFixed(2)}" />`
      );

      if (op.type === 'window') {
        openingEls.push(
          `<line x1="${ox1}" y1="${oy1}" x2="${ox2}" y2="${oy2}" stroke="#0284c7" stroke-width="${Math.max(4, thickPx * 0.55).toFixed(2)}" />`
        );
        openingEls.push(
          `<line x1="${ox1}" y1="${oy1}" x2="${ox2}" y2="${oy2}" stroke="#ffffff" stroke-width="2" />`
        );
      } else {
        // Архитектурна дъга на отваряне за врата
        const radiusPx = opW * pxPerMeter;
        const swing = op.swing ?? 'left-in';
        const isRight = swing.startsWith('right');
        const isOut = swing.endsWith('out');

        const hingeX = isRight ? ox2 : ox1;
        const hingeY = isRight ? oy2 : oy1;

        const baseRad = Math.atan2(dz, dx);
        const leafAngle =
          baseRad +
          (isRight ? Math.PI : 0) +
          (isRight
            ? isOut
              ? -Math.PI / 2
              : Math.PI / 2
            : isOut
              ? Math.PI / 2
              : -Math.PI / 2);

        const leafTipX = Number(
          (hingeX + Math.cos(leafAngle) * radiusPx).toFixed(2)
        );
        const leafTipY = Number(
          (hingeY + Math.sin(leafAngle) * radiusPx).toFixed(2)
        );
        const closedTipX = isRight ? ox1 : ox2;
        const closedTipY = isRight ? oy1 : oy2;

        const sweepFlag = (isRight && !isOut) || (!isRight && isOut) ? 1 : 0;

        openingEls.push(
          `<line x1="${hingeX}" y1="${hingeY}" x2="${leafTipX}" y2="${leafTipY}" stroke="#0284c7" stroke-width="2.5" />`
        );
        openingEls.push(
          `<path d="M ${closedTipX} ${closedTipY} A ${radiusPx.toFixed(2)} ${radiusPx.toFixed(2)} 0 0 ${sweepFlag} ${leafTipX} ${leafTipY}" fill="none" stroke="#38bdf8" stroke-width="1.8" stroke-dasharray="5 4" />`
        );
      }
    }

    if (showDimensions && lenM >= 0.15) {
      const nx = -uz;
      const nz = ux;
      const dimOffsetPx = thickPx / 2 + 24;
      const mx = (x1 + x2) / 2 + nx * dimOffsetPx;
      const my = (y1 + y2) / 2 + nz * dimOffsetPx;

      let textRot = angleDeg;
      if (textRot > 90) textRot -= 180;
      if (textRot < -90) textRot += 180;

      dimEls.push(`
        <g transform="translate(${mx.toFixed(2)}, ${my.toFixed(2)}) rotate(${textRot.toFixed(2)})">
          <rect x="-34" y="-11" width="68" height="22" rx="4" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2" />
          <text x="0" y="1" text-anchor="middle" dominant-baseline="middle" font-family="monospace" font-size="13" font-weight="700" fill="#0f172a">${lenM.toFixed(2)} м</text>
        </g>
      `);
    }
  }

  layers.push(`<g id="walls">${wallEls.join('\n')}</g>`);
  layers.push(`<g id="openings">${openingEls.join('\n')}</g>`);
  layers.push(`<g id="dimensions">${dimEls.join('\n')}</g>`);

  // 5. Квадратури на помещенията и терасите
  if (showRoomAreas) {
    const areaEls: string[] = [];
    closedPolys.forEach((poly, idx) => {
      const area = computePolygonAreaM2(poly);
      if (area < 0.25) return;
      const cx = poly.reduce((acc, p) => acc + p[0], 0) / poly.length;
      const cz = poly.reduce((acc, p) => acc + p[1], 0) / poly.length;
      const sx = toSx(cx);
      const sy = toSy(cz);

      areaEls.push(`
        <g transform="translate(${sx}, ${sy})">
          <rect x="-56" y="-22" width="112" height="44" rx="6" fill="#ffffff" fill-opacity="0.92" stroke="#94a3b8" stroke-width="1.5" />
          <text x="0" y="-6" text-anchor="middle" font-family="Arial, sans-serif" font-size="12" fill="#475569">Помещение ${idx + 1}</text>
          <text x="0" y="13" text-anchor="middle" font-family="monospace" font-size="15" font-weight="700" fill="#0284c7">${area.toFixed(2)} м²</text>
        </g>
      `);
    });

    for (const zone of room.floorZones ?? []) {
      if (!zone.isTerrace || zone.points.length < 3) continue;
      const area = computePolygonAreaM2(zone.points);
      if (area < 0.15) continue;
      const cx =
        zone.points.reduce((acc, p) => acc + p[0], 0) / zone.points.length;
      const cz =
        zone.points.reduce((acc, p) => acc + p[1], 0) / zone.points.length;
      const sx = toSx(cx);
      const sy = toSy(cz);

      areaEls.push(`
        <g transform="translate(${sx}, ${sy})">
          <rect x="-62" y="-22" width="124" height="44" rx="6" fill="#f8fafc" fill-opacity="0.94" stroke="#64748b" stroke-width="1.5" />
          <text x="0" y="-6" text-anchor="middle" font-family="Arial, sans-serif" font-size="12" fill="#334155">${escapeXml(zone.name || 'Тераса')}</text>
          <text x="0" y="13" text-anchor="middle" font-family="monospace" font-size="15" font-weight="700" fill="#0369a1">${area.toFixed(2)} м²</text>
        </g>
      `);
    }

    layers.push(`<g id="room-areas">${areaEls.join('\n')}</g>`);
  }

  // 6. Заглавно каре и мащабна линия
  const dateStr = new Date().toLocaleDateString('bg-BG');
  const scaleBarPx = Number(pxPerMeter.toFixed(2));
  layers.push(`
    <g id="title-block">
      <rect x="36" y="36" width="${widthPx - 72}" height="76" fill="#f8fafc" stroke="#0f172a" stroke-width="2" />
      <text x="64" y="72" font-family="Arial, sans-serif" font-size="24" font-weight="700" fill="#0f172a">2D АРХИТЕКТУРЕН ПЛАН: ${escapeXml(projectTitle)}</text>
      <text x="64" y="96" font-family="Arial, sans-serif" font-size="14" fill="#475569">Дата: ${dateStr}  •  Височина на тавана: ${room.ceilingHeightM.toFixed(2)} м  •  Обекти: ${sceneObjects.length} бр.</text>

      <g transform="translate(${widthPx - 260}, 62)">
        <line x1="0" y1="20" x2="${scaleBarPx}" y2="20" stroke="#0f172a" stroke-width="3" />
        <line x1="0" y1="12" x2="0" y2="28" stroke="#0f172a" stroke-width="3" />
        <line x1="${scaleBarPx}" y1="12" x2="${scaleBarPx}" y2="28" stroke="#0f172a" stroke-width="3" />
        <text x="${scaleBarPx / 2}" y="10" text-anchor="middle" font-family="monospace" font-size="13" font-weight="700" fill="#0f172a">1.00 м</text>
      </g>
    </g>
  `);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${widthPx} ${heightPx}">
  ${layers.join('\n')}
</svg>`;
}

export async function render2DPlanToPngDataUrl(
  options: Export2DPlanOptions
): Promise<string> {
  const svgString = build2DPlanSvg(options);
  const svgBlob = new Blob([svgString], {
    type: 'image/svg+xml;charset=utf-8',
  });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = 2400;
    canvas.height = 1700;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D контекстът не е наличен.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function triggerDataUrlDownload(dataUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function triggerTextDownload(
  content: string,
  filename: string,
  mimeType = 'image/svg+xml;charset=utf-8'
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  triggerDataUrlDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}